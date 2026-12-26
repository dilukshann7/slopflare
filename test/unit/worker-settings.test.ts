import { describe, expect, it } from 'vitest';
import { FLAGS } from '../../src/renderer/src/data/compat-flags';
import {
  buildChanged, buildForm, buildProblem, buildSettingsPatch, buildVarProblem, compatibilityChanges, compatibilityProblem, cpuText, envLines, flagNote, hookAddress, limitsForm, limitsProblem, nextOrder, OLDEST, placementForm, placementProblem,
  placementText, previewsPatch, routeHost, routeProblem, routeReach, runtimeChangedElsewhere, runtimeIgnored, secretsBody, sortWorkers, splitLines, toLimits, toPlacement, untilReset, withBranches, type BuildConfig, type WorkerFigures,
} from '../../src/renderer/src/lib/worker-settings';
import type { Binding } from '../../src/renderer/src/lib/worker';

describe('compatibility', () => {
  const today = '2026-12-01';
  it('knows a list of flags without repeated names or wrong dates', () => {
    expect(FLAGS.length).toBeGreaterThan(100);
    expect(new Set(FLAGS.map(([name]) => name)).size).toBe(FLAGS.length);
    for (const [name, since] of FLAGS) expect(since === '' || /^\d{4}-\d\d-\d\d$/.test(since), name).toBe(true);
  });
  it('says which rules a newer date turns on, and an older one off', () => {
    const [name, since] = FLAGS.find(([, date]) => date > '2024-01-01')!;
    const before = new Date(Date.parse(since) - 86_400_000).toISOString().slice(0, 10);
    expect(compatibilityChanges({ date: before, flags: [] }, { date: since, flags: [] }).on.map((f) => f.name)).toContain(name);
    expect(compatibilityChanges({ date: since, flags: [] }, { date: before, flags: [] }).off.map((f) => f.name)).toContain(name);
    expect(compatibilityChanges({ date: since, flags: [] }, { date: since, flags: [] })).toEqual({ on: [], off: [] });
  });
  it('counts a flag that turns off what the date turns on', () => {
    const [name, since, off] = FLAGS.find(([, date, no]) => date && date < today && no)!;
    expect(compatibilityChanges({ date: since, flags: [] }, { date: since, flags: [off] }).off.map((f) => f.name)).toEqual([name]);
    // The flag that belongs to the date already changes nothing.
    expect(compatibilityChanges({ date: since, flags: [] }, { date: since, flags: [name] })).toEqual({ on: [], off: [] });
    expect(compatibilityProblem({ date: since, flags: [name, off] }, today)).toMatch(/contradict/);
  });
  it.each([['', /Choose/], ['2026-12-02', /future/], ['2020-01-01', /oldest/], [OLDEST, null], [today, null]])('checks the date %j', (date, problem) => {
    const found = compatibilityProblem({ date, flags: [] }, today);
    if (problem) expect(found).toMatch(problem); else expect(found).toBeNull();
  });
  it('says when a flag is not needed or not known', () => {
    const [name, since] = FLAGS.find(([, date]) => date)!;
    expect(flagNote(name, since)).toMatch(/Not needed/);
    expect(flagNote('something_new', today)).toMatch(/does not know/);
  });
});

