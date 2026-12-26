/** Products that few accounts have: whole networks and own IP addresses behind Cloudflare, and hostnames with special needs. */
import { blockEntry, hostBody, routeBody, routeQuestion, siteBody, tunnelBody, tunnelQuestion } from '../lib/network.ts';
import type { Field, Form, Resource, Row } from '../lib/resource.ts';

const MAGIC = 'Magic Transit';
const BYOIP = 'IP Prefixes:';
const NO_MAGIC = { title: 'Your account has no Magic Transit or Cloudflare WAN', text: 'Magic Transit and Cloudflare WAN connect whole networks to Cloudflare. They come with an Enterprise contract.' };
const NO_IPS = { title: 'Your account has no IP addresses of its own', text: 'With an Enterprise contract, you can bring your own IP addresses to Cloudflare.' };
const TUNNELS = 'magic-networks/connections';

/* ---------- Tunnels ---------- */

const NOTE: Field = { path: 'description', label: 'Description', optional: true };
const inside: Field = { path: 'interface_address', label: 'Address inside the tunnel', placeholder: '10.213.0.8/31', hint: 'Cloudflare’s side of a private network of the size /31 or /30.' };
const checked = (form: Record<string, unknown>) => form['health_check.enabled'] === true;
const HEALTH: Field[] = [
  { path: 'health_check.enabled', label: 'Check the health of this tunnel', type: 'switch', value: true, hint: 'Cloudflare then avoids the tunnel when it is down.' },
  { path: 'health_check.rate', label: 'How often to check', type: 'select', options: [['low', 'Low'], ['mid', 'Medium'], ['high', 'High']], value: 'mid', when: checked },
  { path: 'health_check.type', label: 'Kind of check', type: 'select', options: [['reply', 'Reply'], ['request', 'Request']], value: 'reply', hint: 'Choose Request if your firewall drops replies that it did not ask for.', when: checked },
  { path: 'health_check.direction', label: 'How the answer comes back', type: 'select', options: [['unidirectional', 'Over the internet'], ['bidirectional', 'Through the tunnel']], value: 'unidirectional', when: checked },
];
const checks = { label: 'Health check', path: 'health_check.enabled', labels: { true: 'On', false: 'Off' } };
const BGP_CLOSED = { text: 'This tunnel exchanges its routes over BGP. Changes to it are only possible in the dashboard, so that these settings are not lost.', url: `https://dash.cloudflare.com/{account}/${TUNNELS}` };
const TUNNEL_GONE = 'Traffic through this tunnel stops at once. Networks that no other tunnel reaches are offline. Move its static routes to another tunnel first.';

const gre: Resource = {
  id: 'gre', title: 'GRE tunnels', noun: 'GRE tunnel', about: 'GRE tunnels connect your routers to Cloudflare without encryption.', path: 'magic/gre_tunnels', at: 'gre_tunnels', paging: 'none', key: 'id', name: 'name', needs: MAGIC, offer: NO_MAGIC, dashboard: TUNNELS,
  hide: ['bgp.md5_key'],
  columns: [{ label: 'Name', path: 'name', sub: 'description' }, { label: 'Your router', path: 'customer_gre_endpoint', as: 'mono' }, { label: 'Cloudflare', path: 'cloudflare_gre_endpoint', as: 'mono' }, { label: 'Inside', path: 'interface_address', as: 'mono' }, checks, { label: 'Changed', path: 'modified_on', as: 'date' }],
  fields: [
    { path: 'name', label: 'Name', placeholder: 'office_1', hint: 'Up to 15 characters without spaces' }, NOTE,
    { path: 'customer_gre_endpoint', label: 'Public address of your router', placeholder: '203.0.113.24' },
    { path: 'cloudflare_gre_endpoint', label: 'Address at Cloudflare', placeholder: '192.0.2.1', hint: 'One of the addresses that Cloudflare gave to your account, listed under Leased IPs in the dashboard.' },
    inside, ...HEALTH,
    { path: 'mtu', label: 'Largest packet (MTU), in bytes', type: 'number', optional: true, hint: 'Cloudflare uses 1476 if this is empty.' },
    { path: 'ttl', label: 'Time to live (TTL), in hops', type: 'number', optional: true, hint: 'Cloudflare uses 64 if this is empty.' },
  ],
  create: { note: 'A new tunnel carries no traffic until a static route leads into it.', prepare: tunnelBody(15) },
  edit: { method: 'PUT', keep: ['automatic_return_routing', 'cloudflare_gre_endpoint', 'customer_gre_endpoint', 'description', 'health_check', 'interface_address', 'interface_address6', 'mtu', 'name', 'ttl'], prepare: tunnelBody(15), confirm: tunnelQuestion, when: (r) => !r.bgp, closed: BGP_CLOSED },
  remove: { warning: TUNNEL_GONE, typed: true },
};

