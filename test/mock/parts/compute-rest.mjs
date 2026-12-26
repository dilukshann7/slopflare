// Queues with their producers and events, the data inside Durable Objects, and the figures of these products. More about them is in compute.mjs.
import { createHash } from 'node:crypto';
import { answer, chance, hours } from '../figures.mjs';
import { SEEDS } from '../seeds.mjs';

const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR;
const at = (msAgo) => new Date(Date.now() - msAgo).toISOString();
/** As in server.mjs, whose IDs have to be the same here. */
const hash = (seed) => createHash('md5').update(`mock ${seed}`).digest('hex'), uuidOf = (seed) => hash(seed).replace(/^(.{8})(.{4}).(.{3}).(.{3})(.{12})$/, '$1-$2-4$3-8$4-$5');
const rowsOf = (db, path, seeds) => { if (!db.products.has(path)) db.products.set(path, structuredClone(SEEDS[seeds])); return db.products.get(path); };

/* ---------- Queues ---------- */

const PRODUCERS = {
  emails: [{ type: 'worker', script: 'api-gateway' }, { type: 'worker', script: 'nightly-report' }],
  'image-resize-jobs': [{ type: 'r2_bucket', bucket_name: 'media' }],
  'webhook-deliveries-to-partner-systems-europe': [{ type: 'worker', service: 'api-gateway' }],
  'audit-events': [{ type: 'worker', script: 'api-gateway' }, { type: 'worker', script: 'image-resizer' }, { type: 'worker', script: 'nightly-report' }],
  invoices: [{ type: 'worker', script: 'api-gateway' }],
};
/** Messages that wait, the size of one, and the age of the oldest in hours. Those of `emails` can be looked at, in compute.mjs. */
const WAITING = { 'image-resize-jobs': [12, 310, 0.01], 'webhook-deliveries-to-partner-systems-europe': [318, 2900, 1.4], 'audit-events': [48_210, 640, 212], invoices: [96, 1800, 31], 'dead-letters': [7, 900, 5] };
const subscription = (hex, n, queue, name, source, events, enabled = true) => ({ id: hex(`subscription ${n}`), name, enabled, source, events, destination: { type: 'queues.queue', queue_id: queue }, created_at: at((n * 9 + 2) * DAY), modified_at: at(n * DAY) });

