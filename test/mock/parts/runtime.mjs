// Everything that a person sets for Workers and Pages projects, and the figures and live logs of Pages Functions.
// Tests change `db.runtime`: `git` = false for a Worker without a repository, `minutesUsed` = true for used up builds.
const DAY = 86_400_000;
const iso = (t) => new Date(t).toISOString();
const uuid = (n) => `d0000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

const REGIONS = [['aws', ['us-east-1', 'us-west-2', 'eu-central-1', 'ap-south-1', 'ap-southeast-1']], ['azure', ['eastus', 'westeurope', 'southeastasia']], ['gcp', ['us-central1', 'europe-west4', 'asia-south1']]];
const SKIPS = { 4: 'commit_message', 8: 'path_config' };

/** How long each step of a Pages deployment took. */
function stagesOf(d, i) {
  const names = ['queued', 'initialize', 'clone_repo', 'build', 'deploy'], took = [2, 3, 2, 41 + (i * 13) % 50, 6], end = names.indexOf(d.latest_stage?.name ?? 'deploy');
  let t = Date.parse(d.created_on);
  return names.map((name, n) => {
    if (n > end || d.is_skipped) return { name, status: d.is_skipped && n ? 'skipped' : 'idle', started_on: null, ended_on: null };
    const started_on = iso(t);
    t += took[n] * 1000;
    return { name, status: n === end ? d.latest_stage.status : 'success', started_on, ended_on: iso(t) };
  });
}

function setup(db, hex, daysAgo) {
  const tag = (name) => db.workers.find((w) => w.id === name)?.tag;
  Object.assign(db.workers[0], { tags: ['production', 'team-shop'], named_handlers: [{ name: 'AdminApi', handlers: ['fetch'] }, { name: 'Room', handlers: ['fetch'] }] });
  Object.assign(db.workers[1], { tags: ['production'], named_handlers: [] });
  Object.assign(db.workers[2], { tags: [], named_handlers: [{ name: 'AdminApi', handlers: ['fetch'] }] });
  db.scripts.get('api-gateway').limits = { cpu_ms: 50 };

  const [docs, landing] = db.projects;
  Object.assign(docs, { uses_functions: true, production_script_name: `pages-worker--${hex(700).slice(0, 7)}-production`, preview_script_name: `pages-worker--${hex(700).slice(0, 7)}-preview` });
  Object.assign(landing, { uses_functions: null });
  Object.assign(docs.source.config, { production_branch: 'main', preview_branch_includes: ['*'], preview_branch_excludes: [], path_includes: ['*'], path_excludes: [], owner_id: '1001', repo_id: '2002' });
  db.deployments.forEach((d, i) => {
    d.uses_functions = true;
    if (SKIPS[i]) Object.assign(d, { is_skipped: true, skip_reason: SKIPS[i], uses_functions: null });
    if (i === 3) d.deployment_trigger = { type: 'ad_hoc', metadata: { ...d.deployment_trigger.metadata, commit_dirty: true } };
    if (i === 6) d.deployment_trigger = { type: 'deploy_hook', metadata: d.deployment_trigger.metadata };
    d.stages = stagesOf(d, i);
  });

  const secret = (days) => ({ is_secret: true, value: null, created_on: daysAgo(days) });
  const preview = (n, name, branch, days, extra) => ({ id: uuid(n), name, slug: name.toLowerCase().replace(/[^a-z0-9]+/g, '-'), urls: [`https://${name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-api-gateway.${db.workerSubdomain}.workers.dev`], created_on: daysAgo(days + 6), deployed_on: daysAgo(days), branch, ...extra });
  return (db.runtime = {
    git: true, minutesUsed: false, owner: tag('api-gateway'),
    config: {
      git_repository: { branch: 'main', provider_account_name: 'acme', provider_type: 'github', repo_name: 'api' }, previews_enabled: true,
      production_settings: { build_command: 'npm run build', deploy_command: 'npx wrangler deploy', root_directory: '/', path_includes: ['src/*', 'package.json'], path_excludes: ['docs/*'], build_caching_enabled: true, build_token_uuid: uuid(901), environment_variables: { NODE_VERSION: { is_secret: false, value: '24', created_on: daysAgo(90) }, NPM_TOKEN: secret(41) } },
      previews_base_config: { build_command: 'npm run build', deploy_command: 'npx wrangler preview', root_directory: '/', path_includes: ['*'], path_excludes: [], build_caching_enabled: true, build_token_uuid: uuid(901), environment_variables: { NODE_VERSION: { is_secret: false, value: '24', created_on: daysAgo(90) } } },
    },
    hooks: [
      { deploy_hook_uuid: uuid(801), deploy_hook_name: 'Website editor', branch: 'main', created_on: daysAgo(120), latest_build: { created_on: daysAgo(0.4) } },
      { deploy_hook_uuid: uuid(802), deploy_hook_name: 'Nightly import of the product catalogue from the warehouse', branch: 'feature/catalogue-with-variants-and-stock', created_on: daysAgo(20), latest_build: null },
    ],
    previews: [
      preview(1, 'feature/new-checkout', 'feature/new-checkout', 0.2), preview(2, 'fix/rounding-of-prices-in-carts-with-many-currencies', 'fix/rounding-of-prices-in-carts-with-many-currencies', 1.4), preview(3, 'demo-for-the-sales-team', undefined, 8),
    ],
    builds: { [uuid(1)]: { auto_build: true, auto_delete: true }, [uuid(2)]: { auto_build: false, auto_delete: true } },
    storeSecrets: new Map(),
  });
}