const ipsec: Resource = {
  id: 'ipsec', title: 'IPsec tunnels', noun: 'IPsec tunnel', about: 'IPsec tunnels connect your routers to Cloudflare with encryption.', path: 'magic/ipsec_tunnels', at: 'ipsec_tunnels', paging: 'none', key: 'id', name: 'name', needs: MAGIC, offer: NO_MAGIC, dashboard: TUNNELS,
  hide: ['psk', 'bgp.md5_key'],
  columns: [{ label: 'Name', path: 'name', sub: 'description' }, { label: 'Your router', path: 'customer_endpoint', as: 'mono' }, { label: 'Cloudflare', path: 'cloudflare_endpoint', as: 'mono' }, { label: 'Inside', path: 'interface_address', as: 'mono' }, { label: 'Key made', path: 'psk_metadata.last_generated_on', as: 'date' }, checks],
  fields: [
    { path: 'name', label: 'Name', placeholder: 'office_1', hint: 'Without spaces' }, NOTE,
    { path: 'customer_endpoint', label: 'Public address of your router', placeholder: '203.0.113.24', optional: true, hint: 'Needed only if your router identifies itself with its address.' },
    { path: 'cloudflare_endpoint', label: 'Address at Cloudflare', placeholder: '192.0.2.1', hint: 'One of the addresses that Cloudflare gave to your account, listed under Leased IPs in the dashboard.' },
    inside, ...HEALTH,
    { path: 'replay_protection', label: 'Replay protection', type: 'switch', hint: 'Only for routers that cannot turn it off, such as Cisco Meraki.' },
    { path: 'psk', label: 'Pre-shared key', type: 'secret', optional: true, hint: 'Leave it empty to let Cloudflare make one afterwards.' },
  ],
  create: { note: 'The tunnel does not work without a pre-shared key. Enter your own, or choose “Create a new key” in the row of the tunnel.', prepare: tunnelBody(255) },
  edit: { method: 'PUT', keep: ['automatic_return_routing', 'cloudflare_endpoint', 'custom_remote_identities', 'customer_endpoint', 'description', 'health_check', 'interface_address', 'interface_address6', 'name', 'replay_protection'], prepare: tunnelBody(255), confirm: tunnelQuestion, when: (r) => !r.bgp, closed: BGP_CLOSED },
  remove: { warning: TUNNEL_GONE, typed: true },
  actions: [{ label: 'Create a new key', icon: 'key', path: '{id}/psk_generate', fixed: {}, confirm: 'A key that is in use stops working at once. The tunnel stays down until your router has the new key.', reveal: [['psk', 'Pre-shared key']], done: 'New key created' }],
};

const staticRoutes: Resource = {
  id: 'static-routes', title: 'Static routes', noun: 'route', about: 'Static routes say which tunnel leads to which of your networks.', path: 'magic/routes', at: 'routes', paging: 'none', key: 'id', name: 'prefix', needs: MAGIC, offer: NO_MAGIC, dashboard: 'magic-networks/routes',
  columns: [{ label: 'Network', path: 'prefix', as: 'mono', sub: 'description' }, { label: 'Next hop', path: 'nexthop', as: 'mono' }, { label: 'Priority', path: 'priority', as: 'num' }, { label: 'Weight', path: 'weight', as: 'num' }, { label: 'Regions', path: 'scope.colo_regions', as: 'list' }, { label: 'Changed', path: 'modified_on', as: 'date' }],
  fields: [
    { path: 'prefix', label: 'Network', placeholder: '203.0.113.0/24' },
    { path: 'nexthop', label: 'Next hop', placeholder: '10.213.0.9', hint: 'The address inside the tunnel that leads to this network.' },
    { path: 'priority', label: 'Priority', type: 'number', value: '100', hint: 'The route with the lowest number is used first.' },
    { path: 'weight', label: 'Weight', type: 'number', optional: true, hint: 'Shares traffic between routes with the same network and priority.' }, NOTE,
  ],
  create: { prepare: routeBody, confirm: routeQuestion },
  edit: { method: 'PUT', keep: ['description', 'nexthop', 'prefix', 'priority', 'scope', 'weight'], prepare: routeBody, confirm: routeQuestion },
  remove: { warning: (r) => `Traffic for ${r.prefix} takes another route from now on. If there is none, this network is offline.`, typed: true },
};

