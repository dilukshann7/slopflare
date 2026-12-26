// Applications, policies, groups, people and seats of Zero Trust Access, their log and figures, and what Gateway saw. All of it is made up.
// A test can set db.refuseAccess to an expression for paths, or for the text of GraphQL queries, that the token may not use.
import { answer, chance, hours } from '../figures.mjs';
import { SEEDS } from '../seeds.mjs';

const HOUR = 3_600_000;
const FIRST = 'Lena Omar Priya Jonas Mei Tomas Aisha Lucas Hanna Ravi Sofia Emil Yuki Nadia Peter Clara Amir Elsa Diego Ruth Kofi Marta Ivan Leila Hugo Nina Samuel Farah Oscar Dana'.split(' ');
const COUNTRIES = ['LK', 'LK', 'LK', 'DE', 'DE', 'US', 'GB', 'SG', 'IN', 'NL'];

function setup(db, hex, daysAgo) {
  if (db.accessApps) return db.accessApps;
  const store = db.products, uuid = (seed) => hex(seed).replace(/^(.{8})(.{4}).(.{3}).(.{3})(.{12}).*$/, '$1-$2-4$3-8$4-$5');
  const rows = (path, seeds) => { if (!store.has(path)) store.set(path, structuredClone(seeds)); return store.get(path); };
  const apps = rows('access/apps', SEEDS['access/apps']), policies = rows('access/policies', SEEDS['access/policies']), groups = rows('access/groups', SEEDS['access/groups']), users = rows('access/users', SEEDS['access/users']), logins = rows('access/identity_providers', SEEDS['access/login-methods']);
  const [staff, contractors] = policies, dated = (made, changed) => ({ created_at: daysAgo(made), updated_at: daysAgo(changed) });
  const web = { session_duration: '24h', app_launcher_visible: true, allowed_idps: [], tags: [], auto_redirect_to_identity: false };
  apps.push(
    { id: uuid('app tickets'), aud: hex('aud tickets') + hex('aud2 tickets'), name: 'Ticket system', type: 'saas', app_launcher_visible: false, allowed_idps: [], tags: ['Engineering'], auto_redirect_to_identity: false, saas_app: { auth_type: 'oidc', client_id: hex('client tickets') + hex('client2 tickets'), redirect_uris: ['https://tickets.example.net/oauth/callback'], grant_types: ['authorization_code'], scopes: ['openid', 'email', 'profile', 'groups'], public_key: 'made-up-key' }, policies: [{ ...staff, precedence: 1 }], ...dated(70, 21) },
    { id: uuid('app build'), aud: hex('aud build') + hex('aud2 build'), name: 'Build server', type: 'ssh', domain: 'ssh.example.com', destinations: [{ type: 'public', uri: 'ssh.example.com' }], self_hosted_domains: ['ssh.example.com'], ...web, session_duration: '6h', policies: [{ ...contractors, precedence: 1 }], ...dated(40, 3) },
    { id: uuid('app servers'), aud: hex('aud servers') + hex('aud2 servers'), name: 'Production servers', type: 'infrastructure', session_duration: '24h', target_criteria: [{ port: 22, protocol: 'SSH', include: { target_attributes: { hostname: ['production-database'] } } }], policies: [{ id: uuid('policy servers'), name: 'On-call engineers', decision: 'allow', include: [{ group: { id: groups[1].id } }], exclude: [], require: [], reusable: false, precedence: 1, connection_rules: { ssh: { usernames: ['ubuntu', 'postgres'], allow_email_alias: false } }, ...dated(30, 6) }], ...dated(30, 6) },
    { id: uuid('app status'), aud: hex('aud status') + hex('aud2 status'), name: 'Status page', type: 'self_hosted', domain: 'status.example.com', destinations: [{ type: 'public', uri: 'status.example.com' }], self_hosted_domains: ['status.example.com'], ...web, app_launcher_visible: false, policies: [{ id: uuid('policy status'), name: 'Everyone', decision: 'bypass', include: [{ everyone: {} }], exclude: [], require: [], reusable: false, precedence: 1, ...dated(12, 12) }], ...dated(12, 12) },
  );
  users.push(...FIRST.flatMap((name, i) => {
    const guest = i % 7 === 6, email = `${name.toLowerCase()}@${guest ? 'example.net' : 'example.com'}`, days = i % 5 === 4 ? 40 + i * 6 : i * 0.7 + 0.2;
    return [{ id: uuid(`user ${email}`), uid: uuid(`uid ${email}`), email, name: `${name} Example`, access_seat: true, gateway_seat: i % 3 === 0, active_device_count: i % 3 === 0 ? 1 + (i % 2) : 0, last_successful_login: daysAgo(days), ...dated(300 - i * 4, 2) }];
  }));
  for (const u of users) u.seat_uid ??= uuid(`seat ${u.email}`);

  // The log and the figures come from the same attempts. The seeds stay at the top.
  const open = apps.filter((a) => a.type !== 'bookmark' && a.type !== 'app_launcher'), attempts = [], staffed = users.filter((u) => u.email.endsWith('@example.com') && u.last_successful_login);
  for (const { t, busy } of hours()) {
    for (let i = 0; i < Math.round(busy * 9); i++) {
      const seed = `${Math.floor(t / HOUR)} ${i}`, app = open[Math.floor(chance(`app ${seed}`) ** 1.6 * open.length)], bad = chance(`bad ${seed}`) < 0.07, who = bad && chance(`who ${seed}`) < 0.6 ? users.find((u) => u.email === 'sam@example.net') : staffed[Math.floor(chance(`user ${seed}`) ** 1.4 * staffed.length)];
      const program = !bad && app.policies?.some((p) => p.decision === 'non_identity') && chance(`program ${seed}`) < 0.5, at = t - Math.floor(chance(`minute ${seed}`) * 0.6 * HOUR), policy = app.policies?.find((p) => (program ? p.decision === 'non_identity' : p.decision === 'allow'));
      if (!policy && !bad) continue;
      const country = bad && chance(`far ${seed}`) < 0.5 ? 'BR' : COUNTRIES[Math.floor(chance(`country ${who.email}`) * COUNTRIES.length)];
      attempts.push({ ray_id: hex(`attempt ${seed}`).slice(0, 16), action: chance(`sso ${seed}`) < 0.4 ? 'sso' : 'login', allowed: !bad, app_uid: app.id, app_name: app.name, app_domain: app.domain ?? app.name, app_type: app.type, connection: program ? 'nonidentity' : chance(`idp ${who.email}`) < 0.75 ? 'google-apps' : 'onetimepin', country: country.toLowerCase(), created_at: new Date(at).toISOString(), ip_address: `198.51.100.${1 + Math.floor(chance(`ip ${who.email}`) * 250)}`, user_email: program ? '' : who.email, uid: program ? '' : who.uid, policy: bad ? '' : policy.id });
    }
  }
  attempts.sort((a, b) => b.created_at.localeCompare(a.created_at));
  // What Access knows about portals and servers of parts/mcp.mjs. They come last, so that the attempts above stay as they are.
  const mcp = (name, more) => ({ id: uuid(`app mcp ${name}`), aud: hex(`aud mcp ${name}`) + hex(`aud2 mcp ${name}`), name, session_duration: '24h', allowed_idps: [], tags: [], auto_redirect_to_identity: false, policies: [{ ...staff, precedence: 1 }], ...dated(80, 4), ...more });
  apps.push(
    mcp('Engineering', { type: 'mcp_portal', domain: 'mcp.example.com', destinations: [{ type: 'public', uri: 'mcp.example.com' }] }),
    ...[['docs', 'Product documentation'], ['tracker', 'Issue tracker'], ['warehouse', 'Data warehouse']].map(([id, name]) => mcp(name, { type: 'mcp', destinations: [{ type: 'via_mcp_server_portal', mcp_server_id: id }] })),
  );
  const passkeys = { [users[0].id]: [{ id: 'made-up-passkey-1', name: 'Laptop', created_at: daysAgo(88), last_used_at: daysAgo(0.1) }, { id: 'made-up-passkey-2', name: 'Old phone', created_at: daysAgo(400), last_used_at: daysAgo(210) }] };
  return (db.accessApps = { apps, policies, groups, users, logins, attempts, passkeys, tests: {}, made: 0, authorities: {}, uuid });
}