/** Objects are merged, lists are replaced, and null removes a build variable. */
function merge(into, patch) {
  for (const [key, value] of Object.entries(patch)) {
    if (value && typeof value === 'object' && !Array.isArray(value)) into[key] = merge({ ...(into[key] ?? {}) }, value);
    else if (value === null) delete into[key];
    else into[key] = value;
  }
  return into;
}

function builds({ is, A, body, ok, fail, paged }, s) {
  const B = `${A}/builds/workers/(\\w+)`;
  let m;
  if (is(`GET ${A}/builds/account/limits`)) return ok({ has_reached_build_minutes_limit: s.minutesUsed, build_minutes_refresh_on: s.minutesUsed ? iso(Date.now() + 9 * DAY) : null }), true;
  if (is(`GET ${A}/builds/tokens`)) return paged([{ build_token_uuid: uuid(901), build_token_name: 'Workers Builds token' }, { build_token_uuid: uuid(902), build_token_name: 'Only for the shop' }]), true;
  if (!(m = is(`(\\w+) ${B}(/.*)?`)) || /^\/(triggers|builds)/.test(m[4] ?? '')) return false;
  if (!s.git || m[3] !== s.owner) return fail(404, 12004, 'No build configuration for this Worker'), true;
  if (is(`GET ${B}`)) {
    // Values of secrets are never returned.
    const hide = (c) => c && { ...c, environment_variables: Object.fromEntries(Object.entries(c.environment_variables ?? {}).map(([n, v]) => [n, v.is_secret ? { ...v, value: null } : v])) };
    return ok({ ...s.config, production_settings: hide(s.config.production_settings), previews_base_config: hide(s.config.previews_base_config) }), true;
  }
  if (is(`PATCH ${B}`)) return ok((s.config = merge({ ...s.config }, body))), true;
  if (is(`POST ${B}/purge_build_cache`)) return ok(null), true;
  if (is(`GET ${B}/deploy_hooks`)) return ok(s.hooks), true;
  if (is(`POST ${B}/deploy_hooks`)) {
    if (s.hooks.some((h) => h.deploy_hook_name === body.deploy_hook_name)) return fail(409, 12030, 'A deploy hook with this name already exists'), true;
    const made = { ...body, deploy_hook_uuid: uuid(803 + s.hooks.length), created_on: iso(Date.now()), latest_build: null };
    s.hooks.push(made);
    return ok(made), true;
  }
  if ((m = is(`(PUT|DELETE) ${B}/deploy_hooks/([\\w-]+)`))) {
    const hook = s.hooks.find((h) => h.deploy_hook_uuid === m[4]);
    if (m[1] === 'DELETE') { s.hooks = s.hooks.filter((h) => h !== hook); return ok(null), true; }
    return ok(Object.assign(hook, body)), true;
  }
  if (is(`GET ${B}/previews`)) return paged(s.previews.filter((p) => s.builds[p.id]).map((p) => ({ preview_id: p.id, branch: p.branch, ...s.builds[p.id] }))), true;
  if ((m = is(`PATCH ${B}/previews/([\\w-]+)`))) return ok({ preview_id: m[3], ...Object.assign(s.builds[m[3]], body) }), true;
  return false;
}

