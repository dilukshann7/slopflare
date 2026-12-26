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
  if (r.preserve_query_string && r.target_url.includes('?')) return 'The query string of the visitor would replace the one in the new address. Keep only one of them.';
  return r.status_code === undefined || [301, 302, 307, 308].includes(r.status_code) ? null : 'The status code has to be 301, 302, 307 or 308.';
}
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
