import type { Filter, FilterField, FilterOp } from './filters';
import { top } from './ranges';
import { outcomeLabel, toStored, type LogEntry, type StoredEvent } from './worker';

/** Workers Observability: what is asked for, and what its answers mean. Every request goes to one endpoint, which has a view for each kind of answer. */

const MINUTE = 60_000, HOUR = 60 * MINUTE, DAY = 24 * HOUR;

/* ---------- Time ---------- */

/** Logs and traces are kept this long, and no longer range can be asked for. */
export const KEPT = 7 * DAY;
export interface Frame { from: number; to: number }
/** The last hours, or two moments that somebody chose. */
export type Span = { hours: number } | Frame;
export const SPANS: [hours: string, label: string][] = [['0.25', '15 min'], ['1', '1 hour'], ['24', '24 hours'], ['72', '3 days'], ['168', '7 days']];

export const frameOf = (span: Span, now: number): Frame => ('hours' in span ? { from: now - span.hours * HOUR, to: now } : span);

const STEPS = [1000, 5000, 10_000, 30_000, MINUTE, 2 * MINUTE, 5 * MINUTE, 10 * MINUTE, 15 * MINUTE, 30 * MINUTE, HOUR, 2 * HOUR, 3 * HOUR];
/** How much time one bar stands for: so much that there are at most 60. */
export const stepOf = ({ from, to }: Frame) => STEPS.find((step) => (to - from) / step <= 60) ?? 6 * HOUR;

export function pointsOf(frame: Frame, step = stepOf(frame)): number[] {
  const start = Math.floor(frame.from / step) * step;
  return Array.from({ length: Math.max(1, Math.ceil((frame.to - start) / step)) }, (_, i) => start + i * step);
}

const clock = (t: number, seconds: boolean) => new Date(t).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', ...(seconds ? { second: '2-digit' } : {}) });
/** The time of one line, written as below the charts. */
export const lineTime = (t: number, withDay = false) => `${withDay ? `${new Date(t).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}, ` : ''}${clock(t, true)}`;
export function momentNames(points: number[]): string[] {
  const seconds = points.length > 1 && points[1] - points[0] < MINUTE, long = points.at(-1)! - points[0] >= DAY - HOUR;
  return points.map((t) => (long ? `${new Date(t).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}, ${clock(t, false)}` : clock(t, seconds)));
}
export const stepLabel = (step: number) => (step < MINUTE ? `${step / 1000} seconds` : step === MINUTE ? 'one minute' : step < HOUR ? `${step / MINUTE} minutes` : step === HOUR ? 'one hour' : `${step / HOUR} hours`);

export const spanLabel = ({ from, to }: Frame) => {
  const day = (t: number) => new Date(t).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  const short = to - from < 5 * MINUTE;
  return `${day(from)}, ${clock(from, short)} to ${day(from) === day(to) ? '' : `${day(to)}, `}${clock(to, short)}`;
};

/** What is wrong with a range that somebody chose, or null. */
export function frameProblem({ from, to }: Frame, now = Date.now()): string | null {
  if (!Number.isFinite(from) || !Number.isFinite(to)) return 'Enter both times.';
  if (from >= to) return 'The start has to be before the end.';
  if (from >= now) return 'The start is in the future.';
  return from < now - KEPT - MINUTE ? 'Cloudflare keeps logs and traces for 7 days. Choose a later start.' : null;
}

/** Cloudflare writes "2026-12-25 14:00:00" in charts, and means UTC. */
export const utc = (text: string) => Date.parse(/Z$|[+-]\d\d:?\d\d$/i.test(text) ? text : `${text.replace(' ', 'T')}${text.length > 10 ? 'Z' : 'T00:00:00Z'}`);
/** The schema does not name the unit of some times. Seconds are far smaller than milliseconds. */
export const millis = (t: number) => (t < 1e11 ? t * 1000 : t);

/** "4 ms", "1.2 s" or "3 min 5 s" */
export function took(ms: number | null | undefined): string {
  if (ms === null || ms === undefined || !Number.isFinite(ms)) return '\u2013';
  const plain = (n: number, digits: number) => n.toLocaleString('en-US', { maximumFractionDigits: digits });
  if (ms < 1000) return `${plain(ms, ms < 10 ? 2 : ms < 100 ? 1 : 0)} ms`;
  if (ms < MINUTE) return `${plain(ms / 1000, 2)} s`;
  const s = Math.round(ms / 1000);
  return s < 3600 ? `${Math.floor(s / 60)} min ${s % 60} s` : `${Math.floor(s / 3600)} h ${Math.floor((s % 3600) / 60)} min`;
}

