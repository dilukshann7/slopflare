/** Rules behind the R2, KV, D1 and Pages screens that do not depend on the interface. */
import { num } from './format';
import { same } from './tunnel';
import type { KvKey, PagesDeployment, PagesProject } from './types';

export const LOCATIONS: [string, string][] = [['wnam', 'Western North America'], ['enam', 'Eastern North America'], ['weur', 'Western Europe'], ['eeur', 'Eastern Europe'], ['apac', 'Asia-Pacific'], ['oc', 'Oceania']];
export const locationName = (code?: string | null) => LOCATIONS.find(([id]) => id === code?.toLowerCase())?.[1];
export const JURISDICTIONS: Record<string, string> = { eu: 'European Union', us: 'United States', fedramp: 'FedRAMP', 'fedramp-high': 'FedRAMP High' };

const DAY = 86_400;
const plural = (n: number, unit: string) => `${num(n)} ${unit}${n === 1 ? '' : 's'}`;

/** "30 days", "12 hours" or "90 seconds". */
export function span(seconds: number): string {
  const [size, unit] = ([[DAY, 'day'], [3600, 'hour'], [60, 'minute']] as [number, string][]).find(([s]) => seconds >= s && seconds % s === 0) ?? [1, 'second'];
  return plural(seconds / size, unit);
}

/** The domain that an address belongs to, out of those on Cloudflare. */
export { zoneFor as zoneOf } from './tunnel';

/* ---------- R2: files ---------- */

/** The name of a file or folder without the folder that it is in. Names that differ only in their Unicode form are the same for R2, but it lists each as it was uploaded. */
export const nameInside = (key: string, prefix: string) => key.normalize().slice(prefix.normalize().length);

/** Whether a file with this Content-Encoding is unpacked on its way to this computer. */
export const isPacked = (encoding?: string) => /\b(gzip|deflate|br|zstd)\b/i.test(encoding ?? '');

/* ---------- R2: public addresses ---------- */

/** Address of a file on a public host. Undefined for names that a browser would rewrite. */
export function publicUrl(host: string, key: string): string | undefined {
  const parts = key.split('/');
  if (parts.some((p) => p === '.' || p === '..')) return undefined;
  return `https://${host}/${parts.map(encodeURIComponent).join('/')}`;
}

/* ---------- R2: usage ---------- */

/** Usage data names buckets of a jurisdiction "eu_name". */
export const usageName = (bucket: string, jurisdiction?: string) => (!jurisdiction || jurisdiction === 'default' ? bucket : `${jurisdiction}_${bucket}`);

export interface StorageRow {
  max: { objectCount: number; uploadCount: number; payloadSize: number; metadataSize: number };
  dimensions: { bucketName?: string; datetime: string };
}

/** The newest figures of every bucket. */
export function latestUsage(rows: StorageRow[]): Map<string, StorageRow> {
  const out = new Map<string, StorageRow>();
  for (const row of rows) {
    const name = row.dimensions.bucketName ?? '';
    const known = out.get(name);
    if (!known || row.dimensions.datetime > known.dimensions.datetime) out.set(name, row);
  }
  return out;
}

/* ---------- R2: lifecycle and lock rules ---------- */

type When = { type: 'Age'; maxAge: number } | { type: 'Date'; date: string };
export interface LifecycleRule {
  id: string;
  enabled: boolean;
  conditions: { prefix: string };
  deleteObjectsTransition?: { condition: When };
  abortMultipartUploadsTransition?: { condition: When };
  storageClassTransitions?: { condition: When; storageClass: string }[];
}
export interface LockRule {
  id: string;
  enabled: boolean;
  prefix?: string;
  condition: { type: 'Age'; maxAgeSeconds: number } | { type: 'Date'; date: string } | { type: 'Indefinite' };
}

const when = (c: When) => (c.type === 'Age' ? `after ${span(c.maxAge)}` : `on ${c.date.slice(0, 10)}`);

/** What a lifecycle rule does, one sentence per effect. */
export function lifecycleEffects(rule: LifecycleRule): string[] {
  return [
    ...(rule.deleteObjectsTransition ? [`Deletes files ${when(rule.deleteObjectsTransition.condition)}`] : []),
    ...(rule.storageClassTransitions ?? []).map((t) => `Moves files to infrequent access ${when(t.condition)}`),
    ...(rule.abortMultipartUploadsTransition ? [`Drops unfinished uploads ${when(rule.abortMultipartUploadsTransition.condition)}`] : []),
  ];
}

