// Observability: stored events of all Workers with their traces, issues, how much is recorded, and destinations.
import { createHash } from 'node:crypto';

const hash = (text) => createHash('sha1').update(text).digest('hex').slice(0, 32);
const DAY = 86_400_000, HOUR = DAY / 24, RUNS = 760;
/** The same numbers every time. */
const chance = (seed) => { const x = Math.sin(seed * 12.9898) * 43_758.5453; return x - Math.floor(x); };

const VERSIONS = [{ id: '8c1f2a90-6d1b-4b7e-9a51-3f0d2c7b1e44', tag: 'v42', message: 'Faster search' }, { id: '1b7de0c3-52a8-4c1e-8f3a-7a9b0c5d6e12', tag: 'v41', message: 'Add a redirect for old product links' }];
const STACK = `TypeError: order.customer is not a function
    at createOrder (orders.js:48:23)
    at async Object.fetch (index.js:19:20)`;
const log = (level, message, more) => ({ level, message, ...more });
const get = (path, status = 200) => ({ method: 'GET', url: `https://api.example.com${path}`, status });

/** What the made-up Workers do. `n` picks one of several variants. */
const KINDS = [
  { often: 34, make: (n) => ({ web: get(`/api/products?page=${1 + (n % 9)}`), logs: [log('log', `/api/products took ${9 + (n % 30)} ms`, { limit: 250, rows: 24 })], wall: 38 + (n % 60), steps: 'list' }) },
  { often: 20, make: (n) => ({ web: get('/api/health'), logs: [], wall: 3 + (n % 4) }) },
  { often: 14, make: (n) => ({ web: get(`/api/products/${1000 + (n % 40)}`, n % 6 ? 200 : 404), logs: n % 6 ? [log('info', 'Answer came from KV', { key: `product:${1000 + (n % 40)}` })] : [log('warn', `No product with the number ${1000 + (n % 40)}`)], wall: 11 + (n % 20), steps: 'read' }) },
  { often: 10, make: (n) => ({ web: { method: 'POST', url: 'https://api.example.com/api/orders', status: 201 }, logs: [log('log', 'Creating order', { items: 1 + (n % 5), currency: 'LKR' }), log('info', 'Order saved', { orderId: 52_000 + n })], wall: 260 + (n % 340), steps: 'order' }) },
  { often: 4, make: () => ({ web: { method: 'POST', url: 'https://api.example.com/api/orders', status: 500 }, logs: [log('log', 'Creating order', { items: 3, currency: 'LKR' }), log('error', 'Payment service answered 502')], crash: { name: 'TypeError', message: "order.customer is not a function", stack: STACK }, outcome: 'exception', wall: 1240, steps: 'broken' }) },
  { often: 3, make: () => ({ web: get('/api/search?q=a%20very%20long%20search%20with%20many%20words%20that%20does%20not%20fit%20into%20the%20column', 503), logs: [log('debug', 'Search index loaded')], error: 'Worker exceeded CPU time limit.', outcome: 'exceededCpu', cpu: 30_000, wall: 30_120 }) },
  { often: 3, make: (n) => ({ web: { ...get(`/api/export.csv?year=${2024 + (n % 3)}`), status: undefined }, logs: [], outcome: 'canceled', wall: 5200 }) },
  { often: 5, make: (n) => ({ queue: { queue: 'emails', batchSize: 1 + (n % 10) }, logs: [log('log', `Sent ${1 + (n % 10)} mails`)], wall: 420 + (n % 200) }) },
  { often: 1, make: () => ({ cron: { cron: '0 3 * * *' }, logs: [log('log', 'Report written in 412 ms')], wall: 980 }) },
  { often: 12, worker: 'image-resizer', make: (n) => ({ web: { method: 'GET', url: `https://images.example.com/w=${[320, 640, 1280][n % 3]}/photos/${n % 50}.jpg`, status: n % 11 ? 200 : 415 }, logs: n % 11 ? [] : [log('warn', 'Unsupported picture format', { type: 'image/tiff' })], wall: 60 + (n % 120) }) },
];
const TOTAL = KINDS.reduce((n, k) => n + k.often, 0);

