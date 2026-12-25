import { describe, expect, it } from 'vitest';
import {
  changedFiles, changedLines, changedSecrets, decodeText, encodeText, hasCode, nextStep, noteProblem, oldDeployments, restOf, rollout, settingsChanges, shareProblem, split, trafficText, versionFigures, versionPatch, versionsOf,
  type Deployment, type VersionDetail,
} from '../../src/renderer/src/lib/releases';
import type { PagesDeployment } from '../../src/renderer/src/lib/types';
import type { Source } from '../../src/renderer/src/lib/worker';

const JS = 'application/javascript+module';
const deployed = (...versions: [string, number][]) => ({ id: versions.join(), created_on: '', source: 'api', versions: versions.map(([version_id, percentage]) => ({ version_id, percentage })) }) as Deployment;

describe('a share of the traffic', () => {
  it.each([['', false], ['0', false], ['0.01', true], ['0.005', false], ['12.345', false], ['33.33', true], ['100', true], ['100.01', false], ['-5', false], ['1e1', false], ['ten', false]])('%s', (text, fine) => expect(shareProblem(text) === null).toBe(fine));
  it('leaves an exact rest', () => expect([33.33, 0.01, 99.99, 0.07, 100].map(restOf)).toEqual([66.67, 99.99, 0.01, 99.93, 0]));
  it('grows step by step', () => expect([0.5, 1, 10, 30, 50, 75, 90].map(nextStep)).toEqual([1, 10, 25, 50, 75, null, null]));
});

describe('the next deployment', () => {
  const live = deployed(['old', 90], ['new', 10]).versions;
  it('keeps the order of the versions that run already', () => {
    expect(split(live, 'new', 25, 'old')).toEqual([{ version_id: 'old', percentage: 75 }, { version_id: 'new', percentage: 25 }]);
    expect(split(live, 'old', 60, 'new')).toEqual([{ version_id: 'old', percentage: 60 }, { version_id: 'new', percentage: 40 }]);
    expect(split([live[0]], 'new', 10, 'old').map((s) => s.version_id)).toEqual(['old', 'new']);
  });
  it('has one version at 100%', () => expect(split(live, 'new', 100, 'old')).toEqual([{ version_id: 'new', percentage: 100 }]));
  it('needs two different versions below that', () => {
    expect(() => split(live, 'new', 10, 'new')).toThrow('Choose another version');
    expect(() => split(live, 'new', 10)).toThrow('Choose another version');
  });
  it('is described in one sentence', () => {
    const versions = [{ id: 'new', number: 8 }, { id: 'old', number: 7 }];
    expect(trafficText(live, versions)).toBe('90% of all requests run version 7, and 10% run version 8.');
    expect(trafficText([{ version_id: '0123456789ab', percentage: 100 }], versions)).toBe('All requests run version 01234567.');
  });
});

describe('the version on its way in', () => {
  const versions = [{ id: 'a', number: 1 }, { id: 'b', number: 2 }];
  it('is the one that did not run before', () => {
    expect(rollout([deployed(['b', 50], ['a', 50]), deployed(['b', 90], ['a', 10]), deployed(['b', 100])], versions)).toEqual({ to: 'a', from: 'b' });
    expect(rollout([deployed(['a', 90], ['b', 10]), deployed(['a', 100])], [])).toEqual({ to: 'b', from: 'a' });
  });
  it('is the newer one if both or none ran before', () => {
    expect(rollout([deployed(['a', 50], ['b', 50]), deployed(['c', 100])], versions)).toEqual({ to: 'b', from: 'a' });
    expect(rollout([deployed(['a', 50], ['b', 50])], [])).toBeNull();
  });
  it('does not exist with a single version', () => expect(rollout([deployed(['a', 100])], versions)).toBeNull());
});

