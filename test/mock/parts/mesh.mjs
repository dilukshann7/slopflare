// Mesh nodes: servers that connect a private network with the Cloudflare One Client.
const uuid = (hex, n) => hex(`mesh ${n}`).replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5');

export default async function ({ is, A, path, q, body, db, ok, fail, paged, hex, daysAgo }) {
  if (!/\/warp_connector|\/tunnels$/.test(path)) return false;
  const mine = path.includes(db.accounts[0].id), id = (n) => uuid(hex, n);
  const node = (n, name, status, created, extra) => ({ id: id(n), account_tag: db.accounts[0].id, name, status, tun_type: 'warp_connector', created_at: daysAgo(created), deleted_at: null, conns_active_at: null, conns_inactive_at: null, connections: [], metadata: {}, ...extra });
  const host = (n, arch, ha_status, ip, colo, days) => ({ id: id(`host ${n}`), arch, version: '2026.10.311.0', run_at: daysAgo(days), ha_status, features: [], conns: [{ id: id(`conn ${n}`), client_id: id(`host ${n}`), client_version: '2026.10.311.0', colo_name: colo, origin_ip: ip, opened_at: daysAgo(days) }] });
  const s = (db.mesh ??= {
    nodes: [
      node(1, 'office-server', 'healthy', 120, { conns_active_at: daysAgo(9) }),
      node(2, 'warehouse-gateway-behind-the-mobile-router', 'down', 60, { conns_inactive_at: daysAgo(3) }),
      node(3, 'new-lab', 'inactive', 0.2, {}),
    ],
    hosts: { [id(1)]: [host(1, 'linux_amd64', 'active', '203.0.113.24', 'cmb01', 9), host(2, 'linux_arm64', 'passive', '203.0.113.24', 'sin02', 2)] },
  });
  const done = (value) => { ok(value); return true; };
  let m;
  if (is(`GET ${A}/tunnels`)) { paged([...(db.tunnels ?? []), ...(mine ? s.nodes : [])].map(({ id, name, status, tun_type }) => ({ id, name, status, tun_type: tun_type ?? 'cfd_tunnel' }))); return true; }
  if (is(`GET ${A}/warp_connector`)) { paged(mine ? s.nodes : []); return true; }
  if (is(`POST ${A}/warp_connector`)) {
    if (s.nodes.some((n) => n.name === body.name)) { fail(409, 1013, 'You already have a tunnel with this name'); return true; }
    s.nodes.push(node(body.name, body.name, 'inactive', 0, {}));
    return done(s.nodes.at(-1));
  }
  if ((m = is(`(GET|PUT|POST|PATCH|DELETE) ${A}/warp_connector/([\\w-]+)/(hostnames|configurations|failover)(?:/([\\w-]+))?`))) {
    const [, method, , node, part, name] = m;
    if (part === 'failover') {
      const hosts = s.hosts[node] ?? [], next = hosts.find((h) => h.id === body.client_id);
      if (!next) { fail(400, 1005, 'The client is not linked to this tunnel'); return true; }
      for (const h of hosts) h.ha_status = h === next ? 'active' : 'passive';
      return done({});
    }
    if (part === 'configurations') {
      const now = ((s.configs ??= {})[node] ??= { tunnel_id: node, ha_mode: node === id(1) ? 'local' : 'disabled', nat_mode: true, configuration_version: 3, created_at: daysAgo(60), config: node === id(1) ? { vips: [{ address: '10.20.0.2' }] } : null });
      // PUT replaces everything, so what the app forgets to send really disappears.
      if (method === 'PUT') s.configs[node] = { tunnel_id: node, created_at: now.created_at, configuration_version: now.configuration_version + 1, nat_mode: now.nat_mode, config: null, ...body };
      return done(s.configs[node]);
    }
    const names = ((s.names ??= {})[node] ??= node === id(1) ? [['office', true], ['office-gateway-behind-the-reception', false]].map(([hostname, canonical]) => ({ id: id(`name ${hostname}`), hostname, canonical, tunnel_id: node, created_at: daysAgo(30) })) : []);
    if (method === 'GET') { paged(names); return true; }
    if (method === 'POST') { if (names.some((x) => x.hostname === body.hostname)) { fail(409, 1016, 'This hostname is already in use'); return true; } names.push({ id: id(`name ${body.hostname}`), canonical: !names.length, tunnel_id: node, created_at: daysAgo(0), ...body }); return done(names.at(-1)); }
    const one = names.find((x) => x.id === name);
    if (method === 'DELETE') { s.names[node] = names.filter((x) => x !== one); return done(one); }
    if (body.canonical) for (const x of names) x.canonical = x === one;
    return done(Object.assign(one, body));
  }
  if ((m = is(`(GET|PATCH|DELETE) ${A}/warp_connector/([\\w-]+)(?:/(token|connections))?`))) {
    const found = s.nodes.find((n) => n.id === m[3]);
    if (!found) { fail(404, 1002, 'Tunnel not found'); return true; }
    if (m[4] === 'token') return done(Buffer.from(JSON.stringify({ a: 'made-up', t: found.id, s: 'made-up-secret' })).toString('base64'));
    if (m[4] === 'connections') return done(s.hosts[found.id] ?? []);
    if (m[1] === 'PATCH') Object.assign(found, body);
    if (m[1] === 'DELETE') s.nodes = s.nodes.filter((n) => n !== found);
    return done(found);
  }
  return false;
}
