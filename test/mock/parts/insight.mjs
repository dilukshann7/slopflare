// Web Analytics, notifications, and the people behind registered domains. All of it is made up.
// Tests set `db.quiet` to true for an account whose Logpush and routers send nothing, and
// `db.web` to { rum: 'refused' } for a token without figures, or to { rum: /text/ } to refuse questions that contain it.
import { answer, hours, roll } from '../figures.mjs';
import { SEEDS } from '../seeds.mjs';

const HOUR = 3_600_000;
const sites = SEEDS['web-analytics/web-analytics'];
/** How many page views each site has in a busy hour. The second one has its code nowhere yet. */
const SIZES = [140, 0, 38, 9];
const PAGES = [['/', 0.3], ['/pricing', 0.16], ['/blog/how-we-moved-our-whole-shop-in-one-weekend', 0.12], ['/docs/getting-started', 0.09], ['/contact', 0.05], ['/careers', 0.03], ...['reviews', 'delivery', 'returns', 'about', 'press', 'gift-cards', 'imprint'].map((p, i) => [`/${p}`, 0.02 - i * 0.002])];
const FROM = [['', '', 0.44], ['www.google.com', '/', 0.26], ['news.example.org', '/2026/12/shops-that-got-it-right', 0.12], ['social.example.net', '/groups/makers', 0.09], ['partner-with-a-long-name.example.com', '/recommended', 0.04]];
const PLACES = [['LK', 0.34], ['IN', 0.22], ['US', 0.2], ['DE', 0.1], ['GB', 0.08], ['AU', 0.03], ['XX', 0.02]];
const CLIENTS = [['Chrome', 'Windows', 'desktop', 0.34], ['ChromeMobile', 'Android', 'mobile', 0.26], ['MobileSafari', 'iOS', 'mobile', 0.17], ['Safari', 'MacOSX', 'desktop', 0.09], ['Edge', 'Windows', 'desktop', 0.07], ['Firefox', 'Linux', 'desktop', 0.05]];
const WAYS = [['navigate', 0.71], ['back-forward-cache', 0.12], ['reload', 0.08], ['navigate-cache', 0.05], ['soft-navigation', 0.03]];
const PARTS = [['main>section.hero>img.cover', '/images/hero.webp', 'button.add-to-cart', 'div.cookie-note'], ['article>figure>img', '/images/team/moving-day-at-the-warehouse-in-full-size.jpg', 'nav>button.menu', 'aside.newsletter'], ['main>h1', '', 'input#search', 'main>section.prices']];
const pick = (list, seed) => { let left = roll(seed) * list.reduce((n, p) => n + p.at(-1), 0); return list.find((p) => (left -= p.at(-1)) <= 0) ?? list[0]; };

