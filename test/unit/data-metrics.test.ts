import { describe, expect, it, vi } from 'vitest';
import { addLevels, bits, classOf, delta, droppedName, hitShare, level, measured, ms, queryHint, readUsageName, speeds, type D1Query } from '../../src/renderer/src/lib/data-metrics';
import { rangeOf } from '../../src/renderer/src/lib/ranges';
import { usageName } from '../../src/renderer/src/lib/storage';

vi.hoisted(() => vi.stubGlobal('window', {}));
const now = Date.parse('2026-12-10T12:30:00Z'), day = rangeOf('24h', now), month = rangeOf('30d', now);

describe('figures over time', () => {
  it('keep the last reading until there is a new one', () => {
    const read = (time: string, value: number) => ({ time, value });
    const values = level(day, [read('2026-12-10T10:20:00Z', 30), read('2026-12-10T01:00:00Z', 20), read('2026-12-08', 10)], (g) => g.time, (g) => g.value);
    expect(values.length).toBe(24);
    expect([values[0], values.at(-3), values.at(-1)]).toEqual([10, 30, 30]);
    expect(values.filter((v) => v === 20).length).toBe(9);
  });
  it('have nothing to show before the first reading', () => {
    expect(level(day, [{ t: '2026-12-10T11:00:00Z' }], (g) => g.t, () => 5).slice(-3)).toEqual([null, 5, 5]);
    expect(addLevels([[null, 1, 2], [null, null, 3]])).toEqual([null, 1, 5]);
    expect(addLevels([])).toEqual([]);
  });
  it('are compared only where Cloudflare still has the time before', () => {
    expect([delta(day, 150, 100), delta(day, undefined, 100), delta(month, 150, 100), delta(day, 5, undefined)]).toEqual(['+50%', '\u2212100%', null, null]);
  });
  it('leave out what could not be measured', () => {
    expect([-1, 0, 12, null, undefined].map(measured)).toEqual([null, 0, 12, null, null]);
    expect([0, 0.0421, 12.34, 9999, 12_500, null].map(ms)).toEqual(['0 ms', '0.04 ms', '12.3 ms', '9,999 ms', '12.5 s', '\u2013']);
  });
  it('turn bytes into the speed of the time that has passed', () => {
    const amounts = day.points.map(() => 0);
    amounts[22] = 3600 * 125_000; amounts[23] = 1800 * 125_000;
    expect(speeds(day, amounts, now).slice(-3)).toEqual([0, 1e6, 1e6]);
    expect([0, 999, 1e6, 1e11, null].map(bits)).toEqual(['0 bit/s', '999 bit/s', '1 Mbit/s', '100 Gbit/s', '\u2013']);
  });
});

describe('queries of D1', () => {
  const q = (change: Partial<D1Query>): D1Query => ({ query: 'SELECT * FROM t WHERE a = ?', executions: 10, avg_duration_ms: 1, total_duration_ms: 10, rows_read: 10, rows_returned: 10, rows_written: 0, ...change });
  it('that read what they return need no advice', () => {
    expect(queryHint(q({}))).toBeNull();
    // A small table is read quickly, with or without an index.
    expect(queryHint(q({ rows_read: 500, rows_returned: 1 }))).toBeNull();
    expect(queryHint(q({ executions: 0, rows_read: 0 }))).toBeNull();
  });
  it('that read far too much get some', () => {
    expect(queryHint(q({ rows_read: 50_000 }))).toMatch(/^It reads 5,000 rows for every row that it returns\. An index/);
    expect(queryHint(q({ rows_read: 50_000, rows_returned: 0 }))).toMatch(/^It reads 5,000 rows each time and mostly returns none\./);
    expect(queryHint(q({ query: 'UPDATE t SET b = ? WHERE a = ?', rows_read: 50_000, rows_returned: 0, rows_written: 20 }))).toMatch(/for every row that it writes/);
    expect(queryHint(q({ query: 'select COUNT(*) from t', rows_read: 50_000 }))).toMatch(/only to count them/);
  });
});

it('sorts operations of R2 by what they cost', () => {
  expect(['PutObject', 'ListObjects', 'UploadPart', 'GetObject', 'HeadObject', 'DeleteObject', 'AbortMultipartUpload', 'SomethingNew'].map(classOf)).toEqual(['a', 'a', 'a', 'b', 'b', 'free', 'free', undefined]);
});
it('reads the names that figures have for buckets', () => {
  for (const [name, place] of [['media', 'default'], ['media-2', 'eu'], ['a-b', 'fedramp-high']]) expect(readUsageName(usageName(name, place))).toEqual({ name, jurisdiction: place });
});
it('counts only what could come from the cache of Hyperdrive', () => {
  const g = (cacheStatus: string, count: number) => ({ count, dimensions: { cacheStatus } });
  expect([hitShare([g('hit', 3), g('miss', 1), g('transaction', 50)]), hitShare([g('disabled', 9)]), hitShare([])]).toEqual([75, null, null]);
});
it('names reasons that it does not know', () => expect([droppedName('null_value'), droppedName('too_large')]).toEqual(['A needed value is empty', 'Too large']));
