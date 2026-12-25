// Rows, figures and settings of D1, KV, R2, Hyperdrive, Pipelines and the secrets store. Names and numbers are made up.
// A test can set db.refuseData to an expression for paths, or for the text of GraphQL queries, that the token may not use.
import { raw as sqlite } from '../d1.mjs';
import { answer, chance, hours } from '../figures.mjs';
import { SEEDS } from '../seeds.mjs';

const DAY = 86_400_000;
const SHOP = '11111111-2222-4333-8444-555555555555', NEWS = '22222222-3333-4444-8555-666666666666', OLD = '33333333-4444-4555-8666-777777777777';
const { 'pipelines/pipelines': PIPELINES, 'pipelines/streams': STREAMS, 'pipelines/sinks': SINKS, 'hyperdrive/hyperdrive': CONFIGS } = SEEDS;

function setup(db, hex, daysAgo) {
  if (db.stores) return db.stores;
  db.databases.push(
    { uuid: NEWS, name: 'newsletter', created_at: daysAgo(210), file_size: 412_000_000, num_tables: 7, version: 'production' },
    { uuid: OLD, name: 'old-reports-2024', created_at: daysAgo(640), file_size: 36_864, num_tables: 1, version: 'production' },
  );
  db.buckets.push({ name: 'customer-files', creation_date: daysAgo(44), location: 'weur', storage_class: 'Standard', jurisdiction: 'eu' });
  const certificate = (name, ca, days) => ({ id: `${hex(`mtls ${name}`).slice(0, 8)}-0000-4000-8000-000000000000`, name, ca, type: 'custom', issuer: 'CN=Example Root', expires_on: daysAgo(-days), uploaded_on: daysAgo(40) });
  return (db.stores = {
    ai: true, jobs: new Map(), local: new Set(['media']), bound: new Set(),
    events: new Map([['media', [{ queueId: hex(720), queueName: 'emails', rules: [{ ruleId: 'r1', actions: ['PutObject', 'CompleteMultipartUpload', 'CopyObject'], prefix: 'images/', suffix: '.jpg', createdAt: daysAgo(12) }] }]]]),
    sippy: new Map([['backups', { enabled: true, source: { provider: 'aws', region: 'eu-central-1', bucket: 'old-backups.example' }, destination: { provider: 'r2', bucket: 'backups', accessKeyId: 'made-up-key-id' } }]]),
    certificates: [certificate('Database authority', true, 900), certificate('Hyperdrive client', false, 200), certificate('Old client', false, -20)],
    services: [{ service_id: 'a1b2c3d4-0000-4000-8000-000000000001', name: 'warehouse-db', type: 'tcp', tcp_port: 5432, app_protocol: 'postgresql', host: { hostname: 'warehouse.internal.example.net', resolver_network: { tunnel_id: db.tunnels[0].id } } }],
  });
}

const QUERIES = [
  ['SELECT * FROM orders WHERE paid_at IS NULL ORDER BY id DESC LIMIT ?', 41_200, 18.4, 1_240_000, 412_000, 0],
  ['SELECT count(*) FROM orders', 9200, 6.1, 1_196_000, 9200, 0],
  ['SELECT * FROM customers WHERE city = ?', 12_400, 2.9, 148_800, 18_600, 0],
  ['SELECT customers.email, sum(orders.total_cents)\nFROM orders\nJOIN customers ON customers.id = orders.customer_id\nWHERE orders.paid_at > ?\nGROUP BY customers.id', 640, 24.8, 92_000, 7040, 0],
  ['SELECT * FROM customers WHERE id = ?', 88_300, 0.21, 88_300, 88_300, 0],
  ['INSERT INTO orders (customer_id, total_cents) VALUES (?, ?)', 5120, 1.4, 0, 0, 10_240],
  ['UPDATE orders SET paid_at = ? WHERE id = ?', 4890, 0.9, 4890, 0, 4890],
].map(([query, executions, avg_duration_ms, rows_read, rows_returned, rows_written]) => ({ query, executions, avg_duration_ms, total_duration_ms: avg_duration_ms * executions, rows_read, rows_returned, rows_written }));

