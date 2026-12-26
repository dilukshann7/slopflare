/** Entries of the lists that rules use: how they are checked, read from many lines, and written back. */
import { block, tidy } from './cidr';
import { ascii } from './tunnel';

export type Kind = 'ip' | 'hostname' | 'asn' | 'redirect';
export interface Redirect {
  source_url: string;
  target_url: string;
  status_code?: number;
  preserve_query_string?: boolean;
  include_subdomains?: boolean;
  subpath_matching?: boolean;
  preserve_path_suffix?: boolean;
}
export interface Entry {
  id?: string;
  comment?: string;
  created_on?: string;
  modified_on?: string;
  ip?: string;
  asn?: number;
  hostname?: { url_hostname: string; exclude_exact_hostname?: boolean };
  redirect?: Redirect;
}

export const KINDS: Record<Kind, { title: string; one: string; many: string; example: string; format: string }> = {
  ip: { title: 'IP addresses', one: 'address', many: 'addresses', example: '203.0.113.7,Office\n198.51.100.0/24', format: 'An address or a range in each line. A comment can follow after a comma.' },
  hostname: { title: 'Hostnames', one: 'hostname', many: 'hostnames', example: 'shop.example.com,Partner\n*.example.net', format: 'A hostname in each line. A comment can follow after a comma.' },
  asn: { title: 'Networks (ASN)', one: 'network', many: 'networks', example: '64500,Hosting company\nAS64501', format: 'The number of a network in each line. A comment can follow after a comma.' },
  redirect: { title: 'Redirects', one: 'redirect', many: 'redirects', example: 'example.com/old,https://example.com/new\nexample.com/docs,https://docs.example.com,302,TRUE,FALSE,TRUE,TRUE', format: 'In each line: from, to, status code, keep the query string, include subdomains, include everything below, keep what stands below. Only the first two are needed. The others are TRUE or FALSE.' },
};
export const kindOf = (kind: unknown): Kind => (kind === 'hostname' || kind === 'asn' || kind === 'redirect' ? kind : 'ip');

export const valueOf = (kind: Kind, e: Entry): string => (kind === 'ip' ? e.ip : kind === 'asn' ? (e.asn === undefined ? '' : String(e.asn)) : kind === 'hostname' ? e.hostname?.url_hostname : e.redirect?.source_url) ?? '';
/** Entries with the same key replace each other at Cloudflare. */
export function keyOf(kind: Kind, e: Entry): string {
  const value = valueOf(kind, e), found = kind === 'ip' ? block(value) : null;
  return found ? `${found.v6 ? 6 : 4}/${found.start}/${found.bits}` : kind === 'hostname' ? ascii(value) : value;
}

/* ---------- Checks ---------- */

const NAME = /^(\*\.)?([a-z\d_]([a-z\d_-]{0,61}[a-z\d_])?\.)+[a-z\d-]{2,63}$/;

function addressProblem(text: string): string | null {
  const found = block(text);
  if (!found) return 'This is no IP address and no range.';
  if (found.bits < (found.v6 ? 12 : 8)) return `The range is too large. Cloudflare takes /${found.v6 ? 12 : 8} and smaller.`;
  return block(text.split('/')[0])!.start === found.start ? null : `This range begins at another address. Write ${tidy(text)}.`;
}
function sourceProblem(text: string): string | null {
  const full = /^[a-z][a-z\d+.-]*:\/\//i.test(text) ? text : `https://${text}`;
  if (!text || /\s/.test(text) || !URL.canParse(full)) return 'The address to redirect from is not valid. Write it like example.com/old.';
  const url = new URL(full);
  if (!/^https?:$/.test(url.protocol)) return 'Redirects work only for http:// and https:// addresses.';
  if (url.username || url.password || url.port) return 'The address to redirect from cannot have a port or a user name.';
  if (full.includes('?') || full.includes('#')) return 'The address to redirect from cannot have a query string or a #.';
  return url.hostname.includes('.') ? null : 'The address to redirect from needs a full hostname, such as example.com.';
}
export function redirectProblem(r: Redirect): string | null {
  const from = sourceProblem(r.source_url);
  if (from) return from;
  if (!/^[a-z][a-z\d+.-]*:/i.test(r.target_url) || /\s/.test(r.target_url) || !URL.canParse(r.target_url)) return 'The address to redirect to has to be complete, such as https://example.com/new.';
  return r.status_code === undefined || [301, 302, 307, 308].includes(r.status_code) ? null : 'The status code has to be 301, 302, 307 or 308.';
}
/** Cloudflare takes such a redirect, but a part of the new address does nothing. */
export const losesQuery = (r: Redirect) => !!r.preserve_query_string && r.target_url.includes('?');
export function entryProblem(kind: Kind, e: Entry): string | null {
  if (kind === 'ip') return addressProblem(e.ip ?? '');
  if (kind === 'asn') return Number.isInteger(e.asn) && e.asn! > 0 && e.asn! < 2 ** 32 ? null : 'This is no number of a network.';
  if (kind === 'hostname') return NAME.test(ascii(e.hostname?.url_hostname ?? '')) ? null : 'This is no full hostname. A * can only stand for the first part, and https:// or a path must be left out.';
  return redirectProblem(e.redirect ?? { source_url: '', target_url: '' });
}

