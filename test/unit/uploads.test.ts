import { EventEmitter, once } from 'node:events';
import { type Dirent, mkdirSync, mkdtempSync, rmSync, symlinkSync, truncateSync, utimesSync, writeFileSync } from 'node:fs';
import { createServer, request as httpRequest, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { blake3 } from '../../src/main/blake3';
import { CloudflareClient, DEFAULT_BASE } from '../../src/main/client';
import { assetHash, GROUP_BYTES, GROUP_FILES, groupsOf, type Asset } from '../../src/main/deploy';
import { typeOf } from '../../src/main/mime';
import { sendWith, type Send } from '../../src/main/send';
import { readSite, wrongRoutes } from '../../src/main/site';
import { closeQuestion, fileTarget, Uploads, type UploadsOptions } from '../../src/main/uploads';
import { ONE_REQUEST, PART, partsAddress } from '../../src/main/video';
import { canCancel, progressText, share, validBranch, whenDisconnected, withUpdate } from '../../src/renderer/src/lib/uploads';
import type { Upload } from '../../src/shared/types';

const TOKEN = 'secret-token';
const ACCOUNT = 'a'.repeat(32);

/** Names that OneDrive looks after. On Windows, the list of a folder calls such files and folders links, and only asking for one of them tells what it is. */
const cloud = vi.hoisted(() => new Set<string>());
/** Links that Linux made. Windows cannot tell anything about them. */
const foreign = vi.hoisted(() => new Set<string>());
vi.mock('node:fs/promises', async (original) => {
  const real = await original<typeof import('node:fs/promises')>();
  const link = { isSymbolicLink: () => true, isFile: () => false, isDirectory: () => false };
  const disguised = (e: Dirent) => (cloud.has(e.name) ? Object.assign(Object.create(Object.getPrototypeOf(e)), e, link) : e);
  const lstat = async (path: string) => { if (foreign.has(basename(path))) throw new Error('EACCES: permission denied, lstat'); return real.lstat(path); };
  return { ...real, lstat, readdir: async (...args: Parameters<typeof real.readdir>) => (await real.readdir(...args) as unknown as Dirent[]).map(disguised) };
});

/* ---------- Hashes and types ---------- */

describe('BLAKE3', () => {
  // https://github.com/BLAKE3-team/BLAKE3/blob/master/test_vectors/test_vectors.json
  const vectors: [number, string][] = [
    [0, 'af1349b9f5f9a1a6a0404dea36dcc9499bcb25c9adc112b7cc9a93cae41f3262'],
    [1, '2d3adedff11b61f14c886e35afa036736dcd87a74d27b5c1510225d0f592e213'],
    [2, '7b7015bb92cf0b318037702a6cdd81dee41224f734684c2c122cd6359cb1ee63'],
    [3, 'e1be4d7a8ab5560aa4199eea339849ba8e293d55ca0a81006726d184519e647f'],
    [4, 'f30f5ab28fe047904037f77b6da4fea1e27241c5d132638d8bedce9d40494f32'],
    [5, 'b40b44dfd97e7a84a996a91af8b85188c66c126940ba7aad2e7ae6b385402aa2'],
    [6, '06c4e8ffb6872fad96f9aaca5eee1553eb62aed0ad7198cef42e87f6a616c844'],
    [7, '3f8770f387faad08faa9d8414e9f449ac68e6ff0417f673f602a646a891419fe'],
    [8, '2351207d04fc16ade43ccab08600939c7c1fa70a5c0aaca76063d04c3228eaeb'],
    [63, 'e9bc37a594daad83be9470df7f7b3798297c3d834ce80ba85d6e207627b7db7b'],
    [64, '4eed7141ea4a5cd4b788606bd23f46e212af9cacebacdc7d1f4c6dc7f2511b98'],
    [65, 'de1e5fa0be70df6d2be8fffd0e99ceaa8eb6e8c93a63f2d8d1c30ecb6b263dee'],
    [127, 'd81293fda863f008c09e92fc382a81f5a0b4a1251cba1634016a0f86a6bd640d'],
    [128, 'f17e570564b26578c33bb7f44643f539624b05df1a76c81f30acd548c44b45ef'],
    [129, '683aaae9f3c5ba37eaaf072aed0f9e30bac0865137bae68b1fde4ca2aebdcb12'],
    [1023, '10108970eeda3eb932baac1428c7a2163b0e924c9a9e25b35bba72b28f70bd11'],
    [1024, '42214739f095a406f3fc83deb889744ac00df831c10daa55189b5d121c855af7'],
    [1025, 'd00278ae47eb27b34faecf67b4fe263f82d5412916c1ffd97c8cb7fb814b8444'],
    [2048, 'e776b6028c7cd22a4d0ba182a8bf62205d2ef576467e838ed6f2529b85fba24a'],
    [2049, '5f4d72f40d7a5f82b15ca2b2e44b1de3c2ef86c426c95c1af0b6879522563030'],
    [3072, 'b98cb0ff3623be03326b373de6b9095218513e64f1ee2edd2525c7ad1e5cffd2'],
    [3073, '7124b49501012f81cc7f11ca069ec9226cecb8a2c850cfe644e327d22d3e1cd3'],
    [4096, '015094013f57a5277b59d8475c0501042c0b642e531b0a1c8f58d2163229e969'],
    [4097, '9b4052b38f1c5fc8b1f9ff7ac7b27cd242487b3d890d15c96a1c25b8aa0fb995'],
    [5120, '9cadc15fed8b5d854562b26a9536d9707cadeda9b143978f319ab34230535833'],
    [5121, '628bd2cb2004694adaab7bbd778a25df25c47b9d4155a55f8fbd79f2fe154cff'],
    [6144, '3e2e5b74e048f3add6d21faab3f83aa44d3b2278afb83b80b3c35164ebeca205'],
    [6145, 'f1323a8631446cc50536a9f705ee5cb619424d46887f3c376c695b70e0f0507f'],
    [7168, '61da957ec2499a95d6b8023e2b0e604ec7f6b50e80a9678b89d2628e99ada77a'],
    [7169, 'a003fc7a51754a9b3c7fae0367ab3d782dccf28855a03d435f8cfe74605e7817'],
    [8192, 'aae792484c8efe4f19e2ca7d371d8c467ffb10748d8a5a1ae579948f718a2a63'],
    [8193, 'bab6c09cb8ce8cf459261398d2e7aef35700bf488116ceb94a36d0f5f1b7bc3b'],
    [16384, 'f875d6646de28985646f34ee13be9a576fd515f76b5b0a26bb324735041ddde4'],
    [31744, '62b6960e1a44bcc1eb1a611a8d6235b6b4b78f32e7abc4fb4c6cdcce94895c47'],
    [102400, 'bc3e3d41a1146b069abffad3c0d44860cf664390afce4d9661f7902e7943e085'],
  ];
  it.each(vectors)('hashes %i bytes as the official test vectors say', (length, hash) => {
    const input = Uint8Array.from({ length }, (_, i) => i % 251);
    expect(blake3(input)).toBe(hash);
    // The same bytes at an address that is not a multiple of four.
    const shifted = new Uint8Array(length + 1);
    shifted.set(input, 1);
    expect(blake3(shifted.subarray(1))).toBe(hash);
  });
});

describe('the name of a file at Cloudflare', () => {
  // The first is the example in Cloudflare's API reference, the others are from the tests of Wrangler.
  it.each<[string, Buffer, string]>([
    ['hello.txt', Buffer.from('Hello, World!'), '7d210d8a1c7bde2e87e5d0e0a8d701ba'],
    ['empty.txt', Buffer.alloc(0), 'f9bc91770fa5e997cbd47fba833629fc'],
    ['a/index.html', Buffer.from('hello world'), 'b21ba0581fdc5f20b592c79af3d230e2'],
    ['noextension', Buffer.from('hello world'), '86163d1f5b780aa3e7d8c101d698cbcb'],
    ['x.文本', Buffer.from('Hello 🌍 — こんにちは\0'), 'fc71cbcfacb54f3c9e487589d6179e98'],
    ['x.bin', Buffer.from(Array.from({ length: 256 }, (_, i) => i)), '04c51b7bb2984817f8bb7099dde4021f'],
    ['big.bin', Buffer.alloc(128 * 1024 + 1, 0xa5), '3662f8d15287bf06c100e7c7c9d32a9d'],
  ])('%s', (name, data, hash) => expect(assetHash(data, name)).toBe(hash));
});

it('knows the types that Wrangler sends', () => {
  expect(['a.html', 'b/c.JS', 'd.mjs', 'e.css', 'f.svg', 'g.ico', 'h.woff2', 'i.webmanifest', 'j.map', 'LICENSE', 'x/html', 'k.unknown', '.well-known/a.json'].map(typeOf)).toEqual([
    'text/html', 'application/javascript', 'application/javascript', 'text/css', 'image/svg+xml', 'image/vnd.microsoft.icon', 'font/woff2', 'application/manifest+json', 'application/json', 'application/octet-stream', 'application/octet-stream', 'application/octet-stream', 'application/json',
  ]);
  // With another type, browsers save these files instead of showing them.
  const types = { ini: 'text/plain', list: 'text/plain', tsv: 'text/tab-separated-values', ttl: 'text/turtle', vcard: 'text/vcard', c: 'text/x-c', java: 'text/x-java-source', lua: 'text/x-lua', styl: 'text/stylus', xsd: 'application/xml', xslt: 'application/xslt+xml', rdf: 'application/rdf+xml', mathml: 'application/mathml+xml', json5: 'application/json5', dtd: 'application/xml-dtd', jpe: 'image/jpeg', jp2: 'image/jp2', ktx2: 'image/ktx2', ttc: 'font/collection', aif: 'audio/x-aiff', m4s: 'video/iso.segment', wmv: 'video/x-ms-wmv', stl: 'model/stl', dae: 'model/vnd.collada+xml', exe: 'application/octet-stream' };
  expect(Object.fromEntries(Object.keys(types).map((ending) => [ending, typeOf(`a/b.${ending}`)]))).toEqual(types);
});

/* ---------- A stand-in for Cloudflare ---------- */

interface Seen {
  method: string;
  url: string;
  auth?: string;
  headers: IncomingMessage['headers'];
  body: Buffer;
}

let seen: Seen[] = [];
let answer: (req: Seen, res: ServerResponse) => unknown;
let folder = '';
let servers: Server[] = [];
let base = '';
let told: Upload[] = [];
let waits: number[] = [];
let uploads: Uploads;

const json = (res: ServerResponse, result: unknown, status = 200, errors: unknown[] = []) => {
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(JSON.stringify({ success: status < 400, errors, result }));
};
const refuse = (res: ServerResponse, status: number, code: number, message: string) => json(res, null, status, [{ code, message }]);

/** Starts a server and resolves to its address. */
async function serve() {
  const server = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    try {
      for await (const chunk of req) chunks.push(chunk);
    } catch {
      return;
    }
    const call = { method: req.method!, url: req.url!, auth: req.headers.authorization, headers: req.headers, body: Buffer.concat(chunks) };
    seen.push(call);
    await answer(call, res);
  });
  servers.push(server);
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

