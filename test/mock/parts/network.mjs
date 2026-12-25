// Tunnels with their connections and hostnames, the DNS records that lead to them, and the audit log.
const uuid = (hex, n) => { const h = hex(`tunnel ${n}`); return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`; };

function seed(db, hex, daysAgo) {
  if (db.network) return db.network;
  const id = (n) => uuid(hex, n);
  const conn = (client, n, colo, ip, version, days) => ({ id: id(`conn ${client} ${n}`), uuid: id(`conn ${client} ${n}`), client_id: id(client), client_version: version, colo_name: colo, is_pending_reconnect: false, opened_at: daysAgo(days), origin_ip: ip });
  const four = (client, ip, version, days, colos = ['cmb01', 'cmb01', 'sin02', 'sin02']) => colos.map((c, n) => conn(client, n, c, ip, version, days));
  const connector = (client, arch, conns) => ({ id: id(client), arch, config_version: 4, version: conns[0].client_version, run_at: conns[0].opened_at, features: ['ha-origin'], conns });
  const connectors = {
    [id(1)]: [connector('server', 'linux_amd64', four('server', '203.0.113.24', '2026.11.0', 6)), connector('desktop', 'windows_amd64', four('desktop', '203.0.113.24', '2026.9.1', 0.12))],
    [id(3)]: [connector('nas', 'linux_arm64', four('nas', '2001:db8:4f1::17', '2026.2.0', 31, ['fra08', 'fra08', 'ams11']))],
  };
  const tunnel = (n, name, status, extra) => ({ id: id(n), account_tag: db.accounts[0].id, name, status, created_at: daysAgo(n * 70), deleted_at: null, conns_active_at: null, conns_inactive_at: null, tun_type: 'cfd_tunnel', metadata: {}, config_src: 'cloudflare', remote_config: true, ...extra });
  db.tunnels = [
    tunnel(1, 'home-server', 'healthy', { conns_active_at: daysAgo(6) }),
    tunnel(2, 'old-laptop', 'down', { conns_inactive_at: daysAgo(18) }),
    tunnel(3, 'office-nas', 'degraded', { conns_active_at: daysAgo(31), config_src: 'local', remote_config: false }),
  ];
  const configs = {
    [id(1)]: {
      ingress: [
        { hostname: 'photos.example.com', service: 'http://localhost:2283', originRequest: {} },
        { hostname: 'nas.example.com', path: '^/api', service: 'https://192.168.1.20:5001', originRequest: { noTLSVerify: true, httpHostHeader: 'nas.lan', connectTimeout: 10, access: { required: true, teamName: 'acme-lab', audTag: ['f00d'] } } },
        { hostname: 'ssh.example.net', service: 'ssh://localhost:22' },
        { hostname: '*.example.com', service: 'http://localhost:8080', note: 'kept by Slopflare' },
        { hostname: 'wiki.example.com', service: 'http://localhost:3000' },
        { service: 'http_status:404' },
      ],
      originRequest: { keepAliveConnections: 50 },
      'warp-routing': { enabled: true },
    },
    [id(2)]: null,
    [id(3)]: { ingress: [{ hostname: 'files.example.org', service: 'http://localhost:5000' }, { service: 'http_status:404' }], 'warp-routing': { enabled: false } },
  };
  const record = (n, name, tunnelId, proxied = true) => ({ id: hex(`tunnel record ${n}`), type: 'CNAME', name, content: `${tunnelId}.cfargotunnel.com`, ttl: 1, proxied, proxiable: true, comment: null, tags: [], created_on: daysAgo(40), modified_on: daysAgo(6), meta: {} });
  db.records.push(record(1, 'photos.example.com', id(1)), record(2, 'nas.example.com', id(1)), record(3, '*.example.com', id(1)));
  const routes = [{ id: id('route 1'), network: '192.168.1.0/24', comment: 'Home network', virtual_network_name: 'default' }, { id: id('route 2'), network: '10.8.0.0/16', comment: '', virtual_network_name: 'default' }].map((r) => ({ ...r, tunnel_id: id(1), tunnel_name: 'home-server', tun_type: 'cfd_tunnel', virtual_network_id: id('vnet'), created_at: daysAgo(20), deleted_at: null }));

  const people = [
    { type: 'user', email: 'dev@example.com', id: hex('dev'), ip_address: '203.0.113.99', context: 'dash' },
    { type: 'user', email: 'ops@example.com', id: hex('ops'), ip_address: '198.51.100.7', context: 'api_token', token_id: hex('token'), token_name: 'Deploy from CI' },
    { type: 'account', email: '', id: db.accounts[0].id, ip_address: '192.0.2.44', context: 'api_token', token_id: hex('account token'), token_name: 'Backup job' },
    { type: 'system', email: '', id: '', ip_address: '', context: '' },
  ];
  const zone = { id: db.zones[0].id, name: 'example.com' };
  const kinds = [
    ['create', 'Create DNS record', 'dns', 'record', 'POST', `/zones/${zone.id}/dns_records`, zone, { type: 'CNAME', name: 'photos', proxied: true }],
    ['update', 'Change zone setting', 'zones', 'setting', 'PATCH', `/zones/${zone.id}/settings/min_tls_version`, zone, { value: '1.2' }],
    ['delete', 'Delete Worker route', 'workers', 'route', 'DELETE', `/zones/${zone.id}/workers/routes/${hex('route')}`, zone],
    ['view', 'View tunnel token', 'cfd_tunnel', 'token', 'GET', `/accounts/${db.accounts[0].id}/cfd_tunnel/${id(1)}/token`],
    ['update', 'Update tunnel configuration', 'cfd_tunnel', 'configuration', 'PUT', `/accounts/${db.accounts[0].id}/cfd_tunnel/${id(1)}/configurations`],
    ['create', 'Add member', 'members', 'member', 'POST', `/accounts/${db.accounts[0].id}/members`, undefined, { email: 'new.colleague@example.com' }],
  ];
  const entries = Array.from({ length: 260 }, (_, i) => {
    const [type, description, product, resource, verb, uri, where, request] = kinds[(i * 7 + (i >> 2)) % kinds.length], failed = i % 9 === 2, actor = people[(i * 5 + (i >> 3)) % 11 > 2 ? 0 : 1 + (i % 3)];
    return { id: hex(`audit ${i}`), account: { id: db.accounts[0].id, name: db.accounts[0].name }, action: { type, description, result: failed ? 'failure' : 'success', time: daysAgo(i * 0.11 + 0.002) }, actor, raw: actor.type === 'system' ? {} : { cf_ray_id: hex(`ray ${i}`).slice(0, 16), method: verb, status_code: failed ? 403 : 200, uri, user_agent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)' }, resource: { id: hex(`resource ${i}`), product, type: resource, scope: where ? 'zones' : 'accounts', ...(request ? { request } : {}) }, ...(where ? { zone: where } : {}) };
  });
  return (db.network = { connectors, configs, routes, entries, tokens: {} });
}

export default async function ({ is, A, Z, path, q, body, method, db, ok, fail, paged, hex, daysAgo }) {
  let m;
  if (path.includes('/cfd_tunnel') || path.endsWith('/logs/audit') || (path.endsWith('/teamnet/routes') && q.has('tunnel_id')) || path.includes('/dns_records')) {
    const net = seed(db, hex, daysAgo), mine = path.includes(db.accounts[0].id);
    const live = (t) => ({ ...t, connections: (net.connectors[t.id] ?? []).flatMap((c) => c.conns) });
    const token = (id) => (net.tokens[id] ??= Buffer.from(JSON.stringify({ a: db.accounts[0].id, t: id, s: 'made-up-secret' })).toString('base64'));

    if (is(`GET ${A}/cfd_tunnel`)) { paged(mine ? db.tunnels.map(live) : []); return true; }
    if (is(`POST ${A}/cfd_tunnel`)) {
      if (db.tunnels.some((t) => t.name === body.name)) { fail(409, 1013, 'You already have a tunnel with this name'); return true; }
      const t = { ...db.tunnels[1], id: uuid(hex, body.name), name: body.name, status: 'inactive', created_at: daysAgo(0), conns_inactive_at: daysAgo(0), config_src: body.config_src ?? 'local', remote_config: body.config_src === 'cloudflare' };
      db.tunnels.push(t); net.configs[t.id] = null;
      ok({ ...live(t), credentials_file: { TunnelID: t.id, TunnelSecret: 'made-up-secret' }, token: token(t.id) }); return true;
    }
    if ((m = is(`(GET|PATCH|DELETE|PUT) ${A}/cfd_tunnel/([\\w-]+)(/connections|/configurations|/token)?`))) {
      const [, , , id, part] = m, t = db.tunnels.find((x) => x.id === id);
      if (!t) { fail(404, 1003, 'Tunnel not found'); return true; }
      if (part === '/token') ok(token(id));
      else if (part === '/connections' && method === 'GET') ok(net.connectors[id] ?? []);
      else if (part === '/connections') {
        net.connectors[id] = (net.connectors[id] ?? []).filter((c) => q.has('client_id') && c.id !== q.get('client_id'));
        if (!net.connectors[id].length) Object.assign(t, { status: 'down', conns_active_at: null, conns_inactive_at: daysAgo(0) });
        ok({});
      } else if (part === '/configurations' && method === 'GET') ok({ tunnel_id: id, account_id: db.accounts[0].id, version: 4, source: t.config_src, created_at: daysAgo(3), config: net.configs[id] });
      else if (part === '/configurations') {
        const last = body.config?.ingress?.at(-1);
        if (!last || (last.hostname && last.hostname !== '*') || last.path) fail(400, 1056, 'Bad Configuration: The last ingress rule must match all URLs');
        // PUT replaces everything, so what the app forgets to send really disappears.
        else { net.configs[id] = body.config; ok({ tunnel_id: id, version: 5, source: 'cloudflare', config: body.config }); }
      } else if (method === 'GET') ok(live(t));
      else if (method === 'PATCH') {
        if (body.name) t.name = body.name;
        if (body.tunnel_secret) net.tokens[id] = Buffer.from(JSON.stringify({ t: id, s: body.tunnel_secret })).toString('base64');
        ok({ ...live(t), token: token(id) });
      } else if (net.connectors[id]?.length) fail(400, 1022, 'Cannot delete tunnel because it has active connections');
      else { db.tunnels = db.tunnels.filter((x) => x !== t); ok({ ...t, deleted_at: daysAgo(0) }); }
      return true;
    }
    if (is(`GET ${A}/teamnet/routes`)) { paged(net.routes.filter((r) => r.tunnel_id === q.get('tunnel_id'))); return true; }

    // Only the DNS calls that tunnels need. The DNS page has its own answers.
    if ((m = is(`GET ${Z}/dns_records`)) && (q.has('name.exact') || q.get('content.exact')?.endsWith('.cfargotunnel.com'))) {
      const zone = new URL(`http://${db.zones.find((z) => z.id === m[1]).name}`).hostname;
      paged(db.records.filter((r) => (r.name === zone || r.name.endsWith(`.${zone}`)) && (!q.has('type') || r.type === q.get('type')) && (!q.has('name.exact') || r.name === q.get('name.exact')) && (!q.has('content.exact') || r.content === q.get('content.exact'))));
      return true;
    }
    if ((m = is(`DELETE ${Z}/dns_records/(\\w+)`)) && db.records.some((r) => r.id === m[2] && r.content?.endsWith('.cfargotunnel.com'))) { db.records = db.records.filter((r) => r.id !== m[2]); ok({ id: m[2] }); return true; }
    if (is(`POST ${Z}/dns_records`) && body.content?.endsWith('.cfargotunnel.com') && db.records.some((r) => r.name === body.name && ['A', 'AAAA', 'CNAME'].includes(r.type))) { fail(400, 81053, 'An A, AAAA, or CNAME record with that host already exists.'); return true; }
    if (is(`POST ${Z}/dns_records/batch`) && body.posts?.some((r) => r.content?.endsWith('.cfargotunnel.com'))) {
      const gone = (body.deletes ?? []).map((d) => d.id), posts = body.posts.map((r) => ({ id: hex(`batch ${r.name}`), proxiable: true, modified_on: daysAgo(0), ...r }));
      db.records = [...posts, ...db.records.filter((r) => !gone.includes(r.id))];
      ok({ deletes: body.deletes, posts }); return true;
    }

    if (is(`GET ${A}/logs/audit`)) {
      const at = Number(q.get('cursor') || 0), limit = Number(q.get('limit') ?? 100), has = (name, value) => !q.has(name) || q.get(name) === value;
      const hits = net.entries.filter((e) => mine && e.action.time >= q.get('since') && e.action.time <= q.get('before') && has('action_result', e.action.result) && has('action_type', e.action.type) && q.get('action_type.not') !== e.action.type && has('actor_email', e.actor.email) && has('actor_token_name', e.actor.token_name) && has('actor_type', e.actor.type));
      ok(hits.slice(at, at + limit), { count: String(Math.min(limit, hits.length - at)), cursor: at + limit < hits.length ? String(at + limit) : '' });
      return true;
    }
  }
  return false;
}
