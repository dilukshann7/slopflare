import { describe, expect, it } from 'vitest';
import {
  chartQuery, condition, daysUntil, entryOf, eventsQuery, extras, filterFields, filterValue, flat, frameOf, frameProblem, groupLabel, groupQuery, groupsOf, isEmpty, limitNote, lineTime, marksOf, millis, momentNames, NOTHING, openSteps, pointsOf, runQuery, runsOf, spanLabel, stackOnly, stacksOf, startLabel, startOf, stepOf, stepsOf, ticksOf, took,
  tracesQuery, usageOf, utc, type Look, type TelemetryEvent, type UsageLimit,
} from '../../src/renderer/src/lib/observability';

const NOW = Date.parse('2026-12-25T17:42:31.500Z'), HOUR = 3_600_000;
const day = { from: NOW - 24 * HOUR, to: NOW };

describe('time', () => {
  it('splits every range into a number of bars that can be read', () => {
    for (const [hours, step, bars] of [[0.25, 30_000, 31], [1, 60_000, 61], [24, 30 * 60_000, 49], [72, 2 * HOUR, 37], [168, 3 * HOUR, 57]]) {
      const frame = frameOf({ hours }, NOW), points = pointsOf(frame);
      expect([hours, stepOf(frame), points.length]).toEqual([hours, step, bars]);
      expect(points[0] % step).toBe(0);
      expect(new Set(momentNames(points)).size).toBe(points.length);
    }
    expect(frameOf(day, 0)).toBe(day);
    const morning = new Date(2026, 11, 25, 9).getTime();
    expect([spanLabel({ from: morning, to: morning + HOUR }).split(',').length, spanLabel({ from: morning, to: morning + 30 * HOUR }).split(',').length]).toEqual([2, 3]);
  });

  it('writes the time of a line like the names below the chart', () => {
    const at = Date.parse('2026-12-26T14:33:28Z'), day = [at, at + 86_400_000];
    expect(lineTime(at)).toBe(momentNames([at, at + 1000])[0]);
    // Below a chart of several days, the seconds are missing.
    expect(lineTime(at, true).split(', ')[0]).toBe(momentNames(day)[0].split(', ')[0]);
  });
  it('says what is wrong with a range', () => {
    expect(frameProblem(day, NOW)).toBeNull();
    expect(frameProblem({ from: NaN, to: NOW }, NOW)).toContain('both');
    expect(frameProblem({ from: NOW, to: NOW }, NOW)).toContain('before the end');
    expect(frameProblem({ from: NOW + 1, to: NOW + 2 }, NOW)).toContain('future');
    expect(frameProblem({ from: NOW - 8 * 24 * HOUR, to: NOW }, NOW)).toContain('7 days');
  });

  it('reads the times that Cloudflare writes', () => {
    expect(utc('2026-12-25 14:00:00')).toBe(Date.parse('2026-12-25T14:00:00Z'));
    expect(utc('2026-12-25T14:00:00.000Z')).toBe(Date.parse('2026-12-25T14:00:00Z'));
    expect(utc('2026-12-25')).toBe(Date.parse('2026-12-25T00:00:00Z'));
    expect([millis(1_790_000_000), millis(1_790_000_000_000)]).toEqual([1_790_000_000_000, 1_790_000_000_000]);
    expect([took(0), took(4.25), took(412), took(1234), took(185_000), took(3_725_000), took(undefined)]).toEqual(['0 ms', '4.25 ms', '412 ms', '1.23 s', '3 min 5 s', '1 h 2 min', '\u2013']);
  });
});

