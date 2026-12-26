/** What a person sets for a Worker: runtime, build settings, previews and a whole .env file. */
import { FLAGS } from '../data/compat-flags';
import { num } from './format';
import { parseEnv, validVarName } from './storage';
import { same } from './tunnel';
import { isSecret, isVariable, type Binding } from './worker';

/** The filled lines of a text field, without repeated ones. A comma can be a part of a path. */
export const splitLines = (text: string) => [...new Set(text.split('\n').map((line) => line.trim()).filter(Boolean))];

/* ---------- Compatibility ---------- */

/** What Cloudflare uses for a Worker without a date. */
export const OLDEST = '2021-11-02';
/** From this date, Node.js works without a flag. */
const NODE_BY_DATE = '2026-08-04';
/** Names that say something about others and have no line of their own in Cloudflare’s list. */
const RELATED = ['nodejs_compat_v2', 'no_nodejs_compat_v2'];

export interface Flag {
  name: string;
  about: string;
}
export interface Compatibility {
  date: string;
  flags: string[];
}

const byName = new Map(FLAGS.flatMap(([name, , off, about]) => [[name, about], ...(off ? [[off, `Turns off: ${about}`]] : [])] as [string, string][]));
/** All names that a flag can have, for the suggestions. */
export const FLAG_NAMES = [...byName.keys(), ...RELATED].sort();
export const aboutFlag = (name: string) => byName.get(name);

/** What is on for a Worker with this date and these flags. */
const active = ({ date, flags }: Compatibility) => new Set(FLAGS.filter(([name, since, off]) => flags.includes(name) || (since && since <= (date || OLDEST) && !flags.includes(off))).map(([name]) => name));

/** How the runtime behaves differently afterwards. */
export function compatibilityChanges(before: Compatibility, after: Compatibility): { on: Flag[]; off: Flag[] } {
  const [was, will] = [active(before), active(after)];
  const pick = (from: Set<string>, not: Set<string>) => FLAGS.filter(([name]) => from.has(name) && !not.has(name)).map(([name, , , about]) => ({ name, about }));
  return { on: pick(will, was), off: pick(was, will) };
}

/** Why Cloudflare would refuse this, or null. */
export function compatibilityProblem({ date, flags }: Compatibility, today = new Date().toISOString().slice(0, 10)): string | null {
  if (!/^\d{4}-\d\d-\d\d$/.test(date)) return 'Choose a date.';
  if (date > today) return 'The date cannot be in the future.';
  if (date < OLDEST) return `The oldest date is ${OLDEST}.`;
  const pair = [...FLAGS.map(([name, , off]) => [name, off]), ['nodejs_compat_v2', 'no_nodejs_compat_v2']].find(([name, off]) => off && flags.includes(name) && flags.includes(off));
  return pair ? `${pair[0]} and ${pair[1]} contradict each other. Remove one of them.` : null;
}

export const flagNameOk = (name: string) => /^[a-z][a-z0-9_]*$/i.test(name);

/** What is worth knowing about a flag, or null. */
export function flagNote(name: string, date: string): string | null {
  if (RELATED.includes(name)) return date >= NODE_BY_DATE && name === 'nodejs_compat_v2' ? 'Not needed. It is on from this date.' : 'Decides which version of the Node.js support is used';
  if (!byName.has(name)) return 'Slopflare does not know this flag. Cloudflare refuses a name that does not exist.';
  const since = FLAGS.find(([n]) => n === name)?.[1];
  return since && since <= date ? 'Not needed. It is on from this date.' : null;
}

/* ---------- Limits ---------- */

export interface Limits {
  cpu_ms?: number;
  subrequests?: number;
  [key: string]: unknown;
}
export const MAX_CPU = 300_000;
export const MAX_SUBREQUESTS = 10_000_000;

/** “30 seconds” or “50 ms”. */
export const cpuText = (ms: number) => (ms >= 1000 ? `${num(ms / 1000)} ${ms === 1000 ? 'second' : 'seconds'}` : `${num(ms)} ms`);

