import { describe, expect, it, vi } from 'vitest';
import { containerQuery, gbSeconds, gibHours, stretch } from '../../src/renderer/src/lib/compute-figures';
import { roomOf, stopText } from '../../src/renderer/src/lib/compute';
import { costText, momentProblem, readRef, refField, refFrom, refTarget, refText, shownValue } from '../../src/renderer/src/lib/durable';
import { joinEvents, mailFilter, olderThan, type MailEvent } from '../../src/renderer/src/lib/email';
import { countOf, eventName, inUnit, LIMITS, readTime, sourceOf, subscriptionBody, subscriptionProblem, timeText, wayOf, type Operations } from '../../src/renderer/src/lib/queues';
import { daysText, flowOf, keptShorter, readDays, stepsIn, type Node } from '../../src/renderer/src/lib/workflows';

// Some of them stand beside code that asks Cloudflare.
vi.hoisted(() => { (globalThis as { window?: unknown }).window = { slopflare: {} }; });

const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR;

describe('lengths and amounts', () => {
  it.each([[0.4, '0.40 ms'], [340, '340 ms'], [12_000, '12 s'], [90_000, '90 s'], [5 * MIN, '5 min'], [3 * HOUR, '3 h'], [4 * DAY, '4 days'], [null, '–'], [undefined, '–'], [Number.NaN, '–']])('writes %s milliseconds as %s', (n, text) => expect(stretch(n)).toBe(text));
  it('writes what Cloudflare bills', () => {
    expect([gbSeconds(13), gbSeconds(undefined), gibHours(2 ** 30 * 3600 * 25), gibHours(null)]).toEqual(['13 GB-s', '–', '25 GiB-hours', '–']);
  });
});

describe('queues', () => {
  it('writes times in the largest unit that fits', () => {
    expect([345_600, 86_400, 5400, 90, 0].map(timeText)).toEqual(['4 days', '1 day', '90 minutes', '90 seconds', '0 seconds']);
    expect(inUnit(7200)).toEqual([2, 3600]);
  });
  it('takes only times that Cloudflare allows', () => {
    const keep = LIMITS.message_retention_period, wait = LIMITS.delivery_delay;
    expect(readTime('14', 86_400, keep)).toBe(1_209_600);
    expect(readTime('1.5', 86_400, keep)).toBe(129_600);
    expect(readTime('0', 1, wait)).toBe(0);
    expect(readTime('15', 86_400, keep)).toBe('Choose at most 14 days.');
    expect(readTime('30', 1, keep)).toBe('Choose at least 1 minute.');
    for (const text of ['', ' ', 'two', '-1', '0.3']) expect(readTime(text, 1, wait), text).toBe('Enter a number.');
  });
  it('knows how a message left the queue', () => {
    const op = (actionType: string, outcome = 'none', count = 1): Operations => ({ count, dimensions: { actionType, outcome } });
    expect([op('WriteMessage'), op('ReadMessage'), op('DeleteMessage', 'success'), op('DeleteMessage', 'dlq'), op('DeleteMessage', 'fail'), op('Other')].map(wayOf)).toEqual(['in', 'read', 'done', 'moved', 'lost', null]);
    expect(countOf([op('DeleteMessage', 'success', 4), op('DeleteMessage', 'dlq', 2), op('DeleteMessage', 'success', 3)], 'done')).toBe(7);
  });
  it('asks for everything that an event subscription needs', () => {
    const draft = { name: ' Builds ', type: 'workersBuilds.worker', of: '', events: ['build.failed'] };
    expect(subscriptionProblem({ ...draft, name: ' ' })).toBe('Enter a name.');
    expect(subscriptionProblem(draft)).toBe('Choose the worker.');
    expect(subscriptionProblem({ ...draft, of: 'shop', events: [] })).toBe('Choose at least one event.');
    expect(subscriptionProblem({ ...draft, type: 'r2' })).toBeNull();
    expect(subscriptionBody({ ...draft, of: 'shop' }, 'q1')).toEqual({ name: 'Builds', enabled: true, source: { type: 'workersBuilds.worker', worker_name: 'shop' }, events: ['build.failed'], destination: { type: 'queues.queue', queue_id: 'q1' } });
  });
  it('names events in both ways in which Cloudflare writes them, and those that it does not know', () => {
    expect([eventName('r2', 'bucket.created'), eventName('r2', 'cf.r2.bucket.created'), eventName('images', 'image.uploaded')]).toEqual(['Bucket created', 'Bucket created', 'Image uploaded']);
    expect(sourceOf({ type: 'workflows.workflow', workflow_name: 'orders' })).toBe('orders');
  });
});

