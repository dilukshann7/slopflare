import type { ApiRequest, ApiResponse, Module, TailEvent } from '../../../shared/types';
import { num } from './format';
import { JURISDICTIONS, type PagesConfig, type PagesDetail, type PagesEnv } from './storage';
import { same } from './tunnel';

/* ---------- Creating a Worker ---------- */

/** A name also becomes part of the workers.dev address, which allows less than Cloudflare's own rule for names. */
export function nameProblem(name: string, taken: string[] = []): string | null {
  if (!name) return 'Enter a name.';
  if (!/^[a-z0-9-]+$/.test(name)) return 'Use lowercase letters, numbers and dashes only.';
  if (/^-|-$/.test(name)) return 'The name cannot start or end with a dash.';
  if (name.length > 63) return 'Use at most 63 characters.';
  if (taken.includes(name)) return `You already have a Worker called ${name}.`;
  return null;
}

export interface Starter {
  label: string;
  about: string;
  /** Answers web requests, so a public address is useful. */
  web: boolean;
  cron?: string;
  code: string;
}

export const STARTERS = {
  hello: {
    label: 'Hello world',
    about: 'Answers every request with a line of text',
    web: true,
    code: `export default {
  async fetch(request, env, ctx) {
    return new Response('Hello world');
  },
};
`,
  },
  api: {
    label: 'JSON API',
    about: 'Two example paths, and a 404 for the rest',
    web: true,
    code: `export default {
  async fetch(request, env, ctx) {
    const { pathname } = new URL(request.url);

    switch (\`\${request.method} \${pathname}\`) {
      case 'GET /':
        return Response.json({ ok: true, time: new Date().toISOString() });

      case 'POST /echo': {
        const body = await request.json().catch(() => undefined);
        if (body === undefined) return Response.json({ error: 'Send a JSON body' }, { status: 400 });
        return Response.json(body);
      }

      default:
        return Response.json({ error: 'Not found' }, { status: 404 });
    }
  },
};
`,
  },
  cron: {
    label: 'Scheduled job',
    about: 'Runs every hour, without any request',
    web: false,
    cron: '0 * * * *',
    code: `export default {
  // Runs at the times listed under Settings, Cron triggers.
  async scheduled(controller, env, ctx) {
    console.log('Started by', controller.cron, new Date(controller.scheduledTime).toISOString());
  },
};
`,
  },
} satisfies Record<string, Starter>;

export type StarterId = keyof typeof STARTERS;

/** Multipart parts for a new Worker with one module. */
export function newWorker(code: string, now = new Date()): Pick<ApiRequest, 'form' | 'files'> {
  const metadata = { main_module: 'index.js', compatibility_date: now.toISOString().slice(0, 10), bindings: [], annotations: { 'workers/message': 'Created with Slopflare' } };
  return { form: { metadata: JSON.stringify(metadata) }, files: [{ name: 'index.js', type: 'application/javascript+module', text: code }] };
}

/* ---------- Code ---------- */

export interface Source {
  modules: { name: string; type: string; text?: string }[];
  /** The module that Cloudflare runs first. */
  entry?: string;
  /** False for the older service-worker format, which is a single script. */
  esm: boolean;
}

const TYPES: [RegExp, string][] = [
  [/\.m?js$/i, 'application/javascript+module'], [/\.cjs$/i, 'application/javascript'], [/\.py$/i, 'text/x-python'],
  [/\.map$/i, 'application/source-map'], [/\.wasm$/i, 'application/wasm'],
];

