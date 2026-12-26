// Answers GraphQL queries from made-up facts: filters, groups, sorts and limits them like Cloudflare does.
import { parse } from './graphql.mjs';

const HOUR = 3_600_000;
const OP = /_(geq|gt|leq|lt|neq|in|notin|like|notlike)$/;
const cut = (t, ms) => new Date(Math.floor(t / ms) * ms).toISOString().replace('.000Z', 'Z');
const TIMES = { date: (t) => cut(t, 24 * HOUR).slice(0, 10), datetime: (t) => new Date(t).toISOString(), datetimeHour: (t) => cut(t, HOUR), datetimeFiveMinutes: (t) => cut(t, HOUR / 12), datetimeMinute: (t) => cut(t, HOUR / 60) };

/** A fact is `{ t, n, d, v }`: when, how often, what it belongs to, and its values. */
const read = (fact, name) => TIMES[name]?.(fact.t) ?? fact.d[name] ?? '';
const given = (v, variables) => (Array.isArray(v) ? v.map((one) => given(one, variables)) : typeof v !== 'string' ? v : v.startsWith('$') ? variables[v.slice(1)] : v.startsWith('"') ? JSON.parse(v) : Number(v));
const plain = (pattern) => String(pattern).replace(/^%|%$/g, '').replace(/\\(.)/g, '$1');
const TESTS = { is: (a, b) => a === b, geq: (a, b) => a >= b, gt: (a, b) => a > b, leq: (a, b) => a <= b, lt: (a, b) => a < b, neq: (a, b) => a !== b, in: (a, b) => b.includes(a), notin: (a, b) => !b.includes(a), like: (a, b) => String(a).includes(plain(b)), notlike: (a, b) => !String(a).includes(plain(b)) };
function fitting(filter, variables) {
  const parts = Object.entries(filter).map(([key, raw]) => {
    if (key === 'AND') { const all = raw.map((f) => fitting(f, variables)); return (fact) => all.every((fits) => fits(fact)); }
    if (key === 'OR') { const some = raw.map((f) => fitting(f, variables)); return (fact) => some.some((fits) => fits(fact)); }
    const test = TESTS[OP.exec(key)?.[1] ?? 'is'], name = key.replace(OP, ''), time = name.startsWith('datetime'), to = time ? Date.parse(given(raw, variables)) : given(raw, variables);
    return (fact) => test(name === 'datetime' ? fact.t : time ? Date.parse(read(fact, name)) : read(fact, name), to);
  });
  return (fact) => parts.every((fits) => fits(fact));
}

const add = (facts, name) => facts.reduce((n, f) => n + (f.v[name] ?? 0), 0);
const count = (facts) => facts.reduce((n, f) => n + f.n, 0);
const HOW = { sum: add, max: (facts, name) => Math.max(...facts.map((f) => f.v[name] ?? 0)), avg: (facts, name) => facts.reduce((n, f) => n + (f.v[name] ?? 0) * f.n, 0) / (count(facts) || 1) };
HOW.quantiles = HOW.ratio = HOW.avgWeighted = HOW.avg;
/** Nobody is in two facts, so everybody counts once. */
HOW.uniq = add;

function groups(facts, field, variables) {
  const { filter, limit, orderBy } = field.args, wanted = field.fields.find((f) => f.name === 'dimensions')?.fields ?? [];
  const found = facts.filter(fitting(filter, variables)), made = Map.groupBy(found, (f) => wanted.map((d) => read(f, d.name)).join('\n'));
  if (!field.name.endsWith('Groups')) return sorted(found.map((f) => [f]), orderBy).slice(0, Number(limit)).map(([f]) => Object.fromEntries(field.fields.map((p) => [p.alias, read(f, p.name)])));
  return sorted([...made.values()], orderBy).slice(0, Number(limit)).map((list) => Object.fromEntries(field.fields.map((f) => [f.alias,
    f.name === 'count' ? count(list) : Object.fromEntries(f.fields.map((p) => [p.alias, f.name === 'dimensions' ? read(list[0], p.name) : HOW[f.name](list, p.name)]))])));
}
function sorted(lists, orderBy) {
  const [, how, name, way] = /^(?:(sum|max|avg|quantiles)_)?(\w+)_(ASC|DESC)$/.exec(orderBy?.[0] ?? '') ?? [];
  if (!way) return lists;
  const rank = (list) => (how ? HOW[how](list, name) : name === 'count' ? count(list) : read(list[0], name)), sign = way === 'ASC' ? 1 : -1;
  return lists.map((list) => [rank(list), list]).sort(([a], [b]) => (a < b ? -sign : a > b ? sign : 0)).map(([, list]) => list);
}

/** `facts` has a function for each dataset. Undefined if the query asks for any other one. */
export function answer(query, variables, facts, mine, scope = 'accounts') {
  let accounts;
  try { accounts = parse(query).root[0].fields[0]; } catch { return undefined; }
  if (accounts?.name !== scope || !accounts.fields.every((f) => facts[f.name])) return undefined;
  return { viewer: { [scope]: [Object.fromEntries(accounts.fields.map((f) => [f.alias, mine ? groups(facts[f.name](), f, variables) : []]))] } };
}

/** The same every time: a number from 0 to 1. */
export const chance = (seed) => { let h = 2166136261; for (const c of String(seed)) h = Math.imul(h ^ c.charCodeAt(0), 16777619); return ((h ^ (h >>> 13)) >>> 0) / 4294967296; };

/** The same, for seeds that only differ in a number at their end. */
export const roll = (seed) => { let h = Math.floor(chance(seed) * 4294967296); h = Math.imul(h ^ (h >>> 15), 2246822519); h = Math.imul(h ^ (h >>> 13), 3266489917); return ((h ^ (h >>> 16)) >>> 0) / 4294967296; };

/** Hours of the last 32 days, with how busy each one is: less at night and on weekends, more from month to month. */
export function hours(now = Date.now()) {
  return Array.from({ length: 32 * 24 }, (_, i) => {
    const start = Math.floor(now / HOUR) * HOUR - i * HOUR, t = Math.min(start + 20 * 60_000, now - 1000), at = new Date(start), hour = at.getUTCHours(), day = at.getUTCDay();
    const part = i ? 1 : Math.max(0.05, (now - start) / HOUR);
    return { t, busy: part * (0.35 + 0.65 * Math.max(0, Math.sin(((hour - 5) / 24) * 2 * Math.PI))) * (day % 6 ? 1 : 0.6) * (1.1 - i / 2400) * (0.85 + 0.3 * chance(start)) };
  });
}
