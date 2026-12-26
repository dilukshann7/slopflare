// Runs of workflows, waiting messages, Workers for Platforms and containers: what their lists cannot answer.
// Tests set `db.compute` to { usage: 'refused', registry: 'refused' } to see how the app explains it.
import { SEEDS } from '../seeds.mjs';

const at = (msAgo) => new Date(Date.now() - msAgo).toISOString();
const MIN = 60_000, HOUR = 60 * MIN;
const retry = { retries: { limit: 5, delay: '10 seconds', backoff: 'exponential' }, timeout: '10 minutes' };

const once = (start, took, extra = {}) => ({ start: at(start), end: took === null ? null : at(start - took), success: took === null ? null : true, error: null, ...extra });
const step = (name, start, took, output, extra = {}) => ({ type: 'step', name: `${name}-1`, start: at(start), end: took === null ? null : at(start - took), success: took === null ? null : true, output: output === undefined ? null : JSON.stringify(output), config: retry, attempts: [once(start, took)], ...extra });
const refusedCard = { name: 'PaymentError', message: 'The bank did not answer in time' };
const lines = (n) => Array.from({ length: n }, (_, i) => ({ sku: `ITEM-${1000 + i}`, amount: (i % 4) + 1, shelf: `B${i % 12}` }));

function steps(from) {
  return [
    step('load the order', from, 420, { order: 42, customer: 'ann@example.com', total: 128.5 }),
    step('charge the card', from - 1000, 34_000, { paid: true, reference: 'made-up-reference' }, { attempts: [once(from - 1000, 9000, { success: false, error: refusedCard }), once(from - 20_000, 9000, { success: false, error: refusedCard }), once(from - 34_000, 1000)] }),
    { type: 'sleep', name: 'wait before packing-1', start: at(from - 36_000), end: at(from - 96_000), finished: true, error: null },
    step('make the packing list', from - 97_000, 2300, undefined, { output: `${JSON.stringify(lines(400)).slice(0, 1000)}` }),
  ];
}

/** Everything about one run, made up once from its row in the list. */
function detail(row) {
  const from = Date.now() - Date.parse(row.started_on ?? row.created_on ?? at(0));
  const all = steps(from);
  const waiting = { type: 'waitForEvent', name: 'wait for the approval-1', start: at(from - 100_000), end: at(from - 24 * HOUR * 30), finished: false, event_type: 'order-approved', error: null };
  const last = step('send the receipt', from - 101_000, 800, 'Sent to ann@example.com');
  const failed = { ...all[1], success: false, output: null, attempts: all[1].attempts.map((a) => ({ ...a, success: false, error: refusedCard })) };
  const approved = { ...waiting, end: at(from - 101_000), finished: true, output: JSON.stringify({ approved: true, by: 'dev@example.com' }) };
  const hidden = step('make a login link', from - 102_000, 90, undefined, { output: '[REDACTED]', config: { ...retry, sensitive: 'output' } });
  const file = step('make the invoice', from - 103_000, 1900, undefined, { output: null });
  const byStatus = {
    queued: [], running: [...all, step('send the receipt', 2 * MIN, null, undefined, { attempts: [once(2 * MIN, 4000, { success: false, error: { name: 'Error', message: 'mail.example.com answered 503' } })] })],
    waiting: [...all, waiting], paused: [...all.slice(0, 3)], complete: [...all, approved, last, hidden, file],
    errored: [all[0], failed], terminated: [...all.slice(0, 2), { ...all[2], end: at(from - 24 * HOUR), finished: false }, { type: 'termination', trigger: { source: 'user' } }],
  };
  return {
    status: row.status, queued: at(from + 900), start: row.started_on, end: row.ended_on, success: row.ended_on ? row.status === 'complete' : null,
    error: row.status === 'errored' ? refusedCard : null, output: row.status === 'complete' ? JSON.stringify({ shipped: true, parcels: 2 }) : null,
    params: { order: 42, customer: { email: 'ann@example.com', country: 'LK' } }, rollback: null, steps: byStatus[row.status] ?? all,
    trigger: { source: row.trigger_source, ...(row.trigger_source === 'event' ? { event: { type: 'order-created', source: {} } } : {}) }, versionId: row.version_id,
    ...(row.trigger_source === 'cron' ? { schedule: { cron: '0 3 * * *', scheduledTime: Date.now() - from } } : {}),
  };
}