function queues({ is, A, q, body, method, db, ok, fail, hex }) {
  const list = rowsOf(db, 'queues', 'queues/queues');
  let m = is(`GET ${A}/queues/(\\w+)`);
  if (m) {
    const queue = list.find((r) => r.queue_id === m[2]);
    return queue ? ok({ ...queue, producers: PRODUCERS[queue.queue_name] ?? [], consumers: db.products.get(`queues/${m[2]}/consumers`) ?? (queue.consumers_total_count ? SEEDS['queues/queues/child'] : []) }) : fail(404, 11000, 'queue not found'), true;
  }
  m = is(`GET ${A}/queues/(\\w+)/metrics`);
  const [waiting, size, hours] = (m && !db.waiting?.has(m[2]) && WAITING[list.find((r) => r.queue_id === m[2])?.queue_name]) || [];
  if (waiting) return ok({ backlog_count: waiting, backlog_bytes: waiting * size, oldest_message_timestamp_ms: Date.now() - hours * HOUR }), true;
  m = is(`GET ${A}/queues/(\\w+)/purge`);
  if (m) return ok(db.purging === m[2] ? { completed: 'false', started_at: at(40_000) } : { completed: 'true', started_at: '' }), true;
  m = is(`\\w+ ${A}/event_subscriptions/subscriptions(?:/(\\w+))?`);
  if (!m) return false;
  const first = list.find((r) => r.queue_name === 'audit-events')?.queue_id;
  db.subscriptions ??= [
    subscription(hex, 1, first, 'Failed builds of the gateway', { type: 'workersBuilds.worker', worker_name: 'api-gateway' }, ['build.failed', 'build.canceled']),
    subscription(hex, 2, first, 'New and deleted buckets', { type: 'r2' }, ['bucket.created', 'bucket.deleted']),
    subscription(hex, 3, first, 'Orders that went wrong', { type: 'workflows.workflow', workflow_name: 'order-fulfilment' }, ['instance.errored', 'instance.terminated'], false),
    subscription(hex, 4, first, 'Mails that came back', { type: 'email.sending', domain: 'mail.example.com' }, ['message.bounced', 'message.complained']),
  ];
  const found = db.subscriptions.find((s) => s.id === m[2]);
  if (m[2] && !found) return fail(404, 11300, 'event subscription not found'), true;
  if (method === 'GET' && found) return ok(found), true;
  if (method === 'GET') { const shown = db.subscriptions.filter((s) => !q.get('queue_id') || s.destination.queue_id === q.get('queue_id')); return ok(shown, { page: 1, per_page: 100, count: shown.length, total_count: shown.length, total_pages: 1 }), true; }
  if (method === 'DELETE') { db.subscriptions = db.subscriptions.filter((s) => s !== found); return ok(null), true; }
  if (body.events && !body.events.length) return fail(400, 11301, 'events: at least one event is needed'), true;
  if (method === 'PATCH') { if (body.source) return fail(400, 11302, 'Unknown field: source'), true; Object.assign(found, body, { modified_at: at(0) }); return ok(found), true; }
  if (body.destination?.type !== 'queues.queue' || !body.source?.type || !body.name) return fail(400, 11303, 'The subscription is not complete'), true;
  const made = { ...subscription(hex, db.subscriptions.length + 10, body.destination.queue_id, body.name, body.source, body.events, body.enabled), created_at: at(0), modified_at: at(0) };
  db.subscriptions.push(made);
  return ok(made), true;
}

/** How much goes through each queue in a busy hour, and what goes wrong. The last hours of `webhook-deliveries…` pile up. */
const LOAD = { emails: [420, 0.012, 0.6], 'image-resize-jobs': [1900, 0.002, 2.4], 'webhook-deliveries-to-partner-systems-europe': [260, 0.09, 38], 'audit-events': [3100, 0, 0], invoices: [36, 0, 0] };

function queueFacts(db) {
  const list = rowsOf(db, 'queues', 'queues/queues'), all = hours();
  const each = (make) => list.flatMap((queue) => (LOAD[queue.queue_name] ? all.flatMap(({ t, busy }, i) => make({ id: queue.queue_id, name: queue.queue_name, t, busy, i, load: LOAD[queue.queue_name], luck: chance(`${queue.queue_name} ${i}`) })) : []));
  /** One hour of one queue: a problem two days ago, during which consumers failed. */
  const state = ({ name, i, busy, load: [much, bad, lag], luck }) => {
    const trouble = name.startsWith('webhook') && i > 40 && i < 47, taken = lag > 0;
    const sent = Math.round(much * busy), failed = taken ? Math.round(sent * bad * (trouble ? 7 : 1) * (0.5 + luck)) : 0;
    return { sent, failed, moved: name === 'emails' ? failed : 0, lost: name === 'emails' ? 0 : failed, taken, waiting: taken ? Math.round(sent * (trouble ? 2.2 : 0.02 + luck * 0.05)) : Math.min(90_000, (768 - i) * much * 0.1), wait: lag * 1000 * (trouble ? 40 : 0.6 + luck), retry: bad * (trouble ? 12 : 2) };
  };
  return {
    queueBacklogAdaptiveGroups: () => each((h) => { const s = state(h); return [{ t: h.t, n: 1, d: { queueId: h.id }, v: { messages: s.waiting, bytes: s.waiting * 900 } }]; }),
    queueDelayedBacklogAdaptiveGroups: () => each((h) => [{ t: h.t, n: 1, d: { queueId: h.id }, v: { messages: h.name.startsWith('webhook') ? Math.round(state(h).sent / 120) : 0 } }]),
    queueConsumerMetricsAdaptiveGroups: () => each((h) => { const s = state(h); return s.taken ? [{ t: h.t, n: 1, d: { queueId: h.id }, v: { concurrency: 1 + Math.round(h.busy * h.load[0] / 40) / 10 + (s.waiting > 400 ? 6 : 0) } }] : []; }),
    queueMessageOperationsAdaptiveGroups: () => each((h) => {
      const s = state(h), operation = (actionType, outcome, n, v = {}) => (n > 0 ? [{ t: h.t, n, d: { queueId: h.id, actionType, outcome, consumerType: actionType === 'WriteMessage' ? '' : 'worker' }, v: { billableOperations: n, bytes: n * 900, messageSize: 2400, lagTime: 0, retryCount: 0, ...v } }] : []);
      const gone = s.taken ? s.sent : 0, late = { lagTime: s.wait, retryCount: s.retry };
      return [...operation('WriteMessage', 'none', s.sent), ...operation('ReadMessage', 'none', Math.round(gone * (1 + s.retry)), late), ...operation('DeleteMessage', 'success', gone - s.failed, late), ...operation('DeleteMessage', 'dlq', s.moved, late), ...operation('DeleteMessage', 'fail', s.lost, late)];
    }),
  };
}

