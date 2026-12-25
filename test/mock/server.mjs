// A small stateful stand-in for the Cloudflare API. All names and numbers are made up.
import { domainToASCII } from 'node:url';
import { createHash } from 'node:crypto';
import { readdirSync } from 'node:fs';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { resourceStore } from './resources.mjs';
import { problems } from './graphql.mjs';
import { createS3 } from './s3.mjs';

export const TOKEN = 'mock-token-0123456789-abcdefghij';
/** Another login, which only sees the second account. */
export const OTHER_TOKEN = 'mock-other-0123456789-klmnopqrst';
const hex = (seed) => createHash('md5').update(`mock ${seed}`).digest('hex');
const daysAgo = (d) => new Date(Date.now() - d * 86_400_000).toISOString();
const wave = (i, base, seed) => Math.round(base * (1 + 0.45 * Math.sin((i + seed) / 3.8) + 0.18 * Math.sin((i * seed) / 1.7)));

function seed() {
  const account = { id: hex(1), name: 'Acme Test Lab', type: 'standard' };
  const other = { id: hex(2), name: 'Second Account', type: 'standard' };
  const zone = (n, name, extra = {}) => ({ id: hex(n), name, status: 'active', paused: false, type: 'full', development_mode: 0, name_servers: ['ada.ns.example.net', 'bob.ns.example.net'], original_name_servers: [], created_on: daysAgo(n * 40), modified_on: daysAgo(2), activated_on: daysAgo(n * 39), plan: { name: 'Free Website' }, account, ...extra });
  const zones = [zone(3, 'example.com', { plan: { name: 'Pro Website' } }), zone(4, 'example.net'), zone(5, 'example.org', { paused: true }), zone(6, 'pending.example', { status: 'pending' })];
  const rec = (n, type, name, content, extra = {}) => ({ id: hex(100 + n), type, name, content, ttl: 1, proxied: false, proxiable: ['A', 'AAAA', 'CNAME'].includes(type), comment: null, tags: [], created_on: daysAgo(90), modified_on: daysAgo(3), meta: {}, ...extra });
  const records = [
    rec(1, 'A', 'example.com', '203.0.113.10', { proxied: true, comment: 'Main web server' }),
    rec(2, 'AAAA', 'example.com', '2001:db8::10', { proxied: true }),
    rec(3, 'CNAME', 'www.example.com', 'example.com', { proxied: true }),
    rec(4, 'CNAME', 'docs.example.com', 'acme-docs.pages.dev', { proxied: true }),
    rec(5, 'MX', 'example.com', 'mail.example.com', { priority: 10, ttl: 3600 }),
    rec(6, 'TXT', 'example.com', '"v=spf1 include:_spf.example.net ~all"', { ttl: 3600 }),
    rec(7, 'TXT', '_dmarc.example.com', '"v=DMARC1; p=quarantine; rua=mailto:postmaster@example.com"', { ttl: 3600 }),
    rec(8, 'SRV', '_sip._tcp.example.com', '5 5060 sip.example.com', { data: { priority: 10, weight: 5, port: 5060, target: 'sip.example.com' }, ttl: 300 }),
    rec(9, 'CAA', 'example.com', '0 issue "letsencrypt.org"', { data: { flags: 0, tag: 'issue', value: 'letsencrypt.org' }, ttl: 300 }),
    rec(10, 'A', 'ssh.example.com', '203.0.113.22', { ttl: 300 }),
    ...Array.from({ length: 12 }, (_, i) => rec(20 + i, 'A', `node-${i + 1}.example.com`, `198.51.100.${i + 1}`, { ttl: 300 })),
  ];
  const stage = (name, status) => ({ name, status, started_on: daysAgo(1), ended_on: daysAgo(1) });
  const dep = (n, env, message, latest_stage, extra = {}) => ({ id: `${hex(200 + n).slice(0, 8)}-0000-4000-8000-${hex(200 + n).slice(0, 12)}`, short_id: hex(200 + n).slice(0, 8), url: `https://${hex(200 + n).slice(0, 8)}.acme-docs.pages.dev`, environment: env, created_on: daysAgo(n), aliases: null, is_skipped: false, latest_stage, deployment_trigger: { type: 'github:push', metadata: { branch: env === 'production' ? 'main' : 'new-nav', commit_hash: hex(300 + n), commit_message: message } }, ...extra });
  const deployments = [
    dep(1, 'production', 'Add search to the docs', stage('deploy', 'success')),
    dep(2, 'preview', 'Try a new navigation', stage('build', 'failure')),
    dep(4, 'production', 'Fix broken links', stage('deploy', 'success')),
    dep(9, 'production', 'First version', stage('deploy', 'success')),
  ];
  const settings = { development_mode: 'off', cache_level: 'aggressive', browser_cache_ttl: 14400, always_online: 'on', ssl: 'full', always_use_https: 'on', min_tls_version: '1.2', automatic_https_rewrites: 'on', opportunistic_encryption: 'on', security_level: 'medium', browser_check: 'on', email_obfuscation: 'on', hotlink_protection: 'off', http3: 'on', '0rtt': 'off', websockets: 'on', ipv6: 'on', rocket_loader: 'off' };
  return {
    logins: { [TOKEN]: {}, [OTHER_TOKEN]: { accounts: [other.id], expires_on: daysAgo(-9) } },
    accounts: [account, other], zones, records, settings, deployments, dnssec: { status: 'disabled', ds: null },
    routes: [{ id: hex(400), pattern: 'example.com/api/*', script: 'api-gateway' }],
    pagerules: [{ id: hex(401), status: 'active', priority: 1, targets: [{ target: 'url', constraint: { operator: 'matches', value: 'example.com/static/*' } }], actions: [{ id: 'cache_level', value: 'cache_everything' }] }],
    rulesets: [{ id: hex(402), name: 'default', kind: 'zone', phase: 'http_request_firewall_custom', description: '', rules: [{ id: 'r1', description: 'Challenge logins from outside', expression: '(http.request.uri.path eq "/login" and not ip.src.country in {"LK"})', action: 'managed_challenge', enabled: true }] }, { id: hex(403), name: 'Managed', kind: 'managed', phase: 'http_request_firewall_managed' }],
    emailRules: [{ tag: hex(404), id: hex(404), name: 'hello', enabled: true, priority: 0, matchers: [{ type: 'literal', field: 'to', value: 'hello@example.com' }], actions: [{ type: 'forward', value: ['inbox@example.net'] }] }, { tag: hex(405), id: hex(405), name: '', enabled: false, matchers: [{ type: 'all' }], actions: [{ type: 'drop' }] }],
    workers: ['api-gateway', 'image-resizer', 'nightly-report'].map((id, i) => ({ id, created_on: daysAgo(100), modified_on: daysAgo(i * 3 + 0.2), handlers: i === 2 ? ['scheduled'] : ['fetch'], has_assets: i === 1, last_deployed_from: 'wrangler', compatibility_date: '2026-09-01' })),
    workerDeployments: [3, 2, 1].map((n) => ({ id: `${hex(500 + n).slice(0, 8)}-0000-4000-8000-000000000000`, created_on: daysAgo((3 - n) * 4 + 0.2), source: 'wrangler', strategy: 'percentage', author_email: 'dev@example.com', annotations: { 'workers/message': ['First release', 'Add caching', 'Faster routing'][n - 1] }, versions: [{ version_id: hex(600 + n), percentage: 100 }] })),
    subdomain: { enabled: true, previews_enabled: false }, crons: [{ cron: '0 3 * * *' }], secrets: [{ name: 'API_KEY', type: 'secret_text' }],
    projects: [{ id: hex(700), name: 'acme-docs', subdomain: 'acme-docs.pages.dev', domains: ['acme-docs.pages.dev', 'docs.example.com'], created_on: daysAgo(200), latest_deployment: deployments[0], canonical_deployment: deployments[0] }, { id: hex(701), name: 'landing', subdomain: 'landing.pages.dev', domains: ['landing.pages.dev'], created_on: daysAgo(20), latest_deployment: null, canonical_deployment: null }],
    buckets: [{ name: 'media', creation_date: daysAgo(300), location: 'apac', storage_class: 'Standard' }, { name: 'backups', creation_date: daysAgo(120), location: 'weur', storage_class: 'InfrequentAccess' }],
    objects: new Map([['logo.svg', '<svg/>'], ['images/team/photo one.jpg', 'x'.repeat(48_213)], ['images/hero.webp', 'y'.repeat(182_400)], ['notes#1?.txt', 'odd name'], ['report.csv', 'a,b\n1,2\n']]),
    r2dev: { bucketId: hex(702), domain: `pub-${hex(702)}.r2.dev`, enabled: false },
    namespaces: [{ id: hex(710), title: 'sessions', supports_url_encoding: true }, { id: hex(711), title: 'feature-flags', supports_url_encoding: true }],
    kv: new Map([['config:theme', { value: '{"dark":true,"accent":"cyan"}', metadata: { owner: 'web' }, expiration: Math.floor(Date.now() / 1000) + 90_000 }], ['config:limits', { value: '{"success":false,"errors":["just data"]}' }], ['user/42', { value: 'plain text value' }], ['blob', { value: Buffer.from([0xff, 0xd8, 0xff, 0x00, 0x10]) }]]),
    databases: [{ uuid: '11111111-2222-4333-8444-555555555555', name: 'shop', created_at: daysAgo(60), file_size: 1_843_200, num_tables: 2, version: 'production' }],
    queues: [{ queue_id: hex(720), queue_name: 'emails', created_on: daysAgo(30), producers_total_count: 1, consumers_total_count: 1, settings: { delivery_paused: false, message_retention_period: 345_600 } }],
    tunnels: [{ id: hex(730), name: 'home-server', status: 'healthy', created_at: daysAgo(50), conns_active_at: daysAgo(6), connections: [{ colo_name: 'cmb01' }, { colo_name: 'sin02' }] }, { id: hex(731), name: 'old-laptop', status: 'down', created_at: daysAgo(250), conns_active_at: null, connections: [] }],
  };
}

