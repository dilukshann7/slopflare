/** Stored pictures and transformations: what Cloudflare answers, what it means, and what is sent back. */
import { lines } from './format';

export interface Picture {
  id: string;
  filename?: string;
  uploaded?: string;
  requireSignedURLs?: boolean;
  /** An address for each variant. */
  variants?: string[];
  meta?: Record<string, unknown> | null;
  creator?: string | null;
}
export interface Variant { id: string; neverRequireSignedURLs?: boolean; options?: { fit?: string; width?: number; height?: number; metadata?: string } }

export const pictureName = (p: Picture) => p.filename?.trim() || p.id;
export const PICTURE_PAGE = 60;
/** The last part of an address is the variant. The ID can have slashes itself. */
export const variantOf = (url: string) => decodeURIComponent(new URL(url).pathname.split('/').at(-1) ?? '');
/** https://imagedelivery.net/<hash>/<id>/<variant> without the variant. */
export const baseOf = (url: string) => url.slice(0, url.lastIndexOf('/'));

const FITS: Record<string, string> = { 'scale-down': 'Shrinks to fit', contain: 'Fits inside', cover: 'Fills and cuts off', crop: 'Shrinks and cuts off', pad: 'Fits with a border' };
export const variantSize = (v?: Variant) => (v?.options?.width || v?.options?.height ? `${v.options.width ?? '?'} \u00d7 ${v.options.height ?? '?'}${v.options.fit && FITS[v.options.fit] ? `, ${FITS[v.options.fit].toLowerCase()}` : ''}` : '');
/** The variant with the fewest pixels. Without a size, it is not known. */
export function smallest(urls: string[], variants: Variant[]): string | undefined {
  const area = (url: string) => { const o = variants.find((v) => v.id === variantOf(url))?.options; return o?.width && o.height ? o.width * o.height : Infinity; };
  return [...urls].sort((a, b) => area(a) - area(b))[0];
}

/* ---------- Details ---------- */

export type MetaRow = [key: string, value: string];
const written = (value: unknown) => (typeof value === 'string' ? value : JSON.stringify(value));
export const metaRows = (meta?: Record<string, unknown> | null): MetaRow[] => Object.entries(meta ?? {}).map(([k, v]) => [k, written(v)]);
/** What was a number, true or false before stays one, as filters of Cloudflare tell them apart. Text stays text. */
export function metaBody(rows: MetaRow[], old?: Record<string, unknown> | null): Record<string, unknown> {
  return Object.fromEntries(rows.filter(([k]) => k.trim()).map(([k, value]) => {
    const key = k.trim(), before = old?.[key];
    if (before !== undefined && written(before) === value) return [key, before];
    if (before !== undefined && typeof before !== 'string') { try { return [key, JSON.parse(value)]; } catch { /* Not a value of JSON, so it is text now. */ } }
    return [key, value];
  }));
}
export const META_LIMIT = 1024;
const size = (value: unknown) => new TextEncoder().encode(JSON.stringify(value)).length;
export function metaProblem(rows: MetaRow[], old?: Record<string, unknown> | null): string | null {
  const keys = rows.map(([k]) => k.trim());
  if (rows.some(([k, v]) => !k.trim() && v.trim())) return 'Enter a name for every value.';
  const twice = keys.find((k, i) => k && keys.indexOf(k) !== i);
  if (twice) return `“${twice}” is there twice.`;
  const bytes = size(metaBody(rows, old));
  return bytes > META_LIMIT ? `All details together may have ${META_LIMIT} bytes. These have ${bytes}.` : null;
}

/* ---------- Links for private pictures ---------- */

