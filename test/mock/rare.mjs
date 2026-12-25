// Made-up data for products that few people use: networks, own addresses, brand protection and small lists.
// Used by seeds.mjs and parts/rare.mjs. Networks come from the ranges for documentation.
import { createHash } from 'node:crypto';

const hex = (seed) => createHash('md5').update(`rare ${seed}`).digest('hex');
const asUuid = (text) => text.replace(/^(.{8})(.{4}).(.{3}).(.{3})(.{12}).*$/, '$1-$2-4$3-8$4-$5');
const uuid = (seed) => asUuid(hex(seed));
const ago = (days) => new Date(Date.now() - days * 86_400_000).toISOString();
const on = (created, changed) => ({ created_on: ago(created), modified_on: ago(changed) });

/* ---------- Networks ---------- */

const health = (more = {}) => ({ enabled: true, rate: 'mid', target: '203.0.113.24', type: 'reply', direction: 'unidirectional', ...more });
const gre = (n, name, description, more = {}) => ({ id: hex(`gre ${n}`), name, description, customer_gre_endpoint: `203.0.113.${20 + n}`, cloudflare_gre_endpoint: '192.0.2.1', interface_address: `10.213.0.${n * 2 + 6}/31`, mtu: 1476, ttl: 64, health_check: health({ target: `203.0.113.${20 + n}` }), ...on(200 - n, 30 + n), ...more });
const ipsec = (n, name, description, more = {}) => ({ id: hex(`ipsec ${n}`), name, description, customer_endpoint: `198.51.100.${20 + n}`, cloudflare_endpoint: '192.0.2.2', interface_address: `10.214.0.${n * 2 + 6}/31`, replay_protection: false, allow_null_cipher: false, psk_metadata: { last_generated_on: ago(60 + n) }, health_check: health({ target: `198.51.100.${20 + n}` }), ...on(150 - n, 60 + n), ...more });
const route = (n, prefix, nexthop, priority, description, more = {}) => ({ id: hex(`route ${n}`), prefix, nexthop, priority, description, weight: 0, scope: { colo_names: [], colo_regions: [] }, ...on(190 - n, 12 + n), ...more });
const site = (n, name, description, lat, lon, more = {}) => ({ id: hex(`site ${n}`), name, description, location: { lat, lon }, ha_mode: false, connector_id: uuid(`connector ${n}`), secondary_connector_id: null, ...more });

const GRE = [
  gre(1, 'office_1', 'Head office, first line'),
  gre(2, 'office_2', 'Head office, second line', { health_check: health({ rate: 'high', type: 'request', direction: 'bidirectional' }) }),
  gre(3, 'frankfurt_dc', 'Data center with the longest description of all the tunnels in this list'),
  gre(4, 'lab', '', { health_check: health({ enabled: false }) }),
  gre(5, 'warehouse_bgp', 'Exchanges routes over BGP', { bgp: { customer_asn: 64_512, md5_key: 'made-up-md5-key' } }),
];
const IPSEC = [
  ipsec(1, 'branch_oslo', 'Branch office'),
  ipsec(2, 'branch_lisbon', 'Behind a router that cannot turn off replay protection', { replay_protection: true, health_check: health({ rate: 'low' }) }),
  ipsec(3, 'new_branch', 'Has no key yet', { psk_metadata: undefined }),
];
const ROUTES = [
  route(1, '203.0.113.0/24', '10.213.0.9', 100, 'Public servers'),
  route(2, '203.0.113.0/24', '10.213.0.11', 200, 'Public servers, second way'),
  route(3, '10.20.0.0/16', '10.214.0.9', 100, 'Branch offices', { weight: 50, scope: { colo_names: [], colo_regions: ['APAC', 'WEUR'] } }),
  route(4, '2001:db8:20::/48', '10.213.0.13', 100, ''),
];
const SITES = [site(1, 'Head office', 'Lisbon', '38.72', '-9.14'), site(2, 'Data center', 'Frankfurt', '50.11', '8.68', { secondary_connector_id: uuid('connector 22'), ha_mode: true }), site(3, 'Pop-up shop', '', '40.42', '-3.70', { connector_id: null })];

