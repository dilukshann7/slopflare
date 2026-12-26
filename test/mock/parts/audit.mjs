// The audit log: what was changed, by whom, the history of single items, and figures of all of it. Everything is made up.
// Tests set `db.audit` to { figures: 'refused' } for a token without figures.
import { answer, roll } from '../figures.mjs';

const DAY = 86_400_000;
const AREAS = [
  { value: 'dns', label: 'DNS', products: [{ value: 'dns', label: 'DNS' }, { value: 'dnssec', label: 'DNSSEC' }] },
  { value: 'developer-platform', label: 'Developer platform', products: [{ value: 'workers', label: 'Workers' }, { value: 'r2', label: 'R2' }, { value: 'pages', label: 'Pages' }] },
  { value: 'zerotrust', label: 'Zero Trust', products: [{ value: 'cfd_tunnel', label: 'Tunnels' }, { value: 'access', label: 'Access' }] },
  { value: 'account', label: 'Account', products: [{ value: 'members', label: 'Members' }, { value: 'tokens', label: 'API tokens' }, { value: 'zones', label: 'Domain settings' }] },
];
let log;

function seed(db, hex) {
  if (log?.of === db) return log.entries;
  const account = { id: db.accounts[0].id, name: db.accounts[0].name }, zone = { id: db.zones[0].id, name: 'example.com' }, tunnel = db.tunnels[0].id;
  const people = [
    { type: 'user', email: 'dev@example.com', id: hex('dev'), ip_address: '203.0.113.99', context: 'dash' },
    { type: 'user', email: 'ops@example.com', id: hex('ops'), ip_address: '198.51.100.7', context: 'api_token', token_id: hex('token'), token_name: 'Deploy from CI' },
    { type: 'user', email: 'lena@example.com', id: hex('lena'), ip_address: '203.0.113.41', context: 'dash' },
    { type: 'account', email: '', id: account.id, ip_address: '192.0.2.44', context: 'api_token', token_id: hex('account token'), token_name: 'Backup job' },
    { type: 'system', email: '', id: '', ip_address: '', context: '' },
  ];
  // Each kind changes a few items again and again, so that every item has a history.
  const kinds = [
    { type: 'update', description: 'Update DNS record', product: 'dns', resource: 'record', verb: 'PATCH', uri: (id) => `/zones/${zone.id}/dns_records/${id}`, zone, items: 4, weight: 9, body: (id, n) => ({ request: { content: `203.0.113.${10 + (n % 4)}`, proxied: n % 3 > 0 }, response: { success: true, errors: [], result: { id, type: 'A', name: ['www', 'shop', 'api', 'photos'][parseInt(id[0], 16) % 4] + '.example.com', content: `203.0.113.${10 + (n % 4)}`, proxied: n % 3 > 0, ttl: n % 5 ? 1 : 300, tags: n % 2 ? ['team:web'] : [] } } }) },
    { type: 'update', description: 'Change zone setting', product: 'zones', resource: 'setting', verb: 'PATCH', uri: () => `/zones/${zone.id}/settings/min_tls_version`, zone, items: 2, weight: 5, body: (id, n) => ({ request: { value: n % 2 ? '1.2' : '1.3' } }) },
    { type: 'create', description: 'Create DNS record', product: 'dns', resource: 'record', verb: 'POST', uri: () => `/zones/${zone.id}/dns_records`, zone, items: 40, weight: 4, body: () => ({ request: { type: 'CNAME', name: 'photos', proxied: true } }) },
    { type: 'delete', description: 'Delete Worker route', product: 'workers', resource: 'route', verb: 'DELETE', uri: (id) => `/zones/${zone.id}/workers/routes/${id}`, zone, items: 30, weight: 2, body: () => ({}) },
    { type: 'update', description: 'Upload Worker', product: 'workers', resource: 'script', verb: 'PUT', uri: () => `/accounts/${account.id}/workers/scripts/api-gateway`, items: 3, weight: 7, body: () => ({}) },
    { type: 'view', description: 'View tunnel token', product: 'cfd_tunnel', resource: 'token', verb: 'GET', uri: () => `/accounts/${account.id}/cfd_tunnel/${tunnel}/token`, items: 1, weight: 5, body: () => ({}) },
    { type: 'update', description: 'Update tunnel configuration', product: 'cfd_tunnel', resource: 'configuration', verb: 'PUT', uri: () => `/accounts/${account.id}/cfd_tunnel/${tunnel}/configurations`, items: 1, weight: 3, body: (id, n) => ({ request: { config: { ingress: [{ hostname: 'home.example.com', service: `http://localhost:${8080 + (n % 3)}` }, { service: 'http_status:404' }] } } }) },
    { type: 'create', description: 'Add member', product: 'members', resource: 'member', verb: 'POST', uri: () => `/accounts/${account.id}/members`, items: 20, weight: 1, body: () => ({ request: { email: 'new.colleague@example.com' } }) },
  ];
  const all = kinds.flatMap((k) => Array(k.weight).fill(k)), entries = [];
  // Busy in the last days, and less further back. The oldest ones are more than a year old.
  for (let i = 0, back = 0.002; back < 420; i++, back += 0.004 + 0.075 * roll(`gap ${i}`) * (1 + back / 9)) {
    const k = all[Math.floor(roll(`kind ${i}`) * all.length)], who = people[Math.min(4, Math.floor(roll(`who ${i}`) ** 1.7 * 5))], id = hex(`${k.description} ${Math.floor(roll(`item ${i}`) * k.items)}`), failed = k.type !== 'view' && roll(`failed ${i}`) < 0.08;
    entries.push({
      id: hex(`audit ${i}`), account, action: { type: k.type, description: k.description, result: failed ? 'failure' : 'success', time: new Date(Date.now() - back * DAY).toISOString() }, actor: who,
      raw: who.type === 'system' ? {} : { cf_ray_id: hex(`ray ${i}`).slice(0, 16), method: k.verb, status_code: failed ? (i % 3 ? 403 : 400) : 200, uri: k.uri(id), user_agent: who.context === 'dash' ? 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)' : 'wrangler/5.4.0' },
      resource: { id, product: k.product, type: k.resource, scope: k.zone ? 'zones' : 'accounts', ...k.body(id, i) }, ...(k.zone ? { zone } : {}),
    });
  }
  log = { of: db, entries };
  return entries;
}