/** Reads the answer of GET …/content/v2. Null if it cannot be shown as text at all. */
export function readSource(res: Pick<ApiResponse, 'modules' | 'entrypoint' | 'text'>, hasModules?: boolean): Source | null {
  if (res.modules?.length) {
    const entry = res.entrypoint ?? (res.modules.length === 1 ? res.modules[0].name : undefined);
    // Plain text cannot be a first module: it means that the parts came without their types.
    const untyped = res.modules.find((m) => m.name === entry)?.type.startsWith('text/plain');
    const modules = untyped ? res.modules.map((m) => ({ ...m, type: TYPES.find(([ending]) => ending.test(m.name))?.[1] ?? (m.name === entry ? TYPES[0][1] : m.type) })) : res.modules;
    return { modules, entry, esm: true };
  }
  if (res.text === undefined) return null;
  // Only modules can export something.
  const esm = res.entrypoint !== undefined || (hasModules ?? /^export[\s{*]/m.test(res.text.replace(/^\uFEFF/, '')));
  const name = res.entrypoint ?? (esm ? 'index.js' : 'worker.js');
  return { modules: [{ name, type: esm ? 'application/javascript+module' : 'application/javascript', text: res.text }], entry: name, esm };
}

/** Why saving would lose something, or null if the code can be edited. */
export function readOnlyReason(source: Source): string | null {
  const binary = source.modules.filter((m) => m.text === undefined).map((m) => m.name);
  if (binary.length) return `This Worker contains ${binary.length === 1 ? 'a file that is' : 'files that are'} not text (${binary.join(', ')}). Deploying from here would lose ${binary.length === 1 ? 'it' : 'them'}, so the code can only be read.`;
  if (!source.modules.some((m) => m.name === source.entry)) return 'Cloudflare did not say which file runs first, so the code can only be read.';
  return null;
}

/** Multipart parts for PUT …/content. Every module goes back with its name and type; the ones that are left out would be removed. */
export function contentUpload(source: Source, edits: Record<string, string>): Pick<ApiRequest, 'form' | 'files'> {
  const problem = readOnlyReason(source);
  if (problem) throw new Error(problem);
  const files: Module[] = source.modules.map((m) => ({ name: m.name, type: m.type, text: edits[m.name] ?? m.text! }));
  return { form: { metadata: JSON.stringify(source.esm ? { main_module: source.entry } : { body_part: source.entry }) }, files };
}

export function sameSource(a: Source, b: Source): boolean {
  const list = (s: Source) => JSON.stringify([s.entry, s.modules.map((m) => [m.name, m.text]).sort(([x], [y]) => (x! < y! ? -1 : 1))]);
  return list(a) === list(b);
}

/** Traces that Wrangler and esbuild leave in the code they produce. */
export const isBundled = (text: string) => /^\/\/# sourceMappingURL=|^var __defProp = Object\.defineProperty|\b__name\(/m.test(text);

export interface Place {
  file: string;
  line: number;
  column?: number;
}

/** Finds "index.js:12:5" in an error from Cloudflare. */
export function errorPlace(message: string, files: string[]): Place | null {
  const found = files.flatMap((file) => {
    const at = new RegExp(`(?:^|[^\\w.-])${file.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}:(\\d+)(?::(\\d+))?`).exec(message);
    return at ? [{ file, line: Number(at[1]), column: at[2] ? Number(at[2]) : undefined, index: at.index }] : [];
  }).sort((a, b) => a.index - b.index)[0];
  return found ? { file: found.file, line: found.line, column: found.column } : null;
}

/* ---------- Bindings ---------- */

export interface Binding {
  type: string;
  name: string;
  [key: string]: unknown;
}

/** Bindings that can be added here. `key` holds what they point to; the ones without a key need only a name. */
export const BINDINGS: Record<string, { label: string; key?: string }> = {
  kv_namespace: { label: 'KV namespace', key: 'namespace_id' },
  r2_bucket: { label: 'R2 bucket', key: 'bucket_name' },
  d1: { label: 'D1 database', key: 'database_id' },
  queue: { label: 'Queue', key: 'queue_name' },
  service: { label: 'Another Worker', key: 'service' },
  hyperdrive: { label: 'Hyperdrive connection', key: 'id' },
  vectorize: { label: 'Vectorize index', key: 'index_name' },
  analytics_engine: { label: 'Analytics Engine dataset', key: 'dataset' },
  ai: { label: 'Workers AI' },
  browser: { label: 'Browser' },
  images: { label: 'Images' },
  version_metadata: { label: 'Version details' },
};

const OTHERS: Record<string, string> = { durable_object_namespace: 'Durable Object', assets: 'Static assets', workflow: 'Workflow', secrets_store_secret: 'Secret of Secrets Store', send_email: 'Send email', mtls_certificate: 'Client certificate', ratelimit: 'Rate limit', dispatch_namespace: 'Dispatch namespace', pipelines: 'Stream of Pipelines', ai_search: 'AI Search instance', ai_search_namespace: 'AI Search namespace', wasm_module: 'WebAssembly module' };
/** Where these say what they point to. The ID of an object says less than the name of its class. */
const TARGETS: Record<string, string> = { workflow: 'workflow_name', secrets_store_secret: 'secret_name', mtls_certificate: 'certificate_id', dispatch_namespace: 'namespace', pipelines: 'pipeline', ai_search: 'instance_name', ai_search_namespace: 'namespace' };

export const isVariable = (b: Binding) => ['plain_text', 'json', 'secret_text', 'secret_key'].includes(b.type);
export const isSecret = (b: Binding) => b.type === 'secret_text' || b.type === 'secret_key';
export const bindingLabel = (type: string) => BINDINGS[type]?.label ?? OTHERS[type] ?? type.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase());