/** Does what the app does with Chromium's network stack. */
const send: Send = ({ method, url, headers, body, stream, onSent, signal }) => new Promise((resolve, reject) => {
  const req = httpRequest(url, { method, headers: body ? { ...headers, 'content-length': body.length } : headers, signal }, (res) => {
    const found = new Headers(Object.entries(res.headers).map(([k, v]) => [k, String(v)] as [string, string]));
    if (method === 'HEAD' || res.statusCode === 204) res.resume();
    resolve(new Response(method === 'HEAD' || res.statusCode === 204 ? null : Readable.toWeb(res) as ReadableStream, { status: res.statusCode, headers: found }));
  });
  req.on('error', (error) => reject(new Error(`net::${error.message}`)));
  if (!stream) return void req.end(body, () => onSent?.(body?.length ?? 0));
  let sent = 0;
  pipeline(async function* () { for await (const part of stream) { yield part; onSent?.((sent += part.length)); } }, req).catch(reject);
});

beforeEach(async () => {
  folder = mkdtempSync(join(tmpdir(), 'slopflare-uploads-'));
  seen = [];
  told = [];
  waits = [];
  base = `${await serve()}/client/v4`;
  uploads = start(async (ms, signal) => { signal.throwIfAborted(); waits.push(ms); });
});
const start = (wait: UploadsOptions['wait']) => new Uploads({ client: new CloudflareClient(() => TOKEN, base), send, token: () => TOKEN, tell: (u) => told.push(u), wait });
afterEach(async () => {
  cloud.clear();
  foreign.clear();
  for (const server of servers) server.closeAllConnections();
  await Promise.all(servers.map((server) => new Promise((done) => server.close(done))));
  servers = [];
  rmSync(folder, { recursive: true, force: true });
});

const file = (path: string, content: string | Buffer = 'x') => {
  const at = join(folder, path);
  mkdirSync(dirname(at), { recursive: true });
  writeFileSync(at, content);
  return at;
};
const calls = () => seen.map((s) => `${s.method} ${s.url.replace('/client/v4', '').replace(`/accounts/${ACCOUNT}`, '')}`);

/* ---------- Chromium's network stack ---------- */

