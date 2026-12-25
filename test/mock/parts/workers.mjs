// Workers: code, settings, versions, custom domains, builds, live and stored logs, and metrics.
import { createHash } from 'node:crypto';

const JS = 'application/javascript+module';
const API = `// src/router.ts
import { json, notFound } from './lib/respond.js';
import limits from './limits.txt';

const routes = new Map([
  ['GET /api/products', (env) => env.DB.prepare('SELECT id, name, price FROM products').all()],
  ['GET /api/health', () => ({ ok: true })],
]);

export default {
  async fetch(request, env, ctx) {
    const { pathname } = new URL(request.url);
    const route = routes.get(\`\${request.method} \${pathname}\`);
    if (!route) return notFound(pathname);

    const started = Date.now();
    const answer = await route(env);
    console.log(\`\${pathname} took \${Date.now() - started} ms\`, { limit: Number(limits) });
    return json(answer);
  },

  async scheduled(controller, env) {
    await env.SESSIONS.put('last-run', String(controller.scheduledTime));
  },
};
//# sourceMappingURL=index.js.map
`;
const RESPOND = `const headers = { 'content-type': 'application/json; charset=utf-8' };

export const json = (value, status = 200) => new Response(JSON.stringify(value), { status, headers });
export const notFound = (path) => json({ error: \`No route for \${path}\` }, 404);
`;
const WASM = Buffer.from([0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00, 0xff, 0xfe]);

function setup(db, hex) {
  const plain = (extra) => ({ observability: { enabled: true, head_sampling_rate: 1 }, placement: {}, compatibility_date: '2026-09-01', compatibility_flags: ['nodejs_compat'], ...extra });
  db.scripts = new Map([
    ['api-gateway', plain({
      main: 'index.js', modules: [{ name: 'index.js', type: JS, data: API }, { name: 'lib/respond.js', type: JS, data: RESPOND }, { name: 'limits.txt', type: 'text/plain', data: '250\n' }],
      bindings: [
        { type: 'kv_namespace', name: 'SESSIONS', namespace_id: hex(710) }, { type: 'd1', name: 'DB', id: db.databases[0].uuid, database_id: db.databases[0].uuid },
        { type: 'r2_bucket', name: 'MEDIA', bucket_name: 'media' }, { type: 'service', name: 'REPORTS', service: 'nightly-report', entrypoint: 'AdminApi' }, { type: 'durable_object_namespace', name: 'ROOMS', class_name: 'Room', namespace_id: hex(711) },
        { type: 'plain_text', name: 'ENVIRONMENT', text: 'production' }, { type: 'json', name: 'FEATURES', json: { search: true, checkout: 'v2' } },
      ],
      observability: { enabled: true, head_sampling_rate: 1, logs: { enabled: true, invocation_logs: true, destinations: ['grafana'] }, traces: { enabled: false, propagation_policy: null } },
    })],
    ['image-resizer', plain({ main: 'worker.mjs', modules: [{ name: 'worker.mjs', type: JS, data: "import resize from './resize.wasm';\n\nexport default {\n  fetch: (request) => resize(request),\n};\n" }, { name: 'resize.wasm', type: 'application/wasm', data: WASM }], bindings: [{ type: 'images', name: 'IMAGES' }], placement: { mode: 'targeted', region: 'aws:us-east-1' } })],
    ['nightly-report', plain({ script: "addEventListener('scheduled', (event) => {\n  event.waitUntil(REPORTS.put('last', String(event.scheduledTime)));\n});\n", bindings: [{ type: 'kv_namespace', name: 'REPORTS', namespace_id: hex(711) }], observability: null })],
  ]);
  db.workers[0].routes = db.routes;
  db.workers[0].has_modules = db.workers[1].has_modules = true;
  db.workers[2].last_deployed_from = 'dash';
  db.workerSubdomain = 'acme-lab';
  db.newestVersion = db.workerDeployments[0].versions[0].version_id;
  db.workerDomains = [{ id: 'd1', hostname: 'api.example.com', service: 'api-gateway', zone_id: db.zones[0].id, zone_name: 'example.com', enabled: true, previews_enabled: false }];
  db.tails = new Map();
  for (const w of db.workers) w.tag = hex(`tag ${w.id}`);
  setupBuilds(db, hex);
}