/** What a binding points to, for the list. */
export function bindingTarget(b: Binding): string {
  if (isSecret(b)) return '';
  if (b.type === 'plain_text') return String(b.text ?? '');
  if (b.type === 'json') return JSON.stringify(b.json);
  const key = BINDINGS[b.type]?.key;
  const known = key && (b[key] ?? b.id);
  if (typeof known === 'string') return known;
  if (b.type === 'durable_object_namespace') return String(b.class_name ?? b.namespace_id ?? '');
  if (b.type === 'send_email') return b.destination_address ? String(b.destination_address) : Array.isArray(b.allowed_destination_addresses) && b.allowed_destination_addresses.length ? b.allowed_destination_addresses.join(', ') : 'Every address that the account may write to';
  if (b.type === 'ratelimit') { const { limit, period } = (b.simple ?? {}) as { limit?: number; period?: number }; return limit === undefined ? '' : `${num(limit)} in ${period} seconds`; }
  if (TARGETS[b.type]) return String(b[TARGETS[b.type]] ?? '');
  const { type: _type, name: _name, ...rest } = b;
  return Object.values(rest).filter((v) => typeof v === 'string' || typeof v === 'number').join(', ');
}

const placeOf = (b: Binding) => (b.type === 'r2_bucket' && typeof b.jurisdiction === 'string' && b.jurisdiction !== 'default' ? b.jurisdiction : '');

/** The target as one text. Two buckets can have the same name in different jurisdictions, so theirs is part of it. */
export const targetId = (b: Binding) => [bindingTarget(b), placeOf(b)].filter(Boolean).join('/');

/** What a binding says about its target besides the name. */
export function bindingDetail(b: Binding): string {
  if (b.type === 'service' && b.entrypoint && b.entrypoint !== 'default') return `entrypoint ${b.entrypoint}`;
  if ((b.type === 'durable_object_namespace' || b.type === 'workflow') && b.script_name) return `of ${b.script_name}`;
  if (b.type === 'ai_search' && b.namespace && b.namespace !== 'default') return `in ${b.namespace}`;
  if (b.type === 'ratelimit' && b.namespace_id) return `counter ${b.namespace_id}`;
  return JURISDICTIONS[placeOf(b)] ?? placeOf(b);
}

