/** Parts of cache rules that are lists: times by status code, and headers in Vary. In a form, each entry is one line. */
import type { Row } from './resource.ts';

/* ---------- Times by status code ---------- */

export interface StatusTime {
  /** A code such as 404, or a range such as 500-599. */
  codes: string;
  /** Seconds. 0 asks the server each time, and -1 stores nothing. */
  seconds: string;
}
export const statusLine = ({ codes, seconds }: StatusTime) => `${codes.replace(/\s+/g, '')}=${seconds}`;
export const readStatusLine = (line: string): StatusTime => { const at = line.lastIndexOf('='); return { codes: line.slice(0, at), seconds: line.slice(at + 1) }; };

/** An open end of a range is the lowest or highest code that Cloudflare takes. */
const LOWEST = 100, HIGHEST = 999;
export const statusLines = (list: Row[]) => list.map((t) => statusLine({ codes: t.status_code !== undefined ? String(t.status_code) : `${t.status_code_range?.from ?? LOWEST}-${t.status_code_range?.to ?? HIGHEST}`, seconds: String(t.value) }));
export function statusTimes(lines: string[]): Row[] {
  return lines.map(readStatusLine).map(({ codes, seconds }) => {
    const [from, to] = codes.split('-').map(Number);
    return { ...(to === undefined ? { status_code: from } : { status_code_range: { from, to } }), value: Number(seconds) };
  });
}
export function statusProblem(lines: string[]): string | null {
  const seen = new Set<string>();
  for (const { codes, seconds } of lines.map(readStatusLine)) {
    if (!codes) return 'Enter a status code for each time, such as 404 or 500-599.';
    const [from, to, ...rest] = codes.split('-').map((c) => (/^\d{3}$/.test(c) ? Number(c) : NaN));
    if (rest.length || !(from >= LOWEST) || (to !== undefined && !(to > from))) return `“${codes}” is not a status code. Write one such as 404, or a range such as 500-599.`;
    if (!/^(-1|\d+)$/.test(seconds)) return `Choose how long answers with ${codes} are kept.`;
    if (seen.has(codes)) return `The status code ${codes} is listed twice.`;
    seen.add(codes);
  }
  return null;
}

/* ---------- Vary ---------- */

export interface VaryHeader {
  name: string;
  action: string;
  /** Types for Accept, or languages for Accept-Language. */
  only: string[];
}
/** What Cloudflare calls the list of values, for the two headers that have one. */
export const VARY_LISTS: Record<string, string> = { accept: 'media_types', 'accept-language': 'languages' };
const VARY_MOST: Record<string, number> = { media_types: 10, languages: 20 };
/** Commas would end the line, so values are separated by semicolons. */
export const varyLine = ({ name, action, only }: VaryHeader) => [name.trim().toLowerCase(), action, action === 'normalize' && VARY_LISTS[name.trim().toLowerCase()] ? only.join(';') : ''].join('|');
export const readVaryLine = (line: string): VaryHeader => { const [name = '', action = '', only = ''] = line.split('|'); return { name, action, only: only.split(';').map((v) => v.trim()).filter(Boolean) }; };

export const varyLines = (headers: Record<string, Row>) => Object.entries(headers).map(([name, h]) => varyLine({ name, action: h.action, only: h[VARY_LISTS[name]] ?? [] }));
export const varyHeaders = (lines: string[]): Record<string, Row> => Object.fromEntries(lines.map(readVaryLine).map(({ name, action, only }) => [name, { action, ...(only.length ? { [VARY_LISTS[name]]: only } : {}) }]));
export function varyProblem(lines: string[]): string | null {
  const names = new Set<string>();
  for (const { name, only } of lines.map(readVaryLine)) {
    if (!name) return 'Enter the name of each header, such as accept-language.';
    if (!/^[a-z\d_-]{1,128}$/.test(name)) return `“${name}” is not a header name. Use letters, numbers, hyphens and underscores.`;
    if (/^cf[-_]/.test(name) || ['connection', 'host', 'cache-control'].includes(name)) return `Cloudflare does not allow the header ${name} here.`;
    if (names.has(name)) return `The header ${name} is listed twice.`;
    if (only.length > (VARY_MOST[VARY_LISTS[name]] ?? Infinity)) return `Cloudflare takes at most ${VARY_MOST[VARY_LISTS[name]]} values for ${name}.`;
    names.add(name);
  }
  return names.size > 50 ? 'Cloudflare takes at most 50 headers.' : null;
}

/* ---------- The query string in the cache key ---------- */

export type QueryKey = '' | 'none' | 'all' | 'only' | 'except';
/** Which parameters make a copy of their own, as the form shows it. */
export function readQueryKey(query?: Row): { query: QueryKey; queryList: string[] } {
  const { include, exclude } = query ?? {}, list = (part: unknown): string[] => (Array.isArray(part) ? part : (part as Row)?.list ?? []);
  if (include) return include.all || list(include).includes('*') ? { query: 'all', queryList: [] } : { query: 'only', queryList: list(include) };
  if (exclude) return exclude.all || list(exclude).includes('*') ? { query: 'none', queryList: [] } : { query: 'except', queryList: list(exclude) };
  return { query: '', queryList: [] };
}
export const queryKey = (query: QueryKey, list: string[]): Row | undefined => ({ '': undefined, none: { exclude: { all: true } }, all: { include: { all: true } }, only: { include: { list } }, except: { exclude: { list } } })[query];

/* ---------- Directives of Cache-Control ---------- */

export const DIRECTIVES: [id: string, label: string, kind: 'time' | 'names' | 'plain'][] = [
  ['s-maxage', 'Time at Cloudflare (s-maxage)', 'time'], ['max-age', 'Time in browsers (max-age)', 'time'], ['stale-while-revalidate', 'Old copy while a new one loads (stale-while-revalidate)', 'time'], ['stale-if-error', 'Old copy when your server fails (stale-if-error)', 'time'],
  ['private', 'Only browsers may keep it (private)', 'names'], ['no-cache', 'Ask the server each time (no-cache)', 'names'], ['no-store', 'Nobody may keep it (no-store)', 'plain'], ['public', 'Everybody may keep it (public)', 'plain'],
  ['must-revalidate', 'Never use an old copy (must-revalidate)', 'plain'], ['proxy-revalidate', 'Never use an old copy at Cloudflare (proxy-revalidate)', 'plain'], ['immutable', 'Never changes (immutable)', 'plain'], ['no-transform', 'Do not change the content (no-transform)', 'plain'], ['must-understand', 'Only with a known status code (must-understand)', 'plain'],
];
export const kindOfDirective = (id: unknown) => DIRECTIVES.find(([d]) => d === id)?.[2];