export type LifecycleEffect = 'delete' | 'archive' | 'abort';

export function lifecycleRule(id: string, prefix: string, effect: LifecycleEffect, days: number): LifecycleRule {
  const condition: When = { type: 'Age', maxAge: Math.round(days * DAY) };
  return {
    id, enabled: true, conditions: { prefix },
    ...(effect === 'delete' ? { deleteObjectsTransition: { condition } } : effect === 'archive' ? { storageClassTransitions: [{ condition, storageClass: 'InfrequentAccess' }] } : { abortMultipartUploadsTransition: { condition } }),
  };
}

export function lockText({ condition }: LockRule): string {
  return condition.type === 'Indefinite' ? 'Until this rule is removed' : condition.type === 'Date' ? `Until ${condition.date.slice(0, 10)}` : `For ${span(condition.maxAgeSeconds)} after upload`;
}

/* ---------- R2: CORS ---------- */

export interface CorsRule {
  id?: string;
  allowed: { origins: string[]; methods: string[]; headers?: string[] };
  exposeHeaders?: string[];
  maxAgeSeconds?: number;
}

export const CORS_STARTER: CorsRule[] = [{ allowed: { origins: ['https://www.example.com'], methods: ['GET', 'HEAD'], headers: ['*'] }, exposeHeaders: ['ETag'], maxAgeSeconds: 3600 }];
const METHODS = ['GET', 'PUT', 'POST', 'DELETE', 'HEAD'];
const texts = (v: unknown): v is string[] => Array.isArray(v) && v.every((x) => typeof x === 'string');

/**
 * Reads CORS rules, or throws an explanation. Also takes the S3 notation (AllowedOrigins and
 * so on), because that is what Cloudflare's dashboard and most examples use.
 */
export function readCors(text: string): CorsRule[] {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch (e) {
    throw new Error(`This is not valid JSON. ${(e as Error).message}`);
  }
  const list = Array.isArray(value) ? value : (value as { rules?: unknown } | null)?.rules;
  if (!Array.isArray(list)) throw new Error('Enter a list of rules in square brackets.');
  if (!list.length) throw new Error('Add at least one rule. To allow no other site, remove the rules instead.');
  return list.map((raw, i) => {
    const r = (raw ?? {}) as Record<string, unknown>;
    const rule = ('AllowedOrigins' in r || 'AllowedMethods' in r
      ? { ...(r.ID ? { id: r.ID } : {}), allowed: { origins: r.AllowedOrigins, methods: r.AllowedMethods, ...(r.AllowedHeaders ? { headers: r.AllowedHeaders } : {}) }, ...(r.ExposeHeaders ? { exposeHeaders: r.ExposeHeaders } : {}), ...(r.MaxAgeSeconds === undefined ? {} : { maxAgeSeconds: r.MaxAgeSeconds }) }
      : r) as unknown as CorsRule;
    const bad = (what: string): never => { throw new Error(`Rule ${i + 1}: ${what}`); };
    if (!texts(rule.allowed?.origins) || !rule.allowed.origins.length) bad('list at least one origin, for example "https://www.example.com" or "*".');
    if (!texts(rule.allowed?.methods) || !rule.allowed.methods.length) bad(`list at least one method: ${METHODS.join(', ')}.`);
    for (const m of rule.allowed.methods) if (!METHODS.includes(m)) bad(`"${m}" is not one of ${METHODS.join(', ')}.`);
    for (const o of rule.allowed.origins) if (o !== '*' && !/^[a-z][a-z0-9+.-]*:\/\/[^/]+$/i.test(o)) bad(`"${o}" must be a scheme and a host without a path, such as https://www.example.com.`);
    if (rule.allowed.headers !== undefined && !texts(rule.allowed.headers)) bad('headers must be a list of names.');
    if (rule.exposeHeaders !== undefined && !texts(rule.exposeHeaders)) bad('exposeHeaders must be a list of names.');
    if (rule.maxAgeSeconds !== undefined && typeof rule.maxAgeSeconds !== 'number') bad('maxAgeSeconds must be a number.');
    return rule;
  });
}

/* ---------- KV ---------- */

/** KV answers can lag behind changes for up to a minute. */
const LAG = 60_000;

/** A key written (or deleted, when null) from this screen. */
export type KvChange = { at: number; key: KvKey | null };