function previews({ is, A, ok, paged, hex, daysAgo }, s) {
  const P = `${A}/workers/workers/(\\w+)/previews`;
  let m;
  if ((m = is(`GET ${P}`))) return paged(m[2] === s.owner ? s.previews.map(({ branch: _b, ...p }) => p) : []), true;
  if ((m = is(`GET ${P}/([\\w-]+)/deployments`))) {
    const p = s.previews.find((x) => x.id === m[3]), messages = ['Show the delivery date before paying', 'Remember the address', 'First version of the new checkout'];
    return ok(messages.map((message, i) => {
      const id = hex(`preview ${p.id} ${i}`);
      return { id: `${id.slice(0, 8)}-0000-4000-8000-${id.slice(0, 12)}`, created_on: daysAgo((Date.now() - Date.parse(p.deployed_on)) / DAY + i * 1.3), urls: [p.urls[0].replace('https://', `https://${id.slice(0, 8)}-`)], annotations: { 'workers/message': message, 'workers/commit_sha': hex(`sha ${i}`), ...(i === 0 && p.branch ? { 'workers/pull_request_number': '214', 'workers/pull_request_title': 'New checkout' } : {}) } };
    })), true;
  }
  if ((m = is(`DELETE ${P}/([\\w-]+)`))) { s.previews = s.previews.filter((p) => p.id !== m[3]); return ok(null), true; }
  return false;
}

/** Applications of Access in front of Workers and previews, whose rules belong to them. */
function access({ is, A, body, db, ok, fail, hex }) {
  let m;
  if (db.ai?.zeroTrust === false) return false;
  if ((m = is(`PUT ${A}/access/apps/([\\w-]+)/policies/([\\w-]+)`))) {
    const app = db.products.get('access/apps')?.find((a) => a.id === m[2]), policy = app?.policies?.find((p) => p.id === m[3]);
    if (!policy) return fail(404, 12109, 'access.api.error.policy_not_found'), true;
    for (const key of Object.keys(policy)) if (!['id', 'reusable', 'created_at', 'updated_at'].includes(key)) delete policy[key];
    return ok(Object.assign(policy, body)), true;
  }
  if (is(`POST ${A}/access/apps`) && ['worker', 'preview_worker', 'all_workers', 'all_preview_workers', 'public'].includes(body?.destinations?.[0]?.type) && body.policies?.[0] && typeof body.policies[0] === 'object' && !body.policies[0].id) {
    const apps = db.products.get('access/apps');
    if (!apps) return false;
    const id = hex(`access app ${apps.length} ${body.name}`), own = (s) => `${s.slice(0, 8)}-0000-4000-8000-${s.slice(0, 12)}`;
    const made = { ...body, id: own(id), aud: id, created_at: iso(Date.now()), updated_at: iso(Date.now()), policies: body.policies.map((p, i) => ({ precedence: i + 1, ...p, id: own(hex(`policy ${id} ${i}`)), reusable: false })) };
    apps.unshift(made);
    return ok(made), true;
  }
  return false;
}

