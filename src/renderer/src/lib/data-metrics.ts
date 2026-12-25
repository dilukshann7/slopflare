/** Figures of D1, KV, R2, Hyperdrive and Pipelines: what is asked for, and what the answers mean. */
import { graphql } from './api';
import { num } from './format';
import { share, type Range } from './ranges';
import { change } from './worker';

export const ANALYTICS = 'Account Analytics Read';

/** The first account of an answer. The query needs `$account`. Null if Cloudflare knows no figures for it. */
export const figures = async <T>(account: string, query: string, variables: Record<string, unknown>): Promise<T | null> =>
  (await graphql<{ viewer: { accounts: T[] } }>(query, { account, ...variables })).viewer.accounts[0] ?? null;

/**
 * What is free, from Cloudflare's pages about the prices and limits of each product. D1, KV and
 * Hyperdrive count by day in UTC and only limit the Workers Free plan. R2 counts by month on every plan,
 * and so do Pipelines, which need Workers Paid.
 */
export const FREE = {
  d1: { rowsRead: 5e6, rowsWritten: 1e5, storage: 5e9, size: 5e8 },
  kv: { read: 1e5, write: 1000, delete: 1000, list: 1000, storage: 1e9 },
  hyperdrive: { queries: 1e5 },
  r2: { storage: 1e10, a: 1e6, b: 1e7 },
  pipelines: { processed: 5e10, written: 5e10 },
} as const;

/** A name that Cloudflare uses and this app does not know yet. */
const inWords = (code: string) => code.replaceAll('_', ' ').replace(/^./, (c) => c.toUpperCase());

export const today = (now = Date.now()) => new Date(now).toISOString().slice(0, 10);

/** Cloudflare keeps these figures for 31 days, so the longest range has nothing to be compared with. */
export const compares = (range: Range) => range.id !== '30d';
export const delta = (range: Range, now?: number, before?: number) => (compares(range) ? change(now ?? 0, before) : null);
export const deltaNote = (range: Range) => (compares(range) ? `Compared with the ${range.label} before` : undefined);

/** The last reading at each point. A size stays as it is until there is another reading, and a reading from before the range starts it. */
export function level<G>({ points, step }: Range, groups: G[], timeOf: (group: G) => string, valueOf: (group: G) => number): (number | null)[] {
  const readings = groups.map((g) => { const text = timeOf(g); return [Date.parse(text.length === 10 ? `${text}T00:00:00Z` : text), valueOf(g)] as const; }).sort((a, b) => a[0] - b[0]);
  let at = 0, last: number | null = null;
  return points.map((point) => {
    while (at < readings.length && readings[at][0] < point + step) last = readings[at++][1];
    return last;
  });
}

/** Adds up levels, such as the sizes of two storage classes. */
export const addLevels = (lists: (number | null)[][]): (number | null)[] => (lists[0] ?? []).map((_, i) => (lists.every((l) => l[i] === null) ? null : lists.reduce((n, l) => n + (l[i] ?? 0), 0)));

/** Milliseconds, or nothing where Cloudflare could not measure and answers with -1. */
export const measured = (value: number | null | undefined) => (typeof value === 'number' && value >= 0 ? value : null);

export const ms = (n: number | null | undefined) => (n === null || n === undefined ? '\u2013' : n >= 10_000 ? `${num(n / 1000)} s` : n > 0 && n < 1 ? `${n.toFixed(2)} ms` : `${num(n)} ms`);

/** Speeds are counted in bits. */
export function bits(n: number | null | undefined): string {
  if (n === null || n === undefined) return '\u2013';
  const units = ['bit/s', 'kbit/s', 'Mbit/s', 'Gbit/s', 'Tbit/s'];
  let at = 0;
  for (; n >= 999.95 && at < units.length - 1; at++) n /= 1000;
  return `${at ? num(n) : Math.round(n)} ${units[at]}`;
}
/** The average speed at each point. The last one has not lasted as long as the others. */
export const speeds = ({ points, step }: Range, amounts: number[], now = Date.now()) => amounts.map((n, i) => (n * 8) / Math.max(60, (Math.min(now, points[i] + step) - points[i]) / 1000));

/* ---------- D1 ---------- */