/* ---------- Durable Objects ---------- */

const PEOPLE = ['ann', 'ben', 'cara', 'omar', 'elif'], SAID = ['Good morning', 'The new version is out', 'Did the import finish?', 'Yes, two minutes ago', 'Thanks a lot', 'Can somebody look at the invoice of last week? The total does not fit to what the customer wrote to us this morning.'];
/** A chat room with its messages, in a real SQLite database. */
function room() {
  const base = new (process.getBuiltinModule('node:sqlite').DatabaseSync)(':memory:');
  base.exec(`CREATE TABLE members (name TEXT PRIMARY KEY, joined_at INTEGER NOT NULL, muted INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE messages (id INTEGER PRIMARY KEY, member TEXT NOT NULL REFERENCES members (name), text TEXT NOT NULL, picture BLOB, sent_at INTEGER NOT NULL);
    CREATE INDEX messages_by_member ON messages (member);
    CREATE TABLE drafts (member TEXT, text TEXT);
    CREATE VIEW latest AS SELECT member, text, sent_at FROM messages ORDER BY id DESC LIMIT 10;`);
  const member = base.prepare('INSERT INTO members VALUES (?, ?, ?)'), message = base.prepare('INSERT INTO messages (member, text, picture, sent_at) VALUES (?, ?, ?, ?)');
  PEOPLE.forEach((name, i) => member.run(name, Date.now() - (i + 3) * DAY, i === 3 ? 1 : 0));
  for (let i = 0; i < 128; i++) message.run(PEOPLE[(i * 3) % 5], SAID[i % 6], i % 17 === 4 ? new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0, 1, 0]) : null, Date.now() - (128 - i) * 7 * MIN);
  return base;
}

/** The last three objects of the list have no data, and names other than these are empty objects. */
const NAMED = ['lobby', 'support-team', 'room-with-a-very-long-name-for-the-winter-party-of-the-whole-company'];

