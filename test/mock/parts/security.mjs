// Tunnels (logs, traffic, private routes), Turnstile, security insights of the account, lists of rules, and Mesh settings.
// All names and numbers are made up. Tests set `db.security` to refuse or empty something:
// { figures: 'refused' | 'none', log: 'refused' | 'silent' | 'busy', lists: 'failed', insights: 'none' }.
import { createHash } from 'node:crypto';
import { answer, chance, hours } from '../figures.mjs';
import { SEEDS } from '../seeds.mjs';
import { frame } from './workers.mjs';

const HOUR = 3_600_000;
const md5 = (text) => createHash('md5').update(`security ${text}`).digest('hex');
const uuid = (text) => md5(text).replace(/^(.{8})(.{4}).(.{3}).(.{3})(.{12}).*$/, '$1-$2-4$3-8$4-$5');
/** Rows of a product as the lists of the mock keep them, so that both show the same. */
const rowsOf = (db, path, id) => { if (!db.products.has(path)) db.products.set(path, structuredClone(SEEDS[id])); return db.products.get(path); };

/* ---------- Private routes ---------- */

/** The tunnel or Mesh node of an ID. The lists of routes name them, but were made before them. */
const wayOf = (db, id) => { const t = db.tunnels.find((x) => x.id === id) ?? db.mesh?.nodes.find((x) => x.id === id); return t && { tunnel_id: t.id, tunnel_name: t.name, tun_type: t.tun_type ?? 'cfd_tunnel' }; };
const numberOf = (ip) => ip.split('.').reduce((n, p) => n * 256 + Number(p), 0);
const inside = (network, ip) => { const [start, bits] = network.split('/'); return !ip.includes(':') && !start.includes(':') && Math.floor(numberOf(ip) / 2 ** (32 - bits)) === Math.floor(numberOf(start) / 2 ** (32 - bits)); };

function routes({ is, A, q, body, db, ok, fail, paged }) {
  const mine = is(`\\w+ ${A}/.*`)?.[1] === db.accounts[0].id;
  const networks = rowsOf(db, 'teamnet/routes', 'networks/routes'), names = rowsOf(db, 'zerotrust/routes/hostname', 'networks/hostname-routes');
  if (db.mesh && !networks.some((r) => r.tunnel_name === 'office-server')) networks.push({ ...networks[0], id: uuid('mesh route'), network: '10.20.0.0/16', tunnel_name: 'office-server', tunnel_id: db.mesh.nodes[0].id, tun_type: 'warp_connector', comment: 'Office' });
  const real = (r) => ({ ...r, ...(wayOf(db, [...db.tunnels, ...(db.mesh?.nodes ?? [])].find((t) => t.name === r.tunnel_name)?.id) ?? {}) });
  let m;
  for (const [path, list] of [['teamnet/routes', networks], ['zerotrust/routes/hostname', names]]) {
    if (is(`GET ${A}/${path}`)) { const tunnel = q.get('tunnel_id'); return paged(mine ? list.map(real).filter((r) => !tunnel || r.tunnel_id === tunnel) : []), true; }
    if (is(`POST ${A}/${path}`)) {
      const way = wayOf(db, body.tunnel_id);
      if (!way && !list.some((r) => r.tunnel_id === body.tunnel_id)) return fail(400, 1003, 'Tunnel not found'), true;
      if (body.network && list.some((r) => r.network === body.network && r.virtual_network_id === (body.virtual_network_id ?? r.virtual_network_id))) return fail(409, 1014, 'You already have a route defined for this exact IP subnet'), true;
      const network = rowsOf(db, 'teamnet/virtual_networks', 'networks/virtual-networks').find((n) => (body.virtual_network_id ? n.id === body.virtual_network_id : n.is_default_network));
      const made = { id: uuid(`${path} ${list.length} ${JSON.stringify(body)}`), created_at: new Date().toISOString(), deleted_at: null, comment: '', ...(body.network && { virtual_network_id: network.id, virtual_network_name: network.name }), ...body, ...way };
      list.unshift(made);
      return ok(made), true;
    }
  }
  if ((m = is(`GET ${A}/teamnet/routes/ip/([^/]+)`))) {
    const ip = decodeURIComponent(m[2]), network = q.get('virtual_network_id') ?? networks[0].virtual_network_id;
    const found = networks.map(real).filter((r) => r.virtual_network_id === network && inside(r.network, ip)).sort((a, b) => b.network.split('/')[1] - a.network.split('/')[1])[0];
    return (found ? ok(found) : fail(404, 1017, 'Could not find a route for this IP')), true;
  }
  if ((m = is(`GET ${A}/zerotrust/routes/hostname/resolve/([^/]+)`))) {
    const host = decodeURIComponent(m[2]), fits = names.map(real).filter((r) => r.hostname === host || (r.match_type === 'suffix' && host.endsWith(`.${r.hostname}`))).sort((a, b) => b.hostname.length - a.hostname.length);
    return ok({ hostname: host, effective_route: fits[0] ?? null, covering_routes: fits }), true;
  }
  if (is(`(GET|PATCH) ${A}/zerotrust/connectivity_settings`)) { db.connectivity ??= { icmp_proxy_enabled: true, offramp_warp_enabled: false }; Object.assign(db.connectivity, body); return ok(db.connectivity), true; }
  return false;
}