const hex = (buffer: ArrayBuffer) => [...new Uint8Array(buffer)].map((x) => x.toString(16).padStart(2, '0')).join('');
/** As in Cloudflare's guide for private images: HMAC over the path and the end time. */
export async function signed(address: string, key: string, expires: number): Promise<string> {
  const url = new URL(address);
  url.searchParams.set('exp', String(expires));
  const secret = await crypto.subtle.importKey('raw', new TextEncoder().encode(key), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  url.searchParams.set('sig', hex(await crypto.subtle.sign('HMAC', secret, new TextEncoder().encode(`${url.pathname}?${url.searchParams}`))));
  return url.href;
}
export const LINK_TIMES: [string, string][] = [['1', '1 hour'], ['24', '1 day'], ['168', '1 week'], ['720', '30 days']];

/** Letters, digits, hyphens and underscores, at most 20. Cloudflare puts the name into the address of the request. */
export const keyNameProblem = (name: string, taken: string[]) => (!/^[\w-]{1,20}$/.test(name) ? 'Use 1 to 20 letters, digits, hyphens or underscores.' : taken.includes(name) ? 'There is a key with this name already.' : null);

/* ---------- Figures ---------- */

/** From Cloudflare's page about the prices of Images. */
export const PRICES = { transformations: 5000, perThousand: 0.5, stored: 5, delivered: 1 } as const;
const ANSWERS: [number, string][] = [[500, 'Error at Cloudflare'], [400, 'Refused or not found'], [300, 'Not changed or moved'], [200, 'Delivered'], [0, 'No answer']];
export const answerKind = (status: number) => ANSWERS.find(([from]) => status >= from)![1];
const STATUS: Record<number, string> = { 200: 'Delivered', 304: 'Not changed since the last visit', 400: 'Wrong address', 403: 'Private, without a valid link', 404: 'Does not exist', 415: 'Not a picture', 429: 'Too many requests' };
export const statusName = (status: number) => (STATUS[status] ? `${STATUS[status]} (${status})` : `${answerKind(status)} (${status})`);
export const formatName = (type: string) => type.replace(/^image\//, '').replace(/\+xml$/, '').toUpperCase() || 'Unknown';
const SOURCES: Record<string, string> = { url: 'Addresses with /cdn-cgi/image/', worker_fetch: 'Workers, with fetch', binding: 'Workers, with the Images binding', unknown: 'Unknown' };
export const sourceName = (source: string) => SOURCES[source] ?? source;

/** The month so far. Every day has the number since the first of the month. */
export function monthSoFar(rows: { date: string; transformations: number }[], now = Date.now()): { used: number; days: string[]; values: (number | null)[] } {
  const today = new Date(now).toISOString().slice(0, 10), month = today.slice(0, 8), by = new Map(rows.filter((r) => r.date.startsWith(month)).map((r) => [r.date, r.transformations]));
  const days = Array.from({ length: Number(today.slice(8)) }, (_, i) => `${month}${String(i + 1).padStart(2, '0')}`);
  let last = 0;
  // A day without new ones is left out, and the number of the day before is still true. Today can still be missing.
  const values = days.map((d) => (by.has(d) ? (last = by.get(d)!) : last));
  return { used: Math.max(0, ...by.values()), days, values };
}

/* ---------- Transformations of a domain ---------- */

export type Sources = 'off' | 'own' | 'list' | 'any';
export interface TransformConfig { transformations?: 'off' | 'on' | 'open' | 'latest'; allowed_origins?: string; c2pa?: 'on' | 'off' }
export const originList = (value?: string) => (value ?? '').split(',').map((s) => s.trim()).filter(Boolean);
export function sourcesOf(c: TransformConfig): Sources {
  if (!c.transformations || c.transformations === 'off') return 'off';
  const list = originList(c.allowed_origins);
  return c.transformations === 'open' || list.includes('*') ? 'any' : list.length ? 'list' : 'own';
}
export const SOURCE_NAMES: Record<Sources, string> = { off: 'Off', own: 'Pictures of this domain', list: 'Chosen websites', any: 'Any website' };
/** What the overview of all domains says. It does not know the list of websites. */
export const overviewName = (value?: string) => (value === 'off' ? 'Off' : value === 'open' ? 'On, any website' : 'On');

const SOURCE = /^(\*\.)?([a-z\d]([a-z\d-]*[a-z\d])?\.)+[a-z\d-]{2,}(\/[^\s,?#]*)?$/i;
/** Hosts, each with an optional path. People paste whole addresses. */
export const sourceLines = (text: string) => [...new Set(lines(text).map((l) => l.replace(/^https?:\/\//i, '').replace(/\/$/, '').replace(/^[^/]+/, (host) => host.toLowerCase())))];
export function sourceProblem(text: string): string | null {
  const list = sourceLines(text), wrong = list.find((l) => !SOURCE.test(l));
  return !list.length ? 'Enter at least one website.' : wrong ? `“${wrong}” is not a website. Enter one per line, such as images.example.net or *.example.net.` : null;
}
/** Whether a list accepts pictures of the domain itself. Cloudflare does not add it on its own. */
export const hasOwn = (list: string[], domain: string) => list.some((l) => [`*.${domain}`, domain].includes(l));
/** Only what changed. Null if nothing did. */
export function sourcesBody(before: TransformConfig, sources: Sources, text: string, c2pa: boolean): { value: TransformConfig } | null {
  const now = sourcesOf(before), list = sourceLines(text).join(','), value: TransformConfig = {};
  if (sources !== now || (sources === 'list' && list !== originList(before.allowed_origins).join(','))) {
    value.transformations = sources === 'off' ? 'off' : sources === 'any' ? 'open' : before.transformations === 'latest' ? 'latest' : 'on';
    if (sources !== 'off') value.allowed_origins = sources === 'any' ? '*' : sources === 'list' ? list : '';
  }
  if (c2pa !== (before.c2pa === 'on')) value.c2pa = c2pa ? 'on' : 'off';
  return Object.keys(value).length ? { value } : null;
}
