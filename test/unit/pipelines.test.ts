import { describe, expect, it } from 'vitest';
import { logpush, sinks, spending } from '../../src/renderer/src/data/pipelines';
import * as log from '../../src/renderer/src/lib/logpush';
import * as move from '../../src/renderer/src/lib/migration';
import * as pipe from '../../src/renderer/src/lib/pipelines';
import { dropPath } from '../../src/renderer/src/lib/resource';
import * as spend from '../../src/renderer/src/lib/spending';
import { SEEDS } from '../mock/seeds.mjs';

describe('sinks and pipelines in a chart', () => {
  it('have names of their own, also after several were deleted', () => {
    const rows = [{ id: 'a1', name: 'archive' }], ids = ['a1', '3f2a1c99', '77b0de12'];
    expect(ids.map((id) => pipe.nameIn(rows, id, 'sink'))).toEqual(['archive', 'A deleted sink (3f2a1c)', 'A deleted sink (77b0de)']);
    // Before the list is there, nobody knows whether it was deleted.
    expect(pipe.nameIn(undefined, '3f2a1c99', 'sink')).toBe('Sink (3f2a1c)');
  });
});

describe('streams', () => {
  const draft: pipe.StreamDraft = { name: ' clicks ', fixed: true, fields: [{ name: 'user', type: 'string', required: true }, { name: 'at', type: 'timestamp:second', required: false }], http: true, login: false, origins: 'https://example.com/\nhttps://example.com' };
  it('reads the fields of example events', () => {
    expect(pipe.fieldsFrom('{"id":"a","n":1,"price":2.5,"ok":true,"at":"2026-01-31T12:00:00Z","day":"2026-01-31","tags":["x"],"gone":null}')).toEqual([
      { name: 'id', type: 'string', required: true }, { name: 'n', type: 'int64', required: true }, { name: 'price', type: 'float64', required: true }, { name: 'ok', type: 'bool', required: true },
      { name: 'at', type: 'timestamp:millisecond', required: true }, { name: 'day', type: 'string', required: true }, { name: 'tags', type: 'json', required: true }, { name: 'gone', type: 'string', required: false },
    ]);
    expect(pipe.fieldsFrom('[{"n":1,"x":1},{"n":1.5,"x":"a"},{"n":null}]')).toEqual([{ name: 'n', type: 'float64', required: false }, { name: 'x', type: 'json', required: false }]);
    for (const wrong of ['', '[]', '[1]', 'null', '{}', '{"a":']) expect(() => pipe.fieldsFrom(wrong), wrong).toThrow();
  });
  it('are created as Cloudflare\'s own tool does it', () => {
    expect(pipe.streamBody(draft)).toEqual({ name: 'clicks', format: { type: 'json' }, http: { enabled: true, authentication: false, cors: { origins: ['https://example.com'] } }, worker_binding: { enabled: true }, schema: { fields: [{ name: 'user', type: 'string', required: true }, { name: 'at', type: 'timestamp', unit: 'second', required: false }] } });
    expect(pipe.streamBody({ ...draft, fixed: false, http: false })).toEqual({ name: 'clicks', format: { type: 'json', unstructured: true }, http: { enabled: false, authentication: false }, worker_binding: { enabled: true } });
  });
  it('are checked', () => {
    expect(pipe.streamProblem(draft)).toBeNull();
    expect(pipe.streamProblem({ ...draft, name: 'my-clicks' })).toMatch(/underscores/);
    expect(pipe.streamProblem({ ...draft, fields: [...draft.fields, { name: 'user ', type: 'json', required: false }] })).toMatch(/twice/);
    expect(pipe.streamProblem({ ...draft, fields: [{ name: ' ', type: 'json', required: false }] })).toMatch(/needs a name/);
    expect(pipe.originsProblem('*')).toBeNull();
    expect(pipe.originsProblem('*, https://a.example')).toMatch(/leave out/);
    expect(pipe.originsProblem('https://a.example/path')).toMatch(/not the address/);
    expect(pipe.originsProblem([1, 2, 3, 4, 5, 6].map((n) => `https://${n}.example`).join('\n'))).toMatch(/At most 5/);
  });
  it('show a command that a shell takes', () => {
    expect(pipe.curlFor('https://x.example', true, { a: "it's" })).toBe(`curl -X POST https://x.example \\\n  -H "Content-Type: application/json" \\\n  -H "Authorization: Bearer YOUR_API_TOKEN" \\\n  -d '[{"a":"it'\\''s"}]'`);
    expect(pipe.curlFor('https://x.example', false, {})).not.toContain('Authorization');
    expect(pipe.exampleEvent([{ name: 'a', type: 'bool' }, { name: 'b', type: 'struct', fields: [{ name: 'c', type: 'int64' }] }, { name: 'd', type: 'list', items: { name: '', type: 'string' } }])).toEqual({ a: true, b: { c: 42 }, d: ['text'] });
  });
  it('names types in words', () => {
    expect(pipe.typeName({ type: 'timestamp', unit: 'second' })).toBe('Time (text or seconds)');
    expect(pipe.typeName({ type: 'int32' })).toBe('Whole number, 32 bit');
    expect(pipe.typeName({ type: 'new_type' })).toBe('new_type');
  });
});