/** Whether somebody matches a rule, as far as the made-up people have what it asks for. */
function matches(rule, user, s) {
  const [[kind, v]] = Object.entries(rule);
  if (kind === 'everyone') return true;
  if (kind === 'email') return user.email === v.email;
  if (kind === 'email_domain') return user.email.endsWith(`@${v.domain.replace(/^@/, '')}`);
  if (kind === 'group') { const g = s.groups.find((x) => x.id === v.id); return !!g && passes(g, user, s); }
  if (kind === 'geo') return v.country_code === COUNTRIES[Math.floor(chance(`country ${user.email}`) * COUNTRIES.length)];
  if (kind === 'login_method') return s.logins.find((l) => l.id === v.id)?.type === (chance(`idp ${user.email}`) < 0.75 ? 'google-apps' : 'onetimepin');
  return false;
}
const passes = (p, user, s) => (p.include ?? []).some((r) => matches(r, user, s)) && (p.require ?? []).every((r) => matches(r, user, s)) && !(p.exclude ?? []).some((r) => matches(r, user, s));

export default async function (ctx) {
  const { is, A, path, q, body, method, db, ok, fail, paged, send, hex, daysAgo } = ctx;
  if (path === '/graphql' && /accessLoginRequests|ZeroTrustTraffic/.test(body?.query ?? '')) {
    if (db.refuseAccess?.test(body.query)) return send(200, { data: null, errors: [{ message: 'not authorized for that account' }] }), true;
    setup(db, hex, daysAgo);
    return false;
  }
  if (!/\/access\/|\/devices\/registrations/.test(path) || db.ai?.zeroTrust === false || !db.products) return false;
  if (db.refuseAccess?.test(path)) return fail(403, 10000, 'Authentication error'), true;
  const s = setup(db, hex, daysAgo), now = () => new Date().toISOString(), yes = (value, info) => (ok(value, info), true), no = (status, code, message) => (fail(status, code, `access.api.error.${message}`), true);
  const newId = (what) => s.uuid(`${what} new ${++s.made}`);
  let m;
  const uses = (id) => s.apps.filter((a) => a.policies?.some((p) => p.id === id));
  // Cloudflare does not take null for a value that is not there.
  if (['POST', 'PUT', 'PATCH'].includes(method) && body && !Array.isArray(body) && /\/access\/(apps|policies|groups)/.test(path) && Object.values(body).includes(null)) return no(400, 12130, 'invalid_request: null is not allowed');

  /* ---------- Applications ---------- */
  /** References become the shared policies, and whole policies get an ID. */
  const resolve = (list, app) => list.map((p, i) => (Object.keys(p).every((k) => ['id', 'precedence', 'account_id'].includes(k)) ? { ...(s.policies.find((x) => x.id === p.id) ?? app?.policies?.find((x) => x.id === p.id)), precedence: p.precedence ?? i + 1 } : { ...p, id: p.id ?? newId('policy'), reusable: false, precedence: p.precedence ?? i + 1, created_at: now(), updated_at: now() }));
  const wrong = (b) => (b.auto_redirect_to_identity && b.allowed_idps?.length !== 1 && b.type !== 'app_launcher' ? 'invalid_request: auto_redirect_to_identity needs exactly one identity provider' : b.options_preflight_bypass && b.cors_headers ? 'invalid_request: options_preflight_bypass cannot be used with cors_headers' : (b.policies ?? []).some((p) => p.id && !s.policies.some((x) => x.id === p.id) && !s.apps.some((a) => a.policies?.some((x) => x.id === p.id))) ? 'invalid_request: policy not found' : undefined);
  if (is(`GET ${A}/access/apps`)) return paged(s.apps), true;
  if (is(`POST ${A}/access/apps`)) {
    if (wrong(body)) return no(400, 12130, wrong(body));
    const id = newId('app'), saas = body.saas_app && (body.saas_app.auth_type === 'oidc' ? { client_id: hex(`client ${id}`) + hex(id), client_secret: 'made-up-client-secret-shown-once' } : { sso_endpoint: `https://acme-lab.cloudflareaccess.com/cdn-cgi/access/sso/saml/${hex(id)}`, idp_entity_id: 'https://acme-lab.cloudflareaccess.com', public_key: 'made-up-public-key' });
    const made = { id, aud: hex(id) + hex(`2 ${id}`), ...structuredClone(body), ...(saas ? { saas_app: { ...body.saas_app, ...saas } } : {}), policies: resolve(body.policies ?? []), created_at: now(), updated_at: now() };
    s.apps.unshift(saas?.client_secret ? { ...made, saas_app: { ...made.saas_app, client_secret: undefined } } : made);
    return yes(made);
  }
  if ((m = is(`(GET|PUT|DELETE) ${A}/access/apps/([\\w-]{36})`))) {
    const at = s.apps.findIndex((a) => a.id === m[3]), app = s.apps[at];
    if (!app) return no(404, 12106, 'unknown_application');
    if (m[1] === 'GET') return yes(app);
    if (m[1] === 'DELETE') { s.apps.splice(at, 1); return yes({ id: app.id }); }
    if (wrong(body)) return no(400, 12130, wrong(body));
    // Cloudflare keeps the policies of an application that an update does not mention.
    s.apps[at] = { ...structuredClone(body), id: app.id, aud: app.aud, created_at: app.created_at, updated_at: now(), policies: body.policies ? resolve(body.policies, app) : app.policies };
    return yes(s.apps[at]);
  }
  if ((m = is(`POST ${A}/access/apps/([\\w-]+)/revoke_tokens`))) return send(202, { success: true, errors: [], messages: [], result: null }), true;
  if ((m = is(`(GET|POST) ${A}/access/(gateway_ca|apps/([\\w-]+)/ca)`))) {
    const key = m[3];
    if (m[1] === 'POST') s.authorities[key] = { id: hex(key), public_key: `ecdsa-sha2-nistp256 MADEUPKEY${hex(key).toUpperCase()}${hex(`2 ${key}`).toUpperCase()}= open-ssh-ca@cloudflareaccess.org` };
    return s.authorities[key] ? yes(s.authorities[key]) : no(404, 12112, 'gateway_ca_not_found');
  }
  if ((m = is(`(GET|PUT|DELETE) ${A}/access/apps/([\\w-]+)/policies/([\\w-]+)`))) {
    const app = s.apps.find((a) => a.id === m[3]), at = app?.policies?.findIndex((p) => p.id === m[4]) ?? -1, old = app?.policies?.[at];
    if (!old) return no(404, 12109, 'policy_not_found');
    if (m[1] === 'GET') return yes(old);
    if (m[1] === 'DELETE') { app.policies.splice(at, 1); return yes({ id: old.id }); }
    app.policies[at] = { precedence: old.precedence, ...structuredClone(body), id: old.id, reusable: old.reusable, created_at: old.created_at, updated_at: now() };
    return yes(app.policies[at]);
  }
  if ((m = is(`POST ${A}/access/apps/([\\w-]+)/policies`))) {
    const app = s.apps.find((a) => a.id === m[2]);
    if (!app) return no(404, 12106, 'unknown_application');
    const [made] = resolve([{ precedence: (app.policies?.length ?? 0) + 1, ...body }]);
    (app.policies ??= []).push(made);
    return yes(made);
  }
  if ((m = is(`PUT ${A}/access/apps/([\\w-]+)/policies/([\\w-]+)/make_reusable`))) {
    const p = s.apps.find((a) => a.id === m[2])?.policies?.find((x) => x.id === m[3]);
    if (!p) return no(404, 12109, 'policy_not_found');
    p.reusable = true;
    const { precedence: _place, ...shared } = p;
    s.policies.unshift({ ...shared, app_count: 1 });
    return yes(shared);
  }

  /* ---------- Policies and groups ---------- */
  const counted = (p) => ({ ...p, app_count: uses(p.id).length });
  if (is(`GET ${A}/access/policies`)) return paged(s.policies.map(counted)), true;
  if (is(`POST ${A}/access/policies`)) { const made = { ...structuredClone(body), id: newId('policy'), reusable: true, created_at: now(), updated_at: now() }; s.policies.unshift(made); return yes(counted(made)); }
  if ((m = is(`GET ${A}/access/policies/([\\w-]+)/usage`))) { const page = Number(q.get('page') ?? 1), size = Number(q.get('per_page') ?? 100); return yes({ apps: uses(m[2]).slice((page - 1) * size, page * size).map(({ id, name }) => ({ id, name })), cross_account: [] }, { page, per_page: size, total_count: uses(m[2]).length }); }
  if ((m = is(`(GET|PUT|DELETE) ${A}/access/(policies|groups)/([\\w-]+)`))) {
    const list = s[m[3]], at = list.findIndex((p) => p.id === m[4]), old = list[at];
    if (!old) return no(404, 12109, `${m[3] === 'groups' ? 'group' : 'policy'}_not_found`);
    if (m[1] === 'GET') return yes(m[3] === 'policies' ? counted(old) : old);
    if (m[1] === 'DELETE') { if (m[3] === 'policies' && uses(old.id).length) return no(400, 12130, 'invalid_request: policy is in use'); list.splice(at, 1); return yes({ id: old.id }); }
    list[at] = { ...structuredClone(body), id: old.id, ...(m[3] === 'policies' ? { reusable: true } : { is_default: body.is_default ? old.is_default : [] }), created_at: old.created_at, updated_at: now() };
    // An application answers with the policies as they are now.
    for (const app of s.apps) for (const p of app.policies ?? []) if (p.id === old.id) { const { precedence } = p; for (const k of Object.keys(p)) delete p[k]; Object.assign(p, structuredClone(list[at]), { precedence }); }
    return yes(m[3] === 'policies' ? counted(list[at]) : list[at]);
  }
  if (is(`POST ${A}/access/groups`)) { const made = { is_default: [], ...structuredClone(body), id: newId('group'), created_at: now(), updated_at: now() }; s.groups.unshift(made); return yes(made); }

  /* ---------- Trying policies ---------- */
  if (is(`POST ${A}/access/policy-tests`)) {
    const list = body.policies.map((p) => (typeof p === 'string' ? s.policies.find((x) => x.id === p) : p)), people = s.users.filter((u) => u.last_successful_login), id = hex(`test ${++s.made}`) + hex('test');
    if (!list.length || list.includes(undefined)) return no(400, 12130, 'invalid_request: policies');
    const result = (u) => { for (const p of list.filter((x) => x.decision !== 'non_identity')) if (passes(p, u, s)) return p.decision === 'deny' ? 'blocked' : 'approved'; return 'blocked'; };
    s.tests[id] = { asked: 0, users: people.map(({ id: user, email, name }) => ({ id: user, email, name, status: result({ email }) })) };
    return yes({ id, status: 'success' });
  }
  if ((m = is(`GET ${A}/access/policy-tests/(\\w+)`))) {
    const t = s.tests[m[2]], done = ++t.asked > 1, n = t.users.length, of = (status) => t.users.filter((u) => u.status === status).length, all = done ? 1 : 0.4;
    return yes({ id: m[2], status: done ? 'complete' : 'processing', total_users: n, percent_users_processed: all * 100, users_approved: Math.round(of('approved') * all), users_blocked: Math.round(of('blocked') * all), users_errored: 0, percent_approved: Math.round((of('approved') / n) * 100), percent_blocked: Math.round((of('blocked') / n) * 100), percent_errored: 0 });
  }
  if ((m = is(`GET ${A}/access/policy-tests/(\\w+)/users`))) return paged(s.tests[m[2]].users.filter((u) => !q.get('status') || u.status === { success: 'approved', fail: 'blocked', error: 'error' }[q.get('status')])), true;

  /* ---------- People ---------- */
  if (is(`GET ${A}/access/users`)) return paged(s.users), true;
  if (is(`PATCH ${A}/access/seats`)) {
    if (!Array.isArray(body) || body.some((b) => !b.seat_uid)) return no(400, 12130, 'invalid_request: seat_uid is required');
    for (const b of body) { const u = s.users.find((x) => x.seat_uid === b.seat_uid); if (u) Object.assign(u, { access_seat: b.access_seat, gateway_seat: b.gateway_seat, active_device_count: b.gateway_seat ? u.active_device_count : 0 }); }
    return yes(body.map((b) => ({ ...b, updated_at: now() })));
  }
  if ((m = is(`GET ${A}/access/users/([\\w-]+)/last_seen_identity`))) {
    const u = s.users.find((x) => x.id === m[2]);
    if (!u?.last_successful_login) return yes(null);
    const company = u.email.endsWith('@example.com');
    return yes({ email: u.email, user_uuid: u.uid, ip: '203.0.113.7', iat: Math.floor(Date.parse(u.last_successful_login) / 1000), geo: { country: 'LK' }, idp: { id: s.logins[1].id, type: company ? 'google-apps' : 'onetimepin' }, is_warp: !!u.gateway_seat, is_gateway: !!u.gateway_seat, groups: company ? [{ id: '1', name: 'Everybody' }, { id: '2', name: 'Engineering' }, { id: '3', name: 'People who may deploy to production in the evening' }] : [], passkeys: s.passkeys[u.id] ?? [] });
  }
  if ((m = is(`DELETE ${A}/access/users/([\\w-]+)/passkeys/([\\w-]+)`))) { s.passkeys[m[2]] = (s.passkeys[m[2]] ?? []).filter((p) => p.id !== m[3]); return yes(null); }
  if (is(`GET ${A}/devices/registrations`) && q.get('user.id')) {
    const u = s.users.find((x) => x.id === q.get('user.id')), first = u?.name?.split(' ')[0] || 'Work';
    return yes(Array.from({ length: u?.active_device_count ?? 0 }, (_, i) => ({ id: s.uuid(`registration ${u.email} ${i}`), key: 'made-up-key', registration_type: 'warp', created_at: daysAgo(120 - i * 60), last_seen_at: daysAgo(i * 3 + 0.02), updated_at: daysAgo(i), revoked_at: null, device: { id: s.uuid(`device of ${u.email} ${i}`), name: i ? `${first}’s phone` : `${first}’s laptop`, client_version: i ? '6.39' : '2026.11.460.0' }, user: { id: u.id, email: u.email, name: u.name } })), { count: u?.active_device_count ?? 0, cursor: '', per_page: 50 });
  }

  /* ---------- The log ---------- */
  if (is(`GET ${A}/access/logs/access_requests`)) {
    const op = (name, value) => { const wanted = q.get(name); return wanted === null || (q.get(`${name}Op`) === 'neq') !== (String(value).toLowerCase() === wanted.toLowerCase()); }, since = Date.parse(q.get('since') ?? '') || 0, until = Date.parse(q.get('until') ?? '') || Infinity, words = q.get('email');
    const found = s.attempts.filter((a) => Date.parse(a.created_at) >= since && Date.parse(a.created_at) <= until && op('allowed', a.allowed) && op('app_uid', a.app_uid) && op('country_code', a.country) && op('ray_id', a.ray_id) && (!q.has('non_identity') || String(a.connection === 'nonidentity') === q.get('non_identity')) && (!words || (q.get('emailOp') === 'eq' || q.get('email_exact') === 'true' ? a.user_email === words : a.user_email.includes(words))));
    return paged(found.map(({ uid: _uid, policy: _policy, ...a }) => a)), true;
  }
  return false;
}

