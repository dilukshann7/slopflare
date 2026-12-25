// Answers for every product in src/renderer/src/data/resources.ts: list, create, change, delete
// and actions, kept in memory. Rows come from seeds.mjs, or are made up from the columns.
import { createHash } from 'node:crypto';
import { SECTIONS, ZONE } from '../../src/renderer/src/data/resources.ts';
import { getPath, setPath } from '../../src/renderer/src/lib/resource.ts';
import { SEEDS } from './seeds.mjs';

const hex = (seed) => createHash('md5').update(`resource ${seed}`).digest('hex');
const daysAgo = (d) => new Date(Date.now() - d * 86_400_000).toISOString();

function invent(def, n) {
  const row = {};
  const put = (path, value) => { if (path && !path.includes('*') && getPath(row, path) === undefined) setPath(row, path.replace(/\.\d+$/, ''), /\.\d+$/.test(path) ? [value] : value); };
  put(def.key, hex(`${def.path} ${n}`));
  for (const c of def.columns) put(c.path, c.as === 'date' ? daysAgo(n * 9 + 2) : c.as === 'num' || c.as === 'bytes' || c.as === 'seconds' || c.as === 'money' ? (n + 1) * 60 : c.as === 'yesno' ? n % 2 === 0 : c.as === 'badge' ? 'active' : c.as === 'list' || c.as === 'count' ? [`item-${n}`] : `${def.noun.replace(/ /g, '-')}-${n + 1}`);
  put(def.name, `${def.noun}-${n + 1}`);
  if (def.toggle) put(def.toggle.path, def.toggle.on);
  return row;
}

const merge = (target, patch) => { for (const [k, v] of Object.entries(patch ?? {})) target[k] = v && typeof v === 'object' && !Array.isArray(v) && target[k] && typeof target[k] === 'object' ? merge({ ...target[k] }, v) : v; return target; };

/** Access makes a secret when SCIM is turned on for a login method. Only that answer has it, later ones show stars. */
function withScim(row, before) {
  if (!row.scim_config?.enabled) return row;
  const scim_config = { ...row.scim_config, scim_base_url: `https://acme.cloudflareaccess.com/scim/${row.id}`, secret: '*'.repeat(40) };
  row.scim_config = scim_config;
  return before?.scim_config?.enabled ? row : { ...row, scim_config: { ...scim_config, secret: 'made-up-scim-secret' } };
}

export function resourceStore() {
  const store = new Map();
  // IP access rules have the same path in an account and in a domain.
  const place = (def) => (def.id === 'ip-rules' && def.scope === 'zone' ? `zone/${def.path}` : def.path);
  const rowsOf = (def, id) => { if (!store.has(place(def))) store.set(place(def), structuredClone(SEEDS[id] ?? Array.from({ length: 3 }, (_, n) => invent(def, n)))); return store.get(place(def)); };
  const roots = [...Object.entries(SECTIONS), ...Object.entries(ZONE)].flatMap(([group, defs]) => defs.map((def) => ({ def, id: `${group}/${def.id}` })));

  /** Returns undefined if no product has this endpoint. */
  function answer(method, path, query, body) {
    const rel = path.replace(/^\/(accounts|zones)\/[0-9a-f]{32}\//, '');
    const scope = path.startsWith('/zones/') ? 'zone' : 'account';
    const visit = ({ def, id }) => {
      if (!def.path.startsWith('/') && (def.scope ?? 'account') !== scope) return;
      const rows = rowsOf(def, id);
      const list = def.listPath ?? def.path;
      if (method === 'GET' && rel === list) {
        const wrap = (items) => { if (!def.at) return items; const out = {}; setPath(out, def.at, items); return out; };
        if (def.paging === 'none') return { result: wrap(rows) };
        const per = Number(query.get('per_page') ?? 20), page = Number(query.get(def.paging === 'cursor' ? 'cursor' : 'page') || 1), pages = Math.ceil(rows.length / per);
        return { result: wrap(rows.slice((page - 1) * per, page * per)), info: def.paging === 'cursor' ? { cursor: page < pages ? String(page + 1) : '' } : { page, per_page: per, count: rows.length, total_count: rows.length, total_pages: pages } };
      }
      if (def.create && method === (def.create.method ?? 'POST') && rel === (def.create.path ?? def.path)) {
        const made = (def.create.prepare && !Array.isArray(body) && def.create.path ? (body.append ?? []) : Array.isArray(body) ? body : [body ?? {}]).map((b) => { const row = { ...invent(def, rows.length + 5), ...b }; if (getPath(b, def.key) === undefined) setPath(row, def.key, hex(`${def.path} new ${rows.length} ${JSON.stringify(b)}`)); return row; });
        rows.unshift(...made);
        if (def.id === 'login-methods') { made[0].scim_config = { ...body?.scim_config }; return { result: withScim(made[0]) }; }
        const shown = structuredClone(made[0] ?? {});
        for (const [p] of def.create.reveal ?? []) if (getPath(shown, p) === undefined) setPath(shown, p, `made-up-${p.replace(/\W/g, '-')}-value`);
        return { result: shown };
      }
      if (def.remove?.path && method === (def.remove.method ?? 'DELETE') && rel === def.remove.path) {
        const gone = [...(body?.remove ?? []), ...(body?.items ?? []).map((i) => i.id)];
        if (gone.length) { store.set(place(def), rows.filter((r) => !gone.includes(getPath(r, def.key)))); return { result: {} }; }
      }
      if (rel.startsWith(`${def.path}/`)) {
        const [key, ...rest] = rel.slice(def.path.length + 1).split('/').map(decodeURIComponent);
        const at = rows.findIndex((r) => String(getPath(r, def.key)) === key);
        if (at >= 0 && !rest.length) {
          const row = rows[at];
          if (method === 'GET') return { result: row };
          if (method === 'DELETE') { rows.splice(at, 1); return { result: { id: key } }; }
          // PUT replaces the item, so a property that the app forgets to send really disappears.
          if (method === 'PUT') { const next = structuredClone(body ?? {}); if (getPath(next, def.key) === undefined) setPath(next, def.key, getPath(row, def.key)); rows[at] = next; return { result: def.id === 'login-methods' ? withScim(next, row) : next }; }
          if (method === 'PATCH' || method === 'POST') { merge(row, body); return { result: row }; }
        }
        const action = def.actions?.find((a) => (a.method ?? 'POST') === method && a.path.split('/').slice(1).join('/') === rest.join('/'));
        if (at >= 0 && action) { const out = {}; for (const [p] of action.reveal ?? []) setPath(out, p, getPath(rows[at], p) ?? `made-up-new-${p.replace(/\W/g, '-')}`); return { result: out }; }
      }
      if (def.child) for (const row of [...rows]) { const hit = visit({ def: def.child(row), id: `${id}/child` }); if (hit) return hit; }
      return undefined;
    };
    for (const root of roots) { const hit = visit(root); if (hit) return hit; }
    return undefined;
  }
  return { answer, store };
}
