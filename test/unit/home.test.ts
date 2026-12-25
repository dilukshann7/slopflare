import { describe, expect, it } from 'vitest';
import { add, busiest, byDate, change, changeText, chunk, greeting, period, ruler, type Day } from '../../src/renderer/src/lib/home';

const day = (requests: number, extra: Partial<Day> = {}): Day => ({ requests, cached: 0, bytes: 0, threats: 0, pageViews: 0, visitors: 0, ...extra });

describe('overview', () => {
  it.each([[0, 'Good evening'], [4, 'Good evening'], [5, 'Good morning'], [11, 'Good morning'], [12, 'Good afternoon'], [17, 'Good afternoon'], [18, 'Good evening'], [23, 'Good evening']])('greets at %i', (hour, text) => expect(greeting(hour)).toBe(text));

  it('splits time into full UTC days, without today', () => {
    const p = period(7, Date.parse('2026-03-03T00:30:00Z'));
    expect(p.today).toBe('2026-03-03');
    expect(p.days).toEqual(['2026-02-24', '2026-02-25', '2026-02-26', '2026-02-27', '2026-02-28', '2026-03-01', '2026-03-02']);
    expect(p.before).toHaveLength(7);
    expect([p.before[0], p.before[6]]).toEqual(['2026-02-17', '2026-02-23']);
  });
  it('uses the date in UTC, not the local one', () => expect(period(30, Date.parse('2026-12-31T23:59:59Z'))).toMatchObject({ today: '2026-12-31' }));
  it('keeps both periods next to each other over 30 days', () => {
    const p = period(30, Date.parse('2026-12-25T12:00:00Z'));
    expect([p.before[0], p.before[29], p.days[0], p.days[29]]).toEqual(['2026-10-26', '2026-11-24', '2026-11-25', '2026-12-24']);
    expect(new Set([...p.before, ...p.days, p.today]).size).toBe(61);
  });

  it('compares only when there is something to compare with', () => {
    expect(change(150, 100)).toBe(50);
    expect(change(0, 100)).toBe(-100);
    expect(change(5, 0)).toBeNull();
    expect(change(5, undefined)).toBeNull();
  });
  it.each([[12.345, '12.3%'], [-12.345, '12.3%'], [0, '0%'], [0.04, '<0.1%'], [250.4, '250%'], [12_000, '>999%']])('writes a change of %d', (value, text) => expect(changeText(value)).toBe(text));

  it.each([0, 1, 3, 7, 42, 99, 100, 101, 268_400, 299_900, 1_000_000, 4.6e9, 987_654_321])('draws a ruler for %d', (max) => {
    const { end, ticks } = ruler(max);
    expect(end).toBeGreaterThan(max);
    expect(ticks[0]).toBe(0);
    expect(ticks.at(-1)).toBeLessThan(end);
    expect(ticks.length).toBeLessThanOrEqual(6);
    expect(ticks.every(Number.isInteger)).toBe(true);
    expect(ticks.length >= 2 || max < 1).toBe(true);
  });
  it('leaves room after a value that ends close to a mark', () => expect(ruler(299_900)).toEqual({ end: 400_000, ticks: [0, 100_000, 200_000, 300_000] }));

  it('finds the busiest days', () => {
    expect([...busiest([5, 9, 1, 8, 2, 3, 4])].sort()).toEqual([1, 3]);
    expect(busiest(Array.from({ length: 30 }, (_, i) => i)).size).toBe(8);
    expect(busiest([0, 0, 0]).size).toBe(0);
  });
  it('groups domains for the query limit', () => {
    expect(chunk(Array.from({ length: 23 }, (_, i) => i), 10).map((c) => c.length)).toEqual([10, 10, 3]);
    expect(chunk([], 10)).toEqual([]);
  });
  it('fills in days without traffic and adds up domains', () => {
    const a = new Map([['2026-01-01', day(10, { cached: 4, visitors: 2 })]]);
    const b = new Map([['2026-01-01', day(5, { cached: 1, visitors: 3 })], ['2026-01-03', day(1)]]);
    const days = byDate(['2026-01-01', '2026-01-02', '2026-01-03'], [a, b]);
    expect(days.map((d) => d.requests)).toEqual([15, 0, 1]);
    expect(add(days)).toEqual(day(16, { cached: 5, visitors: 5 }));
    expect(add([])).toEqual(day(0));
  });
});
