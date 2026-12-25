// Rulesets, Worker routes, page rules, bot settings and security events. Like Cloudflare, a rule is
// replaced as a whole by PATCH, and properties that a rule does not have are refused.
import { createHash } from 'node:crypto';

const id = (name) => createHash('md5').update(`rules ${name}`).digest('hex');
const EDITABLE = ['action', 'action_parameters', 'description', 'enabled', 'expression', 'ratelimit', 'logging', 'ref', 'exposed_credential_check'];
const MANAGED = [['efb7b8c949ac4650a09736fc376e9aee', 'Cloudflare Managed Ruleset'], ['4814384a9e5d4991b9815dcfc25d2f1f', 'Cloudflare OWASP Core Ruleset']];

const SEED = {
  http_request_firewall_custom: [
    { description: 'Let our monitoring through', expression: '(ip.src in {198.51.100.0/24 2001:db8::/32})', action: 'skip', action_parameters: { ruleset: 'current', phases: ['http_ratelimit', 'http_request_firewall_managed'], products: ['bic'] }, logging: { enabled: false } },
    { description: 'Challenge logins from outside', expression: '(http.request.uri.path eq "/login" and not ip.src.country in {"LK"})', action: 'managed_challenge' },
    { description: 'Block scanners', expression: '(http.user_agent contains "sqlmap") or (http.user_agent contains "nikto") or (starts_with(http.request.uri.path, "/wp-") and not cf.client.bot)', action: 'block', action_parameters: { response: { status_code: 403, content: 'Not here.', content_type: 'text/plain' } } },
    { description: 'Block risky uploads', expression: '(lower(http.request.uri.path) contains "/upload" and cf.waf.score lt 20)', action: 'block', enabled: false },
  ],
  http_ratelimit: [{ description: 'Slow down password guessing', expression: '(http.request.uri.path eq "/login" and http.request.method eq "POST")', action: 'block', ratelimit: { characteristics: ['cf.colo.id', 'ip.src'], period: 10, requests_per_period: 5, mitigation_timeout: 60, counting_expression: 'http.response.code eq 401' } }],
  http_request_dynamic_redirect: [
    { description: 'Old shop', expression: '(http.request.uri.path eq "/shop")', action: 'redirect', action_parameters: { from_value: { status_code: 301, target_url: { value: 'https://store.example.com' }, preserve_query_string: true } } },
    { description: 'Everything on www', expression: '(http.host eq "example.com")', action: 'redirect', action_parameters: { from_value: { status_code: 302, target_url: { expression: 'concat("https://www.example.com", http.request.uri.path)' } } } },
  ],
  http_request_cache_settings: [
    { description: 'Keep pictures for a day', expression: '(http.request.uri.path.extension in {"jpg" "png" "webp"})', action: 'set_cache_settings', action_parameters: { cache: true, edge_ttl: { mode: 'override_origin', default: 86_400, status_code_ttl: [{ status_code: 404, value: 60 }] }, cache_key: { ignore_query_strings_order: true } } },
    { description: 'Never cache the account pages', expression: '(starts_with(http.request.uri.path, "/account"))', action: 'set_cache_settings', action_parameters: { cache: false } },
  ],
  http_request_transform: [{ description: 'Short address for the guide', expression: '(http.request.uri.path eq "/guide")', action: 'rewrite', action_parameters: { uri: { path: { value: '/docs/start' }, query: { value: '' } } } }],
  http_request_late_transform: [{ description: 'Tell the server where visitors are', expression: 'true', action: 'rewrite', action_parameters: { headers: { 'X-Country': { operation: 'set', expression: 'ip.src.country' }, 'X-Powered-By': { operation: 'remove' } } } }],
  http_response_headers_transform: [{ description: 'No framing', expression: 'true', action: 'rewrite', action_parameters: { headers: { 'X-Frame-Options': { operation: 'set', value: 'DENY' } } } }],
  http_request_origin: [{ description: 'New API server', expression: '(starts_with(http.request.uri.path, "/api/"))', action: 'route', action_parameters: { origin: { port: 8443 } } }],
  http_config_settings: [{ description: 'Protect the sign-in page', expression: '(http.request.uri.path eq "/login")', action: 'set_config', action_parameters: { security_level: 'under_attack', rocket_loader: false } }],
};