/** Steps as [name, start, length, attributes, steps inside], in milliseconds. The last one of `broken` fails. */
const STEPS = {
  list: () => [['kv_get', 2, 4, { 'cloudflare.binding.name': 'SESSIONS' }], ['d1_all', 8, 22, { 'db.query.text': 'SELECT id, name, price FROM products', 'cloudflare.d1.response.rows_read': 24 }], ['cache_put', 31, 3, {}]],
  read: () => [['kv_get', 1, 6, { 'cloudflare.binding.name': 'SESSIONS', 'cloudflare.kv.response.metadata': false }]],
  order: () => [
    ['kv_get', 3, 5, { 'cloudflare.binding.name': 'SESSIONS' }],
    ['createOrder', 10, 240, {}, [['d1_batch', 12, 36, { 'db.operation.batch.size': 3 }], ['fetch', 52, 180, { 'http.request.method': 'POST', 'url.full': 'https://pay.example.net/v2/charges', 'http.response.status_code': 201 }]]],
    ['queue_send', 252, 6, { 'messaging.destination.name': 'emails' }],
  ],
  broken: () => [
    ['kv_get', 3, 5, { 'cloudflare.binding.name': 'SESSIONS' }],
    ['createOrder', 10, 1220, {}, [['d1_batch', 12, 36, { 'db.operation.batch.size': 3 }], ['fetch', 52, 1160, { 'http.request.method': 'POST', 'url.full': 'https://pay.example.net/v2/charges', 'http.response.status_code': 502 }, [], 'The other server answered 502']]],
  ],
};

const kindOf = (i) => { let at = chance(i + 1) * TOTAL; return KINDS.find((k) => (at -= k.often) < 0) ?? KINDS[0]; };
const traced = (i) => !!kindOf(i).make(i).steps && i % 3 === 0;
/** IDs of the made-up traces, the newest first. */
export const TRACES = Array.from({ length: RUNS }, (_, i) => i).filter(traced).map((i) => hash(`trace ${i}`));

