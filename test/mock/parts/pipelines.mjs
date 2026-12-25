// Super Slurper, Pipelines, Logpush and spend policies: kept in memory, with the checks that Cloudflare makes.
import { SEEDS } from '../seeds.mjs';

const REQUESTS = {
  BotScore: 'Score of the bot detection, from 1 to 99.', CacheCacheStatus: 'Whether the file came from the cache.', CacheResponseBytes: 'Bytes that the cache returned.', ClientASN: 'Number of the network of the visitor.', ClientCountry: 'Country of the visitor, in two letters.', ClientDeviceType: 'Kind of device.', ClientIP: 'IP address of the visitor.',
  ClientRequestHost: 'Host that was asked for.', ClientRequestMethod: 'HTTP method.', ClientRequestPath: 'Path without the query.', ClientRequestProtocol: 'HTTP version.', ClientRequestReferer: 'Page that the visitor came from.', ClientRequestURI: 'Path with the query.', ClientRequestUserAgent: 'Browser of the visitor.', ClientSSLProtocol: 'TLS version.', Cookies: 'Chosen cookies.',
  EdgeColoCode: 'Data center that answered.', EdgeEndTimestamp: 'When the answer was finished.', EdgeResponseBytes: 'Bytes sent to the visitor.', EdgeResponseContentType: 'Content type of the answer.', EdgeResponseStatus: 'Status code sent to the visitor.', EdgeStartTimestamp: 'When the request arrived.', OriginIP: 'IP address of your server.', OriginResponseStatus: 'Status code of your server.', RayID: 'ID of the request.', SecurityAction: 'What the security rules did.', WorkerSubrequest: 'Whether a Worker sent it.', ZoneName: 'Domain.',
};
const FIELDS = {
  http_requests: REQUESTS,
  firewall_events: { Action: 'What was done.', ClientIP: 'IP address of the visitor.', ClientRequestHost: 'Host.', ClientRequestPath: 'Path.', Datetime: 'When it happened.', RayID: 'ID of the request.', RuleID: 'Rule that matched.', Source: 'Product that acted.' },
  dns_logs: { ColoCode: 'Data center.', QueryName: 'Name that was asked for.', QueryType: 'Type of the record.', ResponseCode: 'Answer.', SourceIP: 'IP address of the resolver.', Timestamp: 'When it was asked.' },
  gateway_dns: { Datetime: 'When it was asked.', Email: 'Person.', QueryName: 'Name that was asked for.', ResolverDecision: 'What Gateway did.' },
};

function start(hex, daysAgo) {
  const job = (n, status, source, target, progress, extra = {}) => ({ id: hex(`slurper ${n}`), createdAt: daysAgo(n * 1.5), finishedAt: status === 'running' || status === 'paused' ? null : daysAgo(n), overwrite: false, status, source: { endpoint: null, pathPrefix: null, keys: null, ...source }, target: { vendor: 'r2', jurisdiction: 'default', ...target }, progress, ...extra });
  return {
    slurper: [
      job(0.02, 'running', { vendor: 's3', bucket: 'acme-photos', pathPrefix: 'originals/2026/' }, { bucket: 'media' }, [18_400, 11_212, 37, 4]),
      job(1, 'paused', { vendor: 'gcs', bucket: 'acme-exports-europe-west' }, { bucket: 'backups', jurisdiction: 'eu' }, [920, 410, 0, 0], { overwrite: true }),
      job(9, 'completed', { vendor: 's3', bucket: 'old-website', endpoint: 'https://s3.eu-central-003.backblazeb2.com' }, { bucket: 'media' }, [3120, 3108, 12, 0]),
      job(24, 'aborted', { vendor: 'r2', bucket: 'staging', jurisdiction: 'default' }, { bucket: 'backups' }, [60, 21, 0, 2]),
    ],
    streams: structuredClone(SEEDS['pipelines/streams']), sinks: structuredClone(SEEDS['pipelines/sinks']), pipelines: structuredClone(SEEDS['pipelines/pipelines']),
    jobs: { account: structuredClone(SEEDS['logpush/logpush']), zone: structuredClone(SEEDS['logs/logpush']) }, owned: new Map(),
    policies: structuredClone(SEEDS['billing/spending']), activity: [
      { id: 'activity-1', policy_id: 'policy-1', action: 'updated', actor: 'dev@example.com', occurred_at: daysAgo(3), details: { before: { ...SEEDS['billing/spending'][0], threshold_cents: 3000 }, after: SEEDS['billing/spending'][0] } },
      { id: 'activity-2', policy_id: 'policy-4', action: 'created', actor: 'dev@example.com', occurred_at: daysAgo(12), details: { before: null, after: SEEDS['billing/spending'][3] } },
    ],
  };
}

