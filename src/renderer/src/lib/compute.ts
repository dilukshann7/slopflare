/** Rules for workflows, queues, dispatch namespaces and containers that need no screen. */
import type { Row } from './resource.ts';

/* ---------- Workflows ---------- */

export const RUN_STATUS: Record<string, string> = { queued: 'Queued', running: 'Running', waiting: 'Waiting', paused: 'Paused', waitingForPause: 'Pausing', complete: 'Complete', errored: 'Failed', terminated: 'Stopped', rollingBack: 'Rolling back' };
export const STARTED_BY: Record<string, string> = { api: 'API', binding: 'A Worker', event: 'An event', cron: 'Schedule', unknown: 'Unknown' };

export const isOver = (status: string) => ['complete', 'errored', 'terminated'].includes(status);
/** The run goes on by itself, so its page has to be loaded again. */
export const isActive = (status: string) => ['queued', 'running', 'waiting', 'waitingForPause', 'rollingBack'].includes(status);
export const canPause = (status: string) => ['queued', 'running', 'waiting'].includes(status);
export const canStop = (status: string) => ['queued', 'running', 'waiting', 'waitingForPause', 'paused'].includes(status);

export interface StepError {
  name?: string;
  message?: string;
}

export interface RunStep {
  type: 'step' | 'rollback' | 'sleep' | 'waitForEvent' | 'termination';
  name?: string;
  start?: string;
  /** For a pause that is not over yet: when it will be. */
  end?: string | null;
  success?: boolean | null;
  finished?: boolean;
  output?: string | null;
  error?: StepError | null;
  event_type?: string;
  attempts?: { start: string; end: string | null; success: boolean | null; error: StepError | null }[];
  config?: { retries?: { limit?: number; delay?: string | number; backoff?: string }; timeout?: string | number; sensitive?: string };
  trigger?: { source?: string };
}

export interface Run {
  status: string;
  queued?: string | null;
  start: string | null;
  end: string | null;
  error: StepError | null;
  output?: string | number | null;
  params?: unknown;
  rollback?: { outcome: 'complete' | 'failed'; error: StepError | null } | null;
  schedule?: { cron: string; scheduledTime: number };
  step_count?: number;
  steps: RunStep[];
  trigger?: { source: string; event?: { type: string } };
  versionId?: string;
}

export type StepState = 'done' | 'failed' | 'running' | 'retrying' | 'sleeping' | 'waiting' | 'stopped' | 'unfinished';
export const STEP_STATE: Record<StepState, string> = { done: 'Done', failed: 'Failed', running: 'Running', retrying: 'Trying again', sleeping: 'Sleeping', waiting: 'Waiting', stopped: 'Stopped', unfinished: 'Not finished' };

export function stepState(step: RunStep, status: string): StepState {
  if (step.type === 'termination') return 'stopped';
  const over = ['complete', 'errored', 'terminated'].includes(status);
  if (step.type === 'sleep' || step.type === 'waitForEvent') {
    if (step.error) return 'failed';
    if (step.finished) return 'done';
    return over ? 'unfinished' : step.type === 'sleep' ? 'sleeping' : 'waiting';
  }
  if (step.success !== null && step.success !== undefined) return step.success ? 'done' : 'failed';
  if (over) return 'unfinished';
  return step.attempts?.at(-1)?.success === false ? 'retrying' : 'running';
}

/** How long something took, in at most two units. */
export function spent(start: string | null | undefined, end: string | null | undefined, now = Date.now()): string {
  if (!start) return '';
  const ms = Math.max(0, (end ? Date.parse(end) : now) - Date.parse(start));
  if (!Number.isFinite(ms)) return '';
  if (ms < 1000) return `${Math.round(ms)} ms`;
  if (ms < 10_000) return `${(ms / 1000).toFixed(1).replace('.0', '')} s`;
  const s = Math.round(ms / 1000);
  const units: [number, string][] = [[86_400, 'd'], [3600, 'h'], [60, 'min'], [1, 's']];
  const at = units.findIndex(([size]) => s >= size);
  const [size, unit] = units[at];
  const rest = units[at + 1] && Math.floor((s % size) / units[at + 1][0]);
  return `${Math.floor(s / size)} ${unit}${rest ? ` ${rest} ${units[at + 1][1]}` : ''}`;
}