/** Seven days of events, the newest first. More of them are recent, so that every period has some. */
function events(db) {
  if (db.telemetry) return db.telemetry;
  const now = Date.now();
  db.telemetry = Array.from({ length: RUNS }, (_, i) => {
    const kind = kindOf(i), run = kind.make(i), service = kind.worker ?? 'api-gateway';
    const t = now - 70_000 - Math.round((i / RUNS) ** 1.7 * (7 * DAY - 200_000)) - Math.round(chance(i) * 20_000);
    const requestId = hash(`run ${i}`), traceId = traced(i) ? hash(`trace ${i}`) : undefined, eventType = run.web ? 'fetch' : run.cron ? 'scheduled' : 'queue';
    const url = run.web && new URL(run.web.url), trigger = run.web ? `${run.web.method} ${url.pathname}` : run.cron?.cron ?? run.queue.queue;
    const event = run.web ? { request: { method: run.web.method, url: run.web.url, path: url.pathname, headers: { 'user-agent': 'Mozilla/5.0', accept: '*/*' }, cf: { colo: ['CMB', 'SIN', 'FRA', 'IAD'][i % 4], country: ['LK', 'SG', 'DE', 'US'][i % 4] } }, ...(run.web.status ? { response: { status: run.web.status } } : {}) } : run.cron ? { ...run.cron, scheduledTime: t } : run.queue;
    const $workers = { event, eventType, outcome: run.outcome ?? 'ok', requestId, scriptName: service, scriptVersion: VERSIONS[i > 300 ? 1 : 0], entrypoint: 'default', executionModel: 'stateless', truncated: false };
    const meta = (n, more) => ({ id: `${hash(`event ${i}`).slice(0, 26)}${String(n).padStart(6, '0')}`, requestId, service, trigger, origin: eventType, ...(traceId ? { traceId } : {}), ...more });
    const line = (n, at, source, more) => ({ timestamp: at, dataset: 'cloudflare-workers', source, $workers, $metadata: meta(n, { type: 'cf-worker', ...more }) });
    let n = 1;
    const lines = run.logs.map((l, k) => line(n++, t + 2 + Math.round((run.wall * (k + 1)) / (run.logs.length + 1)), l, { level: l.level, message: l.message, ...(l.level === 'error' ? { error: l.message } : {}) }));
    if (run.crash) lines.push(line(n++, t + run.wall - 1, { level: 'error', message: run.crash.message, exception: { ...run.crash, timestamp: t + run.wall - 1 } }, { level: 'error', message: run.crash.message, error: `${run.crash.name}: ${run.crash.message}` }));
    const failed = !!run.crash || !!run.error || run.web?.status >= 500;
    const summary = { timestamp: t, dataset: 'cloudflare-workers', source: {}, $workers: { ...$workers, cpuTimeMs: run.cpu ?? 1 + (i % 7), wallTimeMs: run.wall }, $metadata: meta(0, { type: 'cf-worker-event', level: failed ? 'error' : 'info', message: run.web ? `${run.web.method} ${run.web.url}` : trigger, ...(run.web?.status ? { statusCode: run.web.status } : {}), ...(run.error ? { error: run.error } : {}), ...(run.web ? { rayId: hash(`ray ${i}`).slice(0, 16) } : {}) }) };
    const steps = [], step = (parentSpanId, [spanName, at, ms, source, inside = [], message]) => {
      const spanId = hash(`span ${i} ${steps.length}`).slice(0, 16), start = t + at;
      steps.push({ timestamp: start, dataset: 'cloudflare-workers', source, $workers, $metadata: meta(500 + steps.length, { type: 'cf-worker-span', spanId, ...(parentSpanId ? { parentSpanId } : {}), spanName, transactionName: trigger, spanStatus: message ? 'error' : 'unset', ...(message ? { spanStatusMessage: message, error: message } : {}), startTime: start, endTime: start + ms, duration: ms, traceDuration: run.wall }) });
      for (const s of inside) step(spanId, s);
    };
    if (traceId) step(undefined, ['fetchHandler', 0, run.wall, { 'http.request.method': run.web.method, 'url.full': run.web.url, 'http.response.status_code': run.web.status, 'cloudflare.colo': 'CMB' }, STEPS[run.steps]()]);
    return [...lines, ...steps, summary];
  }).flat().sort((a, b) => b.timestamp - a.timestamp);
  return db.telemetry;
}

/* ---------- Queries ---------- */

const valueOf = (e, key) => key.split('.').reduce((o, k) => o?.[k], key.startsWith('$') ? e : e.source);
function passes(e, f) {
  if (f.kind === 'group') return f.filterCombination === 'or' ? f.filters.some((x) => passes(e, x)) : f.filters.every((x) => passes(e, x));
  const v = valueOf(e, f.key);
  return { eq: v === f.value, neq: v !== f.value, includes: String(v ?? '').includes(f.value), not_includes: !String(v ?? '').includes(f.value), exists: v !== undefined, gt: v > f.value, gte: v >= f.value, lt: v < f.value, lte: v <= f.value }[f.operation] ?? false;
}
const quantile = (list, q) => list.toSorted((a, b) => a - b)[Math.min(list.length - 1, Math.floor(list.length * q))] ?? 0;
const figure = ({ operator, key }, list) => {
  const values = key ? list.map((e) => valueOf(e, key)).filter((v) => v !== undefined) : [];
  return { count: () => list.length, uniq: () => new Set(values).size, median: () => quantile(values, 0.5), p99: () => quantile(values, 0.99) }[operator]();
};
const groupBy = (list, keyOf) => { const groups = new Map(); for (const e of list) { const k = keyOf(e); groups.set(k, [...(groups.get(k) ?? []), e]); } return [...groups]; };

