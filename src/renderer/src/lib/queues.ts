/** Queues: who writes to one, how long something takes, and which events of Cloudflare can go into it. */
import { num } from './format';

interface Producer { type: string; script?: string; service?: string; bucket_name?: string }
export interface Queue {
  queue_id: string;
  queue_name: string;
  created_on?: string;
  modified_on?: string;
  jurisdiction?: 'eu' | 'us' | 'fedramp';
  settings?: { delivery_delay?: number; delivery_paused?: boolean; message_retention_period?: number };
  producers?: Producer[];
  consumers_total_count?: number;
}

/** The answers name the Worker `script`, and some name it `service`. */
export const producerName = (p: Producer) => p.bucket_name ?? p.script ?? p.service ?? '';

/* ---------- Times in the settings ---------- */

export const UNITS: [seconds: number, unit: string][] = [[86_400, 'days'], [3600, 'hours'], [60, 'minutes'], [1, 'seconds']];
/** The largest unit that needs no fraction. */
export const inUnit = (seconds: number): [amount: number, unit: number] => { const [size] = UNITS.find(([s]) => seconds >= s && seconds % s === 0) ?? [1]; return [seconds / size, size]; };
export function timeText(seconds: number): string {
  const [amount, size] = inUnit(seconds), unit = UNITS.find(([s]) => s === size)![1];
  return `${num(amount)} ${amount === 1 ? unit.slice(0, -1) : unit}`;
}
export const LIMITS = { message_retention_period: [60, 1_209_600], delivery_delay: [0, 86_400] } as const;
/** Seconds, or a sentence about what is wrong. */
export function readTime(amount: string, unit: number, [min, max]: readonly [number, number]): number | string {
  const n = Number(amount.trim()), seconds = n * unit;
  if (!amount.trim() || !Number.isFinite(n) || !Number.isInteger(seconds) || n < 0) return 'Enter a number.';
  return seconds < min ? `Choose at least ${timeText(min)}.` : seconds > max ? `Choose at most ${timeText(max)}.` : seconds;
}

/* ---------- Figures ---------- */

export interface Operations { count: number; avg?: { lagTime: number; retryCount: number }; sum?: { billableOperations: number; bytes: number }; dimensions: { slot?: string; actionType: string; outcome?: string } }
export type Way = 'in' | 'read' | 'done' | 'moved' | 'lost';
/** Every message is written once, read at least once, and deleted at its end. The end says how it went. */
export const wayOf = ({ dimensions: { actionType, outcome } }: Operations): Way | null =>
  actionType === 'WriteMessage' ? 'in' : actionType === 'ReadMessage' ? 'read' : actionType !== 'DeleteMessage' ? null : outcome === 'dlq' ? 'moved' : outcome === 'fail' ? 'lost' : 'done';
export const countOf = (list: Operations[], way: Way) => list.filter((g) => wayOf(g) === way).reduce((n, g) => n + g.count, 0);

/* ---------- Events of Cloudflare ---------- */

export interface Subscription { id: string; name: string; enabled: boolean; events: string[]; source: { type: string } & Record<string, string | undefined>; created_at?: string }
interface Source {
  label: string;
  events: Record<string, string>;
  /** A source that is one single thing: what the API calls it, and what a person has to choose. */
  one?: { field: 'worker_name' | 'workflow_name' | 'model_name'; label: string };
}
/** The sources that Cloudflare's schema takes and for which its documentation lists the events. */
export const SOURCES: Record<string, Source> = {
  r2: { label: 'R2 buckets', events: { 'bucket.created': 'Bucket created', 'bucket.deleted': 'Bucket deleted' } },
  kv: { label: 'KV namespaces', events: { 'namespace.created': 'Namespace created', 'namespace.deleted': 'Namespace deleted' } },
  vectorize: { label: 'Vectorize indexes', events: { 'index.created': 'Index created', 'index.deleted': 'Index deleted' } },
  'workersBuilds.worker': { label: 'Builds of a Worker', one: { field: 'worker_name', label: 'Worker' }, events: { 'build.started': 'Build started', 'build.succeeded': 'Build succeeded', 'build.failed': 'Build failed', 'build.canceled': 'Build canceled' } },
  'workflows.workflow': { label: 'Runs of a workflow', one: { field: 'workflow_name', label: 'Workflow' }, events: { 'instance.queued': 'Run queued', 'instance.started': 'Run started', 'instance.paused': 'Run paused', 'instance.completed': 'Run completed', 'instance.errored': 'Run failed', 'instance.terminated': 'Run stopped' } },
  'workersAi.model': { label: 'Batches of an AI model', one: { field: 'model_name', label: 'Model' }, events: { 'batch.queued': 'Batch queued', 'batch.succeeded': 'Batch succeeded', 'batch.failed': 'Batch failed' } },
  browserRun: { label: 'Crawls of Browser Run', events: { 'crawl.started': 'Crawl started', 'crawl.updated': 'Crawl made progress', 'crawl.finished': 'Crawl finished' } },
  superSlurper: { label: 'Copies into R2', events: { 'job.started': 'Copy started', 'job.paused': 'Copy paused', 'job.resumed': 'Copy resumed', 'job.completed': 'Copy completed', 'job.aborted': 'Copy stopped' } },
};
/** Sources that somebody set up elsewhere. */
const OTHERS: Record<string, string> = { access: 'Access', artifacts: 'Artifacts', 'artifacts.repo': 'A repository of Artifacts', 'email.sending': 'Email sending', images: 'Images', stream: 'Stream', 'superSlurper.job': 'One copy into R2', 'workers.script': 'A Worker' };

export const sourceName = (type: string) => SOURCES[type]?.label ?? OTHERS[type] ?? type;
/** Which one it is, for a source that is one single thing. */
export const sourceOf = ({ type: _type, ...rest }: Subscription['source']) => Object.values(rest).filter(Boolean).join(', ');
/** Cloudflare can write an event in full, such as cf.r2.bucket.created. */
export function eventName(type: string, event: string): string {
  const short = event.startsWith(`cf.${type}.`) ? event.slice(type.length + 4) : event;
  return SOURCES[type]?.events[short] ?? short.replace(/[._]/g, ' ').replace(/^./, (c) => c.toUpperCase());
}

export interface SubscriptionDraft { name: string; type: string; of: string; events: string[] }
export function subscriptionProblem({ name, type, of, events }: SubscriptionDraft): string | null {
  const { one } = SOURCES[type] ?? {};
  return !name.trim() ? 'Enter a name.' : one && !of.trim() ? `Choose the ${one.label.toLowerCase()}.` : !events.length ? 'Choose at least one event.' : null;
}
export function subscriptionBody({ name, type, of, events }: SubscriptionDraft, queue: string) {
  const { one } = SOURCES[type];
  return { name: name.trim(), enabled: true, source: { type, ...(one && { [one.field]: of.trim() }) }, events, destination: { type: 'queues.queue', queue_id: queue } };
}
