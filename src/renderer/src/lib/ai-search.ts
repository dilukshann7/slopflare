import { num } from './format.ts';
import type { Row } from './resource.ts';

/** An AI Search instance reads files from somewhere, cuts them into pieces, and finds the pieces that fit a question. */

export interface PublicParams {
  enabled?: boolean;
  search_endpoint?: { disabled?: boolean };
  chat_completions_endpoint?: { disabled?: boolean };
  mcp?: { disabled?: boolean; description?: string };
  authorized_hosts?: string[] | null;
  custom_domains?: string[] | null;
  default_domain_enabled?: boolean;
  rate_limit?: { requests?: number; period_ms?: number; technique?: 'fixed' | 'sliding' } | null;
}
export interface Instance extends Row {
  id: string;
  namespace?: string | null;
  type?: 'r2' | 'web-crawler' | 'd1' | null;
  source?: string | null;
  source_params?: { include_items?: string[] | null; exclude_items?: string[] | null; prefix?: string; d1?: { query?: string }; web_crawler?: Row } | null;
  status?: string;
  paused?: boolean;
  sync_interval?: number;
  last_activity?: string | null;
  index_method?: { vector: boolean; keyword: boolean } | null;
  indexing_options?: { file_summary?: boolean; keyword_tokenizer?: 'porter' | 'trigram'; use_ocr?: boolean } | null;
  public_endpoint_id?: string | null;
  public_endpoint_params?: PublicParams | null;
}
export interface Stats {
  completed?: number;
  queued?: number;
  running?: number;
  error?: number;
  skipped?: number;
  outdated?: number;
  last_activity?: string;
  /** Cloudflare cannot count at the moment. */
  degraded?: boolean;
  engine?: { r2?: { payloadSizeBytes: number; metadataSizeBytes: number; objectCount: number }; vectorize?: { vectorsCount: number; dimensions: number } };
  file_embed_errors?: Record<string, unknown>;
  index_source_errors?: Record<string, unknown>;
}
export type ItemStatus = 'queued' | 'running' | 'completed' | 'error' | 'skipped' | 'outdated';
export interface Item {
  id: string;
  key: string;
  status: ItemStatus;
  error?: string;
  chunks_count: number | null;
  file_size: number | null;
  created_at: string;
  last_seen_at: string;
  metadata: Record<string, string | number | boolean> | null;
  source_id: string | null;
}
export interface Job { id: string; source: 'user' | 'schedule'; description?: string; started_at?: string; ended_at?: string; end_reason?: string; last_seen_at?: string }
export interface Chunk { id: string; text: string; start_byte?: number; end_byte?: number }
export interface Hit { id: string; text: string; score: number; type?: string; item?: { key: string; metadata?: Row; timestamp?: number }; scoring_details?: { vector_score?: number; keyword_score?: number; reranking_score?: number } }

export const DEFAULT_SPACE = 'default';
export const plural = (n: number, one: string, many = `${one}s`) => `${num(n)} ${n === 1 ? one : many}`;

/* ---------- What it reads ---------- */

const KINDS: Record<string, string> = { r2: 'R2 bucket', 'web-crawler': 'Website', d1: 'D1 database' };
export const kindOf = (i: Pick<Instance, 'type'>) => (i.type ? (KINDS[i.type] ?? i.type) : 'Uploaded files');
/** Has a source that is looked at again and again. Uploaded files are indexed at once, without runs. */
export const hasSource = (i: Pick<Instance, 'type' | 'source'>) => !!(i.type && i.source);
export const placeOf = (i: Pick<Instance, 'type' | 'source'>) => (!i.source ? '' : i.type === 'web-crawler' ? i.source.replace(/^https?:\/\/|\/$/g, '') : i.type === 'd1' ? '' : i.source);
export const summary = (i: Instance) => [kindOf(i), placeOf(i), hasSource(i) && i.paused && 'paused'].filter(Boolean).join(', ');

export const STATUS: Record<ItemStatus, { label: string; badge: string }> = {
  completed: { label: 'Indexed', badge: 'active' }, running: { label: 'Working', badge: 'running' }, queued: { label: 'Waiting', badge: 'queued' },
  outdated: { label: 'Out of date', badge: 'pending' }, skipped: { label: 'Left out', badge: 'off' }, error: { label: 'Failed', badge: 'error' },
};
export const itemStatus = (status: string) => STATUS[status as ItemStatus] ?? { label: status, badge: 'unknown' };
export const isBuiltin = (item: Pick<Item, 'source_id'>) => item.source_id === 'builtin';