/* ---------- What is looked for ---------- */

type Kind = 'string' | 'number' | 'boolean';
interface Key extends FilterField { key: string; type: Kind }
export interface FoundKey { key: string; type: Kind }

const TEXT: FilterOp[] = ['has', 'without', 'is', 'not'], SIZE: FilterOp[] = ['over', 'under', 'is'];
const isNumber = (value: string) => (Number.isFinite(Number(value)) ? null : 'Enter a number.');
export const LEVELS: [string, string][] = [['error', 'Error'], ['warn', 'Warning'], ['info', 'Info'], ['log', 'Log'], ['debug', 'Debug']];
const OUTCOMES = ['ok', 'exception', 'exceededCpu', 'exceededMemory', 'exceededWallTime', 'canceled', 'responseStreamDisconnected', 'scriptNotFound', 'loadShed', 'unknown'];
const STARTS: [string, string][] = [['fetch', 'Request'], ['cron', 'Schedule'], ['queue', 'Queue'], ['email', 'Email'], ['alarm', 'Alarm'], ['rpc', 'Call from a Worker'], ['websocket', 'WebSocket'], ['workflow', 'Workflow'], ['tail', 'Logs of another Worker']];

/** Cloudflare has two names for some of them. */
const ALIKE = [['cron', 'scheduled'], ['rpc', 'jsrpc']];
/** The name that is offered in filters. */
export const filterValue = (id: string, value: string) => (id === 'start' ? ALIKE.find((names) => names.includes(value.toLowerCase()))?.[0] ?? value : value);
/** What started a Worker. */
export const startLabel = (type: string) => STARTS.find(([id]) => id === filterValue('start', type).toLowerCase())?.[1] ?? type;

const KEYS: Key[] = [
  { id: 'worker', key: '$metadata.service', type: 'string', label: 'Worker' },
  { id: 'level', key: '$metadata.level', type: 'string', label: 'Level', options: LEVELS },
  { id: 'status', key: '$metadata.statusCode', type: 'number', label: 'Status code', ops: ['is', 'not', 'over', 'under'], placeholder: '500', check: (v) => (/^[1-9]\d\d$/.test(v) ? null : 'A status code has three digits.') },
  { id: 'outcome', key: '$workers.outcome', type: 'string', label: 'Result', options: OUTCOMES.map((o) => [o, outcomeLabel(o)]) },
  { id: 'start', key: '$workers.eventType', type: 'string', label: 'Started by', options: STARTS },
  { id: 'trigger', key: '$metadata.trigger', type: 'string', label: 'Request or schedule', ops: TEXT, placeholder: 'GET /api/orders', hint: 'Capital and small letters count.' },
  { id: 'message', key: '$metadata.message', type: 'string', label: 'Message', ops: TEXT, hint: 'Capital and small letters count.' },
  { id: 'error', key: '$metadata.error', type: 'string', label: 'Error', ops: TEXT, hint: 'Capital and small letters count.' },
  { id: 'wall', key: '$workers.wallTimeMs', type: 'number', label: 'Total time in ms', ops: SIZE, placeholder: '1000', check: isNumber },
  { id: 'cpu', key: '$workers.cpuTimeMs', type: 'number', label: 'CPU time in ms', ops: SIZE, placeholder: '50', check: isNumber },
  { id: 'version', key: '$workers.scriptVersion.id', type: 'string', label: 'Version' },
  { id: 'entrypoint', key: '$workers.entrypoint', type: 'string', label: 'Entrypoint' },
  { id: 'country', key: '$workers.event.request.cf.country', type: 'string', label: 'Country', placeholder: 'LK', hint: 'Two capital letters' },
  { id: 'request', key: '$metadata.requestId', type: 'string', label: 'Request ID', ops: ['is'] },
  { id: 'ray', key: '$metadata.rayId', type: 'string', label: 'Ray ID', ops: ['is'] },
];
/** Only traces have these. */
const TRACE_KEYS: Key[] = [
  { id: 'duration', key: '$metadata.traceDuration', type: 'number', label: 'Time of the trace in ms', ops: SIZE, placeholder: '1000', check: isNumber },
  { id: 'step', key: '$metadata.spanName', type: 'string', label: 'Step', ops: TEXT, placeholder: 'fetch', hint: 'Capital and small letters count.' },
];