let made;
/** One fact is a few page views of one kind in one hour. */
function visits() {
  return (made ??= hours().flatMap(({ t, busy }) => sites.flatMap((site, s) => Array.from({ length: SIZES[s] ? 7 : 0 }, (_, i) => {
    const seed = `${Math.floor(t / HOUR)} ${s} ${i}`, [page] = pick(PAGES, `page ${seed}`), [refererHost, refererPath] = pick(FROM, `from ${seed}`), [country] = pick(PLACES, `place ${seed}`), [browser, system, device] = pick(CLIENTS, `client ${seed}`), [way] = pick(WAYS, `way ${seed}`);
    const bot = i === 6 ? 1 : 0, n = Math.max(1, Math.round((SIZES[s] / 6) * busy * (0.6 + 0.8 * roll(`n ${seed}`)))), slow = (0.75 + 0.6 * roll(`slow ${seed}`)) * (device === 'mobile' ? 1.45 : 1) * (page.startsWith('/blog') ? 1.7 : 1) * ({ AU: 1.5, US: 1.2 }[country] ?? 1);
    const [element, file, button, block] = PARTS[page.startsWith('/blog') ? 1 : page === '/' || page === '/pricing' ? 0 : 2], lcp = 1_450_000 * slow, inp = 118_000 * slow * slow, cls = page === '/pricing' ? 0.31 * roll(`cls ${seed}`) : 0.05 * roll(`cls ${seed}`);
    const split = (id, value, good, poor) => ({ [`${id}Good`]: value <= good ? n : 0, [`${id}NeedsImprovement`]: value > good && value <= poor ? n : 0, [`${id}Poor`]: value > poor ? n : 0 });
    const spread = (name, value) => ({ [name]: value, [`${name}P50`]: value * 0.68, [`${name}P75`]: value, [`${name}P90`]: value * 1.55, [`${name}P99`]: value * 2.9 });
    return {
      t, n, d: { siteTag: site.site_tag, requestPath: page, requestHost: site.ruleset?.zone_name ? (i % 5 ? site.ruleset.zone_name : `www.${site.ruleset.zone_name}`) : site.rules[0].host, refererHost, refererPath, countryName: country, userAgentBrowser: browser, userAgentOS: system, deviceType: device, navigationType: way, bot, largestContentfulPaintElement: element, largestContentfulPaintPath: page, largestContentfulPaintObjectPath: file, interactionToNextPaintElement: button, interactionToNextPaintPath: page, cumulativeLayoutShiftElement: block, cumulativeLayoutShiftPath: page },
      v: {
        visits: Math.round(n * (bot ? 1 : 0.46)), ...split('lcp', lcp, 2_500_000, 4_000_000), ...split('inp', inp, 200_000, 500_000), ...split('cls', cls, 0.1, 0.25), ...spread('largestContentfulPaint', lcp), ...spread('interactionToNextPaint', inp), ...spread('cumulativeLayoutShift', cls),
        timeToFirstByteP75: lcp * 0.31, lcpResourceLoadDelayP75: lcp * 0.22, lcpResourceLoadTimeP75: file ? lcp * 0.34 : -1, lcpElementRenderDelayP75: lcp * 0.12, inpInputDelayP75: inp * 0.2, inpProcessingDurationP75: inp * 0.5, inpPresentationDelayP75: inp * 0.3,
        dnsTime: 21_000, connectionTime: 64_000 * slow, requestTime: 212_000 * slow, responseTime: 58_000 * slow, pageRenderTime: 1_020_000 * slow, loadEventTime: 14_000, ...spread('pageLoadTime', 2_350_000 * slow), ...spread('requestTime', 340_000 * slow), ...spread('firstContentfulPaint', 1_050_000 * slow),
      },
    };
  }))));
}