export interface Health { tone: 'good' | 'busy' | 'warn' | 'bad' | 'none'; title: string; text: string; files: number | null }
/** The one sentence that somebody wants to read first. */
export function health(i: Instance, s: Stats): Health {
  const n = (v?: number) => v ?? 0, files = n(s.completed) + n(s.queued) + n(s.running) + n(s.error) + n(s.skipped) + n(s.outdated);
  if (s.degraded) return { tone: 'none', title: 'Cloudflare cannot count the files at the moment', text: 'Searches still work. Look again in a few minutes.', files: null };
  if (!files) return { tone: 'none', title: 'Nothing is indexed yet', text: hasSource(i) ? 'The first run may still be on its way.' : 'Upload the first file, and it can be found a moment later.', files };
  const waiting = n(s.queued) + n(s.running), again = n(s.outdated);
  if (waiting) return { tone: 'busy', title: `Indexing ${plural(waiting, 'file')}`, text: n(s.completed) ? `${plural(n(s.completed), 'file')} can already be found.` : 'None can be found yet.', files };
  if (n(s.error)) return { tone: n(s.error) > n(s.completed) ? 'bad' : 'warn', title: `${plural(n(s.error), 'file')} could not be indexed`, text: `${plural(n(s.completed), 'file')} can be found.`, files };
  if (i.paused) return { tone: 'warn', title: hasSource(i) ? 'New and changed files are not picked up' : 'This instance takes no new files', text: `${hasSource(i) ? 'Runs are' : 'It is'} paused. ${plural(n(s.completed), 'file')} can still be found.`, files };
  if (again) return { tone: 'busy', title: `${plural(again, 'file')} changed since the last run`, text: 'The next run reads them again. Until then, searches find the old text.', files };
  return { tone: 'good', title: 'Everything is indexed', text: `${plural(n(s.completed), 'file')} can be found.${n(s.skipped) ? ` ${plural(n(s.skipped), 'file')} ${s.skipped === 1 ? 'is' : 'are'} left out by your rules or because of the kind or size.` : ''}`, files };
}

/** Errors by kind, from two objects whose values Cloudflare does not describe. */
export const errorKinds = (s: Stats) => [s.index_source_errors, s.file_embed_errors].flatMap((o) => Object.entries(o ?? {})).map(([name, value]) => ({ name: errorName(name), count: typeof value === 'number' ? value : Array.isArray(value) ? value.length : null })).filter((e) => e.count !== 0);
export const errorName = (code: string) => (/^[a-z0-9_]+$/i.test(code) ? code.replace(/_/g, ' ').toLowerCase().replace(/^./, (c) => c.toUpperCase()) : code);

/* ---------- Files ---------- */

const MIB = 1024 * 1024;
const PLAIN = 'txt rst log ini conf env properties gitignore editorconfig toml markdown md mdx mdoc tex latex sh bat ps1 sgml json xml sql yaml yml css js ts tsx php py rb java c cpp cxx h hpp go rs swift dart tf el'.split(' ');
const RICH = 'pdf jpeg jpg png webp svg gif bmp html htm xlsx xlsm xlsb xls et docx ods odt csv numbers'.split(' ');
/** What the file dialog offers. */
export const UPLOADS = [...RICH, ...PLAIN.filter((e) => !RICH.includes(e))];
const PICTURES = ['jpeg', 'jpg', 'png', 'webp', 'svg', 'gif', 'bmp'];
export const isPicture = (name: string) => PICTURES.includes(name.split('.').pop()!.toLowerCase());
export const limitOf = (name: string, ocr: boolean) => { const end = name.split('.').pop()!.toLowerCase(); return (PLAIN.includes(end) || (end === 'pdf' && ocr) ? 10 : 4) * MIB; };
export function fileProblem({ name, size }: { name: string; size: number }, ocr: boolean): string | null {
  const limit = limitOf(name, ocr);
  if (!size) return `The file ${name} is empty.`;
  if (name.length > 128) return 'The name of the file is longer than 128 characters. Give it a shorter one.';
  if (size > limit) return `This file has ${(size / MIB).toFixed(1)} MiB. AI Search takes at most ${limit / MIB} MiB for this kind of file.${/\.pdf$/i.test(name) && !ocr && size <= 10 * MIB ? ' With text recognition turned on in the settings, a PDF can have 10 MiB.' : ''}`;
  return null;
}

/* ---------- Runs ---------- */

