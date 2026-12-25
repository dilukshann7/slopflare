import type { Resource, Row } from '../lib/resource.ts';

const isV4 = (text: string) => /^(25[0-5]|2[0-4]\d|1?\d?\d)(\.(25[0-5]|2[0-4]\d|1?\d?\d)){3}$/.test(text);
const isV6 = (text: string) => /^[\da-f:.]+$/i.test(text) && text.split(':').length > 2 && !text.includes(':::');

/** Why Cloudflare would not accept this address range for zone transfers, or null. */
export function rangeProblem(range: string): string | null {
  const [address, bits, ...rest] = range.trim().split('/');
  const v4 = isV4(address);
  if (rest.length || !(v4 || isV6(address)) || (bits !== undefined && !(/^\d+$/.test(bits) && Number(bits) <= (v4 ? 32 : 128)))) return `“${range}” is not an address range, such as 192.0.2.0/28.`;
  if (bits !== undefined && Number(bits) < (v4 ? 24 : 64)) return `This range is too large. Cloudflare accepts at most /${v4 ? 24 : 64}.`;
  return null;
}
const checkRange = (body: Row): Row => {
  const problem = rangeProblem(String(body.ip_range ?? ''));
  if (problem) throw new Error(problem);
  return body;
};

/** Checks what Cloudflare would refuse, or would only notice when it transfers records. */
export const checkPeer = (body: Row): Row => {
  if (body.ip && !(isV4(body.ip) || isV6(body.ip))) throw new Error(`“${body.ip}” is not an IP address.`);
  if (body.port !== undefined && !(Number.isInteger(body.port) && body.port >= 1 && body.port <= 65_535)) throw new Error('Port must be a whole number from 1 to 65535.');
  return body;
};

/** A random secret for a TSIG key, as long as its hash. */
export function newSecret(algo: string): string {
  const bits = Number(/(\d{3})/.exec(algo)?.[1] ?? 256);
  return btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(bits / 8))));
}

/* ---------- Zone transfers, for the whole account ---------- */

const TSIGS = 'secondary_dns/tsigs';

/** Added on the page itself, because Cloudflare takes only the name of a new peer and the rest afterwards. */
export const peers: Resource = {
  id: 'peers', title: 'Peers', noun: 'peer', path: 'secondary_dns/peers', paging: 'none', key: 'id', name: 'name', needs: 'Account Settings',
  about: 'A peer is a nameserver of another provider that takes part in zone transfers.',
  columns: [
    { label: 'Name', path: 'name' },
    { label: 'IP address', path: 'ip', as: 'mono' },
    { label: 'Port', path: 'port' },
    { label: 'TSIG key', path: 'tsig_id' },
    { label: 'Changes first', path: 'ixfr_enable', as: 'yesno' },
  ],
  fields: [
    { path: 'name', label: 'Name', placeholder: 'My other provider' },
    { path: 'ip', label: 'IP address', optional: true, placeholder: '192.0.2.53', hint: 'Cloudflare gets records from it, or tells it about changes. Needed for incoming transfers.' },
    { path: 'port', label: 'Port', type: 'number', value: '53', optional: true },
    { path: 'tsig_id', label: 'TSIG key', type: 'select', optional: true, from: { path: TSIGS, value: 'id', label: 'name', hide: ['secret'] }, hint: 'Signs the transfers, so that nobody else can take part.' },
    { path: 'ixfr_enable', label: 'Ask for changes first', type: 'switch', hint: 'For incoming transfers. Cloudflare then asks for what has changed (IXFR), and not always for all records (AXFR).' },
  ],
  edit: { method: 'PUT', keep: ['name', 'ip', 'port', 'tsig_id', 'ixfr_enable'], prepare: checkPeer },
  remove: { warning: 'Domains that use this peer no longer exchange records with it.' },
};

export const acls: Resource = {
  id: 'acls', title: 'Allowed addresses', noun: 'range', path: 'secondary_dns/acls', paging: 'none', key: 'id', name: 'name', needs: 'Account Settings',
  about: 'Nameservers with these addresses may request all records of your domains, or tell Cloudflare about changes.',
  columns: [{ label: 'Name', path: 'name' }, { label: 'Range', path: 'ip_range', as: 'mono' }],
  fields: [
    { path: 'name', label: 'Name', placeholder: 'Nameservers of my other provider' },
    { path: 'ip_range', label: 'Range', placeholder: '192.0.2.0/28', hint: 'At most /24 for IPv4 and /64 for IPv6.' },
  ],
  create: {
    label: 'Allow a range', prepare: checkRange,
    note: 'This applies to every domain of the account that has outgoing zone transfers.',
    confirm: (body) => `Servers in ${body.ip_range} can then request every DNS record of all domains in this account that have outgoing zone transfers.`,
  },
  edit: { method: 'PUT', keep: ['name', 'ip_range'], prepare: checkRange },
  remove: { warning: 'Nameservers in this range can no longer request your records, for any domain of the account. Their copies expire after some time.' },
};

export const tsigs: Resource = {
  id: 'tsigs', title: 'TSIG keys', noun: 'key', path: TSIGS, paging: 'none', key: 'id', name: 'name', needs: 'Account Settings', hide: ['secret'],
  about: 'A TSIG key signs zone transfers. Both sides use the same name, algorithm and secret.',
  columns: [{ label: 'Name', path: 'name', as: 'mono' }, { label: 'Algorithm', path: 'algo', as: 'mono' }],
  fields: [
    { path: 'name', label: 'Name', placeholder: 'tsig.example.com.', hint: 'Written like a domain name. It must be exactly the same at your other provider.' },
    { path: 'algo', label: 'Algorithm', value: 'hmac-sha512.', hint: 'The same as at your other provider, with a dot at the end.' },
    { path: 'secret', label: 'Secret', type: 'secret', optional: true, hint: 'Leave empty to make a new one. It is shown once, so that you can copy it to your other provider.' },
  ],
  create: {
    label: 'Add TSIG key', reveal: [['secret', 'Secret']],
    prepare: (body) => {
      if (!/^([\w-]+\.)*[\w-]+\.?$/.test(body.name)) throw new Error('Write the name like a domain name, such as tsig.example.com.');
      return { ...body, secret: body.secret ?? newSecret(body.algo) };
    },
  },
  remove: { warning: 'Peers that use this key can no longer transfer records until both sides have another one.' },
};

/* ---------- Leaked password checks ---------- */

export const detections: Resource = {
  id: 'detections', title: 'Your own sign-in forms', noun: 'form', path: 'leaked-credential-checks/detections', scope: 'zone', paging: 'none', key: 'id', name: 'username', needs: 'Zone WAF',
  about: 'Cloudflare finds the user name and password of common software and forms by itself. For other forms, say where they are. This is part of the Enterprise plan.',
  columns: [{ label: 'User name', path: 'username', as: 'mono' }, { label: 'Password', path: 'password', as: 'mono' }],
  fields: [
    { path: 'username', label: 'Place of the user name', placeholder: 'lookup_json_string(http.request.body.raw, "user")', hint: 'An expression in Cloudflare’s Rules language. The example reads “user” from a JSON body.' },
    { path: 'password', label: 'Place of the password', optional: true, placeholder: 'lookup_json_string(http.request.body.raw, "secret")', hint: 'For a normal web form: url_decode(http.request.body.form["secret"][0])' },
  ],
  create: { label: 'Add sign-in form' },
  edit: { method: 'PUT', keep: ['username', 'password'] },
  remove: { warning: 'Cloudflare no longer looks for leaked passwords in this form, unless it finds the fields by itself.' },
};
