import type { ApiError } from '../../../shared/types';
import { num } from './format';
import { deploymentState } from './storage';
import { same } from './tunnel';
import type { PagesDeployment } from './types';
import type { Binding, Source } from './worker';

export interface Share {
  version_id: string;
  percentage: number;
}

/** Which versions get how much traffic. The newest deployment is the one that is live. */
export interface Deployment {
  id: string;
  created_on: string;
  source: string;
  author_email?: string;
  annotations?: Record<string, string>;
  versions: Share[];
}

export interface Version {
  id: string;
  number?: number;
  created_on?: string;
  source?: string;
  author?: string;
  message?: string;
  tag?: string;
  /** Its own public address. */
  url?: string;
}

/* ---------- Versions ---------- */

/** From GET …/scripts/{name}/versions. */
export interface ScriptVersion {
  id: string;
  number?: number;
  metadata?: { author_email?: string; created_on?: string; source?: string };
  annotations?: Record<string, string>;
}

/** From GET …/workers/{name}/versions, which knows more. */
export interface WorkerVersion {
  id: string;
  number?: number;
  created_on?: string;
  source?: string;
  author_email?: string;
  annotations?: Record<string, string>;
  urls?: string[];
}

const address = (urls?: string[]) => urls?.[0] && (urls[0].startsWith('https://') ? urls[0] : `https://${urls[0]}`);

/** The versions that can be deployed, the newest first, with what the second list says about them. */
export function versionsOf(deployable: ScriptVersion[], details: WorkerVersion[]): Version[] {
  const known = new Map(details.map((v) => [v.id, v]));
  return deployable.map((v) => {
    const more = known.get(v.id);
    const notes = { ...v.annotations, ...more?.annotations };
    return {
      id: v.id, number: v.number ?? more?.number, created_on: v.metadata?.created_on ?? more?.created_on, source: v.metadata?.source ?? more?.source, author: v.metadata?.author_email ?? more?.author_email,
      message: notes['workers/message'] || undefined, tag: notes['workers/tag'] || undefined, url: address(more?.urls),
    };
  }).sort((a, b) => (b.number ?? 0) - (a.number ?? 0) || (b.created_on ?? '').localeCompare(a.created_on ?? ''));
}

/** How a version is called in a sentence. */
export const versionName = (id: string, versions: Version[]) => {
  const n = versions.find((v) => v.id === id)?.number;
  return `version ${n ?? id.slice(0, 8)}`;
};
export const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/* ---------- Sharing the traffic ---------- */

/** Cloudflare takes 0.01 to 100. */
export function shareProblem(text: string): string | null {
  const n = Number(text);
  if (!text.trim() || !Number.isFinite(n) || n < 0.01 || n > 100) return 'Enter a share from 0.01 to 100.';
  if (!/^\d*\.?\d{0,2}$/.test(text.trim())) return 'Use at most two decimals.';
  return null;
}

/** Together always exactly 100, without the small errors of a computer's decimals. */
export const restOf = (percentage: number) => (10_000 - Math.round(percentage * 100)) / 100;

/** The versions of the next deployment. Versions that run already keep their order: then a raised share does not move Durable Objects back and forth. */
export function split(live: Share[], version: string, percentage: number, rest?: string): Share[] {
  const next: Share[] = [{ version_id: version, percentage }];
  if (percentage < 100) {
    if (!rest || rest === version) throw new Error('Choose another version for the rest of the traffic.');
    next.push({ version_id: rest, percentage: restOf(percentage) });
  }
  const running = live.flatMap((l) => next.filter((s) => s.version_id === l.version_id));
  return [...running, ...next.filter((s) => !running.includes(s))];
}

/** Which of two running versions is on its way in, and which one was there before. */
export function rollout(deployments: Deployment[], versions: Version[]): { to: string; from: string } | null {
  const live = deployments[0]?.versions ?? [];
  if (live.length !== 2) return null;
  const [a, b] = live.map((s) => s.version_id);
  const number = (id: string) => versions.find((v) => v.id === id)?.number;
  for (const { versions: earlier } of deployments.slice(1)) {
    const had = [a, b].filter((id) => earlier.some((s) => s.version_id === id));
    if (had.length === 1) return { from: had[0], to: had[0] === a ? b : a };
    if (!had.length) break;
  }
  const [x, y] = [number(a), number(b)];
  if (x === undefined || y === undefined) return null;
  return x > y ? { to: a, from: b } : { to: b, from: a };
}

const STEPS = [1, 10, 25, 50, 75];
/** The next larger share of a gradual release. Nothing after the last step: then it can only be finished. */
export const nextStep = (percentage: number) => STEPS.find((s) => s > percentage) ?? null;