/** What Cloudflare would not take. */
function wrong({ queryId, timeframe, limit = 0, granularity, parameters: { needle, calculations = [], orderBy, groupBys = [] } }) {
  if (!queryId) return 'queryId is required';
  if (!Number.isInteger(timeframe?.from) || !Number.isInteger(timeframe.to)) return 'timeframe: expected whole numbers';
  if (timeframe.to - timeframe.from > 7 * DAY + 1000) return 'The time range is longer than 7 days.';
  if (limit > 2000) return 'limit: at most 2000';
  if (needle && (typeof needle.value !== 'string' || needle.value.length > 1000)) return 'needle: at most 1000 characters';
  if (granularity !== undefined && (granularity < 1000 || (timeframe.to - timeframe.from) / granularity > 2000)) return 'granularity: too many buckets';
  if (groupBys.length > 5) return 'groupBys: at most 5';
  if (orderBy && !calculations.some((c) => c.alias === orderBy.value)) return `orderBy: unknown value ${orderBy.value}`;
  return null;
}

function query(db, { view, timeframe: { from, to }, parameters: { filters = [], needle, calculations = [], groupBys = [], orderBy }, limit = 50, offset, chartType, granularity }) {
  const words = needle?.value.toLowerCase();
  const fits = (e) => filters.every((f) => passes(e, f)) && (!words || JSON.stringify(e).toLowerCase().includes(words));
  const inTime = events(db).filter((e) => e.timestamp >= from && e.timestamp <= to), found = inTime.filter(fits), run = { status: 'COMPLETED' };
  if (view === 'events') {
    const at = offset ? found.findIndex((e) => e.$metadata.id === offset) + 1 : 0;
    return { run, events: { count: found.length, events: found.slice(at, at + limit) } };
  }
  if (view === 'traces') {
    const ids = new Set(found.map((e) => e.$metadata.traceId));
    return { run, traces: groupBy(inTime.filter((e) => e.$metadata.spanId && ids.has(e.$metadata.traceId)), (e) => e.$metadata.traceId).slice(0, limit).map(([traceId, spans]) => {
      const root = spans.find((s) => !s.$metadata.parentSpanId) ?? spans[0], { spanName, transactionName, startTime, endTime, duration } = root.$metadata;
      return { traceId, rootSpanName: spanName, rootTransactionName: transactionName, service: [...new Set(spans.map((s) => s.$metadata.service))], spans: spans.length, traceDurationMs: duration, traceStartMs: startTime, traceEndMs: endTime, errors: spans.flatMap((s) => s.$metadata.error ?? []) };
    }) };
  }
  const keys = groupBys.map((g) => g.value), named = (list) => groupBy(list, (e) => JSON.stringify(keys.map((k) => valueOf(e, k) ?? null))).map(([id, group]) => ({ groups: JSON.parse(id).map((value, i) => ({ key: keys[i], value: value ?? '' })), group }));
  const time = (t) => new Date(t).toISOString().slice(0, 19).replace('T', ' ');
  return { run, calculations: calculations.map((c) => ({
    alias: c.alias, calculation: c.operator,
    aggregates: chartType === 'timeseries' ? [] : named(found).sort((a, b) => { const by = calculations.find((x) => x.alias === orderBy?.value) ?? c; return figure(by, b.group) - figure(by, a.group); }).slice(0, limit).map(({ groups, group }) => ({ groups, count: group.length, interval: 1, sampleInterval: 1, value: figure(c, group) })),
    series: chartType === 'aggregate' ? [] : groupBy(found, (e) => Math.floor(e.timestamp / granularity) * granularity).map(([t, list]) => ({ time: time(t), data: named(list).map(({ groups, group }) => ({ groups, count: group.length, interval: 1, sampleInterval: 1, value: figure(c, group), firstSeen: time(t), lastSeen: time(t) })) })),
  })) };
}

const flatKeys = (o, path = '') => Object.entries(o ?? {}).flatMap(([k, v]) => (v && typeof v === 'object' && !Array.isArray(v) ? flatKeys(v, `${path}${k}.`) : [[path + k, typeof v]]));
const keysOf = (list) => new Map(list.flatMap((e) => [...flatKeys({ $metadata: e.$metadata, $workers: e.$workers }), ...flatKeys(e.source)]).filter(([, type]) => ['string', 'number', 'boolean'].includes(type)));