const sites: Resource = {
  id: 'sites', title: 'Sites', noun: 'site', about: 'A site is an office or data center with a Cloudflare One Appliance.', path: 'magic/sites', paging: 'none', key: 'id', name: 'name', needs: MAGIC, offer: NO_MAGIC, dashboard: 'networking-insights/health',
  columns: [{ label: 'Name', path: 'name', sub: 'description' }, { label: 'Appliance', path: 'connector_id', as: 'yesno' }, { label: 'Second appliance', path: 'secondary_connector_id', as: 'yesno' }, { label: 'Latitude', path: 'location.lat' }, { label: 'Longitude', path: 'location.lon' }],
  fields: [
    { path: 'name', label: 'Name', placeholder: 'Head office' }, NOTE,
    { path: 'location.lat', label: 'Latitude', type: 'number', optional: true, placeholder: '52.52' }, { path: 'location.lon', label: 'Longitude', type: 'number', optional: true, placeholder: '13.40', hint: 'Shows the site on the map in the dashboard.' },
  ],
  create: { note: 'Add its appliance and networks in the dashboard afterwards.', prepare: siteBody },
  edit: { method: 'PATCH', prepare: siteBody },
  remove: { warning: 'The network settings of this site are deleted. If an appliance uses them, the networks behind it can go offline.', typed: true },
};

/* ---------- Network Firewall ---------- */

const firewallRules: Resource = {
  id: 'firewall', title: 'Firewall rules', noun: 'rule', about: 'Rules of the Network Firewall check every packet to your networks. They are used from top to bottom.', path: 'rulesets/phases/magic_transit/entrypoint', at: 'rules', paging: 'none', missing: true, key: 'id', name: 'description', needs: 'Magic Firewall', offer: NO_MAGIC, dashboard: 'https://one.dash.cloudflare.com/',
  columns: [{ label: 'Rule', path: 'description', or: 'id' }, { label: 'Action', path: 'action', as: 'badge', labels: { skip: 'Allow' } }, { label: 'For packets that match', path: 'expression', as: 'mono' }, { label: 'On', path: 'enabled', as: 'yesno' }, { label: 'Changed', path: 'last_updated', as: 'date' }],
};

const captures: Resource = {
  id: 'captures', title: 'Packet captures', noun: 'capture', about: 'Captures record packets to find a problem. Start one in the dashboard.', path: 'pcaps', paging: 'none', key: 'id', name: 'id', needs: 'Magic Firewall Packet Captures - Read PCAPs API', offer: { title: 'Your account has no packet captures', text: 'Packet captures are part of the advanced Network Firewall, which comes with an Enterprise contract.' }, dashboard: 'networking-insights/health',
  hide: ['destination_conf'],
  columns: [{ label: 'Capture', path: 'id', as: 'mono', sub: 'error_message' }, { label: 'Kind', path: 'type', labels: { simple: 'Sample', full: 'Full' } }, { label: 'Status', path: 'status', as: 'badge', labels: { success: 'Finished', complete: 'Finished', conversion_pending: 'Being converted', conversion_running: 'Being converted' } }, { label: 'Data center', path: 'colo_name' }, { label: 'Packets', path: 'packets_captured', as: 'num' }, { label: 'Time limit', path: 'time_limit', as: 'seconds' }, { label: 'Started', path: 'submitted', as: 'date' }],
};

/* ---------- Own IP addresses ---------- */

const byBgp = (r: Row) => r.auto_advertise_withdraw || r.bgp_signal_opts?.enabled;
/** Only one way of control may be used for a prefix, and Cloudflare locks new ones. */
export const canAnnounce = (r: Row) => r.on_demand?.on_demand_enabled === true && !r.on_demand.on_demand_locked && typeof r.on_demand.advertised === 'boolean' && !byBgp(r);

