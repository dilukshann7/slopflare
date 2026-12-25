import { createHash } from 'node:crypto';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CloudflareClient, DEFAULT_BASE } from '../../src/main/client';
import { objectsIn } from '../../src/main/json-list';
import { commonStart, readPair } from '../../src/main/kv-files';
import { Moves } from '../../src/main/moves';
import type { Outgoing } from '../../src/main/send';
import { signedAddress } from '../../src/main/signed';
import { SqlReader } from '../../src/main/sql-file';
import { closeQuestion } from '../../src/main/uploads';
import type { Move } from '../../src/shared/types';

const TOKEN = 'cfut_secret-token-0123456789', ACCOUNT = 'a'.repeat(32), ID = 'db-1';
const PLACE = { accountId: ACCOUNT, id: ID, name: 'shop' };
const SIGNED = `https://${ACCOUNT}.r2.cloudflarestorage.com/files/one.sql?X-Amz-Signature=abc`;

interface Call { method: string; path: string; query: URLSearchParams; body: any }
type Answer = { result?: unknown; status?: number; error?: string; info?: object; bytes?: Buffer; lost?: boolean };

let folder = '';
let calls: Call[], sent: Outgoing[], told: Move[], waits: number[];
let answer: (call: Call) => Answer | Promise<Answer>;
let network: (out: Outgoing) => Response | Promise<Response>;
let moves: Moves;
const never = new AbortController().signal;

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), 'slopflare-data-'));
  calls = []; sent = []; told = []; waits = [];
  network = () => { throw new Error('nothing to send'); };
  const fetch = (async (url: string, init: RequestInit) => {
    const { pathname, searchParams } = new URL(url);
    const call: Call = { method: init.method!, path: pathname.replace('/client/v4', ''), query: searchParams, body: init.body ? JSON.parse(init.body as string) : undefined };
    calls.push(call);
    init.signal?.throwIfAborted();
    const { result = null, status = 200, error, info, bytes, lost } = await answer(call);
    if (lost) throw new Error('net::ERR_CONNECTION_RESET');
    if (bytes) return new Response(new Uint8Array(bytes), { status, headers: { 'content-type': 'application/octet-stream' } });
    return new Response(JSON.stringify({ success: status < 400, errors: error ? [{ code: 1, message: error }] : [], result, result_info: info }), { status, headers: { 'content-type': 'application/json' } });
  }) as typeof globalThis.fetch;
  moves = new Moves({
    client: new CloudflareClient(() => TOKEN, DEFAULT_BASE, fetch),
    send: async (out) => { sent.push(out); return network(out); },
    tell: (m) => told.push(m),
    wait: async (ms, signal) => { waits.push(ms); await Promise.resolve(); signal.throwIfAborted(); },
  });
});
afterEach(() => rmSync(folder, { recursive: true, force: true }));

const file = (name: string, content: string | Buffer) => { const path = join(folder, name); writeFileSync(path, content); return path; };
const md5 = (content: string) => createHash('md5').update(content).digest('hex');

describe('an address that Cloudflare names for a file', () => {
  it('has to be on a host of the internet and safe', () => {
    expect(signedAddress(SIGNED, DEFAULT_BASE)).toBe(SIGNED);
    for (const bad of [undefined, '', 'file:///C:/secret', SIGNED.replace('https', 'http'), 'https://me:pw@files.example.com/a', 'https://files.example.com:8443/a', 'https://127.0.0.1/a', 'https://[::1]/a', 'https://localhost/a', 'https://router.local/a', 'https://0x7f000001/a']) expect(() => signedAddress(bad, DEFAULT_BASE), String(bad)).toThrow('does not trust');
  });
  it('is on the test server while testing, and nowhere else', () => {
    expect(signedAddress('http://127.0.0.1:81/signed/a', 'http://127.0.0.1:81/client/v4')).toBe('http://127.0.0.1:81/signed/a');
    expect(() => signedAddress(SIGNED, 'http://127.0.0.1:81/client/v4')).toThrow();
  });
});