describe('what is asked for', () => {
  const look: Look = { worker: 'api', words: 'checkout', errors: false, filters: [{ field: 'status', op: 'over', value: '499' }, { field: 'message', op: 'without', value: 'ping' }] };

  it('writes filters as Cloudflare names them, with the type of the field', () => {
    expect(condition({ field: 'status', op: 'is', value: '404' })).toEqual({ key: '$metadata.statusCode', operation: 'eq', type: 'number', value: 404 });
    expect(condition({ field: 'worker', op: 'not', value: 'api' })).toEqual({ key: '$metadata.service', operation: 'neq', type: 'string', value: 'api' });
    expect(condition({ field: 'number:cart.items', op: 'under', value: '3' })).toEqual({ key: 'cart.items', operation: 'lt', type: 'number', value: 3 });
    expect(condition({ field: 'boolean:cart.gift', op: 'is', value: 'false' })).toEqual({ key: 'cart.gift', operation: 'eq', type: 'boolean', value: false });
  });

  it('knows both names of a schedule and of a call', () => {
    expect(condition({ field: 'start', op: 'is', value: 'cron' })).toMatchObject({ kind: 'group', filterCombination: 'or', filters: [{ operation: 'eq', value: 'cron' }, { operation: 'eq', value: 'scheduled' }] });
    expect(condition({ field: 'start', op: 'not', value: 'rpc' })).toMatchObject({ filterCombination: 'and', filters: [{ operation: 'neq', value: 'rpc' }, { operation: 'neq', value: 'jsrpc' }] });
    expect(condition({ field: 'start', op: 'is', value: 'fetch' })).toMatchObject({ operation: 'eq', value: 'fetch' });
    expect([filterValue('start', 'scheduled'), filterValue('start', 'queue'), filterValue('message', 'scheduled'), startLabel('scheduled'), startLabel('jsrpc'), startLabel('new')]).toEqual(['cron', 'queue', 'scheduled', 'Schedule', 'Call from a Worker', 'new']);
  });

  it('asks without saving a query, and goes on after the last event', () => {
    expect(eventsQuery(day, look, 'e9')).toEqual({
      queryId: 'slopflare', dry: true, view: 'events', timeframe: day, limit: 200, ignoreSeries: true, offset: 'e9',
      parameters: { needle: { value: 'checkout' }, filters: [{ key: '$metadata.service', operation: 'eq', type: 'string', value: 'api' }, { key: '$metadata.statusCode', operation: 'gt', type: 'number', value: 499 }, { key: '$metadata.message', operation: 'not_includes', type: 'string', value: 'ping' }] },
    });
    expect(eventsQuery(day, NOTHING)).toMatchObject({ parameters: { filters: [] } });
    expect(eventsQuery(day, NOTHING)).not.toHaveProperty('offset');
    expect(eventsQuery(day, { ...NOTHING, words: 'x'.repeat(1200) }).parameters.needle!.value).toHaveLength(1000);
    expect(eventsQuery(day, { ...NOTHING, errors: true }).parameters.filters[0]).toMatchObject({ kind: 'group', filterCombination: 'or' });
    expect(runQuery('r1', NOW)).toMatchObject({ timeframe: { from: NOW - HOUR, to: NOW + HOUR }, parameters: { filters: [{ key: '$metadata.requestId', value: 'r1' }] } });
    expect(tracesQuery({ from: 1.6, to: 2.2 }, NOTHING)).toMatchObject({ view: 'traces', timeframe: { from: 2, to: 2 }, limit: 200 });
    expect([isEmpty(NOTHING), isEmpty({ ...NOTHING, worker: 'api' }), isEmpty(look)]).toEqual([true, true, false]);
  });

  it('groups with names for its figures, which the order refers to', () => {
    const { chartType, parameters } = groupQuery(day, look, 'error') as ReturnType<typeof groupQuery> & { chartType: string; parameters: { calculations: { alias: string }[] } };
    expect(chartType).toBe('aggregate');
    expect(parameters).toMatchObject({ groupBys: [{ type: 'string', value: '$metadata.error' }], orderBy: { value: 'events', order: 'desc' }, limit: 100 });
    expect(parameters.calculations.map((c) => c.alias)).toEqual(['events', 'runs', 'median', 'slowest']);
    expect(chartQuery(day, NOTHING, 'status')).toMatchObject({ view: 'calculations', chartType: 'timeseries', granularity: 30 * 60_000, parameters: { groupBys: [{ type: 'number', value: '$metadata.statusCode' }] } });
  });

  it('offers what most people need first, and then every other field of the logs', async () => {
    const fields = filterFields({ workers: ['api', 'mail'], found: [{ key: 'order.id', type: 'string' }, { key: '$metadata.level', type: 'string' }, { key: 'order.big', type: 'boolean' }], used: [{ field: 'number:old', op: 'is', value: '1' }], suggest: async (key, typed) => [key.key, typed] });
    expect(fields[0]).toMatchObject({ id: 'worker', options: [['api', 'api'], ['mail', 'mail']] });
    expect(fields.slice(-3).map((f) => f.id)).toEqual(['boolean:order.big', 'string:order.id', 'number:old']);
    expect(fields.filter((f) => f.label.includes('evel'))).toHaveLength(1);
    expect(fields.some((f) => 'key' in f)).toBe(false);
    expect(await fields.find((f) => f.id === 'string:order.id')!.suggest!('a')).toEqual(['order.id', 'a']);
    expect(fields.find((f) => f.id === 'level')).not.toHaveProperty('suggest');
    expect(filterFields({}).some((f) => f.id === 'worker')).toBe(false);
    expect(filterFields({ traces: true })[0].id).toBe('duration');
  });
});

