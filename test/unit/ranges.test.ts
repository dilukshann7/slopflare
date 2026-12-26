import { describe, expect, it } from 'vitest';
import { average, course, finest, pct, pointNames, rangeOf, share, split, top, total } from '../../src/renderer/src/lib/ranges';
import { withFilter } from '../../src/renderer/src/lib/filters';

const NOW = Date.parse('2026-12-25T17:42:31.500Z');

describe('time ranges', () => {
  it('end with the unit that is still running, and compare with as much time before', () => {
    const day = rangeOf('24h', NOW);
    expect(day).toMatchObject({ since: '2026-12-24T18:00:00Z', until: '2026-12-25T17:42:31Z', before: '2026-12-23T18:17:29Z', field: 'datetimeHour' });
    expect([day.points.length, new Date(day.points.at(-1)!).toISOString()]).toEqual([24, '2026-12-25T17:00:00.000Z']);
    const month = rangeOf('30d', NOW);
    expect(month).toMatchObject({ since: '2026-11-26T00:00:00Z', firstDay: '2026-11-26', lastDay: '2026-12-25', field: 'date' });
    expect([month.points.length, rangeOf('7d', NOW).points.length, rangeOf('3d', NOW).points.length, rangeOf('1h', NOW).points.length]).toEqual([30, 28, 24, 12]);
    for (const id of ['1h', '24h', '3d', '7d', '30d'] as const) expect(new Set(pointNames(rangeOf(id, NOW))).size).toBe(rangeOf(id, NOW).points.length);
  });

  it('puts what Cloudflare answers into its point, and knows the difference between nothing and zero', () => {
    const range = rangeOf('7d', NOW), group = (t: string, value: number | null) => ({ t, value });
    const groups = [group(range.since, 4), group('2026-12-25T17:00:00Z', 2), group('2026-12-25T16:00:00Z', 5), group('2020-01-01T00:00:00Z', 99), group('2026-12-25T15:00:00Z', null)];
    const sums = course(range, groups, (g) => g.t, (g) => g.value, 'sum');
    expect([sums[0], sums[1], sums.at(-1), total(sums)]).toEqual([4, 0, 7, 11]);
    expect(course(range, groups, (g) => g.t, (g) => g.value, 'max').slice(-2)).toEqual([null, 5]);
    expect(course(range, groups, (g) => g.t, (g) => g.value, 'last').at(-1)).toBe(2);
    expect(course(rangeOf('30d', NOW), [group('2026-12-25', 3), group('2026-11-26', 1)], (g) => g.t, (g) => g.value, 'sum')).toEqual([1, ...Array(28).fill(0), 3]);
  });

  it('compares with a time that is as long as the current one, also while an hour is running', () => {
    for (const id of ['1h', '24h', '3d', '7d', '30d'] as const) for (const minutes of [0, 1, 17, 59]) {
      const { before, since, until } = rangeOf(id, NOW + minutes * 60_000), [a, b, c] = [before, since, until].map(Date.parse);
      expect(b - a).toBe(c - b);
    }
  });

  it('never puts medians or averages of several hours together as if they were equally heavy', () => {
    const range = rangeOf('7d', NOW), each = finest(range), busy = { t: '2026-12-25T16:00:00Z', ms: 10, count: 99 }, quiet = { t: '2026-12-25T17:00:00Z', ms: 4000, count: 1 };
    expect([each.points.length, each.points[0], each.since, each.step]).toEqual([168, range.points[0], range.since, 3_600_000]);
    expect(course(each, [quiet, busy], (g) => g.t, (g) => g.ms, 'last').slice(-3)).toEqual([null, 10, 4000]);
    expect(average(range, [busy, quiet], (g) => g.t, (g) => g.ms, (g) => g.count).slice(-2)).toEqual([null, 49.9]);
    expect(average(range, [busy, { ...quiet, count: 0 }], (g) => g.t, (g) => (g.count ? g.ms : null), (g) => g.count).at(-1)).toBe(10);
    for (const id of ['1h', '24h', '30d'] as const) expect(finest(rangeOf(id, NOW)).points).toEqual(rangeOf(id, NOW).points);
    expect(new Set(pointNames(each)).size).toBe(168);
  });

  it('shows the largest groups one by one, and adds up the others', () => {
    const range = rangeOf('24h', NOW), at = range.since;
    const groups = Object.entries({ a: 9, b: 8, c: 7, d: 2, e: 1, f: 0 }).map(([name, n]) => ({ name, n, at }));
    const lines = split(range, groups, (g) => g.at, (g) => g.name, (g) => g.n);
    expect(lines.map((l) => [l.name, l.values[0]])).toEqual([['a', 9], ['b', 8], ['c', 7], ['All others', 3]]);
    expect(split(range, groups.slice(0, 4), (g) => g.at, (g) => g.name, (g) => g.n).map((l) => l.name)).toEqual(['a', 'b', 'c', 'd']);
    expect(top([...groups, { name: 'e', n: 20, at }], (g) => g.name.toUpperCase(), (g) => g.n, (g) => g.name)[0]).toEqual({ id: 'e', label: 'E', value: 21 });
    expect([share(1, 4), share(0, 0), pct(12.345), pct(0.123), pct(null)]).toEqual([25, null, '12.3%', '0.12%', '\u2013']);
  });
});

describe('filters', () => {
  it('has each of them once, and only one value that a field must have', () => {
    const is = (value: string) => ({ field: 'country', op: 'is' as const, value }), not = { field: 'country', op: 'not' as const, value: 'LK' };
    expect(withFilter([is('DE'), not], is('FR'))).toEqual([not, is('FR')]);
    expect(withFilter([not], { ...not })).toEqual([not]);
    expect(withFilter([not], { ...not, value: 'IN' })).toHaveLength(2);
  });
});