/** Applies the changes made here to a list, except for those that the list is new enough to contain. */
export function withChanges(keys: KvKey[], changes: ReadonlyMap<string, KvChange>, prefix: string, loadedAt: number): KvKey[] {
  const recent = [...changes].filter(([, c]) => loadedAt < c.at + LAG);
  if (!recent.length) return keys;
  const out = new Map(keys.map((k) => [k.name, k]));
  for (const [name, { key }] of recent) {
    if (!key) out.delete(name);
    else if (name.startsWith(prefix)) out.set(name, key);
  }
  return [...out.values()].sort((a, b) => (a.name < b.name ? -1 : 1));
}

/** Whether a key exists. A change made here less than a minute ago counts more than Cloudflare's list. */
export function keyExists(name: string, listed: KvKey[], changes?: ReadonlyMap<string, KvChange>, now = Date.now()): boolean {
  const own = changes?.get(name);
  return own && now < own.at + LAG ? !!own.key : listed.some((k) => k.name === name);
}

/** What is stored at a key. */
export interface KvStored {
  text?: string;
  binary?: { bytes?: number };
  expiration?: number;
  metadata?: unknown;
}
export type KvPart = 'text' | 'metadata' | 'expiration';

/** A value that was saved here, with everything that the key held shortly before. */
export interface KvWrite { at: number; now: KvStored; was: KvStored[] }

const samePart = (part: KvPart, a: KvStored, b: KvStored) =>
  part === 'expiration'
    // A time to live is counted from Cloudflare's clock, so times a few seconds apart are the same.
    ? a.expiration === b.expiration || Math.abs((a.expiration ?? 0) - (b.expiration ?? 0)) < 60
    : same(a[part] ?? undefined, b[part] ?? undefined);

/** Out of some parts of a key, those that have changed. */
export const changedParts = (parts: KvPart[], before: KvStored, now: KvStored) => parts.filter((p) => !samePart(p, before, now));

/** Remembers what was saved, and forgets what every answer from Cloudflare contains by now. */
export function noteWrite(writes: Map<string, KvWrite>, id: string, was: KvStored, now: KvStored, at = Date.now()) {
  for (const [key, w] of writes) if (at >= w.at + LAG) writes.delete(key);
  const last = writes.get(id);
  writes.set(id, { at, now, was: [...(last ? [...last.was, last.now] : []), was] });
}

/** What a key holds, given what Cloudflare answered: a part that looks as it did before a recent save is out of date. */
export function settled(read: KvStored, write: KvWrite | undefined, now = Date.now()): KvStored {
  if (!write || now >= write.at + LAG || read.binary) return read;
  const part = <K extends KvPart>(p: K) => (write.was.some((w) => samePart(p, read, w)) ? write.now[p] : read[p]);
  return { text: part('text'), expiration: part('expiration'), metadata: part('metadata') };
}

export type ExpiryMode = 'keep' | 'never' | 'after' | 'at';

/** Query parameters that give a value its expiry, or a text that says what is wrong. */
export function expiryQuery(mode: ExpiryMode, input: { amount: string; unit: string; date: string }, current: number | undefined, now = Date.now()): { expiration?: number; expiration_ttl?: number } | string {
  if (mode === 'never') return {};
  if (mode === 'keep') return current ? { expiration: current } : {};
  if (mode === 'after') {
    const seconds = Math.round(Number(input.amount) * Number(input.unit));
    if (!input.amount.trim() || !Number.isFinite(seconds) || seconds < 60) return 'Enter a time of at least 60 seconds.';
    return { expiration_ttl: seconds };
  }
  const time = Date.parse(input.date);
  if (Number.isNaN(time)) return 'Choose a date and time.';
  if (time < now + 60_000) return 'Choose a time that is at least a minute from now.';
  return { expiration: Math.floor(time / 1000) };
}

/** How a text field shows a text: with LF at the end of every line. */
export const asShown = (text: string) => text.replace(/\r\n?/g, '\n');

/** Restores CRLF in a text from a text field when the stored value used it throughout. */
export function keepLineEnds(edited: string, original: string): string {
  return original.includes('\r\n') && !/(^|[^\r])\n/.test(original) ? edited.replace(/\r?\n/g, '\r\n') : edited;
}