/* ---------- Builds from Git ---------- */

const STEPS = ['Initializing build environment...', 'Cloning repository...', 'Detected the following tools from environment: npm@11.6.2, nodejs@24.11.0', 'Installing project dependencies: npm clean-install --progress=false', 'added 214 packages in 9s', 'Executing user build command: npm run build', '\x1b[32mdist/index.js  48.2kb\x1b[0m'];
const ENDS = {
  success: ['Executing user deploy command: npx wrangler deploy', 'Uploaded api-gateway (3.41 sec)', 'Deployed api-gateway triggers (0.62 sec)', 'Success: Build command completed'],
  fail: ['\x1b[31mX [ERROR] No matching export in "src/lib/respond.ts" for import "redirect"\x1b[0m', '    src/router.ts:2:15', 'Failed: error occurred while running build command'],
  cancelled: ['Build was cancelled'],
};

/** Only the first Worker is built from Git. */
function setupBuilds(db, hex) {
  const start = Date.now();
  db.buildTriggers = [
    { trigger_uuid: 'b0000000-0000-4000-8000-000000000001', trigger_name: 'Deploy default branch', branch_includes: ['main'], branch_excludes: [], deploy_command: 'npx wrangler deploy', deleted_on: null, repo_connection: { provider_type: 'github', provider_account_name: 'acme', repo_name: 'api' } },
    { trigger_uuid: 'b0000000-0000-4000-8000-000000000002', trigger_name: 'Deploy non-production branches', branch_includes: ['*'], branch_excludes: ['main'], deploy_command: 'npx wrangler versions upload', deleted_on: null, repo_connection: { provider_type: 'github', provider_account_name: 'acme', repo_name: 'api' } },
  ];
  const commits = ['Add a redirect for old product links', 'Faster routing', 'Try the new checkout', 'Add caching for the product list and explain in the readme how long every kind of answer is kept', 'Update dependencies'];
  db.builds = Array.from({ length: 23 }, (_, i) => {
    const at = (s) => new Date(start - (i * 9 + 2) * 3_600_000 + s * 1000).toISOString();
    const main = i % 5 !== 2, outcome = i === 0 || i === 11 ? 'fail' : i === 6 ? 'cancelled' : 'success';
    return {
      build_uuid: `c0000000-0000-4000-8000-${String(i).padStart(12, '0')}`, status: 'stopped', build_outcome: outcome, created_on: at(0), initializing_on: at(2), running_on: at(6), stopped_on: at(48 + ((i * 17) % 70)),
      build_trigger_metadata: { author: i % 4 === 1 ? 'nimal' : 'dev', branch: main ? 'main' : 'feature/new-checkout', commit_hash: hex(`commit ${i}`), commit_message: commits[i % 5], deploy_command: main ? 'npx wrangler deploy' : 'npx wrangler versions upload' },
    };
  });
}

/** How far a build is. One that was started in the app takes 12 seconds. */
function advance(db, hex, b) {
  if (!b.started) return b;
  const age = Date.now() - b.started, at = (ms) => new Date(b.started + ms).toISOString();
  if (b.status === 'stopped') return b;
  if (age > 2000) Object.assign(b, { status: 'initializing', initializing_on: at(2000) });
  if (age > 4000) Object.assign(b, { status: 'running', running_on: at(4000) });
  if (age > 12_000) {
    Object.assign(b, { status: 'stopped', build_outcome: 'success', stopped_on: at(12_000) });
    if (b.build_trigger_metadata.branch === 'main') release(db, hex, b.build_trigger_metadata.commit_message);
  }
  return b;
}

