import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, truncateSync, utimesSync, writeFileSync } from 'node:fs';
import { createServer, request as httpRequest, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, join, relative } from 'node:path';
import { Readable } from 'node:stream';
import { createGunzip, gzipSync } from 'node:zlib';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CloudflareClient } from '../../src/main/client';
import { Downloads, isInside, localPaths, safePart } from '../../src/main/r2-download';
import { lookAt, MANY, MAX_OBJECT, MOST_PARTS, partSize, SIZES, TRIES, typeFor } from '../../src/main/r2-upload';
import type { Send } from '../../src/main/send';
import { closeQuestion, Uploads } from '../../src/main/uploads';
import type { BucketChoice, Download, Upload } from '../../src/shared/types';
import { createS3, etagOf, list, store, storedAs, type S3Mock } from '../mock/s3.mjs';

const TOKEN = 'cfut_secret-token-0123456789';
const ACCOUNT = 'a'.repeat(32);
const TARGET = { accountId: ACCOUNT, bucket: 'media', prefix: 'in/', jurisdiction: 'default' };
const MIB = 1024 ** 2;

/* ---------- A stand-in for the API and the S3 address ---------- */

interface Seen { method: string; path: string; query: URLSearchParams; headers: Record<string, unknown>; raw: string; size: number }
type Trouble = (r: Seen, res: ServerResponse) => boolean | void | Promise<boolean | void>;

let server: Server;
let base = '', folder = '';
let seen: Seen[] = [];
let objects: Map<string, Buffer | string>;
let s3: S3Mock;
let trouble: Trouble;
let told: Upload[] = [], saves: Download[] = [], waits: number[] = [];
let uploads: Uploads, downloads: Downloads;
let answersOfList = 1000;

const json = (res: ServerResponse, result: unknown, status = 200, errors: unknown[] = [], result_info?: object) => {
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(JSON.stringify({ success: status < 400, errors, result, result_info }));
};
const refuse = (res: ServerResponse, status: number, code: number, message: string) => (json(res, null, status, [{ code, message }]), true);

function api({ method, path, query }: Seen, raw: Buffer, res: ServerResponse) {
  if (path === '/user/tokens/verify') return json(res, { id: 'token-id', status: 'active' });
  const [, key] = path.match(/\/r2\/buckets\/media\/objects(?:\/(.+))?$/) ?? [];
  if (key === undefined) {
    const prefix = query.get('prefix') ?? '', cursor = query.get('cursor') ?? '', flat = query.get('delimiter');
    const all = list(objects, prefix, !!flat).keys.filter((k) => k.normalize() > cursor);
    const shown = all.slice(0, Math.min(Number(query.get('per_page')), answersOfList));
    return json(res, shown.map((k) => ({ key: k, size: objects.get(k)!.length, etag: etagOf(objects.get(k)!), storage_class: k.includes('rare') ? 'InfrequentAccess' : 'Standard', http_metadata: { contentEncoding: s3.encodings.get(k) } })), 200, [], { is_truncated: all.length > shown.length, cursor: shown.at(-1)?.normalize() });
  }
  const asked = decodeURIComponent(key), name = storedAs(objects, asked);
  if (method === 'PUT') { store(objects, asked, raw); return json(res, { key: asked }); }
  if (!objects.has(name)) return refuse(res, 404, 10007, 'The specified key does not exist.');
  const encoding = s3.encodings.get(name);
  res.writeHead(200, { 'content-type': 'application/octet-stream', ...(encoding && { 'content-encoding': encoding }) });
  res.end(objects.get(name));
}

/** Does what the app does with Chromium's network stack. */
const send: Send = ({ method, url, headers, body, onSent, signal }) => new Promise((resolve, reject) => {
  const req = httpRequest(url, { method, headers: { ...headers, ...(body || method === 'POST' ? { 'content-length': body?.length ?? 0 } : {}) }, signal }, (res) => {
    const empty = method === 'HEAD' || res.statusCode === 204;
    if (empty) res.resume();
    const body = res.headers['content-encoding'] === 'gzip' ? res.pipe(createGunzip()) : res;
    resolve(new Response(empty ? null : Readable.toWeb(body) as ReadableStream, { status: res.statusCode, headers: new Headers(Object.entries(res.headers).map(([k, v]) => [k, String(v)] as [string, string])) }));
  });
  req.on('error', (error) => reject(new Error(`net::${error.message}`)));
  req.end(body, () => onSent?.(body?.length ?? 0));
});

