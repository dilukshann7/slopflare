import { describe, expect, it } from 'vitest';
import type { TailEvent } from '../../src/shared/types';
import { buildPatch, parseEnv, type PagesDetail } from '../../src/renderer/src/lib/storage';
import {
  bindingDetail, buildState, buildTime, changedElsewhere, isBuilding, keepsLogs, loggedShare, logLines, logQuery, logText, PAGES_KINDS, pagesBindingPatch, pagesBindings, pointTo, targetId, toStored, withLogs, type Build, type StoredEvent,
} from '../../src/renderer/src/lib/worker';

describe('changing what a binding points to', () => {
  it('keeps what the app does not show', () => {
    const auth = { type: 'service', name: 'AUTH', service: 'auth', entrypoint: 'AdminApi', environment: 'production' };
    expect(pointTo(auth, 'service', 'AUTH', 'auth-v2')).toEqual({ ...auth, service: 'auth-v2' });
    expect(pointTo({ type: 'queue', name: 'Q', queue_name: 'a', delivery_delay: 5 }, 'queue', 'Q', 'b')).toEqual({ type: 'queue', name: 'Q', queue_name: 'b', delivery_delay: 5 });
    expect(bindingDetail(auth)).toBe('entrypoint AdminApi');
  });

  it('drops what belongs to the old target', () => {
    expect(pointTo({ type: 'service', name: 'A', service: 'a', environment: 'staging' }, 'service', 'A', 'b')).toEqual({ type: 'service', name: 'A', service: 'b' });
    expect(pointTo({ type: 'd1', name: 'DB', id: 'old', database_id: 'old' }, 'd1', 'DB', 'new')).toEqual({ type: 'd1', name: 'DB', database_id: 'new' });
    expect(pointTo({ type: 'r2_bucket', name: 'B', bucket_name: 'a', jurisdiction: 'eu' }, 'r2_bucket', 'B', 'b')).toEqual({ type: 'r2_bucket', name: 'B', bucket_name: 'b' });
  });

  it('tells buckets of the same name apart by their jurisdiction', () => {
    const eu = pointTo(undefined, 'r2_bucket', 'B', 'media/eu');
    expect(eu).toEqual({ type: 'r2_bucket', name: 'B', bucket_name: 'media', jurisdiction: 'eu' });
    expect([targetId(eu), bindingDetail(eu), targetId({ ...eu, jurisdiction: 'default' })]).toEqual(['media/eu', 'European Union', 'media']);
  });

  it('makes a new binding, also of a kind without a target', () => {
    expect(pointTo(undefined, 'kv_namespace', 'KV', 'n')).toEqual({ type: 'kv_namespace', name: 'KV', namespace_id: 'n' });
    expect(pointTo(undefined, 'ai', 'AI', '')).toEqual({ type: 'ai', name: 'AI' });
  });
});

describe('changes made elsewhere', () => {
  it('are noticed before something is replaced', () => {
    const a = { type: 'plain_text', name: 'A', text: '1' };
    expect(changedElsewhere('A', a, { text: '1', name: 'A', type: 'plain_text' })).toBeNull();
    expect(changedElsewhere('A', undefined, undefined)).toBeNull();
    expect(changedElsewhere('A', undefined, a)).toContain('already exists');
    expect(changedElsewhere('A', a, undefined)).toContain('deleted elsewhere');
    expect(changedElsewhere('A', a, { ...a, text: '2' })).toContain('changed elsewhere');
  });
});