describe('figures', () => {
  const at = (hours: number) => new Date(pointsOf(day)[0] + hours * HOUR).toISOString().slice(0, 19).replace('T', ' ');
  const series = (key: string, rows: [hours: number, value: string | number, count: number][]) => ({ series: rows.map(([h, value, count]) => ({ time: at(h), data: [{ count, value: count, groups: [{ key, value }] }] })) });

  it('stacks the levels with the errors on the axis, and leaves out what never happened', () => {
    const stacks = stacksOf(series('$metadata.level', [[0, 'info', 4], [0.5, 'log', 3], [1, 'error', 2], [2, '', 1], [2, 'debug', 5], [900, 'info', 99]]), day, 'level');
    expect(stacks.map((s) => [s.name, s.values.reduce((a, b) => a + b)])).toEqual([['Errors', 2], ['Info', 8], ['Debug', 5]]);
    expect(stacks[1].values.slice(0, 5)).toEqual([4, 3, 0, 0, 1]);
    expect(stacksOf(undefined, day, 'level')).toEqual([]);
    expect(stacksOf({ series: [{ time: at(0), data: [] }] }, day, 'level')).toEqual([]);
  });

  it('puts status codes and Workers together', () => {
    expect(stacksOf(series('s', [[0, 200, 5], [0, 204, 1], [0, 101, 1], [0, 404, 2], [0, 503, 3], [0, '', 7]]), day, 'status').map((s) => [s.name, s.values[0]])).toEqual([['5xx', 3], ['4xx', 2], ['2xx', 6], ['1xx', 1]]);
    expect(stacksOf(series('w', [[0, 'a', 1], [0, 'b', 5], [0, 'c', 4], [0, 'd', 3], [0, 'e', 2]]), day, 'worker').map((s) => [s.name, s.values[0]])).toEqual([['b', 5], ['c', 4], ['d', 3], ['All others', 3]]);
    expect(stacksOf(series('w', [[0, 'a', 1], [0, '', 5]]), day, 'worker').map((s) => s.name)).toEqual(['Without a name', 'a']);
  });

  it('makes one row of each value', () => {
    const list = (alias: string, rows: [string, number][]) => ({ alias, aggregates: rows.map(([value, n]) => ({ value: n, groups: [{ key: 'k', value }] })) });
    expect(groupsOf([list('median', [['ok', 12]]), list('events', [['ok', 3], ['', 9]]), list('runs', [['ok', 2]])])).toEqual([{ id: '', events: 9 }, { id: 'ok', events: 3, runs: 2, median: 12 }]);
    expect(groupsOf()).toEqual([]);
    expect([groupLabel('outcome', 'exceededCpu'), groupLabel('level', 'warn'), groupLabel('worker', 'api'), groupLabel('error', '')]).toEqual(['Out of CPU time', 'Warning', 'api', 'Nothing recorded']);
  });
});

const event = (id: string, meta: Partial<TelemetryEvent['$metadata']>, rest: Partial<TelemetryEvent> = {}): TelemetryEvent => ({ timestamp: NOW, source: {}, ...rest, $metadata: { id, ...meta } });