export default async function ({ is, A, q, body, headers, method, path, db, ok, fail, send, hex, daysAgo }) {
  const s = setup(db, hex, daysAgo), main = db.accounts[0].id, yes = (...args) => (ok(...args), true), no = (...args) => (fail(...args), true);
  let m;
  if (path === '/graphql' && db.refuseData?.test(body.query)) return send(200, { data: null, errors: [{ message: 'not authorized for that account' }] }), true;
  if (path !== '/graphql' && db.refuseData?.test(path)) return no(403, 10000, 'Authentication error');

  /* ---------- D1 ---------- */
  if ((m = is(`POST ${A}/d1/database/([\\w-]+)/raw`))) {
    if (!body.sql || /CREATE VIRTUAL TABLE/.test(body.sql)) return false;
    if (!db.databases.some((d) => d.uuid === m[2])) return no(404, 7404, 'The database could not be found');
    try { return yes(sqlite(db, m[2], body)); } catch (e) { return no(400, 7500, e.message); }
  }
  if (is(`GET ${A}/d1/insights/databases`)) {
    const facts = path.includes(main) ? FACTS.d1AnalyticsAdaptiveGroups().filter((f) => f.t >= Date.parse(q.get('since')) && f.t < Date.parse(q.get('until') ?? new Date().toISOString())) : [];
    const rows = [...Map.groupBy(facts, (f) => f.d.databaseId)].map(([database_id, list]) => ({ database_id, database_name: db.databases.find((d) => d.uuid === database_id)?.name ?? null, queries: list.reduce((n, f) => n + f.n, 0), rows_read: list.reduce((n, f) => n + f.v.rowsRead, 0), rows_written: list.reduce((n, f) => n + f.v.rowsWritten, 0) }));
    const by = q.get('order_by') ?? 'rows_read';
    return yes(rows.sort((a, b) => b[by] - a[by]).slice(0, Number(q.get('limit') ?? 20)));
  }
  if (is(`GET ${A}/d1/insights/queries`)) {
    const by = { rows_read: 'rows_read', duration: 'total_duration_ms', executions: 'executions' }[q.get('order_by') ?? 'rows_read'];
    const part = Math.min(7, (Date.parse(q.get('until')) - Date.parse(q.get('since'))) / DAY) / 7;
    return yes(q.get('database_id') === SHOP ? QUERIES.map((x) => ({ ...x, ...Object.fromEntries(['executions', 'total_duration_ms', 'rows_read', 'rows_returned', 'rows_written'].map((k) => [k, Math.round(x[k] * part)])) })).sort((a, b) => b[by] - a[by]) : []);
  }
  if ((m = is(`(GET|PUT) ${A}/d1/insights/settings`))) { if (m[1] === 'PUT') s.ai = body.ai_enabled; return yes({ ai_enabled: s.ai }); }
  if (is(`GET ${A}/d1/insights/recommendations`)) {
    const items = [{
      id: 'recommendation-1', summary: 'Add an index on orders.paid_at', priority: 'high', generated_at: daysAgo(0.6), reasoning: 'The query looks for orders that are not paid yet, but no index has the column paid_at. SQLite therefore reads every row of the table.',
      suggestions: [{ kind: 'create_index', sql: 'CREATE INDEX IF NOT EXISTS idx_orders_paid_at ON orders (paid_at);' }], impacted_queries: [0, 3].map((i) => ({ query: QUERIES[i].query, metrics: { execution_count: QUERIES[i].executions, p95_query_duration_ms: QUERIES[i].avg_duration_ms * 2.4, total_rows_read: QUERIES[i].rows_read, total_rows_written: 0 } })),
    }, {
      id: 'recommendation-2', summary: 'Add an index on customers.city', priority: 'low', generated_at: daysAgo(2), reasoning: 'The table is still small, so the index helps only a little today.',
      suggestions: [{ kind: 'create_index', sql: 'CREATE INDEX IF NOT EXISTS idx_customers_city ON customers (city);' }], impacted_queries: [{ query: QUERIES[2].query, metrics: { execution_count: QUERIES[2].executions, p95_query_duration_ms: 5.2, total_rows_read: QUERIES[2].rows_read, total_rows_written: 0 } }],
    }];
    return yes({ recommendations: { items: s.ai && q.get('database_id') === SHOP ? items : [] } });
  }

  /* ---------- R2 ---------- */
  const B = `${A}/r2/buckets/([\\w-]+)`, E = `${A}/event_notifications/r2/([\\w-]+)/configuration`, juris = headers['cf-r2-jurisdiction'] ?? 'default';
  const bucket = (name) => db.buckets.find((b) => b.name === name && (b.jurisdiction ?? 'default') === juris);
  if ((m = is(`PATCH ${B}`))) { const b = bucket(m[2]); if (!b) return no(404, 10006, 'The specified bucket does not exist.'); b.storage_class = headers['cf-r2-storage-class']; return yes(b); }
  if (q.get('jobType') === 'storageClassMigration' && (m = is(`GET ${B}/jobs`))) {
    const jobs = s.jobs.get(m[2]) ?? [];
    for (const j of jobs) if (j.status === 'ENQUEUED') j.status = 'RUNNING'; else if (j.status === 'RUNNING') { j.storageClassMigration.migratedObjects += 41_000; if (j.storageClassMigration.migratedObjects >= 123_000) j.status = 'COMPLETED'; }
    return yes({ jobs });
  }
  if (body?.jobType === 'storageClassMigration' && (m = is(`POST ${B}/jobs`))) {
    const jobs = s.jobs.get(m[2]) ?? [], { sourceStorageClass, destinationStorageClass } = body;
    if (jobs.some((j) => j.status !== 'COMPLETED')) return no(409, 10090, 'A migration is already running for this bucket.');
    const job = { id: `move-${jobs.length + 1}`, jobType: body.jobType, status: 'ENQUEUED', startTime: daysAgo(0), storageClassMigration: { sourceStorageClass, destinationStorageClass, migratedObjects: 0, migratedBytes: 0, failedObjects: 0, skippedObjects: 0 } };
    s.jobs.set(m[2], [job, ...jobs]);
    return yes(job);
  }
  if ((m = is(`(GET|PUT) ${B}/local-uploads`))) { if (m[1] === 'PUT') s.local[body.enabled ? 'add' : 'delete'](m[3]); return yes({ enabled: s.local.has(m[3]) }); }
  if ((m = is(`(GET|PUT|DELETE) ${B}/sippy`))) {
    if (m[1] === 'PUT') {
      const { provider, region, bucket: from, bucketUrl, container } = body.source;
      s.sippy.set(m[3], { enabled: true, source: { provider, region, bucket: from, bucketUrl, container }, destination: { provider: 'r2', bucket: m[3], accessKeyId: body.destination.accessKeyId } });
    }
    if (m[1] === 'DELETE') s.sippy.delete(m[3]);
    return yes(s.sippy.get(m[3]) ?? { enabled: false });
  }
  if ((m = is(`GET ${E}`))) return s.events.get(m[2])?.length ? yes({ bucketName: m[2], queues: s.events.get(m[2]) }) : no(404, 11015, 'No event notification configuration found');
  if ((m = is(`(PUT|DELETE) ${E}/queues/(\\w+)`))) {
    const queues = s.events.get(m[3]) ?? [], at = queues.find((x) => x.queueId === m[4]);
    if (m[1] === 'DELETE') {
      if (at) at.rules = body?.ruleIds ? at.rules.filter((r) => !body.ruleIds.includes(r.ruleId)) : [];
      s.events.set(m[3], queues.filter((x) => x.rules.length));
      return yes({});
    }
    const clash = queues.flatMap((x) => x.rules).find((old) => body.rules.some((r) => r.actions.some((a) => old.actions.includes(a)) && (old.prefix ?? '') === (r.prefix ?? '') && (old.suffix ?? '') === (r.suffix ?? '')));
    if (clash) return no(409, 11020, 'A rule for the same events and files already exists.');
    const rules = body.rules.map((r, i) => ({ ruleId: `r${Date.now()}${i}`, createdAt: daysAgo(0), ...r }));
    if (at) at.rules.push(...rules); else s.events.set(m[3], [...queues, { queueId: m[4], queueName: db.queues.find((x) => x.queue_id === m[4])?.queue_name, rules }]);
    return yes({});
  }

  /* ---------- Hyperdrive ---------- */
  const H = `${A}/hyperdrive/configs`;
  if (is(`(\\w+) ${H}.*`)) {
    if (!db.products.has('hyperdrive/configs')) db.products.set('hyperdrive/configs', structuredClone(CONFIGS));
    const configs = db.products.get('hyperdrive/configs');
    if (is(`GET ${H}`) && !path.includes(main)) return yes([]);
    // Cloudflare connects with the login before it saves it, and never returns what is secret.
    const wrong = (o = {}) => (/^(localhost|127\.|10\.|192\.168\.)/.test(o.host ?? '') ? 'Hyperdrive does not currently support IP addresses that are not publicly routable.' : o.password === 'wrong' ? 'Failed to connect to the provided database: Invalid database credentials.' : o.host && !o.port && !o.access_client_secret ? 'Invalid origin: a port or an Access Client ID and Secret are required.' : undefined);
    const safe = ({ password: _p, access_client_secret: _s, ...o }) => o;
    if (is(`POST ${H}`)) {
      if (!body.origin?.password) return no(400, 2008, 'A password is required.');
      if (wrong(body.origin)) return no(400, 2015, wrong(body.origin));
      const made = { id: hex(`hyperdrive ${body.name} ${configs.length}`), created_on: daysAgo(0), modified_on: daysAgo(0), mtls: {}, origin_connection_limit: 60, ...body, origin: safe(body.origin) };
      configs.unshift(made);
      return yes(made);
    }
    if ((m = is(`(GET|PATCH) ${H}/(\\w+)`))) {
      const c = configs.find((x) => x.id === m[3]);
      if (!c) return no(404, 2004, 'The Hyperdrive config could not be found.');
      if (m[1] === 'GET') return yes(c);
      const { origin, mtls, ...rest } = body, ids = [mtls?.ca_certificate_id, mtls?.mtls_certificate_id].filter(Boolean);
      if (wrong(origin)) return no(400, 2015, wrong(origin));
      if (ids.some((id) => !s.bound.has(id))) return no(400, 2020, 'The certificate is not enabled for Hyperdrive.');
      if (origin) {
        const place = ['host', 'port', 'access_client_id', 'service_id'], moves = origin.host || origin.service_id;
        c.origin = { ...Object.fromEntries(Object.entries(c.origin).filter(([k]) => !moves || !place.includes(k))), ...safe(origin) };
      }
      Object.assign(c, rest, mtls && { mtls }, { modified_on: daysAgo(0) });
      return yes(c);
    }
    if ((m = is(`POST ${H}/(\\w+)/restart`))) { const c = configs.find((x) => x.id === m[2]); c.restarted_on = daysAgo(0); return yes(c); }
  }
  if (is(`POST ${A}/hyperdrive/mtls/bind`)) { s.bound[body.enabled ? 'add' : 'delete'](body.mtls_certificate_id); return yes({ id: body.mtls_certificate_id, mtls_certificate_id: body.mtls_certificate_id, binding_status: 'pending_deployment' }); }
  if (method === 'GET' && is(`GET ${A}/mtls_certificates`)) return yes(s.certificates, { page: 1, per_page: 1000, count: 3, total_count: 3, total_pages: 1 });
  if (is(`GET ${A}/connectivity/directory/services`)) return yes(s.services.filter((x) => !q.get('type') || x.type === q.get('type')), { page: 1, per_page: 1000, count: 1, total_count: 1, total_pages: 1 });

  /* ---------- Secrets store ---------- */
  if (is(`GET ${A}/secrets_store/quota`)) return yes({ secrets: { quota: 100, usage: [...db.products].filter(([place]) => /^secrets_store\/stores\/.*\/secrets$/.test(place)).reduce((n, [, rows]) => n + rows.length, 0) || 25 } });
  if ((m = is(`POST ${A}/(secrets_store/stores/\\w+/secrets)/(\\w+)/duplicate`))) {
    const secrets = db.products.get(m[2]), from = secrets?.find((x) => x.id === m[3]);
    if (!from) return no(404, 1003, 'secret_not_found');
    if (secrets.some((x) => x.name === body.name)) return no(409, 1005, 'secret_name_already_exists');
    const made = { ...from, id: hex(`secret ${body.name}`), name: body.name, comment: body.comment ?? '', scopes: body.scopes ?? null, status: 'pending', created: daysAgo(0), modified: daysAgo(0) };
    secrets.push(made);
    return yes(made);
  }
  return false;
}