/* ---------- Issues ---------- */

const issue = (n, title, service, type, status, count, first, last) => ({ id: hash(`issue ${n}`), title, service, type, status, count, first, last });
/** The times are hours ago. */
export const ISSUES = [
  issue(1, "TypeError: order.customer is not a function", 'api-gateway', 'exception', 'active', 1284, 212, 0.2),
  issue(2, 'Worker exceeded CPU time limit.', 'api-gateway', 'outcome', 'active', 96, 61, 1.4),
  issue(3, 'Payment service answered 502', 'api-gateway', 'error-log', 'active', 311, 212, 0.2),
  issue(4, 'RangeError: Offset is outside the bounds of the DataView, while reading the header of a picture that a visitor uploaded with a very long name', 'image-resizer', 'exception', 'active', 7, 30, 9),
  issue(5, 'GET /api/export.csv answered 504', 'api-gateway', 'http-status', 'ignored', 58, 900, 200),
  issue(6, 'Error: D1_ERROR: no such column: discount', 'api-gateway', 'exception', 'resolved', 402, 1300, 610),
  issue(7, 'Error: Network connection lost.', 'image-resizer', 'exception', 'resolved', 3, 700, 640),
];
const setup = (db) => {
  db.issues ??= ISSUES.map(({ first, last, ...i }) => ({ ...i, firstObserved: Date.now() - first * HOUR, lastObserved: Date.now() - last * HOUR, statusUpdated: Date.now() - (i.status === 'active' ? first : last) * HOUR }));
  db.destinations ??= [
    { slug: 'grafana', name: 'grafana', enabled: true, scripts: ['api-gateway'], configuration: { type: 'logpush', logpushDataset: 'opentelemetry-logs', url: 'https://otlp-gateway-prod-eu-west-2.grafana.net/otlp/v1/logs', headers: { Authorization: null }, jobStatus: { error_message: '', last_complete: new Date(Date.now() - 240_000).toISOString(), last_error: '' } } },
    { slug: 'honeycomb-traces', name: 'honeycomb-traces', enabled: true, scripts: [], configuration: { type: 'logpush', logpushDataset: 'opentelemetry-traces', url: 'https://api.honeycomb.io/v1/traces', headers: { 'x-honeycomb-team': null }, jobStatus: { error_message: 'The destination answered 401 Unauthorized', last_complete: new Date(Date.now() - 3 * DAY).toISOString(), last_error: new Date(Date.now() - HOUR).toISOString() } } },
  ];
};

function occurrences(i, db) {
  // The logs know the same requests.
  const runs = events(db).filter((e) => e.$metadata.error === i.title);
  const crash = i.type === 'exception', [, name, message] = /^(\w*Error): (.*)$/s.exec(i.title) ?? [, 'Error', i.title];
  return Array.from({ length: Math.min(i.count, 60) }, (_, n) => {
    const run = runs[n], timestamp = run?.timestamp ?? Math.round((runs.at(-1)?.timestamp ?? i.lastObserved) - (n - Math.max(0, runs.length - 1)) * 47 * 60_000), post = i.title.includes("'id'") || i.title.includes('Payment');
    return {
      id: hash(`${i.id} ${n}`), timestamp, error: { name, message, handled: !crash, mechanism: i.type, ...(crash ? { stack: `${name}: ${message}\n    at ${post ? 'createOrder (orders.js:48:23)' : 'readHeader (header.js:12:9)'}\n    at async Object.fetch (index.js:19:20)` } : {}) },
      invocation: { id: run?.$metadata.requestId ?? hash(`run of ${i.id} ${n}`), type: 'fetch', method: post ? 'POST' : 'GET', path: post ? '/api/orders' : '/api/search', url: `https://api.example.com${post ? '/api/orders' : '/api/search'}`, statusCode: 500, rayId: hash(`ray of ${i.id} ${n}`).slice(0, 16), ...(run ? run.$metadata.traceId && { traceId: run.$metadata.traceId } : n % 2 ? {} : { traceId: TRACES[n % TRACES.length] }) },
      request: { headers: { accept: 'application/json', 'content-type': 'application/json', 'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)' } },
      trail: post ? [{ type: 'log', level: 'log', message: 'Creating order', timestamp: timestamp - 1230 }, { type: 'span', name: 'd1_batch', spanId: 'a1', timestamp: timestamp - 1218 }, { type: 'span', name: 'fetch', spanId: 'a2', ongoing: true, timestamp: timestamp - 1170 }, { type: 'log', level: 'error', message: 'Payment service answered 502', timestamp: timestamp - 4 }] : [],
      worker: { scriptName: i.service, scriptVersion: VERSIONS[n > 20 ? 1 : 0], entrypoint: 'default', executionModel: 'stateless' }, context: {},
    };
  }).filter((o) => Date.now() - o.timestamp < 7 * DAY);
}