function graphql(db, { query, variables }) {
  const hourly = query.includes('httpRequests1hGroups');
  if (query.includes('HomeTraffic')) {
    return { viewer: { zones: variables.zones.map((zoneTag, z) => ({ zoneTag, days: Array.from({ length: 7 }, (_, i) => ({ dimensions: { date: daysAgo(6 - i).slice(0, 10) }, sum: { requests: wave(i * 3, 42_000 / (z + 1), z + 2) } })) })) } };
  }
  if (query.includes('workersInvocationsAdaptive')) {
    const start = Date.parse(variables.since);
    // Leaves hours out on purpose, as Cloudflare does when nothing ran.
    const hours = Array.from({ length: Math.ceil((Date.now() - start) / 3_600_000) }, (_, i) => i).filter((i) => i % 7 !== 3).map((i) => ({ dimensions: { datetimeHour: new Date(start + i * 3_600_000).toISOString().replace('.000', '') }, sum: { requests: wave(i, 900, 3), errors: i % 5 === 0 ? 9 : 1 } }));
    return { viewer: { accounts: [{ hours, total: [{ quantiles: { cpuTimeP50: 1840, cpuTimeP99: 12_730 } }] }] } };
  }
  const count = hourly ? 24 : Number(query.match(/limit: (\d+)/)[1]);
  return { viewer: { zones: [{ groups: Array.from({ length: count }, (_, i) => {
    const requests = wave(i, hourly ? 5200 : 96_000, 2);
    const slot = hourly ? new Date(Math.floor(Date.now() / 3_600_000 - (count - 1 - i)) * 3_600_000).toISOString().replace('.000', '') : daysAgo(count - 1 - i).slice(0, 10);
    return { dimensions: { slot }, uniq: { uniques: Math.round(requests / 14) }, sum: { requests, cachedRequests: Math.round(requests * 0.68), bytes: requests * 31_000, cachedBytes: requests * 24_000, threats: i % 6, pageViews: Math.round(requests / 9), countryMap: [['LK', 0.34], ['IN', 0.22], ['US', 0.2], ['DE', 0.1], ['GB', 0.08], ['T1', 0.03], ['XX', 0.03]].map(([clientCountryName, share]) => ({ clientCountryName, requests: Math.round(requests * share) })), responseStatusMap: [[200, 0.82], [304, 0.09], [404, 0.05], [301, 0.03], [522, 0.01]].map(([edgeResponseStatus, share]) => ({ edgeResponseStatus, requests: Math.round(requests * share) })) } };
  }) }] } };
}

