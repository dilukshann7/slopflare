/** Small lists that belong to pages of other products. */
import { hostBody, isIPv4 } from '../lib/network.ts';
import type { Resource, Row } from '../lib/resource.ts';

const REPORTS = { PHISH: 'Phishing', DMCA: 'Copyright', TM: 'Trademark', GEN: 'General', THREAT: 'Threats', NETWORK: 'Network', REG_WHO: 'Registration data', NCSEI: 'Intimate pictures without consent', EMER: 'Emergency' };
export const abuseReports: Resource = {
  id: 'abuse-reports', title: 'Abuse reports', noun: 'report', about: 'Nobody has reported your domains to Cloudflare.', path: 'abuse-reports', at: 'reports', perPage: 50, key: 'id', name: 'domain', needs: 'Trust and Safety', dashboard: 'abuse-reports',
  hide: ['submitter.email', 'submitter.telephone'],
  columns: [
    { label: 'Domain', path: 'domain', note: (r) => (r.has_pending_notice ? 'Cloudflare will restrict this soon' : undefined) }, { label: 'About', path: 'type', labels: REPORTS }, { label: 'Status', path: 'status', labels: { accepted: 'Accepted', in_review: 'Being checked' } },
    { label: 'Addresses', path: 'urls', as: 'list' }, { label: 'Restrictions', path: 'mitigation_summary.active_count', as: 'num' }, { label: 'Received', path: 'cdate', as: 'date' },
  ],
};

export const nameservers: Resource = {
  id: 'nameservers', title: 'Nameservers', noun: 'nameserver', about: 'Your domains can use nameservers with your own name, such as ns1.example.com.', path: 'custom_ns', paging: 'none', key: 'ns_name', name: 'ns_name', needs: 'Account Settings', offer: { title: 'Your account has no nameservers of its own', text: 'Nameservers with your own name need a domain on the Business or Enterprise plan.' }, dashboard: 'configurations',
  columns: [{ label: 'Name', path: 'ns_name', as: 'mono' }, { label: 'Set', path: 'ns_set' }, { label: 'Addresses', path: 'dns_records.*.value', as: 'list' }],
  fields: [
    { path: 'ns_name', label: 'Name', placeholder: 'ns1.example.com' },
    { path: 'ns_set', label: 'Set', type: 'select', options: ['1', '2', '3', '4', '5'].map((n) => [n, `Set ${n}`]), value: '1', to: Number, hint: 'A domain uses one set, which needs two to five names.' },
  ],
  create: { note: 'Then add the name with its new addresses at the registrar of that domain (glue records). Without them, domains that use the set cannot be found.', prepare: (body) => hostBody(body, 'ns_name', true) },
  remove: { warning: 'Domains that still use this nameserver can go offline. Change their nameservers first. A set with only one name left can no longer be chosen.', typed: true },
};

export const inspection: Resource = {
  id: 'inspection', title: 'Certificates', noun: 'certificate', about: 'Gateway needs a certificate on your devices to look into encrypted traffic. Make one in the dashboard.', path: 'gateway/certificates', paging: 'none', key: 'id', name: 'issuer_org', needs: 'Zero Trust', dashboard: 'https://one.dash.cloudflare.com/',
  columns: [{ label: 'Certificate', path: 'issuer_org', or: 'id', sub: 'id' }, { label: 'Made by', path: 'type', labels: { custom: 'You', gateway_managed: 'Cloudflare' } }, { label: 'State', path: 'binding_status', labels: { pending_deployment: 'Being activated', available: 'Active', pending_deletion: 'Being deactivated', inactive: 'Inactive' } }, { label: 'In use', path: 'in_use', as: 'yesno' }, { label: 'Expires', path: 'expires_on', as: 'date', expires: true }],
};