it('joins the two lists of versions', () => {
  const list = versionsOf(
    [{ id: 'a', number: 1, metadata: { source: 'wrangler', author_email: 'dev@example.com' }, annotations: { 'workers/message': 'First' } }, { id: 'b', number: 2 }],
    [{ id: 'b', number: 2, created_on: '2026-01-02', urls: ['b-shop.example.workers.dev'], annotations: { 'workers/message': '', 'workers/tag': 'v2' } }, { id: 'gone', number: 0 }],
  );
  expect(list).toEqual([
    { id: 'b', number: 2, created_on: '2026-01-02', source: undefined, author: undefined, message: undefined, tag: 'v2', url: 'https://b-shop.example.workers.dev' },
    { id: 'a', number: 1, created_on: undefined, source: 'wrangler', author: 'dev@example.com', message: 'First', tag: undefined, url: undefined },
  ]);
});

it('finds the secrets that have changed', () => {
  expect(changedSecrets([{ code: 10220, message: 'The following secrets have changed: API_KEY, TOKEN.' }])).toEqual(['API_KEY', 'TOKEN']);
  expect(changedSecrets([{ code: 10220, message: 'Something else' }])).toEqual([]);
  expect(changedSecrets([{ code: 10021, message: 'The following secrets have changed: API_KEY' }])).toBeNull();
});

it('reads figures only if they name the versions', () => {
  const row = (scriptVersion: unknown, requests: number, errors: number) => ({ dimensions: { scriptVersion }, sum: { requests, errors } });
  const [a, b, old] = ['a', 'b', 'c'].map((c) => `${c.repeat(8)}-0000-4000-8000-${c.repeat(12)}`);
  expect(versionFigures([row(a, 5, 1), row(a, 2, 0), row(old, 9, 9)], [a, b])).toEqual({ [a]: { requests: 7, errors: 1 }, [b]: { requests: 0, errors: 0 } });
  expect(versionFigures([], [a])).toEqual({ [a]: { requests: 0, errors: 0 } });
  // The version before still answered a few while the change spread, and since then nothing ran.
  expect(versionFigures([row(old, 3, 0)], [a])).toEqual({ [a]: { requests: 0, errors: 0 } });
  expect(versionFigures([row('v1', 5, 1), row({ id: a }, 1, 1), row(null, 1, 1)], [a])).toBeNull();
});

describe('a new version', () => {
  const module = (name: string, text: string, content_type = JS) => ({ name, content_type, content_base64: encodeText(text) });
  const wasm = { name: 'x.wasm', content_type: 'application/wasm', content_base64: 'AGFzbf/+' };
  const latest: VersionDetail = { id: 'v', main_module: 'index.js', modules: [module('index.js', 'old'), module('b.js', 'b'), wasm, module('index.js.map', '{}', 'application/source-map'), module('b.js.map', '{}', 'application/source-map'), module('_headers', '/*', 'text/plain')] };
  const source: Source = { entry: 'index.js', esm: true, modules: [{ name: 'index.js', type: JS, text: 'old' }, { name: 'b.js', type: JS, text: 'b' }, { name: 'x.wasm', type: 'application/wasm' }] };

  it('sends every file back, and the changed one with its new text', () => {
    const body = versionPatch(latest, source, { 'index.js': 'new é' }, { message: '', tag: '' });
    expect(body.modules.map((m) => m.name)).toEqual(['index.js', 'b.js', 'x.wasm', 'b.js.map', '_headers']);
    expect(decodeText(body.modules[0])).toBe('new é');
    expect(body.modules[2]).toEqual(wasm);
    expect(body).toEqual({ modules: body.modules, annotations: { 'workers/message': 'Saved with Slopflare' } });
  });
  it('takes the code of the editor if the newest version has other code', () => {
    const other = { ...latest, main_module: 'main.js', modules: [module('main.js', 'x'), ...latest.modules!.slice(2)] };
    expect(hasCode(latest, source)).toBe(true);
    expect(hasCode(other, source)).toBe(false);
    const body = versionPatch(other, source, { 'index.js': 'new' }, { message: ' Faster ', tag: 'v2' });
    expect(body.modules.map((m) => m.name)).toEqual(['index.js', 'b.js', 'x.wasm', '_headers']);
    expect(body).toMatchObject({ main_module: 'index.js', annotations: { 'workers/message': 'Faster', 'workers/tag': 'v2' } });
  });
  it('knows a data file with readable text, and keeps the maps then', () => {
    const data = module('data.bin', 'hello', 'application/octet-stream');
    const [newest, start]: [VersionDetail, Source] = [{ ...latest, modules: [...latest.modules!, data] }, { ...source, modules: [...source.modules, { name: 'data.bin', type: 'application/octet-stream', text: 'hello' }] }];
    expect(hasCode(newest, start)).toBe(true);
    expect(hasCode({ ...latest, modules: [...latest.modules!, module('data.bin', 'other', 'application/octet-stream')] }, start)).toBe(false);
    const { modules } = versionPatch(newest, start, { 'index.js': 'new' }, { message: '', tag: '' });
    expect(modules.map((m) => m.name)).toEqual(['index.js', 'b.js', 'x.wasm', 'data.bin', 'b.js.map', '_headers']);
    expect(modules[3]).toEqual(data);
  });
  it('is not made if a file would be lost', () => expect(() => versionPatch({ ...latest, modules: [] }, source, {}, { message: '', tag: '' })).toThrow('does not have the file x.wasm'));
  it('does not take over the tag of the version before', () => expect(versionPatch({ ...latest, annotations: { 'workers/tag': 'v1' } }, source, {}, { message: '', tag: ' ' }).annotations['workers/tag']).toBeNull());
  it('has short notes', () => {
    expect(noteProblem('é'.repeat(500), 'x'.repeat(100))).toBeNull();
    expect(noteProblem('é'.repeat(501), '')).toMatch(/message/);
    expect(noteProblem('', 'x'.repeat(101))).toMatch(/tag/);
  });
});