function objects({ is, A, q, body, db, ok, fail, bytes }) {
  const m = is(`(POST|GET) ${A}/workers/durable_objects/namespaces/(\\w+)/(query/v2|export)`);
  if (!m) return false;
  const space = rowsOf(db, 'workers/durable_objects/namespaces', 'durable-objects/durable-objects').find((r) => r.id === m[3]);
  if (!space) return fail(404, 10066, 'Durable Object namespace not found'), true;
  if (!space.use_sqlite) return fail(403, 10072, 'This is only supported for SQLite-backed Durable Objects.'), true;
  const target = m[4] === 'export' ? Object.fromEntries(q) : body, { durable_object_id: id, durable_object_name: name, jurisdiction } = target;
  if (!id === !name || (name && !['none', 'eu', 'fedramp'].includes(jurisdiction)) || (id && (jurisdiction || !/^[0-9a-f]{64}$/.test(id)))) return fail(400, 10021, 'Give either durable_object_id, or durable_object_name and jurisdiction.'), true;
  const saved = id ? true : NAMED.includes(name) && jurisdiction === 'none', key = `${m[3]}/${id ?? `${jurisdiction}:${name}`}`;
  if (m[4] === 'export') {
    if (!saved) return fail(404, 10007, 'The Durable Object has no stored data.'), true;
    if (q.get('timestamp') && !(Date.parse(q.get('timestamp')) > Date.now() - 30 * DAY)) return fail(400, 10021, 'timestamp: must be at most 30 days ago'), true;
    return bytes(Buffer.from('PK\x05\x06 a made-up export'), 'application/zip'), true;
  }
  db.rooms ??= new Map();
  if (!db.rooms.has(key)) { const made = saved ? room() : new (process.getBuiltinModule('node:sqlite').DatabaseSync)(':memory:'); db.rooms.set(key, made); }
  const base = db.rooms.get(key), results = [];
  for (const { sql, params = [] } of body.queries) {
    try {
      const statement = base.prepare(sql);
      statement.setReturnArrays(true);
      const columns = statement.columns().map((c) => c.name), written = columns.length ? 0 : Number(statement.run(...params).changes), rows = columns.length ? statement.all(...params) : [];
      results.push({ columns, rows: rows.map((row) => row.map((v) => (v instanceof Uint8Array ? [...v] : v))), meta: { rows_read: rows.length || written, rows_written: written } });
    } catch (e) { return ok({ error: `${e.message}: SQLITE_ERROR`, results }), true; }
  }
  return ok({ results }), true;
}

/** Requests in a busy hour, how many of 1,000 fail, time of one in ms, GB-s and rows for each, bytes stored. */
const CLASSES = [
  ['RateLimiter', { requests: 5200, bad: 0.4, wall: 3, time: 0.02, read: 2, written: 1, stored: 48_000_000 }],
  ['ChatRoom', { requests: 940, bad: 3, wall: 42, time: 0.9, read: 31, written: 2, stored: 1_730_000_000, sockets: 6 }],
  ['JobCoordinatorForLargeUploads', { requests: 60, bad: 1, wall: 480, time: 2.4, read: 0, written: 0, units: 9, stored: 212_000_000 }],
];