const FIREWALL = [
  { id: hex('fw 1'), version: '3', action: 'block', expression: 'ip.proto eq "udp" and udp.dstport in {123 1900}', description: 'Drop amplification attacks', enabled: true, last_updated: ago(30), ref: hex('fw 1') },
  { id: hex('fw 2'), version: '1', action: 'skip', action_parameters: { ruleset: 'current' }, expression: 'ip.src in $office_networks', description: 'Let the offices in', enabled: true, last_updated: ago(80), ref: hex('fw 2') },
  { id: hex('fw 3'), version: '7', action: 'block', expression: 'ip.dst in {203.0.113.0/24} and not tcp.dstport in {80 443}', description: '', enabled: false, last_updated: ago(2), ref: hex('fw 3') },
];
const CAPTURES = [
  { id: hex('pcap 1'), type: 'simple', status: 'success', system: 'magic-transit', submitted: ago(0.4), time_limit: 60, filter_v1: { protocol: 6, destination_port: 443 } },
  { id: hex('pcap 2'), type: 'full', status: 'complete', system: 'magic-transit', submitted: ago(3), time_limit: 300, byte_limit: 1_000_000, colo_name: 'lis01', packets_captured: 18_204, destination_conf: 's3://made-up-bucket/captures?region=us-east-1', filter_v1: {} },
  { id: hex('pcap 3'), type: 'full', status: 'failed', system: 'magic-transit', submitted: ago(9), time_limit: 300, colo_name: 'fra05', packets_captured: 0, error_message: 'No packets matched the filter in the time limit given. Please modify the filter or try again.', destination_conf: 's3://made-up-bucket/captures?region=us-east-1', filter_v1: { source_address: '198.51.100.7' } },
];

const prefix = (n, cidr, asn, description, approved, days) => ({ id: hex(`prefix ${n}`), cidr, asn, description, approved, created_at: ago(days), modified_at: ago(days / 2), ownership_validation_token: `made-up-token-${n}` });
const PREFIXES = [prefix(1, '203.0.113.0/24', 13_335, 'Public servers', 'V', 400), prefix(2, '2001:db8::/32', 64_496, '', 'V', 300), prefix(3, '198.51.100.0/24', 64_496, 'Bought last week', 'P', 6)];
const announced = (n, cidr, on_demand, more = {}) => ({ id: hex(`bgp ${n}`), cidr, asn: 13_335, asn_prepend_count: 0, auto_advertise_withdraw: false, bgp_signal_opts: { enabled: false, modified_at: null }, created_at: ago(400), modified_at: ago(20), on_demand: { on_demand_enabled: true, on_demand_locked: false, advertised_modified_at: ago(20), ...on_demand }, ...more });
const ANNOUNCED = [
  announced(1, '203.0.113.0/24', { advertised: true }),
  announced(2, '203.0.113.0/25', { advertised: false }),
  announced(3, '203.0.113.128/25', { advertised: false, on_demand_locked: true }),
  announced(4, '203.0.113.192/26', { advertised: true }, { bgp_signal_opts: { enabled: true, modified_at: ago(20) } }),
  announced(5, '203.0.113.64/26', { on_demand_enabled: false, advertised: null, advertised_modified_at: null }),
];
const map = (n, description, enabled, more = {}) => ({ id: hex(`map ${n}`), description, enabled, can_delete: true, can_modify_ips: true, default_sni: null, created_at: ago(300), modified_at: ago(20 * n), ...more });
const MAPS = [map(1, 'Shops', true, { default_sni: '*.example.com' }), map(2, 'Not in use yet', false), map(3, null, true, { can_delete: false, can_modify_ips: false })];
export const MAP_IPS = [{ ip: '203.0.113.10', created_at: ago(300) }, { ip: '203.0.113.11', created_at: ago(300) }, { ip: '2001:db8::10', created_at: ago(20) }];
const FLOW = [
  { id: hex('flow 1'), name: 'Too much traffic to the web servers', type: 'threshold', prefixes: ['203.0.113.0/24'], bandwidth_threshold: 1_000_000_000, packet_threshold: 100_000, duration: '1m', automatic_advertisement: false },
  { id: hex('flow 2'), name: 'Unusual traffic', type: 'zscore', prefixes: ['203.0.113.0/25', '203.0.113.128/25', '2001:db8::/32'], zscore_sensitivity: 'medium', zscore_target: 'bits', automatic_advertisement: true },
];

/* ---------- Domains ---------- */

