import { describe, expect, it } from 'vitest';
import { SECTIONS } from '../../src/renderer/src/data/resources';
import { canPause, canStop, consumerBody, containerPatch, eventProblem, hasLogShare, isActive, isOver, logsPatch, messageBody, pretty, readMessage, registryProblem, registrySecret, RUN_STATUS, runningIn, sizeText, spent, startBody, stepState, tagProblem, type RunStep } from '../../src/renderer/src/lib/compute';
import { createBody, editBody, toForm, visible, type Row } from '../../src/renderer/src/lib/resource';

const base64 = (text: string) => Buffer.from(text).toString('base64');

describe('runs of a workflow', () => {
  it('know what is possible in every state', () => {
    const states = Object.keys(RUN_STATUS);
    expect(states.filter(canPause)).toEqual(['queued', 'running', 'waiting']);
    expect(states.filter(canStop)).toEqual(['queued', 'running', 'waiting', 'paused', 'waitingForPause']);
    expect(states.filter((s) => !isActive(s))).toEqual(['paused', 'complete', 'errored', 'terminated']);
    // Only these can be deleted.
    expect(states.filter(isOver)).toEqual(['complete', 'errored', 'terminated']);
    expect(SECTIONS.workflows[0].child!({ name: 'w' }).remove!.when!({ status: 'rollingBack' })).toBe(false);
  });

  const step = (more: Partial<RunStep>): RunStep => ({ type: 'step', name: 'a-1', success: null, attempts: [], ...more });
  const attempt = (success: boolean | null) => ({ start: '2026-12-01T00:00:00Z', end: null, success, error: null });
  it.each([
    ['done', step({ success: true }), 'running'],
    ['failed', step({ success: false }), 'errored'],
    ['running', step({ attempts: [attempt(null)] }), 'running'],
    ['retrying', step({ attempts: [attempt(false)] }), 'running'],
    ['running', step({ attempts: [attempt(false), attempt(null)] }), 'running'],
    ['unfinished', step({ attempts: [attempt(null)] }), 'terminated'],
    ['sleeping', step({ type: 'sleep', finished: false }), 'running'],
    ['done', step({ type: 'sleep', finished: true }), 'running'],
    ['unfinished', step({ type: 'sleep', finished: false }), 'terminated'],
    ['waiting', step({ type: 'waitForEvent', finished: false }), 'waiting'],
    ['waiting', step({ type: 'waitForEvent', finished: false }), 'paused'],
    ['failed', step({ type: 'waitForEvent', finished: true, error: { message: 'Timed out' } }), 'errored'],
    ['done', step({ type: 'rollback', success: true }), 'terminated'],
    ['stopped', { type: 'termination', trigger: { source: 'api' } }, 'terminated'],
  ] as const)('show a step as %s', (state, s, status) => expect(stepState(s as RunStep, status)).toBe(state));

  it('say how long something took', () => {
    const from = '2026-12-01T00:00:00.000Z', after = (ms: number) => spent(from, new Date(Date.parse(from) + ms).toISOString());
    expect([0, 340, 1000, 2340, 9960, 59_600, 60_000, 200_000, 3_600_000, 7_500_000, 90_000_000].map(after)).toEqual(['0 ms', '340 ms', '1 s', '2.3 s', '10 s', '1 min', '1 min', '3 min 20 s', '1 h', '2 h 5 min', '1 d 1 h']);
    expect(spent(from, null, Date.parse(from) + 5000)).toBe('5 s');
    expect([spent(null, null), spent(from, 'nonsense')]).toEqual(['', '']);
    // The clocks of two computers can differ.
    expect(after(-500)).toBe('0 ms');
  });

  it('show results in a readable form, also when they were cut', () => {
    expect(pretty('{"a":1}')).toBe('{\n  "a": 1\n}');
    expect(pretty('"plain words"')).toBe('plain words');
    expect(pretty('[{"a":1},{"a":')).toBe('[{"a":1},{"a":');
    expect([pretty('words'), pretty(12), pretty(null), pretty(undefined), pretty('12345678901234567890')]).toEqual(['words', '12', '', '', '12345678901234567890']);
  });

  it('start with parameters as a value, so that the code gets an object and not text', () => {
    expect(startBody({ params: ' {"order": 42} ' })).toEqual({ params: { order: 42 } });
    expect(SECTIONS.workflows[0].actions![0].prepare!({ params: '[1]' }, { picked: {} })).toEqual({ params: [1] });
    expect(startBody({ params: '  ', instance_id: undefined })).toEqual({});
    expect(startBody({ instance_id: 'order-42' })).toEqual({ instance_id: 'order-42' });
    expect(() => startBody({ params: '{"order": 42' })).toThrow('is not valid JSON');
    for (const instance_id of ['-a', 'a b', 'a'.repeat(101)]) expect(() => startBody({ instance_id })).toThrow('up to 100');
    expect(() => startBody({ instance_id: `cf_${'a'.repeat(64)}` })).toThrow('for itself');
  });

  it('take events with a type and an object', () => {
    expect([eventProblem('order-approved_2', ''), eventProblem('a', '{"b":1}')]).toEqual([null, null]);
    for (const type of ['', 'a.b', 'a b', 'a'.repeat(101)]) expect(eventProblem(type, '')).toContain('up to 100');
    expect(eventProblem('a', '{')).toContain('not valid JSON');
    expect(eventProblem('a', '[1]')).toContain('object');
  });
});

