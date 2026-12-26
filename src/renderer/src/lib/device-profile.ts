/** What a device profile lets the Cloudflare client do, and which traffic goes through Cloudflare. */
import { block, meet, tidy, toText, without } from './cidr';
import type { Row } from './resource';
import { CHECKS, SERVICES } from './zerotrust';

export interface Profile extends Row {
  policy_id?: string;
  name?: string;
  description?: string;
  match?: string;
  precedence?: number;
  enabled?: boolean;
  default?: boolean;
  service_mode_v2?: { mode?: string; port?: number } | null;
  tunnel_protocol?: string;
  exclude?: Entry[] | null;
  include?: Entry[] | null;
  fallback_domains?: Fallback[] | null;
}
export const nameOf = (p: Profile) => (p.default || !p.policy_id ? 'Default profile' : p.name || 'Profile without a name');

/** How the client works. The names are those of the API. */
export const MODES: [id: string, label: string, about: string][] = [
  ['warp', 'All traffic and DNS', 'Everything goes through Cloudflare. All policies count.'], ['1dot1', 'Only DNS', 'Only DNS lookups go through Cloudflare. DNS policies count, web and network policies do not.'],
  ['warp_tunnel_only', 'All traffic, without DNS', 'DNS stays as it is on the device. Web and network policies count, DNS policies do not.'], ['proxy', 'Only some programs', 'The client opens a proxy on the device. Only programs that use it go through Cloudflare.'],
  ['posture_only', 'Only checks', 'Nothing goes through Cloudflare. The client only says how safe the device is.'],
];
export const modeOf = (p: Profile) => p.service_mode_v2?.mode || 'warp';
export const modeLabel = (id: string) => MODES.find(([m]) => m === id)?.[1] ?? id;
export const PROTOCOLS: [string, string][] = [['masque', 'MASQUE'], ['wireguard', 'WireGuard']];

const plural = (n: number, one: string, many: string) => (n === 1 ? `1 ${one}` : `${n.toLocaleString('en-US')} ${many}`);
/** Times are written in seconds. */
export const span = (s?: number | null) => (!s ? 'Never' : s % 86_400 === 0 ? plural(s / 86_400, 'day', 'days') : s % 3600 === 0 ? plural(s / 3600, 'hour', 'hours') : s % 60 === 0 ? plural(s / 60, 'minute', 'minutes') : plural(s, 'second', 'seconds'));

/* ---------- Split tunnels ---------- */

export interface Entry { address?: string; host?: string; description?: string | null }
export interface Fallback { suffix: string; description?: string | null; dns_server?: string[] | null }
export type Way = 'exclude' | 'include';
/** A profile has one of the two lists. Without a word about it, everything goes through Cloudflare except the list. */
export const wayOf = (exclude: Entry[] | null | undefined, include: Entry[] | null | undefined): Way => (include?.length && !exclude?.length ? 'include' : 'exclude');

export const placeOf = (e: Entry) => e.address ?? e.host ?? '';
const entry = (e: Entry): Entry => ({ ...(e.address ? { address: e.address } : { host: e.host }), ...(e.description ? { description: e.description } : {}) });
const fallback = (f: Fallback): Fallback => ({ suffix: f.suffix, ...(f.description ? { description: f.description } : {}), ...(f.dns_server?.length ? { dns_server: f.dns_server } : {}) });
/** The body of PUT, which replaces the whole list. */
export const entriesBody = (list: Entry[]) => list.map(entry);
export const fallbackBody = (list: Fallback[]) => list.map(fallback);
/** Whether two lists say the same. Cloudflare does not promise an order. */
export const sameList = (a: unknown[], b: unknown[]) => { const text = (list: unknown[]) => JSON.stringify(list.map((x) => JSON.stringify(Object.entries(x as object).sort(([p], [q]) => (p < q ? -1 : 1)))).sort()); return text(a) === text(b); };