/** What a deployment does, in one sentence. */
export function trafficText(shares: Share[], versions: Version[]): string {
  const [a, b] = [...shares].sort((x, y) => y.percentage - x.percentage);
  if (!b) return `All requests run ${versionName(a.version_id, versions)}.`;
  return `${a.percentage}% of all requests run ${versionName(a.version_id, versions)}, and ${b.percentage}% run ${versionName(b.version_id, versions)}.`;
}

/** The names of secrets that have another value now than in an older version, if that is why Cloudflare refused it. */
export function changedSecrets(errors: ApiError[]): string[] | null {
  const error = errors.find((e) => e.code === 10220);
  if (!error) return null;
  return (/secrets have changed:\s*([^\n]+)/i.exec(error.message)?.[1] ?? '').split(',').map((s) => s.trim().replace(/\.$/, '')).filter(Boolean);
}

export interface Figures {
  requests: number;
  errors: number;
}

const VERSION_ID = /^[0-9a-f-]{32,36}$/i;

/** Requests of each version. Null if the answer does not name versions in the way this app expects. Only others can be named: then the ones asked for had no requests. */
export function versionFigures(rows: { dimensions?: { scriptVersion?: unknown }; sum?: Partial<Figures> }[], ids: string[]): Record<string, Figures> | null {
  if (rows.length && !rows.some((r) => VERSION_ID.test(String(r.dimensions?.scriptVersion)))) return null;
  return Object.fromEntries(ids.map((id) => {
    const own = rows.filter((r) => r.dimensions?.scriptVersion === id);
    const sum = (key: keyof Figures) => own.reduce((n, r) => n + (r.sum?.[key] ?? 0), 0);
    return [id, { requests: sum('requests'), errors: sum('errors') }];
  }));
}

/* ---------- Code of a version ---------- */

export interface VersionModule {
  name: string;
  content_type: string;
  content_base64: string;
}

/** From GET …/workers/{name}/versions/{id}?include=modules. */
export interface VersionDetail extends WorkerVersion {
  main_module?: string;
  modules?: VersionModule[];
  bindings?: Binding[];
  assets?: { config?: object } | null;
  cache_options?: object | null;
  compatibility_date?: string;
  compatibility_flags?: string[];
  containers?: object[] | null;
  exports?: object | null;
  limits?: unknown;
  placement?: unknown;
}

export function encodeText(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let binary = '';
  // In parts, because a call takes a limited number of arguments.
  for (let i = 0; i < bytes.length; i += 8192) binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(binary);
}

function readText(base64: string): string | undefined {
  try {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(Uint8Array.from(atob(base64), (c) => c.charCodeAt(0)));
  } catch {
    return undefined;
  }
}

/** The text of a file to look at. Undefined for a file that is not text, or that is data by its type. */
export const decodeText = ({ content_type, content_base64 }: Pick<VersionModule, 'content_type' | 'content_base64'>) => (/wasm|octet-stream/.test(content_type) ? undefined : readText(content_base64));

const isMap = (type: string, name: string) => type.startsWith('application/source-map') || /\.map$/i.test(name);
/** Rules for static files. They travel with the code but are not part of it. */
const isRules = (name: string) => name === '_headers' || name === '_redirects';

/** Whether a version has the same code. Source maps and the rules for static files are left out, because the editor may not have them. */
export function hasCode(version: VersionDetail, source: Source): boolean {
  const theirs = (version.modules ?? []).filter((m) => !isMap(m.content_type, m.name) && !isRules(m.name));
  const mine = source.modules.filter((m) => !isMap(m.type, m.name) && !isRules(m.name));
  return theirs.length === mine.length && mine.every((m) => {
    const other = theirs.find((t) => t.name === m.name);
    // The editor has a text for everything that can be read as text, whatever its type says.
    return !!other && readText(other.content_base64) === m.text;
  });
}

const TAG_BYTES = 100, MESSAGE_LENGTH = 1000;
export function noteProblem(message: string, tag: string): string | null {
  const size = (text: string) => new TextEncoder().encode(text.trim()).length;
  if (size(message) > MESSAGE_LENGTH) return `The message is too long. Cloudflare keeps ${num(MESSAGE_LENGTH)} letters.`;
  if (size(tag) > TAG_BYTES) return `The tag is too long. Use at most ${TAG_BYTES} letters.`;
  return null;
}

/**
 * The change that makes a new version out of the newest one, for PATCH …/versions/latest. Whatever is not named here stays: variables, secrets, bindings, static files, limits.
 * The list of modules is replaced as a whole, so every file that should stay is in it.
 */
