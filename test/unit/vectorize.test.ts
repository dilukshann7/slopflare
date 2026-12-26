import { describe, expect, it, vi } from 'vitest';
import { SECTIONS } from '../../src/renderer/src/data/resources';
import { createBody, toForm, visible } from '../../src/renderer/src/lib/resource';
import { countOf, exampleFor, FILTER_TYPES, filterNameProblem, filterOf, inParts, inShort, keptNow, latest, makersFor, metricName, notIndexed, numbersIn, seenUpTo, summary, vectorCost, type FilterField } from '../../src/renderer/src/lib/vectorize';

const text: FilterField = { propertyName: 'category', indexType: 'string' }, price: FilterField = { propertyName: 'price', indexType: 'number' };

describe('an index', () => {
  it('is described in one line', () => {
    expect(summary({ name: 'a', config: { dimensions: 1024, metric: 'dot-product' } })).toBe('1,024 dimensions, dot product');
    expect(summary({ name: 'a', config: {} })).toBe('');
    expect(metricName('manhattan')).toBe('manhattan');
  });
  it('says nothing about changes before there was one', () => {
    expect(seenUpTo({ processedUpToDatetime: null })).toBeNull();
    expect(seenUpTo({ processedUpToDatetime: '1970-01-01T00:00:00Z' })).toBeNull();
    expect(seenUpTo({ processedUpToDatetime: '2026-12-01T00:00:00Z' })).toBe('2026-12-01T00:00:00Z');
  });
  it('is made for a model, or with own numbers, but never with both', () => {
    const { fields } = SECTIONS.vectorize[0], start = toForm(fields!), made = { ...start, name: 'shop', 'config.preset': '@cf/baai/bge-large-en-v1.5' };
    expect(createBody(fields!, { ...start, name: 'shop' })).toEqual({ name: 'shop', config: { dimensions: 768, metric: 'cosine' } });
    expect(createBody(fields!, made)).toEqual({ name: 'shop', config: { preset: '@cf/baai/bge-large-en-v1.5' } });
    expect(visible(fields!, made, 'create').map((f) => f.path)).not.toContain('config.dimensions');
  });
});

describe('searching', () => {
  it('offers only models that give as many numbers', () => {
    expect(makersFor(768)[0][0]).toBe('@cf/baai/bge-base-en-v1.5');
    expect(makersFor(1536)).toEqual([]);
    expect(makersFor()).toEqual([]);
  });
  it('takes the numbers out of the answer of a model', () => {
    expect(numbersIn({ data: [[0.1, 0.2]] }, 2)).toEqual([0.1, 0.2]);
    expect(() => numbersIn({ data: [[0.1, 0.2]] }, 3)).toThrow('needs 3');
    for (const wrong of [null, {}, { data: [] }, { data: [['a']] }]) expect(() => numbersIn(wrong)).toThrow('no numbers');
  });
  it('checks a filter before it is sent', () => {
    expect(filterOf('  ')).toBeUndefined();
    expect(filterOf('{}')).toBeUndefined();
    expect(filterOf('{"category": {"$in": ["a"]}}')).toEqual({ category: { $in: ['a'] } });
    for (const wrong of ['{a}', '[]', '"a"', 'null', '{"$and": 1}', '{"a|b": 1}', JSON.stringify({ a: 'ä'.repeat(1100) })]) expect(() => filterOf(wrong), wrong.slice(0, 20)).toThrow();
  });
  it('knows which fields cannot be found', () => {
    expect(notIndexed({ category: 'a', colour: 'red' }, [text])).toEqual(['colour']);
    expect(notIndexed({ shop: { city: 'x' } }, [{ propertyName: 'shop.city', indexType: 'string' }])).toEqual([]);
    expect(notIndexed(undefined, [])).toEqual([]);
  });
  it.each(['', '0', '51', '1.5', 'x'])('refuses “%s” results', (count) => expect(() => countOf(count)).toThrow());
  it('takes up to 50', () => expect(countOf('50')).toBe(50));
  it('writes an example for every kind of field', () => {
    for (const [indexType] of FILTER_TYPES) expect(filterOf(exampleFor({ propertyName: 'a', indexType }))).toBeTruthy();
    expect(exampleFor(price)).toContain('$gte');
  });
  it('writes metadata in one line', () => expect([inShort({ a: 1, b: { c: true } }), inShort(null)]).toEqual(['a: 1, b: {"c":true}', '']));
});

describe('filters', () => {
  it.each(['', '$a', 'a"b', 'a|b', '.a', 'a.', 'a..b', 'category', 'x'.repeat(513)])('refuses the name “%s”', (name) => expect(filterNameProblem(name, [text])).not.toBeNull());
  it('takes nested names', () => expect(filterNameProblem('shop.city', [text])).toBeNull());
});

describe('deleting many vectors', () => {
  const ids = Array.from({ length: 250 }, (_, n) => `v${n}`);
  it('sends no more than Cloudflare takes at once', async () => {
    const send = vi.fn(async (_part: string[]) => {});
    await inParts(ids, send);
    expect(send.mock.calls.map(([part]) => part.length)).toEqual([100, 100, 50]);
    expect(send.mock.calls.flatMap(([part]) => part)).toEqual(ids);
  });
  it('says how far it came, and does not go on', async () => {
    const send = vi.fn(async (part: string[]) => { if (part[0] === 'v100') throw new Error('Too busy.'); });
    await expect(inParts(ids, send)).rejects.toThrow('Only the first 100 of 250 vectors are being deleted. Too busy.');
    expect(send).toHaveBeenCalledTimes(2);
    await expect(inParts(['a'], async () => { throw new Error('No.'); })).rejects.toThrow(/^No\.$/);
  });
});

describe('use of the account', () => {
  it('charges only what Workers Paid does not include', () => {
    expect(vectorCost(50e6, 10e6)).toBe(0);
    expect(vectorCost(150e6, 210e6)).toBeCloseTo(1.1);
  });
  it('takes the latest figure of each index, in any order', () => {
    const row = (indexName: string, date: string, vectorCount: number) => ({ max: { storedVectorDimensions: vectorCount * 2, vectorCount }, dimensions: { indexName, date } });
    expect([...latest([row('a', '2026-12-01', 1), row('b', '2026-12-02', 7), row('a', '2026-12-03', 3)])].map(([name, m]) => [name, m.vectorCount])).toEqual([['a', 3], ['b', 7]]);
  });
  it('does not count an index that was deleted', () => {
    const row = (indexName: string, storedVectorDimensions: number) => ({ max: { storedVectorDimensions, vectorCount: 1 }, dimensions: { indexName, date: '2026-12-01' } }), stored = latest([row('a', 5), row('gone', 100)]);
    expect([keptNow(stored, ['a']), keptNow(stored, []), keptNow(stored)]).toEqual([5, 0, 105]);
  });
});