describe('sending', () => {
  /** Stands in for Electron's request. `takes` says how many writes the network accepts. */
  class FakeRequest extends EventEmitter {
    headers: Record<string, string> = {};
    chunkedEncoding = false;
    written: Buffer[] = [];
    ended = false;
    aborted = false;
    constructor(readonly options: object, readonly takes = Infinity) { super(); }
    setHeader(name: string, value: string) { this.headers[name] = value; }
    getUploadProgress() { return { started: false, current: 0 }; }
    write(part: Buffer, done: (error?: Error) => void) {
      if (this.written.length >= this.takes) return done(new Error('mojo result not ok: 9'));
      this.written.push(part);
      done();
    }
    end(body?: Buffer) { if (body) this.written.push(body); this.ended = true; this.emit('end'); }
    abort() { this.aborted = true; }
    answer(statusCode: number, body: string, headers: Record<string, string | string[]> = {}) { this.emit('response', Object.assign(Readable.from(body ? [Buffer.from(body)] : []), { statusCode, headers })); }
  }
  const start = (out: Partial<Parameters<Send>[0]>, takes?: number) => {
    let req!: FakeRequest;
    const answer = sendWith(((options: object) => (req = new FakeRequest(options, takes))) as never)({ method: 'POST', url: 'https://api.cloudflare.com/x', signal: new AbortController().signal, ...out });
    return { req, answer };
  };
  const parts = async function* () { yield Buffer.from('ab'); yield Buffer.from('cd'); };

  it('refuses redirects, sends no cookies and reads the answer', async () => {
    const { req, answer } = start({ headers: { Authorization: 'x' }, body: Buffer.from('body') });
    expect(req.options).toEqual({ method: 'POST', url: 'https://api.cloudflare.com/x', redirect: 'error', credentials: 'omit', cache: 'no-store' });
    expect([req.headers, req.chunkedEncoding, Buffer.concat(req.written).toString()]).toEqual([{ Authorization: 'x' }, false, 'body']);
    req.answer(200, '{"a":1}', { 'content-type': 'application/json', 'set-cookie': ['a', 'b'] });
    const res = await answer;
    expect([res.status, res.headers.get('content-type'), await res.json()]).toEqual([200, 'application/json', { a: 1 }]);
  });

  it('reads a file part by part and tells how much is sent', async () => {
    const sent: number[] = [];
    const { req, answer } = start({ stream: parts(), onSent: (n) => sent.push(n) });
    await once(req, 'end');
    req.answer(204, '');
    expect([(await answer).status, req.chunkedEncoding, sent, Buffer.concat(req.written).toString()]).toEqual([204, true, [2, 4], 'abcd']);
  });

  it('takes an answer that comes before everything is sent', async () => {
    const { req, answer } = start({ stream: parts() }, 1);
    setTimeout(() => req.answer(403, '{}'), 20);
    expect((await answer).status).toBe(403);
    expect([req.ended, req.aborted]).toEqual([false, false]);
  });

  it('tells the reason of a failure, not that a write failed', async () => {
    const { req, answer } = start({ stream: parts() }, 1);
    setTimeout(() => { req.emit('error', new Error('mojo result not ok: 9')); req.emit('error', new Error('net::ERR_CONNECTION_RESET')); }, 20);
    await expect(answer).rejects.toThrow('net::ERR_CONNECTION_RESET');
  });

  it('stops the request when the file cannot be read or the person cancels', async () => {
    const broken = start({ stream: (async function* () { yield Buffer.from('a'); throw new Error('EBUSY'); })() });
    await expect(broken.answer).rejects.toThrow('EBUSY');
    expect(broken.req.aborted).toBe(true);
    const stop = new AbortController();
    const cancelled = start({ body: Buffer.from('a'), signal: stop.signal });
    stop.abort();
    await expect(cancelled.answer).rejects.toThrow('aborted');
    expect(cancelled.req.aborted).toBe(true);
    await expect(sendWith((() => { throw new Error('must not start'); }) as never)({ method: 'GET', url: 'https://x', signal: stop.signal })).rejects.toThrow('aborted');
  });
});

/* ---------- Videos ---------- */