describe('queues', () => {
  const metadata = (type: string) => ({ 'CF-Content-Type': type });
  it('read a message, with and without Base64', () => {
    expect(readMessage({ body: base64('{"a":"é"}'), metadata: metadata('json') })).toEqual({ kind: 'JSON', text: '{\n  "a": "é"\n}' });
    expect(readMessage({ body: '{"a":1}', metadata: metadata('json') })).toEqual({ kind: 'JSON', text: '{\n  "a": 1\n}' });
    expect(readMessage({ body: base64('hello'), metadata: metadata('bytes') })).toEqual({ kind: 'Bytes', text: 'hello' });
    const picture = Buffer.from([0xff, 0xd8, 0xff, 0x00]).toString('base64');
    expect(readMessage({ body: picture, metadata: metadata('bytes') })).toEqual({ kind: 'Bytes', text: picture });
  });
  it('do not decode text, although it can look like Base64', () => {
    expect(readMessage({ body: 'abcd', metadata: metadata('text') })).toEqual({ kind: 'Text', text: 'abcd' });
    expect(readMessage({ body: 'abcd' })).toEqual({ kind: 'Unknown', text: 'abcd' });
    expect(readMessage({ metadata: null })).toEqual({ kind: 'Unknown', text: '' });
  });

  it('send text as it is, and JSON as a value', () => {
    expect(messageBody({ content_type: 'text', body: ' a\n' })).toEqual({ content_type: 'text', body: ' a\n' });
    expect(messageBody({ content_type: 'json', body: '{"a":1}', delay_seconds: 60 })).toEqual({ content_type: 'json', body: { a: 1 }, delay_seconds: 60 });
    expect(() => messageBody({ content_type: 'json', body: '{' })).toThrow('not valid JSON');
    expect(() => messageBody({ content_type: 'text', body: 'a', delay_seconds: 86_401 })).toThrow('from 0 to 86,400');
    expect(() => messageBody({ content_type: 'text', body: 'é'.repeat(64_001) })).toThrow('128 kB');
  });

  const def = SECTIONS.queues[0].child!({ queue_id: 'q' });
  const change = (row: Row, form: Row) => def.edit!.prepare!(editBody(def.fields!, { ...toForm(def.fields!, row), ...form }, row, def.edit!), { row, picked: {} }) as Row;
  // As Cloudflare answers. Its schema says script_name.
  const worker = { consumer_id: 'c', created_on: 'x', queue_name: 'emails', type: 'worker', script: 'mailer', dead_letter_queue: 'failed', settings: { batch_size: 10, max_retries: 3, max_concurrency: 5, max_wait_time_ms: 5000, retry_delay: 0, something_new: 1 } };
  it('keep everything of a consumer that the form does not change', () => {
    expect(change(worker, { 'settings.batch_size': '50' })).toEqual({ type: 'worker', script_name: 'mailer', dead_letter_queue: 'failed', settings: { ...worker.settings, batch_size: 50 } });
  });
  it('name the Worker in a request, whatever an answer calls it', () => {
    const { script: _script, ...plain } = worker;
    for (const name of ['script', 'script_name', 'service']) {
      const body = change({ ...plain, [name]: 'mailer' }, { 'settings.max_retries': '5' });
      expect(body, name).toMatchObject({ type: 'worker', script_name: 'mailer', settings: { max_retries: 5 } });
      expect(body, name).not.toHaveProperty('script');
    }
    expect(change({ ...plain, type: 'http_pull' }, {})).not.toHaveProperty('script_name');
  });
  it('can go back to no queue for failed messages, and to automatic scaling', () => {
    expect(change(worker, { dead_letter_queue: '' })).not.toHaveProperty('dead_letter_queue');
    expect(change({ ...worker, dead_letter_queue: '' }, {})).not.toHaveProperty('dead_letter_queue');
    expect(change(worker, { 'settings.max_concurrency': '' }).settings).not.toHaveProperty('max_concurrency');
  });
  it('do not offer to turn a consumer into another kind', () => {
    const shown = (row: Row) => visible(def.fields!, toForm(def.fields!, row), 'edit').map((f) => f.path);
    expect(shown(worker)).toEqual(['settings.batch_size', 'settings.max_retries', 'dead_letter_queue', 'settings.retry_delay', 'settings.max_wait_time_ms', 'settings.max_concurrency']);
    expect(shown({ ...worker, type: 'http_pull', script: undefined })).toEqual(['settings.batch_size', 'settings.max_retries', 'dead_letter_queue', 'settings.retry_delay', 'settings.visibility_timeout_ms']);
  });
  it('refuse numbers outside of the limits', () => {
    const wrong: Row[] = [{ batch_size: 0 }, { batch_size: 101 }, { batch_size: 1.5 }, { max_retries: 101 }, { retry_delay: 86_401 }, { max_concurrency: 0 }, { max_concurrency: 251 }, { max_wait_time_ms: 60_001 }, { visibility_timeout_ms: 43_200_001 }];
    for (const settings of wrong) expect(() => consumerBody({ type: 'worker', settings }), JSON.stringify(settings)).toThrow('must be a whole number');
    expect(() => consumerBody({ type: 'worker', settings: { max_concurrency: null, batch_size: 100, max_retries: 0 } })).not.toThrow();
  });
  it('send nothing extra for a new consumer', () => {
    expect(consumerBody(createBody(def.fields!, { ...toForm(def.fields!), script_name: 'mailer' }))).toEqual({ type: 'worker', script_name: 'mailer', settings: { batch_size: 10, max_retries: 3 } });
  });
});

