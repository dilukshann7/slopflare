// The smaller products of a domain: certificates that wait, custom hostnames, client certificates, origin pulls, advanced TLS,
// DDoS protection, what pages load, Cloud Connector, Markdown for agents, figures of Zaraz, the Google tag gateway and Spectrum.
import { answer, chance, hours } from '../figures.mjs';
import { SEEDS } from '../seeds.mjs';

const HOUR = 3_600_000, DDOS = '4d21379b4f9f4bb088e0729962c8b3cf';
const listed = (db, path, id) => { if (!db.products.has(path)) db.products.set(path, structuredClone(SEEDS[id])); return db.products.get(path); };
const DDOS_RULES = ['HTTP requests causing a high number of origin errors.', 'HTTP requests from known botnet (signature #17).', 'HTTP requests with unusual HTTP headers or URI path (signature #55).', 'HTTP requests trying to impersonate browsers.', 'Requests coming from known bad sources.', 'Adaptive DDoS Protection based on Locations (Available only to Enterprise zones with Advanced DDoS service).'];

/* ---------- Figures ---------- */

const TOOLS = [['Google Analytics 4', 'Pageview', 0.6], ['Google Analytics 4', 'Purchase', 0.05], ['Facebook Pixel', 'Pageview', 0.35]];
const tracks = () => hours().flatMap(({ t, busy }) => [['Pageview', '/', 0.5], ['Pageview', '/pricing', 0.24], ['purchase', '/checkout', 0.04], ['newsletter_sign_up', '/blog', 0.06]].map(([trackName, urlPath, share]) => ({ t, n: Math.max(1, Math.round(900 * busy * share)), v: {}, d: { trackName, urlPath } })));
const triggers = () => hours().flatMap(({ t, busy }) => [['Pageview', 0.74], ['Purchase finished', 0.04]].map(([triggerName, share]) => ({ t, n: Math.max(1, Math.round(900 * busy * share)), v: {}, d: { triggerName } })));
const actions = () => hours().flatMap(({ t, busy }) => TOOLS.map(([toolName, actionName, share]) => ({ t, n: Math.max(1, Math.round(900 * busy * share)), v: {}, d: { toolName, actionName } })));
const fetches = () => hours().flatMap(({ t, busy }, h) => [['https://www.google-analytics.com/g/collect', 204, 0.62], ['https://graph.facebook.com/v19.0/events', h > 9 && h < 15 ? 400 : 200, 0.34]].map(([url, status, share]) => ({ t, n: Math.max(1, Math.round(900 * busy * share)), v: {}, d: { url, status } })));
const markdown = () => hours().slice(0, 170).flatMap(({ t, busy }) => [['https://example.com/docs/getting-started', 'ChatGPT-User/1.0', 0.5], ['https://example.com/pricing', 'Claude-User/1.0', 0.3], ['https://example.com/blog/how-we-moved-our-whole-shop-in-one-weekend', 'PerplexityBot/1.0', 0.2]].map(([pageUrl, userAgent, share]) => {
  const n = Math.max(1, Math.round(26 * busy * share)), failed = chance(`${t} ${pageUrl}`) < 0.05;
  return { t, n, d: { pageUrl, userAgent, outcome: failed ? 'error' : 'full', errorCode: failed ? 'upstream_not_html' : 'none', hostname: 'example.com' }, v: { fullRequests: failed ? 0 : n, partialRequests: 0, failedRequests: failed ? n : 0, estimatedTokensSaved: failed ? 0 : n * 7400 } };
}));