function objectFacts(db) {
  const spaces = rowsOf(db, 'workers/durable_objects/namespaces', 'durable-objects/durable-objects'), all = hours(), list = SEEDS['durable-objects/durable-objects/child'];
  const each = (make) => CLASSES.flatMap(([name, c]) => { const space = spaces.find((s) => s.class === name); return space ? all.flatMap(({ t, busy }, i) => make({ t, busy, i, c, d: { namespaceId: space.id, scriptName: space.script }, luck: chance(`${name} ${i}`) })) : []; });
  /** A few objects share the work: the first ones have names. */
  const parts = (h, make) => list.slice(0, 5).map((o, k) => { const part = [0.46, 0.25, 0.15, 0.09, 0.05][k]; return { t: h.t, d: { ...h.d, objectId: o.id, name: NAMED[k] ?? '' }, ...make(Math.max(1, Math.round(h.c.requests * h.busy * part)), k) }; });
  return {
    durableObjectsInvocationsAdaptiveGroups: () => each((h) => parts(h, (n, k) => { const wall = h.c.wall * (0.8 + h.luck * 0.5 + k / 9) * 1000; return { n, d: { ...h.d, objectId: list[k].id, name: NAMED[k] ?? '', status: 'success', type: 'fetch' }, v: { requests: n, errors: Math.round(n * (h.c.bad / 1000) * (h.i === 30 ? 30 : h.luck * 2)), wallTime: wall * n, wallTimeP50: wall, wallTimeP99: wall * (6 + 5 * h.luck), cpuTimeP50: 900 + 400 * h.luck, cpuTimeP99: 9000 + 5000 * h.luck } }; })),
    durableObjectsPeriodicGroups: () => each((h) => parts(h, (n, k) => ({ n: 1, v: { duration: n * h.c.time * 0.05, cpuTime: n * 1400, rowsRead: n * h.c.read, rowsWritten: n * h.c.written, storageReadUnits: n * (h.c.units ?? 0), storageWriteUnits: n * (h.c.units ?? 0) * 0.4, inboundWebsocketMsgCount: n * (h.c.sockets ?? 0) * 0.3, outboundWebsocketMsgCount: n * (h.c.sockets ?? 0), activeWebsocketConnections: h.c.sockets ? Math.round(80 * h.busy) + 3 : 0, exceededMemoryErrors: h.c.sockets && k === 1 && h.i === 9 ? 3 : 0, memoryUsageBytes: (h.c.sockets ? 74e6 : 21e6) * (0.8 + 0.4 * h.luck), memoryUsageBytesP50: (h.c.sockets ? 41e6 : 14e6) * (0.9 + 0.2 * h.luck) } }))),
    durableObjectsSqlStorageGroups: () => each((h) => (h.c.units ? [] : [{ t: h.t, n: 1, d: h.d, v: { storedBytes: h.c.stored * (1 - h.i / 3000) } }])),
    durableObjectsStorageGroups: () => each((h) => (h.c.units ? [{ t: h.t, n: 1, d: { namespaceIds: h.d.namespaceId }, v: { storedBytes: h.c.stored * (1 - h.i / 5000) } }] : [])),
  };
}

/* ---------- Containers ---------- */

/** Share of the CPU, share of the memory and of the disk that is used, bytes a second, instances. */
const LOADS = { 'video-transcoder': [0.62, 0.94, 0.55, 210_000, 4], 'pdf-renderer': [0.11, 0.38, 0.12, 9000, 2], 'legacy-importer': [0.02, 0.2, 0.05, 300, 1] };
const ROOM = { 'standard-2': [1, 6144 * 2 ** 20, 12e9], basic: [0.25, 2 ** 30, 4e9] };
const instanceIds = (app, count) => Array.from({ length: count }, (_, n) => hash(`instance ${app} ${n}`) + hash(`end ${n}`));

function containerFacts(db) {
  const apps = rowsOf(db, 'containers/applications', 'containers/containers'), all = hours();
  const each = (make) => apps.flatMap((app) => {
    const [cpu, memory, disk, traffic, count] = LOADS[app.name] ?? [], [cores, bytes, space] = ROOM[app.configuration.instance_type] ?? [0.5, 4 * 2 ** 30, 8e9];
    if (!count) return [];
    const ids = instanceIds(app.id, count);
    // The first instance always runs, and the others only while there is work.
    return all.flatMap(({ t, busy }, i) => ids.flatMap((instanceId, n) => (n && busy < 0.45 + n / 10 ? [] : [{ t, n: 60, d: { applicationId: app.id, instanceId, location: ['sin02', 'fra05', 'iad11'][n % 3], region: ['APAC', 'WEUR', 'ENAM'][n % 3] }, v: make({ load: Math.min(1, cpu * (0.5 + busy) * (0.8 + 0.4 * chance(`${instanceId} ${i}`))), memory: memory * bytes * (0.7 + 0.3 * chance(`m ${instanceId} ${i}`)), disk: disk * space * (0.8 + 0.2 * chance(`d ${i}`)), traffic: traffic * busy * 3600, cores, bytes, space }) }])));
  });
  return {
    containersMetricsAdaptiveGroups: () => each((x) => ({ cpuUtilizationP50: x.load * 0.6, cpuUtilizationP95: x.load, memoryP50: x.memory * 0.7, memory: x.memory, diskUsage: x.disk, rxBytes: x.traffic * 4, txBytes: x.traffic })),
    containersUsageAdaptiveGroups: () => each((x) => ({ cpuTimeSec: x.load * 0.6 * x.cores * 3600, allocatedMemory: x.bytes * 3600, allocatedDisk: x.space * 3600, txBytes: x.traffic })),
  };
}