describe('reading an SQL file', () => {
  const read = (sql: string, size = sql.length || 1) => {
    const reader = new SqlReader();
    for (let i = 0; i < sql.length; i += size) reader.read(sql.slice(i, i + size));
    reader.end();
    return reader;
  };
  const DUMP = `PRAGMA defer_foreign_keys=TRUE;
-- the shop; with a comment; DROP TABLE nothing;
CREATE TABLE "customers" (id INTEGER PRIMARY KEY, name TEXT /* a; b */, note TEXT DEFAULT ';');
CREATE TABLE IF NOT EXISTS [order items] (id INTEGER);
DROP TABLE IF EXISTS \`old\`;
CREATE TABLE old (id INTEGER);
INSERT INTO customers VALUES (1, 'It''s; BEGIN TRANSACTION; --', 'x');
CREATE TRIGGER t AFTER INSERT ON customers BEGIN
  UPDATE customers SET name = 'a;b'; DELETE FROM old;
END;
DELETE FROM customers WHERE id = 1`;
  it.each([1, 2, 3, 7, 5000])('sees the statements, whatever the size of the parts (%i)', (size) => {
    const { statements, creates, drops, changes, transaction, reserved, long } = read(DUMP, size);
    expect({ statements, creates: [...creates], drops: [...drops], changes, transaction, reserved, long }).toEqual({ statements: 8, creates: ['customers'], drops: ['old'], changes: 2, transaction: false, reserved: false, long: 0 });
  });
  it('finds what Cloudflare refuses', () => {
    expect(read('PRAGMA foreign_keys=OFF;\nBEGIN TRANSACTION;\nCOMMIT;').transaction).toBe(true);
    expect(read('CREATE TABLE _cf_KV (key TEXT PRIMARY KEY, value BLOB) WITHOUT ROWID;').reserved).toBe(true);
    expect(read(`INSERT INTO a VALUES ('${'x'.repeat(100_001)}');`).long).toBe(1);
    expect(read('CREATE TRIGGER t AFTER INSERT ON a BEGIN UPDATE a SET b = CASE WHEN 1 THEN 2 END; END; SELECT 1;')).toMatchObject({ statements: 2, transaction: false });
    expect(read(' ;; -- nothing\n /* here */ ').statements).toBe(0);
  });
  it('measures a statement in bytes, as Cloudflare does', () => {
    const insert = (letters: number) => `INSERT INTO a VALUES ('${'\u0436'.repeat(letters)}');`;
    expect([insert(60_000), insert(49_980)].map((sql) => read(sql, 4096).long)).toEqual([1, 0]);
    // It counts from the beginning again for the next one.
    expect(read(insert(30_000) + insert(30_000)).long).toBe(0);
  });
  it.each([1, 3, 5000])('sees changes that do not begin a statement (parts of %i)', (size) => {
    const changes = (sql: string) => read(sql, size).changes;
    const long = `WITH old AS (SELECT id FROM t1 WHERE note IN (${Array.from({ length: 100 }, (_, i) => `'n${i}'`).join(', ')}))`;
    for (const sql of [
      'WITH old AS (SELECT id FROM t1) DELETE FROM t1 WHERE id IN old',
      `${long} DELETE FROM t1 WHERE id IN old`,
      'with x as (select 1) update t1 set a = 1',
      'WITH x AS (SELECT 1) REPLACE\n  INTO t1 SELECT * FROM x',
      'WITH x AS (SELECT 1) INSERT INTO t1 SELECT * FROM x',
      "INSERT INTO t1 (id, v) VALUES (1, 'x') ON CONFLICT (id) DO UPDATE SET v = excluded.v",
      `INSERT INTO t1 VALUES (1, '${'x'.repeat(500)}') ON CONFLICT DO /* or */\n\tupdate SET v = 1`,
    ]) expect(changes(`${sql};\nSELECT 1;`), sql).toBe(1);
    for (const sql of [
      `${long} SELECT * FROM old`,
      "WITH x AS (SELECT 'delete from t1' AS a) SELECT replace(a, 'update', '') FROM x -- delete",
      'WITH x AS (SELECT deleted_at, soft_delete, update_id FROM t1) SELECT * FROM x',
      'WITH x AS (SELECT a_name_that_is_far_too_long_to_delete, b FROM t1) SELECT * FROM x',
      "INSERT INTO t1 VALUES (1, 'on conflict do update set')",
      'INSERT INTO t1 VALUES (1) ON CONFLICT DO NOTHING',
      'CREATE TRIGGER a AFTER INSERT ON t1 BEGIN INSERT INTO t2 VALUES (1) ON CONFLICT DO UPDATE SET n = n + 1; END',
    ]) expect(changes(`${sql};\nSELECT 1;`), sql).toBe(0);
  });
});