/** A field that the app has no name for is known by its type and its key. */
const keyOf = (id: string): FoundKey => {
  const known = [...KEYS, ...TRACE_KEYS].find((k) => k.id === id), [, type, key] = /^(string|number|boolean):(.+)$/s.exec(id) ?? [];
  return known ?? { type: (type ?? 'string') as Kind, key: key ?? id };
};
const OTHER_OPS: Record<Kind, FilterOp[]> = { string: TEXT, number: ['is', 'not', 'over', 'under'], boolean: ['is'] };
const otherField = ({ key, type }: FoundKey): FilterField => ({ id: `${type}:${key}`, label: key, ops: OTHER_OPS[type], ...(type === 'boolean' ? { options: [['true', 'Yes'], ['false', 'No']] as [string, string][] } : type === 'number' ? { check: isNumber } : { hint: 'Capital and small letters count.' }) });

/** What can be filtered by: what most people need first, then everything else that the logs have. */
export function filterFields({ workers, found = [], used = [], traces, suggest }: { /** Left out where only one Worker is shown. */ workers?: string[]; found?: FoundKey[]; used?: Filter[]; traces?: boolean; suggest?: (key: FoundKey, typed: string) => Promise<string[]> }): FilterField[] {
  const known = [...(traces ? TRACE_KEYS : []), ...KEYS.filter((k) => k.id !== 'worker' || workers)].map((k) => (k.id === 'worker' && workers?.length ? { ...k, options: workers.map((w): [string, string] => [w, w]) } : k));
  const names = new Set([...KEYS, ...TRACE_KEYS].map((k) => k.key));
  const others = new Map(found.filter((k) => !names.has(k.key)).sort((a, b) => a.key.localeCompare(b.key)).map((k) => [`${k.type}:${k.key}`, otherField(k)]));
  for (const { field } of used) if (/^(string|number|boolean):/.test(field) && !others.has(field)) others.set(field, otherField(keyOf(field)));
  return [...known, ...others.values()].map(({ key: _key, type: _type, ...field }: Key | (FilterField & Partial<Key>)) => (suggest && !field.options ? { ...field, suggest: (typed: string) => suggest(keyOf(field.id), typed) } : field));
}

type Condition = { key: string; operation: string; type: Kind; value?: string | number | boolean } | { kind: 'group'; filterCombination: 'and' | 'or'; filters: Condition[] };
const OPERATIONS: Record<FilterOp, string> = { is: 'eq', not: 'neq', has: 'includes', without: 'not_includes', over: 'gt', under: 'lt' };
export function condition({ field, op, value }: Filter): Condition {
  const { key, type } = keyOf(field), alike = field === 'start' ? ALIKE.find((names) => names[0] === value) : undefined;
  if (alike) return { kind: 'group', filterCombination: op === 'not' ? 'and' : 'or', filters: alike.map((name) => ({ key, operation: OPERATIONS[op], type, value: name })) };
  return { key, operation: OPERATIONS[op], type, value: type === 'number' ? Number(value) : type === 'boolean' ? value === 'true' : value };
}

const same = (key: string, value: string): Condition => ({ key, operation: 'eq', type: 'string', value });
/** An exception may have only the text of the error, and a run that failed only its status. */
const FAILED: Condition = { kind: 'group', filterCombination: 'or', filters: [same('$metadata.level', 'error'), { key: '$metadata.error', operation: 'exists', type: 'string' }, { key: '$metadata.statusCode', operation: 'gte', type: 'number', value: 500 }] };

export interface Look {
  /** Only this Worker. */
  worker?: string;
  words: string;
  errors: boolean;
  filters: Filter[];
}
export const NOTHING: Look = { words: '', errors: false, filters: [] };
export const isEmpty = (look: Look) => !look.words && !look.errors && !look.filters.length;

const conditions = ({ worker, errors, filters }: Look) => [...(worker ? [same('$metadata.service', worker)] : []), ...(errors ? [FAILED] : []), ...filters.map(condition)];

/** The name of a query is required but means nothing here, and "dry" keeps Cloudflare from saving it. */
const query = (view: string, timeframe: Frame, look: Look, rest: object, parameters: object = {}) => ({
  queryId: 'slopflare', dry: true, view, timeframe: { from: Math.round(timeframe.from), to: Math.round(timeframe.to) }, ...rest,
  parameters: { filters: conditions(look), ...(look.words ? { needle: { value: look.words.slice(0, 1000) } } : {}), ...parameters },
});

/** How many events one request returns. */
export const EVENT_PAGE = 200;
/** `offset` is the ID of the last event that is already there. */
export const eventsQuery = (frame: Frame, look: Look, offset?: string) => query('events', frame, look, { limit: EVENT_PAGE, ignoreSeries: true, ...(offset ? { offset } : {}) });