const key = (n, name, host, port, status, days) => ({ id: hex(`keyless ${n}`), name, host, port, status, enabled: status === 'active', permissions: [], ...on(days, days / 3) });
const KEYLESS = [key(1, 'Key server 1', 'keys-1.example.com', 2407, 'active', 500), key(2, 'Key server with an old port', 'keys-2.example.com', 24_008, 'active', 900)];
export const REGIONS = [['eu', 'European Union'], ['us', 'United States of America'], ['in', 'India'], ['de', 'Germany'], ['jp', 'Japan'], ['au', 'Australia']].map(([key, label]) => ({ key, label }));
const REGIONAL = [{ hostname: 'app.example.com', region_key: 'eu', routing: 'dns', created_on: ago(120) }, { hostname: '*.customers.example.com', region_key: 'in', routing: 'dns', created_on: ago(20) }];
const gateway = (n, name, target, status, more = {}) => ({ id: hex(`web3 ${n}`), name, target, status, description: '', ...on(90 + n, 12), ...more });
const WEB3 = [
  gateway(1, 'ipfs.example.com', 'ipfs', 'active', { description: 'Our documentation on IPFS', dnslink: '/ipns/onboarding.ipfs.cloudflare.com' }),
  gateway(2, 'any.example.com', 'ipfs_universal_path', 'active', { description: 'Opens everything' }),
  gateway(3, 'eth.example.com', 'ethereum', 'error'),
];
const BLOCKED = [
  { id: hex('entry 1'), content: 'QmPZ9gcCEpqKTo6aq61g2nXGUhM4iCL3ewB6LDXZCtioEB', type: 'cid', description: 'Reported on Monday', ...on(4, 4) },
  { id: hex('entry 2'), content: '/ipns/bad.example.net/files', type: 'content_path', description: '', ...on(40, 40) },
];
const CONNECTOR = [
  { id: hex('cc 1'), description: 'Pictures from storage', enabled: true, expression: 'http.request.uri.path wildcard "/pictures/*"', provider: 'aws_s3', parameters: { host: 'pictures.s3.example.com' } },
  { id: hex('cc 2'), description: '', enabled: false, expression: 'http.host eq "old.example.com"', provider: 'cloudflare_r2', parameters: { host: 'archive.example.com' } },
];

/* ---------- Small lists ---------- */

const report = (n, domain, type, status, urls, days, more = {}) => ({ id: hex(`report ${n}`).slice(0, 16), domain, type, status, urls, cdate: ago(days), has_pending_notice: false, mitigation_summary: { accepted_url_count: 0, active_count: 0, external_host_notified: false, in_review_count: 0, pending_count: 0 }, submitter: { name: 'A. Reporter', email: 'reporter@example.org', telephone: '+1 555 0100', company: 'Example Rights' }, ...more });
const REPORTS = [
  report(1, 'example.com', 'DMCA', 'accepted', ['https://example.com/pictures/12', 'https://example.com/pictures/13'], 2, { has_pending_notice: true, original_work: 'Two photos' }),
  report(2, 'example.net', 'PHISH', 'in_review', ['https://example.net/login'], 0.3),
  report(3, 'example.org', 'GEN', 'accepted', [], 90, { mitigation_summary: { accepted_url_count: 1, active_count: 1, external_host_notified: true, in_review_count: 0, pending_count: 0 } }),
];
const nameserver = (ns_name, ns_set, last) => ({ ns_name, ns_set, status: 'verified', zone_tag: hex('zone'), dns_records: [{ type: 'A', value: `192.0.2.${last}` }, { type: 'AAAA', value: `2001:db8::${last}` }] });
const NAMESERVERS = [nameserver('ns1.example.com', 1, 53), nameserver('ns2.example.com', 1, 54), nameserver('ns1.example.net', 2, 55)];
const certificate = (n, type, binding_status, in_use, expires) => ({ id: uuid(`certificate ${n}`), type, binding_status, in_use, issuer_org: type === 'custom' ? 'Example Company' : 'Cloudflare, Inc.', issuer_raw: 'O=made up', fingerprint: hex(`print ${n}`), expires_on: ago(-expires), uploaded_on: ago(100), created_at: ago(100), updated_at: ago(10) });
const CERTIFICATES = [certificate(1, 'gateway_managed', 'available', true, 1500), certificate(2, 'custom', 'inactive', false, 40), certificate(3, 'gateway_managed', 'inactive', false, -3)];
const NETWORKS = [
  { network_id: uuid('known 1'), name: 'Head office', type: 'tls', config: { tls_sockaddr: '10.0.0.5:3333', sha256: hex('a') + hex('b') } },
  { network_id: uuid('known 2'), name: 'Warehouse', type: 'tls', config: { tls_sockaddr: 'beacon.example.com:443' } },
];
/** The first virtual network in seeds.mjs. */
const VNET = asUuid(createHash('md5').update('seed vnet main').digest('hex'));
const SERVERS = [
  { id: uuid('server 1'), hostname: 'production-server', target_type: 'ip', ip: { ipv4: { ip_addr: '10.0.0.12', virtual_network_id: VNET } }, tags: { team: 'web' }, created_at: ago(90), modified_at: ago(4) },
  { id: uuid('server 2'), hostname: 'build-machine-with-both-kinds-of-addresses', target_type: 'ip', ip: { ipv4: { ip_addr: '10.0.0.40', virtual_network_id: VNET }, ipv6: { ip_addr: '2001:db8::40', virtual_network_id: VNET } }, created_at: ago(30), modified_at: ago(30) },
  { id: uuid('server 3'), hostname: 'db.internal.example.com', target_type: 'hostname', created_at: ago(3), modified_at: ago(3) },
];

