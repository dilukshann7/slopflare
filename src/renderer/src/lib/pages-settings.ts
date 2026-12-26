/** What a person sets for a Pages project, and what its deployments say about themselves. */
import { dateTime } from './format';
import { buildPatch, type PagesConfig, type PagesDetail, type PagesEnv, type PagesSource } from './storage';
import type { PagesDeployment } from './types';
import { cpuText, MAX_CPU, OLDEST, splitLines, type Compatibility } from './worker-settings';

/* ---------- Which branches are built ---------- */

export type PreviewSetting = 'all' | 'none' | 'custom';
export interface BranchForm {
  branch: string;
  /** Whether a push to the production branch goes live by itself. */
  automatic: boolean;
  previews: PreviewSetting;
  includes: string;
  excludes: string;
  paths: string;
  notPaths: string;
  comments: boolean;
}
const joined = (list?: string[] | null) => (list ?? []).join('\n');

export function branchForm(project: PagesDetail): BranchForm {
  const c = project.source?.config ?? {};
  return {
    branch: project.production_branch ?? c.production_branch ?? '', automatic: c.production_deployments_enabled ?? true, previews: (c.preview_deployment_setting as PreviewSetting | undefined) ?? 'all',
    includes: joined(c.preview_branch_includes), excludes: joined(c.preview_branch_excludes), paths: joined(c.path_includes) || '*', notPaths: joined(c.path_excludes), comments: c.pr_comments_enabled ?? true,
  };
}
const tidy = (v: string | boolean) => (typeof v === 'string' ? splitLines(v).join('\n') : v);
const touched = <F extends { [K in keyof F]: string | boolean }>(a: F, b: F) => (Object.keys(a) as (keyof F)[]).filter((k) => tidy(a[k]) !== tidy(b[k]));
export const formChanged = <F extends { [K in keyof F]: string | boolean }>(a: F, b: F) => touched(a, b).length > 0;

const WILD = /^\*?[^*\s]*\*?$/;
/** What is wrong with a list of branches or paths, or null. */
export function patternProblem(text: string): string | null {
  const wrong = splitLines(text).find((line) => !WILD.test(line));
  return wrong ? `“${wrong}” cannot be used. A * can only stand at the start or the end, and there are no spaces.` : null;
}
export function branchProblem(form: BranchForm): string | null {
  if (!form.branch.trim()) return 'Enter the production branch.';
  if (form.previews === 'custom' && !splitLines(form.includes).length) return 'Name at least one branch that is built, or turn previews off.';
  return [form.includes, form.excludes, form.paths, form.notPaths].map(patternProblem).find(Boolean) ?? null;
}

const fits = (rule: string, name: string) => (rule === '*' ? true : rule.startsWith('*') && rule.endsWith('*') ? name.includes(rule.slice(1, -1)) : rule.startsWith('*') ? name.endsWith(rule.slice(1)) : rule.endsWith('*') ? name.startsWith(rule.slice(0, -1)) : rule === name);
/** What a push to this branch does, in words. Excluded branches count first. */
export function pushDoes(form: BranchForm, name: string): string {
  if (name === form.branch.trim()) return form.automatic ? 'It is built and goes live.' : 'Nothing is built. You deploy it by hand.';
  if (form.previews === 'none') return 'Nothing is built.';
  if (form.previews === 'all') return 'It is built as a preview.';
  if (splitLines(form.excludes).some((r) => fits(r, name))) return 'Nothing is built, because the branch is excluded.';
  return splitLines(form.includes).some((r) => fits(r, name)) ? 'It is built as a preview.' : 'Nothing is built, because no rule names the branch.';
}

const MOVED = 'These settings were changed elsewhere in the meantime, so nothing was saved. Close this window to see the new ones.';