const MOST = 2000;
/** Everything that belongs to one run. Its lines are close to each other in time, and a narrow range is found faster. */
export const runQuery = (id: string, time: number) => query('events', { from: time - HOUR, to: time + HOUR }, NOTHING, { limit: MOST, ignoreSeries: true }, { filters: [same('$metadata.requestId', id)] });
export const traceQuery = (id: string, frame: Frame) => query('events', frame, NOTHING, { limit: MOST, ignoreSeries: true }, { filters: [same('$metadata.traceId', id)] });
export const TRACE_LIMIT = 200;
export const tracesQuery = (frame: Frame, look: Look) => query('traces', frame, look, { limit: TRACE_LIMIT });

export type StackBy = 'level' | 'status' | 'worker';
const STACK_KEYS: Record<StackBy, { type: Kind; value: string }> = { level: { type: 'string', value: '$metadata.level' }, status: { type: 'number', value: '$metadata.statusCode' }, worker: { type: 'string', value: '$metadata.service' } };
export const chartQuery = (frame: Frame, look: Look, by: StackBy) => query('calculations', frame, look, { chartType: 'timeseries', granularity: stepOf(frame), limit: 100 }, { calculations: [{ operator: 'count', alias: 'events' }], groupBys: [STACK_KEYS[by]], limit: 100 });

/** What the list can be summed up by. */
export const GROUPS: [string, string][] = [['worker', 'Worker'], ['trigger', 'Request or schedule'], ['message', 'Message'], ['error', 'Error'], ['level', 'Level'], ['outcome', 'Result'], ['status', 'Status code'], ['start', 'Started by'], ['version', 'Version'], ['country', 'Country']];
export const GROUP_LIMIT = 100;
export function groupQuery(frame: Frame, look: Look, id: string, limit = GROUP_LIMIT) {
  const { key, type } = keyOf(id), wall = { key: '$workers.wallTimeMs', keyType: 'number' };
  return query('calculations', frame, look, { chartType: 'aggregate', limit }, {
    calculations: [{ operator: 'count', alias: 'events' }, { operator: 'uniq', key: '$metadata.requestId', keyType: 'string', alias: 'runs' }, { operator: 'median', ...wall, alias: 'median' }, { operator: 'p99', ...wall, alias: 'slowest' }],
    groupBys: [{ type, value: key }], orderBy: { value: 'events', order: 'desc' }, limit,
  });
}

/* ---------- Figures ---------- */

interface Aggregate { count?: number; value?: number; groups?: { key: string; value: string | number | boolean | null }[] }
export interface Calculation { alias?: string; calculation?: string; aggregates?: Aggregate[]; series?: { time: string; data: Aggregate[] }[] }

export interface Group { id: string; events: number; runs?: number; median?: number; slowest?: number }
/** One row for each value, from one list for each figure. */
export function groupsOf(calculations: Calculation[] = []): Group[] {
  const rows = new Map<string, Group>();
  for (const alias of ['events', 'runs', 'median', 'slowest'] as const) {
    for (const { value, groups } of calculations.find((c) => c.alias === alias)?.aggregates ?? []) {
      const id = String(groups?.[0]?.value ?? ''), row = rows.get(id) ?? { id, events: 0 };
      if (typeof value === 'number') row[alias] = value;
      rows.set(id, row);
    }
  }
  return [...rows.values()].filter((r) => r.events > 0).sort((a, b) => b.events - a.events);
}

/** How a value of a group is written. */
export const groupLabel = (id: string, value: string) => keyLabel(id, value) || 'Nothing recorded';
const keyLabel = (id: string, value: string) => (id === 'outcome' ? outcomeLabel(value) : id === 'start' ? startLabel(value) : [...KEYS].find((k) => k.id === id)?.options?.find(([v]) => v === value)?.[1] ?? value);

export interface Stack { name: string; color: string; values: number[] }
const isDebug = (level: string) => /^(debug|trace)$/i.test(level);
/** Not green beside red: about one man in twelve sees them as one colour. */
const LEVEL_STACKS: [name: string, color: string, has: (level: string) => boolean][] = [
  ['Errors', 'var(--bad)', (l) => /^(error|fatal|critical)$/i.test(l)], ['Warnings', 'var(--warn)', (l) => /^warn/i.test(l)], ['Info', 'var(--series-4)', (l) => !isDebug(l)], ['Debug', 'var(--rest-line)', isDebug],
];
const STATUS_STACKS: typeof LEVEL_STACKS = [
  ['5xx', 'var(--bad)', (s) => +s >= 500], ['4xx', 'var(--warn)', (s) => +s >= 400], ['3xx', 'var(--rest-mark)', (s) => +s >= 300], ['2xx', 'var(--series-4)', (s) => +s >= 200], ['1xx', 'var(--rest-line)', (s) => +s >= 100],
];
const MANY = ['var(--series-1)', 'var(--series-2)', 'var(--series-3)', 'var(--rest-line)'];

