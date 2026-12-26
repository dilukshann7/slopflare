/** What a request belongs to, with how often it came. */
export type Group = 'countries' | 'statuses' | 'contents' | 'browsers' | 'http' | 'tls';
export const GROUPS: Group[] = ['countries', 'statuses', 'contents', 'browsers', 'http', 'tls'];

/** One day or hour of traffic, or of several domains added up. */
export interface Day {
  requests: number;
  cached: number;
  bytes: number;
  cachedBytes: number;
  encrypted: number;
  threats: number;
  pageViews: number;
  /** Unique within this time, and within one domain if the domains were asked one by one. */
  visitors: number;
  /** Requests by country and so on. Browsers count page views. */
  by: Record<Group, Record<string, number>>;
}

export type Length = '24h' | '7d' | '30d';
export const LENGTHS: [Length, string][] = [['24h', 'Last 24 hours'], ['7d', 'Last 7 days'], ['30d', 'Last 30 days']];

export interface Period {
  id: Length;
  /** Full days in UTC, which is how Cloudflare stores daily traffic, or full hours. */
  days: string[];
  /** As many directly before them. */
  before: string[];
  /** Not over yet, so it is never counted or compared. */
  today: string;
  hourly: boolean;
}

const HOUR = 3_600_000, DAY = 24 * HOUR;
const nothing = (): Day => ({ requests: 0, cached: 0, bytes: 0, cachedBytes: 0, encrypted: 0, threats: 0, pageViews: 0, visitors: 0, by: { countries: {}, statuses: {}, contents: {}, browsers: {}, http: {}, tls: {} } });

export const greeting = (hour: number) => (hour >= 5 && hour < 12 ? 'Good morning' : hour >= 12 && hour < 18 ? 'Good afternoon' : 'Good evening');

export function period(id: Length, now = Date.now()): Period {
  const hourly = id === '24h', length = parseInt(id), size = hourly ? HOUR : DAY;
  const back = (n: number) => new Date(now - n * size).toISOString().slice(0, hourly ? 13 : 10) + (hourly ? ':00:00Z' : '');
  const run = (last: number) => Array.from({ length }, (_, i) => back(last + length - 1 - i));
  return { id, hourly, days: run(1), before: run(1 + length), today: back(0) };
}
/** "7 days", for sentences. */
export const lasting = ({ days, hourly }: Period) => `${days.length} ${hourly ? 'hours' : 'days'}`;

/** Change in percent, or null if there is nothing to compare with. */
export const change = (now: number, before: number | undefined) => (before ? ((now - before) / before) * 100 : null);

export function changeText(percent: number): string {
  const size = Math.abs(percent);
  if (size > 0 && size < 0.1) return '<0.1%';
  return size >= 1000 ? '>999%' : `${size.toLocaleString('en-US', { maximumFractionDigits: size < 100 ? 1 : 0 })}%`;
}

/** Round marks below a bar, and the value at its end, which leaves some room after `max`. */
export function ruler(max: number): { end: number; ticks: number[] } {
  const pow = 10 ** Math.max(0, Math.floor(Math.log10(Math.max(max, 1))) - 1);
  const step = [1, 2, 5, 10, 20, 50].map((m) => m * pow).find((s) => max / s <= 4.6)!;
  const end = (Math.floor(max / step + 0.08) + 1) * step;
  return { end, ticks: Array.from({ length: Math.round(end / step) }, (_, i) => i * step) };
}

/** Positions of the largest values: about a quarter of them, and never a zero. */
export function busiest(values: number[]): Set<number> {
  const order = values.map((_, i) => i).filter((i) => values[i] > 0).sort((a, b) => values[b] - values[a]);
  return new Set(order.slice(0, Math.max(1, Math.round(values.length / 4))));
}

export const chunk = <T,>(list: T[], size: number): T[][] => Array.from({ length: Math.ceil(list.length / size) }, (_, i) => list.slice(i * size, (i + 1) * size));

const NUMBERS = ['requests', 'cached', 'bytes', 'cachedBytes', 'encrypted', 'threats', 'pageViews', 'visitors'] as const;
export function add(days: Day[]): Day {
  const sum = nothing();
  for (const d of days) {
    for (const name of NUMBERS) sum[name] += d[name];
    for (const group of GROUPS) for (const [id, n] of Object.entries(d.by[group])) sum.by[group][id] = (sum.by[group][id] ?? 0) + n;
  }
  return sum;
}

/** One entry per date, over all the given domains. Cloudflare leaves out times without traffic. */
export const byDate = (dates: string[], domains: Map<string, Day>[]): Day[] => dates.map((date) => add(domains.flatMap((d) => d.get(date) ?? [])));