export interface LimitsForm {
  cpu: string;
  subrequests: string;
}
export const limitsForm = (limits?: Limits | null): LimitsForm => ({ cpu: limits?.cpu_ms ? String(limits.cpu_ms) : '', subrequests: limits?.subrequests ? String(limits.subrequests) : '' });
const whole = (text: string, most: number) => /^[1-9]\d*$/.test(text) && Number(text) <= most;
export function limitsProblem({ cpu, subrequests }: LimitsForm): string | null {
  if (cpu && !whole(cpu, MAX_CPU)) return `The CPU time has to be a whole number from 1 to ${num(MAX_CPU)}.`;
  if (subrequests && !whole(subrequests, MAX_SUBREQUESTS)) return `The number of subrequests has to be a whole number from 1 to ${num(MAX_SUBREQUESTS)}.`;
  return null;
}
/** An empty field goes back to the usual limit. Limits that the form does not know stay. */
export function toLimits({ cpu, subrequests }: LimitsForm, now?: Limits | null): Limits {
  const { cpu_ms: _cpu, subrequests: _subrequests, ...rest } = now ?? {};
  return { ...rest, ...(cpu ? { cpu_ms: Number(cpu) } : {}), ...(subrequests ? { subrequests: Number(subrequests) } : {}) };
}

/* ---------- Placement ---------- */

interface Near {
  region?: string;
  hostname?: string;
  host?: string;
}
export interface Placement extends Near {
  mode?: string;
  target?: Near[];
  /** Only in answers. */
  status?: string;
  last_analyzed_at?: string;
}

export type PlacementKind = 'default' | 'smart' | 'region' | 'hostname' | 'host';
export interface PlacementForm {
  kind: PlacementKind;
  value: string;
}