/** The entries with which Cloudflare begins, from its API schema. */
export const DEFAULT_ENTRIES: Entry[] = [
  { address: '10.0.0.0/8' }, { address: '100.64.0.0/10' }, { address: '169.254.0.0/16', description: 'DHCP Unspecified' }, { address: '172.16.0.0/12' }, { address: '192.0.0.0/24' }, { address: '192.168.0.0/16' }, { address: '224.0.0.0/24' }, { address: '240.0.0.0/4' }, { address: '255.255.255.255/32', description: 'DHCP Broadcast' },
  { address: 'fe80::/10', description: 'IPv6 Link Local' }, { address: 'fd00::/8' }, { address: 'ff01::/16' }, { address: 'ff02::/16' }, { address: 'ff03::/16' }, { address: 'ff04::/16' }, { address: 'ff05::/16' },
];
const HOME = new Set(['10.0.0.0/8', '172.16.0.0/12', '192.168.0.0/16', 'fd00::/8']), BASICS = new Set(DEFAULT_ENTRIES.map((e) => e.address!).filter((a) => !HOME.has(a) && a !== '100.64.0.0/10'));

export function entryProblem(text: string, list: Entry[], old?: Entry): string | null {
  const value = text.trim(), others = list.filter((e) => e !== old).map((e) => placeOf(e).toLowerCase());
  if (!value) return 'Enter an IP range or a domain.';
  if (/^[\d.]+(\/\d*)?$|:/.test(value)) {
    const clean = tidy(value);
    if (/^https?:/i.test(value)) return 'Write only the name, without https://.';
    if (!clean) return `${value} is not an IP address. Write it as 10.0.0.0/8 or 192.0.2.7/32.`;
    if (value.includes('/') && clean.split('/')[0] !== toText(block(value.split('/')[0])!).split('/')[0]) return `${value} is not the beginning of a range. Write ${clean} for the whole range.`;
    return others.includes(clean.toLowerCase()) ? `${clean} is in the list already.` : null;
  }
  if (!/^(\*\.)?([a-z\d_](?:[a-z\d_-]{0,61}[a-z\d])?\.)+[a-z\d-]{2,63}$/i.test(value)) return `${value} is neither an IP range nor a domain, such as files.example.com or *.example.com.`;
  return others.includes(value.toLowerCase()) ? `${value} is in the list already.` : null;
}
export const entryOf = (text: string, description: string): Entry => { const address = tidy(text.trim()); return entry({ ...(address ? { address } : { host: text.trim().toLowerCase() }), description: description.trim() }); };

export interface Change<T> { added: T[]; removed: T[] }
export function changes<T>(before: T[], after: T[]): Change<T> { const key = (x: T) => JSON.stringify(x), a = new Set(before.map(key)), b = new Set(after.map(key)); return { added: after.filter((x) => !a.has(key(x))), removed: before.filter((x) => !b.has(key(x))) }; }