describe('limits and placement', () => {
  it('reads and writes limits, and keeps ones that it does not know', () => {
    expect(limitsForm({ cpu_ms: 50 })).toEqual({ cpu: '50', subrequests: '' });
    expect(toLimits({ cpu: '100', subrequests: '' }, { cpu_ms: 50, subrequests: 9, memory_mb: 128 })).toEqual({ cpu_ms: 100, memory_mb: 128 });
    expect(toLimits({ cpu: '', subrequests: '' }, { cpu_ms: 50 })).toEqual({});
  });
  it.each([['0', ''], ['300001', ''], ['1.5', ''], ['-1', ''], ['', '10000001'], ['', 'many']])('refuses %j and %j', (cpu, subrequests) => expect(limitsProblem({ cpu, subrequests })).toBeTruthy());
  it('takes the largest limits', () => expect(limitsProblem({ cpu: '300000', subrequests: '10000000' })).toBeNull());
  it('names times', () => expect([50, 1000, 30_000].map(cpuText)).toEqual(['50 ms', '1 second', '30 seconds']));
  it('reads a placement in both forms, and writes it back', () => {
    expect(placementForm({ mode: 'targeted', region: 'aws:us-east-1' })).toEqual({ kind: 'region', value: 'aws:us-east-1' });
    expect(placementForm({ mode: 'targeted', target: [{ hostname: 'api.example.com' }] })).toEqual({ kind: 'hostname', value: 'api.example.com' });
    expect([placementForm({ mode: 'smart' }).kind, placementForm({}).kind, placementForm(null).kind]).toEqual(['smart', 'default', 'default']);
    expect([toPlacement({ kind: 'default', value: '' }), toPlacement({ kind: 'smart', value: '' }), toPlacement({ kind: 'host', value: 'db.example.com:5432' })]).toEqual([{}, { mode: 'smart' }, { host: 'db.example.com:5432' }]);
    expect(placementText({ region: 'aws:us-east-1' })).toBe('Near Amazon us-east-1');
  });
  it('checks what a placement points to', () => {
    expect(placementProblem({ kind: 'hostname', value: 'https://api.example.com/v1' })).toMatch(/without/);
    expect(placementProblem({ kind: 'host', value: 'db.example.com' })).toMatch(/port/);
    expect(placementProblem({ kind: 'region', value: '' })).toBe('');
    expect(placementProblem({ kind: 'host', value: 'db.example.com:5432' })).toBeNull();
  });
});

describe('saving the runtime', () => {
  it('stops only if the same part was changed elsewhere', () => {
    const seen = { compatibility_date: '2026-01-01', compatibility_flags: ['a', 'b'], limits: { cpu_ms: 50 } };
    expect(runtimeChangedElsewhere({ limits: { cpu_ms: 100 } }, seen, { ...seen, compatibility_date: '2026-06-01' })).toBeNull();
    expect(runtimeChangedElsewhere({ limits: { cpu_ms: 100 } }, seen, { ...seen, limits: { cpu_ms: 70 } })).toMatch(/limits were changed elsewhere after you opened this.*open it again/);
    // Another order, or nothing instead of an empty list, is the same.
    expect(runtimeChangedElsewhere({ compatibility_flags: [] }, seen, { ...seen, compatibility_flags: ['b', 'a'] })).toBeNull();
    expect(runtimeChangedElsewhere({ placement: { mode: 'smart' } }, {}, { placement: {} })).toBeNull();
  });
  it('notices what Cloudflare did not take', () => {
    expect(runtimeIgnored({ placement: { region: 'aws:us-east-1' } }, { placement: { mode: 'targeted', target: [{ region: 'aws:us-east-1' }] } })).toBeNull();
    expect(runtimeIgnored({ compatibility_date: '2026-06-01' }, { compatibility_date: '2026-01-01' })).toMatch(/did not change this/);
  });
});

describe('a .env file', () => {
  const bindings: Binding[] = [{ type: 'secret_text', name: 'API_KEY' }, { type: 'plain_text', name: 'STAGE', text: 'production' }, { type: 'kv_namespace', name: 'CACHE', namespace_id: 'x' }];
  it('makes everything a secret unless it is chosen as readable', () => {
    const { lines, bad } = envLines('API_KEY=new\nSTAGE=production\n# a comment\nexport REGION="ap south"\nnot a line', new Map([['REGION', 'text']]), bindings);
    expect(lines.map((l) => [l.name, l.kind, l.value, !!l.old, !!l.same, l.problem])).toEqual([['API_KEY', 'secret', 'new', true, false, undefined], ['STAGE', 'text', 'production', true, true, undefined], ['REGION', 'text', 'ap south', false, false, undefined]]);
    expect(bad).toEqual(['not a line']);
  });
  it('never turns a secret into a readable value, or replaces another binding', () => {
    const problems = (text: string, kind?: 'text' | 'secret') => envLines(text, new Map(kind ? [[text.split('=')[0], kind]] : []), bindings).lines.map((l) => l.problem);
    expect(problems('API_KEY=x', 'text')[0]).toMatch(/secret now/);
    expect(problems('STAGE=x')[0]).toBeUndefined();
    expect(problems('STAGE=x', 'secret')[0]).toMatch(/readable variable now/);
    expect(problems('CACHE=x')[0]).toMatch(/binding/);
    expect(envLines('FLAGS=x', new Map(), [{ type: 'json', name: 'FLAGS', json: { a: 1 } }]).lines[0].problem).toMatch(/JSON/);
    expect(problems('EMPTY=')[0]).toMatch(/needs a value/);
    expect(problems(`LONG=${'ä'.repeat(2561)}`)[0]).toMatch(/5 KB/);
  });
  it('sends only the secrets as secrets', () => {
    const { lines } = envLines('ONE=1\nTWO=2', new Map([['TWO', 'text']]), []);
    expect(secretsBody(lines)).toEqual({ secrets: { ONE: { type: 'secret_text', name: 'ONE', text: '1' } } });
  });
});