describe('sinks', () => {
  const draft: pipe.SinkDraft = { ...pipe.EMPTY_SINK, name: 'archive', bucket: 'logs', path: 'events/', keyId: ' id ', secret: ' s ' };
  it('are created with everything that Cloudflare needs', () => {
    expect(pipe.sinkBody(draft, 'acc')).toEqual({ name: 'archive', type: 'r2', config: { account_id: 'acc', bucket: 'logs', credentials: { access_key_id: 'id', secret_access_key: 's' }, path: 'events', partitioning: { time_pattern: 'year=%Y/month=%m/day=%d' }, rolling_policy: { interval_seconds: 300, file_size_bytes: 104857600 } }, format: { type: 'parquet', compression: 'zstd' } });
    expect(pipe.sinkBody({ ...draft, type: 'basin_catalog', namespace: 'web', table: 'clicks', token: 't', format: 'json', compression: 'gzip', size: '' }, 'acc')).toEqual({ name: 'archive', type: 'basin_catalog', config: { account_id: 'acc', bucket: 'logs', token: 't', namespace: 'web', table_name: 'clicks', rolling_policy: { interval_seconds: 300 } }, format: { type: 'parquet', compression: 'gzip' } });
    expect(pipe.sinkBody({ ...draft, jurisdiction: 'eu', format: 'json', compression: 'zstd' }, 'acc')).toMatchObject({ config: { jurisdiction: 'eu' }, format: { type: 'json', compression: 'uncompressed' } });
  });
  it('are checked', () => {
    expect(pipe.sinkProblem(draft)).toBeNull();
    expect(pipe.sinkProblem({ ...draft, secret: '' })).toMatch(/Both parts/);
    expect(pipe.sinkProblem({ ...draft, seconds: '9' })).toMatch(/at least 10/);
    expect(pipe.sinkProblem({ ...draft, type: 'basin_catalog', namespace: 'a', table: 'b', token: 't', seconds: '30' })).toMatch(/at least 60/);
    expect(pipe.sinkProblem({ ...draft, type: 'basin_catalog', namespace: 'a.b', table: 'b', token: 't' })).toMatch(/namespace/);
    expect(pipe.sinkProblem({ ...draft, size: '4' })).toMatch(/at least 5 MB/);
  });
  it('keep settings of batches that the form does not show', () => expect(pipe.rollingBody({ seconds: '60', size: '' }, { inactivity_seconds: 30, file_size_bytes: 1, interval_seconds: 300 })).toEqual({ inactivity_seconds: 30, interval_seconds: 60 }));
  it('keep the exact size of a file if only the time was changed', () => {
    const old = { interval_seconds: 300, file_size_bytes: 100_000_000 }, size = String(pipe.megabytes(old.file_size_bytes));
    expect(pipe.rollingBody({ seconds: '60', size }, old)).toEqual({ interval_seconds: 60, file_size_bytes: 100_000_000 });
    expect(pipe.rollingBody({ seconds: '60', size: '96' }, old)).toEqual({ interval_seconds: 60, file_size_bytes: 96 * 1024 * 1024 });
  });
  it('lose the keys that an answer contains', () => {
    const row = structuredClone(SEEDS['pipelines/sinks'][1]);
    expect(JSON.stringify(row)).toContain('made-up-sink-key');
    for (const path of sinks.hide!) dropPath(row, path);
    expect(JSON.stringify(row)).not.toContain('made-up-sink-key');
  });
});