/** A binding with another target, given as `targetId` writes it. Whatever else the old one has stays, also what the app does not show. */
export function pointTo(old: Binding | undefined, type: string, name: string, target: string): Binding {
  const { key } = BINDINGS[type];
  const next: Binding = { ...old, type, name };
  // An older name of the same property, which would contradict the new target.
  if (type === 'd1') delete next.id;
  // The other Worker may not have this environment.
  if (type === 'service' && next.environment !== 'production') delete next.environment;
  if (type !== 'r2_bucket') return key ? { ...next, [key]: target } : next;
  delete next.jurisdiction;
  const [bucket_name, jurisdiction] = target.split('/');
  return { ...next, bucket_name, ...(jurisdiction ? { jurisdiction } : {}) };
}

/** Why a change would touch something that this page has not shown, or null. `seen` is the item as it was on screen, `now` as Cloudflare has it. */
export function changedElsewhere(name: string, seen: unknown, now: unknown): string | null {
  if (same(seen ?? null, now ?? null)) return null;
  return `${name} ${!seen ? 'already exists' : !now ? 'was deleted elsewhere in the meantime' : 'was changed elsewhere in the meantime'}, so nothing was saved.`;
}

/**
 * The whole list for PATCH …/settings, where a binding that is left out is removed.
 * Everything that stays is sent as "inherit", so values that Cloudflare never shows are kept too.
 */
export function changeBindings(current: Binding[], change: { save?: Binding | Binding[]; remove?: string } = {}): Binding[] {
  const save = [change.save ?? []].flat(), gone = new Set([...save.map((b) => b.name), change.remove]);
  return [...current.filter((b) => !gone.has(b.name)).map(({ name }) => ({ type: 'inherit', name })), ...save];
}

/** Names that were sent but are missing afterwards: Cloudflare silently drops what it cannot inherit. */
export const lostBindings = (sent: Binding[], after: Binding[]) => sent.map((b) => b.name).filter((name) => !after.some((b) => b.name === name));

/** Where a Pages project keeps each kind of binding, and the property with its target. */
const PAGES: Record<string, [list: string, key: string]> = {
  kv_namespace: ['kv_namespaces', 'namespace_id'], r2_bucket: ['r2_buckets', 'name'], d1: ['d1_databases', 'id'], queue: ['queue_producers', 'name'], service: ['services', 'service'],
  hyperdrive: ['hyperdrive_bindings', 'id'], vectorize: ['vectorize_bindings', 'index_name'], analytics_engine: ['analytics_engine_datasets', 'dataset'],
  durable_object_namespace: ['durable_object_namespaces', 'namespace_id'], ai: ['ai_bindings', 'project_id'], browser: ['browsers', ''], mtls_certificate: ['mtls_certificates', 'certificate_id'],
};
/** The kinds that can be added to a Pages project here. */
export const PAGES_KINDS = Object.keys(PAGES).filter((type) => BINDINGS[type]?.key);

const pagesList = (config: PagesConfig | null | undefined, list: string) => Object.entries((config?.[list] ?? {}) as Record<string, Record<string, unknown> | null>).filter((e): e is [string, Record<string, unknown>] => !!e[1]);

/** The bindings of a Pages project, written like those of a Worker. */
export function pagesBindings(config?: PagesConfig | null): Binding[] {
  return Object.entries(PAGES).flatMap(([type, [list, key]]) => pagesList(config, list).map(([name, { [key]: target, ...rest }]) => ({ ...rest, type, name, ...(target === undefined ? {} : { [BINDINGS[type]?.key ?? key]: target }) })));
}

/**
 * The body that saves or deletes one binding of a Pages project. Cloudflare documents only for variables that
 * the ones left out stay, so the others of the same kind are sent along.
 */
export function pagesBindingPatch(project: PagesDetail, env: PagesEnv, { save, remove }: { save?: Binding; remove?: Binding }) {
  const { type, name, ...rest } = (save ?? remove)!;
  const config = project.deployment_configs?.[env];
  const [list, key] = PAGES[type];
  const { [BINDINGS[type]?.key ?? key]: target, ...more } = rest;
  const hash = config?.wrangler_config_hash;
  return { deployment_configs: { [env]: { [list]: { ...Object.fromEntries(pagesList(config, list)), [name]: save ? { ...more, [key]: target } : null }, ...(hash ? { wrangler_config_hash: hash } : {}) } } };
}