/* ---------- Figures ---------- */

const some = (n) => Math.max(0, Math.round(n));
/** One fact for each hour and kind, as `[belongs to, how often in a busy hour, its values]`. */
const over = (kinds, made = hours()) => made.flatMap(({ t, busy }, i) => kinds.flatMap(([d, often, values]) => { const n = some(often * busy * (0.9 + 0.2 * chance(`${i}${JSON.stringify(d)}`))); return n ? [{ t, n, d, v: values(n, i) }] : []; }));
const once = (make) => { let kept, at = 0; return () => { if (Date.now() - at > 60_000) { kept = make(); at = Date.now(); } return kept; }; };
/** A state that is read a few times a day, and grows. */
const states = (list) => Array.from({ length: 33 * 4 }, (_, i) => Date.now() - i * DAY / 4).flatMap((t, i) => list.map(([d, v]) => ({ t, n: 1, d, v: Object.fromEntries(Object.entries(v).map(([k, n]) => [k, Math.round(n * (1 - i * 0.0011 - 0.004 * Math.sin(i / 5)))])) })));

const EU = 'eu_customer-files';
const OPERATIONS = [
  ['media', 'GetObject', 'Standard', 5200], ['media', 'HeadObject', 'Standard', 600], ['media', 'ListObjects', 'Standard', 190], ['media', 'PutObject', 'Standard', 84], ['media', 'DeleteObject', 'Standard', 7], ['media', 'CompleteMultipartUpload', 'Standard', 2],
  ['backups', 'PutObject', 'InfrequentAccess', 40], ['backups', 'ListObjects', 'InfrequentAccess', 6], ['backups', 'GetObject', 'InfrequentAccess', 3], [EU, 'GetObject', 'Standard', 310], [EU, 'PutObject', 'Standard', 52],
];
const FILES = ['images/hero.webp', 'logo.svg', 'images/team/photo one.jpg', 'report.csv', 'notes#1?.txt'], REGIONS = [['APAC', 0.46], ['WEUR', 0.31], ['ENAM', 0.23]];
const PLACES = [['Singapore', 'SG', 0.44], ['Frankfurt', 'DE', 0.33], ['Ashburn', 'US', 0.23]];
const moving = (bucketName, down, up) => PLACES.map(([coloCity, coloCountry, part]) => [{ bucketName, coloCity, coloCountry }, 60 * part, (n, i) => ({ bytesDownload: n * down * (i === 30 ? 9 : 1), bytesUpload: n * up, bandwidthLimitBitsPerSecond: 100_000_000_000 })]);
/** The traffic of an hour in twelve parts, because a speed is measured over five minutes. */
const inParts = (facts) => facts.flatMap((f) => { const start = Math.floor(f.t / 3_600_000) * 3_600_000; return Array.from({ length: 12 }, (_, i) => ({ ...f, t: start + i * 300_000 + 60_000, v: { ...f.v, ...Object.fromEntries(['bytesDownload', 'bytesUpload'].map((k) => [k, Math.round((f.v[k] / 12) * (0.6 + 0.8 * chance(`${k}${start}${i}`)))])) } })).filter((p) => p.t <= Date.now()); });
const IDS = Object.fromEntries(CONFIGS.map((c) => [c.name, c.id]));
const asked = (configId, status, often, time, eventStatus = 'complete') => [{ configId, cacheStatus: status, eventStatus, coloCode: 'SIN', databaseType: 'Postgres' }, often, (n) => ({ connectionLatency: status === 'hit' ? 0 : time * 1.6, queryLatency: status === 'hit' ? 0 : time, queryBytes: n * 180, resultBytes: n * 4200 })];
const pool = (configId, size, most, busyOnly) => [{ configId, coloCode: 'SIN', databaseType: 'Postgres', poolShardId: 'shard-1' }, 60, (n, i) => ({ currentPoolSize: Math.min(most, Math.round(size * n / 60)), maxPoolSize: most, waitingClients: busyOnly && i % 24 === 9 ? 14 : 0 })];
const flow = [[0, 0, 0, 8400, 610, 1], [1, 1, 1, 1250, 940, 0.62], [2, 2, 2, 300, 120, 0], [1, 0, 1, 0, 610, 0]];

