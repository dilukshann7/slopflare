import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { arrange, isPinned, move, nameNow, read, without, type Pin } from '../../src/renderer/src/lib/pins';

const pin = (name: string, ...to: string[]): Pin => ({ name, to });
const zone = pin('example.com', 'zones', 'a1'), worker = pin('api', 'workers', 'api'), bucket = pin('media', 'r2', 'media', 'eu');
const all = [zone, worker, bucket];

describe('pinned things', () => {
  it('change their place by one', () => {
    expect(move(all, zone, 1)).toEqual([worker, zone, bucket]);
    expect(move(all, bucket, -1)).toEqual([zone, bucket, worker]);
    expect(all).toEqual([zone, worker, bucket]);
  });
  it('stay where they are at the end of the list', () => {
    expect(move(all, zone, -1)).toBe(all);
    expect(move(all, bucket, 1)).toBe(all);
    expect(move(all, pin('gone', 'kv', 'x'), 1)).toBe(all);
  });
  it('are told apart by their place, not their name', () => {
    expect(isPinned(all, ['r2', 'media', 'eu'])).toBe(true);
    expect(isPinned(all, ['r2', 'media', 'default'])).toBe(false);
    expect(without(all, pin('another name', 'workers', 'api'))).toEqual([zone, bucket]);
  });

  it('keep their place while they are not shown, such as a kind of another version', () => {
    const strange = pin('later', 'something-new', 'n1'), saved = [zone, strange, worker, bucket], shown = [zone, worker, bucket];
    expect(arrange(saved, move(shown, zone, 1))).toEqual([worker, strange, zone, bucket]);
    expect(arrange(saved, move(shown, bucket, -1))).toEqual([zone, strange, bucket, worker]);
    expect(arrange(saved, shown)).toEqual(saved);
  });

  it('are read from the disk', () => expect(read(JSON.stringify(all))).toEqual(all));
  it.each([null, '', '{', '{}', 'null', '3', '"text"'])('are none when %j is saved', (saved) => expect(read(saved)).toEqual([]));
  it('leave out damaged entries', () => expect(read(JSON.stringify([null, 5, {}, { name: 'x' }, { name: 'x', to: 'zones' }, { name: 'x', to: ['zones'] }, { name: 'x', to: ['zones', 7] }, { to: ['zones', 'a'] }, zone]))).toEqual([zone]));

  it('show their present name', () => expect(nameNow(pin('old name', 'kv', 'k1'), [{ id: 'k0', name: 'other' }, { id: 'k1', name: 'new name' }])).toBe('new name'));
  it('are gone when the list does not have them', () => {
    expect(nameNow(worker, [])).toBeNull();
    expect(nameNow(worker, [{ id: 'web', name: 'api' }])).toBeNull();
  });
  it('are not called gone without a complete list', () => {
    expect(nameNow(worker)).toBe('api');
    expect(nameNow(worker, Array.from({ length: 1000 }, (_, i) => ({ id: `w${i}`, name: `w${i}` })))).toBe('api');
  });
});

beforeAll(() => {
  vi.stubGlobal('window', { slopflare: {}, addEventListener: () => {} });
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {} });
  vi.stubGlobal('location', { hash: '' });
});

it('the Overview knows everything that has a button for it', async () => {
  const { KINDS } = await import('../../src/renderer/src/pages/home-pins');
  const src = join(import.meta.dirname, '../../src/renderer/src');
  const code = readdirSync(src, { recursive: true, encoding: 'utf8' }).filter((path) => path.endsWith('.tsx')).map((path) => readFileSync(join(src, path), 'utf8')).join('\n');
  const buttons = [...code.matchAll(/<PinButton\b/g)], kinds = [...code.matchAll(/<PinButton name=\{[^}]+\} to=\{\['([\w-]+)'/g)].map(([, kind]) => kind);
  expect(kinds).toHaveLength(buttons.length);
  expect(Object.keys(KINDS).sort()).toEqual([...new Set(kinds)].sort());
  // The same list as on the page of the nodes.
  expect(KINDS.mesh.key('a1', ['mesh', 'n1'])).toEqual(['mesh', 'a1']);
});

describe('settings in the search', () => {
  let find: typeof import('../../src/renderer/src/pages/palette').find;
  beforeAll(async () => {
    ({ find } = await import('../../src/renderer/src/pages/palette'));
  });
  it.each([['settings', ['settings']], ['dark', ['settings', 'appearance']], ['dark theme', ['settings', 'appearance']], ['updates', ['settings', 'updates']], ['new version', ['settings', 'updates']], ['license', ['settings', 'about']], ['settings about', ['settings', 'about']]])('finds "%s"', (text, to) => {
    expect(find(text).slice(0, 3).map((e) => e.to)).toContainEqual(to);
  });
});