describe('build settings', () => {
  const config: BuildConfig = { git_repository: { branch: 'main' }, previews_enabled: false, production_settings: { build_command: 'npm run build', deploy_command: 'npx wrangler deploy', root_directory: '/', path_includes: ['*'], path_excludes: [], build_caching_enabled: true, build_token_uuid: 't1' } };
  const start = buildForm(config, 'production');
  it('sends only what was changed', () => {
    expect(buildSettingsPatch(config, 'production', start, { ...start, build: 'npm run all', branch: 'release' })).toEqual({ git_repository: { branch: 'release' }, production_settings: { build_command: 'npm run all' } });
    expect(buildSettingsPatch(config, 'previews', buildForm(config, 'previews'), { ...buildForm(config, 'previews'), excludes: 'docs/*\n\ndocs/*' })).toEqual({ previews_base_config: { path_excludes: ['docs/*'] } });
  });
  it('sees spaces and empty lines as no change', () => {
    expect(buildChanged(start, { ...start, build: ' npm run build ', includes: '*\n' })).toBe(false);
    expect(buildChanged(start, { ...start, cache: false })).toBe(true);
  });
  it('watches everything again if no path is left', () => expect(buildSettingsPatch({ ...config, production_settings: { ...config.production_settings, path_includes: ['src/*'] } }, 'production', { ...start, includes: 'src/*' }, { ...start, includes: '' })).toEqual({ production_settings: { path_includes: ['*'] } }));
  it('stops if the same setting was changed elsewhere, but not for another one', () => {
    const now = { ...config, production_settings: { ...config.production_settings, build_command: 'make' } };
    expect(() => buildSettingsPatch(now, 'production', start, { ...start, build: 'npm run all' })).toThrow(/changed elsewhere/);
    expect(buildSettingsPatch(now, 'production', start, { ...start, root: '/api' })).toEqual({ production_settings: { root_directory: '/api' } });
  });
  it('needs a branch and a command', () => expect([buildProblem(start), buildProblem({ ...start, branch: ' ' }), buildProblem({ ...start, deploy: '' })].map(Boolean)).toEqual([false, true, true]));
  it('gives previews the settings of production when they are turned on the first time', () => {
    expect(previewsPatch(config, true)).toEqual({ previews_enabled: true, previews_base_config: { build_command: 'npm run build', root_directory: '/', build_token_uuid: 't1', build_caching_enabled: true, deploy_command: 'npx wrangler preview', path_includes: ['*'] } });
    expect(previewsPatch({ ...config, previews_base_config: {} }, true)).toEqual({ previews_enabled: true });
    expect(previewsPatch(config, false)).toEqual({ previews_enabled: false });
  });
  it('checks build variables', () => {
    expect([buildVarProblem('', 'x', false, []), buildVarProblem('A B', 'x', false, []), buildVarProblem('A', 'x', false, ['A']), buildVarProblem('A', '', true, []), buildVarProblem('A', '', false, []), buildVarProblem('A', 'x'.repeat(5001), false, [])].map((p) => p && (p.length > 0))).toEqual(['', true, true, '', null, true]);
  });
  it('builds the address of a hook', () => expect(hookAddress('a/b')).toBe('https://api.cloudflare.com/client/v4/workers/builds/deploy_hooks/a%2Fb'));
  it('finds the branch of a preview', () => {
    const preview = { id: '1', name: 'demo', created_on: '' };
    expect(withBranches([preview, { ...preview, id: '2' }], [{ preview_id: '2', branch: 'x' }]).map((p) => p.git?.branch)).toEqual([undefined, 'x']);
  });
});