function builds({ is, A, q, body, db, ok, fail, paged, hex }) {
  let m;
  const own = (tag) => tag === db.workers.find((w) => w.id === 'api-gateway')?.tag;
  const publicly = ({ started: _s, ...b }) => b;
  const start = (from) => {
    const b = { ...from, build_uuid: `c0000000-0000-4000-8000-${String(1000 + db.builds.length).padStart(12, '0')}`, status: 'queued', build_outcome: null, created_on: new Date().toISOString(), initializing_on: null, running_on: null, stopped_on: null, started: Date.now() };
    db.builds.unshift(b);
    ok(publicly(b));
    return true;
  };
  if ((m = is(`GET ${A}/builds/workers/(\\w+)/triggers`))) { ok(own(m[2]) ? db.buildTriggers : []); return true; }
  if ((m = is(`GET ${A}/builds/workers/(\\w+)/builds`))) { paged(own(m[2]) ? db.builds.map((b) => publicly(advance(db, hex, b))) : []); return true; }
  if (is(`GET ${A}/builds/builds/latest`)) {
    const tags = (q.get('external_script_ids') ?? '').split(',').filter(Boolean);
    if (!tags.length || tags.length > 20) { fail(400, 12001, 'Between 1 and 20 external script IDs are needed'); return true; }
    ok({ builds: Object.fromEntries(tags.filter(own).map((tag) => [tag, publicly(advance(db, hex, db.builds[0]))])) }); return true;
  }
  if ((m = is(`POST ${A}/builds/workers/(\\w+)/builds/([\\w-]+)/retry`))) return start(db.builds.find((b) => b.build_uuid === m[3]));
  if ((m = is(`POST ${A}/builds/triggers/([\\w-]+)/builds`))) return start(db.builds.find((b) => b.build_trigger_metadata.branch === body.branch));
  if ((m = is(`PUT ${A}/builds/builds/([\\w-]+)/cancel`))) {
    const b = advance(db, hex, db.builds.find((x) => x.build_uuid === m[2]));
    if (b.status === 'stopped') { fail(400, 12000, 'This build is already over.'); return true; }
    Object.assign(b, { status: 'stopped', build_outcome: 'cancelled', stopped_on: new Date().toISOString() });
    ok(publicly(b)); return true;
  }
  if ((m = is(`GET ${A}/builds/builds/([\\w-]+)/logs`))) {
    const b = advance(db, hex, db.builds.find((x) => x.build_uuid === m[2]));
    const from = Date.parse(b.created_on);
    const text = b.status === 'queued' ? [] : b.status === 'stopped' ? [...STEPS, ...(ENDS[b.build_outcome] ?? [])] : STEPS.slice(0, Math.ceil((Date.now() - b.started) / 1600));
    // In two parts, as Cloudflare does with long logs.
    const at = { 'part-2': 5, end: Infinity }[q.get('cursor')] ?? 0;
    const lines = text.map((line, i) => [from + i * 4000, line]);
    ok({ cursor: at ? 'end' : 'part-2', truncated: false, lines: lines.slice(at, at ? undefined : 5) }); return true;
  }
  return false;
}

/* ---------- Stored logs ---------- */

/** The last day of the first Worker, one event for each run and one for each line it logged, the newest first. */
function storedEvents(db, hex) {
  if (db.stored) return db.stored;
  const now = Date.now();
  db.stored = Array.from({ length: 130 }, (_, i) => {
    const t = now - 60_000 - Math.round(i ** 1.6 * 34_000);
    const { event, logs, exceptions, outcome } = EVENTS[i % EVENTS.length](t);
    const run = hex(`run ${i}`), trigger = event.request ? `${event.request.method} ${new URL(event.request.url).pathname}` : event.cron ?? event.queue;
    const eventType = event.request ? 'fetch' : event.cron ? 'cron' : 'queue';
    const meta = (n, extra) => ({ id: hex(`event ${i} ${n}`), requestId: run, service: 'api-gateway', trigger, origin: eventType, ...extra });
    const $workers = { event, eventType, outcome, requestId: run, scriptName: 'api-gateway' };
    const summary = { timestamp: t, source: {}, dataset: 'cloudflare-workers', $workers: { ...$workers, cpuTimeMs: outcome === 'exceededCpu' ? 30_000 : 1 + (i % 7), wallTimeMs: 12 + ((i * 31) % 400) }, $metadata: meta(0, { type: 'cf-worker-event', level: exceptions.length ? 'error' : 'info', message: trigger, ...(event.response ? { statusCode: event.response.status } : {}), ...(outcome === 'exceededCpu' ? { error: exceptions[0].message } : {}) }) };
    const lines = logs.map((l, n) => {
      const [message, data] = l.message;
      return { timestamp: l.timestamp, source: data ? { message, level: l.level, ...data } : { message, level: l.level }, dataset: 'cloudflare-workers', $workers, $metadata: meta(n + 1, { type: 'cf-worker', level: l.level, message }) };
    });
    const crash = outcome === 'exception' ? exceptions.map((e, n) => ({ timestamp: e.timestamp, source: { level: 'error', message: e.message, exception: e }, dataset: 'cloudflare-workers', $workers, $metadata: meta(`crash ${n}`, { type: 'cf-worker', level: 'error', message: e.message, error: e.message }) })) : [];
    return [...crash, ...lines.reverse(), summary];
  }).flat().sort((a, b) => b.timestamp - a.timestamp);
  return db.stored;
}