describe('pipelines', () => {
  it('finds the stream in an SQL text', () => {
    expect(pipe.mentions('INSERT INTO a SELECT * FROM Orders', 'orders')).toBe(true);
    expect(pipe.mentions('INSERT INTO a SELECT * FROM orders_2', 'orders')).toBe(false);
    expect(pipe.mentions("INSERT INTO a SELECT 'orders' FROM b -- orders\n/* orders */", 'orders')).toBe(false);
  });
  it('knows what is read and written', () => {
    const { reads, writes } = pipe.flowOf({ a: { id: '1', name: 'a', type: 'stream', version: 1 }, b: { id: '2', name: 'b', type: 'sink', version: 1 } });
    expect([reads.map((t) => t.name), writes.map((t) => t.name)]).toEqual([['a'], ['b']]);
    expect(pipe.flowOf(null)).toEqual({ reads: [], writes: [] });
  });
  it('says when the SQL uses another stream or sink than the ones that were chosen', () => {
    const table = (name: string, type: string): pipe.Table => ({ id: name, name, type, version: 1 });
    const tables = { a: table('clicks', 'stream'), b: table('visits_sink', 'sink'), c: table('archive', 'sink') };
    expect(pipe.otherTables(tables, 'clicks', 'clicks_iceberg')).toBe('The SQL writes to visits_sink and archive, not to clicks_iceberg. Change the SQL or the choice above.');
    expect(pipe.otherTables(tables, 'orders', 'archive')).toBe('The SQL reads from clicks, not from orders. Change the SQL or the choice above.');
    expect(pipe.otherTables(tables, 'orders', 'x')).toBe('The SQL writes to visits_sink and archive, not to x, and it reads from clicks, not from orders. Change the SQL or the choice above.');
    // More than one sink is allowed, and nothing has to be chosen.
    expect([pipe.otherTables(tables, 'clicks', 'archive'), pipe.otherTables(tables, '', '')]).toEqual([null, null]);
  });
  it('looks again only while something happens', () => expect(['running', 'failed', 'initializing', 'Restarting', undefined].map(pipe.isSettled)).toEqual([true, true, false, false, true]));
});