/** The whole source configuration with the changes, so that nothing is lost whether or not Cloudflare merges it. */
export function branchPatch(now: PagesDetail, before: BranchForm, after: BranchForm) {
  const keys = touched(before, after), current = branchForm(now);
  if (touched(before, current).some((k) => keys.includes(k))) throw new Error(MOVED);
  const next: BranchForm = { ...current, ...Object.fromEntries(keys.map((k) => [k, after[k]])) };
  // An older switch for the same thing, which could contradict the newer ones.
  const { deployments_enabled: _old, ...kept } = now.source!.config;
  const config: PagesSource = {
    ...Object.fromEntries(Object.entries(kept).filter(([, v]) => v !== null && v !== undefined)),
    production_branch: next.branch.trim(), production_deployments_enabled: next.automatic, preview_deployment_setting: next.previews, pr_comments_enabled: next.comments,
    path_includes: splitLines(next.paths).length ? splitLines(next.paths) : ['*'], path_excludes: splitLines(next.notPaths),
    // Cloudflare takes lists of branches only together with this setting.
    ...(next.previews === 'custom' ? { preview_branch_includes: splitLines(next.includes), preview_branch_excludes: splitLines(next.excludes) } : {}),
  };
  if (next.previews !== 'custom') { delete config.preview_branch_includes; delete config.preview_branch_excludes; }
  return { ...(keys.includes('branch') ? { production_branch: next.branch.trim() } : {}), source: { type: now.source!.type, config } };
}

/** Whether Cloudflare has what was changed here. What somebody else changed at the same time does not count. */
export function branchKept(now: PagesDetail, before: BranchForm, after: BranchForm): boolean {
  const is = branchForm(now), wrong = touched(is, { ...after, paths: joined(splitLines(after.paths)) || '*', ...(after.previews === 'custom' ? {} : { includes: is.includes, excludes: is.excludes }) });
  return !touched(before, after).some((k) => wrong.includes(k));
}

/* ---------- How Functions run ---------- */

export interface RuntimeForm {
  /** Takes the newest date with every deployment. */
  latest: boolean;
  smart: boolean;
  cpu: string;
  failOpen: boolean;
  image: string;
}
export const runtimeForm = (c?: PagesConfig | null): RuntimeForm => ({ latest: c?.always_use_latest_compatibility_date ?? false, smart: c?.placement?.mode === 'smart', cpu: c?.limits?.cpu_ms ? String(c.limits.cpu_ms) : '', failOpen: c?.fail_open ?? true, image: String(c?.build_image_major_version ?? 3) });
export const compatibilityOf = (c?: PagesConfig | null): Compatibility => ({ date: c?.compatibility_date || OLDEST, flags: c?.compatibility_flags ?? [] });

export function runtimeProblem(form: RuntimeForm, before: RuntimeForm): string | null {
  if (!form.cpu) return before.cpu ? 'Cloudflare has no way to remove this limit. Enter 30000 for the usual 30 seconds.' : null;
  return /^[1-9]\d*$/.test(form.cpu) && Number(form.cpu) <= MAX_CPU ? null : 'The CPU time has to be a whole number from 1 to 300,000.';
}

/** Only what was changed. Projects that are set up by a Wrangler file keep their link to it only if its hash is sent along. */
export function runtimePatch(now: PagesDetail, env: PagesEnv, before: PagesConfig | null | undefined, form: RuntimeForm, compatibility: Compatibility) {
  const config = now.deployment_configs?.[env], start = runtimeForm(before), was = compatibilityOf(before), is = compatibilityOf(config);
  const keys = touched(start, form), dated = compatibility.date !== was.date || compatibility.flags.join() !== was.flags.join();
  if (touched(start, runtimeForm(config)).some((k) => keys.includes(k)) || (dated && (is.date !== was.date || is.flags.join() !== was.flags.join()))) throw new Error(MOVED);
  const write: { [K in keyof RuntimeForm]: () => Partial<PagesConfig> } = {
    latest: () => ({ always_use_latest_compatibility_date: form.latest }), smart: () => ({ placement: { mode: form.smart ? 'smart' : 'off' } }), cpu: () => ({ limits: { cpu_ms: Number(form.cpu) } }),
    failOpen: () => ({ fail_open: form.failOpen }), image: () => ({ build_image_major_version: Number(form.image) }),
  };
  const next: Partial<PagesConfig> = Object.assign({}, dated && { compatibility_date: compatibility.date, compatibility_flags: compatibility.flags }, ...keys.map((k) => write[k]()));
  return { next, body: { deployment_configs: { [env]: { ...next, ...(config?.wrangler_config_hash ? { wrangler_config_hash: config.wrangler_config_hash } : {}) } } } };
}
/** Whether Cloudflare has what was changed here. */
export function runtimeKept(config: PagesConfig | null | undefined, before: PagesConfig | null | undefined, form: RuntimeForm, compatibility: Compatibility): boolean {
  const wrong = touched(runtimeForm(config), form), has = (c?: PagesConfig | null) => compatibilityOf(c).date === compatibility.date && compatibilityOf(c).flags.join() === compatibility.flags.join();
  return !touched(runtimeForm(before), form).some((k) => wrong.includes(k)) && (has(before) || has(config));
}