/* ---------- Requests ---------- */

const USED = [['api-gateway', 21_000, 1180], ['image-resizer', 6400, 610]];

export default async function ({ is, A, path, q, body, db, ok, fail, paged, send }) {
  if (!path.includes('/observability/')) return false;
  setup(db);
  // Tests set this to see how the app explains a missing permission.
  if (db.refuse?.test(path)) { fail(403, 10000, 'Authentication error'); return true; }
  const O = `${A}/workers/observability`, mine = (m) => m[1] === db.accounts[0].id;
  let m;
  if ((m = is(`POST ${O}/telemetry/(query|keys|values)`))) {
    // Those of AI Gateway are in gateway.mjs.
    if (m[2] === 'query') {
      const problem = wrong(body);
      if (problem) fail(400, 1000, problem);
      else ok(query(mine(m) ? db : { telemetry: [] }, body));
      return true;
    }
    const { from, to } = body.timeframe ?? body, list = (mine(m) ? events(db) : []).filter((e) => e.timestamp >= from && e.timestamp <= to && (body.filters ?? []).every((f) => passes(e, f)));
    if (m[2] === 'keys') ok([...keysOf(list)].slice(0, body.limit ?? 100).map(([key, type]) => ({ key, type, lastSeenAt: Date.now() })));
    else ok([...new Set(list.map((e) => valueOf(e, body.key)))].filter((v) => v !== undefined && String(v).toLowerCase().includes((body.needle?.value ?? '').toLowerCase())).slice(0, body.limit ?? 50).map((value) => ({ dataset: 'cloudflare-workers', key: body.key, type: body.type, value })));
    return true;
  }

  if ((m = is(`GET ${O}/usage`))) {
    const from = Number(q.get('from')), days = Math.floor((Number(q.get('to')) - from) / DAY) + 1;
    if (days > 91) { fail(400, 1000, 'The time range is longer than 90 days.'); return true; }
    const breakdown = !mine(m) ? [] : Array.from({ length: days }, (_, i) => USED.map(([service, count, size], w) => {
      const bin = Math.floor(from / DAY) * DAY + i * DAY, part = bin + DAY > Date.now() ? (Date.now() - bin) / DAY : 1, n = Math.round(count * part * (0.7 + 0.6 * chance(bin / DAY + w * 7)));
      return { bin: new Date(bin).toISOString().slice(0, 19).replace('T', ' '), count: n, dataset: 'cloudflare-workers', eventSize: n * size, service };
    })).flat();
    ok({ events: breakdown.reduce((n, b) => n + b.count, 0), breakdown }); return true;
  }
  if (is(`GET ${A}/observability/usage/limit`)) { ok({ limit: { daily: 500_000_000, unit: 'bytes' }, plan: 'free', resets_at: null, sample_rate: 1, status: 'normal', ...db.recordingLimit }); return true; }

  if ((m = is(`GET ${O}/issues(/summary)?`))) {
    let list = mine(m) ? db.issues.filter((i) => !q.get('service') || i.service === q.get('service')) : [];
    if (m[2]) {
      const active = list.filter((i) => i.status === 'active');
      ok({ activeIssues: active.length, activeOccurrences: active.reduce((n, i) => n + i.count, 0), lastIssue: active.length ? Math.max(...active.map((i) => i.lastObserved)) : null, resolvedIssues: list.filter((i) => i.status === 'resolved').length }); return true;
    }
    const by = q.get('orderBy') ?? 'lastObserved', per = Number(q.get('perPage') ?? 20), page = Number(q.get('page') ?? 1), words = (q.get('search') ?? '').toLowerCase();
    if (per > 100) { fail(400, 1000, 'perPage: at most 100'); return true; }
    list = list.filter((i) => (!q.get('status') || i.status === q.get('status')) && i.title.toLowerCase().includes(words)).sort((a, b) => (q.get('order') === 'asc' ? 1 : -1) * (a[by] - b[by]));
    send(200, { success: true, errors: [], messages: [], result: list.slice((page - 1) * per, page * per), result_info: { page, per_page: per, count: Math.min(per, list.length), total_count: list.length, total_pages: Math.ceil(list.length / per) } }); return true;
  }
  if ((m = is(`(GET|PATCH) ${O}/issues/(\\w+)(/occurrences)?`))) {
    const found = db.issues.find((i) => i.id === m[3]);
    if (!found) { fail(404, 1000, 'Issue not found'); return true; }
    if (m[4]) {
      const all = occurrences(found, db), at = Number(q.get('cursor') ?? 0), per = Number(q.get('per_page') ?? 20);
      send(200, { success: true, errors: [], messages: [], result: all.slice(at, at + per), result_info: { count: Math.min(per, all.length - at), cursors: at + per < all.length ? { after: String(at + per) } : {} } }); return true;
    }
    if (m[1] === 'PATCH') Object.assign(found, body, { statusUpdated: Date.now() });
    ok({ issue: found }); return true;
  }

  if ((m = is(`GET ${O}/destinations`))) { if (Number(q.get('perPage') ?? 20) > 50) { fail(400, 1000, 'perPage: at most 50'); return true; } paged(mine(m) ? db.destinations : []); return true; }
  /** Cloudflare sends a test first, and never shows the values of headers. */
  const reachable = ({ url, headers }) => { if (/refused/.test(url) || Object.values(headers).includes('wrong')) { fail(400, 1000, 'Preflight check failed: the destination answered 401 Unauthorized'); return false; } return true; };
  const hidden = (headers) => Object.fromEntries(Object.keys(headers).map((name) => [name, null])), job = { error_message: '', last_complete: '', last_error: '' };
  if (is(`POST ${O}/destinations`)) {
    if (db.destinations.some((d) => d.name === body.name)) { fail(409, 1000, 'A destination with this name already exists'); return true; }
    if (!reachable(body.configuration)) return true;
    db.sentHeaders = body.configuration.headers;
    const made = { slug: body.name, name: body.name, enabled: body.enabled, scripts: [], configuration: { ...body.configuration, headers: hidden(body.configuration.headers), jobStatus: job } };
    db.destinations.unshift(made); ok(made); return true;
  }
  if ((m = is(`(PATCH|DELETE) ${O}/destinations/([\\w-]+)`))) {
    const found = db.destinations.find((d) => d.slug === m[3]);
    if (!found) { fail(404, 1000, 'Destination not found'); return true; }
    if (m[1] === 'DELETE') { db.destinations = db.destinations.filter((d) => d !== found); ok(found); return true; }
    if (typeof body.enabled !== 'boolean') { fail(400, 1000, 'enabled: Required'); return true; }
    found.enabled = body.enabled;
    if (body.configuration) {
      const { url, headers, replaceHeaders } = body.configuration;
      if (!reachable(body.configuration)) return true;
      Object.assign(found.configuration, { url, headers: replaceHeaders ? hidden(headers) : { ...found.configuration.headers, ...hidden(headers) } });
    }
    ok(found); return true;
  }
  return false;
}