export function placementForm(p?: Placement | null): PlacementForm {
  const near = [p ?? {}, ...(p?.target ?? [])].find((n) => n.region ?? n.hostname ?? n.host);
  if (near) return near.region ? { kind: 'region', value: near.region } : near.hostname ? { kind: 'hostname', value: near.hostname } : { kind: 'host', value: near.host! };
  return { kind: p?.mode === 'smart' ? 'smart' : 'default', value: '' };
}
/** An empty object is how Cloudflare is told to forget a placement. */
export const toPlacement = ({ kind, value }: PlacementForm): Placement => (kind === 'default' ? {} : kind === 'smart' ? { mode: 'smart' } : { [kind]: value });
export function placementProblem({ kind, value }: PlacementForm): string | null {
  if (kind === 'region') return value ? null : '';
  if (kind === 'hostname') return !value ? '' : /^([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z0-9-]+$/i.test(value) ? null : 'Enter a hostname without https:// and without a path, such as api.example.com.';
  if (kind === 'host') return !value ? '' : /^[a-z0-9]([a-z0-9.-]*[a-z0-9])?:\d{1,5}$/i.test(value) ? null : 'Enter an address with a port, such as db.example.com:5432.';
  return null;
}
export function placementText(p?: Placement | null): string {
  const { kind, value } = placementForm(p);
  if (kind === 'default') return 'Near the visitor';
  return kind === 'smart' ? 'Smart' : kind === 'region' ? `Near ${regionName(value)}` : `Near ${value}`;
}
const CLOUDS: Record<string, string> = { aws: 'Amazon', gcp: 'Google', azure: 'Azure' };
export const cloudName = (id: string) => CLOUDS[id] ?? id;
/** “Amazon us-east-1” for “aws:us-east-1”. */
export const regionName = (id: string) => (id.includes(':') ? `${cloudName(id.slice(0, id.indexOf(':')))} ${id.slice(id.indexOf(':') + 1)}` : id);
/** What Smart Placement decided, in words. */
export const SMART: Record<string, string> = { SUCCESS: 'Cloudflare has found the best place', UNSUPPORTED_APPLICATION: 'Cloudflare found no better place, so it runs near the visitor', INSUFFICIENT_INVOCATIONS: 'There are not enough requests yet to find a better place' };

/* ---------- Saving the runtime ---------- */

export interface Runtime {
  compatibility_date?: string;
  compatibility_flags?: string[];
  limits?: Limits | null;
  placement?: Placement | null;
}

const shape: { [K in keyof Runtime]-?: (value: Runtime[K]) => unknown } = {
  compatibility_date: (v) => v || '',
  compatibility_flags: (v) => [...(v ?? [])].sort(),
  limits: (v) => limitsForm(v),
  placement: (v) => placementForm(v),
};
const NAMES: Record<keyof Runtime, string> = { compatibility_date: 'The compatibility date', compatibility_flags: 'The compatibility flags', limits: 'The limits', placement: 'The placement' };
const differs = (key: keyof Runtime, a: Runtime | undefined, b: Runtime | undefined) => !same((shape[key] as (v: unknown) => unknown)(a?.[key]), (shape[key] as (v: unknown) => unknown)(b?.[key]));
const verb = (key: keyof Runtime) => (key === 'limits' || key === 'compatibility_flags' ? 'were' : 'was');

/** Why saving would undo something that was changed elsewhere, or null. Only what is about to change counts. */
export function runtimeChangedElsewhere(change: Runtime, seen: Runtime | undefined, now: Runtime): string | null {
  const key = (Object.keys(change) as (keyof Runtime)[]).find((k) => differs(k, seen, now));
  return key ? `${NAMES[key]} ${verb(key)} changed elsewhere after you opened this, so nothing was saved. Close this window and open it again, so that the other change is not lost.` : null;
}
/** What Cloudflare took without an error, but did not change. */
export function runtimeIgnored(change: Runtime, after: Runtime): string | null {
  const key = (Object.keys(change) as (keyof Runtime)[]).find((k) => differs(k, change, after));
  return key ? `Cloudflare did not change this: ${NAMES[key].toLowerCase()} ${verb(key)} kept as before. Try it in the Cloudflare dashboard.` : null;
}

/* ---------- A whole .env file ---------- */

export type EnvKind = 'secret' | 'text';
export interface EnvLine {
  name: string;
  value: string;
  kind: EnvKind;
  /** The variable or secret that is replaced. */
  old?: Binding;
  /** The readable variable has this value already. */
  same?: boolean;
  problem?: string;
}

/** Cloudflare's limit for one variable. */
const MAX_VALUE = 5 * 1024;
const size = (text: string) => new TextEncoder().encode(text).length;

/** What each line of the file would do. A variable stays readable, and everything else is a secret, unless `chosen` says otherwise. */
export function envLines(text: string, chosen: ReadonlyMap<string, EnvLine['kind']>, bindings: Binding[]): { lines: EnvLine[]; bad: string[] } {
  const { vars, bad } = parseEnv(text);
  const found = Object.entries(vars).map(([name, value]): EnvLine => {
    const old = bindings.find((b) => b.name === name), kind = chosen.get(name) ?? (old && isVariable(old) && !isSecret(old) ? 'text' : 'secret');
    const problem = old && !isVariable(old) ? 'A binding has this name'
      : old && kind === 'text' && isSecret(old) ? 'It is a secret now. Delete it first to make it readable'
      : old && kind === 'secret' && !isSecret(old) ? 'It is a readable variable now. Delete it first to make it a secret'
      : old?.type === 'json' ? 'It holds JSON now, and a file can only hold text. Change it by itself'
      : old?.type === 'secret_key' ? 'It is a key for cryptography, which cannot be replaced here'
      : kind === 'secret' && !value ? 'A secret needs a value'
      : size(value) > MAX_VALUE ? 'The value is longer than 5 KB' : undefined;
    const unchanged = kind === 'text' && old?.type === 'plain_text' && old.text === value;
    return { name, value, kind, ...(old ? { old } : {}), ...(unchanged ? { same: true } : {}), ...(problem ? { problem } : {}) };
  });
  return { lines: found, bad };
}

/** The body for PATCH …/secrets-bulk. Secrets that it does not name stay. */
export const secretsBody = (found: EnvLine[]) => ({ secrets: Object.fromEntries(found.filter((l) => l.kind === 'secret').map(({ name, value }) => [name, { type: 'secret_text', name, text: value }])) });
export const textBindings = (found: EnvLine[]): Binding[] => found.filter((l) => l.kind === 'text' && !l.same).map(({ name, value }) => ({ type: 'plain_text', name, text: value }));

/* ---------- Builds from Git ---------- */

export interface BuildVar {
  is_secret: boolean;
  value: string | null;
  created_on?: string;
}
export interface BuildSettings {
  build_command?: string | null;
  deploy_command?: string | null;
  root_directory?: string | null;
  path_includes?: string[] | null;
  path_excludes?: string[] | null;
  build_caching_enabled?: boolean | null;
  build_token_uuid?: string | null;
  environment_variables?: Record<string, BuildVar> | null;
  /** Only while a Worker still has the previews of earlier days. */
  proposed_deploy_command?: string | null;
}
export interface BuildConfig {
  git_repository?: { branch?: string; provider_account_name?: string; provider_type?: string; repo_name?: string } | null;
  production_settings?: BuildSettings | null;
  previews_base_config?: BuildSettings | null;
  previews_enabled?: boolean;
}
export type BuildEnv = 'production' | 'previews';
export const settingsOf = (config: BuildConfig | undefined, env: BuildEnv) => (env === 'production' ? config?.production_settings : config?.previews_base_config) ?? undefined;
export const PROVIDERS: Record<string, string> = { github: 'GitHub', gitlab: 'GitLab', gitlab_internal: 'GitLab', origin: 'Cloudflare' };
export const DEPLOYS: Record<BuildEnv, string> = { production: 'npx wrangler deploy', previews: 'npx wrangler preview' };

export interface BuildForm {
  branch: string;
  build: string;
  deploy: string;
  root: string;
  includes: string;
  excludes: string;
  cache: boolean;
  token: string;
}
export function buildForm(config: BuildConfig | undefined, env: BuildEnv): BuildForm {
  const s = settingsOf(config, env);
  return {
    branch: config?.git_repository?.branch ?? '', build: s?.build_command ?? '', deploy: s?.deploy_command ?? DEPLOYS[env], root: s?.root_directory ?? '',
    includes: (s?.path_includes ?? ['*']).join('\n'), excludes: (s?.path_excludes ?? []).join('\n'), cache: s?.build_caching_enabled ?? false, token: s?.build_token_uuid ?? '',
  };
}
const FIELDS: [keyof BuildForm, (form: BuildForm) => Partial<BuildSettings>][] = [
  ['build', (f) => ({ build_command: f.build.trim() })], ['deploy', (f) => ({ deploy_command: f.deploy.trim() })], ['root', (f) => ({ root_directory: f.root.trim() })],
  // Without any path, nothing would ever be built.
  ['includes', (f) => ({ path_includes: splitLines(f.includes).length ? splitLines(f.includes) : ['*'] })],
  ['excludes', (f) => ({ path_excludes: splitLines(f.excludes) })], ['cache', (f) => ({ build_caching_enabled: f.cache })], ['token', (f) => ({ build_token_uuid: f.token })],
];
/** Spaces and empty lines are no change. */
const plain = (value: string | boolean) => (typeof value === 'string' ? splitLines(value).join('\n') : value);
const touched = (before: BuildForm, after: BuildForm) => (Object.keys(before) as (keyof BuildForm)[]).filter((k) => plain(before[k]) !== plain(after[k]));
export const buildChanged = (before: BuildForm, after: BuildForm) => touched(before, after).length > 0;
export const buildProblem = (form: BuildForm) => (!form.branch.trim() ? 'Enter the production branch.' : !form.deploy.trim() ? 'Enter the command that deploys the Worker.' : null);

/**
 * The body for PATCH …/builds/workers/{tag}: only what was changed, on top of what Cloudflare has now.
 * Throws if one of these was changed elsewhere.
 */
export function buildSettingsPatch(now: BuildConfig, env: BuildEnv, before: BuildForm, after: BuildForm) {
  const keys = touched(before, after), current = buildForm(now, env);
  const moved = touched(before, current).filter((k) => keys.includes(k));
  if (moved.length) throw new Error('These settings were changed elsewhere in the meantime, so nothing was saved. Close this window to see the new ones.');
  const settings = Object.assign({}, ...FIELDS.filter(([k]) => keys.includes(k)).map(([, write]) => write(after)));
  return {
    ...(keys.includes('branch') ? { git_repository: { branch: after.branch.trim() } } : {}),
    ...(Object.keys(settings).length ? { [env === 'production' ? 'production_settings' : 'previews_base_config']: settings } : {}),
  };
}

/** Turning previews on needs settings for them. Without any, they build like production and upload a preview. */
export function previewsPatch(config: BuildConfig, on: boolean) {
  if (!on || config.previews_base_config) return { previews_enabled: on };
  const { build_command, root_directory, build_token_uuid, build_caching_enabled } = config.production_settings ?? {};
  const given = Object.fromEntries(Object.entries({ build_command, root_directory, build_token_uuid, build_caching_enabled }).filter(([, v]) => v !== null && v !== undefined));
  return { previews_enabled: true, previews_base_config: { ...given, deploy_command: DEPLOYS.previews, path_includes: ['*'] } };
}

export const MAX_BUILD_VARS = 64;
export function buildVarProblem(name: string, value: string, secret: boolean, taken: string[]): string | null {
  if (!name) return '';
  if (!validVarName(name)) return 'Use letters, numbers and underscores, and do not start with a number.';
  if (taken.includes(name)) return `${name} already exists.`;
  if (secret && !value) return '';
  return value.length > 5000 ? 'A value can have at most 5,000 characters.' : null;
}

export interface DeployHook {
  deploy_hook_uuid: string;
  deploy_hook_name: string;
  branch: string;
  created_on?: string;
  latest_build?: { created_on?: string } | null;
}
/** Whoever knows this address can start a build, so it is a secret. */
export const hookAddress = (id: string) => `https://api.cloudflare.com/client/v4/workers/builds/deploy_hooks/${encodeURIComponent(id)}`;

/* ---------- Previews ---------- */

export interface Preview {
  id: string;
  name: string;
  slug?: string;
  urls?: string[] | null;
  created_on: string;
  deployed_on?: string | null;
}
export interface PreviewBuild {
  preview_id: string;
  branch?: string;
  auto_build?: boolean;
  auto_delete?: boolean;
}
/** Each preview with the branch that builds it. The ones from a terminal have none. */
export const withBranches = (previews: Preview[], builds: PreviewBuild[]) => previews.map((p) => ({ ...p, git: builds.find((b) => b.preview_id === p.id) }));

/* ---------- Routes ---------- */

/** The hostname of a route, without the * at its start. */
export const routeHost = (pattern: string) => pattern.trim().toLowerCase().replace(/^https?:\/\//, '').split('/')[0].replace(/^\*\.?/, '');
export function routeProblem(pattern: string, zone: string): string | null {
  const text = pattern.trim().toLowerCase(), bare = text.replace(/^https?:\/\//, '');
  if (!text) return '';
  if (/\s/.test(text)) return 'An address cannot contain spaces.';
  if (/[?#]/.test(text)) return 'A route cannot contain a ? or #. It always applies with every query.';
  const host = bare.split('/')[0], name = routeHost(bare);
  if (name !== zone && !name.endsWith(`.${zone}`)) return `The address has to belong to ${zone}.`;
  if (host.slice(1).includes('*')) return 'In the hostname, a * can only stand at the start.';
  if (bare.slice(host.length, -1).includes('*')) return 'After the hostname, a * can only stand at the end.';
  return null;
}
/** “Every address of shop.example.com” or “Only this one address”: what a route takes over. */
export function routeReach(pattern: string): string {
  // Capitals count in a path, but not in a hostname.
  const bare = pattern.trim().replace(/^https?:\/\//i, ''), host = bare.split('/')[0].toLowerCase(), name = routeHost(bare), path = bare.slice(host.length);
  const where = host.startsWith('*.') ? `every subdomain of ${name}` : host.startsWith('*') ? `${name} and all its subdomains` : host;
  if (!path || path === '/') return `Only the start page of ${where}. Add /* for all pages.`;
  if (path === '/*') return `Every page of ${where}`;
  return path.endsWith('*') ? `Everything on ${where} that starts with ${path.slice(0, -1)}` : `Only ${path} on ${where}`;
}

/* ---------- The list ---------- */

export interface WorkerFigures {
  requests: number;
  errors: number;
  p50: number | null;
  p99: number | null;
}
export type SortKey = 'name' | 'requests' | 'errors' | 'p50' | 'p99' | 'changed';
export interface Order {
  key: SortKey;
  down: boolean;
}
/** Names start with A, everything else with the largest. The second click turns it around. */
export const nextOrder = (now: Order, key: SortKey): Order => (now.key === key ? { key, down: !now.down } : { key, down: key !== 'name' });

/** What has no figure stands last, whichever way the list is sorted. */
export function sortWorkers<W extends { id: string; modified_on: string }>(list: W[], { key, down }: Order, figures?: Map<string, WorkerFigures>): W[] {
  const value = (w: W): string | number | null => {
    if (key === 'name') return w.id;
    if (key === 'changed') return w.modified_on;
    const f = figures?.get(w.id);
    if (!f) return key === 'requests' && figures ? 0 : null;
    return key === 'errors' ? (f.requests ? f.errors / f.requests : null) : f[key];
  };
  return [...list].sort((a, b) => {
    const [x, y] = [value(a), value(b)];
    if (x === null || y === null) return x === y ? a.id.localeCompare(b.id) : x === null ? 1 : -1;
    const order = typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y));
    return (down ? -order : order) || a.id.localeCompare(b.id);
  });
}

/** On the free plan, all Workers and Pages Functions together stop at this many requests a day. */
export const FREE_REQUESTS = 100_000;
/** “5 h 12 min” until the count starts again, which is at midnight in UTC. */
export function untilReset(now = Date.now()): string {
  const minutes = Math.ceil((86_400_000 - (now % 86_400_000)) / 60_000);
  return minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
}