const each = (list) => list.map(([ID, Description]) => ({ ID, Description }));
const filter = (Key, Range, AvailableValues = null) => ({ AvailableValues, ComparisonOperator: '==', Key, Range });
const ALERTS = {
  Account: [{ type: 'weekly_account_overview', display_name: 'Weekly summary', description: 'What changed in the account during the week.', filter_options: [] }],
  Billing: [
    { type: 'billing_budget_alert', display_name: 'Budget alert', description: 'The usage of the whole account costs more than you want.', filter_options: [filter('total_spend_dollars', '1-1')] },
    { type: 'billing_usage_alert', display_name: 'Usage based billing', description: 'Usage of a product goes above a limit.', filter_options: [filter('product', '1-1', each([['worker_requests', 'Workers requests'], ['r2_storage', 'R2 storage'], ['argo', 'Argo Smart Routing']])), filter('limit', '1-1')] },
  ],
  'Cloudflare status': [{ type: 'incident_alert', display_name: 'Incident alerts', description: 'Cloudflare has a problem.', filter_options: [filter('incident_impact', '0-n', each([['INCIDENT_IMPACT_MINOR', 'Minor'], ['INCIDENT_IMPACT_MAJOR', 'Major'], ['INCIDENT_IMPACT_CRITICAL', 'Critical']]))] }],
  'DDoS Protection': [{ type: 'dos_attack_l7', display_name: 'HTTP DDoS attack alert', description: 'An attack on your websites was stopped.', filter_options: [] }, { type: 'advanced_ddos_attack_l7_alert', display_name: 'Advanced HTTP DDoS attack alert', description: 'An attack on chosen domains or hostnames was stopped.', filter_options: [filter('zones', '0-n'), filter('target_hostname', '0-n'), filter('requests_per_second', '0-1')] }],
  'Load Balancing': [{ type: 'load_balancing_health_alert', display_name: 'Pool health alert', description: 'The health of a pool or server changes.', filter_options: [filter('pool_id', '0-n'), filter('new_health', '1-n', each([['Unhealthy', 'Unhealthy'], ['Healthy', 'Healthy']])), filter('event_source', '0-n', each([['pool', 'Pool'], ['origin', 'Server']]))] }],
  Monitors: [{ type: 'custom_analytics', display_name: 'Monitor', description: 'A query of your own finds something.', filter_options: [filter('source', '1-1')] }],
  Pages: [{ type: 'pages_event_alert', display_name: 'Project updates', description: 'A Pages project was deployed, or could not be.', filter_options: [filter('project_id', '1-n'), filter('environment', '1-n', each([['ENVIRONMENT_PRODUCTION', ''], ['ENVIRONMENT_PREVIEW', '']])), filter('event', '1-n', each([['EVENT_DEPLOYMENT_STARTED', ''], ['EVENT_DEPLOYMENT_FAILED', ''], ['EVENT_DEPLOYMENT_SUCCESS', '']]))] }],
  'SSL/TLS': [{ type: 'universal_ssl_event_type', display_name: 'Universal SSL alert', description: 'A certificate is issued, renewed or fails.', filter_options: [] }],
  Tunnel: [{ type: 'tunnel_health_event', display_name: 'Tunnel health alert', description: 'The health of a tunnel changes.', filter_options: [filter('tunnel_id', '0-n'), filter('new_status', '0-n', each([['TUNNEL_STATUS_TYPE_DOWN', ''], ['TUNNEL_STATUS_TYPE_DEGRADED', ''], ['TUNNEL_STATUS_TYPE_HEALTHY', '']])), filter('made_up_new_filter', '0-n')] }],
};
const mail = (title, text) => `<html><head><style>p { color: red }</style></head><body><h1>${title}</h1><p>${text}</p><p>You get this mail because of a notification in your account.<br>Acme Test Lab</p></body></html>`;