export const announceWarning = (r: Row, on: boolean) => (on
  ? `Cloudflare announces ${r.cidr} to the whole internet, which takes two to seven minutes. All traffic for these addresses then comes to Cloudflare. Without working tunnels and routes, everything behind them is offline.`
  : `Cloudflare stops announcing ${r.cidr}, which takes about 15 minutes. It no longer protects these addresses. If your own network does not announce the same prefix already, everything behind them is offline.`);

const bgpPrefixes = (prefix: Row): Resource => ({
  id: 'announced', title: 'Announced networks', noun: 'prefix', about: 'These are the parts of the prefix that Cloudflare can announce to the internet.', path: `addressing/prefixes/${encodeURIComponent(prefix.id)}/bgp/prefixes`, paging: 'none', key: 'id', name: 'cidr', needs: BYOIP, dashboard: 'magic-networks/routes',
  columns: [{ label: 'Network', path: 'cidr', as: 'mono', note: (r) => (byBgp(r) ? 'Controlled by BGP' : r.on_demand?.on_demand_locked ? 'Locked by Cloudflare' : undefined) }, { label: 'ASN', path: 'asn' }, { label: 'Last change', path: 'on_demand.advertised_modified_at', as: 'date' }],
  edit: { method: 'PATCH', prepare: (body) => ({ on_demand: { advertised: body.on_demand?.advertised } }) },
  toggle: { path: 'on_demand.advertised', label: 'Announced', on: true, off: false, warnOff: announceWarning, verbs: ['Announce', 'Stop announcing'], typed: true, when: canAnnounce },
});

const STATES = { P: 'Being checked', V: 'Approved' };
const prefixes: Resource = {
  id: 'prefixes', title: 'IP prefixes', noun: 'prefix', about: 'These are your own IP addresses that Cloudflare can announce to the internet.', path: 'addressing/prefixes', paging: 'none', key: 'id', name: 'cidr', needs: BYOIP, offer: NO_IPS, dashboard: 'ip-addresses/address-space',
  hide: ['ownership_validation_token'],
  columns: [{ label: 'Network', path: 'cidr', as: 'mono', sub: 'description' }, { label: 'State', path: 'approved', labels: STATES }, { label: 'ASN', path: 'asn' }, { label: 'Added', path: 'created_at', as: 'date' }, { label: 'Changed', path: 'modified_at', as: 'date' }],
  child: bgpPrefixes,
};

const mapAddresses = (map: Row): Resource => ({
  id: 'addresses', title: 'Addresses', noun: 'address', about: 'Cloudflare answers with these addresses for the domains of this map.', path: `addressing/address_maps/${encodeURIComponent(map.id)}`, at: 'ips', paging: 'none', key: 'ip', name: 'ip', needs: 'Address Maps',
  columns: [{ label: 'Address', path: 'ip', as: 'mono' }, { label: 'Added', path: 'created_at', as: 'date' }],
});
const addressMaps: Resource = {
  id: 'address-maps', title: 'Address maps', noun: 'address map', about: 'Address maps say which of your own IP addresses your domains use.', path: 'addressing/address_maps', paging: 'none', key: 'id', name: 'description', needs: 'Address Maps', offer: NO_IPS, dashboard: 'ip-addresses/proxy-ips',
  columns: [{ label: 'Name', path: 'description', or: 'id' }, { label: 'On', path: 'enabled', as: 'yesno' }, { label: 'Default hostname', path: 'default_sni', as: 'mono' }, { label: 'Made by Cloudflare', path: 'can_delete', labels: { true: 'No', false: 'Yes' } }, { label: 'Changed', path: 'modified_at', as: 'date' }],
  child: mapAddresses,
};