/** Projects of Pages, where Cloudflare merges what it is sent. */
function pages({ is, A, body, db, ok, hex, headers }) {
  const P = `${A}/pages/projects/([\\w-]+)`;
  let m;
  if ((m = is(`PATCH ${P}`)) && body?.source) {
    const p = db.projects.find((x) => x.name === m[2]), config = { ...p.source.config, ...body.source.config };
    p.source = { ...p.source, config };
    if (body.production_branch) p.production_branch = body.production_branch;
    return ok(p), true;
  }
  if ((m = is(`POST ${P}/deployments/([\\w-]+)/tails`))) {
    const id = hex(`pages tail ${db.tails.size}`);
    db.tails.set(id, { project: m[2], deployment: m[3], stopped: false, events: FUNCTION_EVENTS });
    // Without a time at which it ends, as Cloudflare documents it.
    return ok({ id, url: `ws://${headers.host}/tail/${id}` }), true;
  }
  if ((m = is(`DELETE ${P}/deployments/([\\w-]+)/tails/(\\w+)`))) { db.tails.get(m[4]).stopped = true; return ok(null), true; }
  return false;
}

export default async function (ctx) {
  const { is, A, path, method, body, db, ok, fail, paged, hex, daysAgo } = ctx;
  // workers.mjs and storage.mjs set up what this builds on. Tests also set what is refused.
  if (!db.scripts || !db.storage || db.refuse?.test(path)) return false;
  const s = db.runtime ?? setup(db, hex, daysAgo);
  let m;
  if (is(`GET ${A}/workers/placement/regions`)) return ok({ providers: REGIONS.map(([id, regions]) => ({ id, regions: regions.map((r) => ({ id: r })) })) }), true;
  if ((m = is(`PATCH ${A}/workers/scripts/([\\w-]+)/secrets-bulk`))) {
    for (const [name, secret] of Object.entries(body.secrets)) {
      db.secrets = db.secrets.filter((x) => x.name !== name);
      if (secret) db.secrets.push({ name, type: 'secret_text' });
    }
    return ok(db.secrets), true;
  }
  if (is(`GET ${A}/ai-search/instances`)) return paged([{ id: 'docs-search' }, { id: 'handbook', namespace: 'support' }]), true;
  if (is(`GET ${A}/ai-search/namespaces`)) return paged([{ name: 'default' }, { name: 'support' }]), true;
  if (path.includes('/builds/')) return builds(ctx, s);
  if (path.includes('/workers/workers/')) return previews(ctx, s);
  if (path.includes('/access/apps')) return access(ctx);
  if (is(`POST ${A}/rum/site_info`)) {
    const made = { site_tag: hex(`site ${body.host}`), site_token: hex(`site token ${body.host}`), auto_install: !!body.auto_install, created: iso(Date.now()), rules: [{ id: hex(`site rule ${body.host}`), host: body.host, paths: ['*'], inclusive: true, is_paused: false }] };
    db.products.get('rum/site_info')?.unshift(made);
    return ok(made), true;
  }
  if (path.includes('/pages/projects/')) return pages(ctx);
  // Rules of a domain, also those of other Workers.
  if ((m = is(`(GET|POST|PUT|DELETE) /zones/([0-9a-f]{32})/workers/routes(?:/(\\w+))?`))) {
    const first = m[2] === db.zones[0].id;
    if (method === 'GET') return ok(first ? db.routes : []), true;
    if (body && db.routes.some((r) => r.pattern === body.pattern && r.id !== m[3])) return fail(409, 10020, 'A route with the same pattern already exists.'), true;
    if (method === 'POST') { const made = { id: hex(`route ${body.pattern}`), ...body }; db.routes.push(made); return ok({ id: made.id }), true; }
    if (method === 'PUT') return ok(Object.assign(db.routes.find((r) => r.id === m[3]), body)), true;
    // The list of Workers shows the same routes.
    db.routes.splice(db.routes.findIndex((r) => r.id === m[3]), 1);
    return ok({ id: m[3] }), true;
  }
  return false;
}

/* ---------- Figures ---------- */

const wave = (i, base, seed) => Math.max(0, Math.round(base * (1 + 0.5 * Math.sin((i + seed) / 3.8) + 0.2 * Math.sin((i * seed) / 1.7))));