const LOGS = [
  ['importErrorRetryExhaustion', 'Source answered 403 Forbidden', 'originals/2026/02/private/contract-with-a-long-file-name-that-does-not-fit.pdf'], ['importSkippedStorageClass', null, 'originals/2026/01/archive.tar'],
  ['importSkippedOversized', 'Object is larger than 1 TB', 'originals/2026/01/backup.img'], ['migrationStart', null, null],
];

export default async function ({ is, A, Z, path, q, body, headers, method, db, ok, fail, paged, send, hex, daysAgo }) {
  let m;
  const d = (db.moving ??= start(hex, daysAgo));
  const list = (rows, most = 50) => rows.slice(Number(q.get('offset') ?? 0), Number(q.get('offset') ?? 0) + Math.min(most, Number(q.get('limit') ?? most)));
  const yes = (value, info) => { ok(value, info); return true; };
  const no = (...args) => { fail(...args); return true; };

  /* ---------- Super Slurper ---------- */
  if (is(`GET ${A}/slurper/jobs`)) return yes(list(d.slurper).map(({ progress: _p, ...job }) => job));
  if ((m = is(`PUT ${A}/slurper/(source|target)/connectivity-precheck`))) return yes({ connectivityStatus: /wrong/.test(JSON.stringify(body)) ? 'error' : 'success' });
  if (is(`POST ${A}/slurper/jobs`)) {
    if (!body.source?.secret || !body.target?.secret) return no(400, 1000, 'Missing credentials');
    const strip = ({ secret: _s, ...rest }) => rest;
    d.slurper.unshift({ id: hex(`slurper new ${d.slurper.length}`), createdAt: daysAgo(0), finishedAt: null, status: 'running', overwrite: body.overwrite ?? true, source: { endpoint: null, pathPrefix: null, keys: null, ...strip(body.source) }, target: strip(body.target), progress: [0, 0, 0, 0] });
    send(201, { success: true, errors: [], messages: [], result: { id: d.slurper[0].id } });
    return true;
  }
  if ((m = is(`(GET|PUT|DELETE) ${A}/slurper/jobs/(\\w+)(?:/(\\w+))?`))) {
    const at = d.slurper.findIndex((j) => j.id === m[3]), job = d.slurper[at], what = m[4];
    if (!job) return no(404, 1002, 'Job not found');
    const [objects, transferredObjects, skippedObjects, failedObjects] = job.progress;
    if (m[1] === 'GET' && !what) { const { progress: _p, ...shown } = job; return yes(shown); }
    if (what === 'progress') return yes({ id: job.id, createdAt: job.createdAt, status: job.status, objects, transferredObjects, skippedObjects, failedObjects });
    if (what === 'logs') return yes(list(failedObjects ? LOGS.map(([logType, message, objectKey], i) => ({ job: job.id, createdAt: daysAgo(0.01 * (i + 1)), logType, message, objectKey })) : [{ job: job.id, createdAt: job.createdAt, logType: 'migrationStart', message: null, objectKey: null }]));
    if (m[1] === 'DELETE') { if (!['completed', 'aborted'].includes(job.status)) return no(400, 1003, 'Job is still running'); d.slurper.splice(at, 1); return yes('success'); }
    const next = { pause: 'paused', resume: 'running', abort: 'aborted' }[what];
    if (!next) return false;
    job.status = next;
    if (next === 'aborted') job.finishedAt = daysAgo(0);
    return yes('success');
  }

  /* ---------- Pipelines ---------- */
  const strip = ({ config, ...sink }) => ({ ...sink, config: Object.fromEntries(Object.entries(config).filter(([k]) => k !== 'token' && (k !== 'credentials' || sink.name === 'orders_archive'))) });
  const tablesOf = (sql) => {
    const [, sink] = /insert\s+into\s+(\w+)/i.exec(sql ?? '') ?? [], [, stream] = /\bfrom\s+(\w+)/i.exec(sql ?? '') ?? [];
    const from = d.streams.find((s) => s.name === stream), to = d.sinks.find((s) => s.name === sink);
    return !to ? `Table '${sink ?? ''}' not found` : !from ? `Table '${stream ?? ''}' not found` : [{ id: from.id, name: from.name, type: 'stream', version: from.version }, { id: to.id, name: to.name, type: 'sink', version: to.version }];
  };
  if (is(`POST ${A}/pipelines/v1/validate_sql`)) {
    const tables = tablesOf(body.sql);
    return typeof tables === 'string' ? no(400, 1012, `SQL is not valid: ${tables}`) : yes({ tables: Object.fromEntries(tables.map((t) => [t.name, t])), graph: { nodes: [], edges: [] } });
  }
  if ((m = is(`GET ${A}/pipelines/v1/(pipelines|streams|sinks)`))) { paged(m[2] === 'sinks' ? d.sinks.map(strip) : d[m[2]]); return true; }
  if ((m = is(`POST ${A}/pipelines/v1/(pipelines|streams|sinks)`))) {
    const kind = m[2], rows = d[kind], id = hex(`${kind} new ${rows.length}`), dates = { created_at: daysAgo(0), modified_at: daysAgo(0) };
    if (rows.some((r) => r.name === body.name)) return no(409, 1005, `${body.name} already exists`);
    if (kind === 'pipelines' && typeof tablesOf(body.sql) === 'string') return no(400, 1012, tablesOf(body.sql));
    rows.unshift(kind === 'pipelines' ? { id, status: 'initializing', ...body, ...dates } : kind === 'streams' ? { id, ...body, endpoint: `https://${id}.ingest.example.com`, version: 1, ...dates } : { id, ...body, version: 1, ...dates });
    return yes(kind === 'sinks' ? strip(rows[0]) : rows[0]);
  }
  if ((m = is(`(GET|PATCH|DELETE|POST) ${A}/pipelines/v1/(pipelines|streams|sinks)/(\\w+)(?:/(\\w+))?`))) {
    const rows = d[m[3]], row = rows.find((r) => r.id === m[4]);
    if (!row) return no(404, 1003, 'Not found');
    if (m[5] === 'update_tables') { row.status = 'initializing'; row.failure_reason = null; row.updated = true; return yes({ id: row.id, name: row.name, status: row.status }); }
    if (m[1] === 'DELETE') {
      d[m[3]] = rows.filter((r) => r !== row);
      if (m[3] === 'streams') d.pipelines = d.pipelines.filter((p) => !p.sql.toLowerCase().includes(` from ${row.name}`));
      return yes(null);
    }
    if (m[1] === 'PATCH') {
      if (m[3] === 'streams') { Object.assign(row, body.http && { http: body.http }, body.worker_binding && { worker_binding: body.worker_binding }); return yes(row); }
      Object.assign(row.config, body.config); row.version += 1;
      return yes(strip(row));
    }
    if (m[3] !== 'pipelines') return yes(m[3] === 'sinks' ? strip(row) : row);
    const tables = tablesOf(row.sql), old = row.name === 'orders_by_country' && !row.updated;
    return yes({ ...row, failure_reason: row.failure_reason ?? null, outdated: old, tables: typeof tables === 'string' ? [] : tables.map((t) => ({ ...t, latest: t.version, ...(old && t.type === 'sink' && { version: t.version - 1 }) })) });
  }

  /* ---------- Logpush ---------- */
  const where = `/(accounts|zones)/([0-9a-f]{32})/logpush`;
  if ((m = is(`(GET|POST|PUT|DELETE) ${where}/(.+)`))) {
    const zone = m[2] === 'zones', kind = zone ? 'zone' : 'account', rows = d.jobs[kind], [what, id, more] = m[4].split('/');
    // The token deliberately lacks this permission in the account. A test can switch it on.
    if (!zone && !db.logpush) return no(403, 10000, 'Authentication error');
    const conf = body?.destination_conf ?? '', owned = !/^(gs:|sumo:|s3:(?!.*access-key-id=))/.test(conf);
    const shown = ({ ownership_challenge: _o, filter: _f, ...job }) => job;
    if (what === 'datasets') return FIELDS[id] ? yes(FIELDS[id]) : yes({ Datetime: 'When it happened.', Email: 'Person.', Action: 'What was done.' });
    if (what === 'ownership' && !id) { d.owned.set(conf, 'made-up-proof'); return yes({ filename: 'http/ownership-challenge-1a2b3c.txt', message: '', valid: true }); }
    if (what === 'ownership') return yes({ valid: d.owned.get(conf) === body.ownership_challenge });
    if (what === 'validate') return yes(/wrong/.test(conf) ? { valid: false, message: 'error uploading the test file: status code 403' } : { valid: true, message: '' });
    if (what !== 'jobs') return false;
    if (!id && m[1] === 'GET') return yes(rows.map(shown));
    const allowed = () => owned || d.owned.get(conf) === body.ownership_challenge;
    const named = () => ({ destination_name: conf.replace(/\?.*$/, '') });
    if (!id && m[1] === 'POST') {
      if (!allowed()) return no(400, 1002, 'ownership_challenge is not valid');
      const job = { enabled: false, last_complete: null, last_error: null, error_message: null, ...body, ...named(), id: 300 + rows.length };
      rows.unshift(job);
      send(201, { success: true, errors: [], messages: [], result: shown(job) });
      return true;
    }
    const job = rows.find((j) => String(j.id) === id);
    if (!job || more) return no(404, 1003, 'Job not found');
    if (m[1] === 'DELETE') { d.jobs[kind] = rows.filter((j) => j !== job); return yes({ id: job.id }); }
    if (m[1] === 'PUT') { if (conf && !allowed()) return no(400, 1002, 'ownership_challenge is not valid'); Object.assign(job, body, conf && named()); }
    return yes(shown(job));
  }

  /* ---------- Spend policies ---------- */
  if (is(`GET ${A}/billing/spend-policies`)) return yes(d.policies);
  if (is(`GET ${A}/billing/spend-policies/activity`)) {
    const rows = d.activity.filter((a) => q.get('period') === 'all' || Date.parse(a.occurred_at) > Date.parse(daysAgo(19)));
    return yes(rows.slice(0, Number(q.get('limit') ?? 20)), { cursor: '', count: rows.length });
  }
  if ((m = is(`GET ${A}/billing/spend-policies/([\\w-]+)/audit`))) {
    const p = d.policies.find((x) => x.id === m[2]), at = p?.current_state;
    return yes(at?.status !== 'limit_reached' ? [] : [{ action: p.action, balance_cents: at.balance_cents, billing_period_start: at.billing_period_start, billing_period_end: at.billing_period_end, created_at: daysAgo(2), policy_version: p.version, reason: 'limit_reached', source: 'kafka', threshold_cents: p.threshold_cents, trigger: 'limit_reached' }]);
  }
  if (/\/billing\/spend-policies(\/[\w-]+)?$/.test(path) && method !== 'GET' && (m = is(`(POST|PUT|DELETE) ${A}/billing/spend-policies(?:/([\\w-]+))?`))) {
    const old = d.policies.find((p) => p.id === m[3]), log = (action, before, after) => d.activity.unshift({ id: `activity-${d.activity.length + 1}`, policy_id: after.id, action, actor: 'dev@example.com', occurred_at: daysAgo(0), details: { before, after } });
    if (m[1] !== 'POST') {
      if (!old) return no(404, 1004, 'Policy not found');
      if (!headers['if-match']) return no(428, 1005, 'If-Match header is required');
      if (headers['if-match'] !== `"${old.version}"`) return no(412, 1006, 'Policy version does not match');
    }
    if (m[1] === 'DELETE') { d.policies = d.policies.filter((p) => p !== old); log('deleted', old, old); return yes(null); }
    const strange = Object.keys(body).filter((k) => !['action', 'enabled', 'name', 'product_id', 'threshold_cents', 'notification_email'].includes(k));
    if (strange.length) return no(400, 1001, `Unknown field ${strange[0]}`);
    if (body.enabled && body.action === 'usage_block' && d.policies.some((p) => p !== old && p.enabled && p.action === 'usage_block' && p.product_id === body.product_id)) return no(409, 1007, 'An enabled usage_block policy already exists for this product');
    const spent = SEEDS['billing/spending'].find((p) => p.product_id === body.product_id && p.enabled)?.current_state?.balance_cents ?? 0;
    const row = { ...body, notification_email: body.notification_email ?? '', id: old?.id ?? `policy-${d.policies.length + 10}`, version: (old?.version ?? 0) + 1, created_at: old?.created_at ?? daysAgo(0), updated_at: daysAgo(0), current_state: { status: !body.enabled ? 'disabled' : spent >= body.threshold_cents ? 'limit_reached' : 'below_limit', balance_cents: body.enabled ? spent : null, billing_period_start: daysAgo(19), billing_period_end: daysAgo(-11), evaluated_at: daysAgo(0), enforcement: null } };
    if (old) d.policies[d.policies.indexOf(old)] = row; else d.policies.unshift(row);
    const only = old && old.enabled !== row.enabled && ['name', 'action', 'product_id', 'threshold_cents', 'notification_email'].every((k) => old[k] === row[k]);
    log(!old ? 'created' : only ? (row.enabled ? 'enabled' : 'disabled') : 'updated', old ?? null, row);
    if (old) return yes(row);
    send(201, { success: true, errors: [], messages: [], result: row });
    return true;
  }
  return false;
}