const flowBody = (body: Row, { row }: { row?: Row }): Row => {
  if (body.name !== row?.name && !/^[\w.~-]{1,256}$/.test(body.name ?? '')) throw new Error('The name can have letters, numbers, dashes, dots and underscores, and no spaces.');
  for (const [key, label] of [['bandwidth_threshold', 'Bits per second'], ['packet_threshold', 'Packets per second']]) if (body[key] !== undefined && !(body[key] >= 1)) throw new Error(`${label} must be 1 or more.`);
  if (body.type === 'threshold' && body.bandwidth_threshold === undefined && body.packet_threshold === undefined) throw new Error('Enter a limit for bits or for packets.');
  // Cloudflare wants an answer to this, also from accounts that cannot use it.
  return { ...body, automatic_advertisement: body.automatic_advertisement ?? false };
};
const isType = (type: string) => (form: Form) => form.type === undefined || form.type === '' || form.type === type;
const flow: Resource = {
  id: 'flow', title: 'Flow rules', noun: 'rule', about: 'A rule warns you when your routers report too much or unusual traffic.', path: 'mnm/rules', paging: 'none', key: 'id', name: 'name', needs: 'Magic Network Monitoring Config', offer: { title: 'Network Flow is not set up', text: 'Network Flow reads data from your routers and warns you about attacks. There is a free version for every account.' }, dashboard: 'networking-insights/analytics/network-analytics/flow-analytics',
  columns: [{ label: 'Rule', path: 'name' }, { label: 'Networks', path: 'prefixes', as: 'list' }, { label: 'Warns about', path: 'type', labels: { threshold: 'A fixed limit', zscore: 'Unusual traffic', advanced_ddos: 'Known attacks' } }, { label: 'Bits/s', path: 'bandwidth_threshold', as: 'num' }, { label: 'Packets/s', path: 'packet_threshold', as: 'num' }, { label: 'Announces', path: 'automatic_advertisement', as: 'yesno' }],
  fields: [
    { path: 'name', label: 'Name', placeholder: 'office-traffic', hint: 'Without spaces' },
    { path: 'prefixes', label: 'Networks to watch', type: 'lines', placeholder: '203.0.113.0/24', hint: 'One per line' },
    { path: 'type', label: 'Warn about', type: 'select', options: [['threshold', 'More than a fixed limit'], ['zscore', 'Unusual traffic'], ['advanced_ddos', 'Known attacks (needs Magic Transit)']], value: 'threshold', on: 'create' },
    { path: 'bandwidth_threshold', label: 'Bits per second', type: 'number', optional: true, placeholder: '1000000000', when: isType('threshold') },
    { path: 'packet_threshold', label: 'Packets per second', type: 'number', optional: true, placeholder: '50000', when: isType('threshold') },
    { path: 'duration', label: 'For at least', type: 'select', options: [['1m', '1 minute'], ['5m', '5 minutes'], ['10m', '10 minutes'], ['15m', '15 minutes'], ['20m', '20 minutes'], ['30m', '30 minutes'], ['45m', '45 minutes'], ['60m', '1 hour']], value: '1m', optional: true, when: isType('threshold') },
    { path: 'zscore_target', label: 'Look at', type: 'select', options: [['bits', 'Bits'], ['packets', 'Packets']], value: 'bits', optional: true, when: isType('zscore') },
    { path: 'zscore_sensitivity', label: 'Sensitivity', type: 'select', options: [['low', 'Low'], ['medium', 'Medium'], ['high', 'High']], value: 'low', optional: true, when: isType('zscore') },
    { path: 'automatic_advertisement', label: 'Announce these networks when the rule fires', type: 'switch', hint: 'Only with Magic Transit: Cloudflare then takes over the traffic and filters it.' },
  ],
  create: { prepare: flowBody, note: 'To hear about it, also add a notification for Network Flow.', confirm: (body) => announces(body) },
  edit: { method: 'PATCH', keep: ['automatic_advertisement', 'bandwidth_threshold', 'duration', 'name', 'packet_threshold', 'prefix_match', 'prefixes', 'type', 'zscore_sensitivity', 'zscore_target'], prepare: flowBody, confirm: (body, row) => { const added = more(body, row); return row?.automatic_advertisement && !added.length ? undefined : announces(row?.automatic_advertisement ? { ...body, prefixes: added } : body); } },
  remove: { warning: 'You are no longer warned about these networks. The data of your routers is still collected.' },
};
/** Networks that the rule did not have before. */
const more = (body: Row, row?: Row): string[] => ((body.prefixes ?? []) as string[]).filter((p) => !row?.prefixes?.includes(p));
const announces = (body: Row) => (body.automatic_advertisement ? `When this rule fires, Cloudflare announces ${(body.prefixes ?? []).join(', ')} to the whole internet by itself, and all traffic for these addresses comes to Cloudflare. Without working tunnels, everything behind them is offline then.` : undefined);