/** Notifications: their kinds, what keeps them quiet, tests, and what was sent. */
function alerting({ is, A, q, body, db, ok, fail, hex, daysAgo }) {
  let m;
  const rows = (id) => { const path = `alerting/v3/${id}`; if (!db.products.has(path)) db.products.set(path, structuredClone(SEEDS[{ policies: 'notifications/alerts', history: 'notifications/history' }[id]])); return db.products.get(path); };
  const s = (db.alerting ??= { silences: [{ id: hex('silence old'), policy_id: rows('policies')[2].id, start_time: daysAgo(9), end_time: daysAgo(8) }, { id: hex('silence now'), policy_id: rows('policies')[1].id, start_time: daysAgo(0.1), end_time: daysAgo(-0.4) }] });
  if (is(`GET ${A}/alerting/v3/available_alerts`)) return ok(ALERTS), true;
  if (is(`GET ${A}/alerting/v3/destinations/pagerduty`)) return fail(403, 17103, 'This feature needs a Business plan.'), true;
  if (is(`POST ${A}/alerting/v3/policies`)) {
    const type = Object.values(ALERTS).flat().find((t) => t.type === body.alert_type), missing = type?.filter_options.find((f) => f.Range.startsWith('1') && !body.filters?.[f.Key]?.length);
    if (!type || missing) return fail(400, 17000, type ? `filters.${missing.Key} is required for this alert type` : 'unknown alert type'), true;
    const made = { id: hex(`alert ${rows('policies').length} ${body.name}`), created: daysAgo(0), modified: daysAgo(0), ...body };
    rows('policies').unshift(made);
    return ok({ id: made.id }), true;
  }
  if ((m = is(`POST ${A}/alerting/v3/policies/(\\w+)/test`))) {
    const p = rows('policies').find((r) => r.id === m[2]);
    if (!p) return fail(404, 17001, 'policy not found'), true;
    const to = [...(p.mechanisms.email ?? []).map((e) => [e.id, 'email']), ...(p.mechanisms.webhooks ?? []).map((w) => [w.id, 'webhook'])];
    rows('history').unshift(...to.map(([mechanism, mechanism_type], i) => ({ id: hex(`test ${rows('history').length} ${i}`), name: p.name, alert_type: p.alert_type, description: p.description, mechanism, mechanism_type, sent: daysAgo(0), policy_id: p.id, alert_body: mail('Test', 'This is only a test.') })));
    return ok(null), true;
  }
  if (is(`GET ${A}/alerting/v3/silences`)) return ok(s.silences), true;
  if (is(`POST ${A}/alerting/v3/silences`)) { s.silences.push(...body.map((x, i) => ({ id: hex(`silence ${s.silences.length + i}`), ...x }))); return ok(null), true; }
  if (is(`PUT ${A}/alerting/v3/silences`)) { for (const x of body) Object.assign(s.silences.find((y) => y.id === x.id) ?? {}, x); return ok(s.silences), true; }
  if ((m = is(`DELETE ${A}/alerting/v3/silences/(\\w+)`))) { s.silences = s.silences.filter((x) => x.id !== m[2]); return ok(null), true; }
  if (is(`GET ${A}/alerting/v3/history`)) {
    const per = Number(q.get('per_page') ?? 25), page = Number(q.get('page') ?? 1), hits = rows('history').filter((h) => (!q.get('since') || h.sent >= q.get('since')) && (!q.get('before') || h.sent <= q.get('before')));
    return ok(hits.slice((page - 1) * per, page * per), { page, per_page: per, count: Math.min(per, hits.length), total_count: hits.length }), true;
  }
  return false;
}

const PERSON = { email: 'office@example.com', phone: '+1.2025550178', postal_info: { name: 'Lena Example', organization: 'Acme Test Lab Ltd', address: { street: '12 Garden Road', city: 'Colombo', state: 'Western Province', postal_code: '00300', country_code: 'LK' } } };
const combine = (old, change) => { const out = structuredClone(old); for (const [k, v] of Object.entries(change)) { if (v === null) delete out[k]; else out[k] = v && typeof v === 'object' ? combine(out[k] ?? {}, v) : v; } return out; };

