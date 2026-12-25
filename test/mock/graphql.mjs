// Refuses GraphQL queries that Cloudflare would refuse: unknown datasets, fields, filters and orders.
// graphql-schema.json was made from a public copy of Cloudflare's schema and only has the datasets that the app uses.
import { readFileSync } from 'node:fs';

const schema = JSON.parse(readFileSync(new URL('./graphql-schema.json', import.meta.url), 'utf8'));
const OPERATORS = /_(geq|gt|leq|lt|neq|in|notin|like|notlike|ilike|notilike|has|hasall|hasany|nothas\w*)$/;

/** Only what queries of this app need: no fragments, no directives. */
export function parse(text) {
  const tokens = text.replace(/#.*$/gm, '').match(/"(?:[^"\\]|\\.)*"|\$?\w+(?:\.\w+)?|-\d+|[{}()[\]:!=]/g) ?? [];
  let at = 0;
  const peek = () => tokens[at], next = () => tokens[at++];
  const expect = (t) => { if (next() !== t) throw new Error(`syntax error: expected ${t} before "${tokens.slice(at - 1, at + 4).join(' ')}"`); };
  const value = () => {
    const t = next();
    if (t === '[') { const list = []; while (peek() !== ']') list.push(value()); next(); return list; }
    if (t === '{') { const o = {}; while (peek() !== '}') { const k = next(); expect(':'); o[k] = value(); } next(); return o; }
    return t;
  };
  const args = () => { const o = {}; if (peek() !== '(') return o; next(); while (peek() !== ')') { const k = next(); expect(':'); o[k] = value(); } next(); return o; };
  const fields = () => {
    const list = [];
    expect('{');
    while (peek() !== '}') {
      if (at >= tokens.length) throw new Error('syntax error: the query ends too early');
      let name = next(), alias = name;
      if (peek() === ':') { next(); name = next(); }
      const field = { alias, name, args: args() };
      if (peek() === '{') field.fields = fields();
      list.push(field);
    }
    next();
    return list;
  };
  const variables = {};
  if (peek() === 'query') {
    next();
    if (peek() !== '(' && peek() !== '{') next();
    if (peek() === '(') {
      next();
      while (peek() !== ')') { const name = next(); expect(':'); let type = ''; while (![')', undefined].includes(peek()) && !peek().startsWith('$')) type += next(); variables[name.slice(1)] = type; }
      next();
    }
  }
  const root = fields();
  if (at !== tokens.length) throw new Error('syntax error: something stands behind the query');
  return { variables, root };
}

const used = new Set();
/** Names of all datasets that were asked for. */
export const datasets = () => [...used].sort();

/** What Cloudflare would complain about. Empty if the query is fine. */
export function problems(query, given = {}) {
  const found = [], seen = new Set();
  let parsed;
  try { parsed = parse(query); } catch (e) { return [e.message]; }
  const variablesIn = (v) => { if (typeof v === 'string') { if (v.startsWith('$')) seen.add(v.slice(1)); } else if (v && typeof v === 'object') Object.values(v).forEach(variablesIn); };
  const shape = (fields, known, where) => {
    const leaves = new Set((known._ ?? '').split(' '));
    const names = new Set();
    for (const f of fields ?? []) {
      if (names.has(f.alias)) found.push(`"${f.alias}" stands twice in ${where}`);
      names.add(f.alias);
      variablesIn(f.args);
      const deeper = f.name !== '_' && known[f.name];
      if (deeper) { if (f.fields) shape(f.fields, deeper, `${where}.${f.name}`); else found.push(`field "${where}.${f.name}" needs a selection of fields`); }
      else if (!leaves.has(f.name)) found.push(`unknown field "${f.name}" in ${where}`);
      else if (f.fields) found.push(`field "${where}.${f.name}" has no fields`);
    }
  };
  const filter = (v, names, where) => {
    if (Array.isArray(v)) return v.forEach((x) => filter(x, names, where));
    if (typeof v !== 'object') return; // A variable.
    for (const [k, inner] of Object.entries(v)) {
      if (k === 'AND' || k === 'OR') filter(inner, names, where);
      else if (!names.has(k) && !names.has(k.replace(OPERATORS, ''))) found.push(`unknown filter "${k}" in ${where}`);
    }
  };
  const order = (known, where) => (key) => {
    if (String(key).startsWith('$')) return;
    const [, path, way] = /^(\w+)_(ASC|DESC)$/.exec(key) ?? [];
    const has = path && [...Object.entries(known)].some(([group, inner]) => (group === '_' || group === 'dimensions' ? (group === '_' ? inner : inner._ ?? '').split(' ').includes(path) : path.startsWith(`${group}_`) && (inner._ ?? '').split(' ').includes(path.slice(group.length + 1))));
    if (!way || !has) found.push(`unknown order "${key}" in ${where}`);
  };
  const scopes = { accounts: ['account', 'accountTag'], zones: ['zone', 'zoneTag'] };
  for (const viewer of parsed.root) {
    if (viewer.name !== 'viewer') { found.push(`unknown field "${viewer.name}"`); continue; }
    for (const top of viewer.fields ?? []) {
      variablesIn(top.args);
      if (['__typename', 'budget'].includes(top.name)) continue;
      const [scope, tag] = scopes[top.name] ?? [];
      if (!scope) { found.push(`unknown field "${top.name}" in viewer`); continue; }
      filter(top.args.filter ?? {}, new Set([tag]), top.name);
      for (const set of top.fields ?? []) {
        variablesIn(set.args);
        if (set.name === 'settings') { for (const s of set.fields ?? []) if (schema[scope][s.name]) used.add(s.name); else found.push(`unknown field "${s.name}" in settings`); continue; }
        if (set.name === tag) continue;
        const known = schema[scope][set.name];
        if (!known) { found.push(`unknown dataset "${set.name}" in ${scope}`); continue; }
        used.add(set.name);
        if (!set.args.limit) found.push(`${set.name} needs a limit`);
        if (!set.args.filter) found.push(`${set.name} needs a filter`);
        for (const arg of Object.keys(set.args)) if (!['limit', 'filter', 'orderBy'].includes(arg)) found.push(`unknown argument "${arg}" of ${set.name}`);
        filter(set.args.filter ?? {}, new Set(known.filter.split(' ')), set.name);
        [set.args.orderBy ?? []].flat().forEach(order(known.fields, set.name));
        shape(set.fields, known.fields, set.name);
      }
    }
  }
  for (const [name, type] of Object.entries(parsed.variables)) {
    const base = type.replace(/[[\]!]/g, '');
    if (!schema.scalars.includes(base) && !/Filter_InputObject$/.test(base)) found.push(`unknown type "${base}" of $${name}`);
    if (!seen.has(name)) found.push(`variable $${name} is never used`);
    if (type.endsWith('!') && (given[name] === undefined || given[name] === null)) found.push(`variable $${name} has no value`);
  }
  for (const name of seen) if (!(name in parsed.variables)) found.push(`variable $${name} is not declared`);
  return found;
}