const WROTE = [['info', 'Job started', { job: 'thumbnails' }], ['info', 'ffmpeg: 1280x720, 25 frames a second, 4 minutes 12 seconds'], ['log', 'Uploaded 14 files to the bucket videos'], ['warn', 'The source has no sound track, so none was made'], ['info', 'Job done in 38.2 s'], ['error', 'Error: read ECONNRESET while loading https://media.example.net/uploads/winter-party-of-the-whole-company-in-a-very-long-file-name.mov', { attempt: 2 }]];
/** Lines that containers wrote, the newest first. Cloudflare does not say how the fields below `$containers` are called. */
function lines(db) {
  const apps = rowsOf(db, 'containers/applications', 'containers/containers').filter((a) => ['video-transcoder', 'pdf-renderer'].includes(a.name));
  return Array.from({ length: 460 }, (_, i) => {
    const app = apps[i % 5 === 3 ? 1 : 0], [level, message, more] = WROTE[i % 47 === 12 ? 5 : i % 5], [instance] = instanceIds(app.id, 1 + (i % 2)).slice(-1);
    return { timestamp: Date.now() - 45_000 - Math.round((i / 460) ** 1.6 * 6.9 * DAY), dataset: 'containers', source: { level, message, ...more }, $containers: { applicationId: app.id, applicationName: app.name, instanceId: instance, stream: level === 'error' ? 'stderr' : 'stdout' }, $metadata: { id: `line${String(i).padStart(22, '0')}`, service: app.name, type: 'containers', level, message, ...(level === 'error' ? { error: message } : {}) } };
  });
}

function containers({ is, A, body, db, ok, fail }) {
  let m = is(`GET ${A}/containers/applications/([\\w-]+)/instances/(\\w+)`);
  if (m) {
    const app = rowsOf(db, 'containers/applications', 'containers/containers').find((a) => a.id === m[2]), n = app ? instanceIds(app.id, 40).indexOf(m[3]) : -1;
    if (n < 0) return fail(404, 1000, 'INSTANCE_NOT_FOUND'), true;
    const runs = n < 10, state = runs ? 'running' : n === 31 ? 'failed' : 'stopped', ago = (n) => at(n * HOUR);
    return ok({ id: m[3], application_id: app.id, image: app.configuration.image, name: n ? undefined : 'job-2026-12-video-of-the-winter-party', configuration: { vcpu: 1, memory: 6144, disk: 12_000 }, status: { state, updated_at: ago(3) }, ...(runs ? { started_at: ago((n + 1) * 3), location: { name: ['sin02', 'fra05', 'iad11'][n % 3], region: ['APAC', 'WEUR', 'ENAM'][n % 3] } } : {}), ...(n === 1 || !runs ? { last_termination: { stopped_at: ago(30), exit_code: 137, placement_id: 'x' } } : {}) }), true;
  }
  m = is(`POST ${A}/workers/observability/telemetry/query`);
  if (!m || body?.parameters?.datasets?.join() !== 'containers') return false;
  const { filters = [], needle } = body.parameters, { from, to } = body.timeframe;
  const has = (line, { key, operation, value, kind, filters: inner }) => { if (kind === 'group') return inner.some((f) => has(line, f)); const v = line.$metadata[key.replace('$metadata.', '')]; return { eq: v === value, includes: String(v ?? '').includes(value), exists: v !== undefined, gte: v >= value }[operation] ?? false; };
  const found = lines(db).filter((l) => l.timestamp >= from && l.timestamp <= to && filters.every((f) => has(l, f)) && (!needle || JSON.stringify(l).toLowerCase().includes(needle.value.toLowerCase())));
  const start = body.offset ? found.findIndex((l) => l.$metadata.id === body.offset) + 1 : 0;
  return ok({ run: { status: 'COMPLETED' }, events: { count: found.length, events: found.slice(start, start + body.limit) } }), true;
}

