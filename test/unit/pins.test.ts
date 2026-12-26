import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { aboutPin, arrange, isPinned, move, nameNow, placeOf, read, visit, without, type Pin } from '../../src/renderer/src/lib/pins';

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
    expect(isPinned(all, pin('', 'r2', 'media', 'eu'))).toBe(true);
    expect(isPinned(all, pin('', 'r2', 'media', 'default'))).toBe(false);
    expect(without(all, pin('another name', 'workers', 'api'))).toEqual([zone, bucket]);
  });

  it('can be a page, a tab or one row of a list, and these are different things', () => {
    const page = pin('DNS', 'zones', 'a1', 'dns'), row = (id: string): Pin => ({ ...page, name: 'www', row: { list: 'dns-records', id } });
    expect(new Set([zone, page, row('r1'), row('r2')].map((p) => placeOf(p))).size).toBe(4);
    expect(isPinned([page], row('r1'))).toBe(false);
    expect(without([page, row('r1'), row('r2')], { ...row('r1'), to: [...page.to] })).toEqual([page, row('r2')]);
    // Names from Cloudflare can have any letters in them.
    expect(placeOf({ to: ['r2', 'a/b'], row: { list: 'files', id: 'x?y=z/ü' } })).toBe('r2/a%2Fb?files=x%3Fy%3Dz%2F%C3%BC');
  });
  it('say what they are', () => {
    expect(aboutPin(zone)).toBe('Domain');
    // The figures of all buckets are no bucket.
    expect([aboutPin(bucket), aboutPin({ ...pin('R2 buckets', 'r2', '_metrics'), note: 'Metrics' })]).toEqual(['R2 bucket', expect.not.stringContaining('bucket')]);
    expect(aboutPin({ ...zone, note: 'DNS' })).toBe('Domain, DNS');
    expect(aboutPin({ ...pin('shop.example.com', 'zones', 'a1', 'balancing', 'balancers', 'b1'), note: 'Rules' })).toBe('Load balancer, Rules');
    expect(aboutPin({ ...pin('www', 'zones', 'a1', 'dns'), note: 'A record', row: { list: 'dns-records', id: 'r1' } })).toBe('Domains, A record');
    // A product says which area it is in, not its own name again.
    expect(aboutPin(pin('KV', 'kv'))).toBe('Storage');
  });

  it('keep their place while they are not shown, such as a kind of another version', () => {
    const strange = pin('later', 'something-new', 'n1'), saved = [zone, strange, worker, bucket], shown = [zone, worker, bucket];
    expect(arrange(saved, move(shown, zone, 1))).toEqual([worker, strange, zone, bucket]);
    expect(arrange(saved, move(shown, bucket, -1))).toEqual([zone, strange, bucket, worker]);
    expect(arrange(saved, shown)).toEqual(saved);
  });

  it('are read from the disk', () => expect(read(JSON.stringify(all))).toEqual(all));
  it.each([null, '', '{', '{}', 'null', '3', '"text"'])('are none when %j is saved', (saved) => expect(read(saved)).toEqual([]));
  it('leave out damaged entries', () => expect(read(JSON.stringify([null, 5, {}, { name: 'x' }, { name: 'x', to: 'zones' }, { name: 'x', to: [] }, { name: 'x', to: ['zones', 7] }, { to: ['zones', 'a'] }, zone]))).toEqual([zone]));

  it('of version 0.4 and with parts of another version are read', () => {
    const row = { ...zone, note: 'A record', row: { list: 'dns-records', id: 'r1' } };
    expect(read(JSON.stringify([row, { ...zone, note: 5, row: { list: 'x' }, more: true }]))).toEqual([row, zone]);
  });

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

describe('pages that were open last', () => {
  it('have the newest first, and an item once', () => {
    expect(visit([worker, zone], { ...pin('example.com', 'zones', 'a1', 'dns'), note: 'DNS' })).toEqual([{ ...pin('example.com', 'zones', 'a1', 'dns'), note: 'DNS' }, worker]);
    expect(visit([worker], pin('KV', 'kv'))).toEqual([pin('KV', 'kv'), worker]);
  });
  it('are only a few', () => {
    const many = Array.from({ length: 30 }, (_, i) => pin(`w${i}`, 'workers', `w${i}`)).reduce(visit, [] as Pin[]);
    expect(many.map((p) => p.name)).toEqual(['w29', 'w28', 'w27', 'w26', 'w25', 'w24', 'w23', 'w22']);
  });
});

describe('the pages', () => {
  const src = join(import.meta.dirname, '../../src/renderer/src');
  const files = readdirSync(src, { recursive: true, encoding: 'utf8' }).filter((path) => path.endsWith('.tsx')).map((path) => readFileSync(join(src, path), 'utf8'));
  it('open every row that can be pinned', () => {
    for (const code of files) for (const [, list] of code.matchAll(/row: \{ list: ([\w.]+),/g)) expect(code).toMatch(new RegExp(String.raw`useWanted(Row)?\(${list.replace('.', '\\.')},`));
  });
  it('are looked up by the Overview as the lists do it', async () => {
    const { KINDS } = await import('../../src/renderer/src/pages/home-pins');
    expect(Object.keys(KINDS).sort()).toEqual(Object.keys((await import('../../src/renderer/src/lib/pins')).KIND).sort());
    expect(KINDS.mesh.key('a1', ['mesh', 'n1'])).toEqual(['mesh', 'a1']);
  });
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