export function graphql(query, variables, db) {
  const here = !variables?.account || variables.account === db.accounts[0].id, account = (data) => ({ viewer: { accounts: [data] } });
  const start = Date.parse(variables?.since), count = Math.min(720, Math.ceil((Date.now() - start) / 3_600_000));
  if (query.includes('query WorkersOverview')) {
    const share = { 'api-gateway': [0.86, 0.0034, 1840, 12_730], 'image-resizer': [0.13, 0, 8200, 46_400] };
    const hours = here ? Array.from({ length: count }, (_, i) => ({ dimensions: { datetimeHour: iso(start + i * 3_600_000) }, sum: { requests: wave(i, 1400, 3), errors: wave(i, 5, 2) } })) : [];
    const total = hours.reduce((n, h) => n + h.sum.requests, 0);
    return account({ hours, scripts: here ? db.workers.filter((w) => share[w.id]).map((w) => { const [part, wrong, cpuTimeP50, cpuTimeP99] = share[w.id], requests = Math.round(total * part); return { dimensions: { scriptName: w.id }, sum: { requests, errors: Math.round(requests * wrong) }, quantiles: { cpuTimeP50, cpuTimeP99 } }; }) : [] });
  }
  if (query.includes('query WorkersToday')) {
    const used = db.runtime?.today ?? 21_840;
    return account({ workers: here ? [{ sum: { requests: used } }] : [], functions: here ? [{ sum: { requests: 4120 } }] : [] });
  }
  if (query.includes('query WorkerCpu')) return account({ total: variables.name === 'nightly-report' ? [] : [{ sum: { requests: 201_300 }, quantiles: { cpuTimeP99: 12_730, cpuTimeP999: 38_400 } }] });
  if (query.includes('query PagesFunctions')) {
    // Previews are used only now and then.
    const live = variables.script?.endsWith('-production'), hours = Array.from({ length: count }, (_, i) => i).filter((i) => live || i % 9 === 4).map((i) => ({
      dimensions: { datetimeHour: iso(start + i * 3_600_000) }, sum: { requests: wave(i, live ? 420 : 9, 3), errors: i % 7 === 3 ? (live ? 9 : 1) : 0, subrequests: wave(i, live ? 910 : 20, 2) }, quantiles: { cpuTimeP50: 1200 + wave(i, 300, 5), cpuTimeP99: 7400 + wave(i, 2900, 7) },
    }));
    const add = (key) => hours.reduce((n, h) => n + h.sum[key], 0), requests = add('requests'), errors = add('errors');
    return account({
      hours, total: hours.length ? [{ sum: { requests, errors, subrequests: add('subrequests'), duration: requests * 0.004 }, quantiles: { cpuTimeP50: 1510, cpuTimeP99: 9840, durationP50: 0.0042, durationP99: 0.061 } }] : [],
      before: live ? [{ sum: { requests: Math.round(requests / 1.08), errors, subrequests: add('subrequests') } }] : [],
      outcomes: [['success', requests - errors - 14], ['scriptThrewException', errors - 3], ['clientDisconnected', 14], ['exceededResources', 3]].filter(([, n]) => n > 0).map(([status, n]) => ({ dimensions: { status }, sum: { requests: n } })),
    });
  }
  return undefined;
}

/* ---------- Live logs of Functions ---------- */

const request = (method, url, status) => ({ request: { method, url: `https://docs.example.com${url}`, headers: {} }, ...(status ? { response: { status } } : {}) });
/** What the made-up Functions report, in turn. */
const FUNCTION_EVENTS = [
  (t) => ({ outcome: 'ok', eventTimestamp: t, exceptions: [], logs: [{ level: 'log', message: ['Search for “routes” found 12 pages'], timestamp: t }], event: request('GET', '/api/search?q=routes', 200) }),
  (t) => ({ outcome: 'ok', eventTimestamp: t, exceptions: [], logs: [], event: request('POST', '/api/feedback', 204) }),
  (t) => ({ outcome: 'exception', eventTimestamp: t, logs: [{ level: 'error', message: ['The search index did not answer'], timestamp: t }], exceptions: [{ name: 'Error', message: 'D1_ERROR: database is locked', stack: '    at onRequestGet (api/search.js:18:11)', timestamp: t + 4 }], event: request('GET', '/api/search?q=limits', 500) }),
  (t) => ({ outcome: 'ok', eventTimestamp: t, exceptions: [], logs: [{ level: 'warn', message: ['No language chosen, using English'], timestamp: t }], event: request('GET', '/', 302) }),
];