describe('runs', () => {
  const request = { request: { method: 'POST', url: 'https://api.example.com/orders?x=1', cf: { colo: 'CMB', country: 'LK' } }, response: { status: 500 } };
  const line = event('b', { requestId: 'r1', service: 'api', type: 'cf-worker', level: 'log', message: 'Creating order' }, { timestamp: NOW + 5, $workers: { event: request, scriptVersion: { id: 'v1' } } });
  const crash = event('c', { requestId: 'r1', level: 'error', error: 'x is undefined' }, { timestamp: NOW + 9, source: { exception: { name: 'TypeError', message: 'x is undefined', stack: 'TypeError: x is undefined\n    at a.js:1:2' } } });
  const summary = event('a', { requestId: 'r1', service: 'api', type: 'cf-worker-event', statusCode: 500, traceId: 't1', rayId: 'ray' }, { $workers: { event: request, outcome: 'exception', cpuTimeMs: 3, wallTimeMs: 120, entrypoint: 'default' } });

  it('puts the events of one request into one line, with the error as its hint', () => {
    const [run, alone] = runsOf([crash, line, summary, line, event('z', { message: 'container started', service: 'box' })]);
    expect(run).toMatchObject({ id: 'r1', request: 'r1', time: NOW, worker: 'api', kind: 'POST', what: '/orders?x=1', status: 500, outcome: 'exception', failed: true, cpu: 3, wall: 120, trace: 't1', version: { id: 'v1' }, ray: 'ray', place: 'CMB', country: 'LK', cut: false, hint: { text: 'TypeError: x is undefined', bad: true } });
    expect(run.lines.map((l) => l.id)).toEqual(['b', 'c']);
    expect(run.events).toHaveLength(3);
    expect(alone).toMatchObject({ id: 'z', request: undefined, worker: 'box', failed: false, hint: { text: 'container started', bad: false } });
  });

  it('can be copied, with what the code logged besides the message', () => {
    const [run] = runsOf([crash, line, summary]), entry = entryOf(run);
    expect(entry).toMatchObject({ kind: 'POST', what: '/orders?x=1', status: 500, failed: true, lines: [{ level: 'log', text: 'Creating order' }], exceptions: [{ name: 'TypeError' }] });
    const [more] = runsOf([event('m', { requestId: 'r2', message: 'saved' }, { source: { level: 'info', message: 'saved', cart: { items: 3 } } })]);
    expect(extras(more.lines[0])).toEqual([['cart.items', '3']]);
    expect(extras(run.lines[0])).toEqual([]);
  });

  it('knows what it can about a run without its summary, and takes no steps for lines', () => {
    const [run] = runsOf([line, event('s', { requestId: 'r1', spanName: 'fetch', startTime: 1, spanStatus: 'ok', traceId: 't1' })]);
    expect(run).toMatchObject({ kind: 'POST', status: 500, failed: false, trace: 't1', hint: { text: 'Creating order', bad: false } });
    expect(run.lines).toHaveLength(1);
    expect(runsOf([event('s', { traceId: 't2', spanName: 'fetchHandler', spanStatus: 'ok', trigger: 'GET /a' })])[0]).toMatchObject({ id: 't2', kind: 'GET', what: '/a', lines: [] });
  });
});

describe('traces', () => {
  const step = (spanId: string, parentSpanId: string | undefined, startTime: number, duration: number, more: Partial<TelemetryEvent['$metadata']> = {}, source: unknown = {}) => event(spanId, { spanId, parentSpanId, spanName: spanId, startTime, duration, spanStatus: 'unset', service: 'api', ...more }, { source });

  it('draws every step below the one that started it, in the order of time', () => {
    const { name, start, ms, steps, lines } = stepsOf([
      step('kv_get', 'root', 1040, 12), step('root', undefined, 1000, 300, { spanName: 'fetchHandler', transactionName: 'GET /pay' }), step('fetch', 'root', 1010, 200, { spanStatus: 'error', spanStatusMessage: 'timeout' }, { http: { response: { status_code: 504 } }, 'url.path': '/pay' }),
      step('d1_first', 'kv_get', 1045, 2), event('l', { message: 'hello', spanId: 'root', type: 'cf-worker' }),
    ]);
    expect([name, start, ms, lines.length]).toEqual(['GET /pay', 1000, 300, 1]);
    expect(steps.map((s) => [s.name, s.kind, s.depth, s.at, s.ms, s.inside])).toEqual([['fetchHandler', 'worker', 0, 0, 300, 3], ['fetch', 'call', 1, 10, 200, 0], ['kv_get', 'data', 1, 40, 12, 1], ['d1_first', 'data', 2, 45, 2, 0]]);
    expect(steps[1]).toMatchObject({ failed: true, message: 'timeout', details: [['http.response.status_code', '504'], ['url.path', '/pay']] });
    expect(openSteps(steps, new Set(['kv_get'])).map((s) => s.name)).toEqual(['fetchHandler', 'fetch', 'kv_get']);
    expect(openSteps(steps, new Set(['root']))).toHaveLength(1);
  });

  it('survives lost parents, circles and an empty trace', () => {
    expect(stepsOf([step('a', 'gone', 5, 1), step('b', 'c', 6, 1), step('c', 'b', 7, 1)]).steps.map((s) => s.id)).toEqual(['a', 'b', 'c']);
    expect(stepsOf([])).toEqual({ name: '', start: 0, ms: 0, steps: [], lines: [] });
  });

  it('uses nanoseconds where Cloudflare has them', () => {
    const { steps } = stepsOf([step('a', undefined, 1000, 1, { startTimeNs: '1000000000', endTimeNs: '1002500000' }), step('b', 'a', 1000, 0, { startTimeNs: '1000250000', endTimeNs: '1000750000' })]);
    expect(steps.map((s) => [s.at, s.ms])).toEqual([[0, 2.5], [0.25, 0.5]]);
  });

  it('finds clean times for the axis', () => {
    expect([ticksOf(300), ticksOf(1), ticksOf(0), ticksOf(12)]).toEqual([[0, 100, 200, 300], [0, 0.2, 0.4, 0.6, 0.8, 1], [0], [0, 5, 10]]);
    expect(flat({ a: { b: [1, 2], c: null }, d: true })).toEqual([['a.b', '[1,2]'], ['d', 'true']]);
  });
});