export const cpuLimit = (c?: PagesConfig | null) => (c?.limits?.cpu_ms ? `${cpuText(c.limits.cpu_ms)} per request` : 'The usual one of your plan');

/** Turns the visitor figures on or off. Null is how Cloudflare is told to forget them. */
export function analyticsPatch(project: PagesDetail, site: { tag: string; token: string } | null) {
  return { build_config: { ...buildPatch(project, {}).build_config, web_analytics_tag: site?.tag ?? null, web_analytics_token: site?.token ?? null } };
}

/* ---------- One deployment ---------- */

const STAGES: Record<string, string> = { queued: 'Waiting for its turn', initialize: 'Getting ready', clone_repo: 'Reading the repository', build: 'Building', deploy: 'Publishing' };
const STATES: Record<string, string> = { success: 'Done', active: 'Running', idle: 'Not started', failure: 'Failed', canceled: 'Cancelled', skipped: 'Skipped' };
const SKIPPED: Record<string, string> = {
  commit_message: 'The message of the commit asks to skip it', preview_deployments_disabled: 'Previews are turned off', production_deployments_disabled: 'Automatic deployments of the production branch are turned off',
  path_config: 'No file was changed in the paths that are watched', branch_config: 'The rules for branches leave this one out', pages_to_workers_conversion: 'The project was moved to Workers', superseded_queued_build: 'A newer commit came before this build started',
};
/** Why nothing was built, in words. Null if it was built. */
export const skipReason = (d: PagesDeployment) => (!d.is_skipped ? null : (SKIPPED[d.skip_reason ?? ''] ?? (d.skip_reason ? d.skip_reason.replace(/_/g, ' ') : 'Cloudflare did not say why')));

export function startedBy(d: PagesDeployment): string {
  const type = d.deployment_trigger?.type;
  return type === 'deploy_hook' ? 'A deploy hook' : type?.endsWith(':push') ? 'A push to the repository' : type === 'ad_hoc' ? 'By hand' : (type ?? 'Unknown');
}

/** “42 s” or “3 min 5 s”. */
export function duration(from?: string | null, to?: string | null): string | null {
  const s = from && to ? Math.round((Date.parse(to) - Date.parse(from)) / 1000) : NaN;
  if (!(s >= 0)) return null;
  return s < 1 ? 'under 1 s' : s < 60 ? `${s} s` : `${Math.floor(s / 60)} min ${s % 60} s`;
}
export interface Step {
  name: string;
  state: string;
  /** For the coloured mark. */
  status: string;
  took: string | null;
  at?: string;
}
export const steps = (d: PagesDeployment): Step[] => (d.stages ?? []).map((s) => ({
  name: STAGES[s.name] ?? s.name, state: STATES[s.status] ?? s.status, status: s.status === 'failure' ? 'failed' : s.status === 'idle' || s.status === 'skipped' || s.status === 'canceled' ? 'inactive' : s.status === 'active' ? 'building' : s.status,
  took: duration(s.started_on, s.ended_on), at: s.started_on ? dateTime(s.started_on) : undefined,
}));
/** From the first step to the last, without the time that it waited. */
export function buildTook(d: PagesDeployment): string | null {
  const run = (d.stages ?? []).filter((s) => s.name !== 'queued' && s.started_on);
  return duration(run[0]?.started_on, run.at(-1)?.ended_on);
}

/** How Cloudflare says that a request to a Function ended. */
export const OUTCOMES: Record<string, string> = { success: 'Success', clientDisconnected: 'Client left', scriptThrewException: 'Exception in the code', exceededResources: 'Over a limit', internalError: 'Cloudflare error' };