/* ---------- The live log of a tunnel ---------- */

const LINES = [
  { level: 'info', event: 'cloudflared', message: 'Registered tunnel connection', fields: { connIndex: 2, connection: uuid('connection'), ip: '198.51.100.93', location: 'sin02', protocol: 'quic' } },
  { level: 'debug', event: 'http', message: 'GET https://photos.example.com/albums/2026 HTTP/2.0', fields: { connIndex: 0, content_length: 0, host: 'photos.example.com', ingressRule: 0, originService: 'http://localhost:2283', path: '/albums/2026', headers: { 'User-Agent': ['Mozilla/5.0 (made up)'], Cookie: ['session=made-up'] } } },
  { level: 'debug', event: 'http', message: '200 OK', fields: { connIndex: 0, content_length: 48_213, ingressRule: 0, originService: 'http://localhost:2283' } },
  { level: 'error', event: 'http', message: 'Request failed', fields: { connIndex: 1, dest: 'https://wiki.example.com/start', error: 'Unable to reach the origin service. The service may be down or it may not be responding to traffic from cloudflared: dial tcp 127.0.0.1:3000: connect: connection refused', event: 0, ip: '198.51.100.93', type: 'http' } },
  { level: 'warn', event: 'cloudflared', message: 'Your version 2026.9.1 is outdated. We recommend upgrading it to 2026.11.0', fields: {} },
  { level: 'info', event: 'cloudflared', message: 'Updated to new configuration', fields: { config: '{"ingress":[{"hostname":"photos.example.com","service":"http://localhost:2283"}]}', version: 4 } },
  { level: 'error', event: 'tcp', message: 'Failed to connect to origin', fields: { dest: '192.168.40.12:22', error: 'dial tcp 192.168.40.12:22: i/o timeout', flowID: md5('flow') } },
  { level: 'debug', event: 'udp', message: 'New UDP session', fields: { dest: '10.0.0.53:53', sessionID: uuid('udp') } },
];
const ORDER = ['debug', 'info', 'warn', 'error'];
/** The program leaves out the level debug and the event cloudflared, because both are 0 inside it. */
const sent = ({ level, event, ...line }) => ({ time: new Date().toISOString(), ...(level !== 'debug' && { level }), ...(event !== 'cloudflared' && { event }), ...line });

