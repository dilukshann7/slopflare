// Mesh nodes: servers that connect a private network with the Cloudflare One Client.
const uuid = (hex, n) => hex(`mesh ${n}`).replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5');

export default async function ({ is, A, path, q, body, db, ok, fail, paged, hex, daysAgo }) {
  if (!/\/warp_connector|\/tunnels$|\/teamnet\/routes$/.test(path)) return false;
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
    routes: [{ id: id('route'), network: '10.20.0.0/16', comment: 'Office', virtual_network_name: 'default', tunnel_id: id(1) }],
  });
  const done = (value) => { ok(value); return true; };
  let m;
  if (is(`GET ${A}/tunnels`)) { paged([...(db.tunnels ?? []), ...(mine ? s.nodes : [])].map(({ id, name, status, tun_type }) => ({ id, name, status, tun_type: tun_type ?? 'cfd_tunnel' }))); return true; }
  if (is(`GET ${A}/teamnet/routes`) && s.nodes.some((n) => n.id === q.get('tunnel_id'))) { paged(s.routes.filter((r) => r.tunnel_id === q.get('tunnel_id'))); return true; }
  if (is(`GET ${A}/warp_connector`)) { paged(mine ? s.nodes : []); return true; }
  if (is(`POST ${A}/warp_connector`)) {
    if (s.nodes.some((n) => n.name === body.name)) { fail(409, 1013, 'You already have a tunnel with this name'); return true; }
    s.nodes.push(node(body.name, body.name, 'inactive', 0, {}));
    return done(s.nodes.at(-1));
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