describe('data migration', () => {
  const s3: move.Draft = { ...move.EMPTY, bucket: 'photos', keyId: 'id', secret: 'key', target: 'media', targetKeyId: 'r', targetSecret: 'w' };
  it('says every time whether files are replaced', () => {
    expect(move.jobBody(s3)).toEqual({ overwrite: false, source: { vendor: 's3', bucket: 'photos', secret: { accessKeyId: 'id', secretAccessKey: 'key' } }, target: { vendor: 'r2', bucket: 'media', jurisdiction: 'default', secret: { accessKeyId: 'r', secretAccessKey: 'w' } } });
    expect(move.jobBody({ ...s3, overwrite: true }).overwrite).toBe(true);
  });
  it('describes other sources', () => {
    expect(move.sourceBody({ ...s3, from: 'like-s3', endpoint: 'https://s3.example.com/', region: 'x', prefix: 'a b/' })).toEqual({ vendor: 's3', bucket: 'photos', pathPrefix: 'a b/', region: 'x', endpoint: 'https://s3.example.com', secret: { accessKeyId: 'id', secretAccessKey: 'key' } });
    expect(move.sourceBody({ ...s3, from: 'gcs', keyFile: '{"client_email":"a@b.example","private_key":"PRIVATE","project_id":"p"}' })).toEqual({ vendor: 'gcs', bucket: 'photos', secret: { clientEmail: 'a@b.example', privateKey: 'PRIVATE' } });
    const both: move.Draft = { ...s3, from: 'r2', jurisdiction: 'eu', same: true, targetKeyId: '', targetSecret: '' };
    expect(move.targetProblem(both)).toBeNull();
    expect(move.targetBody(both).secret).toEqual({ accessKeyId: 'id', secretAccessKey: 'key' });
    // Not for another source, where the key belongs to somebody else.
    expect(move.targetBody({ ...s3, same: true }).secret).toEqual({ accessKeyId: 'r', secretAccessKey: 'w' });
  });
  it('is checked before anything is sent', () => {
    expect(move.sourceProblem(s3)).toBeNull();
    expect(move.sourceProblem({ ...s3, bucket: 's3://photos' })).toMatch(/only the name/);
    expect(move.sourceProblem({ ...s3, secret: ' ' })).toMatch(/Both parts/);
    expect(move.sourceProblem({ ...s3, from: 'like-s3', endpoint: 'https://s3.example.com/photos' })).toMatch(/without the bucket/);
    expect(move.sourceProblem({ ...s3, from: 'like-s3', endpoint: 'http://s3.example.com' })).toMatch(/https/);
    expect(move.sourceProblem({ ...s3, from: 'gcs', keyFile: '{}' })).toMatch(/client_email/);
    expect(move.targetProblem({ ...s3, from: 'r2', secret: 'w', targetSecret: '' })).toMatch(/Both parts/);
  });
  it('refuses to copy a bucket onto itself, but not between accounts', () => {
    const r2: move.Draft = { ...s3, from: 'r2', bucket: ' media ' };
    for (const key of [{ same: true }, { targetKeyId: ' id ' }]) expect(move.targetProblem({ ...r2, ...key })).toMatch(/same bucket/);
    // With another key, the bucket can belong to another account, so the app asks.
    expect([move.targetProblem(r2), move.sameNames(r2)]).toEqual([null, true]);
    expect([{ jurisdiction: 'eu' }, { bucket: 'photos' }, { from: 's3' as const }].map((change) => move.sameNames({ ...r2, ...change }))).toEqual([false, false, false]);
    expect(move.targetProblem({ ...r2, jurisdiction: 'eu', same: true })).toBeNull();
  });
  it('counts skipped and failed files as done', () => {
    expect(move.progressOf({ objects: 10, transferredObjects: 5, skippedObjects: 2, failedObjects: 1 })).toMatchObject({ done: 8, share: 0.8 });
    expect(move.progressOf({ objects: 0 }).share).toBeUndefined();
    expect(move.progressOf({ objects: 1, transferredObjects: 5 }).share).toBe(1);
  });
  it('explains the log', () => {
    expect(move.logOf({ createdAt: '', logType: 'importSkippedOversized', message: null, objectKey: 'a' })).toEqual({ label: 'Skipped, because it is too large', kind: 'skip' });
    expect(move.logOf({ createdAt: '', logType: 'somethingNew', message: null, objectKey: null })).toEqual({ label: 'somethingNew', kind: 'info' });
  });
});