/** What stands on top of each other in the chart. Errors come first, so that they stand on the axis. */
export function stacksOf(calculation: Calculation | undefined, frame: Frame, by: StackBy): Stack[] {
  const step = stepOf(frame), points = pointsOf(frame, step);
  const found = (calculation?.series ?? []).flatMap(({ time, data }) => {
    const at = Math.floor((utc(time) - points[0]) / step);
    return at < 0 || at >= points.length ? [] : data.map((d) => ({ at, name: String(d.groups?.[0]?.value ?? ''), n: d.count ?? d.value ?? 0 }));
  });
  const fill = (list: typeof found) => { const values = points.map(() => 0); for (const { at, n } of list) values[at] += n; return values; };
  if (by === 'worker') {
    const names = top(found, (f) => f.name, (f) => f.n).map((t) => t.id), own = names.length > 4 ? names.slice(0, 3) : names;
    return [...own.map((name, i) => ({ name: name || 'Without a name', color: MANY[i], values: fill(found.filter((f) => f.name === name)) })), ...(names.length > own.length ? [{ name: 'All others', color: MANY[3], values: fill(found.filter((f) => !own.includes(f.name))) }] : [])];
  }
  const kinds = by === 'level' ? LEVEL_STACKS : STATUS_STACKS;
  return kinds.map(([name, color], i) => ({ name, color, values: fill(found.filter((f) => kinds.findIndex(([, , has]) => has(f.name)) === i)) })).filter((s) => s.values.some(Boolean));
}

/* ---------- Events, put together to runs ---------- */

/** One line of a log, the summary of a run, or one step of a trace. */
export interface TelemetryEvent extends Omit<StoredEvent, '$metadata' | '$workers'> {
  dataset?: string;
  $metadata: StoredEvent['$metadata'] & {
    service?: string; rayId?: string; region?: string; traceId?: string; spanId?: string; parentSpanId?: string; spanName?: string; spanStatus?: string; spanStatusMessage?: string;
    startTime?: number; endTime?: number; startTimeNs?: string; endTimeNs?: string; duration?: number; traceDuration?: number; transactionName?: string; coldStart?: number;
  };
  $workers?: StoredEvent['$workers'] & { scriptName?: string; scriptVersion?: { id?: string; tag?: string; message?: string }; entrypoint?: string; executionModel?: string; durableObjectId?: string; truncated?: boolean };
}

export interface Run {
  id: string;
  /** Without it, the event stands alone and nothing more can be loaded. */
  request?: string;
  time: number;
  worker?: string;
  kind: string;
  what: string;
  url?: string;
  status?: number;
  outcome?: string;
  failed: boolean;
  /** Milliseconds. */
  cpu?: number;
  wall?: number;
  trace?: string;
  /** What explains the run best in one line. */
  hint?: { text: string; bad: boolean };
  /** What the code logged, the oldest first. */
  lines: LogEntry[];
  events: TelemetryEvent[];
  version?: { id?: string; tag?: string; message?: string };
  entrypoint?: string;
  object?: string;
  ray?: string;
  place?: string;
  country?: string;
  /** Cloudflare left out some of its lines. */
  cut: boolean;
}

export const isStep = ({ $metadata: m }: TelemetryEvent) => m.spanStatus !== undefined || (m.spanName !== undefined && m.startTime !== undefined);

function runOf(id: string, events: TelemetryEvent[]): Run {
  const logs = events.filter((e) => !isStep(e)), entries = logs.map((e) => ({ entry: toStored(e as StoredEvent), sum: e.$metadata.type === 'cf-worker-event' }));
  const summary = entries.find((e) => e.sum)?.entry, about = summary ?? (logs.length ? entries[0].entry : toStored(events[0] as StoredEvent));
  const first = <T>(read: (e: TelemetryEvent) => T | undefined) => { for (const e of events) { const v = read(e); if (v !== undefined && v !== null && v !== '') return v; } return undefined; };
  const lines = entries.filter((e) => !e.sum).map((e) => e.entry).sort((a, b) => a.time - b.time);
  const crash = lines.find((l) => l.exceptions.length)?.exceptions[0], error = summary?.lines[0]?.text ?? lines.findLast((l) => l.failed)?.lines[0]?.text;
  const hint = crash ? { text: `${crash.name}: ${crash.message}`, bad: true } : error ? { text: error, bad: true } : lines.length ? { text: lines.at(-1)!.lines[0]?.text ?? '', bad: false } : undefined;
  const cf = first((e) => (e.$workers?.event as { request?: { cf?: { colo?: string; country?: string } } } | undefined)?.request?.cf);
  return {
    id, request: first((e) => e.$metadata.requestId ?? e.$workers?.requestId), time: summary?.time ?? Math.min(...events.map((e) => e.timestamp)), worker: first((e) => e.$metadata.service ?? e.$workers?.scriptName),
    kind: about.kind, what: about.what, url: about.url, status: about.status ?? first((e) => e.$metadata.statusCode ?? e.$workers?.event?.response?.status), outcome: summary?.outcome ?? first((e) => e.$workers?.outcome),
    failed: entries.some((e) => e.entry.failed), cpu: first((e) => e.$workers?.cpuTimeMs), wall: first((e) => e.$workers?.wallTimeMs), trace: first((e) => e.$metadata.traceId), hint, lines, events,
    version: first((e) => e.$workers?.scriptVersion), entrypoint: first((e) => e.$workers?.entrypoint), object: first((e) => e.$workers?.durableObjectId), ray: first((e) => e.$metadata.rayId), place: cf?.colo ?? first((e) => e.$metadata.region), country: cf?.country, cut: events.some((e) => e.$workers?.truncated),
  };
}

