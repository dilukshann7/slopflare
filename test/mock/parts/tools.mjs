// Speed tests (Observatory), traces (Rules simulator) and the URL Scanner, with made-up results.
// Tests set `db.tools` to { speed: 'refused' | 'empty', trace: 'refused', scanner: 'refused', unlisted: 'refused' | 'public' }.
import { crc32, deflateSync } from 'node:zlib';

const REGIONS = [['us-central1', 'Iowa, USA'], ['us-east4', 'North Virginia, USA'], ['europe-west2', 'London, England'], ['europe-west3', 'Frankfurt, Germany'], ['asia-south1', 'Mumbai, India'], ['asia-southeast1', 'Jurong West, Singapore'], ['australia-southeast1', 'Sydney, Australia']].map(([value, label]) => ({ value, label }));
const uuid = (hex, seed) => hex(seed).replace(/(.{8})(.{4})(.{4})(.{4})(.{12})/, '$1-$2-4$3-8$4-$5').replace(/-4(.{3}).-8(.{3}).-/, '-4$1-8$2-');
const round = (n, digits = 0) => Number(n.toFixed(digits));
/** Cloudflare lists zones by their readable name, such as münchen.de, but an address has the form xn--mnchen-3ya.de. */
const inZone = (host, name) => { const own = new URL(`https://${name}`).hostname, asked = new URL(`https://${host}`).hostname; return asked === own || asked.endsWith(`.${own}`); };

/** One Lighthouse run. `slow` makes everything take longer. */
function report(deviceType, i, slow) {
  const phone = deviceType === 'MOBILE', k = (phone ? 2.1 : 1) * slow * (1 + 0.12 * Math.sin(i * 1.7) + 0.06 * Math.sin(i * 4.1));
  return { deviceType, state: 'COMPLETE', performanceScore: Math.max(12, Math.min(100, Math.round(108 - 13 * k))), fcp: round(760 * k, 1), lcp: round(1180 * k, 1), si: round(1240 * k, 1), tbt: round(95 * k * k), cls: round(0.021 * k, 4), ttfb: round(240 * slow + 20 * Math.sin(i)), tti: round(1900 * k, 1), jsonReportUrl: 'https://example.net/report.json' };
}

function speed(db, hex, daysAgo) {
  const test = (url, region, i, slow, scheduleFrequency) => ({ id: uuid(hex, `${url} ${region.value} ${i}`), date: daysAgo(i + 0.1), url, region, ...(scheduleFrequency ? { scheduleFrequency } : {}), desktopReport: report('DESKTOP', i, slow), mobileReport: report('MOBILE', i, slow) });
  const page = (url, region, count, slow, scheduleFrequency, every = 1) => ({ url, region, scheduleFrequency, tests: Array.from({ length: count }, (_, i) => test(url, region, i * every, slow * (1 + i * 0.012), scheduleFrequency)) });
  const broken = page('shop.example.com/checkout', REGIONS[0], 1, 1);
  const failed = { state: 'FAILED', error: { code: 'NOT_REACHABLE', detail: 'net::ERR_CONNECTION_CLOSED', finalDisplayedUrl: 'https://shop.example.com/checkout' } };
  Object.assign(broken.tests[0], { desktopReport: { deviceType: 'DESKTOP', ...failed }, mobileReport: { deviceType: 'MOBILE', ...failed } });
  return { left: 31, schedules: 3, pages: [page('example.com', REGIONS[3], 24, 1, 'DAILY'), page('example.com/pricing', REGIONS[3], 9, 1.9, 'WEEKLY', 7), page('example.com/blog/how-we-moved-our-whole-shop-in-one-weekend?ref=newsletter', REGIONS[5], 2, 2.9, undefined, 11), broken] };
}

/* ---------- Trace ---------- */

