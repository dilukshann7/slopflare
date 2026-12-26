// Opens every page, product, tab and part of the app in two window sizes and fails on anything that
// looks broken. Usage: npm run build && npm run test:pages [-- --build <main.js>] [text in the route ...]
// Pictures: test/e2e/shots/page-<route>-<width>.jpg
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { SECTIONS } from '../../src/renderer/src/data/resources.ts';
import { getPath } from '../../src/renderer/src/lib/resource.ts';
import { NAV } from '../../src/renderer/src/nav.ts';
import { PAGE } from '../mock/access.mjs';
import { runId } from '../mock/parts/agents.mjs';
import { CRAWLS, PAST } from '../mock/parts/browser.mjs';
import { ROUTE } from '../mock/parts/gateway-rules.mjs';
import { ISSUES, TRACES } from '../mock/parts/observability.mjs';
import { SEEDS } from '../mock/seeds.mjs';
import { TOKEN } from '../mock/server.mjs';
import { ACCOUNT_TOKENS, OWN_TOKENS } from '../mock/tokens.mjs';
import { open, shots } from './app.mjs';

const SIZES = [[1320, 860], [940, 600]];
const APPS = 3;
/** The mock refuses these on purpose, to show how the app explains a missing permission or plan. */
const REFUSED = /^\/accounts\/\w+\/(logpush\/|alerting\/v3\/destinations\/pagerduty)/;

const args = process.argv.slice(2);
const at = args.indexOf('--build');
const build = at < 0 ? undefined : args.splice(at, 2)[1];