describe('exporting a database', () => {
  const steps = (...list: object[]) => { answer = () => ({ result: list.length > 1 ? list.shift() : list[0] }); };
  const start = (choice = { tables: [] as string[], contents: 'all' as 'all' | 'schema' | 'data' }) => moves.exportSql(PLACE, choice, join(folder, 'shop.sql'), never);
  const ready = { success: true, status: 'complete', at_bookmark: 'b1', messages: [], result: { filename: 'x.sql', signed_url: SIGNED } };

  it('keeps asking with the bookmark, then saves the file without the token', async () => {
    steps({ success: true, at_bookmark: 'b1', messages: ['Uploaded part 1'] }, { success: true, status: 'active', at_bookmark: 'b1' }, ready);
    network = () => new Response('CREATE TABLE a;', { headers: { 'content-length': '15' } });
    expect(await start({ tables: ['orders'], contents: 'schema' })).toMatchObject({ state: 'done', done: 15, total: 15, kind: 'd1-export' });
    const dump = { output_format: 'polling', dump_options: { tables: ['orders'], no_data: true } };
    expect(calls.map((c) => [c.method, c.path, c.body])).toEqual([dump, { ...dump, current_bookmark: 'b1' }, { ...dump, current_bookmark: 'b1' }].map((body) => ['POST', `/accounts/${ACCOUNT}/d1/database/${ID}/export`, body]));
    expect(waits).toEqual([1000, 1000]);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ method: 'GET', url: SIGNED });
    expect(JSON.stringify(sent[0])).not.toContain('secret-token');
    expect(readFileSync(join(folder, 'shop.sql'), 'utf8')).toBe('CREATE TABLE a;');
    expect(told.every((m) => !JSON.stringify(m).includes('Signature'))).toBe(true);
  });
  it('asks once more after a lost connection, but does not start twice', async () => {
    let n = 0;
    answer = () => (++n === 2 ? { lost: true } : { result: n < 4 ? { success: true, at_bookmark: 'b1' } : ready });
    network = () => new Response('a');
    expect((await start()).state).toBe('done');
    expect(calls.filter((c) => !c.body.current_bookmark)).toHaveLength(1);
    expect(told.some((m) => m.state === 'waiting')).toBe(true);
  });
  it('tells what went wrong at Cloudflare, and leaves no file', async () => {
    steps({ success: false, error: 'Export is not supported for virtual tables' });
    expect(await start()).toMatchObject({ state: 'error', failure: { errors: [{ message: 'Export is not supported for virtual tables' }] } });
    expect(readdirSync(folder)).toEqual([]);
  });
  it('never fetches from an address that is not safe', async () => {
    steps({ ...ready, result: { signed_url: 'http://files.example.com/a' } });
    expect(await start()).toMatchObject({ state: 'error' });
    expect(sent).toEqual([]);
  });
  it('keeps the old file if the new one is not complete', async () => {
    file('shop.sql', 'old');
    steps(ready);
    network = () => new Response('half', { headers: { 'content-length': '9' } });
    expect(await start()).toMatchObject({ state: 'error', failure: { status: 0 } });
    expect(sent.length).toBeGreaterThan(1);
    expect(readdirSync(folder)).toEqual(['shop.sql']);
    expect(readFileSync(join(folder, 'shop.sql'), 'utf8')).toBe('old');
  });
  it('stops asking when it is cancelled, and refuses a second one meanwhile', async () => {
    let release = () => {};
    answer = async () => { await new Promise<void>((done) => { release = done; }); return { result: { success: true, at_bookmark: 'b1' } }; };
    const work = start();
    await vi.waitFor(() => expect(calls).toHaveLength(1));
    await expect(start()).rejects.toThrow('still running');
    moves.cancel(told[0].id);
    release();
    expect((await work).state).toBe('cancelled');
    expect(calls).toHaveLength(1);
    expect(readdirSync(folder)).toEqual([]);
  });
});