describe('videos', () => {
  const VIDEO = 'b'.repeat(32);
  /** Keeps what arrives in parts, as Stream does. */
  const stream = (address: string, on: { part?: (req: Seen, res: ServerResponse, data: Buffer) => boolean | void } = {}) => {
    const store: { size: number; data: Buffer; deleted: boolean } = { size: -1, data: Buffer.alloc(0), deleted: false };
    answer = (req, res) => {
      const tus = req.headers['tus-resumable'] === '1.0.0';
      if (req.method === 'POST' && req.url.endsWith('/stream') && tus) {
        store.size = Number(req.headers['upload-length']);
        return res.writeHead(201, { location: address, 'stream-media-id': VIDEO, 'tus-resumable': '1.0.0' }).end();
      }
      if (req.method === 'POST' && req.url.endsWith('/stream')) return refuse(res, 411, 0, 'Length required');
      if (req.method === 'HEAD') return res.writeHead(200, { 'upload-offset': store.data.length }).end();
      if (req.method === 'PATCH') {
        if (on.part?.(req, res, store.data)) return;
        if (Number(req.headers['upload-offset']) !== store.data.length) return res.writeHead(409).end();
        store.data = Buffer.concat([store.data, req.body]);
        return res.writeHead(204, { 'upload-offset': store.data.length }).end();
      }
      if (req.method === 'DELETE') { store.deleted = true; return res.writeHead(200).end(); }
      return json(res, { uid: VIDEO, status: { state: store.data.length === store.size ? 'queued' : 'pendingupload' } });
    };
    return store;
  };

  it('are sent as one form if they are small, and get the name of the file', async () => {
    answer = (_req, res) => json(res, { uid: VIDEO, meta: { creator: 'x' } });
    const content = Buffer.from(Array.from({ length: 600_000 }, (_, i) => i % 256));
    const [upload] = await uploads.videos(ACCOUNT, [file('Größe & clip.mp4', content)]);
    expect(upload).toMatchObject({ state: 'done', name: 'Größe & clip.mp4', sent: 600_000, total: 600_000 });
    expect(calls()).toEqual(['POST /stream', `POST /stream/${VIDEO}`]);
    expect(seen.map((s) => s.auth)).toEqual([`Bearer ${TOKEN}`, `Bearer ${TOKEN}`]);
    const form = await new Response(new Uint8Array(seen[0].body), { headers: { 'content-type': seen[0].headers['content-type']! } }).formData();
    const part = form.get('file') as File;
    expect([[...form.keys()], part.name, part.type, Buffer.from(await part.arrayBuffer()).equals(content)]).toEqual([['file'], 'Größe & clip.mp4', 'video/mp4', true]);
    expect(JSON.parse(seen[1].body.toString())).toEqual({ meta: { creator: 'x', name: 'Größe & clip.mp4' } });
    expect(told[0].state).toBe('queued');
  });

  it('keep the name that Cloudflare gave', async () => {
    answer = (_req, res) => json(res, { uid: VIDEO, meta: { name: 'a.mp4' } });
    await uploads.videos(ACCOUNT, [file('a.mp4')]);
    expect(calls()).toEqual(['POST /stream']);
  });

  it('are sent in equal parts if they are large, to an address that never gets the token', async () => {
    const other = await serve();
    const store = stream(`${other}/tus/one-time?tusv2=true`);
    const path = file('large.mov', '');
    truncateSync(path, ONE_REQUEST + 5);
    const [upload] = await uploads.videos(ACCOUNT, [path]);
    expect(upload).toMatchObject({ state: 'done', sent: ONE_REQUEST + 5 });
    expect(store.data.length).toBe(ONE_REQUEST + 5);
    const [made, ...parts] = seen;
    expect([made.auth, made.headers['upload-length'], made.headers['upload-metadata']]).toEqual([`Bearer ${TOKEN}`, String(ONE_REQUEST + 5), `name ${Buffer.from('large.mov').toString('base64')}`]);
    expect(PART % (256 * 1024)).toBe(0);
    expect(parts.map((p) => [p.method, Number(p.headers['upload-offset']), p.auth, p.headers['content-type']])).toEqual(Array.from({ length: 8 }, (_, i) => ['PATCH', i * PART, undefined, 'application/offset+octet-stream']));
    expect(parts.slice(0, -1).every((p) => p.body.length === PART)).toBe(true);
  }, 20_000);

  it('are sent in parts if Cloudflare insists on a length, with the token as long as the address belongs to the API', async () => {
    const store = stream(`${base}/accounts/${ACCOUNT}/stream/${VIDEO}`);
    const [upload] = await uploads.videos(ACCOUNT, [file('a.mp4', 'content')]);
    expect(upload.state).toBe('done');
    expect(store.data.toString()).toBe('content');
    expect(calls()).toEqual(['POST /stream', 'POST /stream', `PATCH /stream/${VIDEO}`]);
    expect(seen.every((s) => s.auth === `Bearer ${TOKEN}`)).toBe(true);
  });

  it('go on where the connection was lost', async () => {
    let cut = 0;
    const store = stream(`${base}/accounts/${ACCOUNT}/stream/${VIDEO}`, {
      part: (req, res) => {
        if (cut++ === 0) { store.data = req.body.subarray(0, 4); res.destroy(); return true; }
        if (cut === 2) { res.writeHead(503).end(); return true; }
      },
    });
    const [upload] = await uploads.videos(ACCOUNT, [file('a.mp4', '0123456789')]);
    expect(upload.state).toBe('done');
    expect(store.data.toString()).toBe('0123456789');
    expect(calls().slice(2).map((c) => c.split(' ')[0])).toEqual(['PATCH', 'HEAD', 'PATCH', 'HEAD', 'PATCH']);
    expect(seen.at(-1)!.body.toString()).toBe('456789');
    expect(waits).toEqual([1000, 3000]);
    expect(told.some((u) => u.state === 'waiting')).toBe(true);
    expect(store.deleted).toBe(false);
  });

  it('count as uploaded if only the last answer was lost and the address is gone', async () => {
    const store = stream(`${base}/accounts/${ACCOUNT}/stream/${VIDEO}`, { part: (req, res) => { store.data = req.body; res.destroy(); return true; } });
    const plain = answer;
    answer = (req, res) => (req.method === 'HEAD' ? res.writeHead(404).end() : plain(req, res));
    const [upload] = await uploads.videos(ACCOUNT, [file('a.mp4', 'content')]);
    expect(upload.state).toBe('done');
    expect(store.deleted).toBe(false);
  });

  it('leave nothing behind when Cloudflare refuses a part', async () => {
    const store = stream(`${base}/accounts/${ACCOUNT}/stream/${VIDEO}`, { part: (_req, res) => { refuse(res, 413, 10009, 'Quota exceeded'); return true; } });
    const [upload] = await uploads.videos(ACCOUNT, [file('a.mp4')]);
    expect(upload).toMatchObject({ state: 'error', failure: { status: 413, errors: [{ code: 10009, message: 'Quota exceeded' }] } });
    expect(store.deleted).toBe(true);
    expect(waits).toEqual([]);
  });

  it('can be cancelled, and the next one goes on', async () => {
    let stop = true;
    const store = stream(`${base}/accounts/${ACCOUNT}/stream/${VIDEO}`, { part: () => { if (stop) { stop = false; uploads.cancel(told[0].id); return true; } } });
    const results = await uploads.videos(ACCOUNT, [file('a.mp4', 'first'), file('b.mp4', 'second')]);
    expect(results.map((r) => r.state)).toEqual(['cancelled', 'done']);
    expect(calls().filter((c) => c.startsWith('DELETE'))).toEqual([`DELETE /stream/${VIDEO}`]);
    expect(store.data.toString()).toBe('second');
    expect(uploads.running).toBe(0);
  });

  it('that wait for their turn are cancelled at once', async () => {
    answer = (_req, res) => {
      uploads.cancel(told[1].id);
      expect(told.at(-1)).toMatchObject({ id: told[1].id, state: 'cancelled' });
      json(res, { uid: VIDEO, meta: { name: 'a.mp4' } });
    };
    expect((await uploads.videos(ACCOUNT, [file('a.mp4'), file('b.mp4')])).map((r) => r.state)).toEqual(['done', 'cancelled']);
    expect(calls()).toEqual(['POST /stream']);
  });

  it('are deleted at Cloudflare before the app ends', async () => {
    let ended: Promise<boolean> | undefined;
    const store = stream(`${base}/accounts/${ACCOUNT}/stream/${VIDEO}`, { part: () => { ended = uploads.cancelAll().then(() => store.deleted); return true; } });
    await uploads.videos(ACCOUNT, [file('a.mp4')]);
    expect(await ended).toBe(true);
  });

  it('are checked before anything is sent', async () => {
    const [upload] = await uploads.videos(ACCOUNT, [file('empty.mp4', '')]);
    expect(upload).toMatchObject({ state: 'error', failure: { status: 0, errors: [{ message: 'This file is empty.' }] } });
    expect(seen).toEqual([]);
  });

  it('only go to encrypted addresses', () => {
    expect(partsAddress('https://upload.videodelivery.net/tus/x', DEFAULT_BASE)).toBe('https://upload.videodelivery.net/tus/x');
    expect(() => partsAddress('http://upload.videodelivery.net/tus/x', DEFAULT_BASE)).toThrow('not encrypted');
    for (const wrong of [null, '', '/tus/x']) expect(() => partsAddress(wrong, DEFAULT_BASE)).toThrow('did not return an address');
  });
});

/* ---------- Sites ---------- */

const site = () => {
  file('site/index.html', '<h1>Hello</h1>');
  file('site/assets/app.js', 'console.log(1)');
  file('site/assets/copy.js', 'console.log(1)');
  file('site/_headers', '/*\n  X-Test: 1\n');
  file('site/_redirects', '');
  return join(folder, 'site');
};

