/** Policies of Gateway: what their conditions mean, how they are put together, and in which order they count. */
import type { Row } from './resource.ts';

export type Kind = 'dns' | 'l4' | 'http' | 'dns_resolver' | 'egress';
/** The three texts of a policy. All of them have to match. */
export type Part = 'traffic' | 'identity' | 'device_posture';
export const PARTS: Part[] = ['traffic', 'identity', 'device_posture'];

export interface Policy extends Row {
  id: string;
  name: string;
  action: string;
  enabled?: boolean;
  description?: string;
  filters?: Kind[];
  traffic?: string;
  identity?: string;
  device_posture?: string;
  precedence?: number;
  read_only?: boolean;
  rule_settings?: Row | null;
  schedule?: Row | null;
  expiration?: { expires_at?: string; duration?: number; expired?: boolean } | null;
}
export const kindOf = (p: Pick<Policy, 'filters'>): Kind => p.filters?.[0] ?? 'dns';

/** In the order in which Gateway looks at them. */
export const KINDS: Record<Kind, { title: string; all: string; one: string; about: string }> = {
  dns: { title: 'DNS', all: 'DNS lookups', one: 'DNS lookup', about: 'Decides before a page opens, for every program. It only knows the name of the domain.' },
  l4: { title: 'Network', all: 'network connections', one: 'connection', about: 'Decides about addresses, ports and protocols.' },
  http: { title: 'Web', all: 'web requests', one: 'web request', about: 'Looks into pages, uploads and downloads. HTTPS has to be inspected for that.' },
  dns_resolver: { title: 'Resolver', all: 'DNS lookups', one: 'DNS lookup', about: 'Chooses which DNS server answers. Needs an Enterprise plan.' },
  egress: { title: 'Exit address', all: 'connections', one: 'connection', about: 'Chooses the address with which traffic leaves Cloudflare. Needs an Enterprise plan.' },
};
export const KIND_IDS = Object.keys(KINDS) as Kind[];

/* ---------- What a policy can do ---------- */

interface ActionInfo { label: string; status: string; says: string; hint?: string }
/** `says` begins the sentence about the policy. */
export const ACTIONS: Record<string, ActionInfo> = {
  block: { label: 'Block', status: 'block', says: 'Blocks' },
  allow: { label: 'Allow', status: 'allow', says: 'Allows', hint: 'For what fits, the policies below are not looked at any more.' },
  isolate: { label: 'Isolate', status: 'pending', says: 'Opens in an isolated browser:', hint: 'The page runs at Cloudflare, and people see only a picture of it. Needs Browser Isolation, which costs extra.' },
  noisolate: { label: 'Do not isolate', status: 'log', says: 'Opens without isolation:' },
  off: { label: 'Do not inspect', status: 'bypass', says: 'Does not look into', hint: 'For apps that break when their encryption is opened. No other web policy, virus scan or log counts for this traffic.' },
  noscan: { label: 'Do not scan', status: 'bypass', says: 'Does not look for viruses in' },
  redirect: { label: 'Redirect', status: 'pending', says: 'Sends people somewhere else from', hint: 'People land on another page.' },
  quarantine: { label: 'Quarantine', status: 'pending', says: 'Tries files in a sandbox first from', hint: 'Downloads are opened in a safe place before people get them. Needs an addon for Enterprise plans.' },
  forward: { label: 'Hand to a Worker', status: 'pending', says: 'Hands to a Worker:' },
  safesearch: { label: 'Safe search', status: 'allow', says: 'Turns on safe search for', hint: 'Google, Bing, Yandex, YouTube and DuckDuckGo leave out offensive results.' },
  ytrestricted: { label: 'YouTube restricted', status: 'allow', says: 'Turns on the restricted mode of YouTube for' },
  override: { label: 'Override', status: 'pending', says: 'Gives another answer to', hint: 'The DNS lookup is answered with what you enter below.' },
  l4_override: { label: 'Override', status: 'pending', says: 'Sends to another server:', hint: 'The connection goes to the address that you enter below.' },
  resolve: { label: 'Resolve', status: 'pending', says: 'Asks another DNS server about' },
  egress: { label: 'Exit address', status: 'pending', says: 'Chooses the exit address for' },
  scan: { label: 'Scan', status: 'allow', says: 'Looks for viruses in' },
  on: { label: 'Inspect', status: 'allow', says: 'Looks into' },
};
export const actionOf = (action: string): ActionInfo => ACTIONS[action] ?? { label: action, status: 'log', says: `${action}:` };
/** What can be chosen for each kind of traffic. Others stay as they are when such a policy is changed. */
export const OFFERED: Record<Kind, string[]> = {
  dns: ['block', 'allow', 'override', 'safesearch', 'ytrestricted'],
  l4: ['block', 'allow', 'l4_override'],
  http: ['block', 'allow', 'off', 'isolate', 'noisolate', 'noscan', 'redirect', 'quarantine'],
  dns_resolver: ['resolve'],
  egress: ['egress'],
};
/** The settings that Cloudflare documents for one action only. They are left out when the action changes, because Cloudflare refuses them then. */
const BELONGS: Record<string, string[]> = {
  add_headers: ['allow'], set_headers: ['allow'], delete_headers: ['allow'], untrusted_cert: ['allow'], check_session: ['allow'], insecure_disable_dnssec_validation: ['allow'], biso_admin_controls: ['isolate'], block_page: ['block'], block_page_enabled: ['block'], block_reason: ['block'], notification_settings: ['block'],
  override_host: ['override'], override_ips: ['override'], l4override: ['l4_override'], redirect: ['redirect'], quarantine: ['quarantine'], forward: ['forward'], egress: ['egress'], dns_resolvers: ['resolve'], resolve_dns_internally: ['resolve'], resolve_dns_through_cloudflare: ['resolve'],
};

/* ---------- What a condition can look at ---------- */

/** Where the names behind the IDs come from. */
export type Source = 'content' | 'security' | 'apps' | 'types' | 'lists' | 'locations' | 'checks' | 'networks' | 'profiles';
/** The names by ID. Null if they could not be loaded, undefined while they are on their way. */
export type Names = Partial<Record<Source, [id: string, name: string][] | null>>;

export interface Selector {
  id: string;
  label: string;
  group: string;
  part: Part;
  kinds: Kind[];
  /** The name in expressions. Cloudflare still understands the older ones. */
  field: string;
  older?: string[];
  /** It holds several values, so that "any" of them has to match. */
  several?: true;
  /** Yes or no. `bare` ones have no value at all. */
  flag?: 'value' | 'bare';
  /** Numbers and IP addresses stand without quotation marks. */
  raw?: 'number' | 'ip';
  from?: Source;
  options?: [string, string][];
  /** Kind of list that can be used here. */
  list?: string;
  pattern?: true;
  /** For the middle of a sentence, with the value behind it. The second one says the opposite. */
  says: [yes: string, no: string];
  placeholder?: string;
  hint?: string;
}