function workflows({ is, A, q, body, method, db, ok, fail }) {
  const m = is(`\\w+ ${A}/workflows/([\\w-]+)/instances(?:/([\\w-]+))?(?:/(status|step|events)(?:/([^/]+))?)?`);
  if (!m) return false;
  const [, , name, id, part, type] = m, list = `workflows/${name}/instances`;
  if (!db.products.has(list)) db.products.set(list, structuredClone(SEEDS['workflows/workflows/child']));
  const rows = db.products.get(list);
  if (!id && method === 'GET') {
    const fits = rows.filter((r) => (!q.get('status') || r.status === q.get('status')) && (!q.get('date_start') || r.created_on >= q.get('date_start'))), shown = q.get('direction') === 'asc' ? fits.toReversed() : fits;
    const per = Number(q.get('per_page') ?? 50), from = Number(q.get('cursor') || 0);
    return ok(shown.slice(from, from + per), { per_page: per, count: Math.min(per, shown.length), total_count: shown.length, ...(from + per < shown.length ? { cursor: String(from + per) } : {}) }), true;
  }
  if (!id && method === 'POST') {
    const made = { id: body?.instance_id ?? `made-in-a-test-${rows.length}`, status: 'queued', trigger_source: 'api', created_on: at(0), started_on: null, ended_on: null, version_id: rows[0]?.version_id };
    if (rows.some((r) => r.id === made.id)) return fail(409, 10405, 'An instance with this ID already exists.'), true;
    rows.unshift(made);
    db.runs = new Map(db.runs).set(made.id, { ...detail(made), params: body?.params ?? {} }); // As it was sent: the code gets text as text.
    return ok(made), true;
  }
  const row = rows.find((r) => r.id === id);
  if (!row) return fail(404, 10200, 'Workflow instance not found'), true;
  db.runs ??= new Map();
  if (!db.runs.has(id)) db.runs.set(id, detail(row));
  const run = db.runs.get(id);
  const now = (status, end) => { row.status = run.status = status; row.ended_on = run.end = end; };
  if (!part && method === 'GET') {
    // A run goes on while somebody looks at it.
    run.seen = (run.seen ?? 0) + 1;
    if (run.status === 'waitingForPause') now('paused', null);
    else if (run.status === 'queued' && run.seen > 2) { run.start = row.started_on = at(0); run.steps = [step('load the order', 0, null)]; now('running', null); }
    const { seen: _seen, ...shown } = run;
    return ok({ ...shown, step_count: run.steps.length }), true;
  }
  if (part === 'status') {
    if (body.status === 'pause') now(run.status === 'running' ? 'waitingForPause' : 'paused', null);
    if (body.status === 'resume') now('running', null);
    if (body.status === 'terminate') { now('terminated', at(0)); run.steps.push({ type: 'termination', trigger: { source: 'api' } }); }
    if (body.status === 'restart') { Object.assign(run, { steps: [], error: null, output: null, start: null, seen: 0 }); row.started_on = null; now('queued', null); }
    return ok({ status: run.status, timestamp: at(0) }), true;
  }
  if (part === 'events') {
    const waits = run.steps.find((s) => s.type === 'waitForEvent' && !s.finished && s.event_type === decodeURIComponent(type));
    if (waits) { Object.assign(waits, { finished: true, end: at(0), output: JSON.stringify(body) }); run.steps.push(step('send the receipt', 0, null)); now('running', null); }
    return ok(null), true;
  }
  if (part === 'step') {
    const found = run.steps.find((s) => s.name === q.get('name') && s.type === q.get('type'));
    if (!found) return fail(404, 10201, 'Step not found'), true;
    if (found.name.startsWith('make the invoice')) return 'file';
    const output = found.name.startsWith('make the packing list') ? lines(400) : found.output === null ? null : JSON.parse(found.output);
    return ok({ status: 'complete', error: null, output }), true;
  }
  return false;
}

const base64 = (text) => Buffer.from(text).toString('base64');
/** Requests name the Worker of a consumer script_name, and answers name it script. */
function consumers({ is, A, body, db, ok, fail, hex }) {
  const m = is(`(POST|PUT) ${A}/queues/(\\w+)/consumers(?:/(\\w+))?`);
  if (!m) return false;
  const list = `queues/${m[3]}/consumers`;
  if (!db.products.has(list)) db.products.set(list, structuredClone(SEEDS['queues/queues/child']));
  const rows = db.products.get(list), old = rows.find((r) => r.consumer_id === m[4]), { script_name: script, ...rest } = body;
  if (m[4] && !old) return fail(404, 10003, 'consumer not found'), true;
  if (body.type === 'worker' && !script) return fail(400, 10026, 'script_name is required for a consumer of the type worker'), true;
  const row = { consumer_id: old?.consumer_id ?? hex(`consumer new ${rows.length}`), queue_name: old?.queue_name ?? 'emails', created_on: old?.created_on ?? at(0), dead_letter_queue: '', ...rest, ...(script && { script }) };
  if (old) rows[rows.indexOf(old)] = row; else rows.unshift(row);
  return ok(row), true;
}