export function versionPatch(latest: VersionDetail, source: Source, edits: Record<string, string>, note: { message: string; tag: string }) {
  const old = latest.modules ?? [];
  const sameStart = hasCode(latest, source);
  const mine = source.modules.map((m): VersionModule => {
    const before = old.find((o) => o.name === m.name);
    const text = edits[m.name] ?? m.text;
    // What was not touched goes back byte by byte.
    if (before && decodeText(before) === text) return before;
    if (text !== undefined) return { name: m.name, content_type: before?.content_type ?? m.type, content_base64: encodeText(text) };
    if (!before) throw new Error(`The newest version does not have the file ${m.name}, which is not text, so nothing was saved. Use Wrangler for this Worker.`);
    return before;
  });
  const others = old.filter((o) => !source.modules.some((m) => m.name === o.name) && (isRules(o.name) || (sameStart && isMap(o.content_type, o.name))));
  // A map describes the code before the change, so it would point to wrong lines.
  const modules = [...mine, ...others].filter((m) => !(isMap(m.content_type, m.name) && Object.keys(edits).some((file) => m.name === `${file}.map`)));
  const tag = note.tag.trim();
  // Notes of the newest version would be taken over as well.
  const annotations: Record<string, string | null> = { 'workers/message': note.message.trim() || 'Saved with Slopflare' };
  if (tag || latest.annotations?.['workers/tag']) annotations['workers/tag'] = tag || null;
  return {
    modules,
    ...(source.entry && source.entry !== latest.main_module ? { main_module: source.entry } : {}),
    annotations,
  };
}

/** What differs between two versions besides the code. */
export function settingsChanges(from: VersionDetail, to: VersionDetail): string[] {
  const out: string[] = [];
  if (from.compatibility_date !== to.compatibility_date) out.push(`Compatibility date: ${from.compatibility_date ?? 'none'} to ${to.compatibility_date ?? 'none'}`);
  const missing = (a: string[] = [], b: string[] = []) => a.filter((x) => !b.includes(x));
  for (const flag of missing(to.compatibility_flags, from.compatibility_flags)) out.push(`Compatibility flag ${flag} added`);
  for (const flag of missing(from.compatibility_flags, to.compatibility_flags)) out.push(`Compatibility flag ${flag} removed`);
  const names = [...new Set([...(from.bindings ?? []), ...(to.bindings ?? [])].map((b) => b.name))].sort();
  for (const name of names) {
    const [a, b] = [from, to].map((v) => v.bindings?.find((x) => x.name === name));
    if (!a || !b) out.push(`${name} ${a ? 'removed' : 'added'}`);
    else if (!same(a, b)) out.push(`${name} changed`);
  }
  if (!same(from.placement ?? {}, to.placement ?? {})) out.push('Placement changed');
  if (!same(from.limits ?? {}, to.limits ?? {})) out.push('Limits changed');
  if (!from.assets !== !to.assets) out.push(to.assets ? 'Static files added' : 'Static files removed');
  else if (!same(from.assets?.config ?? {}, to.assets?.config ?? {})) out.push('Handling of static files changed');
  if (!same(from.cache_options ?? { enabled: false }, to.cache_options ?? { enabled: false })) out.push('Cache settings changed');
  if (!same(from.containers ?? [], to.containers ?? [])) out.push('Containers changed');
  if (!same(from.exports ?? {}, to.exports ?? {})) out.push('Exported classes and entrypoints changed');
  return out;
}

/* ---------- Changed lines ---------- */

export interface Line {
  kind: 'same' | 'old' | 'new';
  text: string;
  /** Line numbers before and after. */
  from?: number;
  to?: number;
}

/** More differences than this are not worth the time to find the shortest list. */
const EFFORT = 1200;
const LONG = 300;

/** The shortest way from one list of lines to the other (Myers), or null if there are too many differences. */
function edits(a: number[], b: number[]): Line['kind'][] | null {
  /** How far each step got on every diagonal. Diagonal k of step d has the index k + d + 1. */
  const trace: Int32Array[] = [];
  for (let d = 0; d <= Math.min(EFFORT, a.length + b.length); d++) {
    const before = trace[d - 1], now = new Int32Array(2 * d + 3);
    for (let k = -d; k <= d; k += 2) {
      let x = d === 0 ? 0 : goesDown(before, k, d) ? before[k + 1 + d] : before[k - 1 + d] + 1;
      while (x < a.length && x - k < b.length && a[x] === b[x - k]) x++;
      now[k + d + 1] = x;
      if (x < a.length || x - k < b.length) continue;
      const out: Line['kind'][] = [];
      for (let step = d, at = k; step > 0; step--) {
        const down = goesDown(trace[step - 1], at, step);
        at += down ? 1 : -1;
        const start = trace[step - 1][at + step];
        while (x > start + (down ? 0 : 1)) { out.push('same'); x--; }
        out.push(down ? 'new' : 'old');
        x = start;
      }
      while (x-- > 0) out.push('same');
      return out.reverse();
    }
    trace.push(now);
  }
  return null;
}