const FILTERS: Kind[] = ['dns', 'l4', 'http'], ALL = KIND_IDS, PROXY: Kind[] = ['l4', 'http', 'egress'];
const CONTINENTS: [string, string][] = [['AF', 'Africa'], ['AN', 'Antarctica'], ['AS', 'Asia'], ['EU', 'Europe'], ['NA', 'North America'], ['OC', 'Oceania'], ['SA', 'South America']];
export const SYSTEMS: [string, string][] = [['windows', 'Windows'], ['mac', 'macOS'], ['linux', 'Linux'], ['ios', 'iOS'], ['android', 'Android'], ['chromeos', 'ChromeOS']];
const FILES: [string, string][] = [['executable', 'Programs, all kinds'], ['compressed', 'Archives, all kinds'], ['documents', 'Documents, all kinds'], ['image', 'Pictures, all kinds'], ['unscannable', 'Files with a password'], ...['exe', 'msi', 'dll', 'dmg', 'pkg', 'jar', 'zip', 'rar', '7z', 'gz', 'pdf', 'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'png', 'jpg', 'gif', 'torrent'].map((f): [string, string] => [f, f.toUpperCase()])];
const texts = (...values: string[]): [string, string][] => values.map((v) => [v, v.toUpperCase()]);

const is = (what: string): [string, string] => [`${what} is`, `${what} is not`];

export const SELECTORS: Selector[] = [
  { id: 'domain', label: 'Domain', group: 'Where it goes', part: 'traffic', kinds: [...FILTERS, 'dns_resolver', 'egress'], field: 'domains', older: ['dns.domains', 'http.conn.domains', 'http.request.domains', 'net.fqdn.domains'], several: true, list: 'DOMAIN', pattern: true, says: is('the domain'), placeholder: 'example.com', hint: 'Also counts for everything below it, such as www.example.com.' },
  { id: 'host', label: 'Exact hostname', group: 'Where it goes', part: 'traffic', kinds: [...FILTERS, 'dns_resolver', 'egress'], field: 'host', older: ['dns.fqdn', 'http.conn.hostname', 'http.request.host', 'net.fqdn.host'], list: 'DOMAIN', pattern: true, says: is('the hostname'), placeholder: 'files.example.com', hint: 'Only this name, and nothing below it.' },
  { id: 'security', label: 'Danger', group: 'Where it goes', part: 'traffic', kinds: [...FILTERS, 'dns_resolver'], field: 'security_categories', older: ['dns.security_category', 'http.conn.security_category', 'http.request.uri.security_category', 'net.fqdn.security_category'], several: true, raw: 'number', from: 'security', says: is('the danger') },
  { id: 'content', label: 'Kind of website', group: 'Where it goes', part: 'traffic', kinds: [...FILTERS, 'dns_resolver'], field: 'content_categories', older: ['dns.content_category', 'http.conn.content_category', 'http.request.uri.content_category', 'net.fqdn.content_category'], several: true, raw: 'number', from: 'content', says: is('the kind of website') },
  { id: 'app', label: 'App', group: 'Where it goes', part: 'traffic', kinds: [...FILTERS, 'egress'], field: 'app.ids', several: true, raw: 'number', from: 'apps', says: is('the app') },
  { id: 'app-type', label: 'Kind of app', group: 'Where it goes', part: 'traffic', kinds: FILTERS, field: 'app.type.ids', several: true, raw: 'number', from: 'types', says: is('the kind of app') },
  { id: 'app-status', label: 'Your decision about the app', group: 'Where it goes', part: 'traffic', kinds: ['http'], field: 'app.statuses', several: true, options: [['approved', 'Approved'], ['unapproved', 'Not approved'], ['in review', 'In review'], ['unreviewed', 'Not looked at']], says: ['the app is marked as', 'the app is not marked as'], hint: 'You decide this under Apps.' },
  { id: 'ip-to', label: 'IP address of the server', group: 'Where it goes', part: 'traffic', kinds: PROXY, field: 'ip.dst', older: ['net.dst.ip', 'http.conn.dst_ip'], raw: 'ip', list: 'IP', says: is('the IP address of the server'), placeholder: '10.0.0.0/8' },
  { id: 'port', label: 'Port of the server', group: 'Where it goes', part: 'traffic', kinds: ['l4', 'egress'], field: 'net.dst.port', raw: 'number', says: is('the port'), placeholder: '22' },
  { id: 'country-to', label: 'Country of the server', group: 'Where it goes', part: 'traffic', kinds: PROXY, field: 'ip.dst.country', older: ['net.dst.geo.country', 'http.dst_ip.geo.country'], options: [], says: is('the country of the server') },
  { id: 'sni', label: 'Domain in the TLS handshake', group: 'Where it goes', part: 'traffic', kinds: ['l4', 'egress'], field: 'net.sni.domains', several: true, list: 'DOMAIN', pattern: true, says: is('the domain in the TLS handshake'), placeholder: 'example.com' },
  { id: 'answer-ip', label: 'IP address in the answer', group: 'Where it goes', part: 'traffic', kinds: ['dns'], field: 'dns.resolved_ips', several: true, raw: 'ip', list: 'IP', says: is('the IP address in the answer'), placeholder: '192.0.2.0/24' },
  { id: 'answer-country', label: 'Country of the answer', group: 'Where it goes', part: 'traffic', kinds: ['dns'], field: 'dns.dst.geo.country', options: [], says: is('the country of the answer') },
  { id: 'network', label: 'Virtual network', group: 'Where it goes', part: 'traffic', kinds: ['l4', 'http', 'egress'], field: 'vnet.id', older: ['net.vnet_id', 'http.conn.vnet_id'], from: 'networks', says: is('the virtual network') },
  { id: 'private', label: 'Private app of Access', group: 'Where it goes', part: 'traffic', kinds: ['l4', 'http'], field: 'access.private_app', flag: 'bare', says: ['it goes to a private app of Access', 'it goes to no private app of Access'] },

  { id: 'url', label: 'Address (URL)', group: 'What it is', part: 'traffic', kinds: ['http'], field: 'http.request.uri', list: 'URL', pattern: true, says: is('the address'), placeholder: 'https://example.com/games', hint: 'Capital letters count.' },
  { id: 'path', label: 'Path of the address', group: 'What it is', part: 'traffic', kinds: ['http'], field: 'http.request.uri.path', pattern: true, says: is('the path'), placeholder: '/upload' },
  { id: 'method', label: 'HTTP method', group: 'What it is', part: 'traffic', kinds: ['http'], field: 'http.request.method', options: texts('GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'), says: is('the method') },
  { id: 'upload', label: 'Uploaded file', group: 'What it is', part: 'traffic', kinds: ['http'], field: 'http.upload.file.types', several: true, options: FILES, says: is('the uploaded file') },
  { id: 'download', label: 'Downloaded file', group: 'What it is', part: 'traffic', kinds: ['http'], field: 'http.download.file.types', several: true, options: FILES, says: is('the downloaded file') },
  { id: 'dlp', label: 'Confidential data', group: 'What it is', part: 'traffic', kinds: ['http'], field: 'dlp.profiles', several: true, from: 'profiles', says: ['it holds data of the profile', 'it holds no data of the profile'], hint: 'The profiles come from Data loss prevention.' },
  { id: 'websocket', label: 'WebSocket', group: 'What it is', part: 'traffic', kinds: ['http'], field: 'ws.upgrade', flag: 'bare', says: ['it opens a WebSocket', 'it opens no WebSocket'] },
  { id: 'record', label: 'Type of DNS record', group: 'What it is', part: 'traffic', kinds: ['dns', 'dns_resolver'], field: 'dns.query_rtype', options: texts('A', 'AAAA', 'CNAME', 'HTTPS', 'MX', 'NS', 'PTR', 'SRV', 'SVCB', 'TXT'), says: is('the type of record') },
  { id: 'protocol', label: 'Transport protocol', group: 'What it is', part: 'traffic', kinds: ['l4', 'egress'], field: 'net.protocol', options: [['tcp', 'TCP'], ['udp', 'UDP'], ['icmp', 'ICMP'], ['icmpv6', 'ICMPv6']], says: is('the transport') },
  { id: 'detected', label: 'Detected protocol', group: 'What it is', part: 'traffic', kinds: ['l4'], field: 'net.detected_protocol', older: ['net.protocol.detection'], options: [['http', 'HTTP'], ['http2', 'HTTP/2'], ['ssh', 'SSH'], ['tls', 'TLS'], ['dcerpc', 'DCE/RPC'], ['mqtt', 'MQTT']], says: is('the protocol'), hint: 'Needs “Detect protocols” under Settings.' },

  { id: 'location', label: 'DNS location', group: 'Where it comes from', part: 'traffic', kinds: ['dns', 'dns_resolver'], field: 'dns.location', from: 'locations', says: ['it comes from', 'it does not come from'] },
  { id: 'ip-from', label: 'Public IP address', group: 'Where it comes from', part: 'traffic', kinds: ALL, field: 'ip.src', older: ['dns.src_ip', 'net.src.ip', 'http.conn.src_ip'], raw: 'ip', list: 'IP', says: is('its public IP address'), placeholder: '203.0.113.7' },
  { id: 'ip-inside', label: 'IP address inside the network', group: 'Where it comes from', part: 'traffic', kinds: ALL, field: 'ip.src_internal', older: ['dns.src_internal_ip', 'net.src.internal_src_ip', 'http.conn.internal_src_ip'], raw: 'ip', list: 'IP', says: is('its inside IP address'), placeholder: '192.168.0.0/16' },
  { id: 'country-from', label: 'Country', group: 'Where it comes from', part: 'traffic', kinds: ALL, field: 'ip.src.country', older: ['dns.src.geo.country', 'net.src.geo.country', 'http.src_ip.geo.country'], options: [], says: ['it comes from', 'it does not come from'] },
  { id: 'continent-from', label: 'Continent', group: 'Where it comes from', part: 'traffic', kinds: ALL, field: 'ip.src.continent', older: ['dns.src.geo.continent', 'net.src.geo.continent', 'http.src_ip.geo.continent'], options: CONTINENTS, says: ['it comes from', 'it does not come from'] },

  { id: 'email', label: 'Email address', group: 'Person', part: 'identity', kinds: ALL, field: 'identity.email', list: 'EMAIL', pattern: true, says: is('the email address'), placeholder: 'ana@example.com' },
  { id: 'group', label: 'Group by name', group: 'Person', part: 'identity', kinds: ALL, field: 'identity.groups.name', several: true, says: ['the person is in the group', 'the person is not in the group'], placeholder: 'Finance', hint: 'The name as your login method knows it.' },
  { id: 'group-id', label: 'Group by ID', group: 'Person', part: 'identity', kinds: ALL, field: 'identity.groups.id', several: true, says: ['the person is in the group with the ID', 'the person is not in the group with the ID'], placeholder: 'f1a2b3c4' },
  { id: 'group-email', label: 'Group by email address', group: 'Person', part: 'identity', kinds: ALL, field: 'identity.groups.email', several: true, says: ['the person is in the group', 'the person is not in the group'], placeholder: 'finance@example.com' },
  { id: 'person', label: 'Name', group: 'Person', part: 'identity', kinds: ALL, field: 'identity.name', pattern: true, says: is('the name of the person'), placeholder: 'Ana Perera' },
  { id: 'system', label: 'Operating system', group: 'Device', part: 'identity', kinds: ALL, field: 'device.os.type', options: SYSTEMS, says: ['the device runs', 'the device does not run'] },
  { id: 'device', label: 'Name of the device', group: 'Device', part: 'identity', kinds: ALL, field: 'device.name', pattern: true, says: is('the name of the device'), placeholder: 'RECEPTION-01' },
  { id: 'serial', label: 'Serial number', group: 'Device', part: 'identity', kinds: ALL, field: 'device.serial_number', list: 'SERIAL', says: is('the serial number'), placeholder: 'C02XL0GZJGH5' },
  { id: 'tag', label: 'Tag of the device', group: 'Device', part: 'identity', kinds: ALL, field: 'device.tags', says: ['the device has the tag', 'the device does not have the tag'], placeholder: 'location=warehouse', hint: 'Name and value of one tag. You give tags on the page of a device.' },

  { id: 'passed', label: 'Passed the check', group: 'Posture checks', part: 'device_posture', kinds: ['l4', 'http', 'egress'], field: 'device_posture.checks.passed', several: true, from: 'checks', says: ['the device passed the check', 'the device did not pass the check'] },
  { id: 'failed', label: 'Failed the check', group: 'Posture checks', part: 'device_posture', kinds: ['l4', 'http', 'egress'], field: 'device_posture.checks.failed', several: true, from: 'checks', says: ['the device failed the check', 'the device did not fail the check'] },
];
export const selectorOf = (id: string) => SELECTORS.find((s) => s.id === id)!;
export const selectorsFor = (kind: Kind, part: Part) => SELECTORS.filter((s) => s.part === part && s.kinds.includes(kind));
const BY_FIELD = new Map(SELECTORS.flatMap((s) => [s.field, ...(s.older ?? [])].map((f) => [f, s] as const)));

export type Op = 'is' | 'not' | 'list' | '!list' | 'like' | '!like' | 'yes' | 'no' | 'over' | 'under';
export const OPS: Record<Op, string> = { is: 'is one of', not: 'is none of', list: 'is in the list', '!list': 'is not in the list', like: 'matches the pattern', '!like': 'does not match the pattern', yes: 'is so', no: 'is not so', over: 'is at least', under: 'is at most' };
export const opsOf = (s: Selector): Op[] => (s.flag ? ['yes', 'no'] : [...(['is', 'not'] as Op[]), ...(s.list ? (['list', '!list'] as Op[]) : []), ...(s.pattern ? (['like', '!like'] as Op[]) : []), ...(s.id === 'port' ? (['over', 'under'] as Op[]) : [])]);
/** Only one value makes sense. */
export const single = (c: Pick<Condition, 'field' | 'op'>) => ['list', '!list', 'like', '!like', 'over', 'under'].includes(c.op) || c.field === 'tag';

export interface Condition { field: string; op: Op; values: string[] }
/** One of the groups has to match, and in a group all of its conditions. */
export type Groups = Condition[][];

/* ---------- Writing ---------- */

const quote = (text: string) => `"${text.replace(/[\\"]/g, '\\$&')}"`;
function writeCondition({ field, op, values }: Condition): string {
  const s = selectorOf(field), no = op === 'not' || op === '!list' || op === '!like' || op === 'no';
  if (s.flag) return no ? `not(${s.field})` : s.field;
  if (field === 'tag') { const [, key, value] = /^([^=]*)=(.*)$/s.exec(values[0]) ?? ['', '', values[0]]; return `device.tags[${quote(key.trim())}] ${no ? '!=' : '=='} ${quote(value.trim())}`; }
  const one = (v: string) => (s.raw ? v : quote(v));
  // A range of addresses is only understood inside of braces.
  const test = op.endsWith('list') ? `in $${values[0]}` : op.endsWith('like') ? `matches ${quote(values[0])}` : op === 'over' ? `>= ${values[0]}` : op === 'under' ? `<= ${values[0]}` : values.length === 1 && s.raw !== 'ip' ? `== ${one(values[0])}` : `in {${values.map(one).join(' ')}}`;
  const text = s.several ? `any(${s.field}[*] ${test})` : `${s.field} ${test}`;
  return no ? `not(${text})` : text;
}
export const write = (groups: Groups) => groups.map((g) => (groups.length > 1 && g.length > 1 ? `(${g.map(writeCondition).join(' and ')})` : g.map(writeCondition).join(' and '))).join(' or ');

/* ---------- Reading ---------- */

const TOKEN = /\s*(?:("(?:[^"\\]|\\.)*")|(\$[\w-]+)|(==|!=|>=|<=|&&|\|\||[(){}[\],!<>~])|([\w.:/*-]+))/y;
function tokens(text: string): string[] | null {
  const list: string[] = [];
  TOKEN.lastIndex = 0;
  while (TOKEN.lastIndex < text.length) {
    if (!text.slice(TOKEN.lastIndex).trim()) break;
    const found = TOKEN.exec(text);
    if (!found) return null;
    list.push(found[1] ?? found[2] ?? found[3] ?? found[4]);
  }
  return list;
}
const unquote = (t: string) => t.slice(1, -1).replace(/\\(.)/g, '$1');
const AND = new Set(['and', '&&']), OR = new Set(['or', '||']), NOT = new Set(['not', '!']);
const TESTS: Record<string, string> = { '==': 'eq', eq: 'eq', '!=': 'ne', ne: 'ne', in: 'in', matches: 'like', '~': 'like', '>=': 'ge', ge: 'ge', '<=': 'le', le: 'le', '>': 'gt', gt: 'gt', '<': 'lt', lt: 'lt' };
const FLIP: Record<Op, Op> = { is: 'not', not: 'is', list: '!list', '!list': 'list', like: '!like', '!like': 'like', yes: 'no', no: 'yes', over: 'under', under: 'over' };

/** The conditions behind an expression. Null if they cannot be shown one by one, because somebody wrote them by hand in another way. */
export function read(expression = ''): Groups | null {
  if (!expression.trim()) return [];
  const list = tokens(expression);
  if (!list) return null;
  let at = 0;
  class Unknown extends Error {}
  const peek = () => list[at], next = () => { if (at >= list.length) throw new Unknown(); return list[at++]; };
  const expect = (t: string) => { if (next() !== t) throw new Unknown(); };
  const value = (s: Selector) => { const t = next(); if (/^["]/.test(t)) return unquote(t); if (s.raw && /^[\w.:/-]+$/.test(t)) return t; throw new Unknown(); };
  /** The name of a field, with the brackets that say "all of its values" left out. */
  const field = (): { s: Selector; several: boolean } | { tag: string } => {
    let name = next(), several = false;
    while (peek() === '[') {
      next();
      const inside = next();
      expect(']');
      if (name === 'device.tags' && inside.startsWith('"')) return { tag: unquote(inside) };
      if (inside !== '*') throw new Unknown();
      several = true;
      if (peek()?.startsWith('.')) name += next();
    }
    const s = BY_FIELD.get(name);
    if (!s) throw new Unknown();
    return { s, several };
  };
  const test = (inAny: boolean): Condition => {
    const found = field();
    if ('tag' in found) {
      const op = TESTS[next()];
      if (op !== 'eq' && op !== 'ne') throw new Unknown();
      const t = next();
      if (!t.startsWith('"')) throw new Unknown();
      return { field: 'tag', op: op === 'eq' ? 'is' : 'not', values: [`${found.tag}=${unquote(t)}`] };
    }
    const { s, several } = found;
    // One value can be looked at like several, but not the other way round.
    if (several !== inAny || (s.several && !several)) throw new Unknown();
    if (s.flag && !TESTS[peek() ?? '']) return { field: s.id, op: 'yes', values: [] };
    const op = TESTS[next()];
    if (op === 'in') {
      if (peek()?.startsWith('$')) return { field: s.id, op: s.list ? 'list' : (() => { throw new Unknown(); })(), values: [next().slice(1)] };
      expect('{');
      const values: string[] = [];
      while (peek() !== '}') { if (peek() === ',') next(); else values.push(value(s)); }
      next();
      if (!values.length) throw new Unknown();
      return { field: s.id, op: 'is', values };
    }
    if (op === 'like' && s.pattern) { const t = next(); if (!t.startsWith('"')) throw new Unknown(); return { field: s.id, op: 'like', values: [unquote(t)] }; }
    // Any value that is different is not the same as no value that is equal.
    if (op === 'eq' || (op === 'ne' && !several)) return { field: s.id, op: op === 'eq' ? 'is' : 'not', values: [value(s)] };
    if ((op === 'ge' || op === 'le') && s.id === 'port') return { field: s.id, op: op === 'ge' ? 'over' : 'under', values: [value(s)] };
    throw new Unknown();
  };
  const unary = (): Groups => {
    const t = peek();
    if (t !== undefined && NOT.has(t)) {
      next();
      const inner = unary();
      if (inner.length !== 1 || inner[0].length !== 1 || ['over', 'under'].includes(inner[0][0].op)) throw new Unknown();
      return [[{ ...inner[0][0], op: FLIP[inner[0][0].op] }]];
    }
    if (t === '(') { next(); const inner = or(); expect(')'); return inner; }
    if (t === 'any') { next(); expect('('); const c = test(true); expect(')'); return [[c]]; }
    return [[test(false)]];
  };
  const and = (): Groups => {
    let left = unary();
    while (peek() !== undefined && AND.has(peek())) {
      next();
      const right = unary();
      if (left.length !== 1 || right.length !== 1) throw new Unknown();
      left = [[...left[0], ...right[0]]];
    }
    return left;
  };
  const or = (): Groups => {
    let left = and();
    while (peek() !== undefined && OR.has(peek())) { next(); left = [...left, ...and()]; }
    return left;
  };
  try {
    const groups = or();
    return at === list.length ? groups : null;
  } catch (error) {
    if (error instanceof Unknown) return null;
    throw error;
  }
}

/* ---------- Checking ---------- */

const IPV4 = /^(?:(?:25[0-5]|2[0-4]\d|1?\d?\d)(?:\.(?!$)|(?=\/|$))){4}(?:\/(?:3[0-2]|[12]?\d))?$/, IPV6 = /^[\da-f:]*:[\da-f:.]*(?:\/(?:12[0-8]|1[01]\d|\d?\d))?$/i;
export const isAddress = (text: string) => IPV4.test(text) || (IPV6.test(text) && text.split(':').length <= 9);
const NAME = /^(?=.{1,253}$)(?:\*\.)?(?:[a-z\d_](?:[a-z\d_-]{0,61}[a-z\d_])?\.)*[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?$/i;
export function conditionProblem({ field, op, values }: Condition): string | null {
  const s = selectorOf(field);
  if (s.flag) return null;
  if (!values.length || values.some((v) => !v.trim())) return `“${s.label}” has no value yet.`;
  if (op.endsWith('list') || op.endsWith('like')) return null;
  for (const v of values) {
    if (s.raw === 'ip' && !isAddress(v)) return `${v} is not an IP address. Write it as 10.0.0.1, or a range as 10.0.0.0/8.`;
    if (field === 'port' && !(/^\d+$/.test(v) && Number(v) > 0 && Number(v) < 65_536)) return `${v} is not a port. Ports go from 1 to 65535.`;
    if (['domain', 'host', 'sni'].includes(field)) {
      if (/[^\x20-\x7e]/.test(v)) return `Put ${v} into a list and choose the list here. Cloudflare takes names with special letters only there.`;
      if (!NAME.test(v)) return `${v} is not a domain. Write only the name, such as example.com, without https:// or a path.`;
      if (v.startsWith('*.') && field === 'domain') return `Leave out the star of ${v}. A domain counts for everything below it anyway.`;
    }
    if ((field === 'email' || field === 'group-email') && !/^[^\s@]+@[^\s@]+$/.test(v)) return `${v} is not an email address.`;
    if (field === 'tag' && !/^[^=]+=.+$/.test(v)) return 'Write a tag as name=value, such as location=warehouse.';
  }
  return null;
}
export const groupsProblem = (groups: Groups) => groups.flat().map(conditionProblem).find(Boolean) ?? null;

/* ---------- In words ---------- */

const plainId = (id: string) => id.replaceAll('-', '').toLowerCase();
export const nameIn = (names: Names, from: Source, id: string) => names[from]?.find(([x]) => x === id || (id.length > 20 && plainId(x) === plainId(id)))?.[1];
let regions: Intl.DisplayNames | undefined;
const countryName = (code: string) => { regions ??= new Intl.DisplayNames(['en'], { type: 'region' }); return /^[A-Z]{2}$/.test(code) ? (regions.of(code) ?? code) : code; };
/** What a value is called. */
export function valueName({ field, op }: Pick<Condition, 'field' | 'op'>, value: string, names: Names): string {
  const s = selectorOf(field);
  if (op.endsWith('list')) return nameIn(names, 'lists', value) ?? 'a list that is gone or not known';
  if (op.endsWith('like')) return value;
  if (s.from) return nameIn(names, s.from, value) ?? (s.from === 'apps' || s.from === 'types' ? `app ${value}` : value);
  if (s.options) return s.options.length ? (s.options.find(([id]) => id === value)?.[1] ?? value) : countryName(value);
  return value;
}
const oneOf = (list: string[], most = 3) => { const shown = list.length > most + 1 ? list.slice(0, most) : list, left = list.length - shown.length; return shown.length < 2 && !left ? (shown[0] ?? '') : left ? `${shown.join(', ')} or ${left} more` : `${shown.slice(0, -1).join(', ')} or ${shown.at(-1)}`; };
export function say(c: Condition, names: Names, most?: number): string {
  const { says } = selectorOf(c.field), values = c.values.map((v) => valueName(c, v, names)), text = says[['not', '!list', '!like', 'no'].includes(c.op) ? 1 : 0];
  if (c.op === 'yes' || c.op === 'no') return text;
  if (c.op.endsWith('list')) return `${text} in the list ${values[0]}`;
  if (c.op.endsWith('like')) return `${says[0].replace(/ is$/, '')} ${c.op === 'like' ? 'matches' : 'does not match'} ${values[0]}`;
  return `${text} ${c.op === 'over' ? 'at least ' : c.op === 'under' ? 'at most ' : ''}${oneOf(values, most)}`;
}

/** The conditions of a policy in one phrase, without the word "if". Undefined where an expression cannot be put into words. */
export function sayPart(expression: string | undefined, names: Names): string | undefined {
  const groups = read(expression);
  if (!groups) return undefined;
  const texts = groups.map((g) => g.map((c) => say(c, names)).join(' and '));
  return texts.length > 1 ? `either ${texts.join(', or ')}` : (texts[0] ?? '');
}
/** What an action does with its settings, for the end of the sentence. */
function target(p: Pick<Policy, 'action' | 'rule_settings'>): string {
  const s = p.rule_settings ?? {};
  if (p.action === 'override') return s.override_host || s.override_ips?.length ? `The answer is ${s.override_host || s.override_ips.join(' or ')}.` : '';
  if (p.action === 'l4_override') return s.l4override?.ip ? `The connection goes to ${s.l4override.ip}${s.l4override.port ? `, port ${s.l4override.port}` : ''}.` : '';
  if (p.action === 'redirect') return s.redirect?.target_uri ? `People land on ${s.redirect.target_uri}.` : '';
  if (p.action === 'egress') return s.egress?.ipv4 ? `The traffic leaves from ${s.egress.ipv4}.` : 'The traffic leaves from the shared addresses of Cloudflare.';
  if (p.action === 'resolve') { const servers = [...(s.dns_resolvers?.ipv4 ?? []), ...(s.dns_resolvers?.ipv6 ?? [])].map((r: Row) => r.ip); return servers.length ? `The answer comes from ${oneOf(servers)}.` : s.resolve_dns_through_cloudflare ? 'The answer comes from 1.1.1.1.' : s.resolve_dns_internally ? 'The answer comes from your internal DNS.' : ''; }
  return '';
}
export function sayPolicy(p: Pick<Policy, 'action' | 'filters' | 'traffic' | 'identity' | 'device_posture' | 'rule_settings' | 'schedule'>, names: Names): string {
  const { all } = KINDS[kindOf(p)], parts = PARTS.map((part) => (p[part]?.trim() ? sayPart(p[part], names) : '')), says = actionOf(p.action).says;
  const known = parts.filter((t): t is string => !!t), odd = parts.includes(undefined);
  const when = known.length ? ` if ${known.join(', and ')}` : '';
  const text = odd ? `${says} ${all}${when}${when ? ', and' : ' if'} a condition fits that was written by hand` : `${says} ${when ? '' : 'all '}${all}${when}`;
  return [`${text}${saySchedule(p.schedule) ? `, ${saySchedule(p.schedule)}` : ''}.`, target(p)].filter(Boolean).join(' ');
}

/* ---------- When it counts ---------- */

export const DAYS: [string, string][] = [['mon', 'Monday'], ['tue', 'Tuesday'], ['wed', 'Wednesday'], ['thu', 'Thursday'], ['fri', 'Friday'], ['sat', 'Saturday'], ['sun', 'Sunday']];
export type Schedule = Record<string, string>;
export const scheduleOf = (s?: Row | null): Schedule => Object.fromEntries(DAYS.flatMap(([d]) => (s?.[d] ? [[d, String(s[d])]] : [])));
/** Up to six spans for each day, in their order, as "08:00-12:30,13:30-17:00". */
export function timesProblem(text: string): string | null {
  const spans = text.split(',').map((t) => t.trim());
  if (spans.length > 6) return 'One day can have up to six times.';
  let last = -1;
  for (const span of spans) {
    const [, h1, m1, h2, m2] = /^([01]\d|2[0-3]):([0-5]\d)-([01]\d|2[0-4]):([0-5]\d)$/.exec(span) ?? [], from = Number(h1) * 60 + Number(m1), to = Number(h2) * 60 + Number(m2);
    if (h1 === undefined || to > 1440) return `“${span || text}” is not a time. Write it as 08:00-17:00, and several with a comma between them.`;
    if (from >= to) return `${span} ends before it begins. For a night, write 22:00-24:00 on one day and 00:00-06:00 on the next.`;
    if (from <= last) return 'The times of one day have to follow each other.';
    last = to;
  }
  return null;
}
export function saySchedule(s?: Row | null): string {
  const days = scheduleOf(s), ids = Object.keys(days);
  if (!ids.length) return '';
  const same = ids.every((d) => days[d] === days[ids[0]]), key = ids.join(' ');
  const which = key === 'mon tue wed thu fri' ? 'on workdays' : key === 'sat sun' ? 'on weekends' : ids.length === 7 ? 'every day' : `on ${ids.map((d) => DAYS.find(([x]) => x === d)![1]).join(', ').replace(/, ([^,]*)$/, ' and $1')}`;
  const time = days[ids[0]].replaceAll(',', ' and ').replaceAll('-', ' to ');
  return `${which}${!same ? ' at different times' : days[ids[0]] === '00:00-24:00' ? '' : ` from ${time}`}${s!.time_zone ? ` (${String(s!.time_zone).replaceAll('_', ' ')})` : ''}`;
}
export const isOver = (p: Pick<Policy, 'expiration'>, now = Date.now()) => !!p.expiration?.expires_at && (p.expiration.expired === true || Date.parse(p.expiration.expires_at) <= now);

/* ---------- What is worth a word ---------- */

export interface Note { level: 'bad' | 'warn'; text: string }
/** What else has to be on for a policy to do anything. Undefined while it is not known. */
export interface Around { /** HTTPS is inspected. */ inspects?: boolean; /** Devices send their connections through Gateway. */ proxies?: boolean }
const WEB_PORTS = new Set(['443', '80']);
/** Whether a condition fits everything: any text, every port, or all addresses. With `nearly`, those of one version of IP are enough. */
function fitsAll({ field, op, values }: Condition, nearly: boolean): boolean {
  if (op === 'like') return /^(?:\^?(?:\.[*+]?\??)?|(?:\.[*+]?\??)?\$|\^\.[*+]\??\$)$/.test(values[0]);
  if (op === 'over') return Number(values[0]) <= 1;
  if (op === 'under') return Number(values[0]) >= 65_535;
  if (op !== 'is') return false;
  if (field === 'port') return values.some((v) => { const [from, to] = v.split('..').map(Number); return from <= 1 && to >= 65_535; });
  const open = selectorOf(field).raw === 'ip' ? values.filter((v) => v.endsWith('/0')) : [];
  return nearly ? open.length > 0 : open.some((v) => v.includes(':')) && open.some((v) => !v.includes(':'));
}
const always = (groups: Groups | null, nearly: boolean) => !!groups && groups.some((g) => g.every((c) => fitsAll(c, nearly)));

/** Whether it counts for everything and everybody. */
export const countsForAll = (p: Pick<Policy, Part>, nearly = false) => PARTS.every((part) => !p[part]?.trim() || always(read(p[part]), nearly));
export function notesOf(p: Pick<Policy, 'action' | 'filters' | 'traffic' | 'identity' | 'device_posture' | 'schedule' | 'expiration'>, around: Around = {}): Note[] {
  const kind = kindOf(p), out: Note[] = [], groups = read(p.traffic), block = p.action === 'block';
  if (block && countsForAll(p, true)) out.push({ level: 'bad', text: `This blocks all ${KINDS[kind].all} of every device and every office${kind === 'dns' ? ', so nothing on the internet opens any more' : ''}.` });
  else if (block && kind === 'l4' && !p.identity?.trim() && !p.device_posture?.trim() && groups?.some((g) => g.length > 0 && g.every((c) => (c.field === 'port' && c.op === 'is' && c.values.some((v) => WEB_PORTS.has(v))) || (c.field === 'protocol' && c.op === 'is')))) out.push({ level: 'bad', text: 'This closes what every website uses, for everybody.' });
  if (kind === 'http' && around.inspects === false && p.action !== 'off') out.push({ level: 'warn', text: 'Gateway does not inspect HTTPS now, so this policy only sees the few pages without encryption. Turn on the inspection under Settings.' });
  if ((kind === 'http' || kind === 'l4') && around.proxies === false) out.push({ level: 'warn', text: 'Your devices only send DNS lookups to Gateway now, so this policy does not count for them. Change this under Devices, Settings.' });
  if (p.action === 'off') out.push({ level: 'warn', text: 'Gateway sees nothing of this traffic: no web policy, no virus scan and no log. These policies count before all other web policies, wherever they stand.' });
  if (p.action === 'allow' && countsForAll(p)) out.push({ level: 'warn', text: `This allows all ${KINDS[kind].all}. The policies below it no longer do anything.` });
  if (kind === 'dns' && p.identity?.trim()) out.push({ level: 'warn', text: 'People are only known on devices with the Cloudflare client. For a whole office behind a router, this policy never fits.' });
  return out;
}

/* ---------- The order ---------- */

/** The rounds in which web policies are looked at. DNS policies have two: those that need the answer count after those that only need the question. */
const round = (p: Pick<Policy, 'action' | 'filters' | 'traffic'>) => (kindOf(p) === 'dns' ? Number(/\bdns\.(?:resolved_|dst\.geo|authoritative|response|cname)/.test(p.traffic ?? '')) : kindOf(p) !== 'http' ? 0 : p.action === 'off' || p.action === 'on' ? 0 : p.action === 'isolate' || p.action === 'noisolate' ? 1 : p.action === 'forward' ? 3 : 2);
/** Policies that the organization shares count before all others, whatever their number is, and cannot be moved. */
export const inOrder = (rows: Policy[], kind: Kind) => rows.filter((p) => kindOf(p) === kind).sort((a, b) => Number(!!b.read_only) - Number(!!a.read_only) || (a.precedence ?? 0) - (b.precedence ?? 0));
/** The policy that decides about everything before this one is reached. A lookup that was blocked has no answer, so that also hides the DNS policies for answers, wherever they stand. */
export const hiddenBy = (list: Policy[], p: Policy, now = Date.now()) => list.find((x, i) => x.enabled && (round(x) === round(p) ? i < list.indexOf(p) && ['allow', 'block', 'off'].includes(x.action) : kindOf(x) === 'dns' && kindOf(p) === 'dns' && x.action === 'block' && round(x) < round(p)) && countsForAll(x) && !saySchedule(x.schedule) && !isOver(x, now));
/** The list with one of them at another place. */
export function moved<T>(list: T[], from: number, to: number): T[] {
  const rest = list.filter((_, i) => i !== from);
  return [...rest.slice(0, to), list[from], ...rest.slice(to)];
}
/**
 * The numbers that change for a new order. The policies share out the numbers that they have already, so
 * that they stay where they are between the policies of other kinds.
 */
export function orderBody(rows: Policy[], ids: string[]): { id: string; precedence: number }[] {
  const list = ids.map((id) => rows.find((p) => p.id === id)!).filter((p) => !p.read_only), numbers = list.map((p) => p.precedence ?? 0).sort((a, b) => a - b);
  for (let i = 1; i < numbers.length; i++) numbers[i] = Math.max(numbers[i], numbers[i - 1] + 1);
  return list.map((p, i) => ({ id: p.id, precedence: numbers[i] })).filter(({ precedence }, i) => list[i].precedence !== precedence);
}
/** The number for a new policy: behind all others of its kind. */
export const lastNumber = (rows: Policy[]) => Math.max(0, ...rows.map((p) => p.precedence ?? 0)) + 1000;
/**
 * A number for a new policy directly before another one. Cloudflare takes no number twice, also not for another kind of traffic.
 * Without a free one, the policies from there on get later numbers first, which leaves their order as it is.
 */
export function numberBefore(rows: Policy[], p: Policy): { precedence: number; away: { id: string; precedence: number }[] } {
  const own = inOrder(rows, kindOf(p)).filter((x) => !x.read_only), at = own.indexOf(p), taken = new Set(rows.map((x) => x.precedence)), low = own[at - 1]?.precedence ?? 0, high = p.precedence ?? 0, middle = Math.floor((low + high) / 2);
  for (let step = 0; step <= high - low; step++) for (const n of [middle - step, middle + step]) if (n > low && n < high && !taken.has(n)) return { precedence: n, away: [] };
  const later = own.slice(at);
  return { precedence: high, away: later.map((x, i) => ({ id: x.id, precedence: later[i + 1]?.precedence ?? lastNumber(rows) })) };
}
export interface Place extends ReturnType<typeof numberBefore> { text: string; notes: Note[] }
/** Where a new policy goes: behind all others, or before the one that decided about the entry with which it began (`decided` is its ID). */
export function placeFor(rows: Policy[], p: Pick<Policy, 'action' | 'filters' | 'traffic' | 'identity' | 'device_posture'>, decided?: string, now = Date.now()): Place {
  const kind = kindOf(p), by = rows.find((x) => x.id === decided), notes: Note[] = [], warn = (text: string) => { notes.push({ level: 'warn', text }); };
  if (decided && !by) warn('The policy that decided about this is gone, so this one goes to the end. Look whether another policy decides about it before.');
  const same = by && kindOf(by) === kind, before = same && !by.read_only && round(by) >= round(p) ? by : undefined;
  if (same && by.read_only) warn(`${by.name} decided about this. It comes from your organization and counts before all others, so this policy cannot change that.`);
  else if (same && !before) warn(kind === 'http' && round(by) ? `${by.name} decided about this, and it counts before this policy, wherever you put it.` : kind === 'http' ? `${by.name} keeps Gateway from looking into this, and it counts before this policy, wherever you put it. So this policy cannot change that.` : `${by.name} decided about this. It looks at the question and this policy at the answer, so this one counts later.`);
  const to = before ? numberBefore(rows, before) : { precedence: lastNumber(rows), away: [] }, moves = new Map(to.away.map((x) => [x.id, x.precedence]));
  const me: Policy = { ...p, id: '', name: '', enabled: true, precedence: to.precedence }, list = inOrder([...rows.map((x) => ({ ...x, precedence: moves.get(x.id) ?? x.precedence })), me], kind), hidden = hiddenBy(list, me, now);
  if (hidden) warn(`This policy is never reached, because ${hidden.name} decides about everything before.`);
  return { ...to, notes, text: before ? `It goes directly before ${before.name}, which decided about this.` : list.length > 1 ? `It goes behind your other policies for ${KINDS[kind].all}.` : '' };
}

/* ---------- Saving ---------- */

/** PUT replaces a policy, so all of these are sent back. */
export const KEEP = ['action', 'description', 'device_posture', 'enabled', 'expiration', 'filters', 'identity', 'name', 'precedence', 'rule_settings', 'schedule', 'traffic'];
const empty = (v: unknown) => v === null || v === undefined;
const filled = (v: unknown): unknown => (v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).filter(([, x]) => !empty(x)).map(([k, x]) => [k, filled(x)])) : v);
/** What is sent for a policy: the old one with the changes. Cloudflare's answers have empty places that it does not take back. */
export function policyBody(old: Partial<Policy>, change: Row): Row {
  const body: Row = {};
  for (const name of KEEP) { const v = name in change ? change[name] : old[name]; if (!empty(v)) body[name] = structuredClone(v); }
  // Taking away the times or the end has to be said.
  for (const name of ['schedule', 'expiration']) if (name in change && empty(change[name]) && !empty(old[name])) body[name] = null;
  const settings = Object.fromEntries(Object.entries(filled(body.rule_settings ?? {}) as Row).filter(([name]) => (!BELONGS[name] || body.action === old.action || BELONGS[name].includes(body.action))));
  body.rule_settings = settings;
  if (body.expiration) { const { expired: _expired, ...rest } = body.expiration; body.expiration = rest; }
  return body;
}

/** What is entered for the action. */
export interface Settings { page: boolean; reason: string; notify: boolean; message: string; answer: string; ip: string; port: string; to: string; path: boolean; files: string[]; servers: string; /** The answers come from 1.1.1.1 or from your internal DNS, which has no field here. */ other: boolean; cert: string; exit: string; exitBackup: string; exit6: string }
const list = (v: unknown) => (Array.isArray(v) ? v : []);
export function settingsOf(p?: Partial<Policy>): Settings {
  const s: Row = p?.rule_settings ?? {};
  return {
    page: !!s.block_page_enabled, reason: s.block_reason ?? '', notify: !!s.notification_settings?.enabled, message: s.notification_settings?.msg ?? '', answer: s.override_host || list(s.override_ips).join('\n'), ip: s.l4override?.ip ?? '', port: s.l4override?.port ? String(s.l4override.port) : '',
    to: s.redirect?.target_uri ?? '', path: !!s.redirect?.preserve_path_and_query, files: list(s.quarantine?.file_types), servers: [...list(s.dns_resolvers?.ipv4), ...list(s.dns_resolvers?.ipv6)].map((r: Row) => (r.port && r.port !== 53 ? (String(r.ip).includes(':') ? `[${r.ip}]:${r.port}` : `${r.ip}:${r.port}`) : r.ip)).join('\n'),
    other: !!s.resolve_dns_through_cloudflare || !!s.resolve_dns_internally, cert: s.untrusted_cert?.action ?? 'error', exit: s.egress?.ipv4 ?? '', exitBackup: s.egress?.ipv4_fallback ?? '', exit6: s.egress?.ipv6 ?? '',
  };
}
const rowsOf = (text: string) => [...new Set(text.split(/[\s,;]+/).filter(Boolean))];
const serverOf = (text: string) => { const [, six, sixPort, four, fourPort] = /^\[([^\]]+)\]:(\d+)$|^([^:]+):(\d+)$/.exec(text) ?? []; return { ip: six ?? four ?? text, port: sixPort ?? fourPort }; };
export function settingsProblem(kind: Kind, action: string, s: Settings): string | null {
  const url = (text: string) => { try { return /^https?:$/.test(new URL(text).protocol); } catch { return false; } };
  if (action === 'block' && s.reason.length > 255) return 'The text for blocked people is too long.';
  if (action === 'block' && s.notify && s.message.length > 100) return 'The notification can have up to 100 characters.';
  if (action === 'override') { const parts = rowsOf(s.answer), ips = parts.filter(isAddress); return !parts.length ? 'Enter the IP addresses or the hostname that the lookup is answered with.' : ips.length !== parts.length && (parts.length > 1 || !NAME.test(parts[0])) ? 'Enter either IP addresses, one per line, or a single hostname.' : null; }
  if (action === 'l4_override') return !isAddress(s.ip.trim()) || s.ip.includes('/') ? 'Enter the IP address that the connection goes to.' : s.port && !(Number(s.port) > 0 && Number(s.port) < 65_536 && Number.isInteger(Number(s.port))) ? 'The port has to be between 1 and 65535.' : null;
  if (action === 'redirect') return url(s.to.trim()) ? null : 'Enter the full address that people land on, such as https://intranet.example.com/blocked.';
  if (action === 'quarantine') return s.files.length ? null : 'Choose at least one kind of file.';
  if (kind === 'dns_resolver') { const parts = rowsOf(s.servers); return !parts.length ? (s.other ? null : 'Enter the address of at least one DNS server.') : parts.find((p) => !isAddress(serverOf(p).ip) || p.includes('/')) ? 'Enter IP addresses, one per line. A port can follow, as in 10.0.0.53:5353.' : null; }
  if (kind === 'egress' && (s.exit.trim() || s.exit6.trim() || s.exitBackup.trim())) return !isAddress(s.exit.trim()) || !s.exit6.trim() ? 'Enter the IPv4 address and the IPv6 range that belong together.' : null;
  return null;
}
/** `rule_settings` with what was entered. Everything that has no field here stays. */
export function settingsBody(kind: Kind, action: string, s: Settings, old: Row = {}): Row {
  const out: Row = { ...old }, put = (name: string, value: unknown) => { if (value === undefined) delete out[name]; else out[name] = value; };
  if (action === 'block') {
    if (kind === 'dns') put('block_page_enabled', s.page);
    if (kind !== 'l4' || s.reason.trim() || old.block_reason) put('block_reason', s.reason.trim());
    if (s.notify || old.notification_settings) put('notification_settings', { ...old.notification_settings, enabled: s.notify, ...(s.message.trim() || old.notification_settings?.msg ? { msg: s.message.trim() } : {}) });
  }
  if (action === 'allow' && kind === 'http' && (s.cert !== 'error' || old.untrusted_cert)) put('untrusted_cert', { ...old.untrusted_cert, action: s.cert });
  if (action === 'override') { const parts = rowsOf(s.answer), ips = parts.every(isAddress); put('override_ips', ips ? parts : undefined); put('override_host', ips ? undefined : parts[0]); }
  if (action === 'l4_override') put('l4override', { ip: s.ip.trim(), ...(s.port ? { port: Number(s.port) } : {}) });
  if (action === 'redirect') put('redirect', { ...old.redirect, target_uri: s.to.trim(), preserve_path_and_query: s.path });
  if (action === 'quarantine') put('quarantine', { ...old.quarantine, file_types: s.files });
  if (kind === 'dns_resolver' && (s.servers.trim() || !s.other)) {
    // Two servers can have the same address in different virtual networks, so each old one is used only once, first where the port fits too.
    const known = [...list(old.dns_resolvers?.ipv4), ...list(old.dns_resolvers?.ipv6)] as Row[], wanted = s.servers.split(/[\s,;]+/).filter(Boolean).map(serverOf);
    const take = (fits: (r: Row) => boolean) => { const at = known.findIndex(fits); return at < 0 ? undefined : known.splice(at, 1)[0]; };
    const exact = wanted.map(({ ip, port }) => take((r) => r.ip === ip && Number(r.port ?? 53) === Number(port ?? 53)));
    const servers = wanted.map(({ ip, port }, i) => { const { port: _port, ...rest } = exact[i] ?? take((r) => r.ip === ip) ?? { ip }; return { ...rest, ip, ...(port ? { port: Number(port) } : exact[i]?.port ? { port: exact[i].port } : {}) } as Row; }).filter((r, i, all) => !!exact[i] || all.findIndex((x) => x.ip === r.ip && x.port === r.port) === i);
    const four = servers.filter((r) => !r.ip.includes(':')), six = servers.filter((r) => r.ip.includes(':'));
    put('dns_resolvers', { ...(four.length ? { ipv4: four } : {}), ...(six.length ? { ipv6: six } : {}) });
    put('resolve_dns_through_cloudflare', undefined);
    put('resolve_dns_internally', undefined);
  }
  if (kind === 'egress') put('egress', s.exit.trim() ? { ipv4: s.exit.trim(), ipv6: s.exit6.trim(), ...(s.exitBackup.trim() ? { ipv4_fallback: s.exitBackup.trim() } : {}) } : undefined);
  return out;
}