/* ---------- Brand protection ---------- */

/** As Cloudflare answers. */
const watched = (query_id, query_tag, words, scan, days) => ({ query_id, query_tag, parameters: { string_matches: words.map((pattern) => ({ pattern })) }, scan, created: ago(days), updated: ago(days / 2) });
export const WATCHED = [watched(4101, 'Shop', ['example-shop', 'exampleshop'], true, 60), watched(4102, 'Old name of the company', ['oldexample'], false, 400)];
/** As the app keeps them, see `tidy` in data/brand.ts. */
export const tidied = (r) => ({ ...r, tag: r.query_tag, string_matches: r.parameters.string_matches, scan_matches: r.scan });
const REGISTRARS = ['Example Registrar', 'Names and More', null];
export const matches = (query_id, count = 130) => Array.from({ length: query_id === 4102 ? 0 : count }, (_, i) => ({ domain: `${['login-', 'secure-', 'my-', ''][i % 4]}examp1e-shop${i || ''}.example`, domain_id: 90_000 + i, first_seen: ago(i / 3), registrar: REGISTRARS[i % 3], quality: i % 3 ? 'low' : 'high', dismissed: i % 11 === 4, ai_verdict: 'not_sent', edit_distance: 1, match_category: null, public_scans: null, scan_status: 'none', scan_submission_id: null, source: null }));
export const LOGOS = [{ id: 71, tag: 'Logo with the name', similarity_threshold: 0.8, uploaded_at: ago(50), r2_path: 'made/up/path.png' }, { id: 72, tag: 'Old logo', similarity_threshold: 0.95, uploaded_at: null, r2_path: 'made/up/old.png' }];
export const PICTURES = [['login-examp1e-shop.example', 0.973, 1, REGISTRARS[0]], ['deals.example', 0.86, 4, null], [null, 0.812, 9, null]].map(([domain, similarity_score, days, registrar], i) => ({ id: 500 + i, query_id: 71, domain, similarity_score, matched_at: ago(days), registrar, url_scan_id: null }));

export const RARE = {
  'network/gre': GRE, 'network/ipsec': IPSEC, 'network/static-routes': ROUTES, 'network/sites': SITES, 'network/firewall': FIREWALL, 'network/captures': CAPTURES,
  'network/prefixes': PREFIXES, 'network/prefixes/child': ANNOUNCED, 'network/address-maps': MAPS, 'network/address-maps/child': MAP_IPS, 'network/flow': FLOW,
  'ssl/keyless': KEYLESS, 'hostnames/regions': REGIONAL, 'hostnames/web3': WEB3, 'hostnames/web3/child': BLOCKED, 'snippets/cloud-connector': CONNECTOR,
  'insights/abuse-reports': REPORTS, 'registrar/nameservers': NAMESERVERS, 'gateway/inspection': CERTIFICATES, 'devices/known-networks': NETWORKS, 'networks/servers': SERVERS,
  'brand/watched': WATCHED.map(tidied), 'brand/watched/child': matches(4101, 3), 'brand/logos': LOGOS, 'brand/logos/child': PICTURES,
};