/** Re-indented JSON, or null if the text is not JSON, already looks like this, or would lose something. */
export function prettyJson(text: string): string | null {
  try {
    const value = JSON.parse(text);
    if (value === null || typeof value !== 'object') return null;
    // Long numbers and repeated names would silently change, so such text is left alone.
    if (JSON.stringify(value) !== text.replace(/("(?:[^"\\]|\\.)*")|\s+/g, '$1')) return null;
    const out = JSON.stringify(value, null, 2);
    return out === text ? null : out;
  } catch {
    return null;
  }
}

/* ---------- Pages ---------- */

export type EnvVar = { type: 'plain_text' | 'secret_text'; value: string };
export type PagesEnv = 'production' | 'preview';

export interface PagesConfig {
  env_vars?: Record<string, EnvVar | null> | null;
  compatibility_date?: string;
  compatibility_flags?: string[];
  always_use_latest_compatibility_date?: boolean;
  build_image_major_version?: number;
  fail_open?: boolean;
  limits?: { cpu_ms?: number } | null;
  placement?: { mode?: string } | null;
  wrangler_config_hash?: string;
  [binding: string]: unknown;
}

export interface PagesBuild {
  build_command?: string | null;
  destination_dir?: string | null;
  root_dir?: string | null;
  build_caching?: boolean | null;
  [other: string]: unknown;
}

export interface PagesSource {
  owner?: string;
  repo_name?: string;
  production_branch?: string;
  production_deployments_enabled?: boolean;
  preview_deployment_setting?: string;
  preview_branch_includes?: string[] | null;
  preview_branch_excludes?: string[] | null;
  path_includes?: string[] | null;
  path_excludes?: string[] | null;
  pr_comments_enabled?: boolean;
  [other: string]: unknown;
}

export interface PagesDetail extends PagesProject {
  build_config?: PagesBuild | null;
  deployment_configs?: Partial<Record<PagesEnv, PagesConfig | null>>;
  source?: { type: string; config: PagesSource } | null;
  /** Null as long as nothing was deployed. */
  uses_functions?: boolean | null;
  /** The Workers that run its Functions. Figures know them only by these names. */
  production_script_name?: string;
  preview_script_name?: string;
}

/** "deploy: success" is what makes a deployment finished; other stages also report success. */
export function deploymentState(d: Pick<PagesDeployment, 'is_skipped' | 'latest_stage'>): string {
  if (d.is_skipped) return 'skipped';
  const stage = d.latest_stage;
  if (!stage) return 'queued';
  if (stage.status === 'success') return stage.name === 'deploy' ? 'success' : 'building';
  return stage.status === 'active' || stage.status === 'idle' ? (stage.name === 'queued' ? 'queued' : 'building') : stage.status;
}

/**
 * Changes only the named variables: Cloudflare merges them into the others, and null deletes one.
 * Secrets come back empty from Cloudflare, so an empty secret is never sent.
 */
export function varsPatch(project: PagesDetail, env: PagesEnv, changes: Record<string, EnvVar | null>) {
  for (const [name, v] of Object.entries(changes)) if (v?.type === 'secret_text' && !v.value) throw new Error(`Enter a value for the secret ${name}.`);
  const hash = project.deployment_configs?.[env]?.wrangler_config_hash;
  // Projects that are set up by a Wrangler file keep their link to it only if its hash is sent along.
  return { deployment_configs: { [env]: { env_vars: changes, ...(hash ? { wrangler_config_hash: hash } : {}) } } };
}

/** The whole build configuration with the changes, so that nothing is lost whether or not Cloudflare merges it. */
export function buildPatch(project: PagesDetail, changes: PagesBuild) {
  // Cloudflare returns null for what was never set, but does not take it back.
  return { build_config: Object.fromEntries(Object.entries({ ...project.build_config, ...changes }).filter(([, v]) => v !== null && v !== undefined)) };
}

export const validVarName = (name: string) => /^[A-Za-z_][A-Za-z0-9_]*$/.test(name);

/** Reads the lines of a .env file, with the rules of the "dotenv" package. */
export function parseEnv(text: string): { vars: Record<string, string>; bad: string[] } {
  const vars: Record<string, string> = {}, bad: string[] = [];
  const lines = /^[ \t]*(?:#.*|(?:export[ \t]+)?([^\s=#]+)[ \t]*=[ \t]*(?:"((?:\\"|[^"])*)"|'([^']*)'|`([^`]*)`|([^\r\n]*?))[ \t]*(?:[ \t]#[^\r\n]*)?|([^\r\n]*\S[^\r\n]*))$/gm;
  for (const [, name, double, single, tick, bare, other] of text.replace(/\r\n/g, '\n').matchAll(lines)) {
    if (other) bad.push(other.trim());
    else if (name && !validVarName(name)) bad.push(name);
    else if (name) vars[name] = double?.replace(/\\(n|r|")/g, (_, c: string) => (c === 'n' ? '\n' : c === 'r' ? '\r' : c)) ?? single ?? tick ?? bare ?? '';
  }
  return { vars, bad };
}
