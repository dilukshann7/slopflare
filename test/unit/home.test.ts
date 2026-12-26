import { describe, expect, it } from 'vitest';
import { add, addBriefs, answered, briefOf, briefs, busiest, byDate, change, changeText, chunk, commonError, greeting, lasting, modern, period, ranking, readDays, ruler, type Day } from '../../src/renderer/src/lib/home';

const NONE: Day['by'] = { countries: {}, statuses: {}, contents: {}, browsers: {}, http: {}, tls: {} };
const day = (requests: number, extra: Partial<Day> = {}): Day => ({ requests, cached: 0, bytes: 0, cachedBytes: 0, encrypted: 0, threats: 0, pageViews: 0, visitors: 0, by: NONE, ...extra });

describe('overview', () => {
  it.each([[0, 'Good evening'], [4, 'Good evening'], [5, 'Good morning'], [11, 'Good morning'], [12, 'Good afternoon'], [17, 'Good afternoon'], [18, 'Good evening'], [23, 'Good evening']])('greets at %i', (hour, text) => expect(greeting(hour)).toBe(text));

  it('splits time into full UTC days, without today', () => {
    const p = period('7d', Date.parse('2026-03-03T00:30:00Z'));
    expect(p.today).toBe('2026-03-03');
    expect(p.days).toEqual(['2026-02-24', '2026-02-25', '2026-02-26', '2026-02-27', '2026-02-28', '2026-03-01', '2026-03-02']);
    expect(p.before).toHaveLength(7);
    expect([p.before[0], p.before[6]]).toEqual(['2026-02-17', '2026-02-23']);
  });
  it('uses the date in UTC, not the local one', () => expect(period('30d', Date.parse('2026-12-31T23:59:59Z'))).toMatchObject({ today: '2026-12-31' }));
  it('keeps both periods next to each other over 30 days', () => {
    const p = period('30d', Date.parse('2026-12-25T12:00:00Z'));
    expect([p.before[0], p.before[29], p.days[0], p.days[29]]).toEqual(['2026-10-26', '2026-11-24', '2026-11-25', '2026-12-24']);
    expect(new Set([...p.before, ...p.days, p.today]).size).toBe(61);
  });

  it('counts full hours for the last 24 of them', () => {
    const p = period('24h', Date.parse('2026-03-03T00:30:00Z'));
    expect([p.today, p.days[0], p.days[23], p.before[0], p.before[23]]).toEqual(['2026-03-03T00:00:00Z', '2026-03-02T00:00:00Z', '2026-03-02T23:00:00Z', '2026-03-01T00:00:00Z', '2026-03-01T23:00:00Z']);
    expect([lasting(p), lasting(period('7d'))]).toEqual(['24 hours', '7 days']);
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

  it('reads what Cloudflare counts for a day', () => {
    const sum = { requests: 100, cachedRequests: 60, bytes: 1000, cachedBytes: 500, encryptedRequests: 99, threats: 1, pageViews: 12, countryMap: [{ clientCountryName: 'LK', requests: 70 }, { clientCountryName: 'DE', requests: 30 }], responseStatusMap: [{ edgeResponseStatus: 200, requests: 90 }, { edgeResponseStatus: 404, requests: 6 }, { edgeResponseStatus: 522, requests: 4 }], contentTypeMap: [], browserMap: [{ uaBrowserFamily: 'Chrome', pageViews: 12 }], clientHTTPVersionMap: [{ clientHTTPProtocol: 'HTTP/2', requests: 80 }, { clientHTTPProtocol: 'HTTP/1.1', requests: 20 }], clientSSLMap: [{ clientSSLProtocol: 'TLSv1.3', requests: 99 }] };
    const found = readDays([{ dimensions: { slot: '2026-01-01' }, uniq: { uniques: 9 }, sum }]), one = found.get('2026-01-01')!, two = add([one, one]);
    expect([one.cached, one.encrypted, one.visitors, one.by.countries]).toEqual([60, 99, 9, { LK: 70, DE: 30 }]);
    expect([answered(two, 500, 600), answered(two, 400, 500), commonError(two), modern(two)]).toEqual([8, 12, '404', 160]);
    expect(one.by.countries).toEqual({ LK: 70, DE: 30 });
    expect(briefOf(one)).toEqual({ requests: 100, cached: 60, bytes: 1000, broken: 4, pageViews: 12 });
    expect(addBriefs(briefs(['2026-01-01', '2026-01-02'], new Map([['2026-01-01', briefOf(one)]])))).toEqual(briefOf(one));
  });
  it('ranks, and puts those with the same name together', () => {
    expect(ranking({ LK: 5, XX: 3, '': 4, US: 0 }, (id) => (id === 'XX' || !id ? 'Unknown' : id))).toEqual({ list: [{ label: 'Unknown', value: 7 }, { label: 'LK', value: 5 }], total: 12 });
    expect([commonError(day(5)), ranking({}, String)]).toEqual([undefined, { list: [], total: 0 }]);
  });
});