const products = NAV.flatMap((g) => g.items).flatMap(({ id }) => (SECTIONS[id] ?? []).flatMap((def) => {
  const first = SEEDS[`${id}/${def.id}`]?.[0];
  return [`${id}/${def.id}`, ...(def.child && first ? [`${id}/${def.id}/${encodeURIComponent(getPath(first, def.key))}`] : [])];
}));
const custom = NAV.flatMap((g) => g.items).map((i) => i.id).filter((id) => !SECTIONS[id]);
/** Pages of single items. {names} are filled from the mock's data. */
const items = [...['analytics', 'logs', 'firewall', 'keys', 'routing', `routing/${ROUTE}`, 'domains', 'policies', 'settings'].map((tab) => `ai-gateway/ai-gateway/support-assistant/${tab}`), 'ai-gateway/credits', `ai-gateway/custom-providers/${SEEDS['ai-gateway/custom-providers'][0].id}`, ...['pipelines', 'streams', 'sinks'].map((part) => `pipelines/${part}/${SEEDS[`pipelines/${part}`][1].id}`), ...['pipelines', 'streams', 'sinks'].map((part) => `pipelines/${part}/${SEEDS[`pipelines/${part}`][0].id}/metrics`), ...['metrics', 'settings'].map((tab) => `hyperdrive/hyperdrive/${SEEDS['hyperdrive/hyperdrive'][0].id}/${tab}`), `billing/spending/${SEEDS['billing/spending'][3].id}`, 'billing/overview', 'billing/payment', `billing/subscriptions/${SEEDS['billing/subscriptions'][0].id}`, ...ACCOUNT_TOKENS.map((t) => `tokens/tokens/${t.id}`), 'tokens/own', `tokens/own/${OWN_TOKENS[0].id}`, 'zones/{zone}/logs/202', 'migration/{job}',
  'ai/usage', 'ai/others', 'ai/anthropic%2Fwriter-5', 'ai/anthropic%2Fwriter-5/code', ...['', '/try', '/files', '/runs', '/public', '/settings'].flatMap((tab) => [`ai-search/ai-search/default/help-pages${tab}`, `ai-search/ai-search/default/team-files${tab}`]), 'ai-search/ai-search/default/new-project', ...['', '/try', '/vectors', '/filters'].map((tab) => `vectorize/vectorize/product-search${tab}`), 'vectorize/vectorize/faces',
  'workers/api-gateway', ...['logs', 'deployments', 'builds', 'domains', 'settings'].map((tab) => `workers/api-gateway/${tab}`), 'workers/image-resizer/builds', 'workers/nightly-report/domains', ...['functions', 'variables', 'settings'].map((tab) => `pages/acme-docs/${tab}`), 'pages/landing/settings', 'observability/issues', `observability/issues/${ISSUES[0].id}`, 'observability/traces', `observability/traces/${TRACES[0]}`, 'observability/recording', 'observability/export', 'pages/acme-docs', 'r2/_metrics', 'r2/media', 'r2/media/default/usage', 'r2/media/default/settings', 'kv/{namespace}', 'kv/{namespace}/metrics', 'd1/{database}', 'd1/{database}/metrics', ...['', '/hostnames', '/networks', '/logs', '/settings'].map((tab) => `tunnels/{tunnel}${tab}`), ...['', '/networks', '/settings'].map((tab) => `mesh/{node}${tab}`), 'zones/{pending}',
  'access/analytics', 'access/settings', ...['', '/policies', '/sign-ins', '/login', '/appearance', '/settings'].map((tab) => `access/apps/${SEEDS['access/apps'][0].id}${tab}`), ...['', '/policies', '/settings'].map((tab) => `access/apps/${SEEDS['access/apps'][7].id}${tab}`), `access/apps/${SEEDS['access/apps'][8].id}/connection`, ...['', '/test'].map((tab) => `access/policies/${SEEDS['access/policies'][1].id}${tab}`), `access/groups/${SEEDS['access/groups'][2].id}`, ...['', '/sign-ins', '/identity'].map((tab) => `access/users/${SEEDS['access/users'][0].id}${tab}`), `access/block-pages/${PAGE.staff}`,
  'web-analytics/vitals', 'web-analytics/load', 'web-analytics/web-analytics', 'audit/figures', ...[0, 1, 4].map((i) => `notifications/alerts/${SEEDS['notifications/alerts'][i].id}`), ...['example.com', 'example.net', 'lapsed.example'].map((name) => `registrar/registrar/${name}`), 'network/flow',
  ...['overview/http', 'overview/l4', 'logs', 'logs/http', 'logs/l4', 'apps', 'apps/all', 'settings'].map((part) => `gateway/${part}`), ...[0, 2, 3].map((i) => `gateway/rules/${SEEDS['gateway/rules'][i].id}`), `gateway/rules/${SEEDS['gateway/rules'][0].id}/log`, `gateway/locations/${SEEDS['gateway/locations'][0].id}`, `gateway/locations/${SEEDS['gateway/locations'][2].id}`,
  'devices/results', 'devices/settings', ...['', '/checks', '/sign-ins'].map((tab) => `devices/devices/${SEEDS['devices/devices'][0].id}${tab}`), ...['', '/split-tunnels', '/local-domains'].flatMap((tab) => [`devices/profiles/default${tab}`, `devices/profiles/${SEEDS['devices/profiles'][0].policy_id}${tab}`]),
  'device-tests/devices', `device-tests/tests/${SEEDS['device-tests/tests'][0].test_id}`, 'dlp/settings', 'email', 'email/messages', 'email-security/messages', 'email-security/reported', ...[0, 1, 3].map((i) => `turnstile/turnstile/${SEEDS['turnstile/turnstile'][i].sitekey}`), ...['code', 'settings'].map((tab) => `turnstile/turnstile/${SEEDS['turnstile/turnstile'][0].sitekey}/${tab}`), ...[0, 2, 4].map((i) => `firewall/lists/${SEEDS['firewall/lists'][i].id}`), 'networks/settings', 'url-scanner/{scan}', 'lookup/example.com', 'lookup/192.0.2.24', 'lookup/AS64500', 'fine-tunes/{tune}', 'email/suppressions', `containers/containers/${SEEDS['containers/containers'][1].id}`, `workflows/workflows/order-fulfilment/${SEEDS['workflows/workflows/child'][5].id}`, ...['', '/~workers', '/~settings', '/customer-1024-storefront', '/customer-1024-storefront/logs', '/customer-1024-storefront/settings', '/customer-1024-storefront/code'].map((tab) => `platforms/platforms/production${tab}`),
  ...['', '/servers', '/people', '/settings'].map((tab) => `mcp/portals/engineering${tab}`), 'mcp/portals/support', ...['', '/tools', '/people', '/settings'].map((tab) => `mcp/servers/tracker${tab}`), 'mcp/servers/warehouse', 'mcp/servers/calendar/people', 'mcp/calls',
  'load-balancing/log', ...['', '/log', '/settings'].map((tab) => `load-balancing/pools/${SEEDS['load-balancing/pools'][0].id}${tab}`), `load-balancing/monitors/${SEEDS['load-balancing/monitors'][0].id}`, ...['', '/steering', '/log', '/rules', '/settings'].map((tab) => `zones/{zone}/balancing/balancers/${SEEDS['balancing/balancers'][4].id}${tab}`), `zones/{zone}/balancing/balancers/${SEEDS['balancing/balancers'][1].id}/steering`,
  ...['', '/log', '/settings'].map((tab) => `zones/{zone}/balancing/health/${SEEDS['balancing/health'][1].id}${tab}`), ...['', '/events', '/exceptions', '/settings'].map((tab) => `zones/{zone}/balancing/waiting/${SEEDS['balancing/waiting'][0].id}${tab}`), ...[0, 5].map((i) => `zones/{zone}/hostnames/hostnames/${SEEDS['hostnames/hostnames'][i].id}`),
  ...['runs', 'conversations', 'recording', `runs/${runId(0)}`, `runs/${runId(1)}/said`].map((tab) => `agents/${tab}`), ...['page', 'crawl', `crawl/${CRAWLS.done}`, 'browsers', `browsers/${PAST[0]}`].map((tab) => `browser-run/${tab}`), `dlp/profiles/${SEEDS['dlp/profiles'][0].id}`, `dlp/datasets/${SEEDS['dlp/datasets'][0].id}`];
