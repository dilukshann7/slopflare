import { beforeAll, describe, expect, it, vi } from 'vitest';
import { asShown, changedParts, keepLineEnds, keyExists, noteWrite, settled, withUpload, type KvChange, type KvWrite } from '../../src/renderer/src/lib/storage';

describe('KV: does a key exist', () => {
  const listed = [{ name: 'config' }, { name: 'config:theme' }];
  it('only counts the exact name', () => {
    expect(keyExists('config', listed)).toBe(true);
    expect(keyExists('conf', listed)).toBe(false);
  });
  it('trusts changes made here for a minute, because lists lag behind', () => {
    const changes = new Map<string, KvChange>([['config', { at: 1000, key: null }], ['new', { at: 1000, key: { name: 'new' } }]]);
    expect([keyExists('config', listed, changes, 2000), keyExists('new', listed, changes, 2000)]).toEqual([false, true]);
    expect([keyExists('config', listed, changes, 61_000), keyExists('new', listed, changes, 61_000)]).toEqual([true, false]);
  });
});

describe('KV: what changed since a key was opened', () => {
  const before = { text: 'a', metadata: { a: 1, b: [2] }, expiration: 1000 };
  it('looks only at the parts that the user edited', () => {
    expect(changedParts(['text'], before, { ...before, metadata: null })).toEqual([]);
    expect(changedParts(['text', 'metadata', 'expiration'], before, { text: 'b', metadata: { a: 1 } })).toEqual(['text', 'metadata', 'expiration']);
  });
  it('ignores the order of names, missing metadata and seconds of an expiry', () => {
    expect(changedParts(['metadata', 'expiration'], before, { metadata: { b: [2], a: 1 }, expiration: 1004 })).toEqual([]);
    expect(changedParts(['metadata'], { metadata: undefined }, { metadata: null })).toEqual([]);
    expect(changedParts(['expiration'], before, { expiration: 1060 })).toEqual(['expiration']);
  });
});

describe('KV: answers that are older than a save made here', () => {
  const writes = new Map<string, KvWrite>();
  noteWrite(writes, 'k', { text: '1', metadata: { v: 1 } }, { text: '2', metadata: { v: 1 } }, 0);
  noteWrite(writes, 'k', { text: '2', metadata: { v: 1 } }, { text: '3', metadata: { v: 3 }, expiration: 9000 }, 10_000);
  it('replaces every earlier version with what was saved', () => {
    for (const text of ['1', '2', '3']) expect(settled({ text, metadata: { v: 1 } }, writes.get('k'), 20_000)).toEqual({ text: '3', metadata: { v: 3 }, expiration: 9000 });
  });
  it('keeps data that somebody else has written since', () => {
    expect(settled({ text: '4', metadata: { v: 1 } }, writes.get('k'), 20_000)).toMatchObject({ text: '4', metadata: { v: 3 } });
    expect(settled({ binary: { bytes: 5 } }, writes.get('k'), 20_000)).toEqual({ binary: { bytes: 5 } });
  });
  it('trusts Cloudflare again after a minute', () => {
    expect(settled({ text: '1' }, writes.get('k'), 70_000)).toEqual({ text: '1' });
    noteWrite(writes, 'other', {}, { text: 'x' }, 80_000);
    expect([...writes.keys()]).toEqual(['other']);
  });
});

describe('KV: text', () => {
  it('knows when a text field changes line breaks', () => {
    const roundTrip = (text: string) => keepLineEnds(asShown(text), text);
    expect(roundTrip('a\r\nb\r\n')).toBe('a\r\nb\r\n');
    expect(roundTrip('a\nb')).toBe('a\nb');
    expect(roundTrip('a\r\nb\nc')).toBe('a\nb\nc');
  });
});

it('R2: keeps one line per uploaded file', () => {
  const p = (id: string, sent: number) => ({ id, sent, total: 9, name: id, state: 'active' as const, accountId: 'a', bucket: 'b', prefix: '' });
  expect(withUpload(withUpload(withUpload([], p('1', 0)), p('2', 0)), p('1', 5)).map((u) => [u.id, u.sent])).toEqual([['1', 5], ['2', 0]]);
});

describe('leaving a deleted item', () => {
  let leave: typeof import('../../src/renderer/src/lib/leave').leave;
  const location = { hash: '' };
  beforeAll(async () => {
    vi.stubGlobal('window', { slopflare: {}, location });
    vi.stubGlobal('location', location);
    ({ leave } = await import('../../src/renderer/src/lib/leave'));
  });
  const after = (hash: string, item: string[]) => { location.hash = hash; leave(item, 'list'); return location.hash; };
  it('goes to the list from the item and its tabs', () => {
    expect(after('#/kv/abc', ['kv', 'abc'])).toBe('/list');
    expect(after('#/d1/abc/settings', ['d1', 'abc'])).toBe('/list');
    expect(after('#/r2/a%20b/eu/settings', ['r2', 'a b', 'eu'])).toBe('/list');
  });
  it('stays where the user went in the meantime', () => {
    for (const hash of ['#/kv', '#/kv/abcd', '#/zones/1/dns', '', '#/r2/media/eu']) expect(after(hash, hash.includes('r2') ? ['r2', 'media', 'default'] : ['kv', 'abc'])).toBe(hash);
  });
});