export const network: Resource[] = [gre, ipsec, staticRoutes, sites, firewallRules, captures, prefixes, addressMaps, flow];

/* ---------- Domains ---------- */

/** Where Cloudflare asks for the key. */
const keyServer = (body: Row): Row => {
  if (body.port !== undefined && !(Number.isInteger(body.port) && body.port >= 1 && body.port <= 65_535)) throw new Error('Port must be a whole number from 1 to 65535.');
  return hostBody(body, 'host', true);
};
export const keyless: Resource = {
  id: 'keyless', title: 'Keyless certificates', noun: 'keyless certificate', about: 'With Keyless SSL, the private key of a certificate stays on your own key server.', path: 'keyless_certificates', scope: 'zone', perPage: 50, key: 'id', name: 'name', needs: 'SSL and Certificates', offer: { title: 'This domain has no Keyless SSL', text: 'Keyless SSL is a paid extra of the Enterprise plan.' }, dashboard: 'ssl-tls/edge-certificates',
  columns: [{ label: 'Name', path: 'name', or: 'host' }, { label: 'Key server', path: 'host', as: 'mono' }, { label: 'Port', path: 'port' }, { label: 'Status', path: 'status', as: 'badge' }, { label: 'Added', path: 'created_on', as: 'date' }, { label: 'Changed', path: 'modified_on', as: 'date' }],
  fields: [
    { path: 'name', label: 'Name', optional: true, placeholder: 'Key server 1' },
    { path: 'host', label: 'Hostname of the key server', placeholder: 'keys.example.com', hint: 'Its DNS record must not be proxied.' },
    { path: 'port', label: 'Port', type: 'number', value: '2407', hint: 'The key server of Cloudflare uses 2407.' },
    { path: 'certificate', label: 'Certificate', type: 'area', placeholder: '-----BEGIN CERTIFICATE-----', hint: 'Only the certificate. The private key stays with you.', on: 'create' },
  ],
  create: {
    prepare: (body) => {
      if (/PRIVATE KEY/.test(body.certificate)) throw new Error('This text contains a private key. Paste only the certificate.');
      return keyServer(body);
    },
  },
  edit: { method: 'PATCH', prepare: keyServer, confirm: (body) => (body.host !== undefined || body.port !== undefined ? 'Cloudflare asks the key server at the new address from now on. If it does not answer there, visitors cannot open your site.' : undefined) },
  remove: { warning: 'Visitors can no longer open the hostnames of this certificate over HTTPS, unless another certificate covers them.', typed: true },
};

const REGION: Field = { path: 'region_key', label: 'Region', type: 'select', from: { path: 'addressing/regional_hostnames/regions', value: 'key', label: 'label' } };
const regional: Resource = {
  id: 'regions', title: 'Regional hostnames', noun: 'regional hostname', about: 'For these hostnames, only data centers in the chosen region decrypt and handle traffic.', path: 'addressing/regional_hostnames', scope: 'zone', paging: 'none', key: 'hostname', name: 'hostname', needs: 'DNS', offer: { title: 'This domain has no Regional Services', text: 'Regional Services are part of the Data Localization Suite, an extra for Enterprise accounts.' }, dashboard: 'dns/records',
  columns: [{ label: 'Hostname', path: 'hostname', as: 'mono' }, { label: 'Region', path: 'region_key' }, { label: 'Added', path: 'created_on', as: 'date' }],
  fields: [{ path: 'hostname', label: 'Hostname', placeholder: 'app.example.com', hint: 'It needs a proxied DNS record. *.example.com covers one level of subdomains.', on: 'create' }, REGION],
  create: { note: 'Visitors from other parts of the world may wait a little longer.', prepare: (body) => hostBody(body, 'hostname') },
  edit: { method: 'PATCH', confirm: () => 'Traffic for this hostname is decrypted in the new region from now on. Check first that your contracts and laws allow it.' },
  remove: { warning: 'Data centers all over the world decrypt the traffic for this hostname again. Check first that your contracts and laws allow it.', typed: true },
};