describe('Logpush destinations', () => {
  const d = (change: Partial<log.Destination>): log.Destination => ({ ...log.EMPTY_DESTINATION, bucket: 'logs', folder: '/http/', keyId: 'id', secret: 'a+b/c=', region: 'eu-west-1', ...change });
  it('are written as Cloudflare expects them', () => {
    expect(log.destinationOf(d({}), 'acc')).toBe('r2://logs/http/{DATE}?account-id=acc&access-key-id=id&secret-access-key=a%2Bb%2Fc%3D');
    expect(log.destinationOf(d({ kind: 's3', daily: false, encrypt: true }), 'acc')).toBe('s3://logs/http?region=eu-west-1&sse=AES256');
    expect(log.destinationOf(d({ kind: 'like-s3', folder: '', endpoint: 'https://s3.example.com/' }), 'acc')).toBe('s3://logs/{DATE}?region=eu-west-1&access-key-id=id&secret-access-key=a%2Bb%2Fc%3D&endpoint=s3.example.com');
    expect(log.destinationOf(d({ kind: 'http', url: 'https://a.example/x?y=1', header: 'Bearer t' }), 'acc')).toBe('https://a.example/x?y=1&header_Authorization=Bearer%20t');
  });
  it('need a proof only where Cloudflare can write without a key', () => {
    expect(['s3', 'r2', 'like-s3'].map((kind) => log.needsProof(log.destinationOf(d({ kind: kind as log.Kind, endpoint: 's3.example.com' }), 'acc')))).toEqual([true, false, false]);
    expect(['gs://a/b', 'sumo://a.example/x', 'azure://a', 'datadog://a?header_DD-API-KEY=x', 'https://a'].map(log.needsProof)).toEqual([true, true, false, false, false]);
  });
  it('never show a key', () => {
    expect(log.shownDestination(log.destinationOf(d({}), 'acc'))).toBe('r2://logs/http/{DATE}');
    expect(log.shownDestination('https://user:secret@hooks.example/services/T0/secret?x=secret')).toBe('https://hooks.example');
    expect(log.shownDestination('splunk://host:8088/x?header_Authorization=secret')).toBe('splunk://host:8088');
  });
  it('are checked', () => {
    expect(log.destinationProblem(d({}))).toBeNull();
    expect(log.destinationProblem(d({ secret: '' }))).toMatch(/Both parts/);
    expect(log.destinationProblem(d({ bucket: 'logs/x' }))).toMatch(/only the name/);
    expect(log.destinationProblem(d({ kind: 's3', region: '' }))).toMatch(/region/);
    expect(log.destinationProblem(d({ kind: 'http', url: 'http://a.example' }))).toMatch(/https/);
    expect(log.destinationProblem(d({ kind: 'other', address: 'ftp://a' }))).toMatch(/has to start/);
    expect(log.destinationProblem(d({ kind: 'other', address: 'gs://bucket/logs/{DATE}' }))).toBeNull();
  });
});