describe('Workers for Platforms', () => {
  it('checks a tag', () => {
    expect(tagProblem('customer-123', ['a'])).toBeNull();
    expect(tagProblem('', [])).toContain('Enter');
    for (const tag of ['a,b', 'a&b', 'a b']) expect(tagProblem(tag, []), tag).toContain('cannot contain');
    expect(tagProblem('a', ['a'])).toContain('already');
    expect(tagProblem('i', [...'abcdefgh'])).toContain('up to 8');
  });
  it('asks before the Workers of customers share a cache', () => {
    const { create, edit, remove } = SECTIONS.platforms[0];
    for (const write of [create!, edit!]) expect([write.confirm!({ trusted_workers: true }), write.confirm!({ trusted_workers: false })]).toEqual([expect.stringContaining('cache'), undefined]);
    expect([remove!.when!({ script_count: 0 }), remove!.when!({ script_count: 2 })]).toEqual([true, false]);
  });
});

describe('containers', () => {
  it('describe the size of an instance', () => {
    expect(sizeText({ instance_type: 'lite' })).toBe('1/16 vCPU, 256 MiB memory, 2 GB disk');
    expect(sizeText({ instance_type: 'standard' })).toBe(sizeText({ instance_type: 'standard-1' }));
    expect(sizeText({ vcpu: 2, memory_mib: 1536, disk: { size_mb: 5000 } })).toBe('2 vCPU, 1.5 GiB memory, 5 GB disk');
    expect([sizeText(undefined), sizeText({ instance_type: 'something-new' })]).toEqual(['', '']);
  });
  it('count an instance that serves a Durable Object as running', () => {
    expect([{ health: { instances: { active: 1, assigned: 2 } } }, { health: { instances: { active: 1, starting: 1 } } }, { health: {} }, {}].map(runningIn)).toEqual([3, 2, 0, 0]);
  });
  it('change only the limit that was edited', () => {
    const row = { max_instances: 5 };
    expect(containerPatch(row, { max: '5', grace: '0' })).toEqual({});
    expect(containerPatch(row, { max: ' 8 ', grace: '' })).toEqual({ max_instances: 8 });
    expect(containerPatch({ ...row, rollout_active_grace_period: 60 }, { max: '5', grace: '0' })).toEqual({ rollout_active_grace_period: 0 });
    for (const max of ['', '-1', '1.5', 'x']) expect(() => containerPatch(row, { max, grace: '0' }), max).toThrow('instances must be');
    expect(() => containerPatch(row, { max: '5', grace: '604801' })).toThrow('from 0 to 604,800');
  });
  it('keep every other setting when their logs are turned on or off', () => {
    const shared = { observability: { logs: { enabled: true, note: 1 }, target_instance_percentage: 10, target_instance_count: null, traces: { enabled: true } } };
    expect(logsPatch(shared, true)).toEqual({ observability: { logs: { enabled: true, note: 1 }, target_instance_percentage: 10, traces: { enabled: true } } });
    // Cloudflare takes the share only while logs are on.
    expect(logsPatch(shared, false)).toEqual({ observability: { logs: { enabled: false, note: 1 }, traces: { enabled: true } } });
    expect(logsPatch({}, true)).toEqual({ observability: { logs: { enabled: true } } });
    expect([shared, { observability: { target_instance_count: 2 } }, { observability: { logs: { enabled: true }, target_instance_count: null } }, {}, undefined].map(hasLogShare)).toEqual([true, true, false, false, false]);
  });
  it('accept only the registries that Cloudflare supports', () => {
    expect(registryProblem('DockerHub', 'docker.io', 'acme')).toBeNull();
    expect(registryProblem('DockerHub', 'docker.io', '')).toBe('User name is required.');
    expect(registryProblem('ECR', '123456789012.dkr.ecr.eu-west-1.amazonaws.com', 'AK')).toBeNull();
    expect(registryProblem('GAR', 'europe-docker.pkg.dev', 'a@example.com')).toBeNull();
    for (const [kind, domain] of [['ECR', 'public.ecr.aws'], ['ECR', 'https://123456789012.dkr.ecr.eu-west-1.amazonaws.com'], ['GAR', 'gcr.io'], ['GAR', 'europe-docker.pkg.dev/project']] as const) expect(registryProblem(kind, domain, 'a'), domain).toContain('looks like');
  });
  it('encode the key file of Google, and only that', () => {
    const file = JSON.stringify({ client_email: 'a@example.com', note: 'é' });
    expect(Buffer.from(registrySecret('GAR', `\n${file}\n`, 'a@example.com'), 'base64').toString()).toBe(file);
    expect(registrySecret('GAR', 'ZXhhbXBsZQ==', 'a@example.com')).toBe('ZXhhbXBsZQ==');
    expect(registrySecret('DockerHub', ' made-up ', 'a')).toBe('made-up');
    expect(() => registrySecret('GAR', '{"client_email"', 'a')).toThrow('not a complete JSON key');
    expect(() => registrySecret('GAR', file, 'b@example.com')).toThrow('belongs to a@example.com');
  });
  it('never keep the values of environment variables', () => expect(SECTIONS.containers[0].hide).toEqual(['configuration.environment_variables.*.value']));
});