export interface Effect { level: 'bad' | 'warn'; text: string }
export const names = (list: string[]) => (list.length > 3 ? `${list.slice(0, 3).join(', ')} and ${list.length - 3} more` : list.join(', ').replace(/, ([^,]*)$/, ' and $1'));
/** What the second list has and the first one does not, whatever pieces they are cut into. */
function gained(from: Entry[], to: Entry[]): string[] {
  const covers = from.flatMap((e) => (e.address && block(e.address)) || []), hosts = new Set(from.map((e) => e.host));
  return to.flatMap((e) => {
    if (e.host) return hosts.has(e.host) ? [] : [e.host];
    const b = block(e.address!);
    return b ? covers.reduce((left, c) => left.flatMap((x) => without(x, c)), [b]).map(toText) : [];
  });
}
const everything = (list: Entry[]) => !gained(list, [{ address: '0.0.0.0/0' }]).length;
/** What a new list means for the people who use the profile. */
export function effects(way: Way, before: Entry[], after: Entry[]): Effect[] {
  const added = gained(before, after), removed = gained(after, before), out: Effect[] = [];
  if (way === 'exclude') {
    if (everything(after)) out.push({ level: 'bad', text: 'Everything goes past Cloudflare. No web or network policy counts any more, and private networks behind your tunnels are out of reach.' });
    else if (added.length) out.push({ level: 'warn', text: `${names(added)}: this traffic then goes past Cloudflare. Web and network policies do not count for it, and it does not reach private networks behind your tunnels.` });
    const home = removed.filter((r) => HOME.has(r)), basics = removed.filter((r) => BASICS.has(r)), rest = removed.filter((r) => !HOME.has(r) && !BASICS.has(r));
    if (home.length) out.push({ level: 'warn', text: `${names(home)}: printers, file servers and other devices at home and in the office use such addresses. People can lose them, unless a tunnel leads there.` });
    if (basics.length) out.push({ level: 'bad', text: `${names(basics)}: devices need these addresses to get into a network at all. Without them they can lose the connection to the internet.` });
    if (rest.length) out.push({ level: 'warn', text: `${names(rest)}: this traffic then goes through Cloudflare. Your policies count for it, and private addresses need a tunnel that leads there.` });
  } else {
    if (!after.length) out.push({ level: 'bad', text: 'Nothing goes through Cloudflare any more. No web or network policy counts, and private networks are out of reach.' });
    else if (removed.length) out.push({ level: 'warn', text: `${names(removed)}: this traffic then goes past Cloudflare. People can no longer reach private networks there, and policies do not count for it.` });
    if (added.length) out.push({ level: 'warn', text: `${names(added)}: this traffic then goes through Cloudflare. Without a tunnel that leads there, private addresses can no longer be reached.` });
  }
  return out;
}

interface Unreached { route: string; /** Nothing of it is reached. Otherwise somebody may keep a part outside on purpose. */ whole: boolean; /** The entries that keep it out, or the ranges that no entry holds. */ outside: string[] }
/** Private networks behind tunnels that devices with this profile do not reach, or only in part. All entries count together. */
export function unreached(way: Way, list: Entry[], routes: string[]): Unreached[] {
  const blocks = list.flatMap((e) => { const b = e.address && block(e.address); return b ? [{ text: e.address!, b }] : []; });
  return [...new Set(routes)].flatMap((route): Unreached[] => {
    const r = block(route), met = r ? blocks.filter(({ b }) => meet(b, r)) : [];
    if (!r) return [];
    const left = met.reduce((rest, { b }) => rest.flatMap((x) => without(x, b)), [r]);
    if (way === 'include') return left.length ? [{ route, whole: !met.length, outside: met.length ? left.map(toText) : [] }] : [];
    return met.length ? [{ route, whole: !left.length, outside: met.map((e) => e.text) }] : [];
  });
}
/** The list with a way for a private network: a range that holds it is cut into pieces around it. */
export function openWay(way: Way, list: Entry[], route: string): Entry[] {
  const r = block(route);
  if (!r) return list;
  if (way === 'include') return [...list, { address: toText(r) }];
  return list.flatMap((e) => { const b = e.address && block(e.address); return b && meet(b, r) ? without(b, r).map((left) => ({ ...e, address: toText(left) })) : [e]; });
}

/* ---------- Local domains ---------- */

