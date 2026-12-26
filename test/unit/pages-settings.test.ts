import { describe, expect, it } from 'vitest';
import {
  analyticsPatch, branchForm, branchKept, branchPatch, branchProblem, buildTook, compatibilityOf, cpuLimit, duration, formChanged, patternProblem, pushDoes, runtimeForm, runtimeKept, runtimePatch, runtimeProblem, skipReason, startedBy, steps,
} from '../../src/renderer/src/lib/pages-settings';
import type { PagesDetail } from '../../src/renderer/src/lib/storage';
import type { PagesDeployment } from '../../src/renderer/src/lib/types';

const project = (more: object = {}): PagesDetail => ({
  id: 'x', name: 'docs', created_on: '', production_branch: 'main', build_config: { build_command: 'npm run build', destination_dir: 'dist', root_dir: null, web_analytics_tag: null },
  deployment_configs: { production: { env_vars: {}, fail_open: true, compatibility_date: '2026-01-01', compatibility_flags: ['nodejs_compat'], wrangler_config_hash: 'h1' }, preview: { env_vars: {} } },
  source: { type: 'github', config: { owner: 'acme', repo_name: 'docs', production_branch: 'main', production_deployments_enabled: true, preview_deployment_setting: 'all', deployments_enabled: true, pr_comments_enabled: true, repo_id: '7', path_includes: ['*'], path_excludes: null } },
  ...more,
} as PagesDetail);

describe('which branches are built', () => {
  const now = project(), start = branchForm(now);
  it('sends the whole configuration, so that nothing is lost', () => {
    expect(branchPatch(now, start, { ...start, comments: false })).toEqual({ source: { type: 'github', config: { owner: 'acme', repo_name: 'docs', repo_id: '7', production_branch: 'main', production_deployments_enabled: true, preview_deployment_setting: 'all', pr_comments_enabled: false, path_includes: ['*'], path_excludes: [] } } });
  });
  it('sends lists of branches only with the setting that they need', () => {
    const custom = { ...start, previews: 'custom' as const, includes: 'feature/*\nfix/*', excludes: '*-old' };
    expect(branchPatch(now, start, custom).source.config).toMatchObject({ preview_deployment_setting: 'custom', preview_branch_includes: ['feature/*', 'fix/*'], preview_branch_excludes: ['*-old'] });
    const has = project({ source: { ...now.source, config: { ...now.source!.config, preview_deployment_setting: 'custom', preview_branch_includes: ['a'], preview_branch_excludes: ['b'] } } });
    expect(Object.keys(branchPatch(has, branchForm(has), { ...branchForm(has), previews: 'none' }).source.config).filter((k) => k.startsWith('preview_branch'))).toEqual([]);
  });
  it('changes the branch of the project as well', () => expect(branchPatch(now, start, { ...start, branch: ' release ' })).toMatchObject({ production_branch: 'release', source: { config: { production_branch: 'release' } } }));
  it('stops if the same setting was changed elsewhere, and keeps other changes', () => {
    const moved = project({ source: { ...now.source, config: { ...now.source!.config, pr_comments_enabled: false } } });
    expect(() => branchPatch(moved, start, { ...start, comments: false })).toThrow(/changed elsewhere/);
    expect(branchPatch(moved, start, { ...start, paths: 'src/*' }).source.config).toMatchObject({ pr_comments_enabled: false, path_includes: ['src/*'] });
  });
  it('notices only what this person changed and Cloudflare did not keep', () => {
    const other = project({ source: { ...now.source, config: { ...now.source!.config, production_branch: 'release', path_includes: ['src/*'] } }, production_branch: 'release' });
    expect(branchKept(other, start, { ...start, branch: ' release ' })).toBe(true);
    expect(branchKept(now, start, { ...start, branch: 'release' })).toBe(false);
    // No path means all of them, and lists of branches are not sent without their setting.
    expect(branchKept(now, { ...start, paths: 'src/*' }, { ...start, paths: '', includes: 'left over' })).toBe(true);
  });
  it('watches every file again if no path is left', () => expect(branchPatch(now, { ...start }, { ...start, paths: '', notPaths: 'docs/*' }).source.config).toMatchObject({ path_includes: ['*'], path_excludes: ['docs/*'] }));
  it('checks rules', () => {
    expect([patternProblem('feature/*\n*-old\n*x*\n*'), patternProblem('a*b'), patternProblem('a b')].map(Boolean)).toEqual([false, true, true]);
    expect([branchProblem(start), branchProblem({ ...start, branch: ' ' }), branchProblem({ ...start, previews: 'custom', includes: '' }), branchProblem({ ...start, paths: 'a*b' })].map(Boolean)).toEqual([false, true, true, true]);
    expect(formChanged(start, { ...start, includes: ' \n' })).toBe(false);
  });
  it('says what a push does, with excluded branches first', () => {
    const form = { ...start, previews: 'custom' as const, includes: 'feature/*\n*-demo\n*try*\nexact', excludes: 'feature/old*' };
    const built = (name: string) => /built as a preview/.test(pushDoes(form, name));
    expect(['feature/x', 'a-demo', 'let-me-try-it', 'exact', 'feature/old-1', 'exactly', 'other'].map(built)).toEqual([true, true, true, true, false, false, false]);
    expect(pushDoes(form, 'main')).toMatch(/goes live/);
    expect(pushDoes({ ...form, automatic: false }, 'main')).toMatch(/by hand/);
    expect(pushDoes({ ...form, previews: 'none' }, 'feature/x')).toMatch(/Nothing/);
    expect(built('feature/')).toBe(true);
  });
});

