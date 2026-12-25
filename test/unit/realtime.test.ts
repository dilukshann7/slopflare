import { describe, expect, it } from 'vitest';
import * as r from '../../src/renderer/src/lib/realtime';

const NOW = Date.parse('2026-12-04T10:00:00Z');

describe('RealtimeKit', () => {
  it('knows when there is another page', () => {
    expect(r.morePages({ data: [1], paging: { total_count: 60 } }, 25)).toBe(true);
    expect(r.morePages({ data: [1], paging: { total_count: 25 } }, 25)).toBe(false);
    expect(r.morePages({ data: Array(25).fill(1) }, 25)).toBe(true);
    expect(r.morePages({ data: [1] }, 1)).toBe(false);
  });
  it('fills days without sessions', () => {
    const days = r.lastDays(3, NOW);
    expect(days).toEqual(['2026-12-02', '2026-12-03', '2026-12-04']);
    expect(r.byDay(days, [{ day: '2026-12-03T00:00:00Z', total_sessions: 4 }], 'total_sessions')).toEqual([0, 4, 0]);
    expect(r.byDay(days, undefined, 'total_sessions')).toEqual([0, 0, 0]);
  });
  it.each([[95, '1 h 35 min'], [120, '2 h'], [12.4, '12 min'], [0.4, 'under 1 min'], [0, '0 min'], [null, '\u2013']])('%s minutes are %s', (n, text) => expect(r.minutes(n)).toBe(text));
  it('offers a recording only while its address works', () => {
    expect(r.canDownload({ id: 'a', download_url: 'https://example.com/a.mp4', download_url_expiry: '2026-12-05T00:00:00Z' }, NOW)).toBe(true);
    expect(r.canDownload({ id: 'a', download_url: 'https://example.com/a.mp4', download_url_expiry: '2026-12-03T00:00:00Z' }, NOW)).toBe(false);
    expect(r.canDownload({ id: 'a', download_url: null }, NOW)).toBe(false);
    expect([r.recordingState('UPLOADED')[1], r.recordingState('NEW_WORD')[1], r.recordingState()[1]]).toEqual(['Ready', 'NEW_WORD', 'Unknown']);
  });
  it('checks a webhook', () => {
    const hook = { name: 'Hook', url: 'https://example.com/in', events: ['meeting.started'] };
    expect(r.webhookProblem(hook)).toBeNull();
    expect(r.webhookProblem({ ...hook, name: ' ' })).toContain('name');
    expect(r.webhookProblem({ ...hook, url: 'example.com' })).toContain('https://');
    expect(r.webhookProblem({ ...hook, events: [] })).toContain('event');
    expect([r.eventName('meeting.started'), r.eventName('meeting.unheard')]).toEqual(['A session starts', 'meeting.unheard']);
  });
  it('counts from the first of the month in UTC', () => expect(r.monthStart(NOW)).toBe('2026-12-01T00:00:00Z'));
});