describe('routes', () => {
  it.each([['shop.example.com/*', null], ['*.example.com/*', null], ['*example.com/api*', null], ['https://example.com/', null], ['', ''], ['example.org/*', /belong/], ['badexample.com/*', /belong/], ['example.com/*/x', /end/], ['shop.*.example.com/*', /start/], ['example.com/?a=1', /query/], ['shop example.com', /spaces/]])('checks %j', (pattern, problem) => {
    const found = routeProblem(pattern, 'example.com');
    if (problem instanceof RegExp) expect(found).toMatch(problem); else expect(found).toBe(problem);
  });
  it('says what a route takes over', () => {
    expect(routeReach('shop.example.com/*')).toBe('Every page of shop.example.com');
    expect(routeReach('*.example.com/*')).toBe('Every page of every subdomain of example.com');
    expect(routeReach('*example.com/*')).toBe('Every page of example.com and all its subdomains');
    expect(routeReach('example.com')).toMatch(/Only the start page/);
    expect(routeReach('example.com/api*')).toMatch(/starts with \/api/);
    // Capitals count in a path, but not in a hostname.
    expect(routeReach('HTTPS://Example.com/API/*')).toBe('Everything on example.com that starts with /API/');
    expect(routeHost('https://*.Shop.example.com/x')).toBe('shop.example.com');
  });
});

describe('the list of Workers', () => {
  const at = (id: string, day: number) => ({ id, modified_on: `2026-12-0${day}T00:00:00Z` });
  const list = [at('b', 1), at('a', 2), at('c', 3)];
  const figures = new Map<string, WorkerFigures>([['a', { requests: 10, errors: 5, p50: 900, p99: 9000 }], ['b', { requests: 1000, errors: 1, p50: 100, p99: 200 }]]);
  const ids = (key: Parameters<typeof nextOrder>[1], down: boolean, known: typeof figures | undefined = figures) => sortWorkers(list, { key, down }, known).map((w) => w.id).join('');
  it('sorts by every column', () => {
    expect([ids('name', false), ids('name', true), ids('changed', true), ids('requests', true), ids('errors', true), ids('p99', true)]).toEqual(['abc', 'cba', 'cab', 'bac', 'abc', 'abc']);
  });
  it('puts what has no figure last, both ways', () => {
    expect([ids('p50', true), ids('p50', false)]).toEqual(['abc', 'bac']);
    // Without a request there is a figure: none.
    expect(ids('requests', false)).toBe('cab');
    expect(sortWorkers(list, { key: 'requests', down: true }).map((w) => w.id).join('')).toBe('abc');
  });
  it('turns the order around with the second click', () => {
    expect(nextOrder({ key: 'changed', down: true }, 'name')).toEqual({ key: 'name', down: false });
    expect(nextOrder({ key: 'name', down: false }, 'name')).toEqual({ key: 'name', down: true });
    expect(nextOrder({ key: 'name', down: false }, 'p99')).toEqual({ key: 'p99', down: true });
  });
  it('counts down to midnight in UTC', () => {
    expect(untilReset(Date.parse('2026-12-01T18:47:30Z'))).toBe('5 h 13 min');
    expect(untilReset(Date.parse('2026-12-01T23:59:30Z'))).toBe('1 min');
    expect(untilReset(Date.parse('2026-12-01T00:00:00Z'))).toBe('24 h 0 min');
  });
});

it('splits lines without the empty and the repeated ones', () => expect(splitLines(' a \n\nb,c\na')).toEqual(['a', 'b,c']));
