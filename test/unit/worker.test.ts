import { describe, expect, it } from 'vitest';
import type { TailEvent } from '../../src/shared/types';
import {
  addEntries, axisTop, bindingLabel, bindingTarget, bucketHours, change, changeBindings, contentUpload, errorPlace, fillHours, isBundled, keepsLogs, logText, lostBindings, matches, MAX_EVENTS, nameProblem, newWorker,
  notLiveReason, periodStart, readOnlyReason, readSource, sameSource, STARTERS, toEntry, withLogs, type Source,
} from '../../src/renderer/src/lib/worker';

const JS = 'application/javascript+module';
const esm: Source = { entry: 'index.js', esm: true, modules: [{ name: 'index.js', type: JS, text: 'export default {}' }, { name: 'data.txt', type: 'text/plain', text: 'hi' }] };

describe('creating a Worker', () => {
  it('accepts only names that also work as an address', () => {
    expect(nameProblem('my-worker-2')).toBeNull();
    expect(nameProblem('a'.repeat(63))).toBeNull();
    for (const bad of ['', 'My', 'a_b', 'a.b', '-a', 'a-', 'ä', 'a'.repeat(64)]) expect(nameProblem(bad)).not.toBeNull();
  });

  it('refuses a name that is taken', () => expect(nameProblem('api', ['api'])).toContain('already have'));

  it('uploads one module and names it as the main one', () => {
    const { form, files } = newWorker(STARTERS.hello.code, new Date('2026-12-25T23:59:00Z'));
    expect(JSON.parse(form!.metadata)).toMatchObject({ main_module: 'index.js', compatibility_date: '2026-12-25', bindings: [] });
    expect(files).toEqual([{ name: 'index.js', type: JS, text: STARTERS.hello.code }]);
  });

  it('has starters that run', async () => {
    const load = async (code: string) => (await import(`data:text/javascript,${encodeURIComponent(code)}`)).default;
    expect(await (await (await load(STARTERS.hello.code)).fetch(new Request('https://x.dev/'))).text()).toBe('Hello world');
    const api = await load(STARTERS.api.code);
    expect(await (await api.fetch(new Request('https://x.dev/'))).json()).toMatchObject({ ok: true });
    expect(await (await api.fetch(new Request('https://x.dev/echo', { method: 'POST', body: '{"a":1}' }))).json()).toEqual({ a: 1 });
    expect((await api.fetch(new Request('https://x.dev/echo', { method: 'POST', body: 'no' }))).status).toBe(400);
    expect((await api.fetch(new Request('https://x.dev/none'))).status).toBe(404);
    expect(typeof (await load(STARTERS.cron.code)).scheduled).toBe('function');
  });
});

describe('code', () => {
  it('reads module Workers and the older format', () => {
    expect(readSource({ modules: esm.modules, entrypoint: 'index.js' })).toEqual(esm);
    expect(readSource({ text: 'x', entrypoint: 'a.js' })).toEqual({ entry: 'a.js', esm: true, modules: [{ name: 'a.js', type: JS, text: 'x' }] });
    expect(readSource({ text: 'addEventListener("fetch", f)' })).toMatchObject({ esm: false, entry: 'worker.js', modules: [{ type: 'application/javascript' }] });
    expect(readSource({ text: 'const a = 1;\nexport default a;' })?.esm).toBe(true);
    expect(readSource({ text: 'x' }, true)?.esm).toBe(true);
    expect(readSource({})).toBeNull();
  });

  it('restores types that Cloudflare did not send', () => {
    const source = readSource({ entrypoint: 'a.js', modules: [{ name: 'a.js', type: 'text/plain;charset=UTF-8', text: '' }, { name: 'b.cjs', type: 'text/plain', text: '' }, { name: 'c.txt', type: 'text/plain', text: '' }] });
    expect(source!.modules.map((m) => m.type)).toEqual([JS, 'application/javascript', 'text/plain']);
  });

  it('sends every module back, also the ones that did not change', () => {
    const { form, files } = contentUpload(esm, { 'index.js': 'new' });
    expect(JSON.parse(form!.metadata)).toEqual({ main_module: 'index.js' });
    expect(files).toEqual([{ name: 'index.js', type: JS, text: 'new' }, { name: 'data.txt', type: 'text/plain', text: 'hi' }]);
    const old = contentUpload(readSource({ text: 'a' })!, {});
    expect(JSON.parse(old.form!.metadata)).toEqual({ body_part: 'worker.js' });
  });

  it('keeps an emptied file empty', () => expect(contentUpload(esm, { 'data.txt': '' }).files![1].text).toBe(''));

  it('refuses to save when a module would be lost', () => {
    const binary: Source = { ...esm, modules: [...esm.modules, { name: 'x.wasm', type: 'application/wasm' }] };
    expect(readOnlyReason(binary)).toContain('x.wasm');
    expect(() => contentUpload(binary, {})).toThrow('x.wasm');
    expect(readOnlyReason({ ...esm, entry: undefined })).toContain('which file runs first');
    expect(readOnlyReason(esm)).toBeNull();
  });

  it('compares code without looking at the order of files', () => {
    expect(sameSource(esm, { ...esm, modules: esm.modules.toReversed() })).toBe(true);
    expect(sameSource(esm, { ...esm, modules: [esm.modules[0]] })).toBe(false);
  });

  it('recognises code from a build', () => {
    expect(isBundled('a();\n//# sourceMappingURL=index.js.map\n')).toBe(true);
    expect(isBundled('var __defProp = Object.defineProperty;')).toBe(true);
    expect(isBundled(STARTERS.api.code)).toBe(false);
  });

  it('finds the place of an error', () => {
    const files = ['index.js', 'lib/index.js'];
    expect(errorPlace('Uncaught SyntaxError: Unexpected token\n  at index.js:12:5\n', files)).toEqual({ file: 'index.js', line: 12, column: 5 });
    expect(errorPlace('Oops at lib/index.js:3', files)).toEqual({ file: 'lib/index.js', line: 3, column: undefined });
    expect(errorPlace('No such module "index.js".', files)).toBeNull();
  });
});

