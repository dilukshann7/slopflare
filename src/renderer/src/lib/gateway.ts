/** What the pages of AI Gateway work out: figures, stored requests from two different places, conversations, users and settings. */
import type { Query } from '../../../shared/types';
import { readAnswer, type Answer } from './ai';
import type { Filter, FilterField, FilterOp } from './filters';
import { num } from './format';
import { getPath, type Edit, type Field, type Form, type Row } from './resource';

/* ---------- Figures ---------- */

export interface Sums {
  count: number;
  sum: { cost: number; tokensIn: number; tokensOut: number; cachedRequests: number; erroredRequests: number };
}
export const NOTHING: Sums = { count: 0, sum: { cost: 0, tokensIn: 0, tokensOut: 0, cachedRequests: 0, erroredRequests: 0 } };

/** Requests cost far less than a cent, so small amounts keep two digits that say something. */
export function usd(n: number | null | undefined): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return '\u2013';
  const size = Math.abs(n);
  if (size > 0 && size < 0.000001) return 'under $0.000001';
  const digits = size >= 1000 ? 0 : size === 0 || size >= 0.1 ? 2 : Math.min(7, 1 - Math.floor(Math.log10(size)));
  return new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: Math.min(2, digits), maximumFractionDigits: digits }).format(n);
}

/** How long a request took. */
export const took = (ms: number | null | undefined) => (ms === null || ms === undefined || !Number.isFinite(ms) ? '\u2013' : ms < 1000 ? `${Math.round(ms)} ms` : ms < 60_000 ? `${num(ms / 1000)} s` : ms < 3_600_000 ? `${num(ms / 60_000)} min` : `${num(ms / 3_600_000)} hours`);
/** A number of seconds in the largest unit that fits exactly, such as 90 seconds or 1 hour. */
export function lasting(seconds: number): string {
  const [size, unit] = ([[86_400, 'day'], [3600, 'hour'], [60, 'minute']] as const).find(([s]) => seconds >= s && seconds % s === 0) ?? [1, 'second'], n = seconds / size;
  return `${num(n)} ${unit}${n === 1 ? '' : 's'}`;
}

export type Metric = 'requests' | 'tokens' | 'cost' | 'errors' | 'cached';
export const METRICS: Record<Metric, { label: string; of: (g: Sums) => number; format: (n: number) => string }> = {
  requests: { label: 'Requests', of: (g) => g.count, format: num },
  tokens: { label: 'Tokens', of: (g) => g.sum.tokensIn + g.sum.tokensOut, format: num },
  cost: { label: 'Cost', of: (g) => g.sum.cost, format: usd },
  errors: { label: 'Errors', of: (g) => g.sum.erroredRequests, format: num },
  cached: { label: 'From cache', of: (g) => g.sum.cachedRequests, format: num },
};

/** Adds up groups with the same name. */
export function merge<G extends Sums>(groups: G[], nameOf: (g: G) => string): (Sums & { name: string })[] {
  const found = new Map<string, Sums & { name: string }>();
  for (const g of groups) {
    const name = nameOf(g), old = found.get(name) ?? { name, count: 0, sum: { ...NOTHING.sum } };
    old.count += g.count;
    for (const key of Object.keys(old.sum) as (keyof Sums['sum'])[]) old.sum[key] += g.sum[key] ?? 0;
    found.set(name, old);
  }
  return [...found.values()].sort((a, b) => b.count - a.count);
}

const FIGURE_FILTERS: Record<string, { name: string; type: 'string' | 'uint16' | 'uint8'; ops?: Partial<Record<FilterOp, string>> }> = {
  provider: { name: 'provider', type: 'string' },
  model: { name: 'model', type: 'string' },
  status: { name: 'statusCode', type: 'uint16' },
  result: { name: 'error', type: 'uint8' },
  cached: { name: 'cached', type: 'uint8' },
  limited: { name: 'rateLimited', type: 'uint8' },
  agent: { name: 'userAgent', type: 'string' },
  label: { name: 'metadataKeys', type: 'string', ops: { is: '_has', not: '_nothas' } },
  labelValue: { name: 'metadataValues', type: 'string', ops: { is: '_has', not: '_nothas' } },
};
const SUFFIX: Record<FilterOp, string> = { is: '', not: '_neq', has: '_like', without: '_notlike', over: '_gt', under: '_lt' };

/** Filters for a GraphQL query. Values travel as variables, so nothing that somebody typed becomes a part of the query. */
export function figureFilter(filters: Filter[]): { declare: string; text: string; variables: Record<string, string | number> } {
  const variables: Record<string, string | number> = {}, declare: string[] = [], parts: string[] = [];
  filters.forEach(({ field, op, value }, i) => {
    const known = FIGURE_FILTERS[field];
    if (!known) return;
    variables[`f${i}`] = known.type !== 'string' ? Number(value) : op === 'has' || op === 'without' ? `%${value.replace(/[\\%_]/g, '\\$&')}%` : value;
    declare.push(`, $f${i}: ${known.type}!`);
    parts.push(`{ ${known.name}${known.ops?.[op] ?? SUFFIX[op]}: $f${i} }`);
  });
  return { declare: declare.join(''), text: parts.length ? `, AND: [${parts.join(', ')}]` : '', variables };
}

const CODE = (value: string) => !/^[1-5]\d\d$/.test(value) && 'Enter a status code from 100 to 599.';
const YES_NO = (yes: string, no: string): [string, string][] => [['1', yes], ['0', no]];
const TEXT_OPS: FilterOp[] = ['is', 'not', 'has', 'without'];
export const FIGURE_FIELDS: FilterField[] = [
  { id: 'provider', label: 'Provider', ops: TEXT_OPS, placeholder: 'openai' },
  { id: 'model', label: 'Model', ops: TEXT_OPS, placeholder: 'gpt' },
  { id: 'result', label: 'Result', ops: ['is'], options: YES_NO('Failed', 'Answered') },
  { id: 'status', label: 'Status code', ops: ['is', 'not', 'over', 'under'], placeholder: '429', check: CODE },
  { id: 'cached', label: 'From cache', ops: ['is'], options: YES_NO('Yes', 'No') },
  { id: 'limited', label: 'Over the rate limit', ops: ['is'], options: YES_NO('Yes', 'No') },
  { id: 'agent', label: 'App (user agent)', ops: TEXT_OPS, placeholder: 'my-app' },
  { id: 'label', label: 'Has the label', placeholder: 'team', hint: 'Labels are the metadata that an app sends with a request.' },
  { id: 'labelValue', label: 'Has the label value', placeholder: 'support' },
];