function passes(event, f) {
  if (f.kind === 'group') return f.filterCombination === 'or' ? f.filters.some((x) => passes(event, x)) : f.filters.every((x) => passes(event, x));
  const value = f.key.split('.').reduce((o, k) => o?.[k], event);
  return { eq: value === f.value, exists: value !== undefined, gte: value >= f.value }[f.operation] ?? false;
}

/** Every change of code or settings is a new version that goes live. */
function release(db, hex, message) {
  const id = hex(`version ${db.workerDeployments.length} ${message}`);
  db.newestVersion = id;
  db.workerDeployments.unshift({ ...db.workerDeployments[0], id, source: 'api', created_on: new Date().toISOString(), annotations: message ? { 'workers/message': message } : {}, versions: [{ version_id: id, percentage: 100 }] });
}

function syntaxError(modules) {
  for (const m of modules) {
    if (!m.type.includes('javascript')) continue;
    const at = m.data.split('\n').findIndex((line) => line.includes('@@'));
    if (at >= 0) return `Uncaught SyntaxError: Invalid or unexpected token\n  at ${m.name}:${at + 1}:${m.data.split('\n')[at].indexOf('@@') + 1}\n`;
  }
  return null;
}

async function readForm(raw, headers) {
  const form = await new Response(raw, { headers: { 'content-type': headers['content-type'] } }).formData();
  const parts = await Promise.all([...form].map(async ([name, part]) => (typeof part === 'string' ? { name, text: part } : { name, type: part.type, data: await part.text() })));
  return { fields: Object.fromEntries(parts.filter((p) => p.text !== undefined).map((p) => [p.name, JSON.parse(p.text)])), modules: parts.filter((p) => p.text === undefined) };
}