const MINE = /\b(ZarazMonitoring|AgentMarkdown)\(/;
export function graphql(query, variables, db) {
  if (!MINE.test(query)) return undefined;
  return answer(query, variables, { zarazTrackAdaptiveGroups: tracks, zarazTriggersAdaptiveGroups: triggers, zarazActionsAdaptiveGroups: actions, zarazFetchAdaptiveGroups: fetches, markdownForAgentsAdaptiveGroups: markdown }, variables.zone === db.zones[0].id, 'zones');
}

/* ---------- Everything else ---------- */

const start = (db, hex, daysAgo) => (db.zoneExtras ??= {
  total: { enabled: false }, hosts: [{ setting: 'min_tls_version', hostname: 'pay.example.com', value: '1.3', status: 'active' }, { setting: 'min_tls_version', hostname: 'old-scanners.example.com', value: '1.0', status: 'pending_deployment' }, { setting: 'ciphers', hostname: 'pay.example.com', value: ['ECDHE-ECDSA-AES128-GCM-SHA256', 'ECDHE-ECDSA-CHACHA20-POLY1305', 'ECDHE-RSA-AES128-GCM-SHA256', 'ECDHE-RSA-CHACHA20-POLY1305', 'ECDHE-ECDSA-AES256-GCM-SHA384', 'ECDHE-RSA-AES256-GCM-SHA384'], status: 'active' }],
  mtls: ['api.example.com', 'devices.example.com'],
  pulls: { enabled: true, zone: [{ id: 'a1b2c3d4-0000-4000-8000-000000000001', issuer: 'Acme Test Lab Internal CA', status: 'active', expires_on: daysAgo(-200), uploaded_on: daysAgo(160), certificate: 'made-up', private_key: 'made-up' }], host: [{ id: 'a1b2c3d4-0000-4000-8000-000000000002', issuer: 'Acme Test Lab Internal CA', status: 'active', expires_on: daysAgo(-12), uploaded_on: daysAgo(350), certificate: 'made-up' }], pairs: [{ hostname: 'pay.example.com', cert_id: 'a1b2c3d4-0000-4000-8000-000000000002', enabled: true, status: 'active' }, { hostname: 'new.example.com', cert_id: 'a1b2c3d4-0000-4000-8000-000000000002', enabled: true, status: 'pending_deployment' }] },
  ddos: { id: DDOS, name: 'HTTP DDoS Attack Protection ruleset', kind: 'managed', phase: 'ddos_l7', version: '1', rules: DDOS_RULES.map((description, i) => ({ id: hex(`ddos rule ${i}`), description, action: 'ddos_dynamic', enabled: true, categories: [['generic', 'botnets', 'unusual-requests', 'advanced', 'generic', 'adaptive'][i]] })) },
  google: { enabled: false, endpoint: '', measurementId: '', hideOriginalIp: true },
});
const seen = (hex, daysAgo, n, url, bad = false) => ({ id: hex(`connection ${n}`), url, host: new URL(url).hostname, first_seen_at: daysAgo(80 - n * 9), last_seen_at: daysAgo(0.1 * n), added_at: daysAgo(80), first_page_url: 'example.com/checkout', page_urls: ['example.com/checkout', 'example.com/'], url_contains_cdn_cgi_path: false, url_reported_malicious: bad, domain_reported_malicious: bad, malicious_url_categories: bad ? ['Phishing'] : [] });
const cookie = (hex, daysAgo, n, name, extra) => ({ id: hex(`cookie ${n}`), name, host: 'example.com', type: 'first_party', first_seen_at: daysAgo(120), last_seen_at: daysAgo(0.05), page_urls: ['example.com/'], domain_attribute: 'example.com', path_attribute: '/', secure_attribute: true, http_only_attribute: true, same_site_attribute: 'lax', max_age_attribute: 2_592_000, ...extra });

export default async function ({ is, Z, q, path, body, method, db, ok, fail, paged, send, hex, daysAgo }) {
  const s = start(db, hex, daysAgo), done = (value) => { void value; return true; }, first = (id) => id === db.zones[0].id;
  let m;
  if (path === '/graphql' && MINE.test(body?.query ?? '') && db.refuseExtras) return done(send(200, { data: null, errors: [{ message: 'not authorized for that zone', path: ['viewer'], extensions: { code: 'authz' } }] }));

  /* Certificates */
  if ((m = is(`GET ${Z}/ssl/certificate_packs/quota`))) return done(ok({ advanced: { allocated: first(m[1]) ? 10 : 0, used: first(m[1]) ? 3 : 0 } }));
  if ((m = is(`PATCH ${Z}/ssl/(certificate_packs|verification)/([\\w-]+)`))) {
    const pack = listed(db, 'ssl/certificate_packs', 'ssl/edge').find((p) => p.id === m[3]);
    if (!pack) return done(fail(404, 1001, 'certificate pack not found'));
    if (m[2] === 'certificate_packs' && pack.status !== 'validation_timed_out') return done(fail(400, 1002, 'only a pack that timed out can start again'));
    if (pack.status === 'validation_timed_out') pack.status = 'pending_validation';
    return done(ok({ status: pack.status, validation_method: pack.validation_method }));
  }
  if (is(`GET ${Z}/acm/total_tls`)) return done(ok(s.total));
  if (is(`POST ${Z}/acm/total_tls`)) { s.total = body.enabled ? { enabled: true, certificate_authority: body.certificate_authority ?? 'google', validity_period: 90 } : { enabled: false }; return done(ok(s.total)); }
  if ((m = is(`(GET|PATCH) ${Z}/settings/(ciphers|content_converter|redirects_for_ai_training)`))) {
    if (method === 'PATCH') db.settings[m[3]] = body.value;
    const editable = m[3] === 'ciphers' || !db.zones.find((z) => z.id === m[2])?.plan.name.startsWith('Free');
    return done(ok({ id: m[3], value: db.settings[m[3]] ?? (m[3] === 'ciphers' ? [] : m[3] === 'content_converter' && first(m[2]) ? 'on' : 'off'), editable, modified_on: null }));
  }
  if ((m = is(`GET ${Z}/hostnames/settings/(\\w+)`))) return done(paged(first(m[1]) ? s.hosts.filter((h) => h.setting === m[2]).map(({ setting: _, ...h }) => h) : []));
  if ((m = is(`(PUT|DELETE) ${Z}/hostnames/settings/(\\w+)/([^/]+)`))) { const host = decodeURIComponent(m[4]); s.hosts = s.hosts.filter((h) => h.setting !== m[3] || h.hostname !== host); if (method === 'PUT') s.hosts.push({ setting: m[3], hostname: host, value: body.value, status: 'pending_deployment' }); return done(ok({ hostname: host, value: body?.value })); }
  if ((m = is(`GET ${Z}/certificate_authorities/hostname_associations`))) return done(ok({ hostnames: first(m[1]) && s.mtls.length ? s.mtls : null }));
  if (is(`PUT ${Z}/certificate_authorities/hostname_associations`)) { s.mtls = body.hostnames; return done(ok({ hostnames: s.mtls })); }
  const pulls = s.pulls;
  if (is(`GET ${Z}/origin_tls_client_auth/settings`)) return done(ok({ enabled: pulls.enabled }));
  if (is(`PUT ${Z}/origin_tls_client_auth/settings`)) { pulls.enabled = body.enabled; return done(ok(body)); }
  if (is(`GET ${Z}/origin_tls_client_auth/hostnames`)) { const states = (q.get('status') ?? 'active').split(','); return done(paged(pulls.pairs.filter((p) => states.includes('all') || states.includes(p.status)))); }
  if (is(`PUT ${Z}/origin_tls_client_auth/hostnames`)) { for (const c of body.config) { pulls.pairs = pulls.pairs.filter((p) => p.hostname !== c.hostname); if (c.enabled !== null) pulls.pairs.push({ ...c, status: 'pending_deployment' }); } return done(ok(pulls.pairs)); }
  if ((m = is(`(GET|POST) ${Z}/origin_tls_client_auth(/hostnames/certificates)?`))) {
    const list = m[3] ? 'host' : 'zone';
    if (method === 'GET') return done(paged(pulls[list]));
    if (!body.certificate || !body.private_key) return done(fail(400, 1400, 'missing leaf certificate'));
    pulls[list].unshift({ id: `a1b2c3d4-0000-4000-8000-00000000001${pulls[list].length}`, issuer: 'New Test CA', status: 'initializing', expires_on: daysAgo(-365), uploaded_on: daysAgo(0) });
    return done(ok(pulls[list][0]));
  }
  if ((m = is(`DELETE ${Z}/origin_tls_client_auth/(hostnames/certificates/)?([\\w-]+)`))) { const list = m[2] ? 'host' : 'zone'; pulls[list] = pulls[list].filter((c) => c.id !== m[3]); return done(ok({ id: m[3] })); }

  /* Custom hostnames */
  if ((m = is(`GET ${Z}/custom_hostnames/quota`))) return done(ok({ allocated: 100, used: 84, exceeded: false, hard_cap: 50_000 }));
  if ((m = is(`PATCH ${Z}/custom_hostnames/([\\w-]+)`))) {
    const host = listed(db, 'custom_hostnames', 'hostnames/hostnames').find((h) => h.id === m[2]);
    if (!host) return done(fail(404, 1436, 'The custom hostname was not found.'));
    // The settings of the certificate are replaced as a whole.
    if (body.ssl) { if (!body.ssl.method || !body.ssl.type) return done(fail(400, 1407, 'Invalid custom hostname: method and type are required')); host.ssl = { ...host.ssl, wildcard: false, ...body.ssl, settings: body.ssl.settings ?? {} }; }
    const { ssl: _, ...rest } = body;
    return done(ok(Object.assign(host, rest)));
  }

  /* Security */
  if ((m = is(`GET ${Z}/rulesets/${DDOS}`))) return done(ok(s.ddos));
  if ((m = is(`GET ${Z}/page_shield/(connections|cookies)`))) {
    if (db.zones.find((z) => z.id === m[1])?.plan.name.startsWith('Free') || db.refuseExtras) return done(fail(403, 10_403, 'This feature needs a Business plan or higher'));
    return done(paged(m[2] === 'cookies' ? COOKIES(hex, daysAgo) : CONNECTIONS(hex, daysAgo)));
  }
  if ((m = is(`GET ${Z}/page_shield/(scripts|connections|cookies)/(\\w+)`))) {
    const found = (m[2] === 'scripts' ? listed(db, 'page_shield/scripts', 'security/scripts') : m[2] === 'cookies' ? COOKIES(hex, daysAgo) : CONNECTIONS(hex, daysAgo)).find((r) => r.id === m[3]);
    if (!found) return done(fail(404, 1001, 'not found'));
    return done(ok(m[2] === 'scripts' ? { ...found, js_integrity_score: found.url_reported_malicious ? 4 : 88, magecart_score: found.url_reported_malicious ? 3 : 97, malware_score: 91, cryptomining_score: 95, versions: [{ hash: 'a'.repeat(64), fetched_at: daysAgo(2) }, { hash: 'b'.repeat(64), fetched_at: daysAgo(40) }] } : found));
  }

  /* Storage instead of the server */
  if (is(`PUT ${Z}/cloud_connector/rules`)) { if (body.some((r) => !r.expression || !r.provider || !r.parameters?.host)) return done(fail(400, 1001, 'expression, provider and parameters.host are required')); db.products.set('cloud_connector/rules', body.map((r, i) => ({ ...r, id: r.id ?? hex(`connector ${i} ${r.expression}`) }))); return done(ok(db.products.get('cloud_connector/rules'))); }

  /* Google tag gateway */
  if (is(`GET ${Z}/settings/google-tag-gateway/config`)) return done(ok(s.google));
  if (is(`PUT ${Z}/settings/google-tag-gateway/config`)) { if (!body.measurementId || !/^\/[a-z0-9]+$/i.test(body.endpoint)) return done(fail(400, 1001, 'measurementId and endpoint are required')); s.google = { hideOriginalIp: s.google.hideOriginalIp, ...body }; return done(ok(s.google)); }

  /* Spectrum */
  if ((m = is(`GET ${Z}/spectrum/analytics/events/(summary|bytime)`))) {
    const apps = first(m[1]) ? listed(db, 'spectrum/apps', 'hostnames/spectrum') : [], metrics = q.get('metrics').split(',').length;
    if (metrics !== 3) return done(fail(400, 1001, 'metrics are required'));
    if (m[2] === 'summary') return done(ok({ rows: apps.length, data_lag: 3, data: apps.slice(0, 3).flatMap((a, i) => [['connect', 4200 / (i + 1), 0, 0], ['disconnect', 4100 / (i + 1), 3.2e8 / (i + 1), 2.1e9 / (i + 1)], ['originError', i === 2 ? 38 : 0, 0, 0]].map(([event, ...v]) => ({ dimensions: [a.id, event], metrics: v.map(Math.round) }))) }));
    const from = Math.floor(Date.now() / HOUR) * HOUR - 23 * HOUR, wave = (base) => Array.from({ length: 24 }, (_, i) => Math.round(base * (0.6 + 0.4 * Math.sin((i - 4) / 3.8))));
    return done(ok({ rows: 1, data_lag: 3, data: [{ metrics: [wave(480), wave(3.1e7), wave(2.2e8)] }], time_intervals: Array.from({ length: 24 }, (_, i) => [new Date(from + i * HOUR).toISOString(), new Date(from + (i + 1) * HOUR).toISOString()]) }));
  }
  return false;
}
const CONNECTIONS = (hex, daysAgo) => [seen(hex, daysAgo, 1, 'https://api.example.net/v2/collect'), seen(hex, daysAgo, 2, 'wss://chat.example.net/socket'), seen(hex, daysAgo, 3, 'https://pay.evil.example.org/steal', true)];
const COOKIES = (hex, daysAgo) => [cookie(hex, daysAgo, 1, 'session_id', {}), cookie(hex, daysAgo, 2, '_visitor', { type: 'unknown', http_only_attribute: false, same_site_attribute: 'none', max_age_attribute: 31_536_000 }), cookie(hex, daysAgo, 3, 'theme', { secure_attribute: false, http_only_attribute: false, max_age_attribute: undefined })];