describe('a folder', () => {
  it('is listed with what is left out and why', async () => {
    site();
    for (const path of ['node_modules/a/index.js', '.git/HEAD', 'img/.DS_Store', '.env', '.env.production', 'api/.dev.vars', '.well-known/security.txt', '_routes.json', 'functions/readme.md', 'docs/functions/a.js']) file(`site/${path}`);
    symlinkSync(join(folder, 'site', 'assets'), join(folder, 'site', 'linked'), 'junction');
    const { plan, files, parts } = await readSite(join(folder, 'site'));
    expect(files.map((f) => f.path)).toEqual(['.well-known/security.txt', 'assets/app.js', 'assets/copy.js', 'docs/functions/a.js', 'index.html']);
    expect(plan.skipped.map((s) => s.path).sort()).toEqual(['.env', '.env.production', '.git', '_routes.json', 'api/.dev.vars', 'functions', 'img/.DS_Store', 'linked', 'node_modules']);
    expect(plan).toMatchObject({ folder: 'site', files: 5, settings: ['_headers', '_redirects'], problems: [], notes: ['1 link to another place is left out: linked. If the site needs it, copy the files themselves into this folder.'] });
    expect(plan.entries).toEqual([{ name: '.well-known', files: 1, bytes: 1 }, { name: 'assets', files: 2, bytes: 28 }, { name: 'docs', files: 1, bytes: 1 }, { name: 'index.html', files: undefined, bytes: 14 }]);
    expect(parts).toEqual([{ name: '_headers', type: 'text/plain', text: '/*\n  X-Test: 1\n' }]);
  });

  it('that OneDrive looks after is read like any other', async () => {
    const path = site();
    const plain = await readSite(path);
    for (const name of ['index.html', 'assets', 'app.js', '_headers']) cloud.add(name);
    expect(await readSite(path)).toEqual(plain);
    file('site/_worker.js', 'export default {}');
    cloud.add('_worker.js');
    expect((await readSite(path)).plan.settings).toContain('_worker.js');
    rmSync(join(path, '_worker.js'));
    file('site/functions/api/hello.ts');
    for (const name of ['functions', 'api', 'hello.ts']) cloud.add(name);
    expect((await readSite(path)).plan.problems).toEqual([expect.stringContaining('which only Wrangler can do')]);
  });

  it('leaves out links that Windows cannot open, and says so', async () => {
    const path = site();
    cloud.add('app.js').add('copy.js');
    foreign.add('app.js').add('copy.js');
    expect((await readSite(path)).plan).toMatchObject({ files: 1, notes: ['2 links to other places are left out: assets/app.js, assets/copy.js. If the site needs them, copy the files themselves into this folder.'] });
  });

  it('with functions that need a build is refused, unless a single Worker replaces them', async () => {
    const path = site();
    file('site/functions/api/hello.ts');
    expect((await readSite(path)).plan.problems).toEqual([expect.stringContaining('which only Wrangler can do')]);
    file('site/_worker.js', 'export default { fetch: () => new Response("x") }');
    file('site/_routes.json', '{"version":1,"include":["/api/*"],"exclude":[]}');
    const { plan, parts } = await readSite(path);
    expect(plan.problems).toEqual([]);
    expect(parts.map((p) => [p.name, p.type])).toEqual([['_headers', 'text/plain'], ['_worker.js', 'application/javascript+module'], ['_routes.json', 'application/json']]);
    file('site/_routes.json', '{"version":1,"include":[],"exclude":[]}');
    expect((await readSite(path)).plan.problems).toEqual(['_routes.json: "include" needs at least one rule.']);
    file('site/_worker.js', 'import { a } from "./a.js";\nexport default a;');
    expect((await readSite(path)).plan.notes).toEqual([expect.stringContaining('code from other files')]);
  });

  it('is refused if Pages cannot take it', async () => {
    mkdirSync(join(folder, 'empty'));
    expect((await readSite(join(folder, 'empty'))).plan.problems).toEqual(['There is nothing to upload in this folder.']);
    file('worker/_worker.js/index.js');
    expect((await readSite(join(folder, 'worker'))).plan.problems[0]).toContain('_worker.js is a folder');
    const path = site();
    truncateSync(file('site/film.mp4'), 25 * 1024 * 1024);
    expect((await readSite(path)).plan.problems).toEqual([]);
    truncateSync(join(path, 'film.mp4'), 25 * 1024 * 1024 + 1);
    expect((await readSite(path)).plan.problems).toEqual(['film.mp4 is too large (25 MiB). Pages takes files up to 25 MiB.']);
  });

  it('that does not look like a finished site gets a note', async () => {
    file('source/package.json', '{}');
    expect((await readSite(join(folder, 'source'))).plan.notes[0]).toContain('source code');
    file('source/out/page.html');
    file('source/functions/a.js');
    expect((await readSite(join(folder, 'source/out'))).plan.notes).toEqual([expect.stringContaining('beside this one'), expect.stringContaining('no index.html')]);
  });
});

it('checks the rules for a Worker as Wrangler does', () => {
  const rules = (include: unknown, exclude: unknown = [], version: unknown = 1) => wrongRoutes(JSON.stringify({ version, include, exclude }));
  expect(rules(['/api/*', '/about'], ['/api/open/*'])).toBeUndefined();
  expect(wrongRoutes('{')).toContain('not valid JSON');
  expect(wrongRoutes('null')).toContain('"version": 1');
  expect(rules(['/*'], [], 2)).toContain('"version": 1');
  expect(rules(['api'])).toContain('start with a slash');
  expect(rules([`/${'a'.repeat(100)}`])).toContain('longer than 100');
  expect(rules(Array.from({ length: 101 }, (_, i) => `/${i}`))).toContain('101 rules');
  expect(rules(['/api/*', '/api/foo'])).toBe('The rule /api/* already covers /api/foo.');
});

it('splits files into groups that fit into one request', () => {
  const asset = (n: number, size: number): Asset => ({ path: `f${n}`, size, mtime: 0, hash: `h${n}` });
  const files = [...Array.from({ length: 5 }, (_, i) => asset(i, 20 * 1024 * 1024)), ...Array.from({ length: 4000 }, (_, i) => asset(10 + i, 10))];
  const groups = groupsOf(files);
  expect(groups.flat().map((f) => f.path).sort()).toEqual(files.map((f) => f.path).sort());
  for (const group of groups) {
    expect(group.length).toBeLessThanOrEqual(GROUP_FILES);
    expect(group.reduce((sum, f) => sum + f.size, 0)).toBeLessThanOrEqual(GROUP_BYTES);
  }
  expect(groupsOf([asset(1, 1), asset(2, 1)]).length).toBe(2);
  expect(groupsOf([])).toEqual([]);
});