/* ---------- Figures of one Worker ---------- */

export function graphql(text, variables, db) {
  const iso = (t) => new Date(t).toISOString().replace('.000', ''), first = variables?.account === db.accounts[0].id;
  if (text.includes('WorkerCrons')) {
    const last = Math.floor((Date.now() - 3 * HOUR) / DAY) * DAY + 3 * HOUR;
    const runs = !first || variables.name === 'image-resizer' ? [] : Array.from({ length: 29 }, (_, i) => ({ cron: '0 3 * * *', scheduledDatetime: iso(last - i * DAY), datetime: new Date(last - i * DAY + 300 + ((i * 731) % 4100)).toISOString(), cpuTimeUs: 6200 + ((i * 917) % 5000), status: i === 4 ? 'exceededResources' : i === 11 ? 'scriptThrewException' : 'success' }));
    return { viewer: { accounts: [{ runs }] } };
  }
  if (!text.includes('WorkerDetails')) return undefined;
  const start = Date.parse(variables.since), count = Math.ceil((Date.now() - start) / HOUR), wave = (i, base, seed) => Math.max(0, Math.round(base * (1 + 0.4 * Math.sin((i + seed) / 3.8) + 0.2 * Math.sin((i * seed) / 1.7))));
  const quantiles = (i) => ({ wallTimeP50: wave(i, 41_000, 4), wallTimeP99: wave(i, 690_000, 6), memoryUsageBytesP50: wave(i, 21_000_000, 9), memoryUsageBytesP99: 30_000_000 + wave(i, 22_000_000, 5) });
  const list = (key, rows) => rows.map(([value, requests]) => ({ dimensions: { [key]: value }, sum: { requests: Math.round((requests * count) / 24) } }));
  return { viewer: { accounts: [!first ? { hours: [], total: [], codes: [], kinds: [], versions: [], hosts: [] } : {
    hours: Array.from({ length: count }, (_, i) => i).filter((i) => i % 11 !== 3).map((i) => ({ dimensions: { datetimeHour: iso(start + i * HOUR) }, quantiles: quantiles(i) })),
    total: [{ sum: { requests: Math.round((19_360 * count) / 24) }, quantiles: { wallTimeP50: 41_300, wallTimeP99: 712_000, memoryUsageBytesP50: 21_400_000, memoryUsageBytesP99: 58_700_000 } }],
    codes: list('httpResponseStatus', [[200, 15_120], [201, 2010], [404, 911], [0, 840], [302, 402], [500, 61], [503, 22]]),
    kinds: list('eventType', [['fetch', 18_400], ['queue', 720], ['scheduled', 1]]),
    versions: (db.manyVersions ? Array.from({ length: db.manyVersions }, (_, i) => [hash(`version ${i}`), 1 / db.manyVersions, 0, 1810, 39_000]) : [[VERSIONS[0].id, 0.71, 0.0021, 1810, 39_000], [VERSIONS[1].id, 0.29, 0.0094, 2140, 46_500]]).slice(0, Number(/versions: \w+\(limit: (\d+)/.exec(text)?.[1] ?? 100)).map(([scriptVersion, part, errors, cpuTimeP50, wallTimeP50]) => { const requests = Math.round((19_360 * count * part) / 24); return { dimensions: { scriptVersion }, sum: { requests, errors: Math.round(requests * errors) }, quantiles: { cpuTimeP50, wallTimeP50 } }; }),
    hosts: [['pay.example.net', 2010, 171_000, 1_160_000], ['search.internal.example.com', 1320, 24_000, 96_000], ['hooks.example.org', 204, 88_000, 402_000]].map(([hostname, subrequests, timeToResponseUsP50, timeToResponseUsP99]) => ({ dimensions: { hostname }, sum: { subrequests: Math.round((subrequests * count) / 24) }, quantiles: { timeToResponseUsP50, timeToResponseUsP99 } })),
  }] } };
}
