// The traffic of the domains: requests, security events, Workers, what the plan allows, AI crawlers and robots.txt.
// As strict as Cloudflare: figures that a plan does not have, and times that are too long ago, are refused.
import { readFileSync } from 'node:fs';
import { answer, chance, hours } from '../figures.mjs';
import { id } from './rules.mjs';

const schema = JSON.parse(readFileSync(new URL('../graphql-schema.json', import.meta.url), 'utf8')).zone;
const HOUR = 3_600_000, DAY = 24 * HOUR;

/** Path, how often, type, status, cache, data in kB, time of the server, host. */
const PAGES = [
  ['/', 0.16, 'html', 200, 'dynamic', 14, 180], ['/pricing', 0.05, 'html', 200, 'dynamic', 21, 240], ['/blog/how-we-moved-our-whole-shop-in-one-weekend', 0.04, 'html', 200, 'hit', 34, 0], ['/docs/getting-started', 0.04, 'html', 200, 'miss', 28, 210],
  ['/assets/app.9f31c2.js', 0.17, 'js', 200, 'hit', 88, 0], ['/assets/site.51b0aa.css', 0.13, 'css', 200, 'hit', 19, 0], ['/images/team.webp', 0.11, 'webp', 200, 'hit', 126, 0], ['/images/header-photo-in-full-size.png', 0.03, 'png', 200, 'expired', 940, 320],
  ['/api/cart', 0.07, 'json', 200, 'bypass', 2, 95, 'api'], ['/api/search', 0.05, 'json', 200, 'dynamic', 6, 640, 'api'], ['/api/orders/export', 0.004, 'json', 504, 'dynamic', 1, 30_000, 'api'], ['/checkout', 0.03, 'html', 200, 'dynamic', 24, 410, 'shop'],
  ['/old-shop', 0.02, 'empty', 301, 'none', 0.4, 0], ['/favicon.ico', 0.03, 'unknown', 200, 'revalidated', 4, 40], ['/wp-login.php', 0.02, 'empty', 404, 'miss', 3, 60], ['/login', 0.03, 'html', 200, 'dynamic', 11, 150], ['/reports/2026/december', 0.006, 'html', 522, 'dynamic', 7, 0], ['/hello', 0.01, 'json', 200, 'none', 0.3, 0],
];
const VISITORS = [
  ['LK', 64_500, 'Island Telecom', '203.0.113.24', 'Chrome', 'Windows', 'desktop', 0.24], ['IN', 64_511, 'Peninsula Mobile', '198.51.100.87', 'ChromeMobile', 'Android', 'mobile', 0.2], ['US', 64_501, 'Example Broadband', '192.0.2.61', 'MobileSafari', 'iOS', 'mobile', 0.18], ['DE', 64_504, 'Beispielnetz', '192.0.2.77', 'Firefox', 'Linux', 'desktop', 0.12],
  ['GB', 64_506, 'Sample Fibre', '2001:db8:44::17', 'Edge', 'Windows', 'desktop', 0.1], ['FR', 64_507, 'Exemple Telecom', '203.0.113.201', 'Chrome', 'MacOSX', 'desktop', 0.08], ['T1', 64_505, 'Relay Exit Network', '192.0.2.5', 'Firefox', 'Windows', 'desktop', 0.03], ['SG', 64_509, 'Lion City Hosting', '198.51.100.140', '', '', 'desktop', 0.05],
];
const AGENTS = { Chrome: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36', ChromeMobile: 'Mozilla/5.0 (Linux; Android 16) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Mobile Safari/537.36', MobileSafari: 'Mozilla/5.0 (iPhone; CPU iPhone OS 19_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/19.1 Mobile/15E148 Safari/604.1', Firefox: 'Mozilla/5.0 (X11; Linux x86_64; rv:146.0) Gecko/20100101 Firefox/146.0', Edge: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36 Edg/143.0.0.0', '': 'python-requests/2.32.3' };
const REFERRERS = ['', '', 'www.example.org', '', 'www.google.com', 'chatgpt.com', '', 'news.example.net', 'www.perplexity.ai'];
/** User agent, requests in a busy hour, paths, share that is refused. */
const CRAWLERS = [
  ['Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; GPTBot/1.3; +https://openai.com/gptbot)', 46, ['/docs/getting-started', '/blog/how-we-moved-our-whole-shop-in-one-weekend', '/account/invoices'], 0.04],
  ['Mozilla/5.0 (compatible; ClaudeBot/1.0; +claudebot@anthropic.com)', 31, ['/docs/getting-started', '/pricing', '/'], 0.02], ['Mozilla/5.0 (Linux; Android 5.0) AppleWebKit/537.36 (compatible; Bytespider; spider-feedback@example.com)', 58, ['/', '/search/results', '/images/team.webp'], 0.62],
  ['Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)', 24, ['/', '/pricing', '/docs/getting-started'], 0.01], ['Mozilla/5.0 AppleWebKit/537.36 (compatible; PerplexityBot/1.0)', 9, ['/blog/how-we-moved-our-whole-shop-in-one-weekend', '/pricing'], 0.03],
  ['Mozilla/5.0 (compatible; ChatGPT-User/1.0; +https://openai.com/bot)', 12, ['/pricing', '/docs/getting-started'], 0.05], ['meta-externalagent/1.1 (+https://developers.facebook.com/docs/sharing/webmasters/crawler)', 17, ['/', '/checkout'], 0.08], ['CCBot/2.0 (https://commoncrawl.org/faq/)', 5, ['/', '/account/profile'], 0],
];
const STOPPED = [['/wp-login.php', 'block', 'firewallCustom', 0.4], ['/login', 'managed_challenge', 'firewallCustom', 0.3], ['/login', 'block', 'rateLimit', 0.18], ['/search', 'block', 'firewallManaged', 0.12]];

const hexOf = (seed) => Array.from({ length: 2 }, (_, i) => Math.floor(chance(`${seed} ${i}`) * 4294967296).toString(16).padStart(8, '0')).join('');

/** One made-up request that stands for many. */
function fact(t, n, d, { kb = 5, server = 0, visits = 0 }, seed) {
  const status = d.edgeResponseStatus, bytes = Math.round(n * kb * 1000), cached = ['hit', 'stale', 'updating', 'revalidated'].includes(d.cacheStatus), wait = server ? server * (0.8 + 0.5 * chance(`${seed} wait`)) : 0, edge = wait + 18 + 22 * chance(`${seed} edge`);
  return {
    t, n,
    d: { requestSource: 'eyeball', clientRequestHTTPProtocol: chance(`${seed} p`) < 0.6 ? 'HTTP/3' : 'HTTP/2', coloCode: { LK: 'CMB', IN: 'BOM', US: 'IAD', DE: 'FRA', GB: 'LHR', FR: 'CDG', SG: 'SIN' }[d.clientCountryName] ?? 'AMS', originResponseStatus: server ? (status === 504 ? 504 : status) : 0, rayName: hexOf(seed), clientRequestQuery: '', securityAction: 'unknown', securitySource: 'unknown', edgeTimeToFirstByteMs: Math.round(edge), leakedCredentialCheckResult: '', verifiedBotCategory: '', ...d },
    v: {
      edgeResponseBytes: bytes, visits, requests: n, bytes, cachedRequests: cached ? n : 0, cachedBytes: cached ? bytes : 0, status4xx: status >= 400 && status < 500 ? 1 : 0, status5xx: status >= 500 ? 1 : 0, encryptedRequests: d.clientSSLProtocol === 'none' ? 0 : 1,
      edgeTimeToFirstByteMsP50: edge, edgeTimeToFirstByteMsP95: edge * 3.4, edgeTimeToFirstByteMsP99: edge * 7.5, originResponseDurationMsP50: wait, originResponseDurationMsP95: wait * 3.1, originResponseDurationMsP99: wait * 6.8,
    },
  };
}

function requests(db, zone) {
  const at = db.zones.findIndex((z) => z.id === zone), name = db.zones[at]?.name;
  if (at < 0 || at === 3) return [];
  const size = 5200 / (at + 1) ** 2, list = [];
  for (const { t, busy } of hours()) {
    PAGES.forEach(([path, share, type, status, cache, kb, server, sub], p) => {
      for (const which of [0, 1]) {
        const seed = `${zone} ${t} ${p} ${which}`, pick = chance(seed);
        let sum = 0;
        const who = VISITORS.find((v) => (sum += v[7]) > pick) ?? VISITORS[0], n = Math.max(1, Math.round((size * busy * share * (0.7 + 0.6 * chance(`${seed} n`))) / 2)), referrer = REFERRERS[Math.floor(chance(`${seed} r`) * REFERRERS.length)];
        // Its server was down for some hours two days ago.
        const failing = status === 200 && server && Math.abs(Date.now() - t - 2 * DAY) < 2 * HOUR && which, tls = chance(`${seed} tls`);
        list.push(fact(t, n, {
          clientRequestPath: path, clientRequestHTTPHost: sub ? `${sub}.${name}` : name, clientRequestHTTPMethodName: path === '/login' || path === '/api/cart' ? 'POST' : 'GET', edgeResponseContentTypeName: type, edgeResponseStatus: failing ? 502 : status, cacheStatus: cache,
          clientCountryName: who[0], clientAsn: String(who[1]), clientASNDescription: who[2], clientIP: who[3], userAgentBrowser: who[4], userAgentOS: who[5], clientDeviceType: who[6], userAgent: AGENTS[who[4]], clientRefererHost: type === 'html' ? referrer : name,
          clientSSLProtocol: tls < 0.012 ? 'TLSv1' : tls < 0.03 ? 'none' : tls < 0.21 ? 'TLSv1.2' : 'TLSv1.3', wafAttackScoreClass: path === '/api/search' && which ? 'likely_attack' : 'clean', botManagementDecision: who[4] ? 'likely_human' : 'likely_automated', ...(path === '/login' ? { leakedCredentialCheckResult: which ? 'clean' : 'password_leaked' } : {}),
        }, { kb, server, visits: type === 'html' && referrer ? Math.ceil(n / 3) : 0 }, seed));
      }
    });
    const crawled = { clientRequestHTTPHost: name, clientRequestHTTPMethodName: 'GET', edgeResponseContentTypeName: 'html', clientCountryName: 'US', clientAsn: '64520', clientASNDescription: 'Example Cloud', clientIP: '198.51.100.210', userAgentBrowser: '', userAgentOS: '', clientDeviceType: 'desktop', clientRefererHost: '', clientSSLProtocol: 'TLSv1.3', wafAttackScoreClass: 'clean', botManagementDecision: 'verified_bot', verifiedBotCategory: 'AI Crawler' };
    CRAWLERS.forEach(([userAgent, most, paths, refused], c) => {
      const seed = `${zone} ${t} crawler ${c}`, path = paths[Math.floor(chance(seed) * paths.length)], bad = chance(`${seed} no`) < refused, n = Math.max(1, Math.round((most * busy) / (at + 1)));
      list.push(fact(t, n, { ...crawled, clientRequestPath: path, userAgent, edgeResponseStatus: bad ? 403 : 200, cacheStatus: bad ? 'none' : 'dynamic', ...(userAgent.includes('Googlebot') ? { verifiedBotCategory: 'Search Engine Crawler' } : {}), ...(bad ? { securityAction: 'block', securitySource: 'firewallCustom' } : {}) }, { kb: 17, server: bad ? 0 : 160 }, seed));
    });
    STOPPED.forEach(([path, securityAction, securitySource, share], s) => {
      const seed = `${zone} ${t} stopped ${s}`, who = VISITORS[(s * 3 + 6) % 8];
      list.push(fact(t, Math.max(1, Math.round(size * busy * 0.05 * share)), { ...crawled, clientRequestPath: path, userAgent: 'sqlmap/1.8.4#stable (https://sqlmap.org)', clientCountryName: who[0], clientAsn: String(who[1]), clientASNDescription: who[2], clientIP: who[3], edgeResponseStatus: 403, cacheStatus: 'none', securityAction, securitySource, edgeResponseContentTypeName: 'empty', wafAttackScoreClass: 'attack', botManagementDecision: 'automated', verifiedBotCategory: '' }, { kb: 1.5 }, seed));
    });
  }
  return list;
}

const CUSTOM = 'http_request_firewall_custom', rule = (n, phase = CUSTOM) => id(`${phase} ${n}`), MANAGED = 'efb7b8c949ac4650a09736fc376e9aee';
/** Action, feature, rule, its name, method and path, who, user agent, status. */
const EVENTS = [
  ['block', 'firewallCustom', rule(2), 'Block scanners', 'GET', '/wp-login.php', 6, 'Mozilla/5.0 zgrab/0.x', 403], ['managed_challenge', 'firewallCustom', rule(1), 'Challenge logins from outside', 'POST', '/login', 2, AGENTS.Chrome, 403], ['block', 'rateLimit', rule(0, 'http_ratelimit'), 'Slow down password guessing', 'POST', '/login', 7, 'python-requests/2.32.3', 429],
  ['block', 'firewallManaged', 'c1a2b3d4e5f60718293a4b5c6d7e8f90', 'SQLi - Comment and quote in the query', 'GET', '/search', 4, 'sqlmap/1.8.4#stable (https://sqlmap.org)', 403], ['managed_challenge_interactive_solved', 'firewallCustom', rule(1), 'Challenge logins from outside', 'POST', '/login', 2, AGENTS.Chrome, 200], ['skip', 'firewallCustom', rule(0), 'Let our monitoring through', 'GET', '/health', 0, 'curl/8.11.0', 200],
  ['managed_challenge', 'botFight', 'bot_fight_mode', '', 'GET', '/products/very/long/path/with/many/parts/that/does/not/fit/on/one/line.html', 3, '', 403], ['block', 'uaBlock', id('agents 0'), '', 'GET', '/', 5, 'curl/7.1', 403], ['block', 'firewallCustom', rule(2), 'Block scanners', 'GET', '/wp-admin/setup-config.php', 6, 'Mozilla/5.0 zgrab/0.x', 403],
];
function events(db, zone) {
  if (db.events === 'none' || zone === db.zones[3].id) return [];
  const { name } = db.zones.find((z) => z.id === zone), few = zone === db.zones[0].id ? 1 : 3;
  return hours().flatMap(({ t, busy }, h) => Array.from({ length: Math.ceil((busy * 9) / few) }, (_, i) => {
    const seed = `${zone} event ${t} ${i}`, [action, source, ruleId, description, clientRequestHTTPMethodName, clientRequestPath, who, userAgent, edgeResponseStatus] = EVENTS[(h * 5 + i * 7 + Math.floor(chance(seed) * 3)) % EVENTS.length], v = VISITORS[who];
    return { t: Math.floor((t - (h ? i * 390_000 : i * 60_000)) / 1000) * 1000, n: 1, v: {}, d: { action, source, ruleId, rulesetId: source === 'firewallManaged' ? MANAGED : id(CUSTOM), description, ref: ruleId, rayName: hexOf(seed), matchIndex: 0, clientRequestHTTPMethodName, clientRequestPath, clientRequestHTTPHost: name, clientRequestQuery: clientRequestPath === '/search' ? '?id=1%27%20OR%201=1' : '', clientRequestHTTPProtocol: 'HTTP/2', clientRefererHost: '', clientIP: v[3], clientAsn: String(v[1]), clientASNDescription: v[2], clientCountryName: v[0], edgeColoName: 'SIN', edgeResponseStatus, originResponseStatus: 0, userAgent } };
  }));
}

/** Worker runs, and what Workers asked servers for. */
const runs = (db, zone) => (zone !== db.zones[0].id ? [] : hours().flatMap(({ t, busy }) => [['success', 0.985], ['scriptThrewException', 0.009], ['clientDisconnected', 0.006]].map(([status, share]) => { const n = Math.round(1900 * busy * share); return { t, n, d: { status }, v: { requests: n, subrequests: Math.round(n * 1.4), totalCpuTime: n * (1900 + 900 * chance(t)), responseBodySize: n * 8400 } }; })));
const fetches = (db, zone) => (zone !== db.zones[0].id ? [] : hours().flatMap(({ t, busy }) => [['api.example.com', 200, 0.7], ['payments.example.net', 200, 0.24], ['payments.example.net', 503, 0.02], ['images.example.org', 404, 0.04]].map(([hostname, httpResponseStatus, share]) => { const n = Math.round(2600 * busy * share); return { t, n, d: { hostname, httpResponseStatus }, v: { subrequests: n } }; })));

/** What the free plan leaves out. */
const PAID = ['wafAttackScoreClass', 'botManagementDecision', 'verifiedBotCategory', 'clientRefererHost'];
const isFree = (db, zone) => db.zones.find((z) => z.id === zone)?.plan.name.startsWith('Free');
const leaves = (fields, before = '') => Object.entries(fields).flatMap(([k, v]) => (k === '_' ? v.split(' ').map((f) => before + f) : typeof v === 'object' ? leaves(v, `${before}${k}_`) : []));
function limits(db, zone) {
  const free = isFree(db, zone), of = (dataset, days, back, enabled = true) => ({ enabled, maxDuration: days * 86_400, notOlderThan: back * 86_400, maxPageSize: 10_000, availableFields: leaves(schema[dataset].fields).filter((f) => !free || !PAID.some((p) => f.endsWith(`_${p}`) || f === p)) });
  return {
    requests: of('httpRequestsAdaptiveGroups', 30, 31), single: of('httpRequestsAdaptive', 30, 31), events: of('firewallEventsAdaptive', 30, 31), counted: of('firewallEventsAdaptiveByTimeGroups', 30, 31), grouped: of('firewallEventsAdaptiveGroups', 30, 31, !free),
    daily: of('httpRequests1dGroups', free ? 30 : 365, free ? 30 : 365), workers: of('workersZoneInvocationsAdaptiveGroups', 31, 90), fetches: of('workersZoneSubrequestsAdaptiveGroups', 31, 90),
  };
}

export function graphql(query, variables, db) {
  const { zone } = variables;
  if (query.includes('ZoneLimits')) return { viewer: { zones: [{ settings: limits(db, zone) }] } };
  if (query.includes('ZoneTrafficDaily') || !/\bZone[A-Z]\w+\(|\bSecurityEvents\(|\bRuleMatches/.test(query)) return undefined;
  const kept = ((db.traffic ??= {})[zone] ??= {}), all = (name, make) => () => (kept[name] ??= make(db, zone)), web = all('requests', requests), found = db.events === 'none' ? () => [] : all('events', events);
  const people = (list) => list.filter((f) => f.d.clientRequestPath === '/').map((f) => ({ ...f, t: Math.floor(f.t / HOUR) * HOUR, v: { uniques: Math.round(f.n * 0.4) } }));
  return answer(query, variables, {
    httpRequestsAdaptiveGroups: web, httpRequestsAdaptive: web, httpRequestsOverviewAdaptiveGroups: web, httpRequests1hGroups: () => people(web()), httpRequests1dGroups: () => people(web()),
    firewallEventsAdaptive: found, firewallEventsAdaptiveGroups: found, firewallEventsAdaptiveByTimeGroups: found, workersZoneInvocationsAdaptiveGroups: all('runs', runs), workersZoneSubrequestsAdaptiveGroups: all('fetches', fetches),
    cacheReserveStorageAdaptiveGroups: () => (zone === db.zones[0].id ? [{ t: Date.now() - HOUR, n: 1, d: {}, v: { storedBytes: 48.2e9, objectCount: 31_204 } }] : []), cacheReserveOperationsAdaptiveGroups: () => (zone === db.zones[0].id ? [['A', 9200], ['B', 71_400]].map(([operationClass, n]) => ({ t: Date.now() - HOUR, n, d: { operationClass }, v: { requests: n } })) : []),
  }, !!db.zones.some((z) => z.id === zone), 'zones');
}

const FILES = {
  main: { status: 200, sitemaps: ['https://example.com/sitemap.xml'], userAgents: { '*': { allow: ['/account/help'], disallow: ['/account/', '/search'], contentSignals: { search: 'yes', 'ai-train': 'no' } }, GPTBot: { allow: [], disallow: ['/account/', '/blog/drafts'] }, Bytespider: { allow: [], disallow: ['/'] } } },
  shop: { status: 200, sitemaps: [], userAgents: { '*': { allow: [], disallow: ['/checkout'] } } },
  api: { status: 404, sitemaps: [], userAgents: {} },
};

export default async function ({ is, Z, path, body, method, db, ok, fail, send }) {
  let m;
  if (method === 'POST' && path === '/graphql') {
    const { query, variables = {} } = body, { zone } = variables, no = (message) => { send(200, { data: null, errors: [{ message, path: ['viewer', 'zones', '0'], extensions: { code: 'authz' } }] }); return true; };
    if (!zone || !/\bZone[A-Z]\w+\(|\bSecurityEvents\(|\bRuleMatches/.test(query)) return false;
    if (db.refuseTraffic) return no('not authorized for that zone');
    if (isFree(db, zone) && !query.includes('ZoneLimits')) {
      if (query.includes('firewallEventsAdaptiveGroups')) return no(`zone '${zone}' does not have access to the path. Refer to this page for more details about access controls: https://developers.cloudflare.com/analytics/graphql-api/errors/`);
      const paid = PAID.find((f) => new RegExp(`\\b${f}`).test(query));
      if (paid && !query.includes('firewallEvents')) return no(`zone '${zone}' does not have access to the field ${paid}`);
    }
    for (const name of ['since', 'before']) if (variables[name] && Date.now() - Date.parse(variables[name]) > 31 * DAY && !/ZoneTrafficDaily|ZoneWorkers/.test(query)) return no('cannot request data older than 2678400s');
    return false;
  }
  if ((m = is(`(GET|PATCH) ${Z}/settings/rum`))) {
    const now = ((db.rum ??= {})[m[2]] ??= { id: 'rum', value: m[2] === db.zones[1].id ? 'off' : 'on', editable: true });
    if (method === 'PATCH') now.value = body.value;
    return ok(now), true;
  }
  if ((m = is(`GET ${Z}/security-center/insights/severity`))) return ok(m[1] === db.zones[0].id ? [{ value: 'low', count: 3 }, { value: 'moderate', count: 2 }, { value: 'critical', count: 1 }] : []), true;
  if (is(`POST ${Z}/ai-audit/robots/bulk`)) {
    if (!Array.isArray(body) || !body.length || body.length > 25) return fail(400, 1001, 'expected 1 to 25 domains'), true;
    return ok(Object.fromEntries(body.map((host) => [host, FILES[host.startsWith('shop.') ? 'shop' : host.startsWith('api.') ? 'api' : 'main']]))), true;
  }
  return false;
}