/** One entry for each run, in the order of the events. What belongs to no run stands alone. */
export function runsOf(events: TelemetryEvent[]): Run[] {
  const found = new Map<string, Map<string, TelemetryEvent>>();
  for (const e of events) {
    const id = e.$metadata.requestId ?? e.$workers?.requestId ?? e.$metadata.traceId ?? e.$metadata.id, run = found.get(id) ?? new Map<string, TelemetryEvent>();
    run.set(e.$metadata.id, e);
    found.set(id, run);
  }
  return [...found].map(([id, list]) => runOf(id, [...list.values()]));
}

/** A run as one entry, to be copied or saved. */
export const entryOf = ({ id, time, kind, what, url, status, outcome, failed, lines }: Run): LogEntry => ({ id, time, kind, what, url, status, outcome, failed, lines: lines.flatMap((l) => l.lines), exceptions: lines.flatMap((l) => l.exceptions) });

/** What the code logged besides the message, such as "items 3". */
export function extras({ data }: LogEntry): [string, string][] {
  return data ? flat(JSON.parse(data)).filter(([name]) => !['message', 'level'].includes(name)) : [];
}

/* ---------- Traces ---------- */

export interface Trace {
  traceId: string;
  rootSpanName?: string;
  rootTransactionName?: string;
  service?: string[];
  spans?: number;
  traceDurationMs?: number;
  traceStartMs?: number;
  errors?: string[] | null;
}
export const traceName = (t: Trace) => t.rootTransactionName || t.rootSpanName || 'Without a name';

export type StepKind = 'worker' | 'call' | 'data' | 'other';
export const STEP_KINDS: [StepKind, string, string][] = [['worker', 'Worker', 'var(--series-1)'], ['call', 'Calls to others', 'var(--series-2)'], ['data', 'Storage and cache', 'var(--series-4)'], ['other', 'Everything else', 'var(--rest-mark)']];
const stepKind = (name: string, top: boolean): StepKind => (/^(kv|r2|d1|cache|vectorize|hyperdrive|durable_object_(storage|alarms))_/i.test(name) ? 'data' : /^(fetch|durable_object_subrequest|rpc|queue_|send_email|browser_|ai_)/i.test(name) && !top ? 'call' : top || /handler/i.test(name) ? 'worker' : 'other');

export interface Step {
  id: string;
  name: string;
  worker?: string;
  kind: StepKind;
  depth: number;
  /** Milliseconds after the start of the trace. */
  at: number;
  ms: number;
  failed: boolean;
  message?: string;
  /** How many steps are inside of it, at any depth. */
  inside: number;
  details: [name: string, value: string][];
}

const show = (value: unknown) => (typeof value === 'string' ? value : JSON.stringify(value) ?? '');
/** Everything in an object as lines, with the path as name. */
export function flat(value: unknown, path = ''): [string, string][] {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return value === undefined || value === null || value === '' || !path ? [] : [[path, show(value)]];
  return Object.entries(value).flatMap(([k, v]) => flat(v, path ? `${path}.${k}` : k));
}

/** Milliseconds, with the fractions that only the time in nanoseconds has. */
const exact = (ns: string | undefined, ms: number | undefined) => (ns && /^\d+$/.test(ns) ? Number(BigInt(ns) / 1000n) / 1000 : ms);