const rule = (hex, n, description, action, expression, matched, extra = {}) => ({ step_name: hex(`trace rule ${n}`), type: 'rule', description, action, expression, matched, ...extra });
const ruleset = (hex, n, kind, name, trace, extra = {}) => ({ step_name: hex(`trace set ${n}`), type: 'ruleset', kind, name, matched: trace.some((r) => r.matched), trace, ...extra });
const phase = (step_name, trace) => ({ step_name, type: 'phase', matched: trace.some((r) => r.matched), trace });

function trace(hex, { url, method, context = {}, skip_response, headers = {} }) {
  const { pathname } = new URL(url), from = context.geoloc?.iso_code, admin = pathname.startsWith('/admin'), login = pathname === '/login' && !!from && !['LK', 'DE'].includes(from), old = pathname.startsWith('/old');
  const curl = Object.entries(headers).some(([k, v]) => k.toLowerCase() === 'user-agent' && /curl/.test(v));
  const steps = [
    phase('http_request_dynamic_redirect', [ruleset(hex, 1, 'zone', 'default', [rule(hex, 1, 'Move the old shop', 'redirect', 'starts_with(http.request.uri.path, "/old")', old, { action_parameters: { from_value: { status_code: 301, target_url: { value: 'https://example.com/shop' } } } })])]),
    phase('http_request_sanitize', [ruleset(hex, 2, 'zone', 'default', [rule(hex, 2, 'Normalize the address', 'rewrite', 'true', true)])]),
  ];
  if (old) return { status_code: 301, trace: steps };
  // What a page rule does is only in the status code.
  if (pathname.startsWith('/moved')) return { status_code: 301, trace: [...steps, { step_name: 'page_rules', type: 'page_rules', matched: true, trace: [{ step_name: 'example.com/moved*', type: 'page_rule', matched: true, action_parameters: { forwarding_url: 'https://example.com/shop' } }] }] };
  steps.push(phase('http_config_settings', [ruleset(hex, 3, 'zone', 'default', [rule(hex, 3, 'No Rocket Loader for the shop', 'set_config', 'starts_with(http.request.uri.path, "/shop")', pathname.startsWith('/shop'), { action_parameters: { rocket_loader: false } })])]));
  steps.push(phase('http_request_firewall_custom', [
    ruleset(hex, 4, 'root', 'Rules of the whole company', [rule(hex, 4, 'Block programs that copy the site', 'block', 'http.user_agent contains "curl"', curl)]),
    ...(curl ? [] : [ruleset(hex, 5, 'zone', 'default', [
      rule(hex, 5, 'Only the office may open the admin area', 'block', 'starts_with(http.request.uri.path, "/admin") and not ip.src in $office_addresses', admin, { action_parameters: { response: { status_code: 403, content_type: 'text/plain', content: 'Not for you' } } }),
      ...(admin ? [] : [rule(hex, 6, 'Challenge logins from outside', 'managed_challenge', '(http.request.uri.path eq "/login" and not ip.src.country in {"LK" "DE"})', login)]),
    ])]),
  ]));
  if (admin || curl) return { status_code: 403, trace: steps };
  if (login && !context.skip_challenge) return { status_code: 403, trace: steps };
  steps.push(
    phase('http_ratelimit', [ruleset(hex, 6, 'zone', 'default', [rule(hex, 7, 'Slow down guessing of passwords', 'block', 'http.request.uri.path eq "/login" and http.request.method eq "POST"', false)])]),
    phase('http_request_firewall_managed', [ruleset(hex, 7, 'zone', 'default', [rule(hex, 8, 'Execute the Cloudflare Managed Ruleset', 'execute', 'true', true, { action_parameters: { id: 'efb7b8c949ac4650a09736fc376e9aee' }, trace: [ruleset(hex, 8, 'managed', 'Cloudflare Managed Ruleset', [rule(hex, 9, 'Common attack: file inclusion', 'block', '', false)])] })])]),
    phase('http_request_cache_settings', [ruleset(hex, 9, 'zone', 'default', [rule(hex, 10, 'Keep pictures for a month', 'set_cache_settings', 'http.request.uri.path.extension in {"jpg" "png" "webp"}', /\.(jpg|png|webp)$/.test(pathname), { action_parameters: { cache: true, edge_ttl: { mode: 'override_origin', default: 2_592_000 } } })])]),
    { step_name: 'page_rules', type: 'page_rules', matched: pathname.startsWith('/static'), trace: [{ step_name: 'example.com/static/*', type: 'page_rule', matched: pathname.startsWith('/static'), action_parameters: { cache_level: 'cache_everything' } }] },
    // As in Cloudflare's changelog of 2025-11-07.
    { step_name: 'request', type: 'cache', matched: true, public_name: 'Cache Parameters', cache: { key: { zone_id: hex(3), scheme: 'https', host: new URL(url).host, uri: pathname }, key_string: `${hex(3)}::::https://${new URL(url).host}${pathname}:::::` } },
    { step_name: 'workers', type: 'workers', matched: pathname.startsWith('/api/'), trace: [{ step_name: 'api-gateway', name: 'api-gateway', type: 'worker', matched: pathname.startsWith('/api/') }] },
  );
  return { ...(skip_response ? {} : { status_code: method === 'POST' ? 201 : 200 }), trace: steps };
}