const make = (phase, rules) => ({ id: id(phase), name: 'default', kind: 'zone', phase, version: '1', rules: rules.map((r, i) => ({ id: id(`${phase} ${i}`), version: '1', last_updated: '2026-12-01T10:00:00Z', enabled: true, ref: id(`${phase} ${i}`), ...structuredClone(r) })) });
function store(db) {
  db.rules ??= new Map(Object.entries(SEED).map(([phase, rules]) => [`${db.zones[0].id} ${phase}`, make(phase, rules)]));
  db.bots ??= { fight_mode: false, enable_js: true, sbfm_definitely_automated: 'managed_challenge', sbfm_likely_automated: 'allow', sbfm_verified_bots: 'allow', sbfm_static_resource_protection: false, optimize_wordpress: false, ai_bots_protection: 'block', ai_training: 'block', ai_search: 'disabled', ai_user: 'disabled', crawler_protection: 'disabled', is_robots_txt_managed: true, using_latest_model: true };
  db.pagerules[0].modified_on ??= '2026-11-02T08:00:00Z';
  return db;
}

/** What Cloudflare would answer to a rule that it does not accept. */
function problem(rule) {
  const extra = Object.keys(rule).find((k) => !EDITABLE.includes(k));
  if (extra) return `unknown field "${extra}"`;
  if (!rule.action || !rule.expression) return 'a rule needs an action and an expression';
  const { edge_ttl, browser_ttl } = rule.action_parameters ?? {};
  for (const ttl of [edge_ttl, browser_ttl]) if (ttl && (!ttl.mode || (ttl.mode === 'override_origin') !== (ttl.default !== undefined))) return 'the mode and the default of a TTL do not fit together';
  if (rule.ratelimit && rule.action !== 'block' && rule.ratelimit.mitigation_timeout) return 'mitigation_timeout must be 0 for challenges';
  if (rule.logging && rule.action !== 'skip') return 'logging is only available for skip rules';
  return null;
}

export default async function ({ is, Z, body, db, ok, fail }) {
  store(db);
  let m;
  const key = (zone, phase) => `${zone} ${phase}`;
  const find = (zone, ruleset) => [...db.rules].find(([k, r]) => k.startsWith(zone) && r.id === ruleset)?.[1];
  const added = (rule) => ({ id: id(`new ${Math.random()}`), version: '1', last_updated: new Date().toISOString(), enabled: true, ...rule });
  const bad = (rules) => { const text = rules.map(problem).find(Boolean); if (text) fail(400, 20_127, text); return !!text; };

  // Tests set `db.refuseRules` to see what a token without the permission gets.
  if (db.refuseRules && is(`\\w+ ${Z}/(rulesets|bot_management|pagerules).*`)) return fail(403, 10_000, 'Authentication error'), true;
  if ((m = is(`GET ${Z}/rulesets`))) return ok([...(db.zones.find((z) => z.id === m[1])?.plan.name === 'Free Website' ? [] : MANAGED).map(([rid, name]) => ({ id: rid, name, kind: 'managed', phase: 'http_request_firewall_managed', version: '40' })), ...[...db.rules].filter(([k]) => k.startsWith(m[1])).map(([, { rules: _r, ...r }]) => r)]), true;
  if ((m = is(`GET ${Z}/rulesets/phases/(\\w+)/entrypoint`))) {
    const set = db.rules.get(key(m[1], m[2]));
    return set ? ok(set) : fail(404, 10_003, 'could not find entrypoint ruleset in the given phase'), true;
  }
  if ((m = is(`PUT ${Z}/rulesets/phases/(\\w+)/entrypoint`))) {
    if (bad(body.rules)) return true;
    const set = { ...make(m[2], []), rules: body.rules.map(added) };
    db.rules.set(key(m[1], m[2]), set);
    return ok(set), true;
  }
  if ((m = is(`POST ${Z}/rulesets/(\\w+)/rules`))) {
    const set = find(m[1], m[2]);
    if (!set) return fail(404, 10_003, 'could not find ruleset'), true;
    if (bad([body])) return true;
    set.rules.push(added(body));
    return ok(set), true;
  }
  if ((m = is(`(PATCH|DELETE) ${Z}/rulesets/(\\w+)/rules/(\\w+)`))) {
    const set = find(m[2], m[3]), at = set?.rules.findIndex((r) => r.id === m[4]) ?? -1;
    if (at < 0) return fail(404, 10_004, 'could not find rule'), true;
    const [old] = set.rules.splice(at, 1);
    if (m[1] === 'DELETE') return ok(set), true;
    const { position, ...change } = body;
    const next = Object.keys(change).length ? { id: old.id, version: String(Number(old.version) + 1), last_updated: new Date().toISOString(), enabled: true, ...change } : old;
    if (Object.keys(change).length && bad([change])) { set.rules.splice(at, 0, old); return true; }
    const place = position?.before !== undefined ? set.rules.findIndex((r) => r.id === position.before) : position?.after !== undefined ? set.rules.findIndex((r) => r.id === position.after) + 1 : at;
    set.rules.splice(place, 0, next);
    return ok(set), true;
  }

  if (is(`GET ${Z}/bot_management`)) return ok(db.bots), true;
  if (is(`PUT ${Z}/bot_management`)) {
    if ('using_latest_model' in body) return fail(400, 1002, 'using_latest_model is read only'), true;
    db.bots = { ...body, ...(body.ai_training ? { ai_bots_protection: body.ai_training } : {}), using_latest_model: true };
    return ok(db.bots), true;
  }

  if ((m = is(`(PUT|DELETE) ${Z}/workers/routes/(\\w+)`))) {
    const at = db.routes.findIndex((r) => r.id === m[3]);
    if (at < 0) return fail(404, 10_020, 'workers.api.error.route_not_found'), true;
    const [old] = db.routes.splice(at, 1);
    if (m[1] === 'PUT') db.routes.splice(at, 0, { id: old.id, ...body });
    return ok({ id: old.id }), true;
  }

  if (is(`GET ${Z}/pagerules/settings`)) return ok(['always_use_https', 'browser_cache_ttl', 'browser_check', 'cache_level', 'disable_performance', 'disable_security', 'edge_cache_ttl', 'email_obfuscation', 'forwarding_url', 'rocket_loader', 'security_level', 'ssl'].map((x) => ({ id: x, properties: [] }))), true;
  if (is(`GET ${Z}/pagerules`)) return ok([...db.pagerules].sort((a, b) => b.priority - a.priority)), true;
  if (is(`POST ${Z}/pagerules`)) {
    if (!body.targets?.length || !body.actions?.length) return fail(400, 1004, 'Page Rule validation failed'), true;
    const rule = { id: id(`page ${Math.random()}`), status: 'disabled', priority: 1, modified_on: new Date().toISOString(), ...body };
    db.pagerules.push(rule);
    return ok(rule), true;
  }
  if ((m = is(`(GET|PATCH|DELETE) ${Z}/pagerules/(\\w+)`))) {
    const rule = db.pagerules.find((r) => r.id === m[3]);
    if (!rule) return fail(404, 1002, 'Invalid Page Rule identifier'), true;
    if (m[1] === 'DELETE') db.pagerules = db.pagerules.filter((r) => r !== rule);
    if (m[1] === 'PATCH') Object.assign(rule, body, { modified_on: new Date().toISOString() });
    return ok(m[1] === 'DELETE' ? { id: rule.id } : rule), true;
  }
  return false;
}