export const isRunning = (job: Job) => !!job.started_at && !job.ended_at;
/** Cloudflare writes these reasons as code. */
export const endReason = (job: Job) => (!job.ended_at ? (job.started_at ? 'Running' : 'Waiting') : job.end_reason ? errorName(job.end_reason) : 'Finished');
/** `created_at` of a line is a number, in seconds or in milliseconds. */
export const lineTime = (at: number) => (at < 1e11 ? at * 1000 : at);

/* ---------- Searching ---------- */

export type Way = 'hybrid' | 'vector' | 'keyword';
export interface Options { way: Way | ''; results: string; score: string; rerank: '' | 'on' | 'off'; rewrite: '' | 'on' | 'off'; model: string }
/** Empty means: as it is set for the instance. */
export const AS_SET: Options = { way: '', results: '', score: '', rerank: '', rewrite: '', model: '' };
export const waysOf = (i: Pick<Instance, 'index_method'>): Way[] => {
  const { vector = true, keyword = false } = i.index_method ?? {};
  return vector && keyword ? ['hybrid', 'vector', 'keyword'] : keyword ? ['keyword'] : ['vector'];
};
export const WAY_NAMES: Record<Way, string> = { hybrid: 'Meaning and words', vector: 'Meaning', keyword: 'Words' };

export function searchOptions({ way, results, score, rerank, rewrite }: Options) {
  const retrieval = { ...(way && { retrieval_type: way }), ...(results !== '' && { max_num_results: Number(results) }), ...(score !== '' && { match_threshold: Number(score) }) };
  return {
    ...(Object.keys(retrieval).length > 0 && { retrieval }),
    ...(rerank && { reranking: { enabled: rerank === 'on' } }),
    ...(rewrite && { query_rewrite: { enabled: rewrite === 'on' } }),
  };
}
export function optionProblem({ results, score }: Options): string | null {
  if (results !== '' && !(Number.isInteger(Number(results)) && Number(results) >= 1 && Number(results) <= 50)) return 'The number of results must be a whole number from 1 to 50.';
  if (score !== '' && !(Number(score) >= 0 && Number(score) <= 1)) return 'The smallest score must be from 0 to 1.';
  return null;
}
export interface Asked { answer: string; model?: string; chunks: Hit[] }
/** The answer comes as other providers send it, with what it is based on beside it. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function readAsked(result: any): Asked {
  const from = result?.choices ? result : (result?.result ?? {}), content = from.choices?.[0]?.message?.content;
  return { answer: typeof content === 'string' ? content : '', model: from.model || undefined, chunks: Array.isArray(from.chunks) ? from.chunks : [] };
}
/** The files behind an answer, each once, with the best score. */
export function filesOf(hits: Hit[]): { key: string; score: number; pieces: number }[] {
  const found = new Map<string, { key: string; score: number; pieces: number }>();
  for (const { item, score } of hits) {
    const key = item?.key ?? 'Unknown file', old = found.get(key);
    if (old) Object.assign(old, { pieces: old.pieces + 1, score: Math.max(old.score, score) });
    else found.set(key, { key, score, pieces: 1 });
  }
  return [...found.values()].sort((a, b) => b.score - a.score);
}

/* ---------- Changing settings ---------- */

/** Objects that Cloudflare replaces as a whole, so what a form does not show is sent back. */
const WHOLE = ['source_params', 'indexing_options', 'public_endpoint_params'];
const without = (value: Row, names: string[]) => Object.fromEntries(Object.entries(value).filter(([k, v]) => v !== null && v !== undefined && !names.includes(k)));

export const hasHeaders = (i: Instance) => Object.keys(i.source_params?.web_crawler?.parse_options?.include_headers ?? {}).length > 0;

/**
 * The body for a change. Settings that are left out stay as they are, but objects are replaced, so those
 * are filled up with what Cloudflare has now. Own domains are left out, which keeps them.
 */
export function changeBody(now: Instance, change: Row): Row {
  if (change.source_params && hasHeaders(now)) throw new Error('This instance sends its own headers to the website, and Slopflare does not send those back. Change the rules in the Cloudflare dashboard, so that the headers are not lost.');
  return Object.fromEntries(Object.entries(change).map(([name, value]) => [name, WHOLE.includes(name) ? { ...without((now[name] ?? {}) as Row, ['custom_domains']), ...(value as Row) } : value]));
}
/** True if what a form is about to change was changed by somebody else since the form was opened. */
export const changedElsewhere = (seen: Instance, now: Instance, change: Row) => Object.keys(change).some((name) => {
  const old = seen[name], fresh = now[name], parts = WHOLE.includes(name) ? Object.keys(change[name] as Row) : undefined;
  const pick = (v: unknown) => JSON.stringify(parts ? parts.map((p) => (v as Row | null)?.[p] ?? null) : (v ?? null));
  return pick(old) !== pick(fresh);
});
/** Only what differs from the instance, so that saving without a change sends nothing. */
export function differing(i: Instance, change: Row): Row {
  const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null) || ((a === undefined || a === null) && (b === '' || (Array.isArray(b) && !b.length))) || (Array.isArray(a) && !a.length && b === null);
  return Object.fromEntries(Object.entries(change).flatMap(([name, value]) => {
    if (!WHOLE.includes(name)) return same(i[name], value) ? [] : [[name, value]];
    const old = (i[name] ?? {}) as Row, parts = Object.entries(value as Row).filter(([k, v]) => !same(old[k], v));
    return parts.length ? [[name, Object.fromEntries(parts)]] : [];
  }));
}