/** The answer of a gateway for any content can be limited, but only file by file. */
const blocked = (gateway: Row): Resource => ({
  id: 'blocklist', title: 'Blocked content', noun: 'entry', about: 'This gateway shows everything on IPFS. Block single files or folders here.', path: `web3/hostnames/${encodeURIComponent(gateway.id)}/ipfs_universal_path/content_list/entries`, at: 'entries', scope: 'zone', paging: 'none', missing: true, key: 'id', name: 'content', needs: 'Web3 Hostnames',
  columns: [{ label: 'Content', path: 'content', as: 'mono', sub: 'description' }, { label: 'Kind', path: 'type', labels: { cid: 'File or folder', content_path: 'Path' } }, { label: 'Added', path: 'created_on', as: 'date' }],
  fields: [{ path: 'content', label: 'Content', placeholder: '/ipfs/QmPZ9gcCEpqKTo6aq61g2nXGUhM4iCL3ewB6LDXZCtioEB', hint: 'A content ID, or a path that starts with /ipfs/ or /ipns/' }, NOTE],
  create: { prepare: blockEntry }, edit: { method: 'PUT', keep: ['content', 'description', 'type'], prepare: blockEntry },
  remove: { warning: 'Visitors of this gateway can open the content again.' },
});
export const web3: Resource = {
  id: 'web3', title: 'Web3 gateways', noun: 'gateway', about: 'A gateway opens content on IPFS, or the Ethereum network, under a hostname of yours.', path: 'web3/hostnames', scope: 'zone', paging: 'none', key: 'id', name: 'name', needs: 'Web3 Hostnames', offer: { title: 'Web3 gateways are not turned on', text: 'Web3 gateways are an extra that Cloudflare bills by use.' }, dashboard: 'web3',
  columns: [{ label: 'Hostname', path: 'name', sub: 'description' }, { label: 'Opens', path: 'target' }, { label: 'DNSLink', path: 'dnslink', as: 'mono' }, { label: 'Status', path: 'status', as: 'badge' }, { label: 'Added', path: 'created_on', as: 'date' }],
  fields: [
    { path: 'name', label: 'Hostname', placeholder: 'gateway.example.com', on: 'create' },
    { path: 'target', label: 'Opens', type: 'select', options: [['ipfs', 'One website on IPFS'], ['ipfs_universal_path', 'Any content on IPFS'], ['ethereum', 'Ethereum']], value: 'ipfs', hint: 'Any content needs the Enterprise plan.', on: 'create' },
    { path: 'dnslink', label: 'DNSLink', optional: true, placeholder: '/ipns/onboarding.ipfs.cloudflare.com', hint: 'The website on IPFS that this hostname shows.', when: (f) => f.target === 'ipfs' }, NOTE,
  ],
  create: { prepare: (body) => hostBody(body, 'name'), confirm: (body) => `Cloudflare adds DNS records and a certificate for ${body.name}. Traffic beyond the free amount costs money.` },
  edit: { method: 'PATCH' },
  remove: { warning: 'The gateway and its DNS records are deleted, and its address stops working at once.', typed: true },
  actions: [{ label: 'Repair the DNS records', icon: 'refresh', method: 'PATCH', path: '{id}', fixed: {}, done: 'Cloudflare is making the DNS records again', when: (r) => r.status === 'error' }],
  child: blocked,
};
export const specialHostnames: Resource[] = [regional, web3];

export const cloudConnector: Resource = {
  id: 'cloud-connector', title: 'Cloud Connector rules', noun: 'rule', about: 'Cloud Connector rules send some requests to a storage service instead of your server.', path: 'cloud_connector/rules', scope: 'zone', paging: 'none', missing: true, key: 'id', name: 'description', needs: 'Cloud Connector', dashboard: 'rules/cloud-connector',
  columns: [{ label: 'Rule', path: 'description', or: 'id' }, { label: 'Sends to', path: 'provider', labels: { aws_s3: 'Amazon S3', cloudflare_r2: 'Cloudflare R2', gcp_storage: 'Google Cloud Storage', azure_storage: 'Azure Blob Storage', oci_storage: 'Oracle Cloud' }, note: (r) => r.parameters?.host }, { label: 'For requests that match', path: 'expression', as: 'mono' }, { label: 'On', path: 'enabled', as: 'yesno' }],
};
