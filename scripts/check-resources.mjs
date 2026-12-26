// Compares every product definition with Cloudflare's published API schema: endpoints, shown
// fields, form fields, permissions, and that no edit drops a property it should send back.
// Usage: node scripts/check-resources.mjs [openapi.json]
import { readFileSync } from 'node:fs';
import { SECTIONS, ZONE } from '../src/renderer/src/data/resources.ts';
import { PHASES } from '../src/renderer/src/data/phases.ts';

const URL_ = 'https://raw.githubusercontent.com/cloudflare/api-schemas/main/openapi.json';
const spec = JSON.parse(process.argv[2] ? readFileSync(process.argv[2], 'utf8') : await (await fetch(URL_)).text());
const deref = (s) => { for (let i = 0; s?.$ref && i < 20; i++) s = s.$ref.slice(2).split('/').reduce((o, k) => o?.[k.replace(/~1/g, '/').replace(/~0/g, '~')], spec); return s; };
const branches = (s, depth = 0) => { s = deref(s); return !s || depth > 9 ? [] : [s, ...['allOf', 'oneOf', 'anyOf'].flatMap((k) => (s[k] ?? []).flatMap((x) => branches(x, depth + 1)))]; };
const prop = (schemas, name) => schemas.flatMap((s) => branches(s)).flatMap((s) => (s.properties?.[name] ? [s.properties[name]] : typeof s.additionalProperties === 'object' ? [s.additionalProperties] : []));
const items = (schemas) => schemas.flatMap((s) => branches(s)).flatMap((s) => (s.items ? [s.items] : []));
const open = (schemas) => schemas.flatMap((s) => branches(s)).some((s) => s.type === 'object' && !s.properties && !s.allOf && !s.oneOf && !s.anyOf);
/** 'yes', 'no', or 'open' when the schema does not describe the contents. */
function has(schemas, path) {
  for (const part of path.split('.')) {
    const next = part === '*' || /^\d+$/.test(part) ? items(schemas) : prop(schemas, part);
    if (!next.length) return open(schemas) ? 'open' : 'no';
    schemas = next;
  }
  return 'yes';
}
const shapes = Object.keys(spec.paths).map((p) => [p, p.replace(/\{[^}]+\}/g, '{}')]);
const operation = (method, path) => { const shape = path.replace(/\{[^}]+\}/g, '{}'); const hit = shapes.find(([p, s]) => s === shape && spec.paths[p][method.toLowerCase()]); return hit && spec.paths[hit[0]][method.toLowerCase()]; };
const content = (x) => Object.values(deref(x)?.content ?? {}).map((c) => c.schema).filter(Boolean);
/** A few newer endpoints answer without the usual wrapper around the result. */
const response = (op) => { const all = content(op?.responses?.['200'] ?? op?.responses?.['201'] ?? Object.values(op?.responses ?? {})[0]), inner = prop(all, 'result'); return inner.length ? inner : all; };
const request = (op) => content(op?.requestBody);
/** What has to be in the JSON body, if the endpoint takes JSON. Uploading a file can need something else. */
const json = (op) => { const all = deref(op?.requestBody)?.content ?? {}; return all['application/json'] ? [all['application/json'].schema] : request(op); };
const required = (schemas) => new Set(schemas.flatMap((s) => { s = deref(s); return [...(s.required ?? []).filter((k) => !s.properties?.[k]?.readOnly), ...(s.allOf ?? []).flatMap((x) => [...required([x])])]; }));