/** The code in made-up logs may contain such words. */
const LOGS = / > Logs/;
const zone = ['overview', 'analytics', 'dns', 'ssl', 'security', 'api-shield', 'rules', 'caching', 'speed', 'email', 'balancing', 'hostnames', 'zaraz', 'logs', 'security/managed/efb7b8c949ac4650a09736fc376e9aee', 'security/leaked-passwords', 'security/security-txt'].map((tab) => `zones/{zone}/${tab}`);
const all = [...zone, ...items, ...custom, ...products];
const queue = args.length ? all.filter((r) => args.some((a) => r.includes(a))) : all;

const found = new Map();
const report = (where, problems) => { if (problems.length) found.set(where, [...new Set([...(found.get(where) ?? []), ...problems])]); };
let seen = 0;
/** Most tabs have an address, so the way there does not matter: each address is looked at once. */
const looked = new Set();
const first = (address) => !looked.has(address) && !!looked.add(address);
const addressOf = (ui) => ui.page.evaluate(() => decodeURI(location.hash));

/** Runs in the page. */
function inspect() {
  const out = [], main = document.querySelector('.main'), edge = main.getBoundingClientRect().left + main.clientWidth;
  const text = (e) => (e.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 60);
  const shown = (e) => e.checkVisibility() && e.getClientRects().length > 0;
  // The header is the same on every page, and is never made anew.
  const hero = document.querySelector('.hero'), height = hero.getBoundingClientRect().height, right = innerHeight > 720 ? 202 : 188;
  if (Math.abs(height - right) > 0.5) out.push(`the header is ${height}px high, not ${right}px`);
  if ((window.firstHero ??= hero) !== hero || (window.firstMain ??= main) !== main) out.push('the header or the frame of the page was made anew');
  if (new Set([...document.querySelectorAll('.subnav > :not(.over)')].map((e) => e.offsetTop)).size > 1) out.push('the products take more than one row');
  const actions = document.querySelector('.page-head .actions')?.getBoundingClientRect(), bar = document.querySelector('.hero-bar').getBoundingClientRect();
  if (actions && actions.top < bar.bottom - 1) out.push(`the buttons in the header take ${Math.round(actions.height)}px, more than there is`);
  if (main.scrollWidth > main.clientWidth + 1) out.push(`the page scrolls sideways by ${main.scrollWidth - main.clientWidth}px`);
  for (const e of document.querySelectorAll('.table-wrap:not(.s-grid), .hero-tabs, .hero-foot, .hero-bar, .subnav, .tabs, .segmented, .card, .card-head, .card-body, .btn, .tab')) {
    if (shown(e) && e.scrollWidth > e.clientWidth + 2 && !['hidden', 'clip'].includes(getComputedStyle(e).overflowX)) out.push(`${e.className} is ${e.scrollWidth - e.clientWidth}px wider than its box: "${text(e)}"`);
  }
  for (const e of main.querySelectorAll('button, input, select, h2, .card')) if (shown(e) && e.getBoundingClientRect().right > edge + 1 && !e.closest('.table-wrap')) out.push(`cut off at the right: ${e.tagName.toLowerCase()} "${text(e)}"`);
  for (const e of document.querySelectorAll('button, a[href], [role="button"], [role="switch"], [role="tab"]')) {
    if (shown(e) && !(e.getAttribute('aria-label') || e.title || text(e) || e.querySelector('img[alt]:not([alt=""]), svg[aria-label]'))) out.push(`button without a name: ${e.outerHTML.slice(0, 120)}`);
  }
  for (const e of document.querySelectorAll('input:not([type="hidden"]), select, textarea')) if (shown(e) && !(e.getAttribute('aria-label') || e.getAttribute('aria-labelledby') || e.title || [...e.labels].some((l) => text(l)))) out.push(`field without a name: ${e.outerHTML.slice(0, 120)}`);
  for (const e of document.querySelectorAll('[role="alert"]')) if (shown(e)) out.push(`error shown: ${(e.textContent ?? '').slice(0, 200)}`);
  const odd = document.body.innerText.match(/.{0,30}(\bundefined\b|\bNaN\b|\[object Object\]|Invalid Date|Cannot read properties|No mock route).{0,60}/);
  if (odd) out.push(`odd text: "${odd[0]}"`);
  return out;
}