/** One day or hour as Cloudflare answers it. */
export interface RawDay {
  dimensions: { slot: string };
  uniq: { uniques: number };
  sum: {
    requests: number; cachedRequests: number; bytes: number; cachedBytes: number; encryptedRequests: number; threats: number; pageViews: number;
    countryMap: { clientCountryName: string; requests: number }[]; responseStatusMap: { edgeResponseStatus: number; requests: number }[]; contentTypeMap: { edgeResponseContentTypeName: string; requests: number }[];
    browserMap: { uaBrowserFamily: string; pageViews: number }[]; clientHTTPVersionMap: { clientHTTPProtocol: string; requests: number }[]; clientSSLMap: { clientSSLProtocol: string; requests: number }[];
  };
}
export const RAW = 'uniq { uniques } sum { requests cachedRequests bytes cachedBytes encryptedRequests threats pageViews countryMap { clientCountryName requests } responseStatusMap { edgeResponseStatus requests } contentTypeMap { edgeResponseContentTypeName requests } browserMap { uaBrowserFamily pageViews } clientHTTPVersionMap { clientHTTPProtocol requests } clientSSLMap { clientSSLProtocol requests } }';
export function readDay({ uniq, sum: s }: RawDay): Day {
  const map = <T,>(list: T[] | undefined, id: (t: T) => string | number, n: (t: T) => number) => { const out: Record<string, number> = {}; for (const t of list ?? []) out[id(t)] = (out[id(t)] ?? 0) + n(t); return out; };
  return {
    requests: s.requests, cached: s.cachedRequests, bytes: s.bytes, cachedBytes: s.cachedBytes, encrypted: s.encryptedRequests, threats: s.threats, pageViews: s.pageViews, visitors: uniq.uniques,
    by: {
      countries: map(s.countryMap, (c) => c.clientCountryName, (c) => c.requests), statuses: map(s.responseStatusMap, (r) => r.edgeResponseStatus, (r) => r.requests), contents: map(s.contentTypeMap, (c) => c.edgeResponseContentTypeName, (c) => c.requests),
      browsers: map(s.browserMap, (b) => b.uaBrowserFamily, (b) => b.pageViews), http: map(s.clientHTTPVersionMap, (h) => h.clientHTTPProtocol, (h) => h.requests), tls: map(s.clientSSLMap, (t) => t.clientSSLProtocol, (t) => t.requests),
    },
  };
}
export const readDays = (list: RawDay[]) => new Map(list.map((d) => [d.dimensions.slot, readDay(d)]));

/** The largest entries of a group, those with the same name together, and the sum of all. */
export function ranking(counts: Record<string, number>, name: (id: string) => string): { list: { label: string; value: number }[]; total: number } {
  const found = new Map<string, number>();
  for (const [id, n] of Object.entries(counts)) if (n > 0) found.set(name(id), (found.get(name(id)) ?? 0) + n);
  const list = [...found].map(([label, value]) => ({ label, value })).sort((a, b) => b.value - a.value);
  return { list, total: list.reduce((n, i) => n + i.value, 0) };
}

/** Requests that ended with a status code from `from` up to, but not including, `to`. */
export const answered = (day: Day, from: number, to: number) => Object.entries(day.by.statuses).reduce((n, [code, times]) => (Number(code) >= from && Number(code) < to ? n + times : n), 0);
/** The status code of an error that came most often. */
export const commonError = (day: Day): string | undefined => Object.entries(day.by.statuses).filter(([code, n]) => Number(code) >= 400 && n > 0).sort((a, b) => b[1] - a[1])[0]?.[0];
/** HTTP/2 and HTTP/3 need only one connection for many files. */
export const modern = (day: Day) => ['HTTP/2', 'HTTP/3'].reduce((n, id) => n + (day.by.http[id] ?? 0), 0);

/* ---------- The table of domains ---------- */

/** What the table shows of a domain. `broken` counts server errors. */
export interface Brief { requests: number; cached: number; bytes: number; broken: number; pageViews: number }
const NONE: Brief = { requests: 0, cached: 0, bytes: 0, broken: 0, pageViews: 0 };
export const briefOf = (day: Day): Brief => ({ requests: day.requests, cached: day.cached, bytes: day.bytes, broken: answered(day, 500, 600), pageViews: day.pageViews });
export const briefs = (dates: string[], found: Map<string, Brief>): Brief[] => dates.map((date) => found.get(date) ?? NONE);
export const addBriefs = (list: Brief[]): Brief => list.reduce((s, b) => ({ requests: s.requests + b.requests, cached: s.cached + b.cached, bytes: s.bytes + b.bytes, broken: s.broken + b.broken, pageViews: s.pageViews + b.pageViews }), NONE);