/**
 * Changes to settings start from the newest version and go live at once. If something else is
 * live, such a change would release code that nobody decided to release.
 */
export function notLiveReason(newest: string | undefined, live: { version_id: string; percentage: number }[] | undefined): string | null {
  if (!newest || !live?.length) return 'Cloudflare did not say which version is live.';
  if (live.length > 1) return 'Traffic is split between several versions.';
  return live[0].version_id === newest ? null : 'The newest version of this Worker is not the one that is live.';
}

/* ---------- Stored logs ---------- */

export interface Observability {
  enabled: boolean;
  head_sampling_rate?: number | null;
  /** Without `persist`, logs only go to `destinations`. It counts as on when it is missing. */
  logs?: { enabled: boolean; invocation_logs: boolean; persist?: boolean; destinations?: string[]; head_sampling_rate?: number | null; [key: string]: unknown } | null;
  traces?: { enabled?: boolean; propagation_policy?: string | null; [key: string]: unknown } | null;
  [key: string]: unknown;
}

export const keepsLogs = (o?: Observability | null) => !!o && (o.logs ? o.logs.enabled && o.logs.persist !== false : o.enabled);

/** The share of runs that are logged, from 0 to 1. */
export const loggedShare = (o?: Observability | null) => o?.logs?.head_sampling_rate ?? o?.head_sampling_rate ?? 1;

/** Turns stored logs on or off and leaves traces, sampling and destinations as they are. */
export function withLogs(o: Observability | null | undefined, on: boolean): Observability {
  // Logs that also go to another service go on, and only Cloudflare's copy ends.
  const exported = !on && !!o?.logs?.enabled && !!o.logs.destinations?.length;
  const persist = exported ? { persist: false } : on && o?.logs?.persist === false ? { persist: true } : {};
  const next: Observability = { ...o, enabled: on || exported || !!o?.traces?.enabled, logs: { invocation_logs: true, ...o?.logs, enabled: on || exported, ...persist } };
  // Null means that the account cannot use this policy, and Cloudflare refuses it when it is sent.
  if (next.traces && next.traces.propagation_policy === null) {
    const { propagation_policy: _none, ...traces } = next.traces;
    next.traces = traces;
  }
  return next;
}

/* ---------- Logs ---------- */

export interface LogEntry {
  id: number | string;
  time: number;
  /** HTTP method, or what started the Worker. */
  kind: string;
  /** Path of the request, or the matching detail of another event. */
  what: string;
  url?: string;
  status?: number;
  outcome?: string;
  failed: boolean;
  lines: { level: string; text: string; time?: number }[];
  exceptions: { name: string; message: string; stack?: string }[];
  /** Everything the code logged, if it logged more than a text. */
  data?: string;
  /** How long the run took. */
  took?: string;
  /** ID that all stored events of one run have in common. */
  run?: string;
}

const OUTCOMES: Record<string, string> = {
  ok: 'OK', exception: 'Exception', exceededCpu: 'Out of CPU time', exceededMemory: 'Out of memory', exceededWallTime: 'Took too long', canceled: 'Client left',
  responseStreamDisconnected: 'Connection dropped', scriptNotFound: 'Worker not found', loadShed: 'Overloaded', unknown: 'Unknown',
};
/** Ended early, but not because of the Worker. */
const NEUTRAL = new Set(['ok', 'canceled', 'responseStreamDisconnected', 'unknown']);

export const outcomeLabel = (outcome?: string) => (outcome ? OUTCOMES[outcome] ?? outcome.replace(/([A-Z])/g, ' $1').toLowerCase().replace(/^./, (c) => c.toUpperCase()) : '');

const show = (value: unknown): string => (typeof value === 'string' ? value : JSON.stringify(value) ?? String(value));