describe('Logpush jobs', () => {
  const when = (key: string, operator: string, value: string) => ({ key, operator, value });
  it('write filters as Cloudflare expects them', () => {
    expect(log.filterOf([], false)).toBeUndefined();
    expect(JSON.parse(log.filterOf([when('EdgeResponseStatus', 'in', '500, 502,'), when('ClientRequestHost', 'eq', ' a.example ')], false)!)).toEqual({ where: { and: [{ key: 'EdgeResponseStatus', operator: 'in', value: [500, 502] }, { key: 'ClientRequestHost', operator: 'eq', value: 'a.example' }] } });
    expect(JSON.parse(log.filterOf([when('ClientCountry', '!in', 'de, 12')], true)!)).toEqual({ where: { or: [{ key: 'ClientCountry', operator: '!in', value: ['de', '12'] }] } });
  });
  it('check filters', () => {
    expect(log.filterProblem([when('', 'eq', 'x')], false)).toMatch(/Choose a field/);
    expect(log.filterProblem([when('A', 'eq', ' ')], false)).toMatch(/needs a value/);
    expect(log.filterProblem([when('A', 'gt', 'x')], false)).toMatch(/number/);
    expect(log.filterProblem([when('A', 'eq', 'x'.repeat(1000))], false)).toMatch(/too long/);
    expect(log.filterFields('firewall_events', ['Action', 'ClientIP'])).toEqual(['ClientIP']);
  });
  it('send only what is needed when they are created', () => {
    const draft: log.JobDraft = { name: '', dataset: 'http_requests', fields: ['RayID'], conditions: [], any: false, options: log.EMPTY_OPTIONS, destination: { ...log.EMPTY_DESTINATION, kind: 's3', bucket: 'b', folder: '', daily: false, region: 'r' }, proof: ' p ', enabled: true };
    expect(log.newJob(draft, 'acc')).toEqual({ dataset: 'http_requests', enabled: true, destination_conf: 's3://b?region=r', output_options: { field_names: ['RayID'], output_type: 'ndjson', timestamp_format: 'rfc3339' }, ownership_challenge: 'p' });
    const more = log.newJob({ ...draft, dataset: 'dns_logs', name: 'x', options: { ...log.EMPTY_OPTIONS, sample: '10', attack: true, seconds: '60', megabytes: '5' }, destination: { ...draft.destination, kind: 'http', url: 'https://a.example' } }, 'acc');
    expect(more).toEqual({ dataset: 'dns_logs', name: 'x', enabled: true, destination_conf: 'https://a.example', output_options: { field_names: ['RayID'], output_type: 'ndjson', timestamp_format: 'rfc3339', sample_rate: 0.1 }, max_upload_interval_seconds: 60, max_upload_bytes: 5_000_000 });
  });
  it('keep the output options that the form does not show', () => {
    const job = SEEDS['logpush/logpush'][0] as unknown as log.JobRow, options = log.optionsOf(job), fields = job.output_options!.field_names!;
    expect(options).toEqual({ type: 'ndjson', time: 'rfc3339', sample: '10', attack: false, seconds: '60', records: '', megabytes: '' });
    expect(log.changedJob(job, { name: job.name!, fields: [...fields].reverse(), options })).toEqual({});
    expect(log.changedJob(job, { name: 'other', fields, options: { ...options, sample: '100', seconds: '' } })).toEqual({ name: 'other', max_upload_interval_seconds: 0, output_options: { field_names: fields, output_type: 'ndjson', timestamp_format: 'rfc3339', sample_rate: 1, 'CVE-2021-44228': true, record_prefix: '{' } });
  });
  it('are checked', () => {
    expect(log.optionsProblem(log.EMPTY_OPTIONS)).toBeNull();
    for (const [change, text] of [[{ sample: '0' }, /share/], [{ sample: '101' }, /share/], [{ seconds: '29' }, /30 to 300/], [{ records: '999' }, /1,000/], [{ megabytes: '1001' }, /5 to/]] as const) expect(log.optionsProblem({ ...log.EMPTY_OPTIONS, ...change })).toMatch(text);
    expect(log.jobNameProblem('a b')).toMatch(/dashes/);
  });
  it('can have any size of files, so that a job from another tool can be renamed', () => {
    const job = { ...SEEDS['logpush/logpush'][0], max_upload_bytes: 5_242_880 } as unknown as log.JobRow, options = log.optionsOf(job), fields = job.output_options!.field_names!;
    expect(options.megabytes).toBe('5.24288');
    expect(log.optionsProblem(options)).toBeNull();
    expect(log.changedJob(job, { name: 'other', fields, options })).toEqual({ name: 'other' });
    // For a computer, 8.000001 * 1e6 is 8000000.999999999.
    expect(log.changedJob(job, { name: job.name!, fields, options: { ...options, megabytes: '8.000001' } })).toEqual({ max_upload_bytes: 8_000_001 });
    for (const megabytes of ['4.9', '1000.1', '5,5', '5.', '1e2']) expect(log.optionsProblem({ ...options, megabytes }), megabytes).toMatch(/5 to/);
    for (const other of ['seconds', 'records']) expect(log.optionsProblem({ ...options, [other]: '60.5' }), other).not.toBeNull();
  });
  it('starts with the usual fields of requests, and all fields of other logs', () => {
    expect(log.firstFields('http_requests', ['RayID', 'Cookies'])).toEqual(['RayID']);
    expect(log.firstFields('dns_logs', ['QueryName', 'Timestamp'])).toEqual(['QueryName', 'Timestamp']);
  });
  it('hide the destination with its keys', () => expect(logpush.hide).toContain('destination_conf'));
});