async function settle(ui) {
  const { page, mock } = ui;
  let calls = -1;
  for (const end = Date.now() + 5000; Date.now() < end; await page.waitForTimeout(70)) {
    const busy = await page.locator('.loading').count();
    if (!busy && calls === mock.log.length && !(await page.evaluate(() => document.documentElement.dataset.way))) return [];
    calls = mock.log.length;
  }
  return ['still loading after 5 seconds'];
}

async function look(ui, where) {
  await ui.page.mouse.move(0, 0); // Nothing shall look hovered after a click.
  const problems = await settle(ui);
  for (const [width, height] of SIZES) {
    await ui.app.evaluate(({ BrowserWindow }, size) => BrowserWindow.getAllWindows()[0].setContentSize(...size), [width, height]);
    await ui.page.waitForFunction((w) => innerWidth === w, width);
    await ui.page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
    const seenHere = (await ui.page.evaluate(inspect)).filter((p) => !(where.startsWith('logpush') && p.startsWith('error shown')) && !(LOGS.test(where) && p.startsWith('odd text')));
    problems.push(...seenHere.map((p) => `${p} (${width} wide)`));
    await ui.page.screenshot({ path: join(shots, `page-${where.replace(/[^\w-]+/g, '-')}-${width}.jpg`), type: 'jpeg', quality: 80 });
  }
  problems.push(...ui.problems.splice(0));
  report(where, problems);
  seen++;
}

/** Looks at a page, then at each of its tabs and parts. */
async function visit(ui, route) {
  // Some of the made-up data only exists once its list was read.
  if (route.includes('{tunnel}')) { await ui.go('/tunnels'); await settle(ui); }
  if (route.includes('{node}')) { await ui.go('/mesh'); await settle(ui); }
  if (route.includes('{job}')) { await ui.go('/migration'); await settle(ui); }
  if (route.includes('{scan}')) { await ui.go('/url-scanner'); await settle(ui); }
  if (route.includes('{tune}')) { await ui.go('/fine-tunes'); await settle(ui); }
  const { zones, namespaces, databases, tunnels, moving, scans, lookup, mesh } = ui.mock.db;
  const ids = { zone: zones[0].id, pending: zones[3].id, namespace: namespaces[0].id, database: databases[0].uuid, tunnel: tunnels[0].id, node: mesh?.nodes[0].id, job: moving?.slurper[0].id, scan: scans?.[0].uuid, tune: lookup?.list?.[0].id };
  const before = await addressOf(ui);
  await ui.go('/' + route.replace(/\{(\w+)\}/, (_, name) => ids[name]));
  await ui.page.waitForTimeout(60);
  // Some addresses lead on to another one, but none leaves the app where it was.
  if (before === (await addressOf(ui)) && before !== decodeURI('#/' + route)) {
    await ui.page.screenshot({ path: join(shots, 'page-stuck.jpg'), type: 'jpeg', quality: 80 });
    throw new Error(`the app stays at ${before}`);
  }
  if (first(await addressOf(ui))) await look(ui, route);
  else await settle(ui);
  const parts = async (where) => {
    const group = ui.page.locator('.main').getByRole('group', { name: 'Show', exact: true }).first();
    // The products of a section and the tabs of a domain have their own routes in the list above.
    if (SECTIONS[route.split('/')[0]] || !(await group.count())) return;
    const names = await group.getByRole('button').allTextContents();
    for (const name of names) {
      const button = group.getByRole('button', { name, exact: true });
      if ((await button.getAttribute('aria-pressed')) === 'true') continue;
      const before = await addressOf(ui);
      await button.click();
      const address = await addressOf(ui);
      if (address === before || first(address)) await look(ui, `${where} > ${name}`);
    }
  };
  await parts(route);
  if (route.startsWith('zones/')) return;
  const tabs = ui.page.locator('.main').getByRole('tablist').first();
  for (const name of (await tabs.count()) ? await tabs.getByRole('tab').allTextContents() : []) {
    const tab = tabs.getByRole('tab', { name, exact: true });
    if ((await tab.getAttribute('aria-selected')) === 'true') continue;
    const before = await addressOf(ui);
    await tab.click();
    const address = await addressOf(ui);
    if (address !== before && !first(address)) continue;
    await look(ui, `${route} > ${name}`);
    await parts(`${route} > ${name}`);
  }
}