/* ---------- Stored requests ---------- */

/** Cloudflare keeps the requests of older accounts with the gateway, and those of newer ones in Workers Observability. */
export type Place = 'legacy' | 'workers_observability';

/** A stored request without its texts, whatever place it comes from. */
export interface LogEntry {
  id: string;
  time: number;
  provider?: string;
  model?: string;
  /** What the app asked for, if another model answered. */
  asked?: string;
  kind?: string;
  path?: string;
  agent?: string;
  status?: number;
  failed: boolean;
  cached: boolean;
  cost: number | null;
  tokensIn: number | null;
  tokensOut: number | null;
  ms: number | null;
  /** Which step of a chain of fallbacks answered, from 0. */
  step?: number;
  labels: [name: string, value: string][];
  /** False if the texts were not stored on purpose. */
  texts?: boolean;
}

export interface LegacyLog {
  id: string;
  created_at: string;
  provider: string;
  model: string;
  model_type?: string;
  path?: string;
  duration: number;
  status_code?: number;
  success: boolean;
  cached: boolean;
  cost?: number;
  tokens_in: number | null;
  tokens_out: number | null;
  step?: number;
  metadata?: string;
  collect_log_payload?: boolean | null;
}
/** What only the answer for a single request has. */
export interface LegacyDetail extends LegacyLog {
  request_head?: string;
  request_head_complete?: boolean;
  response_head?: string;
  response_head_complete?: boolean;
}