/** Contact data of a domain. A new owner has to be approved, and everything else counts at once. */
function contacts({ is, A, body, db, ok, fail, send, daysAgo }) {
  const one = is(`PATCH ${A}/registrar/registrations/([^/]+)`);
  if (one) {
    const row = db.products.get('registrar/registrations')?.find((r) => r.domain_name === one[2]);
    if (!row) return fail(404, 10404, 'This domain is not registered here.'), true;
    // The registry no longer renews a domain that has expired. The answer has no error, but its state says so.
    const refused = body.auto_renew && ['expired', 'redemption_period', 'pending_delete'].includes(row.status);
    if (!refused) Object.assign(row, body);
    return ok({ state: refused ? 'failed' : 'succeeded', completed: true, created_at: daysAgo(0), updated_at: daysAgo(0), error: refused ? { code: 'registry_refused', message: 'The registry does not renew a domain that has expired.' } : null, links: { self: '' }, context: { domain_name: row.domain_name } }), true;
  }
  const m = is(`(GET|PATCH|POST) ${A}/registrar/registrations/([^/]+)/contacts(/update-status|/update-cancel)?`);
  if (!m) return false;
  const [, method, , name, part] = m, all = (db.registrants ??= {}), domain = (all[name] ??= { contacts: name === 'example.net' ? { registrant: PERSON, technical: { ...PERSON, email: 'ops@example.com', postal_info: { ...PERSON.postal_info, name: 'Omar Example' } } } : { registrant: PERSON, administrator: PERSON, technical: PERSON, billing: PERSON }, change: null });
  if (part === '/update-status') return domain.change ? ok(domain.change) : fail(404, 10404, 'No contact update was found for this domain.'), true;
  if (part === '/update-cancel') { Object.assign(domain.change, { state: 'failed', completed: true, error: { code: 'cor_cancelled', message: 'The Change of Registrant request was cancelled' } }); domain.change.context.cor_status = 'cancelled'; return ok(domain.change), true; }
  if (method === 'GET') return ok({ contacts: domain.contacts }), true;
  const roles = Object.keys(domain.contacts), named = roles.some((r) => body.contacts[r]), next = Object.fromEntries(roles.map((r) => [r, named ? combine(domain.contacts[r], body.contacts[r] ?? {}) : combine(domain.contacts[r], body.contacts)]));
  if (JSON.stringify(next) === JSON.stringify(domain.contacts)) return fail(422, 10422, 'The request makes no changes.'), true;
  const owner = (c) => JSON.stringify([c.registrant.email, c.registrant.postal_info.name, c.registrant.postal_info.organization]), approval = owner(next) !== owner(domain.contacts), to = [...new Set([next.registrant.email, domain.contacts.registrant.email])];
  domain.change = { state: approval ? 'action_required' : 'succeeded', completed: !approval, created_at: daysAgo(0), updated_at: daysAgo(0), error: null, links: { self: '' }, context: { domain_name: name, cor_required: approval, ...(approval && { cor_status: 'pending', confirmation_sent_to: to, cor_expires_at: daysAgo(-7) }) } };
  if (!approval) domain.contacts = next;
  return send(approval ? 202 : 200, { success: true, errors: [], messages: [], result: domain.change }), true;
}

export default async function (ctx) {
  const { is, A, path, body, db, ok, fail, send, hex } = ctx;
  if (path.includes('/registrar/registrations/')) return contacts(ctx);
  if (path.includes('/alerting/v3/') && db.products && path.includes(db.accounts[0].id)) return alerting(ctx);
  let m;
  const web = db.web ?? {};
  if (is('POST /graphql') && /rum\w+Events/.test(body.query)) {
    if (web.rum === 'refused') return send(200, { data: null, errors: [{ message: 'not authorized for that account', path: ['viewer'] }] }), true;
    if (web.rum instanceof RegExp && web.rum.test(body.query)) return send(200, { data: null, errors: [{ message: 'unknown field "groups"', path: ['viewer'] }] }), true;
    return false;
  }
  if (is(`POST ${A}/rum/site_info`)) {
    const zone = body.zone_tag && db.zones.find((z) => z.id === body.zone_tag), key = body.host ?? zone?.name;
    if (!key) return fail(400, 10022, 'Bad request: zone_tag or host is needed.'), true;
    const made = { site_tag: hex(`site ${key}`), site_token: hex(`site token ${key}`), auto_install: !!body.auto_install, created: new Date().toISOString(), snippet: `<script defer src="https://static.example.com/beacon.min.js" data-cf-beacon='{"token": "${hex(`site token ${key}`)}"}'></script>`, rules: zone ? [] : [{ id: hex(`site rule ${key}`), host: key, paths: ['*'], inclusive: true, is_paused: false }], ...(zone ? { ruleset: { id: hex(`site ruleset ${key}`), zone_name: zone.name, zone_tag: zone.id, enabled: true } } : {}) };
    db.products.get('rum/site_info')?.unshift(made);
    return ok(made), true;
  }
  if ((m = is(`PUT ${A}/rum/site_info/(\\w+)`))) {
    const site = db.products.get('rum/site_info')?.find((s) => s.site_tag === m[2]);
    if (!site) return fail(404, 10023, 'site not found'), true;
    if (body.enabled !== undefined && !body.auto_install) return fail(400, 10022, 'enabled can be used only when auto_install is set to true.'), true;
    site.auto_install = !!body.auto_install;
    if (site.ruleset) site.ruleset.enabled = body.enabled ?? true;
    else site.rules = [{ ...site.rules[0], host: body.host }];
    return ok(site), true;
  }
  return false;
}