const FACTS = {
  d1AnalyticsAdaptiveGroups: once(() => {
    const ran = (databaseId, servedByRegion, databaseRole, often, writes, reads, time) => [{ databaseId, servedByRegion, databaseRole }, often, (n, i) => ({ readQueries: some(n * (1 - writes)), writeQueries: some(n * writes), rowsRead: some(n * reads * (0.8 + 0.4 * chance(`read${i}`))), rowsWritten: some(n * writes * 1.7), queryBatchResponseBytes: n * 2100, queryBatchTimeMsP50: time * (0.9 + 0.3 * chance(`p50${i}`)), queryBatchTimeMsP99: time * (9 + 8 * chance(`p99${i}`)) })];
    return over([ran(SHOP, 'APAC', 'primary', 760, 0.09, 24, 0.6), ran(SHOP, 'WEUR', 'replica', 210, 0, 9, 0.4), ran(NEWS, 'WEUR', 'primary', 34, 0.4, 310, 2.2)]);
  }),
  d1QueriesAdaptiveGroups: once(() => over([[{ databaseId: SHOP, error: 'UNIQUE constraint failed: customers.email' }, 1.4, () => ({})], [{ databaseId: SHOP, error: 'no such column: paid' }, 0.6, () => ({})], [{ databaseId: SHOP, error: '' }, 900, () => ({})]])),
  d1StorageAdaptiveGroups: once(() => states([[{ databaseId: SHOP }, { databaseSizeBytes: 1_843_200 }], [{ databaseId: NEWS }, { databaseSizeBytes: 412_000_000 }]])),
  hyperdriveQueriesAdaptiveGroups: once(() => { const a = IDS['shop-primary'], b = IDS['shop-reporting-replica-read-only'], c = IDS['legacy-crm']; return over([asked(a, 'hit', 1900, 11), asked(a, 'miss', 820, 11), asked(a, 'uncacheable', 420, 14), asked(a, 'transaction', 160, 19), asked(a, 'miss', 6, 30, 'error'), asked(b, 'disabled', 90, 240), asked(c, 'miss', 24, 64), asked(c, 'hit', 9, 64)]); }),
  hyperdrivePoolSizesAdaptiveGroups: once(() => over([pool(IDS['shop-primary'], 58, 60, true), pool(IDS['shop-reporting-replica-read-only'], 9, 60), pool(IDS['legacy-crm'], 4, 60)])),
  pipelinesOperatorAdaptiveGroups: once(() => over(flow.filter((f) => f[3]).map(([pipeline, stream, , often, size]) => [{ pipelineId: PIPELINES[pipeline].id, streamId: STREAMS[stream].id }, often, (n) => ({ recordsIn: n, bytesIn: n * size, decodeErrors: stream ? 0 : some(n * 0.0021) })]))),
  pipelinesSinkAdaptiveGroups: once(() => over(flow.filter((f) => f[5]).map(([pipeline, , sink, often, size, kept]) => [{ pipelineId: PIPELINES[pipeline].id, sinkId: SINKS[sink].id }, often, (n) => ({ recordsWritten: some(n * kept * 0.998), bytesWritten: some(n * kept * size * 0.21), uncompressedBytesWritten: some(n * kept * size), filesWritten: 12, rowGroupsWritten: 12 })]))),
  pipelinesUserErrorsAdaptiveGroups: once(() => over([['missing_field', 9], ['type_mismatch', 5], ['parse_failure', 2]].map(([errorType, often]) => [{ pipelineId: PIPELINES[0].id, errorFamily: 'deserialization', errorType }, often, () => ({})]))),
  pipelinesUserErrorsAdaptive: once(() => Array.from({ length: 20 }, (_, i) => ({ t: Date.now() - (i + 1) * 1_900_000, n: 1, v: {}, d: { pipelineId: PIPELINES[0].id, errorFamily: 'deserialization', ...(i % 3 ? { errorType: 'missing_field', errorDetails: `Required field "user_id" is missing in {"page":"/products/${i}","at":1761${100_000 + i}}` } : { errorType: 'type_mismatch', errorDetails: 'Field "duration_ms": expected int64, got string "fast"' }) } }))),
  r2OperationsAdaptiveGroups: once(() => over([
    ...OPERATIONS.flatMap(([bucketName, actionType, storageClass, often]) => REGIONS.map(([eyeballRegion, part], i) => [{ bucketName, actionType, storageClass, eyeballRegion, actionStatus: 'success', responseStatusCode: 200, objectName: /Object$/.test(actionType) ? FILES[i] : '' }, often * part, (n, hour) => ({ requests: n, responseTimeMsP50: 31 + 9 * chance(hour), responseTimeMsP99: 240 + 160 * chance(`slow${hour}`) })])),
    [{ bucketName: 'media', actionType: 'GetObject', storageClass: 'Standard', eyeballRegion: 'APAC', actionStatus: 'userError', responseStatusCode: 404, objectName: 'favicon.ico' }, 34, (n) => ({ requests: n, responseTimeMsP50: 12, responseTimeMsP99: 60 })],
  ])),
  r2StorageAdaptiveGroups: once(() => states([
    [{ bucketName: 'media', storageClass: 'Standard' }, { payloadSize: 38_400_000_000, metadataSize: 4_100_000, objectCount: 121_800, uploadCount: 2 }], [{ bucketName: 'backups', storageClass: 'InfrequentAccess' }, { payloadSize: 212_000_000_000, metadataSize: 300_000, objectCount: 6200, uploadCount: 0 }],
    [{ bucketName: EU, storageClass: 'Standard' }, { payloadSize: 3_400_000_000, metadataSize: 200_000, objectCount: 6600, uploadCount: 0 }],
  ])),
  r2BandwidthUsageAdaptiveGroups: once(() => inParts(over([...moving('media', 21_000_000, 900_000), ...moving('backups', 200_000, 41_000_000), ...moving(EU, 2_400_000, 800_000)]))),
  sippyOperationsAdaptiveGroups: once(() => over([['eyeball', 'R2', 420], ['eyeball', 'upstream', 90], ['Sippy', 'R2', 88]].map(([initiator, target, often]) => [{ bucket: 'backups', initiator, target }, often, (n) => ({ size: n * 310_000 })]))),
};