/* ---------- Many lines ---------- */

/** The cells of one line. A cell in quotes can contain commas. */
export function cells(line: string): string[] {
  const by = line.includes(',') ? ',' : line.includes('\t') ? '\t' : ',', out: string[] = [];
  let cell = '', quoted = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (quoted) { if (c !== '"') cell += c; else if (line[i + 1] === '"') cell += line[i++]; else quoted = false; }
    else if (c === '"' && !cell.trim()) { quoted = true; cell = ''; }
    else if (c === by) { out.push(cell.trim()); cell = ''; }
    else cell += c;
  }
  return [...out, cell.trim()];
}
const yes = (text?: string) => /^true$/i.test(text ?? '');

/** One line in the format that Cloudflare's dashboard reads. In a file, everything that is left out is off. */
function readLine(kind: Kind, line: string): Entry | string {
  const [first = '', second = '', ...rest] = cells(line);
  if (kind === 'redirect') {
    const [code, query, subdomains, below, suffix] = rest, odd = [query, subdomains, below, suffix].find((t) => t && !/^(true|false)$/i.test(t));
    if (odd) return `“${odd}” has to be TRUE or FALSE.`;
    if (code && !/^\d+$/.test(code)) return 'The third value has to be a status code, such as 301.';
    return { redirect: { source_url: first, target_url: second, status_code: code ? Number(code) : 301, ...(yes(query) && { preserve_query_string: true }), ...(yes(subdomains) && { include_subdomains: true }), ...(yes(below) && { subpath_matching: true, preserve_path_suffix: yes(suffix) }) } };
  }
  // A comment may have commas of its own, also without quotes.
  const comment = [second, ...rest].join(', ').replace(/(, )+$/, ''), note = comment ? { comment } : {};
  if (kind === 'ip') return { ip: first, ...note };
  if (kind === 'hostname') return { hostname: { url_hostname: ascii(first) }, ...note };
  return { asn: Number(first.replace(/^AS/i, '') || NaN), ...note };
}

export interface Read { entries: Entry[]; problems: { line: number; text: string; problem: string }[]; /** Lines that repeat an earlier one. The last one counts. */ twice: number }
export function readMany(kind: Kind, text: string): Read {
  const found = new Map<string, Entry>(), problems: Read['problems'] = [];
  let twice = 0;
  text.replace(/^\uFEFF/, '').split(/\r?\n/).forEach((line, i) => {
    if (!line.trim()) return;
    const entry = readLine(kind, line), problem = typeof entry === 'string' ? entry : entryProblem(kind, entry);
    if (typeof entry === 'string' || problem) return void problems.push({ line: i + 1, text: line.trim(), problem: problem ?? String(entry) });
    const key = keyOf(kind, entry);
    if (found.has(key)) twice++;
    found.delete(key);
    found.set(key, entry);
  });
  return { entries: [...found.values()], problems, twice };
}