function queues({ is, A, body, method, db, ok, fail, hex }) {
  const m = is(`(\\w+) ${A}/queues/(\\w+)/(metrics|messages|messages/peek|messages/purge|purge)`);
  if (!m) return false;
  const [, , , id, part] = m;
  db.waiting ??= new Map([[hex2(SEEDS, 'emails'), [
    ['json', base64(JSON.stringify({ to: 'ann@example.com', template: 'welcome', order: 42 })), 0, 2],
    ['json', base64(JSON.stringify({ to: 'a-customer-with-a-very-long-name@mail.example.com', template: 'monthly-report', attachments: ['report-2026-11.pdf', 'invoice-2026-11.pdf'] })), 3, 260],
    ['text', 'Plain text, for example from a script\nwith a second line', 1, 41],
    ['bytes', Buffer.from([0xff, 0xd8, 0xff, 0x00, 0x10, 0x4a]).toString('base64'), 0, 12],
  ].map(([type, text, attempts, minutes], i) => ({ id: hex(`message ${i}`), body: text, attempts, timestamp_ms: Date.now() - minutes * MIN, metadata: { 'CF-Content-Type': type, 'CF-sourceMessageSource': 'worker' }, ref: `ref-${i}` }))]]);
  const list = db.waiting.get(id) ?? [];
  if (part === 'metrics') return ok({ backlog_count: list.length, backlog_bytes: list.reduce((sum, x) => sum + x.body.length, 0), oldest_message_timestamp_ms: Math.min(...list.map((x) => x.timestamp_ms), Infinity) === Infinity ? 0 : Math.min(...list.map((x) => x.timestamp_ms)) }), true;
  if (method !== 'POST') return false;
  if (part === 'messages/peek') return ok({ messages: list.slice(0, body?.batch_size ?? 5) }), true;
  if (part === 'messages/purge') {
    const refs = body.refs.map((r) => r.ref), left = list.filter((x) => !refs.includes(x.ref));
    if (left.length === list.length) return ok({ errors: [], warnings: Object.fromEntries(refs.map((r) => [r, 'message not found'])) }), true;
    db.waiting.set(id, left);
    return ok({ errors: [], warnings: {} }), true;
  }
  if (part === 'purge') { db.waiting.set(id, []); return false; }
  if (body.content_type === 'json' && typeof body.body !== 'object') return fail(400, 10026, 'body must be an object'), true;
  db.waiting.set(id, [...list, { id: hex(`sent ${list.length}`), body: body.content_type === 'json' ? base64(JSON.stringify(body.body)) : body.body, attempts: 0, timestamp_ms: Date.now(), metadata: { 'CF-Content-Type': body.content_type }, ref: `sent-${list.length}` }]);
  return ok({ metadata: { metrics: { backlog_count: list.length + 1 } } }), true;
}
const hex2 = (seeds, name) => seeds['queues/queues'].find((r) => r.queue_name === name).queue_id;

const MODULES = [
  ['index.js', 'application/javascript+module', 'import { price } from \'./prices.js\';\n\nexport default {\n  async fetch(request, env) {\n    const plan = await env.SETTINGS.get(\'plan\');\n    return Response.json({ shop: env.SHOP_NAME, plan, price: price(plan) });\n  },\n};\n'],
  ['prices.js', 'application/javascript+module', 'const PRICES = { free: 0, pro: 20 };\n\nexport const price = (plan) => PRICES[plan] ?? 0;\n'],
];