describe('publishing', () => {
  const PROJECT = { accountId: ACCOUNT, project: 'landing' };
  const login = (claims: object = {}, n = 1) => `h.${Buffer.from(JSON.stringify({ exp: 4_000_000_000, ...claims })).toString('base64url')}.${n}`;
  const HTML = assetHash(Buffer.from('<h1>Hello</h1>'), 'index.html');
  const JS = assetHash(Buffer.from('console.log(1)'), 'app.js');
  const pages = (on: Record<string, (req: Seen, res: ServerResponse) => boolean | void> = {}, claims = {}) => {
    let logins = 0;
    answer = (req, res) => {
      const path = req.url.replace('/client/v4', '').replace(`/accounts/${ACCOUNT}/pages/projects/landing`, '');
      if (on[path]?.(req, res)) return;
      if (path === '/upload-token') return json(res, { jwt: login(claims, ++logins) });
      if (path === '/pages/assets/check-missing') return json(res, JSON.parse(req.body.toString()).hashes);
      if (path === '/deployments') return json(res, { id: 'd1', url: 'https://d1.landing.pages.dev', latest_stage: { name: 'queued', status: 'active' } });
      if (path === '/deployments/d1') return json(res, { id: 'd1', url: 'https://d1.landing.pages.dev', aliases: ['https://test.landing.pages.dev'], latest_stage: { name: 'deploy', status: 'success' } });
      return json(res, null);
    };
  };
  const deploy = async (branch = 'test', message?: string) => {
    const { id } = await uploads.lookInto(site(), PROJECT);
    return uploads.deploy({ ...PROJECT, id, branch, message });
  };

  it('sends what is missing, then the list of files', async () => {
    pages({ '/pages/assets/check-missing': (_req, res) => { json(res, [JS]); return true; } });
    const result = await deploy('test', ' New logo ');
    expect(result).toMatchObject({ state: 'done', url: 'https://test.landing.pages.dev', unfinished: false, name: 'landing' });
    const own = '/pages/projects/landing';
    expect(calls()).toEqual([`GET ${own}/upload-token`, 'POST /pages/assets/check-missing', 'POST /pages/assets/upload', 'POST /pages/assets/upsert-hashes', `GET ${own}/deployments?per_page=10`, `POST ${own}/deployments`, `GET ${own}/deployments/d1`]);
    // The files take their own login, which only the API's host gets. Everything else takes the token.
    const jwt = login();
    expect(seen.map((s) => s.auth)).toEqual([TOKEN, jwt, jwt, jwt, TOKEN, TOKEN, TOKEN].map((t) => `Bearer ${t}`));
    // Two files with the same content are one.
    expect(JSON.parse(seen[1].body.toString())).toEqual({ hashes: [JS, HTML] });
    expect(JSON.parse(seen[2].body.toString())).toEqual([{ key: JS, value: Buffer.from('console.log(1)').toString('base64'), metadata: { contentType: 'application/javascript' }, base64: true }]);
    expect(JSON.parse(seen[3].body.toString())).toEqual({ hashes: [JS, HTML] });
    const form = await new Response(new Uint8Array(seen[5].body), { headers: { 'content-type': seen[5].headers['content-type']! } }).formData();
    expect([...form.keys()]).toEqual(['manifest', 'branch', 'commit_message', '_headers']);
    expect(JSON.parse(form.get('manifest') as string)).toEqual({ '/assets/app.js': JS, '/assets/copy.js': JS, '/index.html': HTML });
    expect([form.get('branch'), form.get('commit_message'), await (form.get('_headers') as File).text()]).toEqual(['test', 'New logo', '/*\n  X-Test: 1\n']);
    expect([...new Set(told.map((u) => u.step))]).toEqual([undefined, 'prepare', 'send', 'publish']);
  });

  it('sends no files if Cloudflare has them all', async () => {
    pages({ '/pages/assets/check-missing': (_req, res) => { json(res, []); return true; } });
    expect((await deploy()).state).toBe('done');
    expect(calls()).not.toContain('POST /pages/assets/upload');
  });

  it('gets a new login when the first one has ended, and slows down when Cloudflare is busy', async () => {
    let n = 0;
    pages({ '/pages/assets/upload': (_req, res) => {
      n++;
      if (n === 1) { refuse(res, 401, 8000013, 'Unauthorized'); return true; }
      if (n === 2) { res.writeHead(502).end(); return true; }
    } });
    expect((await deploy()).state).toBe('done');
    expect(calls().filter((c) => c.endsWith('/upload-token')).length).toBe(2);
    const used = seen.filter((s) => s.url.endsWith('/upload')).map((s) => s.auth);
    expect(used.at(-1)).toBe(`Bearer ${login({}, 2)}`);
    // Every file arrives, though two of the requests failed.
    const keys = seen.filter((s) => s.url.endsWith('/upload')).flatMap((s) => (JSON.parse(s.body.toString()) as { key: string }[]).map((f) => f.key));
    expect(new Set(keys)).toEqual(new Set([JS, HTML]));
    expect(waits).toContain(1000);
  });

  it('stops for good when Cloudflare refuses the files', async () => {
    pages({ '/pages/assets/upload': (_req, res) => { refuse(res, 400, 8000001, 'Bad file'); return true; } });
    expect(await deploy()).toMatchObject({ state: 'error', failure: { status: 400, errors: [{ code: 8000001, message: 'Bad file' }] } });
    expect(calls().some((c) => c.endsWith('/deployments'))).toBe(false);
  });

  it('stays failed when the network is lost and other groups still wait for their next try', async () => {
    const held: { signal: AbortSignal; goOn: () => void }[] = [];
    // Two groups are in their last pause when the third one gives up.
    uploads = start((ms, signal) => new Promise((goOn) => { if (ms === 16_000 && held.length < 2) held.push({ signal, goOn }); else goOn(); }));
    pages({ '/pages/assets/upload': (_req, res) => { res.destroy(); return true; } });
    file('site/third.txt', 'third');
    expect(await deploy()).toMatchObject({ state: 'error', failure: { status: 0 } });
    expect(held.map((h) => h.signal.aborted)).toEqual([true, true]);
    const asked = seen.length;
    for (const { goOn } of held) goOn();
    await new Promise((done) => setTimeout(done, 50));
    expect([told.at(-1)!.state, seen.length, uploads.running]).toEqual(['error', asked, 0]);
  });

  it('checks the number of files before anything is sent', async () => {
    pages({}, { max_file_count_allowed: 2 });
    const result = await deploy();
    expect(result.failure!.errors[0].message).toBe('This folder has 3 files. Cloudflare takes 2 per upload from this account.');
    expect(calls()).toEqual(['GET /pages/projects/landing/upload-token']);
  });

  it('tells why the deployment failed', async () => {
    pages({
      '/deployments/d1': (_req, res) => { json(res, { id: 'd1', latest_stage: { name: 'deploy', status: 'failure' } }); return true; },
      '/deployments/d1/history/logs': (_req, res) => { json(res, { data: [{ line: 'Validating' }, { line: 'Error: the Worker has no fetch handler' }] }); return true; },
    });
    expect((await deploy()).failure!.errors[0].message).toBe('Error: the Worker has no fetch handler');
  });

  it('repeats the deployment only for the error that Wrangler repeats it for', async () => {
    let n = 0;
    pages({ '/deployments': (_req, res) => { if (n++ === 0) { refuse(res, 500, 8000000, 'Unknown'); return true; } } });
    expect((await deploy()).state).toBe('done');
    expect(n).toBe(2);
    n = 0;
    pages({ '/deployments': (_req, res) => { n++; refuse(res, 500, 8000010, 'Other'); return true; } });
    expect((await deploy()).state).toBe('error');
    expect(n).toBe(1);
  });

  describe('when the answer about the deployment is lost', () => {
    const deployment = (id: string, branch: string) => ({ id, url: `https://${id}.landing.pages.dev`, deployment_trigger: { metadata: { branch } }, latest_stage: { name: 'queued', status: 'active' } });
    /** `made` is what Cloudflare adds to the list although the answer does not arrive. */
    const lose = async (before: object[], made: object[], lost: (res: ServerResponse) => unknown = (res) => res.destroy()) => {
      let list = before, sent = 0;
      pages({
        '/deployments': (_req, res) => { sent++; list = [...made, ...list]; lost(res); return true; },
        '/deployments?per_page=10': (_req, res) => { json(res, list); return true; },
      });
      return { ...(await deploy()), sent };
    };

    it('goes on with it if Cloudflare got the request', async () => {
      const old = deployment('old', 'test');
      expect(await lose([old], [deployment('d1', 'test')])).toMatchObject({ state: 'done', url: 'https://test.landing.pages.dev', sent: 1 });
      expect(await lose([], [deployment('d1', 'test')])).toMatchObject({ state: 'done', sent: 1 });
      expect(await lose([old], [deployment('x', 'other'), deployment('d1', 'test')], (res) => res.writeHead(502).end())).toMatchObject({ state: 'done', sent: 1 });
      // Wrangler repeats the request after this error, but only what is missing needs that.
      expect(await lose([old], [deployment('d1', 'test')], (res) => refuse(res, 500, 8000000, 'Unknown'))).toMatchObject({ state: 'done', sent: 1 });
    });

    it('says that it is not certain otherwise, and sends nothing again', async () => {
      for (const made of [[], [deployment('x', 'other')]]) {
        const result = await lose([deployment('old', 'test')], made);
        expect(result).toMatchObject({ state: 'error', unsure: true, sent: 1 });
        expect(result.failure!.errors[0].message).toBe('It is not certain whether the site was published. The list of deployments shows it.');
      }
      // A proxy can answer in place of Cloudflare.
      for (const answer of ['{"success":true,"errors":[],"result":null}', '<html>Welcome</html>']) expect(await lose([deployment('old', 'test')], [], (res) => res.end(answer)), answer).toMatchObject({ state: 'error', unsure: true, sent: 1 });
      expect(await lose([deployment('old', 'test')], [deployment('d1', 'test')], (res) => res.end('null'))).toMatchObject({ state: 'done', sent: 1 });
      const refused = await lose([], [], (res) => refuse(res, 400, 8000028, 'Bad manifest'));
      expect([refused.unsure, refused.failure]).toEqual([undefined, { status: 400, errors: [{ code: 8000028, message: 'Bad manifest' }] }]);
    });
  });

  it('does not repeat the deployment if nobody can tell whether it was made', async () => {
    for (const unread of [1, 2]) {
      let sent = 0, lists = 0;
      pages({
        '/deployments': (_req, res) => { sent++; refuse(res, 500, 8000000, 'Unknown'); return true; },
        '/deployments?per_page=10': (_req, res) => { if (++lists < unread) json(res, []); else res.writeHead(503).end(); return true; },
      });
      expect({ ...(await deploy()), sent }, `list ${unread}`).toMatchObject({ state: 'error', unsure: true, sent: 1 });
    }
  });

  it('says before the app closes what becomes of the site', async () => {
    const asked: string[] = [];
    const ask = () => { const { message, detail, buttons } = closeQuestion(uploads); asked.push(`${message} ${detail} [${buttons[0]}]`); };
    pages({ '/pages/assets/check-missing': ask, '/deployments': ask });
    await deploy();
    expect(asked).toEqual([
      'An upload is still running. If you close Slopflare now, the upload stops and has to start again from the beginning. [Stop the upload and close]',
      'Cloudflare is already publishing the site. It will probably go live even if you close Slopflare now. [Close]',
    ]);
    expect(closeQuestion({ running: 2, publishing: 1 }).detail).toContain('Everything else that is uploaded stops');
  });

  it('refuses a folder that changed after it was shown, and one that was not chosen', async () => {
    pages();
    const { id } = await uploads.lookInto(site(), PROJECT);
    utimesSync(join(folder, 'site', 'index.html'), 1, 1);
    expect((await uploads.deploy({ ...PROJECT, id, branch: 'main' })).failure!.errors[0].message).toContain('has changed since you chose it');
    await expect(uploads.deploy({ ...PROJECT, id: 'other', branch: 'main' })).rejects.toThrow('Choose the folder again');
    expect(seen).toEqual([]);
  });

  it('can be cancelled until Cloudflare publishes the site', async () => {
    pages({ '/pages/assets/upload': () => { uploads.cancel(told[0].id); return true; } });
    expect((await deploy()).state).toBe('cancelled');
    expect(calls().some((c) => c.endsWith('/deployments'))).toBe(false);
    pages({ '/deployments': () => { uploads.cancel(told.at(-1)!.id); } });
    expect((await deploy()).state).toBe('done');
  });

  it('takes one upload per project at a time', async () => {
    const { id } = await uploads.lookInto(site(), PROJECT);
    let second: Promise<unknown> | undefined;
    pages({ '/pages/assets/check-missing': () => { second = uploads.deploy({ ...PROJECT, id, branch: 'x' }).catch((e) => e.message); } });
    await uploads.deploy({ ...PROJECT, id, branch: 'main' });
    expect(await second).toBe('Another upload to this project is still running.');
  });
});