const folder = join(import.meta.dirname, 'parts');
const modules = await Promise.all(readdirSync(folder).filter((f) => f.endsWith('.mjs')).map((f) => import(pathToFileURL(join(folder, f)).href)));
const parts = modules.map((m) => m.default).filter(Boolean);

export async function startMock({ port = 0 } = {}) {
  const db = seed();
  const products = resourceStore();
  db.products = products.store;
  const log = [];
  db.s3 = createS3({ tokens: () => Object.keys(db.logins).map((token) => [token, hex(9)]), objects: db.objects });
  for (const [key, days] of [['videos/launch film, final cut.mp4', 2], ['server/2026-12-19.tar', 5]]) db.s3.uploads.set(`left-${days}`, { key, parts: new Map(), started: daysAgo(days) });
  const server = createServer(async (req, res) => {
    const chunks = [];
    // The app may cancel an upload in the middle.
    try { for await (const c of req) chunks.push(c); } catch { return; }
    const raw = Buffer.concat(chunks);
    const url = new URL(req.url, 'http://x');
    const path = url.pathname.replace('/client/v4', '');
    const q = url.searchParams;
    const type = req.headers['content-type'] ?? '';
    const toS3 = path.startsWith('/s3/');
    const body = !toS3 && type.includes('json') && raw.length ? JSON.parse(raw) : undefined;
    // Parts of large files are not kept.
    log.push({ method: req.method, path, query: Object.fromEntries(q), body, raw: toS3 ? undefined : raw, size: raw.length, headers: req.headers });
    // A test can keep an answer back.
    await db.hold?.(req.method, path);
    if (toS3) return db.s3.handle(req, raw, res);
    // Files of D1 wait at addresses that carry their own signature (parts/moving-data.mjs).
    if (path.startsWith('/signed/')) return modules.find((m) => m.signed).signed({ method: req.method, path, q, headers: req.headers, raw, res, db });

    const send = (status, value) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(value)); };
    const ok = (result, result_info) => send(200, { success: true, errors: [], messages: [], result, ...(result_info ? { result_info } : {}) });
    const fail = (status, code, message) => send(status, { success: false, errors: [{ code, message }], messages: [], result: null });
    const paged = (list) => {
      const per = Number(q.get('per_page') ?? 20), page = Number(q.get('page') ?? 1);
      return ok(list.slice((page - 1) * per, page * per), { page, per_page: per, count: Math.min(per, list.length), total_count: list.length, total_pages: Math.ceil(list.length / per) });
    };
    const bytes = (data, contentType = 'application/octet-stream') => { res.writeHead(200, { 'content-type': contentType }); res.end(data); };

    // Files of a Pages site take a login of their own instead of the token (parts/direct-uploads.mjs).
    if (path.startsWith('/pages/assets/') ? !req.headers.authorization?.startsWith('Bearer mock.') : !db.logins[req.headers.authorization?.slice(7)]) return fail(path === '/user/tokens/verify' ? 401 : 403, 1000, 'Invalid API Token');
    const login = db.logins[req.headers.authorization?.slice(7)] ?? {};
    const reaches = (account) => !login.accounts || !account || login.accounts.includes(account);
    if (!reaches(path.match(/^\/accounts\/(\w{32})/)?.[1]) || !reaches(db.zones.find((z) => path.startsWith(`/zones/${z.id}`))?.account.id)) return fail(403, 9109, 'Unauthorized to access requested resource');
    const route = `${req.method} ${path}`;
    let m;
    const is = (pattern) => (m = route.match(new RegExp(`^${pattern}$`)));
    const A = '/accounts/([0-9a-f]{32})', Z = '/zones/([0-9a-f]{32})';

    // Parts match like this server does: is('GET ${A}/things/(\\w+)') returns the match or null.
    const match = (pattern) => route.match(new RegExp(`^${pattern}$`));
    for (const part of parts) if (await part({ is: match, A, Z, path, q, body, raw, headers: req.headers, method: req.method, db, ok, fail, paged, bytes, send, res, hex, daysAgo })) return;

    if (route === 'POST /graphql') {
      const wrong = problems(body.query, body.variables);
      if (wrong.length) { console.error(`GraphQL: ${wrong.join('; ')} (${body.query.replace(/\s+/g, ' ').slice(0, 160)})`); return send(200, { data: null, errors: wrong.map((message) => ({ message })) }); }
      const data = modules.reduce((hit, m) => hit ?? m.graphql?.(body.query, body.variables, db), undefined);
      return send(200, { data: data ?? graphql(db, body), errors: null });
    }
    if (route === 'GET /user/tokens/verify') return ok({ id: hex(9), status: login.status ?? 'active', expires_on: login.expires_on });
    if (route === 'GET /accounts') return paged(db.accounts.filter((a) => reaches(a.id)));
    if (route === 'GET /zones') return paged(db.zones.filter((z) => reaches(z.account.id) && (!q.get('account.id') || z.account.id === q.get('account.id'))));
    if (route === 'POST /zones') { const z = { ...db.zones[3], id: hex(77), name: body.name }; db.zones.push(z); return ok(z); }
    if (is(`GET ${Z}`)) { const z = db.zones.find((x) => x.id === m[1]); return z ? ok(z) : fail(404, 1001, 'Invalid zone identifier'); }
    if (is(`PUT ${Z}/activation_check`)) return ok({ id: m[1] });
    if (is(`GET ${Z}/dns_records`)) return paged(db.records);
    if (is(`GET ${Z}/dns_records/export`)) return bytes(db.records.map((r) => `${r.name}. ${r.ttl} IN ${r.type} ${r.content}`).join('\n'), 'text/plain');
    if (is(`POST ${Z}/dns_records/import`)) return type.startsWith('multipart/form-data') && raw.includes('name="file"') ? ok({ recs_added: 1, total_records_parsed: 1 }) : fail(400, 9207, 'Request body is invalid.');
    if (is(`POST ${Z}/dns_records/batch`)) { const ids = body.deletes.map((d) => d.id); db.records = db.records.filter((r) => !ids.includes(r.id)); return ok({ deletes: body.deletes }); }
    if (is(`POST ${Z}/dns_records`)) {
      if (db.records.some((r) => r.name === body.name && r.type === body.type && r.content === body.content)) return fail(400, 81058, 'An identical record already exists.');
      const r = { id: hex(`record ${log.length}`), proxiable: ['A', 'AAAA', 'CNAME'].includes(body.type), modified_on: daysAgo(0), ...body, name: /[^\x00-\x7f]/.test(body.name) ? domainToASCII(body.name) || body.name : body.name, content: body.content ?? Object.values(body.data).join(' ') };
      db.records.unshift(r); return ok(r);
    }
    if (is(`PATCH ${Z}/dns_records/(\\w+)`)) { const r = db.records.find((x) => x.id === m[2]); Object.assign(r, body); return ok(r); }
    if (is(`GET ${Z}/dnssec`)) return ok(db.dnssec);
    if (is(`PATCH ${Z}/dnssec`)) { db.dnssec = body.status === 'active' ? { status: 'pending', ds: 'example.com. 3600 IN DS 2371 13 2 ABCDEF0123456789' } : { status: 'disabled', ds: null }; return ok(db.dnssec); }
    if (is(`GET ${Z}/settings/(\\w+)`)) return ok({ id: m[2], value: db.settings[m[2]], editable: m[2] !== 'always_online', modified_on: null });
    if (is(`PATCH ${Z}/settings/(\\w+)`)) { db.settings[m[2]] = body.value; return ok({ id: m[2], value: body.value, editable: true }); }
    if (is(`POST ${Z}/purge_cache`)) return ok({ id: m[1] });
    if (is(`GET ${Z}/workers/routes`)) return ok(db.routes);
    if (is(`POST ${Z}/workers/routes`)) { db.routes.push({ id: hex(410), ...body }); return ok({ id: hex(410) }); }
    if (is(`GET ${Z}/pagerules`)) return ok(db.pagerules);
    if (is(`PATCH ${Z}/pagerules/(\\w+)`)) { Object.assign(db.pagerules[0], body); return ok(db.pagerules[0]); }
    if (is(`GET ${Z}/rulesets`)) return ok(db.rulesets.map(({ rules: _r, ...r }) => r));
    if (is(`GET ${Z}/rulesets/(\\w+)`)) return ok(db.rulesets.find((r) => r.id === m[2]));
    if (is(`GET ${Z}/email/routing`)) return ok({ enabled: true, status: 'ready', name: 'example.com' });
    if (is(`GET ${Z}/email/routing/rules`)) return paged(db.emailRules);
    if (is(`GET ${A}/email/routing/addresses`)) return paged([{ email: 'inbox@example.net', verified: daysAgo(10) }, { email: 'new@example.net', verified: null }]);

    if (is(`GET ${A}/workers/scripts`)) return ok(m[1] === db.accounts[0].id ? db.workers : []);
    if (is(`GET ${A}/workers/subdomain`)) return ok({ subdomain: 'acme-lab' });
    if (is(`GET ${A}/workers/domains`) && q.get('service')) return ok([{ id: 'd1', hostname: 'api.example.com', service: q.get('service') }]);
    if (is(`GET ${A}/workers/scripts/([\\w-]+)/deployments`)) return ok({ deployments: db.workerDeployments });
    if (is(`POST ${A}/workers/scripts/([\\w-]+)/deployments`)) { db.workerDeployments.unshift({ ...db.workerDeployments[0], id: `${hex(555).slice(0, 8)}-1`, created_on: daysAgo(0), ...body }); return ok({}); }
    if (is(`GET ${A}/workers/scripts/([\\w-]+)/settings`)) return ok({ compatibility_date: '2026-09-01', compatibility_flags: ['nodejs_compat'], bindings: [{ type: 'kv_namespace', name: 'SESSIONS', namespace_id: hex(710) }, { type: 'd1', name: 'DB', id: db.databases[0].uuid }, { type: 'secret_text', name: 'API_KEY' }] });
    if (is(`GET ${A}/workers/scripts/([\\w-]+)/subdomain`)) return ok(db.subdomain);
    if (is(`POST ${A}/workers/scripts/([\\w-]+)/subdomain`)) { db.subdomain = body; return ok(body); }
    if (is(`GET ${A}/workers/scripts/([\\w-]+)/schedules`)) return ok({ schedules: db.crons });
    if (is(`PUT ${A}/workers/scripts/([\\w-]+)/schedules`)) { db.crons = body; return ok({ schedules: body }); }
    if (is(`GET ${A}/workers/scripts/([\\w-]+)/secrets`)) return ok(db.secrets);
    if (is(`PUT ${A}/workers/scripts/([\\w-]+)/secrets`)) { db.secrets.push({ name: body.name, type: body.type }); return ok({ name: body.name }); }
    if (is(`GET ${A}/workers/scripts/([\\w-]+)/content/v2`)) return bytes('export default {\n  async fetch(request, env) {\n    return new Response("Hello");\n  },\n};\n', 'application/javascript');

    if (is(`GET ${A}/pages/projects`)) return Number(q.get('per_page')) > 10 ? fail(400, 8000024, 'Invalid list options provided.') : paged(m[1] === db.accounts[0].id ? db.projects : []);
    if (is(`GET ${A}/pages/projects/([\\w-]+)`)) return ok(db.projects.find((p) => p.name === m[2]));
    if (is(`GET ${A}/pages/projects/([\\w-]+)/deployments`)) return paged(db.deployments);
    if (is(`GET ${A}/pages/projects/([\\w-]+)/deployments/([\\w-]+)`)) return ok(db.deployments.find((d) => d.id === m[3]));
    if (is(`POST ${A}/pages/projects/([\\w-]+)/deployments/([\\w-]+)/(retry|rollback)`)) return ok(db.deployments[0]);
    if (is(`GET ${A}/pages/projects/([\\w-]+)/deployments/([\\w-]+)/history/logs`)) return ok({ total: 3, includes_container_logs: true, data: ['Cloning repository...', 'Executing user command: npm run build', 'Success: Assets published!'].map((line) => ({ ts: daysAgo(1), line })) });
    if (is(`GET ${A}/pages/projects/([\\w-]+)/domains`)) return paged([{ id: 'x', name: 'docs.example.com', status: 'active' }]);

    const juris = req.headers['cf-r2-jurisdiction'] ?? 'default';
    if (is(`GET ${A}/r2/buckets`)) return ok({ buckets: juris === 'default' && m[1] === db.accounts[0].id ? db.buckets : [] }, { per_page: 1000 });
    if (is(`GET ${A}/r2/buckets/([\\w-]+)/domains/managed`)) return ok(db.r2dev);
    if (is(`PUT ${A}/r2/buckets/([\\w-]+)/domains/managed`)) { db.r2dev.enabled = body.enabled; return ok(db.r2dev); }
    if (is(`GET ${A}/r2/buckets/([\\w-]+)/domains/custom`)) return ok({ domains: [{ domain: 'media.example.com', enabled: true }] });
    if (is(`DELETE ${A}/r2/buckets/([\\w-]+)`)) return fail(409, 10008, 'The bucket you tried to delete is not empty');
    if (is(`GET ${A}/r2/buckets/([\\w-]+)/objects`)) {
      const prefix = q.get('prefix') ?? '', keys = [...db.objects.keys()].filter((k) => k.startsWith(prefix)).sort();
      const nested = (k) => q.has('delimiter') && k.slice(prefix.length).includes('/');
      const delimited = [...new Set(keys.filter(nested).map((k) => prefix + k.slice(prefix.length).split('/')[0] + '/'))];
      return ok(keys.filter((k) => !nested(k)).map((key) => ({ key, size: Buffer.byteLength(db.objects.get(key)), last_modified: daysAgo(5), etag: 'e', http_metadata: { contentType: key.endsWith('.svg') ? 'image/svg+xml' : 'application/octet-stream' }, storage_class: 'Standard' })), { delimited, is_truncated: false, per_page: 500 });
    }
    if (is(`(GET|PUT|DELETE) ${A}/r2/buckets/([\\w-]+)/objects/([^/]+)`)) {
      const key = decodeURIComponent(m[4]);
      if (m[1] === 'PUT') { db.objects.set(key, raw); return ok({ key, size: String(raw.length) }); }
      if (!db.objects.has(key)) return fail(404, 10007, 'The specified key does not exist.');
      if (m[1] === 'GET') return bytes(db.objects.get(key));
      db.objects.delete(key); return ok({ key });
    }

    if (is(`GET ${A}/storage/kv/namespaces`)) return paged(m[1] === db.accounts[0].id ? db.namespaces : []);
    if (is(`GET ${A}/storage/kv/namespaces/(\\w+)`)) return ok(db.namespaces.find((n) => n.id === m[2]));
    if (is(`GET ${A}/storage/kv/namespaces/(\\w+)/keys`)) return ok([...db.kv].filter(([k]) => k.startsWith(q.get('prefix') ?? '')).map(([name, v]) => ({ name, ...(v.metadata ? { metadata: v.metadata } : {}), ...(v.expiration ? { expiration: v.expiration } : {}) })), { count: db.kv.size, cursor: '' });
    if (is(`(GET|PUT|DELETE) ${A}/storage/kv/namespaces/(\\w+)/values/([^/]+)`)) {
      const key = decodeURIComponent(m[4]);
      if (m[1] === 'GET') return db.kv.has(key) ? bytes(db.kv.get(key).value) : fail(404, 10009, 'get: \'key not found\'');
      if (m[1] === 'DELETE') { db.kv.delete(key); return ok(null); }
      const entry = {};
      if (type.startsWith('multipart/form-data')) {
        const form = await new Response(raw, { headers: { 'content-type': type } }).formData();
        entry.value = form.get('value'); entry.metadata = JSON.parse(form.get('metadata'));
      } else entry.value = raw.toString();
      if (q.get('expiration')) entry.expiration = Number(q.get('expiration'));
      if (q.get('expiration_ttl')) entry.expiration = Math.floor(Date.now() / 1000) + Number(q.get('expiration_ttl'));
      db.kv.set(key, entry); return ok(null);
    }

    if (is(`GET ${A}/d1/database`)) return paged(m[1] === db.accounts[0].id ? db.databases : []);
    if (is(`GET ${A}/d1/database/([\\w-]+)`)) return ok(db.databases[0]);
    if (is(`POST ${A}/d1/database/([\\w-]+)/raw`)) {
      const meta = { duration: 0.42, rows_read: 3, rows_written: 0, changes: 0 };
      const table = (columns, rows, extra = {}) => ok([{ success: true, results: { columns, rows }, meta: { ...meta, ...extra } }]);
      if (body.sql.includes('sqlite_master')) return table(['name', 'type'], [['customers', 'table'], ['orders', 'table']]);
      if (/^select \* from "/i.test(body.sql)) return table(['id', 'email', 'city', 'notes'], [[1, 'ann@example.com', 'Colombo', null], [2, 'ben@example.com', 'Kandy', 'Prefers email'], [3, 'cara@example.com', 'Galle', null]]);
      if (/^delete/i.test(body.sql)) return table([], [], { changes: 1, rows_written: 1 });
      return fail(400, 7500, `near "${body.sql.split(' ')[0]}": syntax error at offset 0: SQLITE_ERROR`);
    }
    if (is(`GET ${A}/cfd_tunnel`)) return paged(db.tunnels);
    if (is(`GET ${A}/cfd_tunnel/(\\w+)/token`)) return ok('mock-tunnel-token');
    if (is(`GET ${A}/logs/audit`)) return ok([['create', 'Create DNS record', 'dns'], ['update', 'Change zone setting', 'zones'], ['delete', 'Delete Worker route', 'workers']].map(([t, description, product], i) => ({ id: `a${i}`, action: { type: t, description, result: i === 2 ? 'failure' : 'success', time: daysAgo(i * 0.7) }, actor: { email: 'dev@example.com', type: 'user', ip_address: '203.0.113.99' }, resource: { product, type: 'record' }, zone: { name: 'example.com' } })), { count: '3', cursor: '' });
    // The token deliberately lacks this permission, to show how the app explains it.
    if (is(`GET ${A}/logpush/jobs`)) return fail(403, 10000, 'Authentication error');
    const product = products.answer(req.method, path, q, body);
    if (product) return ok(product.result, product.info);
    return fail(404, 7003, `No mock route for ${route}`);
  });
  server.on('upgrade', (req, socket) => { for (const m of modules) m.upgrade?.(req, socket, db); });
  await new Promise((r) => server.listen(port, '127.0.0.1', r));
  return { base: `http://127.0.0.1:${server.address().port}/client/v4`, db, log, close: () => { server.closeAllConnections(); server.close(); } };
}