/** The steps of a trace in the order in which they are drawn: each one below the step that started it. */
export function stepsOf(events: TelemetryEvent[]): { /** Such as "GET /orders". */ name: string; start: number; ms: number; steps: Step[]; lines: LogEntry[] } {
  const found = new Map<string, { e: TelemetryEvent; from: number; to: number }>();
  for (const e of events) {
    const { spanId, startTime, startTimeNs, endTime, endTimeNs, duration, id } = e.$metadata, from = isStep(e) ? exact(startTimeNs, startTime) ?? e.timestamp : undefined;
    if (from === undefined) continue;
    const to = exact(endTimeNs, endTime) ?? from + (duration ?? 0);
    found.set(spanId ?? id, { e, from, to: Math.max(from, to) });
  }
  const lines = events.filter((e) => !isStep(e) && e.$metadata.type !== 'cf-worker-event').map((e) => toStored(e as StoredEvent)).sort((a, b) => a.time - b.time);
  const all = [...found.values()], start = Math.min(...all.map((s) => s.from)), end = Math.max(...all.map((s) => s.to));
  const below = new Map<string, string[]>(), tops: string[] = [];
  for (const [id, { e }] of found) {
    const parent = e.$metadata.parentSpanId;
    if (parent && parent !== id && found.has(parent)) below.set(parent, [...(below.get(parent) ?? []), id]);
    else tops.push(id);
  }
  const steps: Step[] = [], done = new Set<string>();
  const add = (ids: string[], depth: number) => {
    for (const id of [...ids].sort((a, b) => found.get(a)!.from - found.get(b)!.from)) {
      // Two steps that name each other as the parent must not go round in circles.
      if (done.has(id)) continue;
      done.add(id);
      const { e, from, to } = found.get(id)!, m = e.$metadata, name = m.spanName || m.transactionName || m.trigger || 'Step';
      const step: Step = { id, name, worker: m.service ?? e.$workers?.scriptName, kind: stepKind(name, depth === 0), depth, at: from - start, ms: to - from, failed: m.spanStatus === 'error' || !!m.error, message: m.spanStatusMessage || m.error, inside: 0, details: flat(e.source) };
      steps.push(step);
      const before = steps.length;
      add(below.get(id) ?? [], depth + 1);
      step.inside = steps.length - before;
    }
  };
  add(tops, 0);
  // Steps in a circle have no top. They are shown anyway.
  add([...found.keys()], 0);
  const top = steps.length ? found.get(steps[0].id)!.e.$metadata : undefined;
  return { name: top?.transactionName || top?.trigger || steps[0]?.name || '', start: all.length ? start : 0, ms: all.length ? end - start : 0, steps, lines };
}

/** The steps that are on screen when some of them are closed. */
export function openSteps(steps: Step[], closed: Set<string>): Step[] {
  const shown: Step[] = [];
  for (let i = 0; i < steps.length; i++) {
    shown.push(steps[i]);
    if (closed.has(steps[i].id)) i += steps[i].inside;
  }
  return shown;
}

/** Clean times for the axis above the steps, at most five after the zero. */
export function ticksOf(ms: number): number[] {
  if (!(ms > 0)) return [0];
  const pow = 10 ** Math.floor(Math.log10(ms / 5)), step = [1, 2, 5, 10].map((m) => m * pow).find((s) => ms / s <= 5)!;
  return Array.from({ length: Math.floor(ms / step + 1e-9) + 1 }, (_, i) => Number((i * step).toPrecision(6)));
}

/* ---------- Figures of one Worker ---------- */

/** Where in a chart new versions went live. `times` are the beginnings of its points. */
export function marksOf(times: number[], deployments: { created_on: string; annotations?: Record<string, string>; versions: { version_id: string }[] }[]): { at: number; text: string }[] {
  const byPoint = new Map<number, string[]>();
  for (const { created_on, annotations, versions } of deployments) {
    const at = times.findLastIndex((t) => t <= Date.parse(created_on));
    if (at < 0) continue;
    const message = annotations?.['workers/message']?.trim();
    byPoint.set(at, [...(byPoint.get(at) ?? []), `Version ${versions[0]?.version_id.slice(0, 8) ?? ''} went live${message ? `: ${message.length > 60 ? `${message.slice(0, 60)}\u2026` : message}` : ''}`]);
  }
  return [...byPoint].map(([at, texts]) => ({ at, text: texts.length > 1 ? `${texts.length} new versions went live` : texts[0] }));
}

/* ---------- Issues ---------- */