describe('bindings', () => {
  const current = [{ type: 'secret_text', name: 'KEY' }, { type: 'plain_text', name: 'MODE', text: 'a' }, { type: 'd1', name: 'DB', id: 'abc' }];

  it('keeps everything that is not changed, secrets included', () => {
    const keep = (name: string) => ({ type: 'inherit', name });
    expect(changeBindings(current)).toEqual([keep('KEY'), keep('MODE'), keep('DB')]);
    expect(changeBindings(current, { save: { type: 'plain_text', name: 'MODE', text: 'b' } })).toEqual([keep('KEY'), keep('DB'), { type: 'plain_text', name: 'MODE', text: 'b' }]);
    expect(changeBindings(current, { remove: 'DB' })).toEqual([keep('KEY'), keep('MODE')]);
  });

  it('notices what Cloudflare dropped', () => {
    expect(lostBindings(changeBindings(current), current.slice(1))).toEqual(['KEY']);
    expect(lostBindings(changeBindings(current), current)).toEqual([]);
  });

  it('never shows the value of a secret', () => expect(bindingTarget({ type: 'secret_text', name: 'KEY', text: 'leak' })).toBe(''));

  it('describes targets', () => {
    expect(bindingTarget(current[2])).toBe('abc');
    expect(bindingTarget({ type: 'json', name: 'J', json: { a: 1 } })).toBe('{"a":1}');
    expect(bindingTarget({ type: 'durable_object_namespace', name: 'D', class_name: 'Room' })).toBe('Room');
    expect(bindingLabel('some_new_type')).toBe('Some new type');
  });

  it('allows changes only when the newest version has all traffic', () => {
    expect(notLiveReason('a', [{ version_id: 'a', percentage: 100 }])).toBeNull();
    expect(notLiveReason('b', [{ version_id: 'a', percentage: 100 }])).toContain('newest version');
    expect(notLiveReason('a', [{ version_id: 'a', percentage: 90 }, { version_id: 'b', percentage: 10 }])).toContain('split');
    expect(notLiveReason(undefined, [{ version_id: 'a', percentage: 100 }])).not.toBeNull();
    expect(notLiveReason('a', [])).not.toBeNull();
  });
});

describe('stored logs', () => {
  it('changes nothing but the logs', () => {
    const o = { enabled: true, head_sampling_rate: 0.1, logs: { enabled: true, invocation_logs: false, destinations: ['x'] }, traces: { enabled: true, propagation_policy: null } };
    expect(withLogs(o, false)).toEqual({ enabled: true, head_sampling_rate: 0.1, logs: { enabled: true, persist: false, invocation_logs: false, destinations: ['x'] }, traces: { enabled: true } });
    expect(o.traces).toHaveProperty('propagation_policy');
    expect(withLogs(null, true)).toEqual({ enabled: true, logs: { enabled: true, invocation_logs: true } });
    expect(withLogs({ enabled: true }, false).enabled).toBe(false);
  });

  it('reads both ways of saying it', () => {
    expect(keepsLogs(null)).toBe(false);
    expect(keepsLogs({ enabled: true })).toBe(true);
    expect(keepsLogs({ enabled: true, logs: { enabled: false, invocation_logs: true } })).toBe(false);
  });
});