it('keeps text and files that are not text as they are', () => {
  const text = `\uFEFF${'aé🙂\r\n'.repeat(9000)}`;
  expect(decodeText({ content_type: JS, content_base64: encodeText(text) })).toBe(text);
  expect(decodeText({ content_type: 'text/plain', content_base64: 'AGFzbf/+' })).toBeUndefined();
  expect(decodeText({ content_type: 'application/wasm', content_base64: encodeText('a') })).toBeUndefined();
});

describe('changed lines', () => {
  const lines = (n: number) => Array.from({ length: n }, (_, i) => `line ${i + 1}`);
  const short = (groups: ReturnType<typeof changedLines>) => groups.map((g) => g.map((l) => `${{ same: ' ', old: '-', new: '+' }[l.kind]}${l.from ?? ''}:${l.to ?? ''} ${l.text}`));

  it('come with the lines around them', () => {
    const next = lines(20);
    next[3] = 'other';
    next.splice(15, 1);
    expect(short(changedLines(lines(20).join('\n'), next.join('\r\n')))).toEqual([
      [' 2:2 line 2', ' 3:3 line 3', '-4: line 4', '+:4 other', ' 5:5 line 5', ' 6:6 line 6'],
      [' 14:14 line 14', ' 15:15 line 15', '-16: line 16', ' 17:16 line 17', ' 18:17 line 18'],
    ]);
  });
  it('are none for the same text', () => expect(changedLines('a\nb', 'a\nb')).toEqual([]));
  it('lead from one text to the other', () => {
    // A fixed row of numbers that looks random, so the test is the same every time.
    let seed = 7;
    const any = (n: number) => (seed = (seed * 48_271) % 2_147_483_647) % n;
    for (let round = 0; round < 60; round++) {
      const [a, b] = [0, 1].map(() => Array.from({ length: any(14) + 1 }, () => 'abcd'[any(4)]));
      const all = changedLines(a.join('\n'), b.join('\n'), 99).flat();
      if (!all.length) { expect(a).toEqual(b); continue; }
      expect(all.filter((l) => l.kind !== 'new').map((l) => l.text)).toEqual(a);
      expect(all.filter((l) => l.kind !== 'old').map((l) => l.text)).toEqual(b);
      expect(all.filter((l) => l.from).map((l) => l.from)).toEqual(a.map((_, i) => i + 1));
    }
  });
  it('are still right when everything is different', () => {
    const groups = changedLines(lines(4000).join('\n'), lines(4000).map((l) => `new ${l}`).join('\n'));
    expect(groups).toHaveLength(1);
    expect([groups[0].filter((l) => l.kind === 'old').length, groups[0].filter((l) => l.kind === 'new').length]).toEqual([4000, 4000]);
  });
  it('show the part of a long line that differs', () => {
    const [[old, now]] = changedLines(`${'x'.repeat(5000)}A${'y'.repeat(5000)}`, `${'x'.repeat(5000)}B${'y'.repeat(5000)}`);
    expect(old.text).toHaveLength(302);
    expect([old.text[61], now.text[61]]).toEqual(['A', 'B']);
  });
});