/** Values arrive as text. JSON is indented, everything else stays as it is. */
export function pretty(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (typeof value !== 'string') return JSON.stringify(value, null, 2);
  if (!/^\s*[[{"]/.test(value)) return value;
  try {
    const parsed: unknown = JSON.parse(value);
    return typeof parsed === 'string' ? parsed : JSON.stringify(parsed, null, 2);
  } catch {
    // Long results are cut in the list of steps, which leaves broken JSON.
    return value;
  }
}

const isJson = (text: string) => {
  try {
    JSON.parse(text);
    return true;
  } catch {
    return false;
  }
};

const RUN_ID = /^[a-zA-Z0-9_][a-zA-Z0-9_-]{0,99}$/;
/** The request for a new run. The parameters are sent as a value, although the schema calls them text, because the code gets text as text and not as an object. */
export function startBody({ instance_id, params }: Row): Row {
  if (instance_id && !RUN_ID.test(instance_id)) throw new Error('The ID can have up to 100 letters, numbers, dashes and underscores, and cannot start with a dash.');
  if (instance_id && /^cf_[0-9a-f]{64}$/.test(instance_id)) throw new Error('Cloudflare keeps IDs of this form for itself. Choose another one.');
  if (params?.trim() && !isJson(params)) throw new Error('Parameters as JSON is not valid JSON.');
  return { ...(instance_id ? { instance_id } : {}), ...(params?.trim() ? { params: JSON.parse(params) } : {}) };
}

export function eventProblem(type: string, payload: string): string | null {
  if (!/^[a-zA-Z0-9_-]{1,100}$/.test(type)) return 'The type can have up to 100 letters, numbers, dashes and underscores.';
  if (!payload.trim()) return null;
  if (!isJson(payload)) return 'The data is not valid JSON.';
  return /^\s*\{/.test(payload) ? null : 'The data has to be a JSON object, in curly brackets.';
}

/* ---------- Queues ---------- */

export interface Waiting {
  id?: string;
  body?: string;
  attempts?: number;
  timestamp_ms?: number;
  metadata?: Record<string, unknown> | null;
  /** Names the message in a request that deletes it. */
  ref?: string;
}

const fromBase64 = (text: string): Uint8Array | null => {
  if (!text || text.length % 4 || !/^[A-Za-z0-9+/]+={0,2}$/.test(text)) return null;
  return Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
};
const asText = (bytes: Uint8Array): string | null => {
  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    return /[\x00-\x08\x0e-\x1f]/.test(text) ? null : text;
  } catch {
    return null;
  }
};

/** What a message says. JSON and bytes can come as Base64, which the type next to the message does not tell. */
export function readMessage({ body = '', metadata }: Waiting): { text: string; kind: 'JSON' | 'Text' | 'Bytes' | 'Unknown' } {
  const type = String(Object.entries(metadata ?? {}).find(([name]) => name.toLowerCase() === 'cf-content-type')?.[1] ?? '').toLowerCase();
  const bytes = type === 'json' || type === 'bytes' ? fromBase64(body) : null;
  const decoded = bytes && asText(bytes);
  if (type === 'json') return { kind: 'JSON', text: pretty(decoded && isJson(decoded) ? decoded : body) };
  if (type === 'bytes') return { kind: 'Bytes', text: decoded ?? body };
  if (type === 'text') return { kind: 'Text', text: body };
  return { kind: 'Unknown', text: pretty(body) };
}

const DAY = 86_400;
const whole = (value: unknown, label: string, min: number, max: number) => {
  if (value !== undefined && value !== null && !(Number.isInteger(value) && Number(value) >= min && Number(value) <= max)) throw new Error(`${label} must be a whole number from ${min.toLocaleString('en-US')} to ${max.toLocaleString('en-US')}.`);
};

export function messageBody({ content_type, body, delay_seconds }: Row): Row {
  whole(delay_seconds, 'The delay', 0, DAY);
  if (new TextEncoder().encode(body).length > 128_000) throw new Error('A message can hold up to 128 kB.');
  if (content_type === 'json' && !isJson(body)) throw new Error('The message is not valid JSON.');
  return { content_type, body: content_type === 'json' ? JSON.parse(body) : body, ...(delay_seconds === undefined ? {} : { delay_seconds }) };
}

/**
 * The request for a consumer. An empty queue for failed messages is what Cloudflare answers for "none", and is no name to send back.
 * Its answers call the Worker `script`, and only requests call it `script_name`.
 */
export function consumerBody({ dead_letter_queue, script, ...body }: Row, { row }: { row?: Row } = {}): Row {
  const s: Row = body.settings ?? {};
  whole(s.batch_size, 'Messages per batch', 1, 100);
  whole(s.max_retries, 'Retries', 0, 100);
  whole(s.retry_delay, 'The pause before a retry', 0, DAY);
  whole(s.max_concurrency, 'Batches at the same time', 1, 250);
  whole(s.max_wait_time_ms, 'The time to wait for a full batch, in milliseconds,', 0, 60_000);
  whole(s.visibility_timeout_ms, 'The time to handle a batch, in milliseconds,', 0, 43_200_000);
  const worker = body.script_name ?? script ?? row?.script ?? row?.service;
  return { ...body, ...(worker && { script_name: worker }), ...(dead_letter_queue && { dead_letter_queue }) };
}

/* ---------- Workers for Platforms ---------- */

export const DEPLOYED_WITH: Record<string, string> = { wrangler: 'Wrangler', api: 'API', dash: 'Dashboard' };
export const MAX_TAGS = 8;
export function tagProblem(tag: string, tags: string[]): string | null {
  if (!tag) return 'Enter a tag.';
  if (/[,&\s]/.test(tag)) return 'A tag cannot contain spaces, commas or the & sign.';
  if (tags.includes(tag)) return `This Worker already has the tag ${tag}.`;
  if (tags.length >= MAX_TAGS) return `A Worker can have up to ${MAX_TAGS} tags.`;
  return null;
}

/* ---------- Containers ---------- */

/** vCPU, memory in MiB and disk in MB, from the limits page of Containers. */
const SIZES: Record<string, [cpu: string, memory: number, disk: number]> = {
  lite: ['1/16', 256, 2000], basic: ['1/4', 1024, 4000], 'standard-1': ['1/2', 4096, 8000], 'standard-2': ['1', 6144, 12_000], 'standard-3': ['2', 8192, 16_000], 'standard-4': ['4', 12_288, 20_000],
};
const ALIAS: Record<string, string> = { dev: 'lite', standard: 'standard-1' };
export const mebibytes = (n: number) => (n < 1024 ? `${n} MiB` : `${(n / 1024).toLocaleString('en-US', { maximumFractionDigits: 1 })} GiB`);
const megabytes = (n: number) => `${(n / 1000).toLocaleString('en-US', { maximumFractionDigits: 1 })} GB`;

/** What one instance gets, or an empty text if Cloudflare does not say. */
export function sizeText(c?: { instance_type?: string; vcpu?: number; memory_mib?: number; disk?: { size_mb?: number } } | null): string {
  const size = c?.instance_type && SIZES[ALIAS[c.instance_type] ?? c.instance_type];
  if (size) return `${size[0]} vCPU, ${mebibytes(size[1])} memory, ${megabytes(size[2])} disk`;
  return [c?.vcpu && `${c.vcpu} vCPU`, c?.memory_mib && `${mebibytes(c.memory_mib)} memory`, c?.disk?.size_mb && `${megabytes(c.disk.size_mb)} disk`].filter(Boolean).join(', ');
}

/** Memory and disk of one instance in bytes, as far as they are known. */
export function roomOf(c?: { instance_type?: string; memory_mib?: number; disk?: { size_mb?: number } } | null): { memory?: number; disk?: number } {
  const size = c?.instance_type ? SIZES[ALIAS[c.instance_type] ?? c.instance_type] : undefined, memory = size?.[1] ?? c?.memory_mib, disk = size?.[2] ?? c?.disk?.size_mb;
  return { memory: memory && memory * 2 ** 20, disk: disk && disk * 1e6 };
}

export const CONTAINER_HEALTH: Record<string, string> = { healthy: 'Healthy', degraded: 'Degraded', unhealthy: 'Unhealthy', pending: 'Starting' };
/** An instance that already serves a Durable Object can be counted as "assigned" before it is "active". */
export const runningIn = (container: { health?: { instances?: { active?: number; assigned?: number; starting?: number } } }) => { const n = container.health?.instances; return (n?.active ?? 0) + (n?.assigned ?? n?.starting ?? 0); };

export const INSTANCE_STATE: Record<string, string> = { provisioning: 'Starting', running: 'Running', stopping: 'Stopping', stopped: 'Stopped', failed: 'Failed', unhealthy: 'Unhealthy', inactive: 'Not started', unknown: 'Unknown' };

/** Why an instance stopped, as far as Cloudflare knows it. */
export function stopText({ exit_code: code, shutdown_signal: signal }: { exit_code?: number; shutdown_signal?: number }): string {
  if (code === undefined) return signal ? `Signal ${signal}` : 'Without an exit code';
  return code === 0 ? 'Ended without an error' : code === 137 ? 'Exit code 137, stopped by force' : `Exit code ${code}`;
}

/** Only what differs from now, because everything else stays when it is left out. */
export function containerPatch(row: Row, form: { max: string; grace: string }): Row {
  const max = Number(form.max.trim() || NaN), grace = Number(form.grace.trim() || 0);
  whole(max, 'The largest number of instances', 0, 1_000_000);
  whole(grace, 'The time for a clean end', 0, 604_800);
  return { ...(max === row.max_instances ? {} : { max_instances: max }), ...(grace === (row.rollout_active_grace_period ?? 0) ? {} : { rollout_active_grace_period: grace }) };
}

/** The share of the instances that write logs. Only Wrangler can set it, and Cloudflare takes it only while logs are on. */
const LOG_SHARE = ['target_instance_percentage', 'target_instance_count'];
const observed = (row?: Row) => Object.entries((row?.observability ?? {}) as Row).filter(([, v]) => v !== null && v !== undefined);
export const hasLogShare = (row?: Row) => observed(row).some(([name]) => LOG_SHARE.includes(name));
/** Turns the logs of a container on or off. Cloudflare replaces these settings as a whole, so the others are sent back. */
export const logsPatch = (row: Row, enabled: boolean): Row => ({ observability: { ...Object.fromEntries(observed(row).filter(([name]) => enabled || !LOG_SHARE.includes(name))), logs: { ...row.observability?.logs, enabled } } });

export const REGISTRIES = {
  DockerHub: { label: 'Docker Hub', domain: 'docker.io', user: 'User name', secret: 'Personal access token', hint: 'A token that may only read is enough.' },
  ECR: { label: 'Amazon ECR', domain: '', user: 'Access key ID', secret: 'Secret access key', hint: 'It belongs to the access key ID above.' },
  GAR: { label: 'Google Artifact Registry', domain: '', user: 'Service account email', secret: 'JSON key', hint: 'Paste the whole key file of the service account.' },
} as const;
export type RegistryKind = keyof typeof REGISTRIES;

export function registryProblem(kind: RegistryKind, domain: string, user: string): string | null {
  if (kind === 'ECR' && !/^\d{12}\.dkr\.ecr\.[a-z0-9-]+\.amazonaws\.com$/.test(domain)) return 'The address looks like 123456789012.dkr.ecr.us-east-1.amazonaws.com.';
  if (kind === 'GAR' && !/^[a-z0-9-]+-docker\.pkg\.dev$/.test(domain)) return 'The address looks like europe-docker.pkg.dev.';
  if (!user) return `${REGISTRIES[kind].user} is required.`;
  return null;
}

/** The value for the Secrets Store. Google's key file has to be Base64. */
export function registrySecret(kind: RegistryKind, value: string, user: string): string {
  const text = value.trim();
  if (kind !== 'GAR' || !text.startsWith('{')) return text;
  let key: Row;
  try {
    key = JSON.parse(text);
  } catch {
    throw new Error('This is not a complete JSON key.');
  }
  if (key.client_email && key.client_email !== user) throw new Error(`This key belongs to ${key.client_email}, not to the email above.`);
  return btoa(String.fromCharCode(...new TextEncoder().encode(text)));
}

export const SECRET_NAME = /^[A-Za-z0-9_-]{1,255}$/;