const problems = [], notes = [];
let checked = 0;
function check(r, scope, label = r.id) {
  const bad = (text) => problems.push(`${scope} ${label}: ${text}`);
  const root = (r.scope ?? 'account') === 'zone' ? '/zones/{}' : '/accounts/{}';
  const full = (p) => (p.startsWith('/') ? p : `${root}/${p}`).replace(/%7B\w*%7D/g, '{}').replace(/(rulesets\/phases)\/\w+/, '$1/{}');
  const listPath = r.listPath ?? r.path;
  const list = operation('GET', full(listPath));
  checked++;
  if (!list) return bad(`no GET ${full(listPath)}`);
  let row = response(list);
  if (r.at) for (const part of r.at.split('.')) row = prop(row, part);
  const inner = items(row);
  row = inner.length ? [...inner, ...items(inner)] : prop(row, '*').length ? prop(row, '*') : r.at ? row.flatMap((s) => branches(s)).flatMap((s) => Object.values(s.properties ?? {})) : row;
  for (const path of [r.key, r.name, r.link, r.toggle?.path, ...r.columns.flatMap((c) => [c.path, c.sub, c.or])].filter(Boolean)) {
    const found = has(row, path);
    if (found === 'no') bad(`items have no "${path}"`);
    if (found === 'open') notes.push(`${label}: "${path}" is not described by the schema`);
  }
  const query = (list.parameters ?? []).map(deref).filter((p) => p.in === 'query');
  for (const name of Object.keys(r.query ?? {})) if (!query.some((p) => p.name === name)) bad(`list has no query parameter "${name}"`);
  const per = query.find((p) => p.name === 'per_page'), max = deref(per?.schema)?.maximum;
  if (per && r.perPage > max) bad(`per_page may be at most ${max}`);
  const groups = list['x-api-token-group'];
  if (r.needs && groups && !groups.some((g) => g.replace(/ (Read|Write|Edit)$/, '') === r.needs)) bad(`permission "${r.needs}" is not one of: ${[...new Set(groups.map((g) => g.replace(/ (Read|Write|Edit)$/, '')))].join(', ')}`);

  const item = `${r.path}/{}`;
  const body = (what, method, path, paths, reveal) => {
    const op = operation(method, full(path));
    if (!op) return bad(`no ${method} ${full(path)} for ${what}`);
    let schemas = request(op);
    schemas = [...schemas, ...items(schemas)];
    if (paths.length && !schemas.length) bad(`${what} takes no body`);
    for (const p of paths) if (has(schemas, p) === 'no') bad(`${what} does not accept "${p}"`);
    for (const [p] of reveal ?? []) if (has(response(op), p) === 'no') bad(`${what} does not return "${p}"`);
    return schemas;
  };
  const leaves = (o, prefix = '') => Object.entries(o ?? {}).flatMap(([k, v]) => (v && typeof v === 'object' && !Array.isArray(v) ? leaves(v, `${prefix}${k}.`) : [`${prefix}${k}`]));
  const fields = (mode) => (r.fields ?? []).filter((f) => !f.on || f.on === mode).map((f) => f.path);
  if (r.create) {
    const own = r.create.prepare && r.create.path;
    const names = own ? [] : [...fields('create'), ...leaves(r.create.fixed)];
    const schemas = body('create', r.create.method ?? 'POST', r.create.path ?? r.path, names, r.create.reveal);
    // Some schemas describe a new item like a finished one, with the ID that Cloudflare gives it.
    if (schemas && !own) for (const name of required(json(operation(r.create.method ?? 'POST', full(r.create.path ?? r.path))))) if (name !== 'id' && !names.some((n) => n.split('.')[0] === name) && !(r.create.prepare?.({}, { picked: { zone_id: { name: 'x' } } }) ?? {})[name]) bad(`create leaves out the required "${name}"`);
  }
  if (r.edit) {
    const schemas = body('edit', r.edit.method, r.edit.path ?? item, [...fields('edit'), ...(r.edit.keep ?? [])]);
    if (schemas && r.edit.method === 'PUT') {
      const writable = schemas.flatMap((s) => branches(s)).flatMap((s) => Object.entries(s.properties ?? {}).filter(([, v]) => !deref(v)?.readOnly && !v.readOnly).map(([k]) => k));
      const lost = [...new Set(writable)].filter((k) => !(r.edit.keep ?? []).includes(k) && has(row, k) !== 'no');
      if (lost.length && r.edit.keep) notes.push(`${label}: an edit does not send back ${lost.join(', ')}`);
      if (lost.length && !r.edit.keep && !r.edit.prepare) notes.push(`${label}: PUT without "keep", assumed to merge`);
    }
  }
  if (r.toggle && r.edit) body('toggle', r.edit.method, r.edit.path ?? item, [r.toggle.path]);
  if (r.toggle && !r.edit) bad('has a switch but no edit endpoint');
  if (r.remove) body('remove', r.remove.method ?? 'DELETE', r.remove.path ?? item, []);
  for (const a of r.actions ?? []) body(a.label, a.method ?? 'POST', `${r.path}/${a.path.replace(/\{\w+\}/g, '{}')}`, [...(a.fields ?? []).map((f) => f.path), ...Object.keys(a.fixed ?? {})], a.reveal);
  for (const f of r.fields ?? []) if (f.from) {
    const op = operation('GET', f.from.path.startsWith('/') ? f.from.path : `/accounts/{}/${f.from.path}`);
    if (!op) { bad(`no GET ${f.from.path} for the choices of "${f.path}"`); continue; }
    const choices = items(f.from.at ? prop(response(op), f.from.at) : response(op));
    for (const p of [f.from.value, f.from.label]) if (!f.from.grouped && has(choices, p) === 'no') bad(`choices of "${f.path}" have no "${p}"`);
  }
  if (r.child) for (const kind of r.id === 'lists' ? ['ip', 'hostname', 'asn', 'redirect'] : ['']) {
    const child = r.child({ id: '{}', name: '{}', queue_id: '{}', uid: '{}', namespace_name: '{}', ruleset: { id: '{}' }, kind });
    check({ ...child, scope: r.scope }, scope, `${label} > ${child.id}${kind && ` (${kind})`}`);
  }
}
for (const [section, list] of Object.entries(SECTIONS)) for (const r of list) check(r, section);
for (const [tab, list] of Object.entries(ZONE)) for (const r of list) check(r, `zone/${tab}`);
{
  const rule = request(operation('POST', '/zones/{}/rulesets/{}/rules'));
  for (const p of PHASES) for (const f of p.fields) { checked++; if (f.path.includes('.') && has(rule, f.path) === 'no') problems.push(`rules ${p.phase}: a rule has no "${f.path}"`); }
}
if (process.argv.includes('--notes')) for (const n of notes) console.log(`note  ${n}`);
for (const p of problems) console.log(`wrong ${p}`);
console.log(`${checked} definitions checked, ${problems.length} problems, ${notes.length} notes`);
process.exit(problems.length ? 1 : 0);