const quote = (text: string) => (/[",\r\n\t]|^\s|\s$/.test(text) ? `"${text.replace(/"/g, '""').replace(/\r?\n/g, ' ')}"` : text);
/** The same format again, so that a saved file can be read here and in the dashboard. */
export const writeMany = (kind: Kind, list: Entry[]): string => list.map((e) => {
  if (kind !== 'redirect') return [valueOf(kind, e), e.comment ?? ''].filter((v, i) => !i || v).map(quote).join(',');
  const r = e.redirect!, flag = (on?: boolean) => (on ? 'TRUE' : 'FALSE');
  return [r.source_url, r.target_url, String(r.status_code ?? 301), flag(r.preserve_query_string), flag(r.include_subdomains), flag(r.subpath_matching), flag(r.subpath_matching && r.preserve_path_suffix !== false)].map(quote).join(',');
}).join('\r\n') + (list.length ? '\r\n' : '');

/** Every digit, because 12,345 deleted entries are not 12.3K. */
export const exact = (n: number) => n.toLocaleString('en-US');
/** What a saved file has no place for, as a sentence, or null. */
export function notInFile(kind: Kind, list: Entry[]): string | null {
  const many = list.filter((e) => (kind === 'redirect' ? e.comment?.trim() : e.hostname?.exclude_exact_hostname === false)).length, one = many === 1;
  if (!many) return null;
  return kind === 'redirect' ? `The file has no place for comments, and ${one ? 'one redirect has' : `${exact(many)} redirects have`} one.` : `The file cannot say that ${one ? 'one wildcard counts' : `${exact(many)} wildcards count`} for the domain itself too.`;
}

const plain = (kind: Kind, e: Entry) => { const r = e.redirect; return JSON.stringify([keyOf(kind, e), e.comment?.trim() ?? '', e.hostname?.exclude_exact_hostname !== false, r && [r.target_url, r.status_code ?? 301, !!r.preserve_query_string, !!r.include_subdomains, !!r.subpath_matching, !!r.subpath_matching && r.preserve_path_suffix !== false]]); };
export interface Merged { entries: Entry[]; /** How many of them are in the list already. */ known: number; /** How many of those get other values. */ changed: number; /** Entries of the list that the text does not have. */ gone: number }
/** What was entered together with what is in the list. An entry that is there keeps what its line does not mention: a comment, and whether a wildcard counts for the domain itself too. */
export function merge(kind: Kind, entries: Entry[], now: Entry[]): Merged {
  const old = new Map(now.map((e) => [keyOf(kind, e), e])), out: Merged = { entries: [], known: 0, changed: 0, gone: 0 };
  for (const e of entries) {
    const before = old.get(keyOf(kind, e)), comment = e.comment ?? before?.comment, apex = before?.hostname?.exclude_exact_hostname;
    const next = before ? { ...e, ...(comment && { comment }), ...(e.hostname && apex !== undefined && { hostname: { ...e.hostname, exclude_exact_hostname: apex } }) } : e;
    if (before) out.known++;
    if (before && plain(kind, before) !== plain(kind, next)) out.changed++;
    out.entries.push(next);
  }
  return { ...out, gone: old.size - out.known };
}
/** What to ask before many entries are sent. Null if nothing that is there changes. */
export function manyQuestion(how: 'add' | 'replace', kind: Kind, name: string, { entries, changed, gone }: Merged, used: boolean): { title: string; body: string; action: string; safe?: boolean } | null {
  const n = (count: number, one: string, many: string) => `${exact(count)} ${count === 1 ? one : many}`;
  const others = `What you entered replaces ${kind === 'redirect' ? `${changed === 1 ? 'its' : 'their'} old target and options` : `${changed === 1 ? 'its comment' : 'their comments'}`}.`;
  if (how === 'add') return changed ? { title: `Change ${n(changed, 'entry that is', 'entries that are')} in the list already?`, body: others, action: 'Add and change', safe: true } : null;
  return { title: `Replace everything in ${name}?`, body: `The list then has only the ${n(entries.length, 'entry', 'entries')} from your text. ${gone ? `${n(gone, 'other is', 'others are')} deleted` : 'None is lost'}.${changed ? ` ${n(changed, 'entry gets', 'entries get')} other values.` : ''}${used ? ' Rules that use the list follow at once.' : ''}${gone || changed ? ' Export the list first if you may need it again.' : ''}`, action: 'Replace list' };
}

/* ---------- Requests ---------- */

/** An entry as it is sent: without what Cloudflare adds, and without what is empty. */
export function bodyOf(kind: Kind, e: Entry): Entry {
  const comment = e.comment?.trim() ? { comment: e.comment.trim() } : {};
  return kind === 'ip' ? { ip: e.ip!.trim(), ...comment } : kind === 'asn' ? { asn: e.asn, ...comment } : kind === 'hostname' ? { hostname: e.hostname, ...comment } : { redirect: e.redirect, ...comment };
}

/** What a redirect does, with an address that shows its options. */
export function exampleOf(r: Redirect): { from: string; to: string } | null {
  if (redirectProblem(r)) return null;
  const below = r.subpath_matching ? 'more' : '', join = (a: string, b: string) => (b ? `${a.replace(/\/$/, '')}/${b}` : a), target = new URL(r.target_url), from = r.source_url.replace(/^https?:\/\//i, '');
  const to = target.host ? `${target.origin}${join(target.pathname, r.preserve_path_suffix !== false ? below : '')}${r.preserve_query_string ? '?a=1' : target.search}${target.hash}` : r.target_url;
  return { from: `${join(from, below)}?a=1`, to };
}
/** The options of a redirect in words, for the list. */
export const optionsOf = (r: Redirect): string[] => [r.include_subdomains && 'with subdomains', r.subpath_matching && (r.preserve_path_suffix === false ? 'with everything below, to one address' : 'with everything below'), r.preserve_query_string && 'keeps the query string'].filter((t): t is string => !!t);