async function platforms({ is, A, body, raw, headers, method, path, db, ok, fail, res, hex }) {
  if (!path.includes('/workers/dispatch/')) return false;
  const root = 'workers/dispatch/namespaces';
  if (!db.products.has(root)) db.products.set(root, structuredClone(SEEDS['platforms/platforms']));
  const spaces = db.products.get(root);
  const place = (ns) => `${root}/${ns}/scripts`;
  for (const ns of spaces) {
    if (!db.products.has(place(ns.namespace_name))) db.products.set(place(ns.namespace_name), ns.script_count ? structuredClone(SEEDS['platforms/platforms/child']) : []);
    ns.script_count = db.products.get(place(ns.namespace_name)).length;
  }
  if (is(`POST ${A}/${root}`)) {
    if (spaces.some((n) => n.namespace_name === body.name)) return fail(409, 100120, 'A dispatch namespace with this name already exists.'), true;
    const made = { namespace_id: hex(`namespace ${body.name}`), namespace_name: body.name, script_count: 0, trusted_workers: !!body.trusted_workers, created_on: at(0), modified_on: at(0) };
    spaces.unshift(made);
    return ok(made), true;
  }
  let m = is(`DELETE ${A}/${root}/([\\w-]+)`);
  if (m && db.products.get(place(m[2]))?.length) return fail(400, 100121, 'This namespace still has Workers in it.'), true;
  m = is(`\\w+ ${A}/${root}/([\\w-]+)/scripts/([\\w-]+)(?:/(settings|content|secrets|tags)(?:/([^/]+))?)?`);
  if (!m) return false;
  const [, , ns, name, part, rest] = m, value = rest && decodeURIComponent(rest);
  const row = db.products.get(place(ns))?.find((r) => r.script.id === name);
  if (!row) return fail(404, 10007, 'This Worker does not exist on your account.'), true;
  if (!part) return method === 'GET' ? (ok(row), true) : false;
  const { script } = row;
  db.customerBindings ??= new Map();
  const id = `${ns}/${name}`;
  if (!db.customerBindings.has(id)) db.customerBindings.set(id, name === 'demo' ? [] : [{ type: 'plain_text', name: 'SHOP_NAME', text: 'Made-up shop' }, { type: 'json', name: 'LIMITS', json: { orders: 100 } }, { type: 'secret_text', name: 'PAYMENT_KEY' }, { type: 'kv_namespace', name: 'SETTINGS', namespace_id: db.namespaces[0].id }, { type: 'r2_bucket', name: 'FILES', bucket_name: 'media' }]);
  const bindings = db.customerBindings.get(id);
  const changed = () => { row.modified_on = at(0); };
  if (part === 'content') {
    if (name === 'demo') { res.writeHead(200, { 'content-type': 'application/javascript' }); res.end('addEventListener(\'fetch\', (event) => {\n  event.respondWith(new Response(\'Hello\'));\n});\n'); return true; }
    const boundary = 'mock-customer-parts';
    res.writeHead(200, { 'content-type': `multipart/form-data; boundary=${boundary}`, 'cf-entrypoint': 'index.js' });
    res.end(`${MODULES.map(([file, type, code]) => `--${boundary}\r\nContent-Disposition: form-data; name="${file}"; filename="${file}"\r\nContent-Type: ${type}\r\n\r\n${code}\r\n`).join('')}--${boundary}--\r\n`);
    return true;
  }
  if (part === 'settings') {
    if (method === 'PATCH') {
      const form = await new Response(raw, { headers: { 'content-type': headers['content-type'] } }).formData();
      const sent = JSON.parse(form.get('settings'));
      if (sent.annotations) return fail(400, 10021, 'Annotations are not supported here.'), true;
      // Like Cloudflare: a binding that is not in the list is gone.
      if (sent.bindings) db.customerBindings.set(id, sent.bindings.map((b) => (b.type === 'inherit' ? bindings.find((x) => x.name === b.name && x.name !== db.unresolvable) : b)).filter(Boolean));
      if (sent.observability) script.observability = sent.observability;
      changed();
    }
    return ok({ bindings: db.customerBindings.get(id), observability: script.observability ?? null, compatibility_date: script.compatibility_date, compatibility_flags: script.compatibility_flags, tags: script.tags, logpush: false, usage_model: 'standard' }), true;
  }
  if (part === 'secrets') {
    if (method === 'PUT') { db.customerBindings.set(id, [...bindings.filter((b) => b.name !== body.name), { type: body.type, name: body.name }]); changed(); return ok({ name: body.name, type: body.type }), true; }
    if (method === 'DELETE') { db.customerBindings.set(id, bindings.filter((b) => b.name !== value)); changed(); return ok(null), true; }
    return ok(bindings.filter((b) => b.type.startsWith('secret_'))), true;
  }
  script.tags ??= [];
  if (method === 'PUT' && value) script.tags = [...new Set([...script.tags, value])];
  if (method === 'DELETE') script.tags = script.tags.filter((t) => t !== value);
  return ok(method === 'GET' ? script.tags : null), true;
}