/** Files that Logpush sent. The job for errors has a key that stopped working two days ago. The first job always had to try again a few hours ago. */
const pushes = (jobs) => () => hours().flatMap(({ t, busy }) => jobs.flatMap(([jobId, size, since]) => {
  const broken = since && Date.now() - t < since * 24 * HOUR, files = Math.max(1, Math.round(60 * Math.min(1, busy + 0.4))), records = Math.round(size * busy), bytes = records * 640, wobble = (jobId === 101 && Math.floor((Date.now() - t) / HOUR) === 5) || roll(`push ${jobId} ${Math.floor(t / HOUR)}`) < 0.05 ? 3 : 0;
  const fact = (success, final, status, error, uploads, share = 1) => ({ t, n: uploads, d: { jobId, success, final, status, error, destinationType: 'R2' }, v: { records: Math.round(records * share), bytes: Math.round(bytes * share), bytesCompressed: Math.round((bytes * share) / 9), uploads, uploadDuration: 0.6 + 0.5 * busy } });
  if (broken) return [fact(0, 0, 403, 'AccessDenied', files * 4, 4), fact(0, 1, 1201, 'FlushMaxLag', files)];
  return [fact(1, 1, 200, '', files), ...(wobble ? [fact(0, 0, 1106, 'Timeout', wobble, wobble / files)] : [])];
}));
const month = (gigabytes) => () => [{ t: Date.now() - 1000, n: 1, d: {}, v: { billableBytes: gigabytes * 1e9 } }];

/** What two routers saw. */
const flows = () => hours().flatMap(({ t, busy }) => [['203.0.113.10', '198.51.100.7', 443, 'TCP', 30], ['203.0.113.10', '192.0.2.91', 443, 'TCP', 14], ['203.0.113.22', '198.51.100.40', 53, 'UDP', 5], ['203.0.113.30', '192.0.2.15', 22, 'TCP', 2], ['203.0.113.22', '192.0.2.15', 0, 'ICMP', 0.3]].map(([destinationAddress, sourceAddress, destinationPort, protocolString, size], i) => {
  const bits = Math.round(size * 1e10 * busy * (0.8 + 0.4 * roll(`flow ${i} ${t}`)));
  return { t, n: 1, d: { destinationAddress, sourceAddress, destinationPort, protocolString, routerAddress: i % 2 ? '192.0.2.2' : '192.0.2.1' }, v: { bits, packets: Math.round(bits / 7200) } };
}));

export function graphql(query, variables, db) {
  const more = answer(query, variables, { logpushHealthAdaptiveGroups: pushes([[101, 52_000]]), logpushInternalUsageAdaptiveGroups: month(31.4), logpushExternalUsageAdaptiveGroups: month(6.2), mnmFlowDataAdaptiveGroups: flows }, variables.account === db.accounts[0].id && !db.quiet)
    ?? answer(query, variables, { logpushHealthAdaptiveGroups: pushes([[201, 21_000], [202, 900, 2]]) }, variables.zone === db.zones[0].id, 'zones');
  if (more) return more;
  return answer(query, variables, { rumPageloadEventsAdaptiveGroups: visits, rumWebVitalsEventsAdaptiveGroups: visits, rumPerformanceEventsAdaptiveGroups: visits }, variables.account === db.accounts[0].id);
}