describe('Durable Objects', () => {
  const id = 'ab'.repeat(32);
  it('tells an ID from a name, and keeps a name exactly as it is', () => {
    expect(readRef(` ${id.toUpperCase()} `, 'eu')).toEqual({ id });
    expect(readRef(' room 1', 'eu')).toEqual({ name: ' room 1', place: 'eu' });
  });
  it.each([{ id }, { name: 'lobby', place: 'none' as const }, { name: 'eu:odd:name\nwith a line', place: 'fedramp' as const }, { name: '', place: 'none' as const }])('finds the same object again from the address', (ref) => expect(refFrom(refText(ref))).toEqual(ref));
  it('asks for an object as the API wants it', () => {
    expect(refTarget({ id })).toEqual({ durable_object_id: id });
    expect(refTarget({ name: 'lobby', place: 'eu' })).toEqual({ durable_object_name: 'lobby', jurisdiction: 'eu' });
    expect([refField(), refField({ id }), refField({ name: 'x', place: 'none' })]).toEqual([undefined, 'objectId', 'name']);
  });
  it('shows bytes by their size, and says what a query cost', () => {
    expect([shownValue([255]), shownValue(Array(20).fill(1)), shownValue(null), shownValue('a')]).toEqual(['1 byte: ff', `20 bytes: ${Array(16).fill('01').join(' ')} …`, null, 'a']);
    const result = (read: number, written: number) => ({ columns: [], rows: [], meta: { rows_read: read, rows_written: written } });
    expect([costText([result(1, 0)]), costText([result(100, 1), result(28, 2)])]).toEqual(['1 row read', '128 rows read, 3 rows written']);
  });
  it('exports only moments of the last 30 days', () => {
    const now = Date.parse('2026-12-20T12:00:00Z');
    expect(momentProblem('2026-12-01T00:00:00Z', now)).toBeNull();
    expect(momentProblem('2026-12-21T00:00:00Z', now)).toBe('Choose a time in the past.');
    expect(momentProblem('2026-11-01T00:00:00Z', now)).toMatch(/last 30 days/);
    expect(momentProblem('', now)).toBe('Choose a day and a time.');
  });
});

describe('containers', () => {
  it('know how much one instance has', () => {
    expect(roomOf({ instance_type: 'basic' })).toEqual({ memory: 2 ** 30, disk: 4e9 });
    expect(roomOf({ memory_mib: 512, disk: { size_mb: 3000 } })).toEqual({ memory: 512 * 2 ** 20, disk: 3e9 });
    expect(roomOf({ instance_type: 'new-type' })).toEqual({ memory: undefined, disk: undefined });
    expect(roomOf(null)).toEqual({ memory: undefined, disk: undefined });
  });
  it('say why an instance stopped', () => {
    expect([{ exit_code: 0 }, { exit_code: 137 }, { exit_code: 2 }, { shutdown_signal: 15 }, {}].map(stopText)).toEqual(['Ended without an error', 'Exit code 137, stopped by force', 'Exit code 2', 'Signal 15', 'Without an exit code']);
  });
  it('look for the lines of one container by its ID, and for words only in the messages', () => {
    const body = containerQuery({ from: 1000.4, to: 2000 }, { words: 'a "b"', errors: false, id: 'app-1' }, 'last');
    expect(body).toMatchObject({ view: 'events', dry: true, offset: 'last', timeframe: { from: 1000, to: 2000 }, parameters: { datasets: ['containers'], needle: { value: 'app-1' }, filters: [{ key: '$metadata.message', operation: 'includes', type: 'string', value: 'a "b"' }] } });
    expect(containerQuery({ from: 1, to: 2 }, { words: '', errors: false }).parameters).toEqual({ filters: [], datasets: ['containers'] });
  });
});