export const knownNetworks: Resource = {
  id: 'known-networks', title: 'Known networks', noun: 'network', about: 'Devices recognize your office by a server that only answers there. They can then use another profile.', path: 'devices/networks', paging: 'none', key: 'network_id', name: 'name', needs: 'Zero Trust',
  columns: [{ label: 'Name', path: 'name' }, { label: 'Server', path: 'config.tls_sockaddr', as: 'mono' }, { label: 'Fingerprint of its certificate', path: 'config.sha256', as: 'mono' }],
  fields: [
    { path: 'name', label: 'Name', placeholder: 'Head office' },
    { path: 'config.tls_sockaddr', label: 'Server and port', placeholder: '10.0.0.5:3333', hint: 'A server with a TLS certificate that can be reached only inside this network.' },
    { path: 'config.sha256', label: 'SHA-256 fingerprint of its certificate', optional: true, hint: 'Needed if the certificate does not come from a public authority.' },
  ],
  create: { fixed: { type: 'tls' }, prepare: networkBody },
  edit: { method: 'PUT', keep: ['config', 'name', 'type'], prepare: networkBody, confirm: (body, row) => (JSON.stringify(body.config) === JSON.stringify(row?.config) ? undefined : 'Devices that do not find this server get the profile for unknown networks.') },
  remove: { warning: 'Devices in this network get the profile for unknown networks.' },
};
/** Fingerprints are often copied with colons. */
function networkBody(body: Row): Row {
  const config = { ...body.config };
  const [, port] = /^[^\s/]+:(\d{1,5})$/.exec(config.tls_sockaddr) ?? [];
  if (!(Number(port) >= 1 && Number(port) <= 65_535)) throw new Error('Write the server with its port, such as 10.0.0.5:3333.');
  if (config.sha256) config.sha256 = config.sha256.replace(/[:\s]/g, '').toLowerCase();
  if (config.sha256 && !/^[\da-f]{64}$/.test(config.sha256)) throw new Error('A SHA-256 fingerprint has 64 characters from 0 to 9 and a to f.');
  return { ...body, config };
}

export const servers: Resource = {
  id: 'servers', title: 'Servers', noun: 'server', about: 'People reach these servers through Access, for example over SSH.', path: 'infrastructure/targets', perPage: 100, key: 'id', name: 'hostname', needs: 'Zero Trust',
  columns: [{ label: 'Name', path: 'hostname' }, { label: 'IPv4', path: 'ip.ipv4.ip_addr', as: 'mono' }, { label: 'IPv6', path: 'ip.ipv6.ip_addr', as: 'mono' }, { label: 'Found by', path: 'target_type', labels: { ip: 'Address', hostname: 'Hostname' } }, { label: 'Added', path: 'created_at', as: 'date' }, { label: 'Changed', path: 'modified_at', as: 'date' }],
  fields: [
    { path: 'hostname', label: 'Name', placeholder: 'production-server', hint: 'Letters, numbers, dots and hyphens. Applications find the server by this name.' },
    { path: 'ip.ipv4.ip_addr', label: 'IPv4 address', placeholder: '10.0.0.12' },
    { path: 'ip.ipv4.virtual_network_id', label: 'Virtual network', type: 'select', optional: true, from: { path: 'teamnet/virtual_networks', value: 'id', label: 'name', perPage: 100, query: { is_deleted: false } }, when: (f) => !!f['ip.ipv4.ip_addr'] },
  ],
  create: { note: 'Then add an application for it under Access in the dashboard.', prepare: serverBody },
  edit: {
    method: 'PUT', keep: ['hostname', 'ip', 'tags', 'target_type'], prepare: serverBody, when: (r) => r.target_type !== 'hostname', closed: { text: 'This server is found by its hostname. Change it in the dashboard.', url: 'https://one.dash.cloudflare.com/' },
    confirm: (body, row) => (body.hostname !== row?.hostname ? 'Applications find the server by its name. With another name, people may lose access.' : JSON.stringify(body.ip) !== JSON.stringify(row?.ip) ? 'People who connect to this server reach the new address from now on.' : undefined),
  },
  remove: { warning: 'People can no longer connect to this server through Access. The server itself does not change.' },
};
function serverBody(body: Row, { row }: { row?: Row }): Row {
  if (body.hostname !== row?.hostname && !/^[a-z\d]([a-z\d.-]*[a-z\d])?$/i.test(body.hostname)) throw new Error('The name can have letters, numbers, dots and hyphens.');
  const address = body.ip?.ipv4?.ip_addr;
  if (address !== row?.ip?.ipv4?.ip_addr && !isIPv4(address)) throw new Error('Enter an IPv4 address, such as 10.0.0.12.');
  return body;
}