describe('how Functions run', () => {
  const now = project(), config = now.deployment_configs!.production!, start = runtimeForm(config), dated = compatibilityOf(config);
  it('sends only what was changed, and the hash of the Wrangler file', () => {
    expect(runtimePatch(now, 'production', config, { ...start, smart: true }, dated).body).toEqual({ deployment_configs: { production: { placement: { mode: 'smart' }, wrangler_config_hash: 'h1' } } });
    expect(runtimePatch(now, 'preview', now.deployment_configs!.preview, { ...runtimeForm(null), cpu: '50', failOpen: false, image: '2' }, compatibilityOf(null)).body).toEqual({ deployment_configs: { preview: { limits: { cpu_ms: 50 }, fail_open: false, build_image_major_version: 2 } } });
  });
  it('sends date and flags together', () => expect(runtimePatch(now, 'production', config, start, { ...dated, date: '2026-06-01' }).next).toEqual({ compatibility_date: '2026-06-01', compatibility_flags: ['nodejs_compat'] }));
  it('stops if the same part was changed elsewhere', () => {
    const moved = project({ deployment_configs: { production: { ...config, fail_open: false, compatibility_date: '2026-03-01' }, preview: null } });
    expect(() => runtimePatch(moved, 'production', config, { ...start, failOpen: false }, dated)).toThrow(/changed elsewhere/);
    expect(() => runtimePatch(moved, 'production', config, start, { ...dated, flags: [] })).toThrow(/changed elsewhere/);
    expect(runtimePatch(moved, 'production', config, { ...start, smart: true }, dated).next).toEqual({ placement: { mode: 'smart' } });
  });
  it('checks the CPU limit, which cannot be taken away', () => {
    expect([runtimeProblem({ ...start, cpu: '50' }, start), runtimeProblem({ ...start, cpu: '0' }, start), runtimeProblem({ ...start, cpu: '300001' }, start), runtimeProblem(start, { ...start, cpu: '50' }), runtimeProblem(start, start)].map(Boolean)).toEqual([false, true, true, true, false]);
    expect([cpuLimit(null), cpuLimit({ limits: { cpu_ms: 50 } } as never)]).toEqual(['The usual one of your plan', '50 ms per request']);
  });
  it('notices what Cloudflare did not keep', () => {
    expect(runtimeKept(config, config, start, dated)).toBe(true);
    expect(runtimeKept(config, config, { ...start, smart: true }, dated)).toBe(false);
    expect(runtimeKept(config, config, start, { ...dated, date: '2026-06-01' })).toBe(false);
    // Somebody else changed other settings at the same time.
    const other = { ...config, placement: { mode: 'smart' as const }, fail_open: false, compatibility_date: '2026-03-01' };
    expect(runtimeKept(other, config, { ...start, smart: true }, dated)).toBe(true);
  });
});

it('turns visitor figures on and off without losing build settings', () => {
  expect(analyticsPatch(project(), { tag: 't', token: 's' })).toEqual({ build_config: { build_command: 'npm run build', destination_dir: 'dist', web_analytics_tag: 't', web_analytics_token: 's' } });
  expect(analyticsPatch(project(), null).build_config).toMatchObject({ build_command: 'npm run build', web_analytics_tag: null, web_analytics_token: null });
});

describe('one deployment', () => {
  const d = (more: Partial<PagesDeployment>): PagesDeployment => ({ id: 'd', short_id: 'd', url: '', environment: 'preview', created_on: '', latest_stage: null, ...more });
  const stages = [
    { name: 'queued', status: 'success', started_on: '2026-12-01T10:00:00Z', ended_on: '2026-12-01T10:05:00Z' }, { name: 'build', status: 'success', started_on: '2026-12-01T10:05:00Z', ended_on: '2026-12-01T10:06:05Z' },
    { name: 'deploy', status: 'failure', started_on: '2026-12-01T10:06:05Z', ended_on: '2026-12-01T10:06:05.200Z' }, { name: 'later', status: 'idle', started_on: null, ended_on: null },
  ];
  it('lists its steps with their time', () => {
    expect(steps(d({ stages })).map((s) => [s.name, s.state, s.status, s.took])).toEqual([['Waiting for its turn', 'Done', 'success', '5 min 0 s'], ['Building', 'Done', 'success', '1 min 5 s'], ['Publishing', 'Failed', 'failed', 'under 1 s'], ['later', 'Not started', 'inactive', null]]);
    expect(buildTook(d({ stages }))).toBe('1 min 5 s');
    expect([steps(d({})), buildTook(d({}))]).toEqual([[], null]);
  });
  it('says how long something took', () => expect([duration('2026-12-01T10:00:00Z', '2026-12-01T10:00:42Z'), duration(null, 'x'), duration('2026-12-01T10:00:42Z', '2026-12-01T10:00:00Z')]).toEqual(['42 s', null, null]));
  it('says why nothing was built, and who started it', () => {
    expect(skipReason(d({}))).toBeNull();
    expect(skipReason(d({ is_skipped: true, skip_reason: 'path_config' }))).toMatch(/No file/);
    expect([skipReason(d({ is_skipped: true, skip_reason: 'some_new_reason' })), skipReason(d({ is_skipped: true }))]).toEqual(['some new reason', 'Cloudflare did not say why']);
    expect(['github:push', 'gitlab:push', 'ad_hoc', 'deploy_hook', 'other'].map((type) => startedBy(d({ deployment_trigger: { type } })))).toEqual(['A push to the repository', 'A push to the repository', 'By hand', 'A deploy hook', 'other']);
  });
});