/** Asks the mock again for everything the app read, to find calls that failed without the page saying so. */
async function failures({ mock }) {
  const urls = new Map(mock.log.filter((r) => r.method === 'GET').map((r) => [`${r.path}?${new URLSearchParams(r.query)}`, r.headers['cf-r2-jurisdiction']]));
  const left = [...urls];
  const next = async ([url, jurisdiction]) => {
    let res, text;
    try {
      res = await fetch(mock.base + url, { headers: { authorization: `Bearer ${TOKEN}`, ...(jurisdiction ? { 'cf-r2-jurisdiction': jurisdiction } : {}) }, signal: AbortSignal.timeout(10_000) });
      text = await res.text();
    } catch (error) {
      return report('requests', [`${error.name} for GET ${url.replace(/[0-9a-f]{32}/g, '{id}')}`]);
    }
    // Cloudflare answers 404 for things that were never set up, which the pages expect.
    if (!res.ok && !REFUSED.test(url) && !(res.status === 404 && !text.includes('No mock route'))) report('requests', [`HTTP ${res.status} for GET ${url.replace(/[0-9a-f]{32}/g, '{id}').replace(/\?$/, '')}: ${text.slice(0, 160)}`]);
  };
  // A few at a time. Windows turns some away if hundreds connect at once.
  await Promise.all(Array.from({ length: 12 }, async () => { while (left.length) await next(left.shift()); }));
}

const started = Date.now();
await Promise.all(Array.from({ length: Math.min(APPS, queue.length) }, async () => {
  const opened = [];
  let route = 'start';
  try {
    const ui = await open(opened, build ? { build } : {});
    // The real mouse pointer may be over the window. Clicks of the test do not go through the system.
    await ui.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setIgnoreMouseEvents(true));
    await ui.page.emulateMedia({ reducedMotion: 'reduce' });
    while ((route = queue.shift())) {
      await visit(ui, route).catch((error) => report(route, [`stopped: ${error.message.split('\n').slice(0, 3).join(' ')}`]));
    }
    await failures(ui);
  } catch (error) {
    report(route ?? 'end', [error.stack]);
  } finally {
    for (const each of opened) {
      const where = await addressOf(each).catch(() => ''), late = AbortSignal.timeout(10_000), closed = each.close().catch(() => {});
      await Promise.race([closed, new Promise((resolve) => late.addEventListener('abort', resolve, { once: true }))]);
      if (!late.aborted) continue;
      report('end', [`the app did not close within 10 seconds, at ${where}`]);
      // On Windows, the window itself is a child of this process and would stay open alone.
      if (process.platform === 'win32') spawnSync('taskkill', ['/PID', String(each.app.process().pid), '/T', '/F']);
      else each.app.process().kill();
    }
  }
}));
for (const [where, problems] of [...found].sort(([a], [b]) => a.localeCompare(b))) console.log(`FAIL ${where}\n${problems.map((p) => `  - ${p}`).join('\n')}`);
console.log(`${seen} views in ${SIZES.length} sizes, ${found.size} with problems, ${((Date.now() - started) / 1000).toFixed(1)}s`);
process.exit(found.size ? 1 : 0);