it('lists the files that differ', () => {
  const file = (name: string, text: string, content_type = JS) => ({ name, content_type, content_base64: encodeText(text) });
  const wasm = (content_base64: string) => ({ name: 'x.wasm', content_type: 'application/wasm', content_base64 });
  expect(changedFiles([file('a.js', '1'), file('b.js', '1'), file('gone.js', '1'), wasm('AA=='), file('a.js.map', '1')], [file('a.js', '2'), file('b.js', '1'), file('new.js', '1'), wasm('AQ=='), file('a.js.map', '2')]).map((f) => [f.name, f.state, !!f.groups])).toEqual([
    ['a.js', 'changed', true], ['new.js', 'new', true], ['x.wasm', 'changed', false], ['gone.js', 'removed', true],
  ]);
});

it('lists the settings that differ', () => {
  const from: VersionDetail = { id: '1', compatibility_date: '2026-01-01', compatibility_flags: ['a'], bindings: [{ type: 'plain_text', name: 'MODE', text: 'x' }, { type: 'kv_namespace', name: 'KV', namespace_id: '1' }] };
  const to: VersionDetail = { id: '2', compatibility_date: '2026-02-01', compatibility_flags: ['b'], bindings: [{ name: 'MODE', text: 'y', type: 'plain_text' }, { type: 'd1', name: 'DB', id: '1' }], assets: {} };
  expect(settingsChanges(from, to)).toEqual(['Compatibility date: 2026-01-01 to 2026-02-01', 'Compatibility flag b added', 'Compatibility flag a removed', 'DB added', 'KV removed', 'MODE changed', 'Static files added']);
  expect(settingsChanges(from, { ...from, limits: undefined, placement: {}, cache_options: { enabled: false }, containers: [], exports: {} })).toEqual([]);
  const site: VersionDetail = { ...from, assets: { config: { run_worker_first: false } }, exports: { default: { type: 'worker' } } };
  expect(settingsChanges(site, { ...site, assets: { config: { run_worker_first: true } }, cache_options: { enabled: true }, containers: [{ class_name: 'Box' }], exports: { default: { type: 'worker', cache: { enabled: true } } } })).toEqual(['Handling of static files changed', 'Cache settings changed', 'Containers changed', 'Exported classes and entrypoints changed']);
});

it('keeps the live deployment of Pages and the newest of each branch', () => {
  const make = (id: string, day: number, branch: string, status = 'success', environment: PagesDeployment['environment'] = 'preview') => ({ id, short_id: id, url: '', environment, created_on: `2026-01-${String(day).padStart(2, '0')}`, latest_stage: { name: 'deploy', status }, deployment_trigger: { type: 'ad_hoc', metadata: { branch } } }) as PagesDeployment;
  const list = [
    make('p1', 1, 'main', 'success', 'production'), make('p2', 2, 'main', 'success', 'production'), make('p3', 3, 'main', 'success', 'production'), make('p4', 4, 'main', 'failure', 'production'), make('p0', 1, 'main', 'active', 'production'),
    make('a1', 5, 'a'), make('a2', 6, 'a'), make('a3', 7, 'a', 'failure'), make('a4', 8, 'a', 'failure'), make('b1', 1, 'b'),
  ];
  expect(oldDeployments(list, 'p1').map((d) => d.id)).toEqual(['a3', 'a1', 'p2']);
  expect(oldDeployments(list).map((d) => d.id)).toEqual(['a3', 'a1', 'p2', 'p1']);
});