/* ---------- URL Scanner ---------- */

const RESOLUTIONS = { desktop: [960, 600], tablet: [600, 800], mobile: [390, 760] };
/** A picture of a made-up page. */
function picture([width, height], bad) {
  const paint = bad ? [[198, 40, 40], [255, 248, 246], [240, 214, 210]] : [[38, 70, 50], [250, 250, 247], [222, 230, 210]];
  const rows = Array.from({ length: height }, (_, y) => {
    const row = Buffer.alloc(1 + width * 3);
    for (let x = 0; x < width; x++) {
      const inside = x > width * 0.1 && x < width * 0.9, line = y > 270 && (y - 270) % 26 < 9 && x < width * (0.5 + 0.3 * Math.abs(Math.sin(Math.floor((y - 270) / 26) * 2.3)));
      const colour = y < 56 ? paint[0] : inside && y > 90 && y < 240 ? paint[2] : inside && line ? [190, 194, 186] : paint[1];
      row.set(colour, 1 + x * 3);
    }
    return row;
  });
  const chunk = (type, data) => { const body = Buffer.concat([Buffer.from(type), data]), out = Buffer.alloc(body.length + 8); out.writeUInt32BE(data.length); body.copy(out, 4); out.writeUInt32BE(crc32(body), body.length + 4); return out; };
  const head = Buffer.alloc(13); head.writeUInt32BE(width); head.writeUInt32BE(height, 4); head.set([8, 2], 8);
  return Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', head), chunk('IDAT', deflateSync(Buffer.concat(rows))), chunk('IEND', Buffer.alloc(0))]);
}

function scans(hex, daysAgo) {
  const scan = (n, url, extra = {}) => ({ uuid: uuid(hex, `scan ${n}`), url, time: daysAgo(n * 1.3 + 0.05), visibility: 'unlisted', mine: true, malicious: false, screens: ['desktop'], country: 'DE', ready: 0, ...extra });
  return [
    scan(1, 'https://example.com/', { screens: ['desktop', 'mobile'], title: 'Acme: everything for your workshop', country: 'US' }),
    scan(2, 'https://examp1e-login.example.net/account/verify', { malicious: true, title: 'Sign in to your account', final: 'https://examp1e-login.example.net/account/verify/step-1', country: 'NL' }),
    scan(3, 'https://gone.example.org/', { failed: true }),
    scan(4, 'https://news.example.org/2026/12/a-very-long-address-of-an-article-that-does-not-fit-into-one-line', { mine: false, visibility: 'public', title: 'News' }),
    scan(5, 'https://parcel-fee.example.net/pay', { mine: false, visibility: 'public', malicious: true, title: 'Pay the customs fee', country: 'SC' }),
  ];
}