describe('live logs', () => {
  const request: TailEvent = { outcome: 'ok', eventTimestamp: 1000, event: { request: { method: 'GET', url: 'https://a.dev/x?y=1' }, response: { status: 200 } }, logs: [{ level: 'log', message: ['took', { ms: 4 }], timestamp: 1001 }], exceptions: [] };

  it('describes requests and everything else', () => {
    expect(toEntry(request, 1)).toMatchObject({ kind: 'GET', what: '/x?y=1', status: 200, failed: false, lines: [{ text: 'took {"ms":4}' }] });
    const kind = (event: TailEvent['event']) => { const e = toEntry({ event }, 1); return `${e.kind}: ${e.what}`; };
    expect(kind({ cron: '0 3 * * *' })).toBe('Schedule: 0 3 * * *');
    expect(kind({ queue: 'mail', batchSize: 1 })).toBe('Queue: mail, 1 message');
    expect(kind({ mailFrom: 'a@b.c', rcptTo: 'd@e.f' })).toBe('Email: a@b.c to d@e.f');
    expect(kind({ rpcMethod: 'add' })).toBe('Call: add');
    expect(kind({ type: 'overload', message: 'x' })).toContain('leaves out');
    expect(kind(null)).toBe('Event: ');
    expect(toEntry({ event: { request: { url: 'not a url' } } }, 1).what).toBe('not a url');
  });

  it('counts exceptions, limits, server errors and console errors as failed', () => {
    expect(toEntry({ outcome: 'exceededCpu' }, 1).failed).toBe(true);
    expect(toEntry({ outcome: 'ok', exceptions: [{ message: 'x' }] }, 1).failed).toBe(true);
    expect(toEntry({ outcome: 'ok', event: { response: { status: 502 }, request: {} } }, 1).failed).toBe(true);
    expect(toEntry({ outcome: 'ok', logs: [{ level: 'error', message: ['x'] }] }, 1).failed).toBe(true);
    expect(toEntry({ outcome: 'canceled' }, 1).failed).toBe(false);
  });

  it('filters by text and by errors', () => {
    const entry = toEntry(request, 1);
    for (const text of ['', ' X?Y ', '200', 'took', 'a.dev']) expect(matches(entry, text, false)).toBe(true);
    expect(matches(entry, 'nothing', false)).toBe(false);
    expect(matches(entry, '', true)).toBe(false);
  });

  it('keeps the newest events up to the limit', () => {
    const batch = Array.from({ length: MAX_EVENTS + 5 }, (_, i) => toEntry(request, i));
    const list = addEntries([toEntry(request, -1)], batch);
    expect(list).toHaveLength(MAX_EVENTS);
    expect(list[0].id).toBe(MAX_EVENTS + 4);
    expect(addEntries([toEntry(request, 1)], [toEntry(request, 2), toEntry(request, 3)]).map((e) => e.id)).toEqual([3, 2, 1]);
  });

  it('writes a text file with the oldest event first', () => {
    const failed: TailEvent = { ...request, outcome: 'exception', eventTimestamp: 2000, logs: [], exceptions: [{ name: 'TypeError', message: 'x is undefined', stack: '    at a.js:1:2' }] };
    expect(logText(addEntries([], [toEntry(request, 1), toEntry(failed, 2)]))).toBe([
      '1970-01-01T00:00:01.000Z GET https://a.dev/x?y=1 200 OK', '  [log] took {"ms":4}', '1970-01-01T00:00:02.000Z GET https://a.dev/x?y=1 200 Exception', '  TypeError: x is undefined', '      at a.js:1:2',
    ].join('\n'));
  });
});

describe('metrics', () => {
  const HOUR = 3_600_000;
  const now = Date.parse('2026-12-25T10:30:00Z');

  it('ends periods with the current hour or day', () => {
    expect(new Date(periodStart('24h', now)).toISOString()).toBe('2026-12-24T11:00:00.000Z');
    expect(new Date(periodStart('30d', now)).toISOString()).toBe('2026-11-26T00:00:00.000Z');
  });

  it('adds up hours, and shows missing ones as zero', () => {
    const rows = [{ t: HOUR, requests: 5, errors: 1, subrequests: 2, p50: 9 }, { t: 3 * HOUR, requests: 1, errors: 0, subrequests: 0 }];
    const hours = fillHours(rows, 0, 5);
    expect(hours.map((h) => h.requests)).toEqual([0, 5, 0, 1, 0]);
    expect(hours[0].p50).toBeUndefined();
    expect(bucketHours(hours, 2)).toEqual([{ t: 0, requests: 5, errors: 1, subrequests: 2 }, { t: 2 * HOUR, requests: 1, errors: 0, subrequests: 0 }, { t: 4 * HOUR, requests: 0, errors: 0, subrequests: 0 }]);
  });

  it('picks clean axis tops that hold the data', () => {
    expect([0, 0.34, 1, 7, 98, 1200, 1500, 2100].map(axisTop)).toEqual([1, 0.4, 1, 8, 100, 1500, 1500, 3000]);
  });

  it('compares with the period before', () => {
    expect([change(112, 100), change(50, 100), change(100, 100), change(5, 0), change(5, undefined)]).toEqual(['+12%', '\u221250%', '0%', null, null]);
  });
});