/* ---------- Figures ---------- */

let gateway;
/** Gateway sees much more than Access, so its figures are counted by the hour. */
const traffic = () => (gateway ??= hours().flatMap(({ t, busy }) => {
  const n = (what, base) => Math.max(1, Math.round(base * busy * (0.8 + 0.4 * chance(`${what} ${Math.floor(t / HOUR)}`))));
  return [
    ...[[10, 5200], [5, 1400], [3, 210], [9, 96]].map(([resolverDecision, base]) => ({ set: 'dns', t, n: n(`dns ${resolverDecision}`, base), d: { resolverDecision }, v: {} })),
    ...[['allow', 2600], ['block', 74], ['isolate', 31]].map(([action, base]) => ({ set: 'web', t, n: n(`web ${action}`, base), d: { action }, v: {} })), ...[['allow', 940], ['block', 12]].map(([action, base]) => ({ set: 'network', t, n: n(`net ${action}`, base), d: { action }, v: {} })),
  ];
}));
export function graphql(query, variables, db) {
  if (!/accessLoginRequests|ZeroTrustTraffic/.test(query)) return undefined;
  const mine = variables.account === db.accounts[0].id, s = db.accessApps, of = (set) => () => traffic().filter((f) => f.set === set);
  return answer(query, variables, {
    accessLoginRequestsAdaptiveGroups: () => (s?.attempts ?? []).map((a) => ({ t: Date.parse(a.created_at), n: 1, v: {}, d: { appId: a.app_uid, approvingPolicyId: a.policy, cfRayId: a.ray_id, country: a.country.toUpperCase(), identityProvider: a.connection, isSuccessfulLogin: a.allowed ? 1 : 0, userUuid: a.uid, ipAddress: a.ip_address, hasWarpEnabled: a.allowed ? 1 : 0, hasGatewayEnabled: a.allowed ? 1 : 0, hasExistingJWT: a.action === 'sso' ? 1 : 0, mtlsStatus: 'NONE', mtlsCommonName: '', deviceId: '', serviceTokenId: '' } })),
    gatewayResolverQueriesAdaptiveGroups: of('dns'), gatewayL7RequestsAdaptiveGroups: of('web'), gatewayL4SessionsAdaptiveGroups: of('network'), warpDeviceAdaptiveGroups: () => [{ t: Date.now() - 60_000, n: 24, d: {}, v: { deviceIdsExact: 24 } }],
  }, mine);
}