const READ = { action_result: (e) => e.action.result, action_type: (e) => e.action.type, actor_email: (e) => e.actor.email, actor_token_name: (e) => e.actor.token_name, actor_type: (e) => e.actor.type, actor_context: (e) => e.actor.context, actor_ip_address: (e) => e.actor.ip_address, resource_product: (e) => e.resource.product, resource_type: (e) => e.resource.type, resource_id: (e) => e.resource.id, resource_scope: (e) => e.resource.scope, zone_name: (e) => e.zone?.name, raw_method: (e) => e.raw.method, raw_status_code: (e) => String(e.raw.status_code ?? ''), raw_cf_ray_id: (e) => e.raw.cf_ray_id };

export default async function ({ is, A, path, q, body, db, ok, fail, send, hex }) {
  let m;
  if (path === '/graphql' && body.query.includes('auditLogsGroups')) {
    if (db.audit?.figures === 'refused') return send(200, { data: null, errors: [{ message: 'not authorized for that account', path: ['viewer'] }] }), true;
    seed(db, hex);
    return false;
  }
  if (!path.includes('/logs/audit')) return false;
  const mine = path.includes(db.accounts[0].id), entries = mine ? seed(db, hex) : [];
  if (is(`GET ${A}/logs/audit/product_categories`)) return ok(AREAS), true;
  const between = (e) => e.action.time >= q.get('since') && e.action.time <= q.get('before'), limit = Number(q.get('limit') ?? 100), at = Number(q.get('cursor') || 0);
  if (!q.get('since') || !q.get('before')) return fail(400, 1001, 'since and before are required'), true;
  const page = (hits, more = {}) => ok(hits.slice(at, at + limit), { count: String(Math.min(limit, hits.length - at)), cursor: at + limit < hits.length ? String(at + limit) : '', ...more });
  if ((m = is(`GET ${A}/logs/audit/(\\w+)/history`))) {
    const e = entries.find((x) => x.id === m[2]);
    if (!e || q.get('action_time') !== e.action.time) return fail(404, 1002, 'audit log entry not found'), true;
    if (e.actor.type === 'system') return page([], { history_status: 'unavailable' }), true;
    return page(entries.filter((x) => between(x) && x.resource.id === e.resource.id), { history_status: e.resource.product === 'workers' ? 'approximate' : 'exact' }), true;
  }
  if (is(`GET ${A}/logs/audit`)) {
    // Cloudflare turns an area into its products, and adds those that are named beside it.
    const areas = q.getAll('product_category').map((value) => AREAS.find((a) => a.value === value));
    if (areas.includes(undefined)) return fail(400, 1001, 'unknown product category'), true;
    const wanted = [...areas.flatMap((a) => a.products.map((p) => p.value)), ...q.getAll('resource_product')];
    const checks = [...q].flatMap(([key, value]) => {
      const name = key.replace(/\.not$/, ''), not = key !== name;
      if (name === 'product_category' || key === 'resource_product') return [(e) => wanted.includes(e.resource.product)];
      return READ[name] ? [(e) => (READ[name](e) === value) !== not] : [];
    });
    return page(entries.filter((e) => between(e) && checks.every((c) => c(e)))), true;
  }
  return false;
}

export function graphql(query, variables, db) {
  if (!query.includes('auditLogsGroups')) return undefined;
  const mine = variables.account === db.accounts[0].id, crowd = new Set(), products = new Set();
  // Everybody counts where they appear for the first time, which is right for a total over all of it.
  const facts = () => (log?.of === db ? log.entries : []).map((e) => {
    const who = e.actor.email || e.actor.token_name || e.actor.type, fact = {
      t: Date.parse(e.action.time), n: 1, v: { actors: crowd.has(who) ? 0 : 1, products: products.has(e.resource.product) ? 0 : 1 },
      d: { actionResult: e.action.result, actionType: e.action.type, actionDescription: e.action.description, actorEmail: e.actor.email, actorTokenName: e.actor.token_name ?? '', actorType: e.actor.type, actorContext: e.actor.context, resourceProduct: e.resource.product, resourceType: e.resource.type, resourceId: e.resource.id, resourceScope: e.resource.scope, rawMethod: e.raw.method ?? '', rawStatusCode: e.raw.status_code ?? 0 },
    };
    crowd.add(who); products.add(e.resource.product);
    return fact;
  });
  return answer(query, variables, { auditLogsGroups: () => { crowd.clear(); products.clear(); return facts(); } }, mine);
}