export const DEFAULT_DOMAINS: Fallback[] = ['intranet', 'internal', 'private', 'localdomain', 'domain', 'lan', 'home', 'host', 'corp', 'local', 'localhost', 'home.arpa', 'invalid', 'test'].map((suffix) => ({ suffix }));
export function domainProblem(text: string, servers: string[], list: Fallback[], old?: Fallback): string | null {
  const value = text.trim().toLowerCase();
  if (!/^([a-z\d_](?:[a-z\d_-]{0,61}[a-z\d])?\.)*[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?$/.test(value)) return value ? `${value} is not a domain. Write only the name, such as corp.example.com.` : 'Enter a domain.';
  if (list.some((f) => f !== old && f.suffix.toLowerCase() === value)) return `${value} is in the list already.`;
  const odd = servers.find((s) => { const b = block(s); return !b || s.includes('/'); });
  return odd ? `${odd} is not an IP address.` : servers.length > 8 ? 'Cloudflare recommends eight servers at most.' : null;
}
/** Domains whose lookups Gateway no longer sees, or sees again. */
export function domainEffects(before: Fallback[], after: Fallback[]): Effect[] {
  const names_ = (list: Fallback[]) => list.map((f) => f.suffix), added = names_(after).filter((s) => !names_(before).includes(s)), removed = names_(before).filter((s) => !names_(after).includes(s)), out: Effect[] = [];
  const wide = added.filter((s) => !s.includes('.') && !DEFAULT_DOMAINS.some((d) => d.suffix === s));
  if (wide.length) out.push({ level: 'bad', text: `${names(wide)}: this takes a whole ending out of Gateway. DNS policies no longer count for any website with it.` });
  if (added.length > wide.length) out.push({ level: 'warn', text: `${names(added.filter((s) => !wide.includes(s)))}: DNS policies and the log of Gateway no longer count for these names. If the local DNS server does not know them, they do not open.` });
  if (removed.length) out.push({ level: 'warn', text: `${names(removed)}: Gateway answers these names then. Names that only your own DNS server knows no longer open.` });
  return out;
}

/* ---------- Results of checks ---------- */

/** What a kind of check is called. */
export const checkLabel = (type: string) => CHECKS[type]?.label ?? SERVICES[type]?.label ?? type.replace(/_s2s$/, '').replaceAll('_', ' ').replace(/^./, (c) => c.toUpperCase());

/** The Access policies that use a check. Cloudflare lists them for each application, and several can share one. */
export const policiesIn = (apps?: Record<string, string[] | null> | null): string[] => [...new Set(Object.values(apps ?? {}).flatMap((ids) => ids ?? []))];

/** What was wanted and what was found, side by side. Technical names become words. */
const WORDS: Record<string, string> = { operating_system: 'System', os_version_extra: 'Update build', os_distro_name: 'Distribution', os_distro_revision: 'Version of the distribution', requireAll: 'All disks', checkDisks: 'Disks', sha256: 'SHA-256', cve_id: 'CVE', id: 'List', eid_last_seen: 'Last seen', exists: 'Is there', running: 'Is running', enabled: 'Is on', path: 'Path', version: 'Version', operator: 'Comparison', signed: 'Is signed' };
const word = (name: string) => WORDS[name] ?? name.replace(/([a-z])([A-Z])/g, '$1 $2').replaceAll('_', ' ').toLowerCase().replace(/^./, (c) => c.toUpperCase());
const show = (v: unknown): string => (v === true ? 'Yes' : v === false ? 'No' : v === null || v === undefined || v === '' ? 'Nothing' : Array.isArray(v) ? v.map(show).join(', ') || 'Nothing' : typeof v === 'object' ? Object.entries(v).map(([k, x]) => `${word(k)}: ${show(x)}`).join(', ') : String(v));
export const pairs = (value: unknown): [string, string][] => (value && typeof value === 'object' && !Array.isArray(value) ? Object.entries(value).filter(([k]) => k !== 'connection_id').map(([k, v]) => [word(k), show(v)]) : value === undefined || value === null ? [] : [['Value', show(value)]]);

/** Tags of a device, one per line as name=value. */
export const tagsText = (tags?: Record<string, string> | null) => Object.entries(tags ?? {}).map(([k, v]) => `${k}=${v}`).join('\n');
export function readTags(text: string): { tags?: Record<string, string>; problem?: string } {
  const tags: Record<string, string> = {};
  for (const line of text.split('\n').map((l) => l.trim()).filter(Boolean)) {
    const at = line.indexOf('='), key = line.slice(0, at).trim();
    if (at < 1 || !key) return { problem: `“${line}” has to look like name=value, such as location=warehouse.` };
    if (key in tags) return { problem: `The name ${key} is there twice.` };
    tags[key] = line.slice(at + 1).trim();
  }
  return { tags };
}