/* ---------- Files for other pages ---------- */

describe('uploadFile', () => {
  const SET = '182bd5e5-6e1a-4fe4-a799-aa6d9a6ab26e';
  const path = `/accounts/${ACCOUNT}/dlp/datasets/${SET}/upload/3`;

  it('sends the chosen file byte for byte', async () => {
    answer = (_req, res) => json(res, { status: 'processing' });
    const chosen = await uploads.remember(file('words.txt', Buffer.from([0xef, 0xbb, 0xbf, 97, 13, 10])));
    expect(chosen).toMatchObject({ name: 'words.txt', size: 6 });
    expect(await uploads.sendFile(chosen.id, path)).toMatchObject({ ok: true, result: { status: 'processing' } });
    expect(seen[0]).toMatchObject({ method: 'POST', url: `/client/v4${path}`, auth: `Bearer ${TOKEN}`, body: Buffer.from([0xef, 0xbb, 0xbf, 97, 13, 10]) });
    expect(seen[0].headers['content-type']).toBe('application/octet-stream');
  });

  it('stops with the login that it belongs to', async () => {
    const stop = new AbortController();
    // Cloudflare has the file and does not answer.
    answer = () => stop.abort();
    const { id } = await uploads.remember(file('words.txt', 'a'));
    expect(await uploads.sendFile(id, path, stop.signal)).toMatchObject({ ok: false, status: 0 });
    expect(seen).toHaveLength(1);
  });

  it('puts files for AI into the form that Cloudflare expects', async () => {
    answer = (_req, res) => json(res, {});
    const formOf = ({ headers, body }: (typeof seen)[number]) => new Response(new Uint8Array(body), { headers: { 'content-type': String(headers['content-type']) } }).formData();
    const send = async (name: string, content: string, to: string) => uploads.sendFile((await uploads.remember(file(name, content))).id, `/accounts/${ACCOUNT}/ai/${to}`);

    await send('Offer.DOCX', 'made-up words', 'tomarkdown');
    const document = (await formOf(seen[0])).get('files') as File;
    expect([document.name, document.type, await document.text()]).toEqual(['Offer.DOCX', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'made-up words']);

    const assets = `finetunes/${SET}/finetune-assets`;
    await send('adapter_config.json', '{"r":8}', assets);
    const form = await formOf(seen[1]);
    expect(form.get('file_name')).toBe('adapter_config.json');
    expect(await (form.get('file') as File).text()).toBe('{"r":8}');
    expect(seen.map((s) => s.auth)).toEqual([`Bearer ${TOKEN}`, `Bearer ${TOKEN}`]);

    await expect(send('other.json', '{}', assets)).rejects.toThrow('Only files called adapter_config.json or adapter_model.safetensors');
    for (const other of ['tomarkdown/supported', 'finetunes', `finetunes/${SET}`, `${assets}/adapter_config.json`, 'run/x']) await expect(send('a.pdf', 'x', other)).rejects.toThrow('cannot be sent to this address');
    expect(seen).toHaveLength(2);
  });

  it('sends a file to an instance of AI Search, and nowhere else there', async () => {
    answer = (_req, res) => json(res, {});
    const items = `/accounts/${ACCOUNT}/ai-search/namespaces/default/instances/team-files/items`;
    await uploads.sendFile((await uploads.remember(file('Price list.pdf', 'made-up words'))).id, items);
    const form = await new Response(new Uint8Array(seen[0].body), { headers: { 'content-type': String(seen[0].headers['content-type']) } }).formData(), sent = form.get('file') as File;
    expect([seen[0].method, sent.name, sent.type, await sent.text(), form.get('file_name')]).toEqual(['POST', 'Price list.pdf', 'application/pdf', 'made-up words', null]);
    expect(fileTarget(items)?.limit).toBe(10 * 1024 * 1024);
    for (const other of [`${items}/1`, `${items}/`, items.replace('/items', ''), items.replace('/items', '/search'), items.replace('default', '..'), items.replace('team-files', '..'), items.replace('team-files', 'a%2Fb'), items.replace('team-files', '-a'), items.replace('default', 'a'.repeat(29)), `${items}?a=1`, `${items}\n`]) expect(fileTarget(other), other).toBeUndefined();
  });

  it('refuses every other address, and files that were not chosen', async () => {
    const { id } = await uploads.remember(file('words.txt'));
    for (const other of [
      `/accounts/${ACCOUNT}/dlp/datasets/${SET}/upload`, `/accounts/${ACCOUNT}/dlp/datasets/${SET}`, `${path}/x`, `${path}?a=1`, `${path}\n`, `/accounts/../dlp/datasets/${SET}/upload/3`, `/x${path}`,
      `/accounts/${ACCOUNT}/dlp/datasets/${SET}/upload/..`, `/accounts/${ACCOUNT}/workers/scripts/a`, `https://example.com${path}`, '',
    ]) {
      expect(fileTarget(other)).toBeUndefined();
      await expect(uploads.sendFile(id, other)).rejects.toThrow('cannot be sent to this address');
    }
    await expect(uploads.sendFile(id, [path] as never)).rejects.toThrow('cannot be sent to this address');
    await expect(uploads.sendFile(folder, path)).rejects.toThrow('Choose the file again');
    const empty = await uploads.remember(file('empty.txt', ''));
    await expect(uploads.sendFile(empty.id, path)).rejects.toThrow('empty');
    expect(seen).toEqual([]);
  });
});