export default async function ({ is, A, path, q, body, raw, headers, db, ok, fail, paged, bytes, res, hex }) {
  if (!db.scripts) setup(db, hex);
  // Tests set this to see how the app explains a missing permission.
  if (db.refuse?.test(path)) { fail(403, 10000, 'Authentication error'); return true; }
  let m;
  const S = `${A}/workers/scripts/([\\w-]+)`;
  if (path.includes('/builds/') && builds({ is, A, q, body, db, ok, fail, paged, hex })) return true;
  if (is(`POST ${A}/workers/observability/telemetry/query`)) {
    const { timeframe: { from, to }, parameters: { filters, needle }, limit, offset } = body;
    if (to - from > 7 * 86_400_000) { fail(400, 1000, 'The time range is longer than 7 days.'); return true; }
    const found = storedEvents(db, hex).filter((e) => e.timestamp >= from && e.timestamp <= to && filters.every((f) => passes(e, f)) && (!needle || JSON.stringify(e).toLowerCase().includes(needle.value.toLowerCase())));
    const at = offset ? found.findIndex((e) => e.$metadata.id === offset) + 1 : 0;
    ok({ run: { status: 'COMPLETED' }, events: { count: found.length, events: found.slice(at, at + limit) } }); return true;
  }

  if (is(`GET ${A}/workers/subdomain`)) return db.workerSubdomain ? (ok({ subdomain: db.workerSubdomain }), true) : (fail(404, 10007, 'workers.api.error.subdomain_not_found'), true);
  if (is(`PUT ${A}/workers/subdomain`)) { db.workerSubdomain = body.subdomain; ok(body); return true; }
  if (is(`GET ${A}/workers/domains`)) { ok(db.workerDomains.filter((d) => !q.get('service') || d.service === q.get('service'))); return true; }
  if (is(`PUT ${A}/workers/domains`)) {
    if (db.workerDomains.some((d) => d.hostname === body.hostname && d.service !== body.service)) { fail(409, 100116, 'Hostname is already used by another Worker.'); return true; }
    const made = { ...body, id: hex(`domain ${body.hostname}`) };
    db.workerDomains.push(made); ok(made); return true;
  }
  if ((m = is(`DELETE ${A}/workers/domains/(\\w+)`))) { db.workerDomains = db.workerDomains.filter((d) => d.id !== m[2]); ok(null); return true; }

  if ((m = is(`POST ${S}/tails`))) {
    if (db.slowTails) await new Promise((r) => setTimeout(r, db.slowTails));
    const id = hex(`tail ${db.tails.size}`);
    db.tails.set(id, { script: m[2], stopped: false });
    ok({ id, url: `ws://${headers.host}/tail/${id}`, expires_at: new Date(Date.now() + 6 * 3_600_000).toISOString() }); return true;
  }
  if ((m = is(`DELETE ${S}/tails/(\\w+)`))) { db.tails.get(m[3]).stopped = true; ok(null); return true; }

  const missing = (name) => !db.scripts.has(name) && (fail(404, 10007, 'This Worker does not exist on your account.'), true);
  // The first three share what the main mock keeps; Workers made in a test have their own.
  if ((m = is(`(GET|PUT|POST) ${S}/(subdomain|schedules)`)) && !['api-gateway', 'image-resizer', 'nightly-report'].includes(m[3])) {
    if (missing(m[3])) return true;
    const script = db.scripts.get(m[3]);
    if (m[4] === 'schedules') {
      if (m[1] === 'PUT') script.crons = body;
      ok({ schedules: script.crons ?? [] }); return true;
    }
    if (m[1] === 'POST') script.subdomain = body;
    ok(script.subdomain ?? { enabled: false, previews_enabled: false }); return true;
  }
  if ((m = is(`GET ${S}/versions`))) { ok({ items: [{ id: db.newestVersion, number: db.workerDeployments.length, metadata: { source: 'wrangler', created_on: new Date().toISOString() } }] }); return true; }

  if ((m = is(`(GET|PATCH) ${S}/script-settings`))) {
    if (missing(m[3])) return true;
    const script = db.scripts.get(m[3]);
    if (m[1] === 'PATCH') Object.assign(script, body);
    ok({ logpush: false, observability: script.observability, tags: [], tail_consumers: null }); return true;
  }
  if ((m = is(`(GET|PATCH) ${S}/settings`))) {
    if (missing(m[3])) return true;
    const script = db.scripts.get(m[3]);
    const secrets = m[3] === 'api-gateway' ? db.secrets : [];
    if (m[1] === 'PATCH') {
      const { settings } = (await readForm(raw, headers)).fields;
      if (settings.bindings) {
        const before = [...script.bindings, ...secrets];
        // Like Cloudflare: what is not in the list is gone, and an "inherit" without an old value is dropped silently.
        const after = settings.bindings.map((b) => (b.type === 'inherit' ? before.find((x) => x.name === b.name && x.name !== db.unresolvable) : b)).filter(Boolean);
        script.bindings = after.filter((b) => !b.type.startsWith('secret_'));
        if (m[3] === 'api-gateway') db.secrets = after.filter((b) => b.type.startsWith('secret_'));
      }
      if (settings.placement) script.placement = settings.placement;
      release(db, hex, settings.annotations?.['workers/message']);
    }
    ok({ bindings: [...script.bindings, ...(m[3] === 'api-gateway' ? db.secrets : [])], compatibility_date: script.compatibility_date, compatibility_flags: script.compatibility_flags, placement: script.placement, usage_model: 'standard', tags: [], tail_consumers: null, logpush: false }); return true;
  }

  if ((m = is(`GET ${S}/content/v2`))) {
    if (missing(m[2])) return true;
    const script = db.scripts.get(m[2]);
    if (script.script !== undefined) { bytes(script.script, 'application/javascript'); return true; }
    const boundary = 'mock-worker-parts';
    const parts = script.modules.flatMap((x) => [`--${boundary}\r\nContent-Disposition: form-data; name="${x.name}"; filename="${x.name}"\r\nContent-Type: ${x.type}\r\n\r\n`, x.data, '\r\n']);
    res.writeHead(200, { 'content-type': `multipart/form-data; boundary=${boundary}`, 'cf-entrypoint': script.main });
    res.end(Buffer.concat([...parts, `--${boundary}--\r\n`].map((p) => Buffer.from(p)))); return true;
  }
  if ((m = is(`PUT ${S}(/content)?`))) {
    const { fields: { metadata }, modules } = await readForm(raw, headers);
    const main = metadata.main_module ?? metadata.body_part;
    const wrong = modules.some((x) => x.name === main) ? syntaxError(modules) : `No such module "${main}".`;
    if (wrong) { fail(400, 10021, wrong); return true; }
    const code = metadata.main_module ? { main, modules, script: undefined } : { script: modules[0].data };
    if (m[3]) {
      Object.assign(db.scripts.get(m[2]), code);
      release(db, hex);
      db.workers.find((w) => w.id === m[2]).modified_on = new Date().toISOString();
    } else {
      db.scripts.set(m[2], { bindings: metadata.bindings, compatibility_date: metadata.compatibility_date, compatibility_flags: [], observability: { enabled: true }, placement: {}, ...code });
      const now = new Date().toISOString();
      db.workers = [{ id: m[2], tag: hex(`tag ${m[2]}`), created_on: now, modified_on: now, handlers: modules[0].data.includes('scheduled(') ? ['scheduled'] : ['fetch'], has_assets: false, has_modules: true, last_deployed_from: 'api', compatibility_date: metadata.compatibility_date }, ...db.workers.filter((w) => w.id !== m[2])];
    }
    ok({ id: m[2] }); return true;
  }
  if ((m = is(`DELETE ${S}`))) { db.scripts.delete(m[2]); db.workers = db.workers.filter((w) => w.id !== m[2]); ok(null); return true; }
  return false;
}

