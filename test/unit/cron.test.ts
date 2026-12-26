import { describe, expect, it } from 'vitest';
import { cronProblem, nextRuns } from '../../src/renderer/src/lib/cron';

const NOW = Date.parse('2026-12-25T17:42:31Z');
const next = (cron: string, count = 1) => nextRuns(cron, count, NOW).map((t) => new Date(t).toISOString().slice(0, 16));

describe('cron triggers', () => {
  it.each([
    ['* * * * *', '2026-12-25T17:43'], ['*/30 * * * *', '2026-12-25T18:00'], ['*/45 * * * *', '2026-12-25T17:45'], ['45 * * * *', '2026-12-25T17:45'], ['0 17 * * sun', '2026-12-27T17:00'], ['0 17 * * 1', '2026-12-27T17:00'],
    ['10 7 * * mon-fri', '2026-12-28T07:10'], ['10 7 * * 2-6', '2026-12-28T07:10'], ['0 15 1 * *', '2027-01-01T15:00'], ['0 18 * * 6L', '2026-12-25T18:00'], ['0 12 * * friL', '2027-01-29T12:00'], ['59 23 LW * *', '2026-12-31T23:59'],
    ['0 0 L * *', '2026-12-31T00:00'], ['0 9 15W * *', '2027-01-15T09:00'], ['0 9 * * mon#1', '2027-01-04T09:00'], ['0 0 29 FEB *', '2028-02-29T00:00'], ['5,10 3-4 * jan *', '2027-01-01T03:05'],
    ['0 0 L-3 * *', '2026-12-28T00:00'], ['0 9 L-4W * *', '2026-12-28T09:00'], ['0 6 * * L', '2026-12-26T06:00'],
  ])('%s runs next at %s', (cron, at) => expect(next(cron)).toEqual([at]));

  it('lists several runs', () => expect(next('0 3,15 * * *', 3)).toEqual(['2026-12-26T03:00', '2026-12-26T15:00', '2026-12-27T03:00']));

  it('moves to the working day in the same month', () => {
    const at = (cron: string, from: string) => new Date(nextRuns(cron, 1, Date.parse(from))[0]).toISOString().slice(0, 10);
    // 1 August 2026 is a Saturday, 31 January 2027 a Sunday.
    expect(at('0 0 1W * *', '2026-07-31T12:00:00Z')).toBe('2026-08-03');
    expect(at('0 0 LW * *', '2027-01-02T00:00:00Z')).toBe('2027-01-29');
  });

  // Cloudflare's own parser takes them, but nothing says exactly when they run.
  it.each(['0 22-2 * * *', '50-10 * * * *', '0 9 * * FRI-MON', '0 9 * * 7-1', '0 0 * NOV-FEB *', '0 0 30-1 * *', '0 22-4/2 * * *', '0 1,22-2 * * *'])('takes %s, but says nothing about its next time', (cron) => {
    expect(cronProblem(cron)).toBeNull();
    expect(next(cron)).toEqual([]);
  });

  it('says nothing where it cannot know', () => {
    expect(next('0 0 1 * mon')).toEqual([]);
    expect(next('0 0 31 FEB *')).toEqual([]);
    expect(next('0 0 L-29 FEB *')).toEqual([]);
  });

  it('names the part that is wrong', () => {
    expect(cronProblem('*/5 * * * *')).toBeNull();
    for (const [cron, word] of [['* * * *', 'five'], ['60 * * * *', 'minute'], ['* 24 * * *', 'hour'], ['* * 32 * *', 'day'], ['* * * 13 *', 'month'], ['* * * * 0', 'weekday'], ['*/0 * * * *', 'minute'], ['5-60 * * * *', 'minute'], ['* 24-2 * * *', 'hour'], ['* * L-31 * *', 'day'], ['* * L-0 * *', 'day'], ['* * 3,L * *', 'day'], ['1/2/3 * * * *', 'minute'], ['x * * * *', 'minute']]) expect(cronProblem(cron), cron).toContain(word);
  });
});