const AGENTS = ['Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36', 'sqlmap/1.8.4#stable (https://sqlmap.org)', 'python-requests/2.32.3', 'curl/8.11.0', ''];
const EVENTS = [
  ['block', 'firewallCustom', '/wp-login.php', 'RU', '203.0.113.66', 64_500, 1], ['managed_challenge', 'firewallCustom', '/login', 'US', '198.51.100.23', 64_501, 0], ['block', 'rateLimit', '/login', 'BR', '203.0.113.140', 64_502, 2],
  ['block', 'firewallManaged', '/search', 'CN', '2001:db8:20::9c1', 64_503, 1], ['challenge_solved', 'firewallCustom', '/login', 'US', '198.51.100.23', 64_501, 0], ['skip', 'firewallCustom', '/health', 'LK', '198.51.100.200', 64_510, 3],
  ['block', 'firewallCustom', '/wp-admin/setup-config.php', 'RU', '203.0.113.66', 64_500, 1], ['managed_challenge', 'botFight', '/products/very/long/path/with/many/parts/that/does/not/fit/on/one/line.html', 'DE', '192.0.2.77', 64_504, 2], ['block', 'uaBlock', '/', 'T1', '192.0.2.5', 64_505, 4],
];
/** Tests set `db.events` to 'none' or to a number of events. */
export function graphql(query, v, db) {
  if (!query.includes('firewallEventsAdaptive')) return undefined;
  const total = db.events === 'none' || v.zone !== db.zones[0].id ? 0 : Math.min(db.events ?? 164, Number(/limit: (\d+)/.exec(query)[1]));
  const events = Array.from({ length: total }, (_, i) => {
    const [action, source, clientRequestPath, clientCountryName, clientIP, clientAsn, agent] = EVENTS[(i * i + (i >> 2)) % EVENTS.length];
    return { action, source, clientRequestPath, clientCountryName, clientIP, clientAsn: String(clientAsn), clientRequestHTTPHost: 'example.com', clientRequestQuery: i % 4 ? '' : '?id=1%27%20OR%201=1', userAgent: AGENTS[agent], datetime: new Date(Date.now() - 40_000 - i * 520_000 * (164 / Math.max(total, 164))).toISOString().replace(/\.\d+/, '') };
  });
  return { viewer: { zones: [{ events }] } };
}