describe('workflows', () => {
  it('take only whole days that the plan allows', () => {
    expect([readDays('1'), readDays(' 30 ')]).toEqual([DAY, 30 * DAY]);
    for (const text of ['', '0', '31', '2.5', '-1', 'week']) expect(readDays(text), text).toMatch(/from 1 to 30/);
    expect([daysText(DAY), daysText(7 * DAY), daysText(5 * MIN), daysText()]).toEqual(['1 day', '7 days', '5 min', '']);
  });
  it('are kept for a shorter time than so far', () => {
    const kept = (success: number, error: number) => ({ success_retention: success * DAY, error_retention: error * DAY });
    // Without a time, older workflows keep their runs for 30 days.
    expect([kept(14, 30), kept(30, 7), kept(30, 30)].map((next) => keptShorter(undefined, next))).toEqual([true, true, false]);
    expect([kept(14, 14), kept(7, 14), kept(6, 14)].map((next) => keptShorter(kept(7, 14), next))).toEqual([false, false, true]);
  });
  const step = (name: string): Node => ({ type: 'step_do', name, config: { retries: { limit: 3 }, timeout: 60_000 } });
  it('draw functions where they are called, but never for ever', () => {
    const flow = flowOf([{ type: 'function_call', name: 'again' }], { again: { name: 'again', nodes: [step('one'), { type: 'function_call', name: 'again' }] } });
    expect(flow).toEqual([{ kind: 'function', title: 'again', about: 'A function of the code', parts: [{ items: [{ kind: 'step', title: 'one', about: 'Tried again up to 3 times, at most 1 minute', parts: [] }] }] }]);
    expect(stepsIn(flow)).toBe(1);
  });
  it('leave out what has no steps, and look through what they do not know', () => {
    expect(flowOf([{ type: 'if', branches: [{ condition: 'a', nodes: [] }] }, { type: 'try', try_block: { nodes: [] }, catch_block: null }, { type: 'function_call', name: 'gone' }])).toEqual([]);
    expect(flowOf([{ type: 'start', nodes: [{ type: 'made_next_year', nodes: [step('inside')] }] }]).map((f) => f.title)).toEqual(['inside']);
    expect(flowOf([{ type: 'step_do', name: '' }])[0].title).toBe('Step');
  });
  it('name the ways of a decision', () => {
    const [choice] = flowOf([{ type: 'switch', discriminant: 'order.kind', branches: [{ condition: "'gift'", nodes: [step('wrap')] }, { condition: null, nodes: [] }] }]);
    expect(choice.title).toBe('Depends on order.kind');
    expect(choice.parts.map((p) => [p.label, p.items.length])).toEqual([["Is 'gift'", 1], ['Otherwise', 0]]);
  });
});

describe('messages that were sent', () => {
  const event = (n: number, extra: Partial<MailEvent> = {}) => ({ datetime: `2026-12-01T00:00:${String(n).padStart(2, '0')}Z`, sessionId: `s${n}`, messageId: `m${n}`, to: 'a@example.com', status: 'delivered', ...extra }) as MailEvent;
  it('are looked for with values that never become a part of the query', () => {
    expect(mailFilter([])).toEqual({ declare: '', text: '', variables: {} });
    expect(mailFilter([{ field: 'to', op: 'has', value: '100%_"} ) {' }, { field: 'status', op: 'not', value: 'delivered' }, { field: 'unknown', op: 'is', value: 'x' }])).toEqual({
      declare: ', $f0: string!, $f1: string!', text: ', AND: [{ to_like: $f0 }, { status_neq: $f1 }]', variables: { f0: '%100\\%\\_"} ) {%', f1: 'delivered' },
    });
  });
  it('are put together from pages that overlap', () => {
    const first = [event(9), event(8), event(7)], second = [event(7), event(7, { to: 'b@example.com' }), event(6)];
    expect(joinEvents([first, second])).toHaveLength(5);
    expect(olderThan(first, 3)).toBe(event(7).datetime);
    expect(olderThan(second, 4)).toBeUndefined();
    // Asking again from the same moment would never end.
    expect(olderThan([event(5), event(5, { to: 'b@example.com' })], 2)).toBeUndefined();
  });
});
