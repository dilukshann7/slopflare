// Versions of Workers with their code, deployments with shared traffic, requests per version, and older deployments of a Pages project.

const encode = (data) => Buffer.from(data).toString('base64');
const MAP = 'application/source-map';
const DAY = 86_400_000;

/** Modules of a Worker as the newer API shows them. */
const modulesOf = (script) => (script.modules ?? [{ name: 'worker.js', type: 'application/javascript', data: script.script }]).map((m) => ({ name: m.name, content_type: m.type, content_base64: encode(m.data) }));

/** All versions of a Worker, the newest first. The deployments of the main mock are the same for all Workers, so their versions are too. */
function versionsOf(db, name) {
  const script = db.scripts.get(name), secrets = name === 'api-gateway' ? db.secrets : [];
  const known = ((db.versions ??= {})[name] ??= []);
  const make = (id, extra) => ({
    id, urls: [], source: 'wrangler', author_email: 'dev@example.com', main_module: script.main, modules: modulesOf(script), bindings: [...script.bindings, ...secrets.map((s) => ({ type: s.type, name: s.name }))],
    compatibility_date: script.compatibility_date, compatibility_flags: script.compatibility_flags, placement: script.placement, assets: null, limits: {}, cache_options: { enabled: false }, containers: [], exports: {}, ...extra,
  });
  if (!known.length && script.modules) {
    const change = (list, edit) => list.map((m, i) => (i ? m : { ...m, content_base64: encode(edit(Buffer.from(m.content_base64, 'base64').toString())) }));
    // One that was uploaded from a branch and never got traffic.
    const beta = make('5ca1ab1e000040008000000000000be7', { created_on: new Date(Date.now() - 1.4 * DAY).toISOString(), annotations: { 'workers/message': 'Try the new checkout', 'workers/tag': 'v2.4.0-beta' } });
    beta.modules = [...change(beta.modules, (text) => text.replace("['GET /api/health', () => ({ ok: true })],", "['GET /api/health', () => ({ ok: true, version: 'beta' })],\n  ['POST /api/checkout', (env) => env.CHECKOUT.create()],")), { name: 'index.js.map', content_type: MAP, content_base64: encode('{"version":3,"sources":["src/router.ts"],"mappings":"AAAA"}') }];
    beta.bindings = [...beta.bindings, { type: 'workflow', name: 'CHECKOUT', workflow_name: 'checkout', class_name: 'Checkout' }];
    known.push(beta);
  }
  for (const d of [...db.workerDeployments].reverse()) {
    for (const { version_id } of d.versions) {
      if (known.some((v) => v.id === version_id)) continue;
      const old = d.source === 'wrangler' && Date.parse(d.created_on) < Date.now() - DAY;
      const v = make(version_id, { created_on: d.created_on, source: d.source, annotations: d.annotations });
      if (old && script.modules) {
        v.modules = v.modules.map((m, i) => (i ? m : { ...m, content_base64: encode(Buffer.from(m.content_base64, 'base64').toString().replace('    const started = Date.now();\n', '').replace("console.log(`${pathname} took ${Date.now() - started} ms`, { limit: Number(limits) });", 'console.log(pathname);')) }));
        v.compatibility_date = '2026-03-01';
      }
      known.push(v);
    }
  }
  // Tests set this to say that the newest version is not live.
  if (!known.some((v) => v.id === db.newestVersion)) known.push(make(db.newestVersion, { created_on: new Date().toISOString() }));
  known.sort((a, b) => (b.id === db.newestVersion) - (a.id === db.newestVersion) || b.created_on.localeCompare(a.created_on));
  known.forEach((v, i) => {
    v.number = known.length - i;
    const open = db.subdomain?.previews_enabled && !v.bindings.some((b) => b.type === 'durable_object_namespace');
    v.urls = open ? [`https://${v.id.slice(0, 8)}-${name}.${db.workerSubdomain}.workers.dev`] : [];
  });
  return known;
}

/** Older deployments of the Pages project: previews of a few branches, and what was live before. */
function addDeployments(db, hex, daysAgo) {
  const messages = ['Shorter start page', 'Fix the menu on small screens', 'Update the price list', 'Add a page about refunds', 'Draft'];
  db.deployments.push(...Array.from({ length: 27 }, (_, i) => {
    const production = i % 4 === 3, branch = production ? 'main' : ['new-nav', 'pricing', 'dependabot/npm_and_yarn/astro-6.2.1'][i % 3], id = hex(`old site ${i}`).slice(0, 8);
    return {
      id: `${id}-0000-4000-8000-000000000000`, short_id: id, url: `https://${id}.acme-docs.pages.dev`, environment: production ? 'production' : 'preview', created_on: daysAgo(10 + i * 0.7), is_skipped: false,
      // An address of its own, which Cloudflare protects.
      aliases: i === 13 ? ['https://pricing-may.acme-docs.pages.dev'] : null,
      latest_stage: { name: i % 7 === 5 ? 'build' : 'deploy', status: i % 7 === 5 ? 'failure' : 'success' },
      deployment_trigger: { type: 'github:push', metadata: { branch, commit_hash: hex(`old commit ${i}`), commit_message: messages[i % 5] } },
    };
  }));
}