export function upgrade(req, socket, db) {
  const url = new URL(req.url, 'http://x');
  if (url.pathname !== '/logs') return;
  const access = db.logAccess?.get(url.searchParams.get('access_token')), connector = url.searchParams.get('connector_id');
  const tunnel = access && db.network.connectors[access.tunnel];
  // Whether the account's own token was sent here by mistake.
  (db.logOpened ??= []).push({ connector, headers: req.headers });
  if (!access || !tunnel?.some((c) => !connector || c.id === connector)) { socket.end('HTTP/1.1 403 Forbidden\r\n\r\n'); return; }
  socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${createHash('sha1').update(`${req.headers['sec-websocket-key']}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest('base64')}\r\n\r\n`);
  const close = (code) => { socket.write(frame(Buffer.from([code >> 8, code & 255]), 8)); socket.end(); };
  let timer, n = 0;
  const start = ({ filters = {} }) => {
    if (db.security?.log === 'busy') return close(4002);
    const wanted = LINES.filter((l) => ORDER.indexOf(l.level) >= ORDER.indexOf(filters.level ?? 'debug') && (!filters.events?.length || filters.events.includes(l.event)));
    const next = () => { if (wanted.length && db.security?.log !== 'silent') socket.write(frame(Buffer.from(JSON.stringify({ type: 'logs', logs: [sent(wanted[n++ % wanted.length])] })))); };
    for (let i = 0; i < wanted.length; i++) next();
    timer = setInterval(next, 1500);
  };
  let rest = Buffer.alloc(0);
  socket.on('data', (data) => {
    rest = Buffer.concat([rest, data]);
    // Small masked frames, as clients send them.
    while (rest.length >= 6) {
      const long = (rest[1] & 127) === 126, size = long ? rest.readUInt16BE(2) : rest[1] & 127, at = long ? 4 : 2;
      if (rest.length < at + 4 + size) return;
      const code = rest[0] & 15, mask = rest.subarray(at, at + 4), text = Buffer.from(rest.subarray(at + 4, at + 4 + size).map((b, i) => b ^ mask[i % 4]));
      rest = rest.subarray(at + 4 + size);
      if (code === 8) return close(1000);
      if (code !== 1) continue;
      const event = JSON.parse(text.toString());
      (db.logAsked ??= []).push({ connector, ...event });
      if (event.type === 'start_streaming') start(event); else close(4001);
    }
  });
  socket.on('error', () => {});
  socket.on('close', () => clearInterval(timer));
}

/* ---------- Figures ---------- */

/** Shares out a number, the same way every time. */
const spread = (n, list) => { const all = list.reduce((x, [, w]) => x + w, 0); return list.map(([name, w]) => [name, Math.round((n * w) / all)]).filter(([, x]) => x); };

let visits;
const HOSTS = [['photos.example.com', 160], ['nas.example.com', 44], ['wiki.example.com', 21], ['status.example.com', 9], ['old.example.com', 4]];
/** Requests to the hostnames of the first tunnel. Its wiki was off yesterday for some hours. */
const publicFacts = () => (visits ??= hours().flatMap(({ t, busy }) => HOSTS.flatMap(([host, size]) => {
  const n = Math.max(1, Math.round(size * busy * (0.7 + 0.6 * chance(`${host} ${t}`)))), off = host === 'wiki.example.com' && Math.abs(Date.now() - t - 20 * HOUR) < 3 * HOUR, some = chance(`fail ${host} ${t}`) < 0.06 ? Math.ceil(n * 0.04) : 0;
  const one = (count, edgeResponseStatus) => ({ t, n: count, d: { clientRequestHTTPHost: host, edgeResponseStatus, requestSource: 'eyeball' }, v: { edgeResponseBytes: count * 21_000 } });
  return off ? [one(n, 502)] : [one(n - some, 200), ...(some ? [one(some, chance(`${t}`) < 0.5 ? 530 : 502)] : [])];
})));

let sessions;
const REACHED = [['443', 'TCP', 42, 90_000], ['22', 'TCP', 14, 610_000], ['3389', 'TCP', 8, 2_400_000], ['53', 'UDP', 31, 900], ['5432', 'TCP', 11, 140_000], ['9100', 'TCP', 3, 60_000]];
const ENDS = [['CLIENT_CLOSED', 52], ['ORIGIN_CLOSED', 29], ['CLIENT_IDLE_TIMEOUT', 12], ['ORIGIN_UNREACHABLE', 4], ['TOO_MANY_NEW_SESSIONS_FOR_USER', 1]];
const privateFacts = () => (sessions ??= hours().flatMap(({ t, busy }) => REACHED.flatMap(([destinationPort, protocol, size, weight]) => spread(Math.max(1, Math.round(size * busy * (0.7 + 0.6 * chance(`${destinationPort} ${t}`)))), ENDS).map(([connectionCloseReason, n]) => ({
  t, n, d: { destinationTunnelId: '', destinationPort, protocol, connectionCloseReason }, v: { sessions: n, bytesDownload: n * weight, bytesUpload: Math.round(n * weight * 0.18), bytesTotal: Math.round(n * weight * 1.18), tcpHandshakeMs: 34 + 20 * chance(`${t}`) },
})))));

let solved;
const WIDGETS = SEEDS['turnstile/turnstile'].map((w) => w.sitekey);
/** Widget, how often it is shown in a busy hour, hostname and action. The second one is not checked by its server, and the fourth was never used. */
const FORMS = [[0, 210, 'example.com', 'sign-up'], [0, 40, 'www.example.com', 'login'], [1, 60, 'example.net', ''], [2, 130, 'shop.example.com', 'checkout'], [4, 22, 'news.example.org', '']];
/** Country, network, address, browser, system, share, and how many of them are human. */
const PEOPLE = [['LK', 64_500, '203.0.113.24', 'Chrome', 'Windows', 30, 0.96], ['IN', 64_511, '198.51.100.87', 'ChromeMobile', 'Android', 22, 0.93], ['US', 64_501, '192.0.2.61', 'MobileSafari', 'iOS', 18, 0.95], ['DE', 64_504, '2001:db8:44::17', 'Firefox', 'Linux', 11, 0.94], ['NL', 64_509, '198.51.100.140', 'Chrome', 'Linux', 14, 0.06], ['T1', 64_505, '192.0.2.5', 'Firefox', 'Windows', 3, 0.41]];
const turnstileFacts = () => (solved ??= hours().flatMap(({ t, busy }) => FORMS.flatMap(([w, size, hostname, action]) => PEOPLE.flatMap(([countryCode, asn, ip, browserName, osName, part, human]) => {
  const seed = `${w} ${hostname} ${countryCode} ${t}`, shown = Math.round((size * busy * part * (0.7 + 0.6 * chance(seed))) / 100), good = Math.round(shown * human), click = Math.round(good * (WIDGETS[w] === WIDGETS[0] ? 0.17 : 0)), asks = w === 1 ? 0 : Math.round(good * 0.93), twice = Math.round(asks * 0.02), old = Math.round(asks * 0.03 * chance(`${seed} old`));
  const d = { siteKey: WIDGETS[w], hostname, action, countryCode, asn, browserName, osName, userAgent: `Mozilla/5.0 (made up) ${browserName}`, ipv4: ip.includes(':') ? '' : ip, ipv6: ip.includes(':') ? ip : '' };
  return [['challenge_issued', shown], ['challenge_non_interactive_solved', good - click], ['challenge_interactive_solved', click], ['challenge_non_interactive_siteverify_solved', asks - twice - old], ['challenge_siteverify_failed_double_redemption', twice], ['challenge_siteverify_failed_invalid_token', old]].filter(([, n]) => n > 0).map(([eventType, n]) => ({ t, n, d: { ...d, eventType }, v: {} }));
}))));

export function graphql(query, variables, db) {
  const name = /^\s*query (\w+)/.exec(query)?.[1], mine = variables.account === db.accounts[0].id && db.security?.figures !== 'none';
  // The Free plan: figures of seven days, as the page about the plans says.
  if (name === 'TurnstileLimits') return { viewer: { accounts: [{ settings: { turnstile: { enabled: true, maxDuration: db.security?.keeps ?? 604_800, notOlderThan: db.security?.keeps ?? 604_800, maxPageSize: 10_000 } } }] } };
  if (/^Turnstile/.test(name)) return answer(query, variables, { turnstileAdaptiveGroups: turnstileFacts }, mine);
  if (name === 'TunnelRequests') return answer(query, variables, { httpRequestsAdaptiveGroups: publicFacts }, variables.zone === db.zones[0].id && db.security?.figures !== 'none', 'zones');
  if (name === 'TunnelSessions') {
    // The rollups have the start of the hour or of the day in a field that is called datetime.
    const step = query.includes('1dGroups') ? 24 * HOUR : HOUR, facts = () => (variables.tunnel === db.tunnels[0].id ? privateFacts() : []).map((f) => ({ ...f, t: Math.floor(f.t / step) * step, d: { ...f.d, destinationTunnelId: variables.tunnel } }));
    const data = answer(query, variables, { cf1GatewayNetworkSession1hGroups: facts, cf1GatewayNetworkSession1dGroups: facts }, mine);
    // People cannot be added up from hour to hour.
    for (const total of data?.viewer.accounts[0].total ?? []) total.uniq = { users: 6, devices: 9 };
    return data;
  }
  return undefined;
}

/* ---------- Security insights of the account ---------- */

const EXTRA = {
  exposed_infrastructure: { payload: { detection_method: 'Cloudflare opened the address from outside.', zone_tag: md5('zone') }, has_extended_context: true },
  dangling_a_record: { payload: { detection_method: 'The address behind the record did not answer for 30 days.', record_content: '192.0.2.55', record_type: 'A' } },
  users_without_mfa: { payload: { users: ['noor@example.com', 'kit@example.net'] } },
};
function insights({ is, A, q, body, db, ok, fail }) {
  const rows = rowsOf(db, 'security-center/insights', 'insights/insights'), s = (db.insightLog ??= new Map());
  for (const i of rows) if (!i.payload) Object.assign(i, { payload: {}, has_extended_context: false, user_classification: null }, EXTRA[i.issue_class]);
  const none = db.security?.insights === 'none' || is(`\\w+ ${A}/.*`)?.[1] !== db.accounts[0].id;
  let m;
  if ((m = is(`GET ${A}/security-center/insights(/severity|/class|/type)?`))) {
    const list = none ? [] : rows.filter((i) => (!q.has('dismissed') || !!i.dismissed === (q.get('dismissed') === 'true')) && ['issue_type', 'issue_class', 'severity', 'subject'].every((name) => !q.get(name) || String(i[name]).toLowerCase() === q.get(name).toLowerCase()));
    if (m[2]) { const by = { '/severity': 'severity', '/class': 'issue_class', '/type': 'issue_type' }[m[2]]; return ok([...Map.groupBy(list, (i) => i[by])].map(([value, l]) => ({ value, count: l.length }))), true; }
    const per = Number(q.get('per_page') ?? 25), page = Number(q.get('page') ?? 1);
    return ok({ count: list.length, issues: list.slice((page - 1) * per, page * per), page, per_page: per }), true;
  }
  if (is(`GET ${A}/security-center/insights/audit-log`)) return ok([...s.values()].flat()), true;
  if ((m = is(`(GET|PUT|PATCH) ${A}/security-center/insights/([\\w-]+)/(dismiss|classification|context|audit-log)`))) {
    const i = rows.find((r) => r.id === m[3]);
    if (!i) return fail(404, 1004, 'insight not found'), true;
    if (m[4] === 'context') return ok({ detection_method: 'Cloudflare opened the address from outside.', open_ports: [22, 3306, 9200], first_answer: { port: 3306, protocol: 'mysql', version: '8.0' } }), true;
    if (m[4] === 'audit-log') return ok(s.get(i.id) ?? [{ id: uuid(`found ${i.id}`), issue_id: i.id, changed_at: i.since, changed_by: 'system', field_changed: 'status', previous_value: null, current_value: 'active', rationale: null }]), true;
    if (m[4] === 'dismiss') i.dismissed = body.dismiss;
    else {
      if (body.classification && i.user_classification) return fail(400, 1005, 'reset the classification to null first'), true;
      if (['accept_risk', 'other'].includes(body.classification) && !body.rationale) return fail(400, 1006, 'a rationale is required'), true;
      s.set(i.id, [{ id: uuid(`change ${s.size} ${Date.now()}`), issue_id: i.id, changed_at: new Date().toISOString(), changed_by: 'ana@example.com', field_changed: 'user_classification', previous_value: i.user_classification, current_value: body.classification, rationale: body.rationale ?? null }, ...(s.get(i.id) ?? [])]);
      i.user_classification = body.classification;
    }
    return ok(null), true;
  }
  return false;
}

/* ---------- Entries of lists ---------- */

/** As many entries as the list says that it has. Changes happen in the background, one after the other. */
const entriesOf = (db, list) => (db.listEntries ??= new Map()).get(list.id) ?? db.listEntries.set(list.id, Array.from({ length: list.num_items }, (_, i) => {
  const { id: _id, ip, hostname, asn, redirect, ...rest } = SEEDS['firewall/lists/child'][i % 5], first = i < 5, value = { ip: { ip: first ? ip : `198.51.${100 + (i >> 8)}.${i & 255}` }, hostname: { hostname: first ? hostname : { url_hostname: `partner-${i}.example.org` } }, asn: { asn: first ? asn : 64_512 + i }, redirect: { redirect: { preserve_query_string: i % 3 === 0, include_subdomains: i % 5 === 2, subpath_matching: i % 4 === 1, preserve_path_suffix: true, ...redirect, ...(first ? {} : { source_url: `example.com/print/${1000 + i}`, target_url: `https://example.com/landing/${1000 + i}` }) } } }[list.kind];
  return { id: md5(`entry ${list.id} ${i}`), ...value, ...rest, comment: first || i % 7 === 0 ? rest.comment : '' };
})).get(list.id);

function lists({ is, A, q, body, method, db, ok, fail, send }) {
  let m;
  const ops = (db.listOps ??= new Map());
  if ((m = is(`GET ${A}/rules/lists/bulk_operations/(\\w+)`))) {
    const op = ops.get(m[2]);
    if (!op) return fail(404, 10_003, 'could not find operation'), true;
    if (op.left-- > 0) return ok({ id: m[2], status: op.left ? 'pending' : 'running' }), true;
    if (op.run) { op.error = op.run(); op.run = undefined; }
    return ok({ id: m[2], status: op.error ? 'failed' : 'completed', completed: new Date().toISOString(), ...(op.error && { error: op.error }) }), true;
  }
  if ((m = is(`GET ${A}/rules/lists/(\\w+)/items/(\\w+)`))) {
    const list = rowsOf(db, 'rules/lists', 'firewall/lists').find((l) => l.id === m[2]), entry = list && entriesOf(db, list).find((e) => e.id === m[3]);
    return entry ? ok(entry) : fail(404, 10_004, 'could not find item'), true;
  }
  if (!(m = is(`\\w+ ${A}/rules/lists/(\\w+)/items`))) return false;
  const list = rowsOf(db, 'rules/lists', 'firewall/lists').find((l) => l.id === m[2]);
  if (!list) return fail(404, 10_001, 'could not find list'), true;
  const now = entriesOf(db, list), name = (e) => e.ip ?? e.asn ?? e.hostname?.url_hostname ?? e.redirect?.source_url;
  if (method === 'GET') {
    const find = q.get('search')?.toLowerCase(), hits = now.filter((e) => !find || (list.kind === 'ip' ? e.ip.startsWith(find) : `${name(e)} ${e.redirect?.target_url ?? ''}`.toLowerCase().includes(find))), per = Number(q.get('per_page') ?? 25), at = Number(q.get('cursor') || 0);
    if (per > 500) return fail(400, 10_009, 'per_page must be at most 500'), true;
    return ok(hits.slice(at, at + per), at + per < hits.length ? { cursors: { after: String(at + per) } } : { cursors: {} }), true;
  }
  if ([...ops.values()].some((o) => o.run)) return fail(409, 10_021, 'another bulk operation is already in progress'), true;
  const wrong = method !== 'DELETE' && body.find((e) => !(list.kind in e) || e.id);
  if (wrong) return fail(400, 10_013, `items must be of the kind ${list.kind}`), true;
  const id = md5(`operation ${ops.size}`), stamp = new Date().toISOString();
  ops.set(id, { left: 2, run: () => {
    if (db.security?.lists === 'failed') return 'duplicate of an item in another list';
    const fresh = (method === 'DELETE' ? [] : body).map((e, i) => ({ id: md5(`${id} ${i}`), created_on: stamp, modified_on: stamp, ...e, ...(e.redirect && { redirect: { status_code: 301, include_subdomains: false, preserve_path_suffix: true, preserve_query_string: false, subpath_matching: false, ...e.redirect } }), ...(e.hostname?.url_hostname.startsWith('*.') && { hostname: { exclude_exact_hostname: true, ...e.hostname } }) }));
    const names = new Set(fresh.map(name)), gone = new Set((body.items ?? []).map((i) => i.id)), next = method === 'PUT' ? fresh : method === 'DELETE' ? now.filter((e) => !gone.has(e.id)) : [...fresh, ...now.filter((e) => !names.has(name(e)))];
    db.listEntries.set(list.id, next);
    Object.assign(list, { num_items: next.length, modified_on: stamp });
    return undefined;
  } });
  return send(200, { success: true, errors: [], messages: [], result: { operation_id: id } }), true;
}

export default async function (ctx) {
  const { is, A, path, body, db, ok, fail } = ctx;
  if (!db.products) return false;
  if (is('POST /graphql') && db.security?.figures === 'refused' && /query (Tunnel|Turnstile)/.test(body.query)) return ctx.send(200, { data: null, errors: [{ message: 'not authorized for that account', path: ['viewer'] }] }), true;
  if (/\/teamnet\/routes|\/zerotrust\/(routes\/hostname|connectivity_settings)/.test(path) && routes(ctx)) return true;
  if (path.startsWith('/accounts/') && path.includes('/security-center/insights') && insights(ctx)) return true;
  if (path.includes('/rules/lists/') && lists(ctx)) return true;
  let m;
  if ((m = is(`POST ${A}/cfd_tunnel/([\\w-]+)/management`))) {
    if (db.security?.log === 'refused') return fail(403, 10_000, 'Authentication error'), true;
    const access = `made-up.${md5(`access ${(db.logAccess ??= new Map()).size}`)}.signature`;
    db.logAccess.set(access, { tunnel: m[2] });
    return ok(access), true;
  }
  return false;
}