export type IssueStatus = 'active' | 'resolved' | 'ignored';
export const ISSUE_STATUS: Record<IssueStatus, string> = { active: 'Active', resolved: 'Resolved', ignored: 'Ignored' };
export interface Issue { id: string; title: string; service: string; type?: string; status: IssueStatus; statusUpdated: number; count: number; firstObserved: number; lastObserved: number }
export interface Occurrence {
  id: string;
  timestamp: number;
  error: { name: string; message: string; stack?: string; handled?: boolean; mechanism?: string };
  invocation: { id: string; type: string; method?: string; path?: string; url?: string; statusCode?: number; cron?: string; queue?: string; batchSize?: number; jsrpcMethod?: string; mailFrom?: string; rcptTo?: string; rayId?: string; traceId?: string };
  request?: { headers: Record<string, string> };
  trail?: ({ type: 'log'; level: string; message: string; timestamp: number } | { type: 'span'; name: string; ongoing?: boolean; spanId: string; timestamp: number })[];
  worker: { scriptName: string; scriptVersion?: { id: string; tag?: string }; entrypoint?: string; executionModel?: string };
  context?: { user?: string; account?: string; session?: string };
}
const MECHANISMS: Record<string, string> = { exception: 'Exception that the code did not catch', outcome: 'Run that failed', 'http-status': 'Answer with a 5xx status', 'error-log': 'Logged as an error', 'structured-log': 'Logged with an error object', 'stack-log': 'Logged with a stack' };
export const mechanism = (id?: string) => (id ? MECHANISMS[id] ?? id.replace(/[-_]/g, ' ').replace(/^./, (c) => c.toUpperCase()) : '');

/** What started the run in which an error happened. */
export function startOf({ type, method, path, url, cron, queue, batchSize, jsrpcMethod, mailFrom, rcptTo }: Occurrence['invocation']): string {
  if (method || path || url) return [method, path ?? url].filter(Boolean).join(' ');
  if (cron) return `Schedule ${cron}`;
  if (queue) return `Queue ${queue}${batchSize ? `, ${batchSize} message${batchSize === 1 ? '' : 's'}` : ''}`;
  if (jsrpcMethod) return `Call ${jsrpcMethod}`;
  if (mailFrom) return `Email from ${mailFrom}${rcptTo ? ` to ${rcptTo}` : ''}`;
  return startLabel(type);
}
/** The first line of a stack repeats the name and the message. */
export const stackOnly = (stack?: string) => stack?.replace(/^\S[^\n]*\n(?=\s*at )/, '').trimEnd();

/* ---------- How much is recorded ---------- */

export interface Usage { events: number; breakdown: { bin: string; count: number; eventSize: number; dataset: string; service: string }[] }
export interface UsageLimit { limit: { daily: number; unit: 'events' | 'bytes' }; plan: 'free' | 'paid'; resets_at: string | null; sample_rate: number; status: string }

/** The days in UTC until today, as their start. The daily limit counts them the same way. */
export const daysUntil = (count: number, now = Date.now()) => Array.from({ length: count }, (_, i) => Math.floor(now / DAY) * DAY - (count - 1 - i) * DAY);

export function usageOf({ breakdown }: Usage, days: number[]) {
  const sum = (list: Usage['breakdown'], value: (b: Usage['breakdown'][number]) => number) => { const values = days.map(() => 0); for (const b of list) { const at = Math.floor((utc(b.bin) - days[0]) / DAY); if (at in values) values[at] += value(b); } return values; };
  const workers = new Map<string, { events: number; bytes: number }>();
  for (const { service, count, eventSize } of breakdown) { const w = workers.get(service) ?? { events: 0, bytes: 0 }; workers.set(service, { events: w.events + count, bytes: w.bytes + eventSize }); }
  return { events: sum(breakdown, (b) => b.count), bytes: sum(breakdown, (b) => b.eventSize), workers };
}

/** Whether Cloudflare keeps everything, in words. Null if it does. */
export function limitNote({ status, plan, sample_rate, resets_at }: UsageLimit, now = Date.now()): string | null {
  const kept = sample_rate > 0 ? `Cloudflare keeps only ${(sample_rate * 100).toLocaleString('en-US', { maximumFractionDigits: 2 })}% of new events` : 'Cloudflare keeps no new events';
  if (status === 'restricted') return `${kept} of this account. Ask its support for the reason.`;
  if (status !== 'limited') return null;
  const left = resets_at ? Date.parse(resets_at) - now : NaN;
  const until = left > 0 ? ` It starts again in ${left < HOUR ? `${Math.ceil(left / MINUTE)} minutes` : `${Math.round(left / HOUR)} hour${Math.round(left / HOUR) === 1 ? '' : 's'}`}.` : plan === 'paid' ? ' It goes back to normal in steps after midnight UTC.' : ' It starts again at midnight UTC.';
  return `${kept}, because this account passed its daily limit.${until}`;
}