/* ---------- Metrics ---------- */

const wave = (i, base, seed) => Math.max(0, Math.round(base * (1 + 0.5 * Math.sin((i + seed) / 3.8) + 0.2 * Math.sin((i * seed) / 1.7))));

export function graphql(query, variables, db) {
  const iso = (t) => new Date(t).toISOString().replace('.000', '');
  if (query.includes('WorkersOverview')) {
    const start = Date.parse(variables.since);
    return { viewer: { accounts: [{
      hours: Array.from({ length: 24 }, (_, i) => ({ dimensions: { datetimeHour: iso(start + i * 3_600_000) }, sum: { requests: wave(i, 1400, 3), errors: wave(i, 9, 2) } })),
      scripts: db.workers.slice(0, 2).map((w, i) => ({ dimensions: { scriptName: w.id }, sum: { requests: [28_412, 4310][i], errors: [96, 0][i] } })),
    }] } };
  }
  if (!query.includes('WorkerMetrics')) return undefined;
  const start = Date.parse(variables.since), count = Math.ceil((Date.now() - start) / 3_600_000);
  // Leaves hours out on purpose, as Cloudflare does when nothing ran.
  const hours = Array.from({ length: count }, (_, i) => i).filter((i) => i % 11 !== 3).map((i) => ({
    dimensions: { datetimeHour: iso(start + i * 3_600_000) }, sum: { requests: wave(i, 900, 3), errors: i % 9 === 5 ? 21 : i % 4, subrequests: wave(i, 1600, 2) },
    quantiles: { cpuTimeP50: 1500 + wave(i, 340, 5), cpuTimeP99: 9000 + wave(i, 3600, 7) },
  }));
  const total = hours.reduce((n, h) => n + h.sum.requests, 0), errors = hours.reduce((n, h) => n + h.sum.errors, 0);
  return { viewer: { accounts: [{
    hours, total: [{ sum: { requests: total }, quantiles: { cpuTimeP50: 1840, cpuTimeP99: 12_730 } }],
    before: [{ sum: { requests: Math.round(total / 1.12), errors: Math.round(errors * 1.4), subrequests: total }, quantiles: { cpuTimeP50: 1990, cpuTimeP99: 12_000 } }],
    outcomes: [['success', total - errors - 40], ['scriptThrewException', errors - 8], ['clientDisconnected', 40], ['exceededResources', 8]].map(([status, requests]) => ({ dimensions: { status }, sum: { requests } })),
  }] } };
}

/* ---------- Live logs ---------- */