describe('importing into a database', () => {
  const SQL = 'CREATE TABLE a (id INTEGER);';
  const etag = md5(SQL);
  let steps: Record<string, Answer[]>;
  beforeEach(() => {
    steps = { init: [{ result: { filename: 'up.sql', upload_url: SIGNED } }], ingest: [{ result: { success: true, status: 'active', at_bookmark: 'i1', messages: [] } }], poll: [{ result: { success: true, status: 'complete', result: { num_queries: 1, meta: { rows_written: 4 } } } }] };
    let marks = 0;
    answer = ({ path, body }) => (path.endsWith('/time_travel/bookmark') ? { result: { bookmark: `mark-${++marks}` } } : steps[body.action].length > 1 ? steps[body.action].shift()! : steps[body.action][0]);
    network = () => new Response(null, { status: 200, headers: { etag: `"${etag}"` } });
  });
  const choose = (sql: string | Buffer = SQL) => moves.chooseSql(file('in.sql', sql), PLACE, never);
  const actions = () => calls.map((c) => c.body ?? 'bookmark');

  it('follows every step, and keeps the bookmark from right before', async () => {
    const plan = await choose();
    expect(plan).toMatchObject({ file: 'in.sql', size: SQL.length, statements: 1, creates: ['a'], problems: [] });
    expect(calls).toEqual([]);
    const move = await moves.importSql(plan.id, false, never);
    expect(move).toMatchObject({ state: 'done', bookmark: 'mark-2', statements: 1, written: 4, file: 'in.sql' });
    expect(actions()).toEqual(['bookmark', { action: 'init', etag }, 'bookmark', { action: 'ingest', etag, filename: 'up.sql' }, { action: 'poll', current_bookmark: 'i1' }]);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ method: 'PUT', url: SIGNED });
    expect(sent[0].headers).toBeUndefined();
    expect(sent[0].body!.toString()).toBe(SQL);
  });
  it('names every table that it creates or deletes, however many there are', async () => {
    const names = Array.from({ length: 150 }, (_, i) => `t${i}`);
    expect(await choose(names.map((n) => `DROP TABLE ${n};`).join('\n'))).toMatchObject({ drops: names, changes: 150 });
    expect((await choose(names.map((n) => `CREATE TABLE ${n} (id INTEGER);`).join('\n'))).creates).toEqual(names);
  });
  it('does not send a file that Cloudflare has already', async () => {
    steps.init = [{ result: { success: true, status: 'active', at_bookmark: 'i9', messages: [] } }];
    expect(await moves.importSql((await choose()).id, false, never)).toMatchObject({ state: 'done', bookmark: 'mark-1' });
    expect(sent).toEqual([]);
    expect(actions().at(-1)).toEqual({ action: 'poll', current_bookmark: 'i9' });
  });
  it('imports nothing without a bookmark, unless the person knows', async () => {
    const usual = answer;
    answer = (call) => (call.path.endsWith('bookmark') ? { result: {} } : usual(call));
    expect(await moves.importSql((await choose()).id, false, never)).toMatchObject({ state: 'error', failure: { errors: [{ message: expect.stringContaining('no way back') }] } });
    expect(actions()).toEqual(['bookmark']);
    expect(await moves.importSql((await choose()).id, true, never)).toMatchObject({ state: 'done', bookmark: undefined });
  });
  it('imports nothing if another file arrived', async () => {
    network = () => new Response(null, { status: 200, headers: { etag: '"other"' } });
    expect(await moves.importSql((await choose()).id, false, never)).toMatchObject({ state: 'error', failure: { errors: [{ message: expect.stringContaining('Nothing was imported') }] } });
    expect(actions().some((a) => a.action === 'ingest')).toBe(false);
  });
  it('imports nothing if the file changed after the question', async () => {
    const { id } = await choose();
    file('in.sql', 'DROP TABLE a;');
    expect(await moves.importSql(id, false, never)).toMatchObject({ state: 'error', failure: { errors: [{ message: expect.stringContaining('was changed') }] } });
    expect(calls).toEqual([]);
  });
  it('gives the reason of Cloudflare', async () => {
    steps.poll = [{ result: { success: false, error: 'table a already exists' } }];
    const move = await moves.importSql((await choose()).id, false, never);
    expect(move).toMatchObject({ state: 'error', failure: { errors: [{ message: 'table a already exists' }] } });
    expect(move.unsure).toBeUndefined();
  });
  it('does not begin twice when an answer is lost, and says that it is unsure', async () => {
    steps.ingest = [{ lost: true }];
    expect(await moves.importSql((await choose()).id, false, never)).toMatchObject({ state: 'error', unsure: true });
    expect(actions().filter((a) => a.action === 'ingest')).toHaveLength(1);
    steps.ingest = [{ result: { success: true, at_bookmark: 'i1' } }];
    steps.poll = [{ result: { success: false, error: 'Not currently importing anything.' } }];
    expect(await moves.importSql((await choose()).id, false, never)).toMatchObject({ state: 'done', unsure: true });
  });
  it('cannot be cancelled once Cloudflare has begun', async () => {
    steps.poll = [{ result: { success: true, at_bookmark: 'i1' } }, { result: { success: true, status: 'complete' } }];
    const usual = answer;
    answer = (call) => { if (call.body?.action === 'poll') moves.cancel(told[0].id); return usual(call); };
    expect((await moves.importSql((await choose()).id, false, never)).state).toBe('done');
  });
  it('refuses files that cannot work before anything is sent', async () => {
    expect((await choose('SQLite format 3\0...')).problems[0]).toContain('SQLite database');
    expect((await choose('')).problems[0]).toContain('no SQL statement');
    expect((await choose(Buffer.from([0xff, 0xfe, 65, 0]))).problems[0]).toContain('UTF-8');
    const plan = await choose('BEGIN TRANSACTION; COMMIT;');
    expect(plan.problems[0]).toContain('BEGIN TRANSACTION');
    await expect(moves.importSql(plan.id, false, never)).rejects.toThrow('Choose the file again');
  });
});