describe('spending limits', () => {
  const rows = SEEDS['billing/spending'] as unknown as spend.Policy[];
  const [limit, alert, off, reached] = rows;
  it('count money in whole cents', () => {
    expect(['50', '12.5', '0.07', '$ 1.10', '1,000', '-1', '1.234', ''].map(spend.centsOf)).toEqual([5000, 1250, 7, 110, null, null, null, null]);
  });
  it('send the whole policy without fields that Cloudflare adds', () => {
    expect(spend.policyBody(spend.draftOf(limit))).toEqual({ action: 'usage_block', enabled: true, name: 'Stop Workers at 50 dollars', product_id: 'workers', threshold_cents: 5000, notification_email: 'dev@example.com' });
    expect(spend.policyBody(spend.draftOf(off))).not.toHaveProperty('notification_email');
  });
  it('are checked', () => {
    const draft = spend.draftOf(alert);
    expect(spend.draftProblem(draft)).toBeNull();
    expect(spend.draftProblem({ ...draft, email: '' })).toMatch(/needs an email/);
    expect(spend.draftProblem({ ...draft, email: 'Me <a@b.example>' })).toMatch(/one email address/);
    expect(spend.draftProblem({ ...draft, amount: '0' })).toMatch(/more than zero/);
    expect(spend.draftProblem({ ...draft, name: 'ä'.repeat(101) })).toMatch(/too long/);
  });
  it('ask before a product can stop, and before nothing stops it any more', () => {
    const body = (p: spend.Policy, change = {}) => spend.policyBody({ ...spend.draftOf(p), ...change });
    expect(spend.saveQuestion(body(alert))).toBeNull();
    expect(spend.saveQuestion(body(limit))).toMatchObject({ danger: true, body: expect.stringContaining('error 1103') });
    expect(spend.saveQuestion(body(limit, { name: 'x', amount: '60' }), limit)).toBeNull();
    expect(spend.saveQuestion(body(limit, { amount: '10' }), limit)?.body).toContain('already spent $31.20');
    expect(spend.saveQuestion(body(limit, { action: 'notification' }), limit)?.title).toMatch(/Turn off the limit/);
    expect(spend.offQuestion(reached).body).toContain('starts to run again');
  });
  it('say that money already spent counts if nobody knows how much it is', () => {
    const body = (p: spend.Policy, change = {}) => spend.policyBody({ ...spend.draftOf(p), ...change });
    for (const [next, before] of [[body(limit)], [body(off, { enabled: true }), off], [body(limit), { ...alert, product_id: 'workers', current_state: undefined }]] as [ReturnType<typeof body>, spend.Policy?][]) expect(spend.saveQuestion(next, before)!.body).toMatch(/already spent in this billing period counts too\. If that is this much or more, the stop starts within minutes\.$/);
    // It is known, and it is less.
    expect(spend.saveQuestion(body(limit, { amount: '40' }), limit)!.body).not.toContain('already spent');
  });
  it('say that nothing limits the old product any more', () => {
    const moved = (p: spend.Policy, product: spend.Product) => spend.saveQuestion(spend.policyBody({ ...spend.draftOf(p), product }), p)!;
    expect(moved(limit, 'durable_objects').title).toBe('Stop Durable Objects at $50.00?');
    expect(moved(limit, 'durable_objects').body).toMatch(/Nothing stops Workers at \$50\.00 any more, so it can cost more than that\.$/);
    expect(moved(reached, 'workers').body).toMatch(/Durable Objects starts to run again within a few minutes\.$/);
    // It stopped nothing before.
    for (const p of [{ ...limit, enabled: false }, { ...limit, action: 'notification' as const }]) expect(spend.saveQuestion({ ...spend.policyBody(spend.draftOf(limit)), product_id: 'durable_objects' }, p)!.body).not.toContain('Nothing stops');
  });
  it('say what is known', () => {
    expect(rows.map((p) => spend.stateOf(p).label)).toEqual(['Below', 'Nearly reached', 'Off', 'Limit reached']);
    expect(spend.stateOf({ ...limit, current_state: undefined }).label).toBe('Not known');
    expect(spend.stateOf({ ...reached, action: 'notification' }).note).toContain('keeps running');
  });
  it('list what was changed', () => {
    expect(spend.differences({ details: { before: { ...limit, threshold_cents: 3000 }, after: limit } })).toEqual(['Amount from $30.00 to $50.00']);
    expect(spend.differences({ details: { before: { ...limit, enabled: false }, after: limit } })).toEqual([]);
    expect(spend.differences({ details: { before: { ...limit, name: 'x', enabled: false }, after: limit } })).toEqual(['Name from “x” to “Stop Workers at 50 dollars”', 'Now on']);
    expect(spend.differences({ details: { before: null, after: alert } })).toEqual(['Durable Objects, $20.00, only sends mail']);
  });
  it('cannot be changed by the general forms, which do not send the version', () => expect([spending.create, spending.edit, spending.remove, spending.toggle]).toEqual([undefined, undefined, undefined, undefined]));
});