/** Whether step d reaches diagonal k with a new line, and not with one that is gone. */
const goesDown = (before: Int32Array, k: number, d: number) => k === -d || (k !== d && before[k - 1 + d] < before[k + 1 + d]);

/** Built code often is one very long line, so only the part around the first difference is shown. */
function crop(old: Line, now: Line) {
  if (old.text.length <= LONG && now.text.length <= LONG) return;
  let at = 0;
  while (at < old.text.length && old.text[at] === now.text[at]) at++;
  const start = Math.max(0, at - 60);
  for (const line of [old, now]) line.text = `${start ? '…' : ''}${line.text.slice(start, start + LONG)}${line.text.length > start + LONG ? '…' : ''}`;
}

/** The changed lines with some lines around them. Every group is a different place in the file. */
export function changedLines(before: string, after: string, around = 2): Line[][] {
  const [a, b] = [before, after].map((text) => text.split(/\r\n?|\n/));
  let head = 0, tail = 0;
  while (head < a.length && head < b.length && a[head] === b[head]) head++;
  while (tail < a.length - head && tail < b.length - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail++;
  const [midA, midB] = [a.slice(head, a.length - tail), b.slice(head, b.length - tail)];
  if (!midA.length && !midB.length) return [];
  const ids = new Map<string, number>();
  const number = (line: string) => ids.get(line) ?? (ids.set(line, ids.size), ids.size - 1);
  const steps = edits(midA.map(number), midB.map(number)) ?? [...midA.map(() => 'old' as const), ...midB.map(() => 'new' as const)];

  const lines: Line[] = [];
  let from = Math.max(0, head - around), to = from;
  const add = (kind: Line['kind']) => lines.push({ kind, text: kind === 'new' ? b[to] : a[from], ...(kind === 'new' ? {} : { from: ++from }), ...(kind === 'old' ? {} : { to: ++to }) });
  while (from < head) add('same');
  for (const step of steps) add(step);
  for (let i = 0; i < Math.min(around, tail); i++) add('same');

  const near = lines.map((_, i) => lines.slice(Math.max(0, i - around), i + around + 1).some((l) => l.kind !== 'same'));
  const groups: Line[][] = [];
  lines.forEach((line, i) => {
    if (near[i]) near[i - 1] ? groups.at(-1)!.push(line) : groups.push([line]);
  });
  for (const group of groups) {
    const [old, now] = [group.filter((l) => l.kind === 'old'), group.filter((l) => l.kind === 'new')];
    old.forEach((line, i) => crop(line, now[i] ?? { kind: 'new', text: '' }));
    now.slice(old.length).forEach((line) => crop({ kind: 'old', text: '' }, line));
    for (const line of group) if (line.kind === 'same' && line.text.length > LONG) line.text = `${line.text.slice(0, LONG)}…`;
  }
  return groups;
}

export interface FileChange {
  name: string;
  state: 'new' | 'removed' | 'changed';
  /** Undefined if the file is not text. */
  groups?: Line[][];
}

/** The files that differ between two versions. Source maps change with every build and say nothing to a reader. */
export function changedFiles(from: VersionModule[], to: VersionModule[]): FileChange[] {
  const names = [...new Set([...to, ...from].filter((m) => !isMap(m.content_type, m.name)).map((m) => m.name))];
  return names.flatMap((name): FileChange[] => {
    const [a, b] = [from, to].map((list) => list.find((m) => m.name === name));
    if (a && b && a.content_base64 === b.content_base64) return [];
    const [before, after] = [a, b].map((m) => m && decodeText(m));
    const text = (!a || before !== undefined) && (!b || after !== undefined);
    return [{ name, state: !a ? 'new' : !b ? 'removed' : 'changed', groups: text ? changedLines(before ?? '', after ?? '') : undefined }];
  });
}

/* ---------- Old deployments of Pages ---------- */

/** Deployments that are neither live nor the newest of their branch. The newest working one stays as well, because the address of the branch shows it. */
export function oldDeployments(list: PagesDeployment[], live?: string): PagesDeployment[] {
  const newest = new Set<string>(), working = new Set<string>();
  return [...list].sort((a, b) => b.created_on.localeCompare(a.created_on)).filter((d) => {
    const branch = `${d.environment} ${d.deployment_trigger?.metadata?.branch ?? ''}`, state = deploymentState(d);
    const first = !newest.has(branch), firstWorking = state === 'success' && !working.has(branch);
    newest.add(branch);
    if (state === 'success') working.add(branch);
    return d.id !== live && !first && !firstWorking && !['queued', 'building'].includes(state);
  });
}