/** Figures of the two namespaces, whose IDs only the server knows. */
const kvFacts = ([sessions, flags]) => {
  const used = (namespaceId, actionType, result, often, size) => [{ namespaceId, actionType, result }, often, (n, i) => ({ requests: n, objectBytes: n * size, latencyMsP50: 3 + 2 * chance(i), latencyMsP99: 38 + 60 * chance(`slow${i}`) })];
  return {
    kvOperationsAdaptiveGroups: () => over([used(sessions, 'read', 'hot_read', 3100, 640), used(sessions, 'read', 'cold_read', 410, 640), used(sessions, 'read', 'not_found', 260, 0), used(sessions, 'write', 'uploaded', 31, 640), used(sessions, 'delete', 'deleted', 6, 0), used(sessions, 'list', 'listed', 2, 4000), used(flags, 'read', 'hot_read', 620, 90), used(flags, 'read', 'error', 2, 0)]),
    kvStorageAdaptiveGroups: () => states([[{ namespaceId: sessions }, { keyCount: 184_200, byteCount: 131_000_000 }], [{ namespaceId: flags }, { keyCount: 42, byteCount: 18_400 }]]),
  };
};
export const graphql = (query, variables, db) => (/query BucketStorage/.test(query) ? undefined : answer(query, variables, { ...FACTS, ...kvFacts(db.namespaces.map((n) => n.id)) }, variables.account === db.accounts[0].id));