function started(event: TailEvent['event']): Pick<LogEntry, 'kind' | 'what' | 'url' | 'status'> {
  const e = (event ?? {}) as Record<string, unknown> & NonNullable<TailEvent['event']>;
  if (e.request) {
    const url = e.request.url ?? '';
    const parsed = URL.canParse(url) ? new URL(url) : null;
    return { kind: e.request.method ?? 'Request', what: parsed ? parsed.pathname + parsed.search : url, url, status: e.response?.status };
  }
  if (e.cron !== undefined) return { kind: 'Schedule', what: e.cron };
  if (e.queue !== undefined) return { kind: 'Queue', what: `${e.queue}${typeof e.batchSize === 'number' ? `, ${e.batchSize} message${e.batchSize === 1 ? '' : 's'}` : ''}` };
  if (e.mailFrom !== undefined) return { kind: 'Email', what: `${show(e.mailFrom)} to ${show(e.rcptTo)}` };
  if (e.rpcMethod !== undefined) return { kind: 'Call', what: show(e.rpcMethod) };
  if (e.scheduledTime !== undefined) return { kind: 'Alarm', what: 'Durable Object' };
  // Cloudflare reports about the log session itself in the same way.
  if (e.type === 'overload') return { kind: 'Notice', what: 'This Worker is so busy that Cloudflare leaves out some events' };
  if (e.type === 'overload-stop') return { kind: 'Notice', what: 'Cloudflare sends all events again' };
  return { kind: 'Event', what: e.message === undefined ? '' : show(e.message) };
}

export function toEntry(event: TailEvent, id: number, now = Date.now()): LogEntry {
  const lines = (event.logs ?? []).map((l) => ({ level: l.level ?? 'log', text: (Array.isArray(l.message) ? l.message : [l.message]).map(show).join(' '), time: l.timestamp }));
  const exceptions = (event.exceptions ?? []).map((x) => ({ name: x.name ?? 'Error', message: show(x.message ?? ''), stack: x.stack }));
  const start = started(event.event);
  const failed = exceptions.length > 0 || (event.outcome !== undefined && !NEUTRAL.has(event.outcome)) || (start.status ?? 0) >= 500 || lines.some((l) => l.level === 'error');
  return { id, time: event.eventTimestamp ?? now, ...start, outcome: event.outcome, failed, lines, exceptions };
}

/** An event as Cloudflare stores it: the summary of a run, or one line that the code logged. */
export interface StoredEvent {
  timestamp: number;
  source?: unknown;
  $metadata: { id: string; type?: string; level?: string; message?: string; error?: string; origin?: string; trigger?: string; requestId?: string; statusCode?: number; url?: string };
  $workers?: { event?: TailEvent['event']; eventType?: string; outcome?: string; requestId?: string; cpuTimeMs?: number; wallTimeMs?: number };
}

const KINDS: Record<string, string> = { fetch: 'Request', scheduled: 'Schedule', cron: 'Schedule', queue: 'Queue', email: 'Email', rpc: 'Call', jsrpc: 'Call', alarm: 'Alarm', websocket: 'WebSocket', workflow: 'Workflow' };
const object = (value: unknown) => (value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined);