function result(s, daysAgo) {
  const host = new URL(s.final ?? s.url).hostname, at = Date.parse(s.time) / 1000;
  const FILES = [['/', 'Document', 18_400, 'text/html'], ['/assets/main.css', 'Stylesheet', 42_100, 'text/css'], ['/assets/app.js', 'Script', 214_000, 'text/javascript'], ['/images/logo.svg', 'Image', 3200, 'image/svg+xml'], ['/images/hero.webp', 'Image', 182_400, 'image/webp'], ['/api/session', 'Fetch', 240, 'application/json']];
  const requests = s.failed ? [] : [...FILES.map(([path, ...rest]) => [`https://${host}${path}`, ...rest]), ...Array.from({ length: 9 }, (_, i) => [`https://cdn.example.net/library/part-${i + 1}.js?version=2026.12.${i}`, 'Script', 21_000 + i * 900, 'text/javascript']), ['https://fonts.example.org/text.woff2', 'Font', 31_800, 'font/woff2']].map(([url, type, size, mimeType], i) => ({
    request: { requestId: `${i}`, type, primaryRequest: i === 0, documentURL: s.url, request: { url, method: url.endsWith('/session') ? 'POST' : 'GET', headers: {} } },
    response: { type, size, dataLength: size, encodedDataLength: Math.round(size * 0.4), geoip: { country: url.includes('fonts') ? 'IE' : s.country, country_name: '' }, asn: { ip: '203.0.113.10', asn: '64500' }, response: { url, status: url.includes('part-7') ? 404 : 200, mimeType, remoteIPAddress: url.includes('cdn') ? '198.51.100.7' : url.includes('fonts') ? '2001:db8::7' : '203.0.113.10' } },
  }));
  const names = [...new Set(requests.map((r) => new URL(r.request.request.url).hostname))];
  return {
    task: { uuid: s.uuid, url: s.url, time: s.time, visibility: s.visibility, success: !s.failed, method: 'api', source: 'api', domain: host, options: { screenshotsResolutions: s.screens }, reportURL: `https://radar.cloudflare.com/scan/${s.uuid}` },
    page: s.failed ? { url: '', domain: host } : { url: s.final ?? s.url, title: s.title, domain: host, ip: '203.0.113.10', asn: 'AS64500', asnname: 'EXAMPLE-NET', country: s.country, city: '', server: 'nginx', status: '200', tlsIssuer: 'Example Trust CA', tlsValidDays: 90, tlsValidFrom: daysAgo(20), mimeType: 'text/html' },
    verdicts: { overall: { malicious: s.malicious, hasVerdicts: true, categories: s.malicious ? ['Phishing'] : [], tags: [] } },
    meta: { processors: { phishing: { data: s.malicious ? ['Credential Harvester'] : [] }, domainCategories: { data: s.failed ? [] : [{ name: 'Business', isPrimary: true }, { name: 'Shopping', isPrimary: false }] }, radarRank: { data: s.url === 'https://example.com/' ? [{ hostname: host, bucket: '50000', rank: 41_233 }] : [] }, wappa: { data: s.failed ? [] : [{ app: 'nginx', categories: [{ name: 'Web servers', priority: 8 }], confidenceTotal: 100 }, { app: 'React', categories: [{ name: 'JavaScript frameworks', priority: 8 }], confidenceTotal: 100 }, { app: 'HTTP/3', categories: [{ name: 'Miscellaneous', priority: 10 }], confidenceTotal: 100 }] } } },
    stats: { domainStats: names.map((domain) => { const own = requests.filter((r) => r.request.request.url.includes(`//${domain}/`)); return { domain, count: own.length, size: own.reduce((n, r) => n + r.response.size, 0), encodedSize: 1, countries: [...new Set(own.map((r) => r.response.geoip.country))], ips: [...new Set(own.map((r) => r.response.response.remoteIPAddress))], initiators: [], index: 0, redirects: 0 }; }) },
    lists: { domains: names, certificates: names.map((subjectName, i) => ({ subjectName, issuer: 'Example Trust CA', validFrom: at - 20 * 86_400, validTo: i === 1 ? at - 3 * 86_400 : at + 70 * 86_400 })), ips: [], urls: [] },
    data: {
      requests, cookies: [{ name: 'sid', value: 'must-not-be-kept', domain: host, path: '/', session: true, secure: true, httpOnly: true, size: 41, expires: -1 }, { name: '_tracker_visitor', value: 'must-not-be-kept', domain: '.cdn.example.net', path: '/', session: false, secure: false, httpOnly: false, size: 64, expires: at + 400 * 86_400 }],
      console: s.failed ? [] : [{ message: { level: 'error', source: 'network', text: 'Failed to load resource: the server responded with a status of 404 ()', url: 'https://cdn.example.net/library/part-7.js' } }, { message: { level: 'log', source: 'console-api', text: 'Shop ready', url: `https://${host}/assets/app.js` } }],
      links: s.failed ? [] : [{ href: `https://${host}/`, text: 'Home' }, { href: 'https://partner.example.org/offer?from=shop', text: '' }, { href: `https://${host}/imprint`, text: 'Imprint' }], globals: s.failed ? [] : [{ prop: 'dataLayer', type: 'object' }, { prop: 'shop', type: 'object' }],
      performance: s.failed ? [] : [{ name: 'first-paint', entryType: 'paint', startTime: 402, duration: 0 }, { name: 'first-contentful-paint', entryType: 'paint', startTime: 418.2, duration: 0 }],
    },
    scanner: { colo: 'FRA', country: 'DE' },
  };
}