describe('a list of pairs', () => {
  const all = async (text: string | Buffer, size = 1, most = 1000) => {
    const bytes = Buffer.from(text), out: string[] = [];
    const parts = async function* () { for (let i = 0; i < bytes.length; i += size) yield bytes.subarray(i, i + size); };
    for await (const o of objectsIn(parts(), most)) out.push(o);
    return out;
  };
  it.each([3, 4, 5, 1000])('is read object by object, in parts of %i', async (size) => {
    const items = [{ key: 'a', value: '}],[{"\\' }, { key: 'ü', value: '', metadata: { deep: [{ er: '€' }] } }];
    expect((await all(`\ufeff [${items.map((i) => JSON.stringify(i)).join(' ,\n')}] \n`, size)).map((o) => JSON.parse(o))).toEqual(items);
    expect(await all('[ ]', size)).toEqual([]);
  });
  it('is refused if it is something else, or only a part', async () => {
    for (const bad of ['{"key":"a"}', '["a"]', '[{},]', '[{} {}]', '[{}] x', 'key,value']) await expect(all(bad), bad).rejects.toThrow('not a list');
    for (const cut of ['[', '[{"key":"a"', '[{}', '[{},']) await expect(all(cut), cut).rejects.toThrow('ends in the middle');
    await expect(all('')).rejects.toThrow('empty');
    await expect(all(Buffer.from([0xff, 0xfe, 0x5b, 0]), 4)).rejects.toThrow('UTF-16');
    await expect(all(`[{"a":"${'x'.repeat(2000)}"}]`, 100)).rejects.toThrow('larger');
  });
  it('is checked before Cloudflare could refuse it', () => {
    const now = 1_800_000_000_000;
    const read = (item: object) => readPair(JSON.stringify(item), now);
    expect(read({ key: 'a', value: 'b', base64: null, metadata: null, expiration: null, note: 1 }).pair).toEqual({ key: 'a', value: 'b' });
    expect(read({ key: 'a', value: 'AAEC', base64: true, expiration_ttl: 60, expiration: 5, metadata: { a: 1 } }).pair).toEqual({ key: 'a', value: 'AAEC', base64: true, expiration_ttl: 60, metadata: { a: 1 } });
    expect(read({ key: 'a', value: 'b', expiration: 1_800_000_059 }).expired).toBe(true);
    expect(read({ key: 'a', value: 'b', expiration: 1_800_000_060 }).expired).toBe(false);
    const bad: [object, string][] = [[{ value: 'a' }, 'no key'], [{ key: '..', value: 'a' }, 'cannot be'], [{ key: 'ü'.repeat(257), value: 'a' }, '512'], [{ key: 'a', value: 1 }, 'not text'], [{ key: 'a', value: 'a-_', base64: true }, 'base64'], [{ key: 'a', value: 'b', metadata: { x: 'y'.repeat(1024) } }, '1,024'], [{ key: 'a', value: 'b', expiration_ttl: 59 }, '60 seconds'], [{ key: 'a', value: 'b', expiration: '2027' }, 'not a time'], [{ key: 'a', value: 'x'.repeat(25 * 1024 ** 2 + 1) }, '25 MB']];
    for (const [item, why] of bad) expect(() => read(item), why).toThrow(why);
  });
  it('knows what all names begin with', () => {
    expect(commonStart(['user/1', 'user/22', 'user/3'])).toBe('user/');
    expect(commonStart(['a', 'b'])).toBe('');
    expect(commonStart(['x\ud83d\ude00', 'x\ud83d\ude01'])).toBe('x');
    expect(commonStart([])).toBe('');
  });
});