export const INTERVALS: [string, string][] = [['900', '15 minutes'], ['1800', '30 minutes'], ['3600', 'hour'], ['7200', '2 hours'], ['14400', '4 hours'], ['21600', '6 hours'], ['43200', '12 hours'], ['86400', '24 hours']];
export const every = (seconds = 86400) => `Every ${INTERVALS.find(([v]) => v === String(seconds))?.[1] ?? `${num(seconds)} seconds`}`;
export const CACHE_TIMES: [string, string][] = [['600', '10 minutes'], ['1800', '30 minutes'], ['3600', '1 hour'], ['7200', '2 hours'], ['21600', '6 hours'], ['43200', '12 hours'], ['86400', '1 day'], ['172800', '2 days'], ['259200', '3 days'], ['518400', '6 days']];
export const CLOSENESS: [string, string][] = [['super_strict_match', 'Almost the same words'], ['close_enough', 'The same question in other words'], ['flexible_friend', 'A similar question'], ['anything_goes', 'Anything roughly alike']];
export const nameIn = (list: [string, string][], value: unknown) => list.find(([v]) => v === String(value))?.[1] ?? String(value);

const RULE = /^[*/\\]?[\w\-/.\\?*:=&%]+$/;
export function rulesProblem(rules: string[]): string | null {
  if (rules.length > 10) return 'Cloudflare allows at most 10 rules in each list.';
  const wrong = rules.find((r) => !RULE.test(r) || r.length > 500);
  return wrong ? `“${wrong.slice(0, 60)}” is not a valid rule. Write a path such as docs/** without spaces.` : null;
}

/* ---------- Public address ---------- */

export const publicHost = (i: Instance) => (i.public_endpoint_params?.custom_domains?.[0] ?? (i.public_endpoint_id ? `${i.public_endpoint_id}.search.ai.cloudflare.com` : null));
/** Everybody may ask 120 times a minute, unless something else is set. */
export const limitText = (limit?: PublicParams['rate_limit']) => { const minutes = (limit?.period_ms ?? 60_000) / 60_000; return `${num(limit?.requests ?? 120)} requests in ${minutes === 1 ? 'a minute' : minutes === 60 ? 'an hour' : `${num(minutes)} minutes`}`; };
/** Hosts of websites that may ask from a browser. The dash of a port and a star for all subdomains are allowed. */
export const hostsProblem = (hosts: string[]) => { const wrong = hosts.find((h) => !/^(\*|(\*\.)?([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}|localhost)(:\d{1,5})?$/i.test(h)); return wrong ? `“${wrong}” is not a host name. Write it like www.example.com, without https:// and without a path.` : null; };

/* ---------- Use of the account ---------- */

/** Free in every month, on every plan. */
export const FREE_SEARCH = { tokens: 5_000_000, storage: 10, semantic: 1000, words: 1000 };
/** Byte-hours as gigabytes over a whole month of 30 days, which is how storage is billed. */
export const gbMonths = (byteHours: number) => byteHours / 1e9 / (24 * 30);
export const monthStart = (now = Date.now()) => `${new Date(now).toISOString().slice(0, 7)}-01`;
/** What goes beyond the free part, in dollars. Images cost more than text. */
export function searchCost({ tokens, images, storage, semantic, words }: { tokens: number; images: number; storage: number; semantic: number; words: number }) {
  const over = (used: number, free: number) => Math.max(0, used - free), paid = over(tokens, FREE_SEARCH.tokens), left = Math.max(0, FREE_SEARCH.tokens - tokens);
  return paid * 0.75e-6 + over(images, left) * 0.5e-6 + over(storage, FREE_SEARCH.storage) * 2 + over(semantic, FREE_SEARCH.semantic) * 0.75e-3 + over(words, FREE_SEARCH.words) * 0.1e-3;
}