describe('bindings of a Pages project', () => {
  const production = {
    env_vars: { A: { type: 'plain_text', value: '1' } }, wrangler_config_hash: 'h',
    kv_namespaces: { KV: { namespace_id: 'n' }, GONE: null }, r2_buckets: { FILES: { name: 'media', jurisdiction: 'eu' } }, services: { AUTH: { service: 'auth', entrypoint: 'AdminApi' } }, browsers: { BROWSER: {} }, ai_bindings: { AI: { project_id: 'p' } },
  };
  const project = { deployment_configs: { production, preview: {} } } as unknown as PagesDetail;

  it('are read like those of a Worker', () => {
    expect(pagesBindings(project.deployment_configs!.production)).toEqual([
      { type: 'kv_namespace', name: 'KV', namespace_id: 'n' }, { type: 'r2_bucket', name: 'FILES', bucket_name: 'media', jurisdiction: 'eu' }, { type: 'service', name: 'AUTH', service: 'auth', entrypoint: 'AdminApi' },
      { type: 'ai', name: 'AI', project_id: 'p' }, { type: 'browser', name: 'BROWSER' },
    ]);
    expect(pagesBindings(null)).toEqual([]);
    expect(PAGES_KINDS).toEqual(['kv_namespace', 'r2_bucket', 'd1', 'queue', 'service', 'hyperdrive', 'vectorize', 'analytics_engine']);
  });

  it('are sent with the others of the same kind, and with nothing else', () => {
    expect(pagesBindingPatch(project, 'production', { save: pointTo(undefined, 'kv_namespace', 'NEW', 'm') })).toEqual({ deployment_configs: { production: { kv_namespaces: { KV: { namespace_id: 'n' }, NEW: { namespace_id: 'm' } }, wrangler_config_hash: 'h' } } });
    expect(pagesBindingPatch(project, 'preview', { save: pointTo(undefined, 'r2_bucket', 'B', 'media/eu') })).toEqual({ deployment_configs: { preview: { r2_buckets: { B: { name: 'media', jurisdiction: 'eu' } } } } });
    expect(pagesBindingPatch(project, 'preview', { save: pointTo(undefined, 'd1', 'DB', 'd') })).toEqual({ deployment_configs: { preview: { d1_databases: { DB: { id: 'd' } } } } });
  });

  it('are deleted with null, and changed without losing the rest', () => {
    const [kv, , auth] = pagesBindings(project.deployment_configs!.production);
    expect(pagesBindingPatch(project, 'production', { remove: kv }).deployment_configs.production).toMatchObject({ kv_namespaces: { KV: null } });
    expect(pagesBindingPatch(project, 'production', { save: pointTo(auth, 'service', 'AUTH', 'auth-v2') }).deployment_configs.production).toMatchObject({ services: { AUTH: { service: 'auth-v2', entrypoint: 'AdminApi' } } });
  });

  it('keeps build settings that were not touched', () => expect(buildPatch({ build_config: { root_dir: 'new', build_command: 'a' } } as unknown as PagesDetail, { build_command: 'b' })).toEqual({ build_config: { root_dir: 'new', build_command: 'b' } }));
});

describe('.env files', () => {
  it('keeps backslashes, and takes backticks as quotes', () => {
    expect(parseEnv('P="a\\d+\\w"\nQ="pa\\ss"\nR=`x "y" \\n`').vars).toEqual({ P: 'a\\d+\\w', Q: 'pa\\ss', R: 'x "y" \\n' });
    expect(parseEnv('A="C:\\dir\\"\nB="t\\tb\\\\"\nC="one\\ntwo"').vars).toEqual({ A: 'C:\\dir\\', B: 't\\tb\\\\', C: 'one\ntwo' });
  });
  it('reads a value over several lines', () => expect(parseEnv('KEY="-----BEGIN\nabc\n-----END"\nNEXT=1').vars).toEqual({ KEY: '-----BEGIN\nabc\n-----END', NEXT: '1' }));
});