describe('keys and values', () => {
  type Stored = { value: Buffer; expiration?: number; metadata?: unknown };
  let store: Map<string, Stored>;
  let refuseBinary = false, largest = Infinity;
  /** A namespace like Cloudflare's, as far as the documentation describes it. */
  const namespace = ({ method, path, query, body }: Call): Answer => {
    if (path.endsWith('/keys')) {
      const names = [...store.keys()].filter((k) => k.startsWith(query.get('prefix') ?? '')).sort(), at = Number(query.get('cursor') ?? 0), limit = Number(query.get('limit'));
      return { result: names.slice(at, at + limit).map((name) => { const { value: _v, ...rest } = store.get(name)!; return { name, ...rest }; }), info: { count: 0, cursor: at + limit < names.length ? String(at + limit) : '' } };
    }
    if (path.endsWith('/bulk/get')) {
      if (body.keys.length > 100) return { status: 400, error: 'too many keys' };
      const found = body.keys.map((k: string) => [k, store.get(k)]) as [string, Stored | undefined][];
      if (found.reduce((sum, [, s]) => sum + (s?.value.length ?? 0), 0) > largest) return { status: 413, error: 'response too large' };
      if (refuseBinary && found.some(([, s]) => s?.value.includes(0xff))) return { status: 400, error: 'value is not text' };
      return { result: { values: Object.fromEntries(found.map(([k, s]) => [k, s ? { value: s.value.toString('utf8'), metadata: s.metadata ?? null, expiration: s.expiration } : null])) } };
    }
    if (method === 'PUT') {
      for (const p of body) store.set(p.key, { value: Buffer.from(p.value, p.base64 ? 'base64' : 'utf8'), ...(p.expiration && { expiration: p.expiration }), ...(p.metadata !== undefined && { metadata: p.metadata }) });
      return { result: { successful_key_count: body.length, unsuccessful_keys: [] } };
    }
    const one = store.get(decodeURIComponent(path.split('/values/')[1]));
    return one ? { bytes: one.value } : { status: 404, error: 'key not found' };
  };
  beforeEach(() => { store = new Map(); refuseBinary = false; largest = Infinity; answer = namespace; });
  const save = (prefix = '') => moves.exportPairs(PLACE, prefix, undefined, join(folder, 'kv.json'), never);
  const saved = () => JSON.parse(readFileSync(join(folder, 'kv.json'), 'utf8'));
  const later = Math.floor(Date.now() / 1000) + 90_000;

  it.each([false, true])('go to a file and come back as they were (binary refused: %s)', async (refuse) => {
    refuseBinary = refuse;
    for (let i = 0; i < 1234; i++) store.set(`user/${i}`, { value: Buffer.from(`Zoë ${i}`) });
    store.set('blob', { value: Buffer.from([0, 0xff, 0xfe, 1]), metadata: { type: 'image' }, expiration: later });
    store.set('odd \ufffd', { value: Buffer.from('a real \ufffd'), metadata: ['x'] });
    store.set('__proto__', { value: Buffer.from('1') });
    expect(await save()).toMatchObject({ state: 'done', done: 1237, gone: 0 });
    expect(saved()).toHaveLength(1237);
    expect(saved().find((p: any) => p.key === 'blob')).toEqual({ key: 'blob', value: 'AP/+AQ==', base64: true, expiration: later, metadata: { type: 'image' } });
    expect(saved().find((p: any) => p.key === 'user/7')).toEqual({ key: 'user/7', value: 'Zoë 7' });
    expect(calls.filter((c) => c.path.endsWith('/bulk/get')).every((c) => c.body.keys.length <= 100)).toBe(true);

    const before = new Map(store);
    store.clear();
    const plan = await moves.choosePairs(join(folder, 'kv.json'), PLACE, never);
    expect(plan).toMatchObject({ pairs: 1237, replaces: 0, expired: 0, problems: [] });
    expect(await moves.importPairs(plan.id, false, never)).toMatchObject({ state: 'done', done: 1237, total: 1237 });
    expect(calls.filter((c) => c.method === 'PUT').map((c) => c.body.length)).toEqual([1000, 237]);
    expect(store).toEqual(before);
  });
  it('are read in smaller groups if an answer would be too large', async () => {
    for (let i = 0; i < 8; i++) store.set(`k${i}`, { value: Buffer.from('x'.repeat(10)) });
    largest = 25;
    expect(await save('k')).toMatchObject({ state: 'done', done: 8 });
    largest = 5;
    expect(await save('k')).toMatchObject({ state: 'done', done: 8 });
    expect(saved().map((p: any) => p.key)).toEqual(['k0', 'k1', 'k2', 'k3', 'k4', 'k5', 'k6', 'k7']);
  });
  it('leave out what is gone meanwhile, and count it', async () => {
    store.set('a', { value: Buffer.from('1') });
    store.set('b', { value: Buffer.from('2') });
    answer = (call) => { if (call.path.endsWith('/bulk/get')) store.delete('a'); return namespace(call); };
    expect(await save()).toMatchObject({ done: 1, gone: 1 });
    expect(saved()).toEqual([{ key: 'b', value: '2' }]);
  });
  it('leave no file behind when the export fails or is cancelled', async () => {
    for (let i = 0; i < 300; i++) store.set(`k${i}`, { value: Buffer.from('1') });
    answer = (call) => (calls.length > 2 ? { status: 403, error: 'Authentication error' } : namespace(call));
    expect(await save()).toMatchObject({ state: 'error', failure: { status: 403 } });
    expect(readdirSync(folder)).toEqual([]);
    calls = [];
    answer = (call) => { if (calls.length > 2) moves.cancel(told.at(-1)!.id); return namespace(call); };
    expect((await save()).state).toBe('cancelled');
    expect(readdirSync(folder)).toEqual([]);
  });
  it('tell which keys exist, and leave them alone if wanted', async () => {
    store.set('a', { value: Buffer.from('old') });
    const path = file('in.json', JSON.stringify([{ key: 'a', value: 'new' }, { key: 'ab', value: '1' }, { key: 'gone', value: '2', expiration: 1000 }]));
    let plan = await moves.choosePairs(path, PLACE, never);
    expect(plan).toMatchObject({ pairs: 2, replaces: 1, existing: ['a'], expired: 1 });
    expect(calls.every((c) => c.method === 'GET')).toBe(true);
    expect(await moves.importPairs(plan.id, true, never)).toMatchObject({ done: 1, total: 1 });
    expect(store.get('a')!.value.toString()).toBe('old');
    plan = await moves.choosePairs(path, PLACE, never);
    expect(await moves.importPairs(plan.id, false, never)).toMatchObject({ done: 2, total: 2 });
    expect(store.get('a')!.value.toString()).toBe('new');
  });
  it('are looked for only where the file has keys, and not without end', async () => {
    const path = file('in.json', JSON.stringify(Array.from({ length: 30 }, (_, i) => ({ key: `user/${i}`, value: '1' }))));
    answer = () => ({ result: Array.from({ length: 1000 }, (_, i) => ({ name: `user/x${i}` })), info: { cursor: 'more' } });
    expect(await moves.choosePairs(path, PLACE, never)).toMatchObject({ unsure: true, replaces: 0 });
    expect(calls).toHaveLength(100);
    expect(calls[0].query.get('prefix')).toBe('user/');
  });
  it('are sent again if Cloudflare could not write them, and named in the end', async () => {
    const path = file('in.json', JSON.stringify([{ key: 'a', value: '1' }, { key: 'b', value: '2' }]));
    const { id } = await moves.choosePairs(path, PLACE, never);
    calls = [];
    answer = ({ body }) => ({ result: { unsuccessful_keys: body.map((p: any) => p.key).filter((k: string) => k === 'b') } });
    expect(await moves.importPairs(id, false, never)).toMatchObject({ state: 'done', done: 1, failed: { count: 1, keys: ['b'] } });
    expect(calls.map((c) => c.body.map((p: any) => p.key))).toEqual([['a', 'b'], ['b'], ['b'], ['b']]);
  });
  it('may have arrived although the answer is missing', async () => {
    const path = file('in.json', JSON.stringify(Array.from({ length: 1001 }, (_, i) => ({ key: `k${i}`, value: '1' }))));
    /** Imports the file with this answer to every PUT, and tells how it ended and what was sent. */
    const end = async (answers: (n: number, call: Call) => Answer) => {
      let n = 0;
      store.clear();
      answer = namespace;
      const { id } = await moves.choosePairs(path, PLACE, never);
      answer = (call) => answers(++n, call);
      const { state, done, unsure } = await moves.importPairs(id, false, never);
      return { state, done, unsure };
    };
    const lose = (call: Call) => { namespace(call); return { lost: true }; };
    const cancel = (call: Call) => { namespace(call); moves.cancel(told.at(-1)!.id); return { lost: true }; };
    expect(await end((_, call) => cancel(call))).toEqual({ state: 'cancelled', done: 0, unsure: true });
    expect(store.size).toBe(1000);
    expect(await end((n, call) => (n === 1 ? namespace(call) : cancel(call)))).toEqual({ state: 'cancelled', done: 1000, unsure: true });
    expect(await end((_, call) => lose(call))).toEqual({ state: 'error', done: 0, unsure: true });
    expect(await end(() => ({ status: 502, error: 'Bad gateway' }))).toEqual({ state: 'error', done: 0, unsure: true });
    // One try was lost, and the next one was refused for another reason.
    expect(await end((n, call) => (n === 1 ? lose(call) : { status: 403, error: 'Authentication error' }))).toEqual({ state: 'error', done: 0, unsure: true });
  });
  it('have not arrived if Cloudflare says no, or before anything was sent', async () => {
    const path = file('in.json', JSON.stringify([{ key: 'a', value: '1' }]));
    for (const [status, state] of [[403, 'error'], [429, 'error']] as const) {
      answer = namespace;
      const { id } = await moves.choosePairs(path, PLACE, never);
      answer = () => ({ status, error: 'No' });
      const move = await moves.importPairs(id, false, never);
      expect([move.state, move.done, move.unsure]).toEqual([state, 0, undefined]);
    }
    answer = namespace;
    const { id } = await moves.choosePairs(path, PLACE, never);
    expect((await moves.importPairs(id, false, never)).unsure).toBeUndefined();
  });
  it('refuse a file with two values for one key', async () => {
    expect((await moves.choosePairs(file('in.json', '[{"key":"a","value":"1"},{"key":"a","value":"2"}]'), PLACE, never)).problems[0]).toContain('more than once');
  });
});

it('asks before the app closes during an import', () => {
  expect(closeQuestion({ running: 1, publishing: 0, importing: 1 }).message).toBe('Data is still being imported.');
  expect(closeQuestion({ running: 2, publishing: 0, importing: 1 }).message).toBe('An upload is still running.');
});