function containers({ is, A, q, body, method, path, db, ok, fail, hex }) {
  if (!path.includes('/containers/')) return false;
  if (is(`GET ${A}/containers/usage`)) return db.compute?.usage === 'refused' ? fail(403, 10000, 'Authentication error') : ok({ usage: { instances: 6, vcpus: 4.6, memory_mib: 26_112, disk_mb: 56_000 }, maximum: { vcpus: 1500, memory_mib: 6_291_456, disk_mb: 30_000_000 }, utilization: { vcpus: 0.3, memory_mib: 0.4, disk_mb: 0.2 } }), true;
  if (is(`POST ${A}/containers/registries`)) {
    if (db.compute?.registry === 'refused') return fail(400, 1000, 'The credentials were not accepted by the registry.'), true;
    if (!body.auth?.private_credential?.store_id || !body.auth.private_credential.secret_name) return fail(400, 1000, 'Raw secret values are not accepted.'), true;
    const made = { domain: body.domain, kind: body.kind, public_key: body.auth.public_credential, created_at: at(0) };
    db.products.get('containers/registries').push(made);
    return ok(made), true;
  }
  let m = is(`PATCH ${A}/containers/applications/([\\w-]+)`);
  if (m && Object.keys(body).some((k) => !['max_instances', 'rollout_active_grace_period', 'observability', 'constraints', 'configuration'].includes(k))) return fail(400, 1000, 'Unknown field'), true;
  if (m && body.observability) {
    const shared = ['target_instance_percentage', 'target_instance_count'].some((k) => k in body.observability);
    if (shared && !body.observability.logs?.enabled) return fail(400, 1000, 'observability: a target needs logs to be enabled'), true;
    // Replaced as a whole. The rest of the body is merged by resources.mjs.
    const found = (db.products.get('containers/applications') ?? []).find((r) => r.id === m[2]);
    if (found) found.observability = {};
  }
  m = is(`GET ${A}/containers/applications/([\\w-]+)/(versions|instances-v2)`);
  if (!m) return false;
  const app = (db.products.get('containers/applications') ?? SEEDS['containers/containers']).find((r) => r.id === m[2]);
  if (!app) return fail(404, 1000, 'APPLICATION_NOT_FOUND'), true;
  const image = app.configuration.image;
  if (m[3] === 'versions') {
    const rolling = !!app.active_rollout_id;
    return ok(Array.from({ length: Math.min(app.version ?? 1, 7) }, (_, i) => ({ version: app.version - i, percentage: rolling ? [25, 75][i] ?? 0 : i ? 0 : 100, configuration: { ...app.configuration, image: i ? image.replace(/:.*$/, `:previous-${i}`) : image, environment_variables: [{ name: 'QUEUE_PASSWORD', value: 'made-up-container-password' }] } }))), true;
  }
  const instance = (n, state, extra = {}) => ({ id: hex(`instance ${m[2]} ${n}`) + hex(`end ${n}`), application_id: m[2], image, configuration: { vcpu: 1, memory: 6144, disk: 12_000 }, status: { state, updated_at: at(n * 7 * MIN) }, ...extra });
  const running = Array.from({ length: app.health.instances?.active ?? 0 }, (_, n) => instance(n, 'running', { name: n ? undefined : 'job-2026-12-video-of-the-winter-party', location: { name: ['sin02', 'fra05', 'iad11'][n % 3], region: ['APAC', 'WEUR', 'ENAM'][n % 3] }, started_at: at((n + 1) * 3 * HOUR) }));
  const starting = app.max_instances > 4 ? [instance(20, 'provisioning', { location: { name: 'cmb01', region: 'APAC' } })] : [];
  const stopped = app.version > 2 ? [instance(30, 'stopped', { last_termination: { stopped_at: at(5 * HOUR), exit_code: 0, placement_id: 'x' } }), instance(31, 'failed', { name: 'job-2026-11', last_termination: { stopped_at: at(30 * HOUR), exit_code: 137, placement_id: 'y' } })] : [];
  const all = q.get('state') === 'active' ? [...running, ...starting] : q.get('state') === 'not-active' ? stopped : [...running, ...starting, ...stopped];
  // Small pages, so that "Show more" can be tried.
  const from = Number(q.get('page_token') || 0), size = db.compute?.pageSize ?? Number(q.get('per_page') ?? 100);
  return method === 'GET' && (ok(all.slice(from, from + size), { per_page: size, ...(from + size < all.length ? { next_page_token: String(from + size) } : {}) }), true);
}

export default async function (ctx) {
  const { db, path, method, bytes } = ctx;
  // Other files refuse these on purpose.
  if (db.refuse?.test(path) || db.down || (db.readOnly && method !== 'GET')) return false;
  const run = workflows(ctx);
  if (run === 'file') { bytes(Buffer.from([0x25, 0x50, 0x44, 0x46, 0x00, 0xff, 0xfe]), 'application/octet-stream'); return true; }
  return run || consumers(ctx) || queues(ctx) || containers(ctx) || (await platforms(ctx));
}