export interface D1Query {
  query: string;
  executions: number;
  avg_duration_ms: number;
  total_duration_ms: number;
  rows_read: number;
  rows_returned: number;
  rows_written: number;
}
export type QueryOrder = 'rows_read' | 'duration' | 'executions';

/** What stands out about a query, in a sentence. Null if nothing does. */
export function queryHint({ query, executions, rows_read, rows_returned, rows_written }: D1Query): string | null {
  const reads = rows_read / (executions || 1);
  if (/^\s*select\s+count\(\*\)/i.test(query) && reads > 1000) return `It reads ${num(reads)} rows each time only to count them. A counter in a table of its own is cheaper.`;
  if (reads < 100 || rows_read < 20 * Math.max(rows_returned, rows_written, executions)) return null;
  const used = Math.max(rows_returned, rows_written);
  return `${used < executions ? `It reads ${num(reads)} rows each time and mostly ${rows_written ? 'writes' : 'returns'} none.` : `It reads ${num(rows_read / used)} rows for every row that it ${rows_written > rows_returned ? 'writes' : 'returns'}.`} An index on the columns after WHERE, JOIN and ORDER BY usually helps.`;
}

/* ---------- KV ---------- */

const KV_RESULTS: Record<string, string> = { hot_read: 'Found close to the visitor', cold_read: 'Fetched from central storage', not_found: 'Key does not exist', uploaded: 'Written', deleted: 'Deleted', error: 'Failed' };
export const kvResult = (result: string) => KV_RESULTS[result] ?? inWords(result);

/* ---------- R2 ---------- */

/** What an operation costs, from Cloudflare's page about the prices of R2. */
const CLASS: Record<string, 'a' | 'b' | 'free'> = {
  ...Object.fromEntries(['ListBuckets', 'PutBucket', 'ListObjects', 'PutObject', 'CopyObject', 'CompleteMultipartUpload', 'CreateMultipartUpload', 'LifecycleStorageTierTransition', 'ListMultipartUploads', 'UploadPart', 'UploadPartCopy', 'ListParts', 'PutBucketEncryption', 'PutBucketCors', 'PutBucketLifecycleConfiguration'].map((n) => [n, 'a' as const])),
  ...Object.fromEntries(['HeadBucket', 'HeadObject', 'GetObject', 'UsageSummary', 'GetBucketEncryption', 'GetBucketLocation', 'GetBucketCors', 'GetBucketLifecycleConfiguration'].map((n) => [n, 'b' as const])),
  DeleteObject: 'free', DeleteBucket: 'free', AbortMultipartUpload: 'free',
};
/** Undefined for an operation that the page with the prices does not name. */
export const classOf = (action: string) => CLASS[action];

/** "eu_media" is the bucket "media" that stays in the EU. Names of buckets have no underscore. */
export function readUsageName(name: string): { name: string; jurisdiction: string } {
  const at = name.indexOf('_');
  return at < 0 ? { name, jurisdiction: 'default' } : { name: name.slice(at + 1), jurisdiction: name.slice(0, at) };
}

/* ---------- Hyperdrive ---------- */

export const CACHE_WORDS: Record<string, string> = {
  hit: 'From the cache', miss: 'Not in the cache yet', disabled: 'Caching is off', uncacheable: 'Writes or cannot be cached', volatile: 'Uses a function such as now()', transaction: 'Inside a transaction', multiplestatements: 'Several statements at once',
  oversizedquery: 'The query is too long', oversizedresult: 'The answer is too large', parseerror: 'Could not be read', notaquery: 'Not a query',
};
/** How much of what could come from the cache did. Null if nothing could. */
export function hitShare(groups: { count: number; dimensions: { cacheStatus: string } }[]) {
  const of = (status: string) => groups.filter((g) => g.dimensions.cacheStatus === status).reduce((n, g) => n + g.count, 0);
  return share(of('hit'), of('hit') + of('miss'));
}

/* ---------- Pipelines ---------- */

const DROPPED: Record<string, string> = { missing_field: 'A needed field is missing', type_mismatch: 'A value has the wrong type', parse_failure: 'Not valid JSON', null_value: 'A needed value is empty' };
export const droppedName = (type: string) => DROPPED[type] ?? inWords(type);