beforeEach(async () => {
  folder = mkdtempSync(join(tmpdir(), 'slopflare-r2-'));
  [seen, told, saves, waits] = [[], [], [], []];
  answersOfList = 1000;
  objects = new Map();
  trouble = () => {};
  s3 = createS3({ tokens: () => [[TOKEN, 'token-id']], objects });
  s3.least = MIB;
  server = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    try { for await (const chunk of req) chunks.push(chunk); } catch { return; }
    const raw = Buffer.concat(chunks), url = new URL(req.url!, 'http://x');
    const call: Seen = { method: req.method!, path: req.url!.split('?')[0].replace('/client/v4', ''), query: url.searchParams, headers: req.headers, raw: `${req.url} ${req.rawHeaders.join(' ')}`, size: raw.length };
    seen.push(call);
    if (await trouble(call, res)) return;
    if (call.path.startsWith('/s3/')) s3.handle(req, raw, res);
    else api(call, raw, res);
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/client/v4`;
  const client = new CloudflareClient(() => TOKEN, base);
  const wait = async (ms: number, signal: AbortSignal) => { signal.throwIfAborted(); waits.push(ms / 1000); };
  uploads = new Uploads({ client, send, token: () => TOKEN, tell: (u) => told.push(u), wait, sizes: { ...SIZES, request: 2 * MIB, amongMany: 2 * MIB, part: MIB } });
  downloads = new Downloads({ client, buckets: uploads.buckets, tell: (d) => saves.push(d), wait });
});
afterEach(async () => {
  await uploads.cancelAll();
  server.closeAllConnections();
  await new Promise((done) => server.close(done));
  rmSync(folder, { recursive: true, force: true });
});

const file = (path: string, content: string | Buffer = 'x') => {
  const at = join(folder, path);
  mkdirSync(dirname(at), { recursive: true });
  writeFileSync(at, content);
  return at;
};
/** Counts how many requests of a kind are on their way together, and how many there were beside the first. */
const together = (counts: (r: Seen) => boolean, wanted: number) => {
  const found = { most: 0, first: 0, all: 0 };
  let now = 0;
  trouble = async (r) => {
    if (!counts(r)) return;
    const first = !found.all++;
    found.most = Math.max(found.most, ++now);
    if (!first) await vi.waitFor(() => expect(found.most).toBeGreaterThanOrEqual(wanted));
    // Time for one that should not come.
    await new Promise((go) => setTimeout(go, first ? 30 : 5));
    if (first) found.first = found.most;
    now--;
  };
  return found;
};
const calls = (from = seen) => from.map((s) => `${s.path.startsWith('/s3/') ? 'S3 ' : ''}${s.method} ${s.path.replace(`/accounts/${ACCOUNT}/r2/buckets/media`, '').replace(/^\/s3\/[^/]+\/media/, '')}${[...s.query.keys()].filter((k) => k === 'uploads' || k === 'partNumber' || k === 'uploadId').map((k) => `?${k}${k === 'partNumber' ? s.query.get(k) : ''}`).join('')}`);
const toS3 = () => seen.filter((s) => s.path.startsWith('/s3/'));
const upload = async (paths: string[], existing: 'replace' | 'keep' = 'replace', target = TARGET) => uploads.sendToBucket((await uploads.lookAt(paths, target)).id, existing);
const last = () => told.at(-1)!;

/* ---------- Large files ---------- */

describe('a large file', () => {
  const content = randomBytes(3 * MIB + 5);
  const large = () => file('film.mp4', content);

  it('goes to the S3 address in equal parts, up to three at once, and the token never does', async () => {
    let now = 0, most = 0;
    trouble = async (r) => {
      if (!r.query.has('partNumber')) return;
      most = Math.max(most, ++now);
      await vi.waitFor(() => expect(most).toBeGreaterThanOrEqual(3));
      // Time for one that should not come.
      await new Promise((go) => setTimeout(go, 15));
      now--;
    };
    const result = await upload([large()]);
    expect(result).toMatchObject({ kind: 'r2', name: 'film.mp4', state: 'done', sent: content.length, total: content.length, r2: { files: 1, done: 1, failed: 0, problems: [] } });
    expect(result.leftover).toBeUndefined();
    expect(content.equals(objects.get('in/film.mp4') as Buffer)).toBe(true);
    expect(s3.types.get('in/film.mp4')).toBe('video/mp4');
    expect(most).toBe(3);
    const parts = seen.filter((s) => s.query.has('partNumber'));
    expect(parts.map((p) => [p.query.get('partNumber'), p.size]).sort()).toEqual([['1', MIB], ['2', MIB], ['3', MIB], ['4', 5]]);
    expect(calls().filter((c) => c.startsWith('S3 POST'))).toEqual(['S3 POST /in/film.mp4?uploads', 'S3 POST /in/film.mp4?uploadId']);
    // The server recalculates every signature, so it is enough that nothing else is said.
    expect(toS3().length).toBe(6);
    for (const { raw } of toS3()) {
      expect(raw).not.toContain(TOKEN);
      expect(raw).not.toContain('Bearer');
      expect(raw).toContain('Credential=token-id/');
    }
    expect(uploads.buckets.running.size).toBe(0);
  });

  it('asks for the ID of the token only once', async () => {
    await upload([large()]);
    await upload([large()]);
    expect(calls().filter((c) => c.endsWith('/verify'))).toEqual(['GET /user/tokens/verify']);
  });

  it('goes on after lost connections, with growing pauses', async () => {
    let cuts = 0;
    s3.trouble = ({ op, part }) => {
      if (op === 'part' && part === 2 && cuts < 3) return cuts++ === 1 ? { status: 503, code: 'ServiceUnavailable' } : 'cut';
    };
    expect((await upload([large()])).state).toBe('done');
    expect(content.equals(objects.get('in/film.mp4') as Buffer)).toBe(true);
    expect(waits).toEqual([1, 3, 5]);
    expect(told.some((u) => u.state === 'waiting')).toBe(true);
    // The parts that had arrived are not sent again.
    expect(seen.filter((s) => s.query.get('partNumber') === '1')).toHaveLength(1);
  });

  it('is complete if only the answer to the last request was lost', async () => {
    for (const code of ['NoSuchUpload', 'PreconditionFailed']) {
      let lost = false;
      objects.clear();
      s3.trouble = ({ op }) => {
        if (op !== 'complete') return;
        if (!lost) { lost = true; return { cut: true, after: true }; }
        return { status: code === 'NoSuchUpload' ? 404 : 412, code };
      };
      expect((await upload([large()])).r2, code).toMatchObject({ done: 1, failed: 0 });
      expect(calls().at(-1)).toBe('S3 HEAD /in/film.mp4');
    }
  });

  it('is not complete if R2 says so after it has answered with 200', async () => {
    let first = true;
    trouble = (r, res) => {
      if (r.method !== 'POST' || !r.query.has('uploadId') || !first) return;
      first = false;
      res.writeHead(200, { 'content-type': 'application/xml' });
      res.end('<?xml version="1.0" encoding="UTF-8"?>\n\n<Error><Code>InternalError</Code><Message>We encountered an internal error. Please try again.</Message></Error>');
      return true;
    };
    expect((await upload([large()])).state).toBe('done');
    expect(waits).toEqual([1]);
    expect(content.equals(objects.get('in/film.mp4') as Buffer)).toBe(true);
  });

  it('never replaces a file that appeared meanwhile', async () => {
    s3.trouble = ({ op }) => { if (op === 'complete') objects.set('in/film.mp4', 'of somebody else'); return undefined; };
    const result = await upload([large()], 'keep');
    expect(result.r2!.problems).toEqual([{ name: 'film.mp4', why: 'A file with this name was added to the bucket meanwhile. It was not replaced.' }]);
    expect(objects.get('in/film.mp4')).toBe('of somebody else');
    expect(s3.uploads.size).toBe(0);
    // Whoever agreed to replace it gets that.
    s3.trouble = () => undefined;
    expect((await upload([large()], 'replace')).r2!.done).toBe(1);
    expect((objects.get('in/film.mp4') as Buffer).length).toBe(content.length);
  });

  it('can be paused and goes on with what is left', async () => {
    let paused = false;
    s3.trouble = ({ op, part }) => {
      if (op === 'part' && part === 4 && !paused) { paused = true; uploads.pause(told[0].id); }
      return undefined;
    };
    const work = upload([large()]);
    await vi.waitFor(() => expect(last()?.state).toBe('paused'), 10_000);
    const before = seen.length;
    await new Promise((go) => setTimeout(go, 40));
    expect(seen.length).toBe(before);
    expect(uploads.running).toBe(1);
    expect(s3.uploads.size).toBe(1);
    await uploads.resume(told[0].id);
    expect((await work).state).toBe('done');
    expect(content.equals(objects.get('in/film.mp4') as Buffer)).toBe(true);
    const sent = seen.filter((s) => s.query.has('partNumber')).map((s) => s.query.get('partNumber'));
    expect(sent.slice(-1)).toEqual(['4']);
    expect(sent.length).toBeLessThanOrEqual(7);
  });

  it('is paused and not given up when the connection stays away', async () => {
    let away = true;
    s3.trouble = ({ op }) => (op === 'part' && away ? 'cut' : undefined);
    const work = upload([large()]);
    await vi.waitFor(() => expect(last()?.state).toBe('paused'), 10_000);
    expect(last().failure!.errors[0].message).toContain('Could not reach');
    expect(waits.filter((s) => s === TRIES.at(-1)).length).toBeGreaterThanOrEqual(4);
    away = false;
    await uploads.resume(told[0].id);
    const result = await work;
    expect([result.state, result.failure]).toEqual(['done', undefined]);
  });

  it('leaves nothing behind when it is cancelled, also while it is paused', async () => {
    for (const paused of [false, true]) {
      s3.trouble = ({ op, part }) => { if (op === 'part' && part === 3) (paused ? uploads.pause(told[0].id) : uploads.cancel(told[0].id)); return undefined; };
      told = [];
      const work = upload([large()]);
      if (paused) {
        await vi.waitFor(() => expect(last()?.state).toBe('paused'), 10_000);
        uploads.cancel(told[0].id);
      }
      const result = await work;
      expect([result.state, result.leftover, result.again]).toEqual(['cancelled', undefined, undefined]);
      expect(calls().filter((c) => c === 'S3 DELETE /in/film.mp4?uploadId')).toHaveLength(paused ? 2 : 1);
      expect([s3.uploads.size, objects.size, uploads.running]).toEqual([0, 0, 0]);
    }
  });

  it('is deleted at Cloudflare before the app ends', async () => {
    let ended: Promise<number> | undefined;
    s3.trouble = ({ op }) => { if (op === 'part') ended ??= uploads.cancelAll().then(() => s3.uploads.size); return undefined; };
    await upload([large()]);
    expect(await ended).toBe(0);
  });

  it('says so if its parts could not be deleted, and lists them to be cleared', async () => {
    let tries = 0;
    s3.trouble = ({ op, part }) => (op === 'abort' ? (tries++, { status: 500, code: 'InternalError' }) : op === 'part' && part === 1 ? { status: 400, code: 'InvalidPart', message: 'Wrong part.' } : undefined);
    const result = await upload([large()]);
    expect(result).toMatchObject({ state: 'done', leftover: true, again: true, r2: { done: 0, failed: 1, problems: [{ name: 'film.mp4', why: 'Wrong part.' }] } });
    expect(tries).toBe(3);
    s3.trouble = () => undefined;
    const { list, more } = await uploads.unfinished(TARGET);
    expect([list.map((u) => [u.key, u.uploadId, u.running]), more]).toEqual([[['in/film.mp4', 'upload-1', undefined]], false]);
    expect(Date.parse(list[0].started!)).toBeGreaterThan(Date.now() - 60_000);
    await uploads.clearUnfinished(TARGET, list[0]);
    expect((await uploads.unfinished(TARGET)).list).toEqual([]);
    // Somebody else may have been faster.
    await uploads.clearUnfinished(TARGET, list[0]);
    expect((await uploads.again(result.id)).r2!.done).toBe(1);
  });

  it('that is still on its way is not cleared by mistake', async () => {
    let looked: Promise<unknown> | undefined;
    s3.trouble = ({ op, part }) => {
      if (op === 'part' && part === 1) looked ??= (async () => {
        const { list } = await uploads.unfinished(TARGET);
        await expect(uploads.clearUnfinished(TARGET, list[0])).rejects.toThrow('still sending this file');
        return list;
      })();
      return undefined;
    };
    await upload([large()]);
    expect(await looked).toMatchObject([{ key: 'in/film.mp4', running: true }]);
  });

  it('that changes while it is sent is not completed', async () => {
    const path = large();
    s3.trouble = ({ op, part }) => { if (op === 'part' && part === 4) utimesSync(path, 1, 1); return undefined; };
    expect((await upload([path])).r2!.problems[0].why).toContain('The file was changed while it was uploaded');
    expect([s3.uploads.size, objects.size]).toEqual([0, 0]);
  });

  it('stops everything if the token may not write there', async () => {
    s3.trouble = () => ({ status: 403, code: 'AccessDenied', message: 'Access Denied' });
    const result = await upload([large(), file('b.txt')]);
    expect(result).toMatchObject({ state: 'error', again: true, failure: { status: 403, errors: [{ code: 10000, message: 'Access Denied' }] }, r2: { files: 2, done: 1 } });
    s3.trouble = () => undefined;
    const from = seen.length;
    expect((await uploads.again(result.id)).r2).toMatchObject({ files: 1, done: 1 });
    expect(calls(seen.slice(from)).some((c) => c.includes('b.txt'))).toBe(false);
    await expect(uploads.again(result.id)).rejects.toThrow('Choose the files again');
  });

  it('gets larger parts if it would have too many of them', () => {
    expect([partSize(1), partSize(SIZES.part * MOST_PARTS)]).toEqual([SIZES.part, SIZES.part]);
    for (const size of [SIZES.part * MOST_PARTS + 1, 2 * 1024 ** 4, MAX_OBJECT]) {
      expect(Math.ceil(size / partSize(size))).toBeLessThanOrEqual(MOST_PARTS);
      expect(partSize(size) % MIB).toBe(0);
    }
    expect(partSize(MAX_OBJECT)).toBeLessThan(5 * 1024 ** 3);
  });
});

/* ---------- Many files ---------- */

describe('files and folders for a bucket', () => {
  const site = () => {
    file('album/a.jpg', 'a');
    file('album/2024/b.jpg', 'bb');
    file('album/2024/deep/c.txt', 'ccc');
    file('album/.env', 'SECRET=1');
    file('album/Thumbs.db');
    file('album/2024/desktop.ini');
    mkdirSync(join(folder, 'album/nothing'));
    symlinkSync(join(folder, 'album/2024'), join(folder, 'album/linked'), 'junction');
    return join(folder, 'album');
  };

  it('are counted before anything is sent, with what is left out and why', async () => {
    const plan = await uploads.lookAt([site(), file('one.txt', '1234')], TARGET);
    expect(plan).toMatchObject({ files: 5, bytes: 18, entries: [{ name: 'album', files: 4, bytes: 14 }, { name: 'one.txt', bytes: 4 }], replaces: 0, existing: [], problems: [] });
    expect(plan.skipped.map((s) => s.path).sort()).toEqual(['album/2024/desktop.ini', 'album/Thumbs.db', 'album/linked']);
    expect(plan.notes).toEqual(['album/.env may hold passwords or keys. If this bucket is public, everybody can read it.', 'An empty folder is left out. R2 keeps folders only as a part of file names.']);
    expect(seen.every((s) => s.method === 'GET')).toBe(true);
    expect(JSON.stringify(plan)).not.toContain(JSON.stringify(folder).slice(1, -1));
  });

  it('keep their structure and go through the API', async () => {
    const result = await upload([site()]);
    expect(result).toMatchObject({ name: 'album', state: 'done', r2: { bucket: 'media', files: 4, done: 4 } });
    expect(Object.fromEntries([...objects].map(([k, v]) => [k, String(v)]))).toEqual({ 'in/album/a.jpg': 'a', 'in/album/2024/b.jpg': 'bb', 'in/album/2024/deep/c.txt': 'ccc', 'in/album/.env': 'SECRET=1' });
    const puts = seen.filter((s) => s.method === 'PUT');
    expect(puts.map((p) => [p.headers.authorization, p.headers['content-type']])).toContainEqual([`Bearer ${TOKEN}`, 'image/jpeg']);
    expect(toS3()).toEqual([]);
  });

  it('that are in the bucket already are found, and replaced only if the person wants that', async () => {
    const many = Array.from({ length: 25 }, (_, i) => file(`n${i}.txt`, 'new'));
    objects = s3.objects = new Map([['in/album/2024/b.jpg', 'old'], ['in/album/zzz', 'other'], ['in/n3.txt', 'old'], ['in/n30.txt', 'old'], ['in/sub/n4.txt', 'old']]);
    answersOfList = 2;
    const plan = await uploads.lookAt([site(), ...many], TARGET);
    expect(plan).toMatchObject({ files: 29, replaces: 2, existing: ['album/2024/b.jpg', 'n3.txt'] });
    expect(plan.unsure).toBeUndefined();
    const result = await uploads.sendToBucket(plan.id, 'keep');
    expect([result.r2!.files, objects.get('in/n3.txt'), String(objects.get('in/n4.txt')), objects.get('in/album/2024/b.jpg')]).toEqual([27, 'old', 'new', 'old']);
    await expect(uploads.sendToBucket(plan.id, 'replace')).rejects.toThrow('Choose the files again');
    // A few files are looked up by their names.
    const from = seen.length;
    expect(await uploads.lookAt(many.slice(0, 4), TARGET)).toMatchObject({ replaces: 4 });
    expect(seen.slice(from).map((s) => s.query.get('prefix'))).toEqual(['in/n0.txt', 'in/n1.txt', 'in/n2.txt', 'in/n3.txt']);
    expect((await upload(many.slice(0, 4))).r2!.done).toBe(4);
    expect(String(objects.get('in/n3.txt'))).toBe('new');
  });

  it('are found in a folder whose name was stored in another Unicode form', async () => {
    const theirs = 'U\u0308bung/', ours = '\u00dcbung/';
    objects.set(`${theirs}photos/a.jpg`, 'old').set(`${theirs}one.txt`, 'old');
    const paths = [dirname(file('photos/a.jpg', 'new')), file('one.txt', 'new')];
    file('photos/b.jpg', 'new');
    const plan = await uploads.lookAt(paths, { ...TARGET, prefix: theirs });
    expect(plan).toMatchObject({ files: 3, replaces: 2, existing: ['photos/a.jpg', 'one.txt'], entries: [{ name: 'photos', files: 2 }, { name: 'one.txt' }] });
    expect((await uploads.sendToBucket(plan.id, 'keep')).r2).toMatchObject({ files: 1, done: 1 });
    expect([...objects].map(([k, v]) => [k, String(v)])).toEqual([[`${theirs}photos/a.jpg`, 'old'], [`${theirs}one.txt`, 'old'], [`${ours}photos/b.jpg`, 'new']]);
    expect(last().name).toBe('photos/b.jpg');
  });

  it('that are still on their way count as being there, also if they wait or are paused', async () => {
    const go: (() => void)[] = [];
    trouble = async (r) => { if (r.method === 'PUT') await new Promise<void>((done) => go.push(done)); };
    const first = upload([file('x/contract.pdf', 'from x')]);
    await vi.waitFor(() => expect(go).toHaveLength(1));
    const second = upload([file('x/list.txt', 'from x')]);
    await vi.waitFor(() => expect(uploads.running).toBe(2));
    uploads.pause(told[0].id);
    await vi.waitFor(() => expect(go).toHaveLength(2));
    const paths = [file('y/contract.pdf', 'from y'), file('y/list.txt', 'from y'), file('y/other.txt', 'from y')];
    const plan = await uploads.lookAt(paths, TARGET);
    expect(plan).toMatchObject({ files: 3, replaces: 2, existing: ['contract.pdf', 'list.txt'], notes: ['contract.pdf, list.txt are still on their way to this bucket from another upload. If those arrive later, they may replace what you upload now.'] });
    // Another bucket or folder is another place.
    expect(await uploads.lookAt(paths, { ...TARGET, prefix: 'elsewhere/' })).toMatchObject({ replaces: 0, notes: [] });
    expect(await uploads.lookAt(paths, { ...TARGET, jurisdiction: 'eu' })).toMatchObject({ replaces: 0, notes: [] });
    trouble = () => {};
    void uploads.resume(told[0].id);
    go.forEach((f) => f());
    await Promise.all([first, second]);
    expect((await uploads.lookAt(paths, TARGET)).notes).toEqual([]);
  });

  it('that replace a file and are paused are named as well, because they can still replace a newer one', async () => {
    objects.set(`${TARGET.prefix ?? ''}contract.pdf`, Buffer.from('v1'));
    const go: (() => void)[] = [];
    trouble = async (r) => { if (r.method === 'PUT') await new Promise<void>((done) => go.push(done)); };
    const first = upload([file('x/contract.pdf', 'v2')]);
    await vi.waitFor(() => expect(go).toHaveLength(1));
    const plan = await uploads.lookAt([file('y/contract.pdf', 'v3')], TARGET);
    expect(plan).toMatchObject({ replaces: 1, notes: ['contract.pdf is still on its way to this bucket from another upload. If that one arrives later, it may replace what you upload now.'] });
    go.forEach((f) => f());
    await first;
  });

  it('that failed or were cancelled are not on their way any more', async () => {
    const go: (() => void)[] = [];
    trouble = async (r, res) => {
      if (r.method !== 'PUT') return;
      if (r.path.includes('locked')) return refuse(res, 409, 10069, 'The object is locked by the bucket policy.');
      await new Promise<void>((done) => go.push(done));
    };
    const locked = file('locked.txt'), slow = file('slow.txt'), work = upload([locked, slow]);
    await vi.waitFor(() => expect(go).toHaveLength(1));
    expect(await uploads.lookAt([locked, slow], TARGET)).toMatchObject({ replaces: 1, existing: ['slow.txt'] });
    uploads.cancel(told[0].id);
    expect(await uploads.lookAt([locked, slow], TARGET)).toMatchObject({ replaces: 0 });
    go.forEach((f) => f());
    await work;
  });

  it('never replace one that appeared meanwhile, although the API knows no condition', async () => {
    const plan = await uploads.lookAt([file('a.txt', 'mine'), file('b.txt', 'mine')], TARGET);
    objects.set('in/a.txt', 'of somebody else');
    const result = await uploads.sendToBucket(plan.id, 'replace');
    expect(result.r2).toMatchObject({ done: 1, failed: 1, problems: [{ name: 'a.txt', why: 'A file with this name was added to the bucket meanwhile. It was not replaced.' }] });
    expect(objects.get('in/a.txt')).toBe('of somebody else');
    // Whoever agrees to replace it gets that, without another look.
    const from = seen.length;
    expect((await upload([file('a.txt', 'mine')])).r2!.done).toBe(1);
    expect(calls(seen.slice(from))).toEqual(['GET /objects', 'PUT /objects/in%2Fa.txt']);
    expect(String(objects.get('in/a.txt'))).toBe('mine');
  });

  it('that arrived although the answer was lost are not taken for those of somebody else', async () => {
    let lost = 0;
    trouble = (r, res) => {
      if (r.method !== 'PUT' || lost++) return;
      objects.set('in/a.txt', 'mine');
      res.destroy();
      return true;
    };
    expect((await upload([file('a.txt', 'mine')])).r2).toMatchObject({ done: 1, failed: 0 });
    expect([lost, waits]).toEqual([1, [1]]);
  });

  it('are not called new if the bucket has too many files to look at', async () => {
    objects = s3.objects = new Map(Array.from({ length: 101 }, (_, i) => [`in/album/${String(i).padStart(3, '0')}`, '']));
    answersOfList = 1;
    const plan = await uploads.lookAt([site()], TARGET);
    expect(plan).toMatchObject({ unsure: true, replaces: 0 });
    await expect(uploads.sendToBucket(plan.id, 'keep')).rejects.toThrow('nothing to upload');
  });

  it('go on after one that fails, and what is left can be sent again', async () => {
    let broken = true;
    trouble = (r, res) => (broken && r.method === 'PUT' && r.path.includes('b.jpg') ? refuse(res, 409, 10069, 'The object is locked by the bucket policy.') : undefined);
    const gone = file('album/gone.txt');
    const plan = await uploads.lookAt([site()], TARGET);
    rmSync(gone);
    const result = await uploads.sendToBucket(plan.id, 'replace');
    expect(result).toMatchObject({ state: 'done', again: true, r2: { files: 5, done: 3, failed: 2 } });
    expect(result.r2!.problems).toEqual([{ name: 'album/2024/b.jpg', why: 'The object is locked by the bucket policy.' }, { name: 'album/gone.txt', why: 'This file is not there any more.' }]);
    broken = false;
    file('album/gone.txt');
    const from = seen.length;
    const rest = await uploads.again(result.id);
    expect(rest).toMatchObject({ state: 'done', r2: { files: 2, done: 2 } });
    expect(rest.again).toBeUndefined();
    expect(calls(seen.slice(from))).toEqual(['GET /objects', 'PUT /objects/in%2Falbum%2F2024%2Fb.jpg', 'GET /objects', 'PUT /objects/in%2Falbum%2Fgone.txt']);
  });

  it('stop at once if none of them can work', async () => {
    trouble = (r, res) => (r.method === 'PUT' ? refuse(res, 403, 10000, 'Authentication error') : undefined);
    expect(await upload([site()])).toMatchObject({ state: 'error', again: true, failure: { status: 403, errors: [{ code: 10000 }] } });
    expect(seen.filter((s) => s.method === 'PUT')).toHaveLength(1);
  });

  it('are sent eight at once after the first one, and only one at a time if they are large', async () => {
    const paths = Array.from({ length: 30 }, (_, i) => file(`n${i}.txt`, `file ${i}`));
    const small = together((r) => r.method === 'PUT', 8);
    expect(await upload(paths)).toMatchObject({ state: 'done', sent: 200, total: 200, r2: { done: 30, failed: 0 } });
    expect(small).toEqual({ most: 8, first: 1, all: 30 });
    for (let i = 0; i < 30; i++) expect(String(objects.get(`in/n${i}.txt`))).toBe(`file ${i}`);
    expect(told.every((u) => u.sent <= u.total)).toBe(true);
    // They are in memory as a whole, so large ones would need too much of it.
    const client = new CloudflareClient(() => TOKEN, base), mine = new Uploads({ client, send, token: () => TOKEN, tell: () => {}, sizes: { ...SIZES, small: 1 } });
    const large = together((r) => r.method === 'PUT', 1);
    expect((await mine.sendToBucket((await mine.lookAt(paths.slice(0, 6), TARGET)).id, 'replace')).r2!.done).toBe(6);
    expect(large.most).toBe(1);
  });

  it('are listed in their order if they fail, whichever failed first', async () => {
    const paths = Array.from({ length: 8 }, (_, i) => file(`n${i}.txt`));
    trouble = async (r, res) => {
      const n = Number(r.path.match(/n(\d)\.txt$/)?.[1]);
      if (r.method !== 'PUT' || ![2, 4, 6].includes(n)) return;
      await new Promise((go) => setTimeout(go, 60 - n * 10));
      return refuse(res, 409, 10069, `Locked ${n}`);
    };
    const result = await upload(paths);
    expect(result.r2).toMatchObject({ done: 5, failed: 3, problems: [2, 4, 6].map((n) => ({ name: `n${n}.txt`, why: `Locked ${n}` })) });
    trouble = () => {};
    expect((await uploads.again(result.id)).r2).toMatchObject({ files: 3, done: 3 });
  });

  it('go to the S3 address if there are very many, because the API allows only a few requests', async () => {
    const paths = Array.from({ length: MANY + 1 }, (_, i) => file(`many/${i}.txt`, `file ${i}`));
    file('many/film.mp4', randomBytes(2 * MIB + 1));
    const s3Files = together((r) => r.path.startsWith('/s3/') && r.method === 'PUT' && !r.query.has('partNumber'), 6);
    const result = await upload([dirname(paths[0])]);
    expect(result.r2).toMatchObject({ files: MANY + 2, done: MANY + 2, failed: 0 });
    expect(s3Files).toEqual({ most: 6, first: 1, all: MANY + 1 });
    expect(String(objects.get('in/many/200.txt'))).toBe('file 200');
    expect(seen.filter((s) => !s.path.startsWith('/s3/')).length).toBe(2);
    for (const { raw } of toS3()) expect(raw).not.toContain(TOKEN);
    // Without the ID of the token, the API has to do.
    uploads.buckets['keys'].clear();
    trouble = (r, res) => (r.path.endsWith('/verify') ? refuse(res, 400, 1, 'No') : undefined);
    const from = toS3().length;
    rmSync(join(folder, 'many/film.mp4'));
    expect((await upload([dirname(paths[0])])).r2!.done).toBe(MANY + 1);
    expect(toS3().length).toBe(from);
  });

  it('wait for each other, and a paused batch lets the next one pass', async () => {
    const go: (() => void)[] = [];
    trouble = async (r) => { if (r.method === 'PUT') await new Promise<void>((done) => go.push(done)); };
    const first = upload([file('1.txt'), file('2.txt')]);
    await vi.waitFor(() => expect(go).toHaveLength(1));
    const second = upload([file('3.txt')]);
    await vi.waitFor(() => expect(uploads.running).toBe(2));
    expect(last()).toMatchObject({ name: '3.txt', state: 'queued', total: 1, r2: { bucket: 'media', jurisdiction: 'default', files: 1, done: 0 } });
    const [a, b] = [told[0].id, last().id];
    uploads.pause(b);
    expect(last().state).toBe('queued');
    uploads.pause(a);
    await vi.waitFor(() => expect(go).toHaveLength(2));
    // It has to wait for its turn again.
    void uploads.resume(a);
    void uploads.resume(a);
    await vi.waitFor(() => expect(last()).toMatchObject({ id: a, state: 'queued' }));
    trouble = () => {};
    go.forEach((f) => f());
    expect((await second).state).toBe('done');
    expect((await first).r2!.done).toBe(2);
    expect([...objects.keys()].sort()).toEqual(['in/1.txt', 'in/2.txt', 'in/3.txt']);
    expect(closeQuestion({ running: 2, publishing: 0 }).message).toBe('An upload is still running.');
  });

  it('can be cancelled while they wait', async () => {
    const go: (() => void)[] = [];
    trouble = async (r) => { if (r.method === 'PUT') await new Promise<void>((done) => go.push(done)); };
    const first = upload([file('1.txt')]);
    await vi.waitFor(() => expect(go).toHaveLength(1));
    const second = upload([file('2.txt')]), third = upload([file('3.txt')]);
    await vi.waitFor(() => expect(uploads.running).toBe(3));
    uploads.cancel(told.find((u) => u.name === '2.txt')!.id);
    expect((await second).state).toBe('cancelled');
    trouble = () => {};
    go.forEach((f) => f());
    expect([(await first).state, (await third).state]).toEqual(['done', 'done']);
    expect([...objects.keys()].sort()).toEqual(['in/1.txt', 'in/3.txt']);
  });

  it('are refused if R2 cannot take them', async () => {
    const path = file('large.bin');
    truncateSync(path, SIZES.request + 1);
    const high = await lookAt([path], { prefix: '', jurisdiction: 'fedramp-high' });
    expect(high.plan).toMatchObject({ files: 0, problems: ['There is nothing to upload here.'], skipped: [{ path: 'large.bin', why: 'Larger than 300 MB. Cloudflare names no address for such files in FedRAMP High buckets' }] });
    expect((await lookAt([path], { prefix: '', jurisdiction: 'eu' })).files).toHaveLength(1);
    const deep = `${'d'.repeat(200)}/`.repeat(5);
    expect((await lookAt([file('x.txt')], { prefix: `${deep}${'e'.repeat(20)}` })).plan.skipped[0].why).toContain('1,024 bytes');
    // Windows shows files of several folders in the results of a search.
    expect((await lookAt([file('a/same.txt'), file('b/same.txt')], { prefix: '' })).plan).toMatchObject({ files: 1, skipped: [{ path: 'same.txt', why: 'Another file with this name is uploaded already' }] });
    expect((await lookAt([dirname(path).slice(0, 3)], { prefix: '' })).plan.problems).toEqual(['A whole drive cannot be uploaded. Choose a folder on it.']);
    expect((await lookAt([join(folder, 'nowhere')], { prefix: '' })).plan.skipped).toEqual([{ path: 'nowhere', why: 'This cannot be opened' }]);
  });

  it('get the types that browsers know', () => {
    expect(['a/b.js', 'c.MJS', 'favicon.ico', 'x/y.json', 'noending', 'z.unknown'].map(typeFor)).toEqual(['text/javascript', 'text/javascript', 'image/x-icon', 'application/json', 'application/octet-stream', 'application/octet-stream']);
  });
});

/* ---------- Names that become places on this computer ---------- */

/** Names that other programs may have given to files, and that must not mean anything special here. */
const HOSTILE = [
  '..', '.', '../x', '../../../../Windows/System32/evil.dll', 'a/../../b', 'a/..', './x', '...', '.. /x', ' ../x', '..\\..\\evil.exe', 'a\\..\\..\\b', '..%2F..%2Fx',
  'C:', 'C:/Windows/x', 'C:\\Windows\\x', 'c:evil.txt', 'D:', '/etc/passwd', '//server/share/x', '\\\\server\\share\\x', '\\\\?\\C:\\x', '\\\\.\\PhysicalDrive0', '//?/C:/x',
  'CON', 'con.txt', 'Aux.tar.gz', 'nul', 'NUL .txt', 'prn/x', 'COM1', 'com9.log', 'COM\u00b9', 'lpt\u00b2.txt', 'LPT0', 'CONIN$', 'conout$.txt', 'x/aux/y',
  'file.txt:hidden', 'x:$DATA', 'x::$DATA', 'x:Zone.Identifier', '$MFT', '$Extend/$Reparse',
  'dot.', 'dots...', 'space ', 'both. . ', 'dir./x', 'dir /x', ' ', '', 'a//b', '/', '//', 'trailing/',
  'tab\there', 'line\nbreak', 'null\0byte', 'del\x7f', 'c1\x85', 'a<b>c|d"e?f*g', 'exe\u202efdp.txt', 'a\u2066b', '\u200e',
  'x'.repeat(400), `${'y'.repeat(300)}.jpeg`, `${'z'.repeat(199)}..`, `${'\u{1F600}'.repeat(150)}.png`, `${'w'.repeat(196)} . .txt`, `.${'v'.repeat(300)}`,
  'A.txt', 'a.txt', 'a.TXT', 'Dir/a', 'dir/a', 'DIR/A', 'caf\u00e9', 'cafe\u0301', 'CAF\u00c9', 'thing', 'thing/inside', 'THING', 'a_b', 'a:b', 'a?b', 'a (2).txt', 'stra\u00dfe', 'STRASSE',
  '__proto__', 'constructor/x', 'toString', 'PROGRA~1/x', 'LONGFI~1.TXT', 'long file name.txt',
];

/** What Windows really makes of a path, without its own help. */
const RESERVED = /^(con|prn|aux|nul|conin\$|conout\$|(com|lpt)[0-9¹²³])[ ]*(\..*)?$/i;

describe('names from a bucket', () => {
  it('become names that Windows takes and that mean nothing else', () => {
    for (const name of HOSTILE) for (const part of [name, ...name.split('/')]) {
      const safe = safePart(part);
      expect(safe, JSON.stringify(part)).not.toMatch(/[<>:"/\\|?*\x00-\x1f\x7f-\x9f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]|[. ]$|^$/);
      expect(safe, JSON.stringify(part)).not.toMatch(RESERVED);
      expect(safe.length).toBeLessThanOrEqual(201);
      expect(safePart(safe)).toBe(safe);
    }
    expect(['photo one.jpg', '.env', 'größe.txt', '日本.png', 'a.b.c', 'x (2)', 'console.log', 'nullable', 'com10', 'COM', '-rf'].map(safePart)).toEqual(['photo one.jpg', '.env', 'größe.txt', '日本.png', 'a.b.c', 'x (2)', 'console.log', 'nullable', 'com10', 'COM', '-rf']);
    expect(['..', 'a.', 'CON', 'con.txt', '', 'C:', 'x:y', `${'y'.repeat(300)}.jpeg`].map(safePart)).toEqual(['__', 'a_', '_CON', '_con.txt', '_', 'C_', 'x_y', `${'y'.repeat(195)}.jpeg`]);
    // Half of a character would not be a name.
    expect(Buffer.from(safePart(`${'\u{1F600}'.repeat(150)}.png`)).toString()).not.toContain('\ufffd');
  });

  it('never lead out of the chosen folder, and never to the same place twice', () => {
    for (const root of ['C:\\Users\\me\\Saved files', 'D:\\', folder]) {
      const { paths } = localPaths(HOSTILE.map((name) => ({ name })), ['a.txt', 'Thing']);
      const places = new Set(['a.txt', 'Thing'].map((n) => join(root, n).toLowerCase()));
      paths.forEach((path, i) => {
        const place = join(root, ...path);
        expect(isInside(root, place), HOSTILE[i]).toBe(true);
        expect(relative(root, place).split('\\'), HOSTILE[i]).toEqual(path);
        expect(places.has(place.normalize().toLowerCase()), HOSTILE[i]).toBe(false);
        places.add(place.normalize().toLowerCase());
        expect(path.length).toBe(HOSTILE[i].split('/').length);
      });
    }
  });

  it('stay as they are if they can, and say what they become otherwise', () => {
    const items = ['a.txt', 'A.txt', 'Dir/x', 'dir/x', 'dir/y', 'what?/a', 'what?/b', 'x', 'x/y'].map((name) => ({ name }));
    expect(localPaths(items, ['X', 'other'])).toEqual({
      paths: [['a.txt'], ['A (2).txt'], ['Dir', 'x'], ['dir (2)', 'x'], ['dir (2)', 'y'], ['what_', 'a'], ['what_', 'b'], ['x (2)'], ['x (3)', 'y']],
      changes: [{ from: 'A.txt', to: 'A (2).txt' }, { from: 'dir/', to: 'dir (2)/' }, { from: 'what?/', to: 'what_/' }, { from: 'x', to: 'x (2)' }, { from: 'x/', to: 'x (3)/' }],
    });
    expect(localPaths([{ name: 'empty/inside/', folder: true }, { name: 'empty/a' }])).toEqual({ paths: [['empty', 'inside'], ['empty', 'a']], changes: [] });
    // Many names that become the same one do not take long.
    const same = localPaths(Array.from({ length: 20_000 }, () => ({ name: '?' })));
    expect(new Set(same.paths.map(String)).size).toBe(20_000);
  });

  it('are told apart from other folders', () => {
    expect([['C:\\a', 'C:\\a\\b'], ['C:\\a', 'C:\\a\\..b'], ['C:\\a', 'C:\\a'], ['C:\\a', 'C:\\ab'], ['C:\\a', 'C:\\'], ['C:\\a', 'D:\\a\\b'], ['C:\\a', 'C:\\a\\..\\b'], ['D:\\', 'D:\\x']].map(([a, b]) => isInside(a, b))).toEqual([true, true, true, false, false, false, false, true]);
    expect(isAbsolute(relative('C:\\a', 'D:\\a'))).toBe(true);
  });
});

/* ---------- Downloading ---------- */

describe('downloading', () => {
  const signal = new AbortController().signal;
  const choice = (files: string[], folders: string[] = [], prefix = ''): BucketChoice => ({ ...TARGET, prefix, folders, files: files.map((key) => ({ key, size: objects.get(key)?.length ?? 1 })) });
  const target = () => { const at = join(folder, 'saved'); mkdirSync(at, { recursive: true }); return at; };
  const save = async (what: BucketChoice, at = target()) => downloads.save((await downloads.lookAt(what, at)).id, signal);
  /** Everything below a folder. */
  const tree = (at: string, inside = ''): string[] => readdirSync(join(at, inside), { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? [`${inside}${e.name}/`, ...tree(at, `${inside}${e.name}/`)] : [`${inside}${e.name}`]));

  it('saves a folder with everything in it, and counts it first', async () => {
    for (const [k, v] of [['photos/a.jpg', 'a'], ['photos/2024/b.jpg', 'bb'], ['photos/2024/rare.jpg', 'rrr'], ['photos/empty/', ''], ['photoshop.txt', 'no'], ['notes.txt', 'note']]) objects.set(k, v);
    answersOfList = 2;
    const plan = await downloads.lookAt(choice(['notes.txt'], ['photos/']), target());
    expect(plan).toMatchObject({ folder: target(), files: 4, bytes: 10, renamed: 0, names: [], problems: [], notes: ['1 of these files is in infrequent access. Cloudflare charges for reading it.'] });
    expect(plan.free).toBeGreaterThan(0);
    expect(tree(target())).toEqual([]);
    const result = await downloads.save(plan.id, signal);
    expect(result).toMatchObject({ state: 'done', saved: 10, total: 10, again: false, r2: { files: 4, done: 4, failed: 0 } });
    expect(tree(target()).sort()).toEqual(['notes.txt', 'photos/', 'photos/2024/', 'photos/2024/b.jpg', 'photos/2024/rare.jpg', 'photos/a.jpg', 'photos/empty/']);
    expect(readFileSync(join(target(), 'photos/2024/b.jpg'), 'utf8')).toBe('bb');
    if (process.platform === 'win32') expect(readFileSync(join(target(), 'photos/a.jpg:Zone.Identifier'), 'utf8')).toContain('ZoneId=3');
    await expect(downloads.save(plan.id, signal)).rejects.toThrow('Choose the files again');
  });

  it('asks for sixteen files at once after the first one, also if they need the same new folders', async () => {
    const names = Array.from({ length: 60 }, (_, i) => `photos/${i % 3}/deep/${i}.txt`);
    for (const name of names) objects.set(name, `in ${name}`);
    objects.set('photos/empty/', '');
    const found = together((r) => r.path.includes('/objects/'), 16);
    const result = await save(choice([], ['photos/']));
    expect(result).toMatchObject({ state: 'done', again: false, saved: result.total, r2: { files: 60, done: 60, failed: 0, problems: [] } });
    expect(found).toEqual({ most: 16, first: 1, all: 60 });
    expect(tree(target()).filter((n) => !n.endsWith('/')).sort()).toEqual([...names].sort());
    for (const name of names) expect(readFileSync(join(target(), name), 'utf8')).toBe(`in ${name}`);
    expect(existsSync(join(target(), 'photos/empty'))).toBe(true);
    expect(saves.every((d) => d.saved <= d.total)).toBe(true);
  });

  it('stops the others if one is refused for a reason that goes for all, and saves the rest later', async () => {
    const names = Array.from({ length: 40 }, (_, i) => `all/${i}.txt`);
    for (const name of names) objects.set(name, name);
    let asked = 0;
    trouble = async (r, res) => {
      if (!r.path.includes('/objects/')) return;
      if (++asked === 10) return refuse(res, 403, 10000, 'Authentication error');
      if (asked > 10) await new Promise((go) => setTimeout(go, 50));
    };
    const first = await save(choice(names));
    expect(first).toMatchObject({ state: 'error', again: true, failure: { status: 403 } });
    expect(asked).toBeLessThan(40);
    expect(tree(target()).some((n) => n.endsWith('.part'))).toBe(false);
    trouble = () => {};
    const rest = await downloads.again(first.id, signal);
    expect(rest.r2).toMatchObject({ files: 40 - first.r2.done, done: 40 - first.r2.done, failed: 0 });
    // Nothing is missing, and nothing was saved twice.
    expect(tree(target()).filter((n) => !n.endsWith('/')).sort()).toEqual([...names].sort());
  });

  it('asks for one after the other if there are very many and the S3 address cannot be used', async () => {
    for (let i = 0; i <= MANY; i++) objects.set(`many/${i}.txt`, 'x');
    let now = 0, most = 0;
    trouble = async (r, res) => {
      if (r.path.endsWith('/verify')) return refuse(res, 400, 1, 'No');
      if (!r.path.includes('/objects/')) return;
      most = Math.max(most, ++now);
      await new Promise((go) => setImmediate(go));
      now--;
    };
    expect((await save(choice([], ['many/']))).r2).toMatchObject({ done: MANY + 1, failed: 0 });
    expect([most, toS3().length]).toEqual([1, 0]);
  });

  it('names files by the folder that is open', async () => {
    objects.set('in/deep/a.txt', 'a');
    await save(choice([], ['in/deep/'], 'in/'));
    expect(tree(target())).toEqual(['deep/', 'deep/a.txt']);
    await expect(downloads.lookAt(choice(['other/x'], [], 'in/'), target())).rejects.toThrow('in another folder');
  });

  it('takes names that differ only in their Unicode form for the same folder', async () => {
    const theirs = 'U\u0308bung/', ours = '\u00dcbung/';
    objects.set(`${theirs}old.txt`, 'old').set(`${ours}new.txt`, 'new').set(`${theirs}e\u0301te\u0301/a.txt`, 'a').set(`${ours}\u00e9t\u00e9/b.txt`, 'b');
    const plan = await downloads.lookAt(choice([`${theirs}old.txt`, `${ours}new.txt`], [`${theirs}e\u0301te\u0301/`], theirs), target());
    expect(plan).toMatchObject({ files: 4, renamed: 0 });
    expect((await downloads.save(plan.id, signal)).r2).toMatchObject({ done: 4, failed: 0 });
    expect(tree(target()).sort()).toEqual(['new.txt', 'old.txt', '\u00e9t\u00e9/', '\u00e9t\u00e9/a.txt', '\u00e9t\u00e9/b.txt']);
    // Cloudflare is asked for the names as it lists them.
    expect(seen.some((s) => decodeURIComponent(s.path).endsWith(`${theirs}old.txt`))).toBe(true);
  });

  it('says which files are stored compressed, and never calls an unpacked one the same', async () => {
    const log = 'one line of a log\n'.repeat(400), packed = gzipSync(log);
    objects.set('logs/one.log.gz', packed).set('logs/plain.txt', 'plain').set('logs/chunks', 'as it is');
    s3.encodings.set('logs/one.log.gz', 'gzip').set('logs/chunks', 'aws-chunked');
    const note = '1 of these files is stored compressed, and may be saved unpacked. Then it is not the same as in the bucket, and you see that at the end.';
    const plan = await downloads.lookAt(choice([], ['logs/']), target());
    expect(plan.notes).toEqual([note]);
    const result = await downloads.save(plan.id, signal);
    expect(result).toMatchObject({ state: 'done', again: false, r2: { files: 3, done: 2, failed: 1, problems: [{ name: 'logs/one.log.gz', why: `It was saved unpacked: it has 7,200 bytes here and ${packed.length} in the bucket.` }] } });
    expect(readFileSync(join(target(), 'logs/one.log.gz'), 'utf8')).toBe(log);
    // The page knows it of files that are chosen one by one.
    const chosen = { key: 'logs/one.log.gz', size: packed.length, packed: true };
    expect((await downloads.lookAt({ ...choice([]), files: [chosen] }, target())).notes).toEqual([note]);
    // The S3 address passes it on as well.
    for (let i = 0; i <= MANY; i++) { objects.set(`many/${i}.gz`, packed); s3.encodings.set(`many/${i}.gz`, 'gzip'); }
    expect((await save(choice([], ['many/']))).r2).toMatchObject({ done: 0, failed: MANY + 1 });
    expect(toS3()).toHaveLength(MANY + 1);
  });

  it('says so if a file is not as large as the list says', async () => {
    objects.set('a.log', 'longer by now').set('b.txt', 'b');
    const { id } = await downloads.lookAt({ ...choice([]), files: [{ key: 'a.log', size: 4 }, { key: 'b.txt', size: 1 }] }, target());
    expect((await downloads.save(id, signal)).r2).toMatchObject({ done: 1, failed: 1, problems: [{ name: 'a.log', why: expect.stringContaining('It was saved with 13 bytes, but the bucket listed 4.') }] });
  });

  it('goes on after a file that is not compressed as it says', async () => {
    for (const name of ['1.txt', '2.json', '3.txt']) objects.set(name, name);
    // Chromium's words for it, before the answer or in the middle of it.
    for (const at of ['start', 'middle']) {
      const wrong = new Error('net::ERR_CONTENT_DECODING_FAILED');
      const client = new CloudflareClient(() => TOKEN, base, (async (url: string, init: RequestInit) => {
        if (!url.endsWith('2.json')) return fetch(url, init);
        seen.push({ path: url } as Seen);
        if (at === 'start') throw wrong;
        return new Response(new ReadableStream({ start: (c) => c.error(wrong) }));
      }) as typeof fetch);
      const mine = new Downloads({ client, buckets: uploads.buckets, tell: () => {}, wait: async (ms) => void waits.push(ms) });
      seen = [];
      const { id } = await mine.lookAt(choice(['1.txt', '2.json', '3.txt']), target());
      const result = await mine.save(id, signal);
      expect(result, at).toMatchObject({ state: 'done', again: true, r2: { done: 2, failed: 1, problems: [{ name: '2.json', why: 'This file is marked as compressed, but it is not. It cannot be saved here.' }] } });
      expect([waits, seen.filter((s) => s.path.includes('2.json')).length]).toEqual([[], 1]);
    }
    expect(tree(target()).sort()).toEqual(['1 (2).txt', '1.txt', '3 (2).txt', '3.txt']);
  });

  it('never replaces what is there', async () => {
    objects.set('photos/a.jpg', 'new').set('A.txt', 'new').set('a.txt', 'second');
    file('saved/photos/mine.txt', 'mine');
    file('saved/a.txt', 'mine');
    const plan = await downloads.lookAt(choice(['A.txt', 'a.txt'], ['photos/']), target());
    expect(plan.names).toEqual([{ from: 'A.txt', to: 'A (2).txt' }, { from: 'a.txt', to: 'a (3).txt' }, { from: 'photos/', to: 'photos (2)/' }]);
    // Something else may take the name after that.
    file('saved/A (2).txt', 'mine too');
    await downloads.save(plan.id, signal);
    expect(['a.txt', 'A (2).txt', 'A (2) (2).txt', 'a (3).txt', 'photos/mine.txt', 'photos (2)/a.jpg'].map((n) => readFileSync(join(target(), n), 'utf8'))).toEqual(['mine', 'mine too', 'new', 'second', 'mine', 'new']);
    expect(tree(target()).some((n) => n.endsWith('.part'))).toBe(false);
  });

  it('writes nothing outside of the chosen folder, whatever the files are called', async () => {
    const names = HOSTILE.filter((name) => name && name !== '.' && name !== '..');
    for (const [i, name] of names.entries()) objects.set(name, `content ${i}`);
    const before = tree(folder).filter((n) => !n.startsWith('saved'));
    const result = await save(choice(names));
    expect(result.r2.problems).toEqual([]);
    expect(result.r2.done).toBe(names.length);
    expect(tree(folder).filter((n) => !n.startsWith('saved'))).toEqual(before);
    const files = tree(target()).filter((n) => !n.endsWith('/'));
    expect(files.map((n) => readFileSync(join(target(), n), 'utf8')).sort()).toEqual(names.map((_, i) => `content ${i}`).sort());
    for (const n of files) expect(statSync(join(target(), n)).isFile()).toBe(true);
    // As a folder of its own, everything stays in there.
    for (const [i, name] of names.entries()) objects.set(`all/${name}`, `content ${i}`);
    const other = join(folder, 'other');
    mkdirSync(other);
    expect((await downloads.save((await downloads.lookAt(choice([], ['all/']), other)).id, signal)).r2.failed).toBe(0);
    expect(readdirSync(other)).toEqual(['all']);
  });

  it('refuses a folder that leads somewhere else by now', async () => {
    objects.set('photos/2024/a.jpg', 'a').set('photos/b.jpg', 'b');
    const away = join(folder, 'away');
    mkdirSync(away);
    const plan = await downloads.lookAt(choice([], ['photos/']), target());
    // The folder inside comes last, and another program puts a link there before.
    (downloads as unknown as { plan: { items: unknown[] } }).plan.items.reverse();
    trouble = (r) => { if (r.path.includes('b.jpg')) symlinkSync(away, join(target(), 'photos/2024'), 'junction'); };
    const result = await downloads.save(plan.id, signal);
    expect(result.r2.problems).toEqual([{ name: 'photos/2024/a.jpg', why: 'This file would be saved outside of the chosen folder.' }]);
    expect(readdirSync(away)).toEqual([]);
  });

  it('does not take over a folder that appeared meanwhile', async () => {
    objects.set('photos/a.jpg', 'a');
    const plan = await downloads.lookAt(choice([], ['photos/']), target());
    file('saved/photos/mine.txt');
    expect((await downloads.save(plan.id, signal)).r2.problems[0].why).toContain('There is something called “photos” in the chosen folder now');
    expect(tree(target())).toEqual(['photos/', 'photos/mine.txt']);
  });

  it('goes on after one that fails, and tries what is left again', async () => {
    objects.set('a.txt', 'a').set('c.txt', 'c');
    const first = await save(choice(['a.txt', 'b.txt', 'c.txt', '..']));
    expect(first).toMatchObject({ state: 'done', again: true, r2: { files: 4, done: 2, failed: 2, problems: [{ name: 'b.txt', why: 'The specified key does not exist.' }, { name: '..', why: 'Cloudflare cannot be asked for a file with this name.' }] } });
    objects.set('b.txt', 'b');
    expect((await downloads.again(first.id, signal)).r2).toMatchObject({ files: 2, done: 1, failed: 1 });
    expect(tree(target()).sort()).toEqual(['a.txt', 'b.txt', 'c.txt']);
  });

  it('starts a file again if the connection is lost, and leaves no half files', async () => {
    objects.set('big.bin', randomBytes(300_000)).set('z.txt', 'z');
    let cuts = 0;
    const cut: Trouble = (r, res) => {
      if (!r.path.includes('big.bin') || cuts-- <= 0) return;
      res.writeHead(200, { 'content-length': 300_000 });
      res.write(Buffer.alloc(100_000));
      setTimeout(() => res.destroy(), 10);
      return true;
    };
    trouble = cut;
    cuts = 2;
    expect((await save(choice(['big.bin', 'z.txt']))).r2).toMatchObject({ done: 2, failed: 0 });
    expect(waits).toEqual([1, 5]);
    expect(readFileSync(join(target(), 'big.bin')).equals(objects.get('big.bin') as Buffer)).toBe(true);
    // If it stays away, nothing else is tried.
    cuts = 99;
    const from = seen.length;
    const result = await save(choice(['big.bin', 'z.txt']));
    expect(result).toMatchObject({ state: 'error', again: true, failure: { status: 0 } });
    expect(seen.slice(from).some((s) => s.path.includes('z.txt'))).toBe(false);
    expect(tree(target()).sort()).toEqual(['big.bin', 'z.txt']);
    cuts = 0;
    expect((await downloads.again(result.id, signal)).r2).toMatchObject({ files: 2, done: 2 });
  });

  it('can be cancelled, and ends with the login', async () => {
    objects.set('a.txt', 'a').set('b.txt', 'b');
    const over = new AbortController();
    for (const stop of [() => downloads.cancel(saves.at(-1)!.id), () => over.abort()]) {
      trouble = (r) => { if (r.path.includes('b.txt')) stop(); };
      const { id } = await downloads.lookAt(choice(['a.txt', 'b.txt']), target());
      expect((await downloads.save(id, over.signal)).state).toBe('cancelled');
    }
    expect(tree(target()).sort()).toEqual(['a (2).txt', 'a.txt']);
  });

  it('stops at once if the token may not read, and uses the S3 address for very many files', async () => {
    for (let i = 0; i <= MANY; i++) objects.set(`many/${i}.txt`, String(i));
    objects.set('many/a/../b.txt', 'odd');
    const found = together((r) => r.path.startsWith('/s3/'), 5);
    expect((await save(choice([], ['many/']))).r2).toMatchObject({ files: MANY + 2, done: MANY + 2 });
    expect(found.first).toBe(1);
    expect(found.most).toBeLessThanOrEqual(6);
    expect(toS3()).toHaveLength(MANY + 1);
    expect(existsSync(join(target(), 'many/a/__/b.txt'))).toBe(true);
    for (const { raw } of toS3()) expect(raw).not.toContain(TOKEN);
    trouble = (r, res) => (r.path.includes('/objects/') ? refuse(res, 403, 10000, 'Authentication error') : undefined);
    const from = seen.length;
    expect(await save(choice(['many/1.txt', 'many/2.txt']))).toMatchObject({ state: 'error', failure: { status: 403 } });
    expect(seen.length - from).toBe(1);
  });
});