export default async function ({ is, A, Z, q, body, db, ok, fail, bytes, send, hex, daysAgo }) {
  let m;
  const mode = db.tools ?? {};

  if ((m = is(`\\w+ ${Z}/speed_api/.*`))) {
    if (mode.speed === 'refused') return fail(403, 10_000, 'Authentication error'), true;
    const zone = m[1], first = zone === db.zones[0].id;
    db.speed ??= new Map();
    if (!db.speed.has(zone)) db.speed.set(zone, first && mode.speed !== 'empty' ? speed(db, hex, daysAgo) : { left: 5, schedules: 1, pages: [] });
    const state = db.speed.get(zone), plan = first ? 'pro' : 'free', region = q.get('region') ?? 'us-central1';
    // A test is finished after it was asked for a few times.
    const settle = () => state.pages.forEach((p) => p.tests.forEach((t) => { if (t.wait !== undefined && t.wait-- <= 0) { delete t.wait; t.desktopReport = report('DESKTOP', 0, 1.2); t.mobileReport = report('MOBILE', 0, 1.2); } }));
    const shown = ({ wait: _w, ...t }) => t;
    const start = (url, where, frequency) => {
      const label = REGIONS.find((r) => r.value === where);
      let page = state.pages.find((p) => p.url === url && p.region.value === where);
      if (!page) state.pages.unshift((page = { url, region: label, tests: [] }));
      if (frequency) page.scheduleFrequency = frequency;
      const test = { id: uuid(hex, `new ${url} ${Date.now()}`), date: new Date().toISOString(), url, region: label, desktopReport: { deviceType: 'DESKTOP', state: 'RUNNING' }, mobileReport: { deviceType: 'MOBILE', state: 'RUNNING' }, wait: 3 };
      page.tests.unshift(test);
      return test;
    };
    const belongs = (url) => inZone(url.split('/')[0], db.zones.find((z) => z.id === zone).name);
    if (is(`GET ${Z}/speed_api/availabilities`)) {
      ok({ quota: { plan, quotasPerPlan: { value: { free: 5, pro: 50, business: 100, enterprise: 150 } }, scheduleQuotasPerPlan: { value: { free: 1, pro: 5, business: 10, enterprise: 15 } }, remainingTests: state.left, remainingSchedules: state.schedules }, regions: REGIONS, regionsPerPlan: { free: REGIONS.slice(0, 2), pro: REGIONS, business: REGIONS, enterprise: REGIONS } });
      return true;
    }
    if (is(`GET ${Z}/speed_api/pages`)) { settle(); ok(state.pages.map((p) => ({ ...p, tests: p.tests.slice(0, 1).map(shown) }))); return true; }
    if ((m = is(`(GET|POST|DELETE) ${Z}/speed_api/pages/([^/]+)/tests`))) {
      const url = decodeURIComponent(m[3]), page = state.pages.find((p) => p.url === url && p.region.value === region);
      if (m[1] === 'POST') {
        if (!REGIONS.some((r) => r.value === body?.region)) return fail(400, 1001, 'Invalid region'), true;
        if (!belongs(url) || /^https?:/.test(url)) return fail(400, 1001, 'The URL must belong to the zone'), true;
        if (!state.left) return fail(429, 1002, 'Test quota exceeded'), true;
        state.left--;
        return ok(shown(start(url, body.region))), true;
      }
      if (m[1] === 'DELETE') { state.pages = state.pages.filter((p) => p !== page); return ok({ count: page?.tests.length ?? 0 }), true; }
      settle();
      const per = Number(q.get('per_page') ?? 20), at = (Number(q.get('page') ?? 1) - 1) * per, all = page?.tests ?? [];
      if (per < 5 || per > 50) return fail(400, 1001, 'per_page must be between 5 and 50'), true;
      return ok(all.slice(at, at + per).map(shown), { page: at / per + 1, per_page: per, count: Math.min(per, all.length - at), total_count: all.length }), true;
    }
    if ((m = is(`(POST|DELETE) ${Z}/speed_api/schedule/([^/]+)`))) {
      const url = decodeURIComponent(m[3]), page = state.pages.find((p) => p.url === url && p.region.value === region);
      if (m[1] === 'DELETE') { if (!page?.scheduleFrequency) return fail(404, 1003, 'Schedule not found'), true; delete page.scheduleFrequency; state.schedules++; return ok({ count: 1 }), true; }
      if (page?.scheduleFrequency) return fail(409, 1004, 'A schedule already exists for this page'), true;
      if (plan === 'free' && q.get('frequency') === 'DAILY') return fail(403, 1005, 'Daily tests are not available on the Free plan'), true;
      if (!state.schedules) return fail(429, 1002, 'Schedule quota exceeded'), true;
      state.schedules--;
      return ok({ schedule: { url, region, frequency: q.get('frequency') }, test: shown(start(url, region, q.get('frequency'))) }), true;
    }
    return false;
  }

  if (is(`POST ${A}/request-tracer/trace`)) {
    if (mode.trace === 'refused') return fail(403, 10_000, 'Authentication error'), true;
    if (!body.url || !body.method) return fail(400, 1001, 'url and method are required'), true;
    if (!db.zones.some((z) => inZone(new URL(body.url).hostname, z.name))) return fail(400, 1002, 'The hostname does not belong to this account'), true;
    return ok(trace(hex, body)), true;
  }

  if ((m = is(`\\w+ ${A}/urlscanner/v2/.*`))) {
    if (mode.scanner === 'refused') return fail(403, 10_000, 'Authentication error'), true;
    if (m[1] !== db.accounts[0].id) { if (is(`GET ${A}/urlscanner/v2/search`)) return send(200, { results: [] }), true; }
    db.scans ??= scans(hex, daysAgo);
    // These answers have no envelope.
    const problem = (status, title, detail, extra = {}) => { send(status, { message: title, status, errors: [{ title, detail, status }], ...extra }); return true; };
    if (is(`POST ${A}/urlscanner/v2/scan`)) {
      if (!URL.canParse(body.url)) return problem(400, 'Invalid url', 'The url is not valid.');
      if (!['Public', 'Unlisted'].includes(body.visibility)) return problem(400, 'Invalid visibility', 'Use Public or Unlisted.');
      if (body.visibility === 'Unlisted' && mode.unlisted === 'refused') return problem(400, 'Unlisted scans are not available', 'Your plan allows public scans only.');
      const { hostname } = new URL(body.url);
      if (hostname === 'news.example.org') return problem(409, 'Scan prevented', 'This hostname was scanned a few minutes ago.', { description: 'Scan request denied: hostname was recently scanned' });
      if (hostname === 'nowhere.example.org') return problem(400, 'DNS Error - Could not resolve domain.', 'DNS Error - Could not resolve domain.');
      const visibility = mode.unlisted === 'public' ? 'public' : body.visibility.toLowerCase();
      const made = { uuid: uuid(hex, `made ${db.scans.length}`), url: body.url, time: new Date().toISOString(), visibility, mine: true, malicious: false, screens: body.screenshotsResolutions ?? ['desktop'], country: 'DE', title: hostname, ready: 3 };
      db.scans.unshift(made);
      send(200, { uuid: made.uuid, api: '', result: `https://radar.cloudflare.com/scan/${made.uuid}`, url: body.url, visibility, message: 'Submission successful' });
      return true;
    }
    if (is(`GET ${A}/urlscanner/v2/search`)) {
      const query = q.get('q') ?? '', host = query.match(/page\.domain:"([^"]+)"/)?.[1], url = query.match(/task\.url:"([^"]+)"/)?.[1];
      const found = db.scans.filter((s) => (query.includes('apikey:me') ? s.mine : s.mine || s.visibility === 'public') && (!query.includes('malicious:true') || s.malicious) && (!host || new URL(s.url).hostname.endsWith(host)) && (!url || s.url === url));
      send(200, { results: found.slice(0, Number(q.get('size') ?? 100)).map((s) => ({ _id: s.uuid, task: { uuid: s.uuid, url: s.url, time: s.time, visibility: s.visibility }, page: { url: s.final ?? s.url, country: s.failed ? '' : s.country, ip: '203.0.113.10', asn: 'AS64500' }, stats: { requests: s.failed ? 0 : 16, uniqIPs: 3, uniqCountries: 2, dataLength: 676_140 }, verdicts: { malicious: s.malicious }, result: `https://radar.cloudflare.com/scan/${s.uuid}` })) });
      return true;
    }
    if ((m = is(`GET ${A}/urlscanner/v2/(har|dom)/([\\w-]+)`))) {
      const s = db.scans.find((x) => x.uuid === m[3]);
      if (!s || s.failed) return problem(404, 'Scan not found.', 'There is nothing for this ID.');
      if (m[2] === 'har') return send(200, { log: { version: '1.2', creator: { name: 'URL Scanner', version: '1' }, entries: [] } }), true;
      return bytes(`<!DOCTYPE html>\n<html lang="en">\n<head><title>${s.title}</title></head>\n<body>\n  <h1>${s.title}</h1>\n  <script src="/assets/app.js"></script>\n</body>\n</html>\n`, 'text/plain'), true;
    }
    if ((m = is(`GET ${A}/urlscanner/v2/(result|screenshots)/([\\w-]+)(\\.png)?`))) {
      const s = db.scans.find((x) => x.uuid === m[3]);
      if (!s) return problem(404, 'Scan not found.', 'There is no scan with this ID.');
      if (s.ready-- > 0) return problem(404, 'Scan is not finished yet.', 'InProgress', { task: { uuid: s.uuid, url: s.url, time: s.time, status: 'InProgress', visibility: s.visibility } });
      if (m[2] === 'result') return send(200, result(s, daysAgo)), true;
      const wanted = q.get('resolution') ?? 'desktop';
      if (s.failed || !s.screens.includes(wanted)) return problem(404, 'Screenshot not found.', 'There is no screenshot of this size.');
      return bytes(picture(RESOLUTIONS[wanted], s.malicious), 'image/png'), true;
    }
  }
  return false;
}