describe('issues', () => {
  it('says what started the run', () => {
    const start = (more: object) => startOf({ id: '1', type: 'fetch', ...more });
    expect([start({ method: 'GET', path: '/a' }), start({ cron: '0 3 * * *' }), start({ queue: 'mail', batchSize: 1 }), start({ jsrpcMethod: 'add' }), start({ mailFrom: 'a@example.com', rcptTo: 'b@example.com' }), start({ type: 'alarm' }), start({ type: 'new' })])
      .toEqual(['GET /a', 'Schedule 0 3 * * *', 'Queue mail, 1 message', 'Call add', 'Email from a@example.com to b@example.com', 'Alarm', 'new']);
    expect(stackOnly('TypeError: x\n    at a.js:1:2\n')).toBe('    at a.js:1:2');
    expect(stackOnly('    at a.js:1:2')).toBe('    at a.js:1:2');
    expect(stackOnly()).toBeUndefined();
  });
});

describe('new versions in a chart', () => {
  const times = [0, 1, 2, 3].map((h) => NOW + h * HOUR), went = (t: number, message?: string) => ({ created_on: new Date(t).toISOString(), versions: [{ version_id: 'abcdefgh-1' }], annotations: message ? { 'workers/message': message } : undefined });
  it('stand at the point in which they went live', () => {
    expect(marksOf(times, [went(times[2] + 5), went(times[0] - 5), went(times[3], 'x'.repeat(80))])).toEqual([{ at: 2, text: 'Version abcdefgh went live' }, { at: 3, text: `Version abcdefgh went live: ${'x'.repeat(60)}\u2026` }]);
    expect(marksOf(times, [went(times[1]), went(times[1] + 9)])).toEqual([{ at: 1, text: '2 new versions went live' }]);
  });
});

describe('how much is recorded', () => {
  it('adds up days and Workers', () => {
    const days = daysUntil(3, NOW);
    expect(days.map((d) => new Date(d).toISOString().slice(0, 10))).toEqual(['2026-12-23', '2026-12-24', '2026-12-25']);
    const usage = usageOf({ events: 9, breakdown: [{ bin: '2026-12-25 00:00:00', count: 4, eventSize: 400, dataset: 'workers', service: 'api' }, { bin: '2026-12-23T00:00:00Z', count: 5, eventSize: 50, dataset: 'workers', service: 'api' }, { bin: '2026-11-01 00:00:00', count: 1, eventSize: 1, dataset: 'workers', service: 'old' }] }, days);
    expect([usage.events, usage.bytes, usage.workers.get('api')]).toEqual([[5, 0, 4], [50, 0, 400], { events: 9, bytes: 450 }]);
  });

  it('explains why events are missing, and is quiet otherwise', () => {
    const limit = (more: Partial<UsageLimit>): UsageLimit => ({ limit: { daily: 5e8, unit: 'bytes' }, plan: 'free', resets_at: null, sample_rate: 1, status: 'normal', ...more });
    expect([limitNote(limit({})), limitNote(limit({ status: 'something new' }))]).toEqual([null, null]);
    expect(limitNote(limit({ status: 'limited', sample_rate: 0, resets_at: '2026-12-26T00:00:00Z' }), NOW)).toBe('Cloudflare keeps no new events, because this account passed its daily limit. It starts again in 6 hours.');
    expect(limitNote(limit({ status: 'limited', sample_rate: 0, resets_at: '2026-12-25T18:00:00Z' }), NOW)).toContain('in 18 minutes');
    expect(limitNote(limit({ status: 'limited', plan: 'paid', sample_rate: 0.01 }), NOW)).toBe('Cloudflare keeps only 1% of new events, because this account passed its daily limit. It goes back to normal in steps after midnight UTC.');
    expect(limitNote(limit({ status: 'restricted', sample_rate: 0.5 }), NOW)).toContain('support');
  });
});