/* ---------- Workflows ---------- */

/** Runs in a busy hour, how many of 100 fail, minutes that one takes, steps of one. */
const FLOWS = { 'order-fulfilment': [38, 1.4, 6, 7], 'nightly-export': [0.8, 4, 22, 12], 'customer-onboarding-with-manual-approval': [1.4, 0, 2900, 5] };

function workflowFacts(db) {
  const names = rowsOf(db, 'workflows', 'workflows/workflows').map((w) => w.name).filter((n) => FLOWS[n]), runs = SEEDS['workflows/workflows/child'].map((r) => r.id);
  return {
    workflowsAdaptiveGroups: () => names.flatMap((workflowName) => { const [often, bad, minutes, steps] = FLOWS[workflowName]; return hours().flatMap(({ t, busy }, i) => {
      const n = Math.round(often * busy + chance(`${workflowName} ${i}`) - 0.5), failed = Math.round(n * (bad / 100) * (i === 14 ? 12 : 2 * chance(`bad ${i}`))), stopped = i % 61 === 9 && n > 2 ? 1 : 0, wall = minutes * MIN * (0.8 + 0.5 * chance(`wall ${i}`)), again = Math.round(n * 0.3 * chance(`again ${i}`)) + failed * 3;
      if (n < 1) return [];
      return [['WORKFLOW_START', n], ['WORKFLOW_SUCCESS', n - failed - stopped, wall], ['WORKFLOW_FAILURE', failed, wall / 4], ['WORKFLOW_TERMINATED', stopped, wall / 2], ['STEP_START', n * steps], ['STEP_SUCCESS', n * steps - failed, 900, 14], ['STEP_FAILURE', failed, 4000, 6], ['ATTEMPT_FAILURE', again, 700, 3]]
        .filter(([, count]) => count > 0).map(([eventType, count, wallTime = 0, cpu = 0], k) => ({ t, n: count, d: { workflowName, eventType, instanceId: runs[(i + k) % runs.length] }, v: { wallTime, cpuTime: cpu * count } }));
    }); }),
  };
}

const configured = (limit, timeout) => ({ retries: { limit, delay: '10 seconds', backoff: 'exponential' }, timeout });
const work = (name, limit = 5, timeout = '10 minutes', nodes = []) => ({ type: 'step_do', name, config: configured(limit, timeout), nodes });
const GRAPH = {
  version: 1, workflow: {
    class_name: 'OrderFulfilment', payload: { type: 'unknown' }, functions: { pack: { type: 'function_def', name: 'pack', nodes: [work('make the packing list'), work('book the parcel', 8, 1_800_000)] } },
    nodes: [{ type: 'start', class_name: 'OrderFulfilment', functions: {}, nodes: [
      work('load the order', 0),
      { type: 'try', try_block: { type: 'block', nodes: [work('charge the card')] }, catch_block: { type: 'block', nodes: [work('tell the customer that the card was refused'), { type: 'break', kind: 'return' }] }, finally_block: null },
      { type: 'step_sleep', name: 'wait before packing', duration: '1 minute' },
      { type: 'if', branches: [{ condition: 'order.total > 500', nodes: [{ type: 'step_wait_for_event', name: 'wait for the approval', options: { event_type: 'order-approved', timeout: '30 days' } }] }, { condition: null, nodes: [] }] },
      { type: 'parallel', kind: 'all', nodes: [{ type: 'function_call', name: 'pack' }, work('make the invoice'), work('reserve the items in the store', 3)] },
      { type: 'loop', nodes: [work('ask the parcel service for the state', 10), { type: 'step_sleep', name: 'wait for the next look', duration: 3_600_000 }] },
      work('send the receipt'),
    ] }],
  },
};