export function toStored({ timestamp, source, $metadata: meta, $workers: run }: StoredEvent): LogEntry {
  const start = started(run?.event), logged = object(source), thrown = object(logged?.exception);
  // Without the event itself, "GET /users" and the like still say what started the run.
  const [, method, path] = /^([A-Z]+) (\S+)$/.exec(meta.trigger ?? '') ?? [];
  const from = { kind: start.kind === 'Event' ? method ?? KINDS[run?.eventType ?? meta.origin ?? ''] ?? 'Event' : start.kind, what: start.what || path || meta.trigger || '', url: start.url ?? meta.url };
  const base = { id: meta.id, time: timestamp, ...from, run: meta.requestId ?? run?.requestId };
  if (meta.type === 'cf-worker-event') {
    const status = start.status ?? meta.statusCode, { outcome, cpuTimeMs, wallTimeMs } = run ?? {};
    const took = [cpuTimeMs !== undefined && `CPU time ${num(cpuTimeMs)} ms`, wallTimeMs !== undefined && `total time ${num(wallTimeMs)} ms`].filter(Boolean).join(', ');
    const failed = !!meta.error || (outcome !== undefined && !NEUTRAL.has(outcome)) || (status ?? 0) >= 500;
    return { ...base, status, outcome, failed, lines: meta.error ? [{ level: 'error', text: meta.error }] : [], exceptions: [], ...(took ? { took } : {}) };
  }
  const stack = [thrown?.stack, logged?.stack].find((s) => typeof s === 'string') as string | undefined;
  const text = meta.message ?? meta.error ?? (typeof logged?.message === 'string' ? logged.message : show(source ?? ''));
  const level = meta.level ?? (meta.error ? 'error' : 'log');
  const crashed = !!(thrown || stack);
  // The first line of a stack repeats the name and the message.
  const exceptions = crashed ? [{ name: show(thrown?.name ?? 'Error'), message: show(thrown?.message ?? meta.error ?? text), stack: stack?.replace(/^\S[^\n]*\n(?=\s*at )/, '') }] : [];
  const more = logged && Object.keys(logged).some((k) => !['message', 'level', 'exception', 'stack', 'error', 'name'].includes(k));
  return { ...base, failed: crashed || level === 'error' || !!meta.error, lines: crashed ? [] : [{ level, text }], exceptions, ...(more ? { data: JSON.stringify(logged, null, 2) } : {}) };
}

export const MAX_EVENTS = 500;

/** Adds new events to a list that starts with the newest one, and drops the oldest above the limit. */
export const addEntries = (list: LogEntry[], batch: LogEntry[]) => [...batch.toReversed(), ...list].slice(0, MAX_EVENTS);

export function matches(entry: LogEntry, text: string, errorsOnly: boolean): boolean {
  if (errorsOnly && !entry.failed) return false;
  const words = text.trim().toLowerCase();
  if (!words) return true;
  const all = [entry.kind, entry.what, entry.url, entry.status, outcomeLabel(entry.outcome), ...entry.lines.map((l) => l.text), ...entry.exceptions.flatMap((x) => [x.name, x.message, x.stack])];
  return all.some((part) => part !== undefined && String(part).toLowerCase().includes(words));
}

/** Plain text for the clipboard or a file, oldest event first. */
export function logText(entries: LogEntry[]): string {
  return entries.toReversed().map((e) => [
    [new Date(e.time).toISOString(), e.kind, e.url ?? e.what, e.status, outcomeLabel(e.outcome)].filter((v) => v !== undefined && v !== '').join(' '),
    ...e.lines.map((l) => `  [${l.level}] ${l.text.replaceAll('\n', '\n  ')}`),
    ...(e.data ? [`  ${e.data.replaceAll('\n', '\n  ')}`] : []),
    ...e.exceptions.map((x) => `  ${x.stack?.includes(x.message) ? x.stack.replaceAll('\n', '\n  ') : [`${x.name}: ${x.message}`, x.stack].filter(Boolean).join('\n').replaceAll('\n', '\n  ')}`),
  ].join('\n')).join('\n');
}

/* ---------- Builds from Git ---------- */

export interface BuildTrigger {
  trigger_uuid: string;
  branch_includes?: string[];
  deploy_command?: string;
  deleted_on?: string | null;
}

export interface Build {
  build_uuid: string;
  status?: string;
  build_outcome?: string | null;
  build_trigger_metadata?: { author?: string; branch?: string; commit_hash?: string; commit_message?: string; deploy_command?: string };
  created_on: string;
  initializing_on?: string | null;
  running_on?: string | null;
  stopped_on?: string | null;
}

export const isBuilding = (b: Build) => !b.build_outcome && b.status !== 'stopped';