/** What the made-up Worker reports, in turn. */
export const EVENTS = [
  (t) => ({ outcome: 'ok', scriptName: 'api-gateway', eventTimestamp: t, exceptions: [], logs: [{ level: 'log', message: ['/api/products took 14 ms', { limit: 250 }], timestamp: t + 14 }], event: { request: { method: 'GET', url: 'https://api.example.com/api/products?page=2', headers: {}, cf: { colo: 'CMB', country: 'LK' } }, response: { status: 200 } } }),
  (t) => ({ outcome: 'ok', eventTimestamp: t, exceptions: [], logs: [{ level: 'warn', message: ['No session cookie, sending the visitor to the login page'], timestamp: t }], event: { request: { method: 'GET', url: 'https://api.example.com/account', headers: {} }, response: { status: 302 } } }),
  (t) => ({ outcome: 'exception', eventTimestamp: t, logs: [{ level: 'log', message: ['Creating order', { items: 3, currency: 'LKR' }], timestamp: t }, { level: 'error', message: ['Payment service answered 502'], timestamp: t + 120 }], exceptions: [{ name: 'TypeError', message: "Cannot read properties of undefined (reading 'id')", stack: '    at createOrder (orders.js:48:23)\n    at async Object.fetch (index.js:19:20)', timestamp: t + 121 }], event: { request: { method: 'POST', url: 'https://api.example.com/api/orders', headers: {} }, response: { status: 500 } } }),
  (t) => ({ outcome: 'ok', eventTimestamp: t, exceptions: [], logs: [{ level: 'log', message: ['Report written in 412 ms'], timestamp: t }], event: { cron: '0 3 * * *', scheduledTime: t } }),
  (t) => ({ outcome: 'ok', eventTimestamp: t, exceptions: [], logs: [], event: { queue: 'emails', batchSize: 10 } }),
  (t) => ({ outcome: 'exceededCpu', eventTimestamp: t, exceptions: [{ name: 'Error', message: 'Worker exceeded CPU time limit.', timestamp: t }], logs: [], event: { request: { method: 'GET', url: 'https://api.example.com/api/search?q=a%20very%20long%20search%20with%20many%20words%20that%20does%20not%20fit%20into%20the%20column', headers: {} }, response: { status: 503 } } }),
  (t) => ({ outcome: 'canceled', eventTimestamp: t, exceptions: [], logs: [], event: { request: { method: 'GET', url: 'https://api.example.com/api/export.csv', headers: {} } } }),
  (t) => ({ outcome: 'ok', eventTimestamp: t, exceptions: [], logs: [], event: { request: { method: 'GET', url: 'https://api.example.com/api/health', headers: {} }, response: { status: 200 } } }),
];

/** One unmasked frame, as servers send them. */
function frame(data, opcode = 1) {
  const size = data.length;
  const head = size < 126 ? Buffer.from([0x80 | opcode, size]) : size < 65_536 ? Buffer.from([0x80 | opcode, 126, size >> 8, size & 255]) : Buffer.concat([Buffer.from([0x80 | opcode, 127, 0, 0, 0, 0]), Buffer.from([size >>> 24, (size >> 16) & 255, (size >> 8) & 255, size & 255])]);
  return Buffer.concat([head, data]);
}

export function upgrade(req, socket, db) {
  const id = req.url.match(/^\/tail\/(\w+)$/)?.[1];
  const tail = id && db.tails?.get(id);
  if (!tail) return;
  const accept = createHash('sha1').update(`${req.headers['sec-websocket-key']}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest('base64');
  socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\nSec-WebSocket-Protocol: ${req.headers['sec-websocket-protocol']}\r\n\r\n`);
  // Cloudflare sends its events as binary frames.
  tail.send = (event) => socket.write(frame(Buffer.from(JSON.stringify(event)), 2));
  tail.end = () => { socket.write(frame(Buffer.from([0x03, 0xe8]), 8)); socket.end(); };
  tail.drop = () => socket.destroy();
  let n = 0;
  const next = () => { if (!db.quietTails) tail.send(EVENTS[n++ % EVENTS.length](Date.now())); };
  for (let i = 0; i < EVENTS.length; i++) next();
  const timer = setInterval(next, 1200);
  socket.on('data', (data) => { if ((data[0] & 15) === 8) { socket.write(frame(Buffer.from([0x03, 0xe8]), 8)); socket.end(); } });
  socket.on('error', () => {});
  socket.on('close', () => { clearInterval(timer); tail.closed = true; });
}