function workflows({ is, A, body, db, ok, fail, paged }) {
  let m = is(`(GET|PATCH) ${A}/workflows/settings`);
  if (m) {
    db.kept ??= { default_retention: { success_retention: 7 * DAY, error_retention: 14 * DAY } };
    if (m[1] === 'PATCH') {
      if (Object.values(body.default_retention ?? {}).some((v) => !Number.isInteger(v) || v > 30 * DAY)) return fail(400, 10001, 'default_retention: must be at most 30 days'), true;
      Object.assign(db.kept, body);
    }
    return ok(db.kept), true;
  }
  m = is(`(GET|POST) ${A}/workflows/([\\w-]+)/instances/(terminate|batch/terminate|batch/delete)`);
  if (m) {
    const list = `workflows/${m[3]}/instances`;
    if (!db.products.has(list)) db.products.set(list, structuredClone(SEEDS['workflows/workflows/child']));
    if (m[4] === 'terminate') return ok({ status: 'not_running' }), true;
    const ids = m[4] === 'batch/delete' ? body.instances : body, rows = db.products.get(list);
    if (!Array.isArray(ids) || !ids.length || ids.length > 100) return fail(400, 10001, 'Expected 1 to 100 instances'), true;
    if (m[4] === 'batch/terminate') {
      const now = rows.filter((r) => ids.includes(r.id));
      for (const r of now) { Object.assign(r, { status: 'terminated', ended_on: at(0) }); Object.assign(db.runs?.get(r.id) ?? {}, { status: 'terminated' }); }
      return ok({ instancesTerminated: now.length, status: 'ok' }), true;
    }
    const gone = rows.filter((r) => ids.includes(r.id));
    db.products.set(list, rows.filter((r) => !ids.includes(r.id)));
    return ok({ deleted: gone.map((r) => ({ id: r.id })), errors: ids.filter((id) => !gone.some((r) => r.id === id)).map((id) => ({ id, code: 10200, message: 'instance.not_found' })) }), true;
  }
  m = is(`GET ${A}/workflows/([\\w-]+)/versions(?:/([\\w-]+)/graph)?`);
  if (!m) return false;
  const row = rowsOf(db, 'workflows', 'workflows/workflows').find((w) => w.name === m[2]);
  if (!row) return fail(404, 10200, 'workflow.not_found'), true;
  const python = row.name === 'nightly-export', count = { 'order-fulfilment': 7, 'nightly-export': 1 }[row.name] ?? 2;
  const versions = Array.from({ length: count }, (_, i) => ({ id: uuidOf(`version ${m[2]} ${count - i}`), workflow_id: row.id, class_name: row.class_name, created_on: at((i * 11 + 0.4) * DAY), modified_on: at((i * 11 + 0.4) * DAY), language: python ? 'python' : 'javascript', has_dag: !python && !(i && count === 2), ...(i < 2 && row.name === 'order-fulfilment' ? { concurrency: { limit: 50 }, limits: { steps: 2000 }, default_retention: { success_retention: 3 * DAY, error_retention: 14 * DAY } } : {}) }));
  if (!m[3]) return paged(versions), true;
  const version = versions.find((v) => v.id === m[3]);
  if (!version) return fail(404, 10200, 'version.not_found'), true;
  return ok({ id: version.id, class_name: version.class_name, created_on: version.created_on, modified_on: version.modified_on, workflow_id: row.id, graph: version.has_dag ? GRAPH : null }), true;
}

export default function (ctx) {
  const { db, path, method } = ctx;
  // Other files refuse these on purpose.
  if (db.refuse?.test(path) || db.down || (db.readOnly && method !== 'GET')) return false;
  return queues(ctx) || objects(ctx) || containers(ctx) || workflows(ctx);
}

export const graphql = (query, variables, db) => answer(query, variables, { ...queueFacts(db), ...objectFacts(db), ...containerFacts(db), ...workflowFacts(db) }, variables.account === db.accounts[0].id);