/* ---------- What the interface says ---------- */

describe('the interface', () => {
  const upload = (change: Partial<Upload>): Upload => ({ id: '1', kind: 'video', accountId: ACCOUNT, name: 'a.mp4', state: 'active', sent: 0, total: 0, ...change });

  it('says what an upload is doing', () => {
    expect([
      upload({ state: 'queued' }), upload({}), upload({ sent: 5e6, total: 2e9 }), upload({ state: 'waiting', sent: 5e6, total: 2e9 }), upload({ state: 'done' }),
      upload({ kind: 'site', step: 'prepare', sent: 3, total: 1200 }), upload({ kind: 'site', step: 'send' }), upload({ kind: 'site', step: 'send', sent: 10, total: 20 }), upload({ kind: 'site', step: 'publish' }),
    ].map(progressText)).toEqual(['Waiting for its turn', 'Starting', '5 MB of 2 GB', 'Interrupted. Trying again soon', 'Done', 'Reading file 3 of 1,200', 'Cloudflare has all files already', '10 B of 20 B', 'Publishing the site']);
    expect([upload({ sent: 1, total: 4 }), upload({ sent: 5, total: 4 }), upload({}), upload({ state: 'done' })].map(share)).toEqual([25, 100, 0, 100]);
  });

  it('keeps the list of uploads up to date', () => {
    const list = withUpdate(withUpdate([], upload({})), upload({ id: '2' }));
    expect(withUpdate(list, upload({ sent: 3 })).map((u) => [u.id, u.sent])).toEqual([['1', 3], ['2', 0]]);
    expect(withUpdate(list, upload({ state: 'cancelled' })).map((u) => u.id)).toEqual(['2']);
    expect(withUpdate([], upload({ state: 'cancelled' }))).toEqual([]);
  });

  it('offers to cancel only what can be cancelled', () => {
    expect([upload({}), upload({ state: 'queued' }), upload({ state: 'waiting' }), upload({ step: 'send' }), upload({ step: 'publish' }), upload({ state: 'done' }), upload({ state: 'error' })].map(canCancel)).toEqual([true, true, true, true, false, false, false]);
  });

  it('says what a change of the login does to work that is still running', () => {
    const publishing = 'Cloudflare is already publishing the site. It will probably go live even if you go on.';
    const none = { uploads: 0, publishing: 0, downloads: 0 };
    expect(whenDisconnected(none)).toBe('');
    expect(whenDisconnected({ ...none, uploads: 1 })).toBe('The upload that is still running stops.');
    expect(whenDisconnected({ ...none, uploads: 1, publishing: 1 })).toBe(publishing);
    expect(whenDisconnected({ ...none, uploads: 2, publishing: 1 })).toBe(`${publishing} Everything else that is uploaded stops.`);
    expect(whenDisconnected({ ...none, downloads: 1 }, true)).toBe('The file that is still being saved stops, and nothing of it is kept. A change is still on its way to Cloudflare. It may not be completed.');
  });

  it('knows names for a preview', () => {
    expect(['test', 'fix/header', 'v1.2_a', 'A'].every(validBranch)).toBe(true);
    expect(['', ' ', 'a b', '-a', 'a/', 'a..b', 'a//b', 'x.lock', 'ä', 'a'.repeat(101)].some(validBranch)).toBe(false);
  });
});