/** How a build ended, or how far it is. */
export function buildState(b: Build): string {
  if (b.build_outcome) return b.build_outcome === 'fail' ? 'failed' : b.build_outcome;
  return { queued: 'queued', initializing: 'starting', running: 'building', stopped: 'unknown' }[b.status ?? ''] ?? b.status ?? 'unknown';
}

/** "42 s", "3 min 5 s" or "1 h 20 min": how long a build ran, or has been running. */
export function buildTime(b: Build, now = Date.now()): string | null {
  const from = b.running_on ?? b.initializing_on, to = b.stopped_on ? Date.parse(b.stopped_on) : isBuilding(b) ? now : NaN;
  const s = from ? Math.round((to - Date.parse(from)) / 1000) : NaN;
  if (!(s >= 0)) return null;
  return s < 60 ? `${s} s` : s < 3600 ? `${Math.floor(s / 60)} min ${s % 60} s` : `${Math.floor(s / 3600)} h ${Math.floor((s % 3600) / 60)} min`;
}

/** The text of a build log. Its lines are pairs of a time and a text, which can contain colours for a terminal. */
export const logLines = (lines: unknown[]) => lines.map((l) => (Array.isArray(l) ? l.slice(1).join(' ') : show(l)).replace(/\x1b\[[\d;]*[A-Za-z]/g, ''));

/* ---------- Metrics ---------- */

export interface Hour {
  t: number;
  requests: number;
  errors: number;
  subrequests: number;
  /** CPU time in microseconds. Missing when nothing ran. */
  p50?: number;
  p99?: number;
}

export const PERIODS = {
  '24h': { label: '24 hours', hours: 24, bucket: 1 },
  '3d': { label: '3 days', hours: 72, bucket: 3 },
  '7d': { label: '7 days', hours: 168, bucket: 6 },
  '30d': { label: '30 days', hours: 720, bucket: 24 },
} as const;
export type Period = keyof typeof PERIODS;

/** First hour of a period. The longest one shows whole days in UTC, the others end with the current hour. */
export function periodStart(period: Period, now = Date.now()): number {
  const start = new Date(now);
  if (period === '30d') return start.setUTCHours(0, 0, 0, 0) - 29 * 86_400_000;
  return start.setUTCMinutes(0, 0, 0) - (PERIODS[period].hours - 1) * 3_600_000;
}

/** Hours without any call are missing from Cloudflare's answer, and have to be shown as zero. */
export function fillHours(rows: Hour[], start: number, hours: number): Hour[] {
  const byHour = new Map(rows.map((r) => [r.t, r]));
  return Array.from({ length: hours }, (_, i) => start + i * 3_600_000).map((t) => byHour.get(t) ?? { t, requests: 0, errors: 0, subrequests: 0 });
}

export function bucketHours(hours: Hour[], size: number): Hour[] {
  return Array.from({ length: Math.ceil(hours.length / size) }, (_, i) => hours.slice(i * size, (i + 1) * size)).map((part) => ({
    t: part[0].t,
    requests: part.reduce((n, h) => n + h.requests, 0),
    errors: part.reduce((n, h) => n + h.errors, 0),
    subrequests: part.reduce((n, h) => n + h.subrequests, 0),
  }));
}

/** Top of an axis: a clean number that is not much larger than the data. */
export function axisTop(max: number): number {
  if (!(max > 0)) return 1;
  const pow = 10 ** Math.floor(Math.log10(max));
  return Number(([1, 1.5, 2, 3, 4, 5, 6, 8, 10].find((m) => m * pow >= max * 0.9999)! * pow).toPrecision(3));
}

/** Change against an earlier figure, such as "+12%". Null if there is nothing to compare with. */
export function change(now: number, before: number | undefined): string | null {
  if (!before) return null;
  const p = Math.round(((now - before) / before) * 100);
  return `${p > 0 ? '+' : p < 0 ? '\u2212' : ''}${Math.abs(p).toLocaleString('en-US')}%`;
}