describe('stored logs', () => {
  const request = { request: { method: 'GET', url: 'https://api.example.com/a?b=1' }, response: { status: 503 } } as unknown as TailEvent['event'];
  const event = (meta: Partial<StoredEvent['$metadata']>, rest: Partial<StoredEvent> = {}): StoredEvent => ({ timestamp: 5, $metadata: { id: 'e1', requestId: 'r1', ...meta }, ...rest });

  it('asks for the events of one Worker', () => {
    const time = { from: 1, to: 2 }, service = { key: '$metadata.service', operation: 'eq', type: 'string', value: 'api' };
    expect(logQuery('api', { words: '', errors: false }, time)).toEqual({ queryId: 'slopflare', dry: true, view: 'events', limit: 100, timeframe: time, parameters: { filters: [service] } });
    const search = logQuery('api', { words: 'checkout', errors: true }, time, 'e9');
    expect(search).toMatchObject({ offset: 'e9', parameters: { needle: { value: 'checkout' }, filters: [service, { kind: 'group', filterCombination: 'or' }] } });
    expect(logQuery('api', { words: 'checkout', errors: true, run: 'r1' }, time).parameters).toEqual({ filters: [service, { ...service, key: '$metadata.requestId', value: 'r1' }] });
  });

  it('shows the summary of a run', () => {
    expect(toStored(event({ type: 'cf-worker-event', message: 'GET https://…' }, { $workers: { event: request, outcome: 'ok', cpuTimeMs: 3, wallTimeMs: 120 } }))).toEqual({
      id: 'e1', time: 5, kind: 'GET', what: '/a?b=1', url: 'https://api.example.com/a?b=1', run: 'r1', status: 503, outcome: 'ok', failed: true, lines: [], exceptions: [], took: 'CPU time 3 ms, total time 120 ms',
    });
    expect(toStored(event({ type: 'cf-worker-event', error: 'Worker exceeded CPU time limit.' }, { $workers: { eventType: 'cron', outcome: 'exceededCpu' } }))).toMatchObject({ kind: 'Schedule', failed: true, lines: [{ level: 'error', text: 'Worker exceeded CPU time limit.' }] });
  });

  it('shows what the code logged, with the run it belongs to', () => {
    const line = toStored(event({ type: 'cf-worker', level: 'info', message: 'hi' }, { $workers: { event: request, outcome: 'exception' } }));
    expect(line).toMatchObject({ kind: 'GET', what: '/a?b=1', run: 'r1', failed: false, lines: [{ level: 'info', text: 'hi' }] });
    // How the run ended says nothing about a single line.
    expect([line.status, line.outcome]).toEqual([undefined, undefined]);
    expect(toStored(event({ trigger: 'POST /orders', level: 'error', message: 'no' }))).toMatchObject({ kind: 'POST', what: '/orders', failed: true });
    const data = toStored(event({}, { source: { event: 'paid', amount: 3 } }));
    expect([data.lines[0].text, JSON.parse(data.data!)]).toEqual(['{"event":"paid","amount":3}', { event: 'paid', amount: 3 }]);
    expect(logText([data])).toContain('"amount": 3');
  });

  it('shows an exception once', () => {
    const crash = toStored(event({ level: 'error', error: 'x is undefined' }, { source: { message: 'x is undefined', exception: { name: 'TypeError', message: 'x is undefined', stack: 'TypeError: x is undefined\n    at fetch (index.js:3:1)' } } }));
    expect(crash).toMatchObject({ failed: true, lines: [], exceptions: [{ name: 'TypeError', message: 'x is undefined', stack: '    at fetch (index.js:3:1)' }] });
    expect(crash.data).toBeUndefined();
  });

  it('are kept only if Cloudflare stores them', () => {
    const logs = { enabled: true, invocation_logs: true };
    expect([keepsLogs({ enabled: true, logs: { ...logs, persist: false } }), keepsLogs({ enabled: true, logs })]).toEqual([false, true]);
    expect(withLogs({ enabled: true, logs: { ...logs, persist: false } }, true).logs).toEqual({ ...logs, persist: true });
    expect(withLogs({ enabled: true, logs }, false)).toEqual({ enabled: false, logs: { ...logs, enabled: false } });
    // Another service still gets them.
    expect(withLogs({ enabled: true, logs: { ...logs, destinations: ['x'] } }, false)).toEqual({ enabled: true, logs: { ...logs, persist: false, destinations: ['x'] } });
    expect([loggedShare({ enabled: true }), loggedShare({ enabled: true, head_sampling_rate: 0.1 }), loggedShare({ enabled: true, head_sampling_rate: 1, logs: { ...logs, head_sampling_rate: 0.5 } })]).toEqual([1, 0.1, 0.5]);
  });
});

describe('builds from Git', () => {
  const build = (extra: Partial<Build>): Build => ({ build_uuid: 'b', created_on: '2026-12-25T10:00:00Z', ...extra });
  it('says how far a build is', () => {
    expect([build({ status: 'queued' }), build({ status: 'running' }), build({ status: 'stopped', build_outcome: 'fail' }), build({ status: 'stopped', build_outcome: 'success' }), build({ status: 'stopped' })].map(buildState)).toEqual(['queued', 'building', 'failed', 'success', 'unknown']);
    expect([build({ status: 'running' }), build({ status: 'stopped' }), build({ build_outcome: 'fail' })].map(isBuilding)).toEqual([true, false, false]);
  });
  it('says how long it took', () => {
    const running_on = '2026-12-25T10:00:00Z', now = Date.parse('2026-12-25T10:01:05Z');
    expect(buildTime(build({ running_on, stopped_on: '2026-12-25T10:00:42Z', status: 'stopped' }), now)).toBe('42 s');
    expect(buildTime(build({ running_on, status: 'running' }), now)).toBe('1 min 5 s');
    expect(buildTime(build({ running_on, stopped_on: '2026-12-25T11:20:00Z', status: 'stopped' }), now)).toBe('1 h 20 min');
    expect([build({ status: 'queued' }), build({ running_on, status: 'stopped' })].map((b) => buildTime(b, now))).toEqual([null, null]);
  });
  it('reads the text of a log', () => expect(logLines([[1_700_000_000, 'Cloning'], [1, '\x1b[31mfailed\x1b[0m'], 'plain'])).toEqual(['Cloning', 'failed', 'plain']));
});