export default async function ({ is, A, path, q, body, db, ok, fail, paged, send, hex, daysAgo }) {
  if (!db.oldSites) { db.oldSites = true; addDeployments(db, hex, daysAgo); }
  // Before its first answer, workers.mjs sets up the Workers. It also refuses what a test wants to be refused.
  if (!db.scripts || db.refuse?.test(path)) return false;
  let m;
  if (path === '/graphql' && db.noVersionFigures && body?.query?.includes('WorkerVersions')) { send(200, { data: null, errors: [{ message: 'unknown field "scriptVersion"' }] }); return true; }

  const S = `${A}/workers/scripts/([\\w-]+)`, W = `${A}/workers/workers/([\\w-]+)/versions`;
  if ((m = is(`GET ${S}/versions`)) && db.scripts.has(m[2])) {
    const items = versionsOf(db, m[2]).map((v) => ({ id: v.id, number: v.number, metadata: { author_email: v.author_email, created_on: v.created_on, source: v.source, hasPreview: v.urls.length > 0 } }));
    const per = Number(q.get('per_page') ?? 10), page = Number(q.get('page') ?? 1);
    ok({ items: q.get('deployable') === 'true' ? items.slice(0, 100) : items.slice((page - 1) * per, page * per) }); return true;
  }
  if ((m = is(`POST ${S}/deployments`)) && db.scripts.has(m[2])) {
    const known = versionsOf(db, m[2]);
    const sum = Math.round(body.versions.reduce((n, v) => n + v.percentage, 0) * 100) / 100;
    if (body.strategy !== 'percentage' || !body.versions.length || body.versions.length > 2 || sum !== 100) { fail(400, 10021, 'The percentages of all versions must add up to 100.'); return true; }
    if (body.versions.some((v) => !known.some((k) => k.id === v.version_id))) { fail(404, 10007, 'This version does not exist on your account.'); return true; }
    // Tests set these to see what the app does when Cloudflare refuses.
    if (db.refuseDeploy) { fail(400, 10211, db.refuseDeploy); return true; }
    const first = db.firstVersion ??= db.workerDeployments.at(-1).versions[0].version_id;
    if (body.versions.some((v) => v.version_id === first) && !db.workerDeployments[0].versions.some((v) => v.version_id === first) && q.get('force') !== 'true') { fail(400, 10220, 'Cannot deploy this version. The following secrets have changed: API_KEY'); return true; }
    const made = { id: hex(`deployment ${db.workerDeployments.length}`), created_on: new Date().toISOString(), source: 'api', author_email: 'dev@example.com', ...body };
    db.workerDeployments.unshift(made);
    ok(made); return true;
  }

  const show = ({ modules, ...v }, include) => ({ ...v, ...(include ? { modules: modules.filter((x) => include.includes('sourcemaps') || x.content_type !== MAP) } : {}) });
  if ((m = is(`GET ${W}`)) && db.scripts.has(m[2])) { paged(versionsOf(db, m[2]).map((v) => show(v))); return true; }
  if ((m = is(`GET ${W}/(\\w+)`)) && db.scripts.has(m[2])) {
    const known = versionsOf(db, m[2]), v = m[3] === 'latest' ? known[0] : known.find((k) => k.id === m[3]);
    if (v) ok(show(v, q.get('include'))); else fail(404, 10007, 'This version does not exist on your account.');
    return true;
  }
  if ((m = is(`PATCH ${W}/latest`)) && db.scripts.has(m[2])) {
    const latest = versionsOf(db, m[2])[0];
    const wrong = body.modules?.find((x) => x.content_type.includes('javascript') && Buffer.from(x.content_base64, 'base64').includes('@@'));
    if (wrong) { fail(400, 10021, `Uncaught SyntaxError: Invalid or unexpected token\n  at ${wrong.name}:1:1`); return true; }
    const annotations = Object.fromEntries(Object.entries({ ...latest.annotations, ...body.annotations }).filter(([, v]) => v !== null));
    const made = { ...latest, ...body, annotations, id: hex(`saved ${m[2]} ${db.versions[m[2]].length}`), created_on: new Date().toISOString(), source: 'api' };
    db.versions[m[2]].unshift(made);
    db.newestVersion = made.id;
    versionsOf(db, m[2]);
    ok(show(made)); return true;
  }
  return false;
}

export function graphql(query, variables, db) {
  if (!query.includes('WorkerVersions')) return undefined;
  const live = db.workerDeployments[0].versions, hours = (Date.now() - Date.parse(variables.since)) / 3_600_000;
  // What ran before still answers a few requests while the change spreads.
  const before = (db.workerDeployments[1]?.versions ?? []).filter((v) => !live.some((l) => l.version_id === v.version_id));
  return { viewer: { accounts: [{ versions: [...live.map((v, i) => {
    const requests = Math.round((1180 * Math.max(hours, 0.4) * v.percentage) / 100);
    return { dimensions: { scriptVersion: v.version_id }, sum: { requests, errors: Math.round(requests * (i ? 0.011 : 0.0034)) } };
  }), ...before.map((v) => ({ dimensions: { scriptVersion: v.version_id }, sum: { requests: 7, errors: 0 } }))] }] } };
}