const numeric = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v)) ? Number(v) : null);
const text = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() ? v : typeof v === 'number' ? String(v) : undefined);
const parsed = (v: unknown): unknown => {
  if (typeof v !== 'string' || !/^\s*[[{"]/.test(v)) return v;
  try { return JSON.parse(v); } catch { return v; }
};
/** The metadata of a request comes as an object or as its JSON. */
export function labelsOf(value: unknown): [string, string][] {
  const data = parsed(value);
  return data && typeof data === 'object' && !Array.isArray(data) ? Object.entries(data).filter(([, v]) => v !== null && v !== undefined && v !== '').map(([k, v]) => [k, typeof v === 'object' ? JSON.stringify(v) : String(v)]) : [];
}

export const fromLegacy = (l: LegacyLog): LogEntry => ({
  id: l.id, time: Date.parse(l.created_at), provider: text(l.provider), model: text(l.model), kind: text(l.model_type), path: text(l.path), status: l.status_code || undefined,
  failed: !l.success, cached: l.cached, cost: numeric(l.cost), tokensIn: numeric(l.tokens_in), tokensOut: numeric(l.tokens_out), ms: numeric(l.duration), step: l.step, labels: labelsOf(l.metadata), texts: l.collect_log_payload === false ? false : undefined,
});

export interface TelemetryEvent {
  timestamp: number;
  source?: unknown;
  $metadata: { id: string; requestId?: string; statusCode?: number; duration?: number; cost?: number; provider?: string; error?: string };
}

/**
 * Cloudflare documents this storage, but not the names of its fields. So each field is looked up among the
 * names that Cloudflare uses for the same thing in its other logs, and in exported traces.
 */
const NAMES = {
  gateway: ['gatewayid', 'gatewayname', 'gateway', 'aigatewayid', 'aigateway'],
  model: ['responsemodel', 'model', 'modelname', 'modelid'],
  asked: ['requestedmodel', 'requestmodel'],
  provider: ['provider', 'modelprovider', 'providername', 'providerid'],
  status: ['statuscode', 'responsestatus', 'httpstatus', 'status'],
  success: ['success'],
  failed: ['iserror', 'errored', 'error'],
  cached: ['cached', 'cachehit', 'iscached', 'cachestatus'],
  cost: ['cost', 'totalcost', 'costusd'],
  tokensIn: ['tokensin', 'inputtokens', 'prompttokens'],
  tokensOut: ['tokensout', 'outputtokens', 'completiontokens'],
  ms: ['durationms', 'duration', 'latencyms', 'latency'],
  kind: ['modeltype'],
  path: ['endpoint', 'path'],
  agent: ['useragent'],
  step: ['step'],
  labels: ['metadata', 'custommetadata'],
  request: ['requestbody', 'requesthead', 'promptjson', 'request', 'prompt', 'input'],
  response: ['responsebody', 'responsehead', 'completionjson', 'response', 'completion', 'output'],
} satisfies Record<string, string[]>;
export type EventField = keyof typeof NAMES;

const squash = (parts: string[]) => parts.join('').toLowerCase().replace(/[^a-z0-9]/g, '');
/** Whether the end of a path is this name: `metrics.durationMs` ends with "durationms", and `gen_ai.usage.input_tokens` with "inputtokens". */
const endsWith = (path: string[], name: string) => path.some((_, i) => squash(path.slice(i)) === name);

/** Every value of an event with its path, nearest first. Dots in a name count like levels, because Cloudflare writes both. */
function walk(source: unknown, depth = 4): { path: string[]; value: unknown }[] {
  const out: { path: string[]; value: unknown }[] = [];
  let level: { path: string[]; value: unknown }[] = [{ path: [], value: source }];
  for (let d = 0; d < depth && level.length; d++) {
    level = level.flatMap(({ path, value }) => (value && typeof value === 'object' && !Array.isArray(value) ? Object.entries(value).map(([k, v]) => ({ path: [...path, ...k.split('.')], value: v })) : []));
    out.push(...level);
  }
  return out;
}

const plain = (v: unknown) => typeof v !== 'object' || v === null;
function find(nodes: { path: string[]; value: unknown }[], field: EventField, fits: (v: unknown) => boolean = plain): unknown {
  for (const name of NAMES[field]) {
    const hit = nodes.find((n) => n.value !== null && n.value !== undefined && n.value !== '' && fits(n.value) && endsWith(n.path, name));
    if (hit) return hit.value;
  }
  return undefined;
}
const yes = (v: unknown) => v === true || v === 1 || (typeof v === 'string' && /^(1|true|yes|hit)$/i.test(v));

/** Reads an event of Workers Observability. The texts are left behind, so that a list never keeps them. */
export function fromEvent({ timestamp, source, $metadata: meta }: TelemetryEvent): LogEntry {
  const nodes = walk(parsed(source));
  const status = numeric(find(nodes, 'status', (v) => plain(v) && numeric(v) !== null)) ?? numeric(meta.statusCode) ?? undefined;
  const success = find(nodes, 'success'), failed = find(nodes, 'failed'), model = text(find(nodes, 'model')), asked = text(find(nodes, 'asked'));
  return {
    id: meta.id, time: timestamp, provider: text(find(nodes, 'provider')) ?? text(meta.provider), model: model ?? asked, asked: asked && asked !== model ? asked : undefined,
    kind: text(find(nodes, 'kind')), path: text(find(nodes, 'path')), agent: text(find(nodes, 'agent')), status,
    failed: status !== undefined ? status >= 400 : success !== undefined ? !yes(success) : typeof failed === 'string' ? !/^(false|0)$/i.test(failed) : failed !== undefined ? yes(failed) : !!meta.error,
    cached: yes(find(nodes, 'cached')), cost: numeric(find(nodes, 'cost')) ?? numeric(meta.cost), tokensIn: numeric(find(nodes, 'tokensIn')), tokensOut: numeric(find(nodes, 'tokensOut')),
    ms: numeric(find(nodes, 'ms')) ?? numeric(meta.duration), step: numeric(find(nodes, 'step')) ?? undefined,
    labels: labelsOf(find(nodes, 'labels', (v) => labelsOf(v).length > 0)),
  };
}

/** The two texts of an event, for the moment in which somebody opens it. */
export function textsOf(source: unknown): { request?: unknown; response?: unknown } {
  const nodes = walk(parsed(source));
  const body = (v: unknown) => (typeof v === 'string' ? v.length > 0 : !!v && typeof v === 'object' && Object.keys(v).length > 0);
  return { request: parsed(find(nodes, 'request', body)), response: parsed(find(nodes, 'response', body)) };
}

export interface TelemetryKey { key: string; type: 'string' | 'number' | 'boolean' }
export type FieldMap = Partial<Record<EventField, TelemetryKey>>;

/** The names that this account's events have for the fields that can be asked for. Own fields go before those that Cloudflare adds to all events. */
export function fieldMap(keys: TelemetryKey[]): FieldMap {
  const own = keys.filter((k) => !/^\$(workers|cloudflare|baselime)/.test(k.key)).map((k) => ({ ...k, path: k.key.replace(/^\$metadata\./, '').split('.'), added: k.key.startsWith('$') }))
    .sort((a, b) => Number(a.added) - Number(b.added) || a.path.length - b.path.length);
  const map: FieldMap = {};
  for (const field of ['gateway', 'provider', 'model', 'status', 'cached', 'cost', 'tokensIn', 'tokensOut', 'ms'] as const) {
    for (const name of NAMES[field]) {
      const hit = own.find((k) => endsWith(k.path, name) && (field === 'status' || field === 'cost' || field === 'ms' || field === 'tokensIn' || field === 'tokensOut' ? k.type === 'number' : field === 'cached' ? k.type !== 'string' : k.type === 'string'));
      if (hit) { map[field] = { key: hit.key, type: hit.type }; break; }
    }
  }
  return map;
}

export interface Asked {
  filters: Filter[];
  /** Free text. */
  words: string;
  from: number;
  to: number;
}
export type Period = '1h' | '24h' | '3d' | '7d' | '30d' | 'all' | 'own';
const HOURS: Record<Exclude<Period, 'all' | 'own'>, number> = { '1h': 1, '24h': 24, '3d': 72, '7d': 168, '30d': 720 };
/** What can be looked at. Workers Observability searches at most seven days at once, and the old storage has no end. */
export const periodsOf = (place: Place): [Period, string][] => (place === 'legacy' ? [['24h', '24 hours'], ['7d', '7 days'], ['30d', '30 days'], ['all', 'All'], ['own', 'Dates']] : [['1h', '1 hour'], ['24h', '24 hours'], ['3d', '3 days'], ['7d', '7 days'], ['own', 'Dates']]);
/** Start and end of a period, or what is wrong with it. `own` has local times, as the browser's fields write them. */
export function spanOf(period: Period, own: { from: string; to: string }, place: Place, now = Date.now()): { from: number; to: number } | string {
  if (period === 'all') return { from: 0, to: now };
  if (period !== 'own') return { from: now - HOURS[period] * 3_600_000, to: now };
  const from = Date.parse(own.from), to = own.to ? Date.parse(own.to) : now;
  if (Number.isNaN(from) || Number.isNaN(to)) return 'Choose when the period starts.';
  if (from >= to) return 'The start has to be before the end.';
  if (place !== 'legacy' && to - from > LONGEST) return 'Cloudflare searches at most 7 days at once.';
  return { from, to };
}

export const LOG_PAGE = 50;
/** Workers Observability answers at most this much time at once. */
export const LONGEST = 7 * 86_400_000;

/** Filters that the storage understands. The old one compares only with "is", "more than" and "less than". */
export function logFields(place: Place, map: FieldMap, known: { providers: string[]; models: string[] }): FilterField[] {
  const choose = (list: string[]) => (list.length ? { options: list.map((x): [string, string] => [x, x]) } : {});
  const amount = (value: string) => !(Number(value) >= 0) && 'Enter a number.';
  const old = place === 'legacy', ops: FilterOp[] = old ? ['is'] : ['is', 'not'], range: FilterOp[] = ['over', 'under'];
  const all: (FilterField & { has: boolean })[] = [
    { id: 'result', label: 'Result', ops: ['is'], options: YES_NO('Failed', 'Answered'), has: old || !!map.status },
    { id: 'provider', label: 'Provider', ops, ...choose(known.providers), placeholder: 'openai', has: old || !!map.provider },
    { id: 'model', label: 'Model', ops, ...choose(known.models), placeholder: 'gpt-5.5-mini', has: old || !!map.model },
    { id: 'status', label: 'Status code', ops: ['is', 'not', 'over', 'under'], placeholder: '429', check: CODE, has: !old && !!map.status },
    { id: 'cached', label: 'From cache', ops: ['is'], options: YES_NO('Yes', 'No'), has: old || !!map.cached },
    { id: 'cost', label: 'Cost in US dollars', ops: range, placeholder: '0.01', check: amount, has: old || !!map.cost },
    { id: 'tokens', label: 'Tokens in and out', ops: range, placeholder: '1000', check: amount, has: old },
    { id: 'tokensIn', label: 'Tokens in', ops: range, placeholder: '1000', check: amount, has: old || !!map.tokensIn },
    { id: 'tokensOut', label: 'Tokens out', ops: range, placeholder: '1000', check: amount, has: old || !!map.tokensOut },
    { id: 'ms', label: 'Duration in milliseconds', ops: range, placeholder: '5000', check: amount, has: old || !!map.ms },
    { id: 'rating', label: 'Rating', ops: ['is'], options: [['1', 'Good'], ['-1', 'Bad'], ['0', 'Not rated']], has: old },
  ];
  return all.filter((f) => f.has).map(({ has: _, ...f }) => f);
}

const RANGES: Record<string, string> = { cost: 'cost', tokens: 'total_tokens', tokensIn: 'tokens_in', tokensOut: 'tokens_out', ms: 'duration' };
/** The question to the old storage. Its end is fixed, so that new requests do not move the pages. */
export function legacyQuery({ filters, words, from, to }: Asked, page: number): Query {
  const query: Query = { page, per_page: LOG_PAGE, order_by: 'created_at', order_by_direction: 'desc', start_date: from ? new Date(from).toISOString() : undefined, end_date: new Date(to).toISOString(), search: words || undefined };
  for (const { field, op, value } of filters) {
    if (RANGES[field]) query[`${op === 'over' ? 'min' : 'max'}_${RANGES[field]}`] = Number(value);
    else if (field === 'result') query.success = value === '0';
    else if (field === 'cached') query.cached = value === '1';
    else if (field === 'rating') query.feedback = Number(value);
    else if (field === 'provider' || field === 'model') query[field] = value;
  }
  return query;
}

type Leaf = { kind: 'filter'; key: string; operation: string; type: string; value: string | number | boolean };
type Group = { kind: 'group'; filterCombination: 'and' | 'or'; filters: (Leaf | Group)[] };
const OPERATION: Record<FilterOp, string> = { is: 'eq', not: 'neq', has: 'includes', without: 'not_includes', over: 'gt', under: 'lt' };

/** Only events of one gateway. They can carry its name, or an ID that stays when another gateway gets the same name. */
export function ofGateway(map: FieldMap, gateway: { id: string; internal_id?: string }): (Leaf | Group)[] {
  if (!map.gateway) return [];
  const leaf = (value: string): Leaf => ({ kind: 'filter', key: map.gateway!.key, operation: 'eq', type: 'string', value });
  return gateway.internal_id ? [{ kind: 'group', filterCombination: 'or', filters: [leaf(gateway.id), leaf(gateway.internal_id)] }] : [leaf(gateway.id)];
}

/** The question to Workers Observability. `one` asks for a single event. */
export function eventQuery(map: FieldMap, gateway: { id: string; internal_id?: string }, { filters, words, from, to }: Asked, { offset, one, limit = LOG_PAGE }: { offset?: string; one?: string; limit?: number } = {}) {
  const list: (Leaf | Group)[] = one ? [{ kind: 'filter', key: '$metadata.id', operation: 'eq', type: 'string', value: one }] : ofGateway(map, gateway);
  for (const { field, op, value } of filters) {
    const known = field === 'result' ? map.status : map[field as EventField];
    if (!known) continue;
    if (field === 'result') list.push({ kind: 'filter', key: known.key, operation: value === '1' ? 'gte' : 'lt', type: 'number', value: 400 });
    else list.push({ kind: 'filter', key: known.key, operation: OPERATION[op], type: known.type, value: known.type === 'number' ? Number(value) : known.type === 'boolean' ? value === '1' : value });
  }
  // Without a field for the gateway, its name is searched for in the whole event, and the answers are checked again.
  const needle = words || (map.gateway || one ? '' : gateway.id);
  return {
    queryId: 'slopflare', dry: true, view: 'events', limit, timeframe: { from, to }, ...(offset ? { offset } : {}),
    parameters: { datasets: ['ai-gateway'], filters: list, ...(needle ? { needle: { value: needle, matchCase: false, isRegex: false } } : {}) },
  };
}

/** Whether an event belongs to a gateway, if no filter could say so. A word in a prompt is not enough: one of its values has to be the name or the ID. */
export function isOf({ source }: TelemetryEvent, gateway: { id: string; internal_id?: string }): boolean {
  const leaves = walk(parsed(source)).filter((n) => plain(n.value)), named = leaves.filter((n) => /gateway/i.test(n.path.join('.')));
  return (named.length ? named : leaves).some((n) => n.value === gateway.id || (!!gateway.internal_id && n.value === gateway.internal_id));
}

export interface Silence {
  /** What the figures counted in the same period. Null if that is not known. */
  counted: number | null;
  collects: boolean;
  place: Place;
  /** Filters or words are set. */
  narrowed: boolean;
}
/** Why there is nothing to see. Never just "nothing", if Cloudflare did count requests. */
export function whyEmpty({ counted, collects, place, narrowed }: Silence): { title: string; text: string } {
  if (narrowed) return { title: 'No request matches', text: 'Change the filters, or choose a longer period.' };
  if (!collects) return { title: 'Logs are off', text: `${counted ? `${num(counted)} requests went through this gateway in this period, but none was stored. ` : ''}Turn on logs to see the requests that come in from then on, with prompts and answers.` };
  if (counted) return {
    title: 'No request was stored',
    text: `Cloudflare counted ${num(counted)} request${counted === 1 ? '' : 's'} in this period, but has no log of them here. Logs may have been off then, the app may send cf-aig-collect-log: false${place === 'legacy' ? ', the storage may be full, or the logs were deleted.' : ', or the logs are older than your plan keeps them.'}`,
  };
  return { title: 'No requests in this period', text: counted === 0 ? 'New requests take up to a minute to appear.' : 'Requests appear here a moment after an app sent them through this gateway.' };
}

/* ---------- Prompts and answers ---------- */

export interface Turn {
  role: 'system' | 'user' | 'assistant' | 'tool';
  text: string;
  /** Parts that are no text, such as a picture or the use of a tool. */
  parts?: string[];
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any;
const ROLES: Record<string, Turn['role']> = { system: 'system', developer: 'system', user: 'user', human: 'user', assistant: 'assistant', model: 'assistant', tool: 'tool', function: 'tool' };

/** Text and other parts of what one side said, in the forms of OpenAI, Anthropic and Google. */
function pieces(content: Json): { text: string; parts: string[] } {
  if (typeof content === 'string') return { text: content, parts: [] };
  const texts: string[] = [], parts: string[] = [];
  for (const p of Array.isArray(content) ? content : content ? [content] : []) {
    const kind = String(p?.type ?? '');
    if (typeof p === 'string') texts.push(p);
    else if (typeof p?.text === 'string') texts.push(p.text);
    else if (/image/.test(kind) || p?.inlineData || p?.inline_data) parts.push('Picture');
    else if (/audio/.test(kind)) parts.push('Sound');
    else if (/file|document/.test(kind)) parts.push('File');
    else if (kind === 'tool_use' || p?.functionCall) parts.push(`Uses the tool ${p.name ?? p.functionCall?.name ?? ''}`.trim());
    else if (kind === 'tool_result' || p?.functionResponse) { const inner = pieces(p.content ?? ''); texts.push(inner.text); parts.push('Result of a tool', ...inner.parts); }
  }
  return { text: texts.filter(Boolean).join('\n\n'), parts };
}
const toolCalls = (message: Json): string[] => (Array.isArray(message?.tool_calls) ? message.tool_calls.map((t: Json) => `Uses the tool ${t?.function?.name ?? t?.name ?? ''}`.trim()) : []);
const turn = (role: string, content: Json, more: string[] = []): Turn => {
  const { text: said, parts } = pieces(content), all = [...parts, ...more];
  return { role: ROLES[role] ?? 'user', text: said, ...(all.length ? { parts: all } : {}) };
};

/** What an app sent to a model, as a conversation. Null for anything that is no conversation, such as a request for vectors. */
export function readPrompt(body: unknown): Turn[] | null {
  const b = body as Json;
  if (typeof b === 'string') return b.trim() ? [{ role: 'user', text: b }] : null;
  if (Array.isArray(b)) return b.length && b.every((m) => m?.role) ? b.map((m) => turn(m.role, m.content, toolCalls(m))) : null;
  if (!b || typeof b !== 'object') return null;
  if (b.result && b.success !== undefined) return readPrompt(b.result);
  // The envelope of Cloudflare's own address for all models.
  if (b.input && typeof b.input === 'object' && !Array.isArray(b.input) && b.model) return readPrompt(b.input);
  const start = b.system ?? b.instructions ?? b.systemInstruction?.parts ?? b.system_instruction?.parts;
  const first = start ? [turn('system', start)] : [];
  if (Array.isArray(b.messages)) return [...first, ...b.messages.map((m: Json) => turn(m?.role, m?.content, toolCalls(m)))];
  if (Array.isArray(b.contents)) return [...first, ...b.contents.map((m: Json) => turn(m?.role ?? 'user', m?.parts))];
  if (Array.isArray(b.input) && b.input.some((m: Json) => m?.role)) return [...first, ...b.input.filter((m: Json) => m?.role).map((m: Json) => turn(m.role, m.content))];
  if (typeof b.prompt === 'string') return [...first, { role: 'user', text: b.prompt }];
  if (typeof b.input === 'string') return [...first, { role: 'user', text: b.input }];
  return null;
}

/** One answer from the pieces in which it was streamed. */
function readStream(chunks: Json[]): Answer | null {
  let said = '', thinking = '', cut = false;
  for (const c of chunks) {
    const delta = c?.choices?.[0]?.delta;
    said += delta?.content ?? (c?.type === 'content_block_delta' ? c.delta?.text : c?.type === 'response.output_text.delta' ? c.delta : typeof c?.response === 'string' ? c.response : c?.candidates ? pieces(c.candidates[0]?.content?.parts).text : c?.choices?.[0]?.text) ?? '';
    thinking += delta?.reasoning_content ?? delta?.reasoning ?? (c?.type === 'content_block_delta' ? c.delta?.thinking : '') ?? '';
    cut ||= c?.choices?.[0]?.finish_reason === 'length' || c?.delta?.stop_reason === 'max_tokens';
  }
  return said || thinking ? { text: said.trim(), thinking: thinking.trim() || undefined, cut } : null;
}

/** The answer of a model. Null if it is something else than text, or an error. */
export function readReply(body: unknown): (Answer & { parts?: string[] }) | null {
  const b = body as Json;
  if (typeof b === 'string') {
    if (!/^\s*(event|data):/.test(b)) return b.trim() ? { text: b.trim() } : null;
    return readStream(b.split('\n').filter((l) => l.startsWith('data:')).map((l) => parsed(l.slice(5).trim())));
  }
  if (Array.isArray(b)) return readStream(b);
  if (!b || typeof b !== 'object' || b.error) return null;
  if (b.result && typeof b.result === 'object' && b.success !== undefined) return readReply(b.result);
  if (Array.isArray(b.streamed_data)) return readStream(b.streamed_data);
  if (b.type === 'message' && Array.isArray(b.content)) {
    const { text: said, parts } = pieces(b.content), thinking = b.content.filter((c: Json) => c?.type === 'thinking').map((c: Json) => c.thinking).join('\n\n');
    return { text: said, thinking: thinking || undefined, cut: b.stop_reason === 'max_tokens', ...(parts.length ? { parts } : {}) };
  }
  if (Array.isArray(b.candidates)) {
    const { text: said, parts } = pieces(b.candidates[0]?.content?.parts);
    return { text: said, cut: b.candidates[0]?.finishReason === 'MAX_TOKENS', ...(parts.length ? { parts } : {}) };
  }
  const answer = readAnswer(b), calls = toolCalls(b.choices?.[0]?.message);
  return answer && (answer.text || answer.thinking || calls.length) ? { ...answer, ...(calls.length ? { parts: calls } : {}) } : null;
}

/** What went wrong, in the provider's words. */
export function readError(body: unknown): string | null {
  const b = body as Json, e = b?.error ?? b?.errors?.[0] ?? (Array.isArray(b) ? b[0]?.error : undefined);
  return typeof e === 'string' ? e : typeof e?.message === 'string' ? e.message : typeof b?.message === 'string' && !b.choices ? b.message : null;
}

/* ---------- Connecting an app ---------- */

export type Way = 'openai' | 'anthropic' | 'worker' | 'curl';
export const WAYS: [Way, string][] = [['openai', 'OpenAI SDK'], ['anthropic', 'Anthropic SDK'], ['worker', 'Worker'], ['curl', 'curl']];
/** The address for all models. Models have the name of their maker in front, as in openai/gpt-6.2-sol. */
export const restAddress = (account: string) => `https://api.cloudflare.com/client/v4/accounts/${account}/ai/v1`;

/** Code that works after a token is filled in. Names of models are those of Cloudflare's documentation. */
export function sample(way: Way, account: string, gateway: string): string {
  const base = restAddress(account);
  if (way === 'openai') return `import OpenAI from "openai";

const client = new OpenAI({
  apiKey: process.env.CLOUDFLARE_API_TOKEN,
  baseURL: "${base}",
  defaultHeaders: { "cf-aig-gateway-id": "${gateway}" },
});

const answer = await client.chat.completions.create({
  model: "openai/gpt-6.2-sol",
  messages: [{ role: "user", content: "What is Cloudflare?" }],
});`;
  if (way === 'anthropic') return `import Anthropic from "@anthropic-ai/sdk";

const client = new Anthropic({
  apiKey: process.env.CLOUDFLARE_API_TOKEN,
  baseURL: "${base}",
  defaultHeaders: { "cf-aig-gateway-id": "${gateway}" },
});

const answer = await client.messages.create({
  model: "anthropic/claude-sonnet-5.6",
  max_tokens: 512,
  messages: [{ role: "user", content: "What is Cloudflare?" }],
});`;
  if (way === 'worker') return `// wrangler.jsonc: "ai": { "binding": "AI" }
export default {
  async fetch(request, env) {
    const answer = await env.AI.run(
      "@cf/deepseek-ai/deepseek-v4.1-flash-1214",
      { messages: [{ role: "user", content: "What is Cloudflare?" }] },
      { gateway: { id: "${gateway}" } },
    );
    return Response.json(answer);
  },
};`;
  return `curl "${base}/chat/completions" \\
  --header "Authorization: Bearer $CLOUDFLARE_API_TOKEN" \\
  --header "cf-aig-gateway-id: ${gateway}" \\
  --header "Content-Type: application/json" \\
  --data '{
    "model": "openai/gpt-6.2-sol",
    "messages": [{ "role": "user", "content": "What is Cloudflare?" }]
  }'`;
}

/** Providers with an address of their own, as they stand in the address. */
export const PROVIDERS: [string, string][] = [
  ['openai', 'OpenAI'], ['anthropic', 'Anthropic'], ['google-ai-studio', 'Google AI Studio'], ['workers-ai', 'Workers AI'], ['aws-bedrock', 'Amazon Bedrock'], ['azure-openai', 'Azure OpenAI'], ['google-vertex-ai', 'Google Vertex AI'],
  ['baseten', 'Baseten'], ['cartesia', 'Cartesia'], ['cerebras', 'Cerebras'], ['cohere', 'Cohere'], ['deepgram', 'Deepgram'], ['deepseek', 'DeepSeek'], ['elevenlabs', 'ElevenLabs'], ['fal', 'Fal'], ['groq', 'Groq'], ['huggingface', 'Hugging Face'],
  ['ideogram', 'Ideogram'], ['mistral', 'Mistral'], ['openrouter', 'OpenRouter'], ['parallel', 'Parallel'], ['perplexity-ai', 'Perplexity'], ['replicate', 'Replicate'], ['grok', 'xAI'],
];
const PROVIDER_NAMES = Object.fromEntries(PROVIDERS);
/** A provider as people write it. */
export const providerName = (id: string | undefined) => (id ? (PROVIDER_NAMES[id] ?? id) : 'Unknown provider');

/* ---------- Users ---------- */

export interface UserDay {
  sum: { spend: number; requests: number; sessions: number; totalTokens: number; abnormalSessionCount: number };
  dimensions: { userId: string; commonName: string; date: string; topModel: string; topProvider: string; flagAbnormalCost: number };
}
export interface User {
  id: string;
  /** The ID is a name from Cloudflare Access, because there is nothing else. */
  named: boolean;
  name: string;
  spend: number;
  requests: number;
  sessions: number;
  tokens: number;
  /** Model and provider of the day on which this user spent most. */
  model: string;
  provider: string;
  days: number;
  last: string;
  /** Sessions that cost unusually much for this user. */
  odd: number;
}

/** One entry per person, who spent most first. Requests without an identity are left out: they belong to nobody in particular. */
export function usersOf(rows: UserDay[]): User[] {
  const found = new Map<string, User & { best: number; dates: Set<string> }>();
  for (const { sum, dimensions: d } of rows) {
    const id = d.userId || d.commonName;
    if (!id) continue;
    const u = found.get(id) ?? { id, named: !d.userId, name: '', spend: 0, requests: 0, sessions: 0, tokens: 0, model: '', provider: '', days: 0, last: '', odd: 0, best: -1, dates: new Set<string>() };
    u.name ||= d.commonName;
    u.spend += sum.spend;
    u.requests += sum.requests;
    u.sessions += sum.sessions;
    u.tokens += sum.totalTokens;
    u.odd += Math.max(sum.abnormalSessionCount, d.flagAbnormalCost ? 1 : 0);
    u.dates.add(d.date);
    if (d.date > u.last) u.last = d.date;
    if (sum.spend > u.best) Object.assign(u, { best: sum.spend, model: d.topModel, provider: d.topProvider });
    found.set(id, u);
  }
  return [...found.values()].map(({ best: _, dates, ...u }) => ({ ...u, name: u.name || u.id, days: dates.size })).sort((a, b) => b.spend - a.spend || b.requests - a.requests);
}

export function median(values: number[]): number | null {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b), half = sorted.length >> 1;
  return sorted.length % 2 ? sorted[half] : (sorted[half - 1] + sorted[half]) / 2;
}

/** The figures above the list of users. Cloudflare suggests to look at everybody who spends twice the median. */
export function insights(users: User[], rows: UserDay[]) {
  const all = rows.reduce((n, r) => n + r.sum.requests, 0), known = users.reduce((n, u) => n + u.requests, 0);
  const middle = median(users.map((u) => u.spend));
  const busiest = [...users].sort((a, b) => b.requests - a.requests).slice(0, Math.ceil(users.length / 10)).reduce((n, u) => n + u.requests, 0);
  return {
    requests: all, spend: rows.reduce((n, r) => n + r.sum.spend, 0), medianSpend: middle, medianTokens: median(users.map((u) => u.tokens)),
    /** In percent. */
    coverage: all ? (known / all) * 100 : null, busiest: known ? (busiest / known) * 100 : null,
    review: new Set(users.filter((u) => u.odd > 0 || (users.length > 1 && !!middle && u.spend >= 2 * middle)).map((u) => u.id)),
  };
}

/** Whether a model fits its tasks, in the words of Cloudflare's verdicts. */
export const FIT: Record<string, { label: string; status: string }> = {
  overkill: { label: 'More than needed', status: 'pending' },
  appropriate: { label: 'Fits', status: 'active' },
  underpowered: { label: 'Too weak', status: 'failed' },
  skip: { label: 'Not judged', status: 'unknown' },
};

/* ---------- Settings ---------- */

export interface Otel {
  url: string;
  headers: Record<string, string>;
  authorization?: string;
  content_type?: 'json' | 'protobuf';
}

export interface Gateway extends Row {
  id: string;
  internal_id?: string;
  created_at?: string;
  collect_logs: boolean;
  authentication?: boolean;
  cache_ttl: number | null;
  rate_limiting_interval: number | null;
  rate_limiting_limit: number | null;
  rate_limiting_technique?: 'fixed' | 'sliding' | null;
  log_management?: number | null;
  log_management_strategy?: 'STOP_INSERTING' | 'DELETE_OLDEST' | null;
  log_classification?: boolean;
  retry_max_attempts?: number | null;
  retry_delay?: number | null;
  retry_backoff?: 'constant' | 'linear' | 'exponential' | null;
  workers_ai_billing_mode?: 'postpaid' | 'unified';
  zdr?: boolean;
  byok_only?: boolean;
  otel?: Otel[] | null;
}

/** The whole gateway with some settings changed, because Cloudflare replaces it. A setting that is `undefined` is left out, which clears it. */
export function withSettings(now: Row, change: Row, edit: Edit): Row {
  const body: Row = {};
  for (const name of edit.keep ?? []) if (now[name] !== undefined && now[name] !== null) body[name] = structuredClone(now[name]);
  Object.assign(body, structuredClone(change));
  // Cloudflare can only sort what it stores.
  if (body.collect_logs === false && body.log_classification) body.log_classification = false;
  for (const name of Object.keys(body)) if (body[name] === undefined) delete body[name];
  return (edit.prepare ? edit.prepare(body, { row: now, picked: {} }) : body) as Row;
}

const within = (value: unknown, name: string, from: number, to: number) => {
  const n = Number(value);
  if (String(value).trim() === '' || !Number.isInteger(n) || n < from || n > to) throw new Error(`${name} has to be a whole number from ${from.toLocaleString('en-US')} to ${to.toLocaleString('en-US')}.`);
  return n;
};
const choices = (list: [number, string][]): [string, string][] => [...list.map(([n, label]): [string, string] => [String(n), label]), ['own', 'Another time']];
/** A number of seconds from a list, or an own one. */
const chosen = (form: Form, name: string, label: string, to: number) => (form[name] === 'own' ? within(form[`${name}_own`], label, 1, to) : Number(form[name]));
const ownField = (name: string, label: string): Field => ({ path: `${name}_own`, label, type: 'number', when: (form) => form[name] === 'own' });
const listed = (value: number, options: [string, string][]) => ({ value: options.some(([v]) => v === String(value)) ? String(value) : 'own', own: String(value) });

const MONTH = 2_592_000;
const KEEP_FOR = choices([[0, 'Do not cache'], [60, '1 minute'], [300, '5 minutes'], [3600, '1 hour'], [86_400, '1 day'], [604_800, '1 week'], [MONTH, '30 days']]);
const WINDOWS = choices([[60, 'Minute'], [600, '10 minutes'], [3600, 'Hour'], [86_400, 'Day']]);
const ATTEMPTS: [string, string][] = [['0', 'Do not try again'], ...[1, 2, 3, 4, 5].map((n): [string, string] => [String(n), n === 1 ? 'Once' : `Up to ${n} times`])];

export interface SettingForm {
  title: string;
  note?: string;
  fields: Field[];
  /** What the form shows for a gateway. */
  start: (g: Gateway) => Row;
  /** What has to change. Throws what is wrong. */
  change: (form: Form) => Row;
}
/** The settings that are more than on or off. */
export const FORMS: Record<'cache' | 'limit' | 'retries' | 'storage', SettingForm> = {
  cache: {
    title: 'Cache', note: 'A request that is exactly the same as an earlier one gets the stored answer. It is quicker and costs nothing.',
    fields: [{ path: 'cache', label: 'Keep answers for', type: 'select', options: KEEP_FOR }, ownField('cache', 'Seconds')],
    start: (g) => { const { value, own } = listed(g.cache_ttl ?? 0, KEEP_FOR); return { cache: value, cache_own: own }; },
    change: (form) => ({ cache_ttl: chosen(form, 'cache', 'The time', MONTH) }),
  },
  limit: {
    title: 'Request limit', note: 'Requests over the limit are refused with status 429. They do not reach the provider.',
    fields: [
      { path: 'limited', label: 'Limit the number of requests', type: 'switch' },
      { path: 'requests', label: 'Requests', type: 'number', when: (form) => form.limited === true },
      { path: 'window', label: 'In each', type: 'select', options: WINDOWS, when: (form) => form.limited === true },
      { ...ownField('window', 'Seconds'), when: (form) => form.limited === true && form.window === 'own' },
      { path: 'technique', label: 'Counting', type: 'select', options: [['fixed', 'Starts anew in each period'], ['sliding', 'Looks back from every request']], when: (form) => form.limited === true, hint: 'Starting anew lets through up to twice as many around the change of two periods.' },
    ],
    start: (g) => { const { value, own } = listed(g.rate_limiting_interval || 60, WINDOWS); return { limited: !!limitText(g), requests: g.rate_limiting_limit || 100, window: value, window_own: own, technique: g.rate_limiting_technique ?? 'fixed' }; },
    change: (form) => (form.limited ? { rate_limiting_limit: within(form.requests, 'The number of requests', 1, 1_000_000_000), rate_limiting_interval: chosen(form, 'window', 'The time', MONTH), rate_limiting_technique: form.technique } : { rate_limiting_limit: 0, rate_limiting_interval: 0 }),
  },
  retries: {
    title: 'Try again after an error', note: 'If a provider fails, the gateway sends the request again by itself. An app can ask for something else in its request.',
    fields: [
      { path: 'attempts', label: 'Attempts', type: 'select', options: ATTEMPTS },
      { path: 'delay', label: 'Wait before each, in milliseconds', type: 'number', when: (form) => form.attempts !== '0', hint: 'From 0 to 60,000' },
      { path: 'backoff', label: 'Waiting', type: 'select', options: [['constant', 'Always as long'], ['linear', 'Grows evenly'], ['exponential', 'Doubles each time']], when: (form) => form.attempts !== '0' },
    ],
    start: (g) => ({ attempts: String(g.retry_max_attempts ?? 0), delay: g.retry_delay ?? 1000, backoff: g.retry_backoff ?? 'exponential' }),
    change: (form) => (form.attempts === '0' ? { retry_max_attempts: null, retry_delay: null, retry_backoff: null } : { retry_max_attempts: Number(form.attempts), retry_delay: within(form.delay, 'The wait', 0, 60_000), retry_backoff: form.backoff }),
  },
  storage: {
    title: 'Room for logs', note: 'Workers Free stores 100,000 logs for all gateways together. Workers Paid stores up to 10 million for each gateway.',
    fields: [
      { path: 'most', label: 'Store at most, in logs', type: 'number', optional: true, hint: 'From 10,000 to 10,000,000. Empty: no limit of your own' },
      { path: 'full', label: 'When it is full', type: 'select', options: [['DELETE_OLDEST', 'Delete the oldest logs'], ['STOP_INSERTING', 'Store no more logs']] },
    ],
    // What is not set stays empty: a number that nobody chose would be sent together with the other change.
    start: (g) => ({ most: g.log_management ?? '', full: g.log_management_strategy ?? '' }),
    change: (form) => {
      const most = String(form.most).trim() ? within(form.most, 'The number of logs', 10_000, 10_000_000) : null;
      if (most && !form.full) throw new Error('Choose what happens when it is full.');
      return { log_management: most, log_management_strategy: form.full || null };
    },
  },
};
/** Only what differs from the gateway, so that a form never writes what nobody touched. */
export const changesOf = (g: Gateway, change: Row): Row => Object.fromEntries(Object.entries(change).filter(([name, value]) => (g[name] ?? null) !== (value ?? null)));

/** What to ask if this change lets Cloudflare delete logs that are stored now. `rows` is empty if their number is not known. */
export function roomQuestion(g: Gateway, change: Row, rows?: number | null): string | undefined {
  const { log_management: most, log_management_strategy: full } = { ...g, ...change } as Gateway;
  if (!('log_management' in change || 'log_management_strategy' in change) || !most || full !== 'DELETE_OLDEST' || (typeof rows === 'number' && rows < most)) return undefined;
  // These were deleted before too.
  if (g.log_management_strategy === 'DELETE_OLDEST' && g.log_management && g.log_management <= most) return undefined;
  const room = most.toLocaleString('en-US');
  return `${typeof rows === 'number' ? `About ${rows.toLocaleString('en-US')} logs are stored, and there is room for ${room}.` : `It is not known how many logs are stored. If there are more than ${room}:`} Cloudflare deletes the oldest ones, with their prompts and answers. This cannot be undone.`;
}

/** An interval as people say it: "per minute", "per 90 seconds". */
export const per = (seconds: number) => ({ 1: 'per second', 60: 'per minute', 3600: 'per hour', 86_400: 'per day' })[seconds] ?? `every ${lasting(seconds)}`;
export const limitText = (g: Pick<Gateway, 'rate_limiting_limit' | 'rate_limiting_interval'>) => (g.rate_limiting_limit && g.rate_limiting_interval ? `${num(g.rate_limiting_limit)} requests ${per(g.rate_limiting_interval)}` : null);

/** The line below the name of a gateway: what it does with the requests. */
export function summary(g: Gateway): string {
  const limit = limitText(g);
  const parts = [g.collect_logs ? 'keeps logs' : 'keeps no logs', g.cache_ttl ? `caches answers for ${lasting(g.cache_ttl)}` : 'no cache', limit ? `at most ${limit}` : 'no request limit'];
  const line = parts.join(', ');
  return line.charAt(0).toUpperCase() + line.slice(1);
}

/** Headers for an export, one per line. Throws what is wrong with them. */
export function readHeaders(lines: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of lines.split('\n').map((l) => l.trim()).filter(Boolean)) {
    const at = line.indexOf(':'), name = line.slice(0, at).trim(), value = line.slice(at + 1).trim();
    if (at < 1 || !value || !/^[\w!#$%&'*+.^`|~-]+$/.test(name)) throw new Error(`Write each header as "Name: value". This one is different: ${at < 1 ? line.slice(0, 20) : name.slice(0, 40)}`);
    if (value.length > 4096) throw new Error(`The value of ${name} is longer than 4,096 characters.`);
    out[name] = value;
  }
  return out;
}

/** Cloudflare deletes at most so many logs with one request. */
export const DELETE_AT_ONCE = 10_000;
interface OldLogs {
  /** How many logs are older than the chosen time. */
  count: () => Promise<number>;
  /** The time of the log at this place, counted from the oldest one. */
  timeOf: (place: number) => Promise<number | undefined>;
  /** Deletes so many of the oldest logs. */
  remove: (many: number) => Promise<unknown>;
}
/**
 * Deletes the logs from before a time. Cloudflare only deletes "the oldest ones", so they are counted before every
 * step, and the last one of the step has to be old enough. If it is not, nothing is deleted.
 */
export async function deleteOld({ count, timeOf, remove }: OldLogs, before: number, progress: (deleted: number) => void): Promise<number> {
  let deleted = 0, last = Infinity;
  for (;;) {
    const left = await count();
    if (!left) return deleted;
    if (left >= last) throw new Error(`Cloudflare still reports ${num(left)} old logs. It may need some minutes. Try again later.`);
    last = left;
    const many = Math.min(left, DELETE_AT_ONCE), time = await timeOf(many);
    if (time === undefined || time >= before) throw new Error('The logs changed while they were counted, so no more were deleted. Try again.');
    await remove(many);
    deleted += many;
    progress(deleted);
  }
}
/** What part of the storage is full, in percent, and whether that is a problem. */
export function storage(rows: number, g: Pick<Gateway, 'log_management' | 'log_management_strategy'>) {
  const limit = g.log_management || null;
  return { limit, full: !!limit && rows >= limit, near: !!limit && rows >= limit * 0.9, stops: g.log_management_strategy !== 'DELETE_OLDEST' };
}

/** Rows of a file with the requests on screen. Prompts and answers stay out of it. */
export const csvOf = (entries: LogEntry[]): unknown[][] => [
  ['Time', 'Provider', 'Model', 'Status', 'Failed', 'From cache', 'Tokens in', 'Tokens out', 'Cost in USD', 'Duration in ms', 'ID'],
  ...entries.map((e) => [new Date(e.time).toISOString(), e.provider, e.model, e.status, e.failed, e.cached, e.tokensIn, e.tokensOut, e.cost, e.ms, e.id]),
];

/** Answers of the list, also if a field is missing. */
export const countOf = (info: unknown): number | undefined => { const n = getPath(info, 'total_count'); return typeof n === 'number' ? n : undefined; };
