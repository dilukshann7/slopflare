import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import * as i from '../../src/renderer/src/lib/images';

const BASE = 'https://imagedelivery.example.com/hash/brand/logo';
const variant = (id: string, width?: number, height?: number) => ({ id, options: { width, height, fit: 'scale-down' } });

describe('addresses of a picture', () => {
  it('ends with the variant, also if the ID has slashes', () => {
    expect(i.variantOf(`${BASE}/public`)).toBe('public');
    expect(i.baseOf(`${BASE}/public`)).toBe(BASE);
  });
  it('takes the smallest known size for a list', () => {
    const urls = ['public', 'mystery', 'thumb'].map((v) => `${BASE}/${v}`);
    expect(i.smallest(urls, [variant('public', 1366, 768), variant('thumb', 160, 160), variant('mystery')])).toBe(`${BASE}/thumb`);
    expect(i.smallest([], [])).toBeUndefined();
  });
  it('says how large a variant is', () => expect([i.variantSize(variant('a', 96, 48)), i.variantSize(variant('a', 96)), i.variantSize(undefined)]).toEqual(['96 \u00d7 48, shrinks to fit', '96 \u00d7 ?, shrinks to fit', '']));
  it('signs a link like the guide of Cloudflare', async () => {
    const link = new URL(await i.signed(`${BASE}/public`, 'key', 1_800_000_000));
    expect(link.searchParams.get('exp')).toBe('1800000000');
    expect(link.searchParams.get('sig')).toBe(createHmac('sha256', 'key').update('/hash/brand/logo/public?exp=1800000000').digest('hex'));
  });
});

describe('details', () => {
  const old = { title: 'Team', year: 2026, released: true, place: { city: 'Kandy' } };
  it('stay as they were if nothing changed', () => expect(i.metaBody(i.metaRows(old), old)).toEqual(old));
  it('keep their kind after a change', () => {
    const rows = i.metaRows(old).map(([k, v]): i.MetaRow => (k === 'year' ? [k, '2027'] : k === 'released' ? [k, 'not yet'] : [k, v]));
    expect(i.metaBody(rows, old)).toEqual({ ...old, year: 2027, released: 'not yet' });
    // A new line is text, also if it looks like a number.
    expect(i.metaBody([['code', '007']], old)).toEqual({ code: '007' });
  });
  it('are checked', () => {
    expect(i.metaProblem([['', '']])).toBeNull();
    expect(i.metaProblem([['', 'x']])).toContain('name');
    expect(i.metaProblem([['a', '1'], [' a ', '2']])).toContain('twice');
    expect(i.metaProblem([['a', '\u00e4'.repeat(600)]])).toContain('1024');
  });
  it('checks the name of a key', () => {
    expect(i.keyNameProblem('website-2', ['default'])).toBeNull();
    expect(i.keyNameProblem('default', ['default'])).toContain('already');
    expect([i.keyNameProblem('', []), i.keyNameProblem('a b', []), i.keyNameProblem('x'.repeat(21), [])].every(Boolean)).toBe(true);
  });
});

describe('figures', () => {
  it('names the answers', () => expect([200, 304, 404, 500, 0].map(i.answerKind)).toEqual(['Delivered', 'Not changed or moved', 'Refused or not found', 'Error at Cloudflare', 'No answer']));
  it('names formats', () => expect(['image/avif', 'image/svg+xml', ''].map(i.formatName)).toEqual(['AVIF', 'SVG', 'Unknown']));
  it('carries the month on over days without new transformations', () => {
    const now = Date.parse('2026-12-04T10:00:00Z');
    expect(i.monthSoFar([{ date: '2026-11-30', transformations: 4900 }, { date: '2026-12-02', transformations: 40 }, { date: '2026-12-03', transformations: 55 }], now)).toEqual({ used: 55, days: ['2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04'], values: [0, 40, 55, 55] });
    expect(i.monthSoFar([], now).used).toBe(0);
  });
});

describe('where transformed pictures may come from', () => {
  it.each([[{}, 'off'], [{ transformations: 'off', allowed_origins: '*' }, 'off'], [{ transformations: 'on' }, 'own'], [{ transformations: 'on', allowed_origins: 'a.com, b.com' }, 'list'], [{ transformations: 'open' }, 'any'], [{ transformations: 'latest', allowed_origins: '*' }, 'any'], [{ transformations: 'latest' }, 'own']] as const)('%j is %s', (config, sources) => expect(i.sourcesOf(config)).toBe(sources));
  it('reads websites with paths', () => {
    expect(i.sourceLines('https://Images.example.net/Shop/\n*.example.org\n*.example.org')).toEqual(['images.example.net/Shop', '*.example.org']);
    expect(i.sourceProblem('images.example.net/shop\n*.example.org')).toBeNull();
    expect(i.sourceProblem('')).toContain('at least one');
    expect(i.sourceProblem('b.com\nno site')).toContain('no site');
    expect([i.hasOwn(['*.example.com'], 'example.com'), i.hasOwn(['images.example.com'], 'example.com')]).toEqual([true, false]);
  });
  it('sends only what changed', () => {
    const list = { transformations: 'on', allowed_origins: 'a.com,b.com', c2pa: 'off' } as const;
    expect(i.sourcesBody(list, 'list', 'a.com\nb.com', false)).toBeNull();
    expect(i.sourcesBody(list, 'list', 'a.com', false)).toEqual({ value: { transformations: 'on', allowed_origins: 'a.com' } });
    expect(i.sourcesBody(list, 'list', 'a.com\nb.com', true)).toEqual({ value: { c2pa: 'on' } });
    expect(i.sourcesBody(list, 'own', '', false)).toEqual({ value: { transformations: 'on', allowed_origins: '' } });
    expect(i.sourcesBody(list, 'any', '', false)).toEqual({ value: { transformations: 'open', allowed_origins: '*' } });
    // The list stays for the next time that it is turned on.
    expect(i.sourcesBody(list, 'off', '', false)).toEqual({ value: { transformations: 'off' } });
    expect(i.sourcesBody({ transformations: 'latest' }, 'list', 'a.com', false)).toEqual({ value: { transformations: 'latest', allowed_origins: 'a.com' } });
  });
});
