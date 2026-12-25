import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CloudflareClient, DEFAULT_BASE } from '../../src/main/client';
import { Downloads } from '../../src/main/r2-download';
import { Session, Sessions } from '../../src/main/session';
import { Tails } from '../../src/main/tail';
import { Uploads } from '../../src/main/uploads';
import { freeName, Vault } from '../../src/main/vault';
import { nameFrom, nameProblem, rememberFor, removalText, tokenState } from '../../src/renderer/src/lib/logins';
import type { Bridge, Login } from '../../src/shared/types';

const os = vi.hoisted(() => ({
  folder: '', encrypts: true,
  write: null as null | ((path: string, data: Buffer) => void),
  rename: null as null | (() => void),
  read: null as null | (() => void),
  exposed: null as unknown, invoke: null as unknown as (...args: unknown[]) => Promise<unknown>,
}));
const encrypt = (text: string) => Buffer.concat([Buffer.from('v10'), Buffer.from(text).reverse()]);
const decrypt = (data: Buffer) => {
  if (data.subarray(0, 3).toString() !== 'v10') throw new Error('Error while decrypting the ciphertext provided to safeStorage.decryptString.');
  return Buffer.from(data.subarray(3)).reverse().toString();
};
vi.mock('electron', () => ({
  app: { getPath: () => os.folder },
  safeStorage: {
    isEncryptionAvailable: () => os.encrypts,
    encryptString: (text: string) => encrypt(text),
    decryptString: (data: Buffer) => {
      if (!os.encrypts) throw new Error('Encryption is not available.');
      return decrypt(data);
    },
  },
  contextBridge: { exposeInMainWorld: (_name: string, value: unknown) => { os.exposed = value; } },
  ipcRenderer: { invoke: (...args: unknown[]) => os.invoke(...args), on: () => {}, off: () => {} },
}));
vi.mock('node:fs/promises', async (original) => {
  const real = await original<typeof import('node:fs/promises')>();
  return {
    ...real,
    writeFile: async (path: string, data: Buffer, options: object) => { os.write?.(path, data); return real.writeFile(path, data, options); },
    rename: async (from: string, to: string) => { os.rename?.(); return real.rename(from, to); },
    readFile: async (path: string) => { os.read?.(); return real.readFile(path); },
  };
});

beforeEach(() => { Object.assign(os, { folder: mkdtempSync(join(tmpdir(), 'slopflare-logins-')), encrypts: true, write: null, rename: null, read: null }); });
afterEach(() => { rmSync(os.folder, { recursive: true, force: true }); });

const file = () => join(os.folder, 'credentials.bin');
const onDisk = () => JSON.parse(decrypt(readFileSync(file())));
const started = async () => { const vault = new Vault(); await vault.load(); return vault; };
const A = { token: 'token-of-the-first-login-aaaa', expiresOn: '2027-03-01T00:00:00Z' };
const B = { token: 'token-of-the-second-login-bbbb' };
const C = { token: 'token-of-the-third-login-cccc' };
const names = (vault: Vault) => vault.status().logins.map((l) => l.name);
const idOf = (vault: Vault, name: string) => vault.status().logins.find((l) => l.name === name)!.id;
const failing = (code: string) => Object.assign(new Error(`${code}: refused`), { code });

/** What versions 0.2 and 0.3 do with the file. */
function olderVersion() {
  let current: { token: string; expiresOn?: string } | null = null;
  try { current = JSON.parse(decrypt(readFileSync(file()))); } catch { current = null; }
  return { connected: current !== null, hint: current?.token.slice(-4), expiresOn: current?.expiresOn };
}

describe('saved logins', () => {
  it('come back at the next start, with the one in use', async () => {
    const vault = await started();
    expect(vault.status()).toEqual({ connected: false, login: undefined, logins: [], unreadable: undefined });
    await vault.save(A, { name: 'Work' });
    await vault.save(B, { name: 'Home' });
    await vault.use(idOf(vault, 'Work'));
    const again = await started();
    expect(again.token).toBe(A.token);
    expect(again.status()).toEqual(vault.status());
    expect(again.status().logins).toEqual([
      { id: expect.any(String), name: 'Home', hint: 'bbbb', expiresOn: undefined, persisted: true, refused: false },
      { id: again.status().login, name: 'Work', hint: 'aaaa', expiresOn: A.expiresOn, persisted: true, refused: false },
    ]);
  });
  it('never show a token', async () => {
    const vault = await started();
    for (const login of [A, B]) await vault.save(login);
    for (const { token } of [A, B]) expect(JSON.stringify(vault.status())).not.toContain(token.slice(0, -4));
  });
  it('get a new token without losing their name, their place or the other logins', async () => {
    const vault = await started();
    await vault.save(A, { name: 'Work' });
    await vault.save(B, { name: 'Home' });
    const id = idOf(vault, 'Work');
    await vault.learn(A.token, 'refused');
    expect(vault.status().logins[1].refused).toBe(true);
    await vault.save(C, { id });
    expect(vault.status()).toMatchObject({ login: id, logins: [{ name: 'Home' }, { id, name: 'Work', hint: 'cccc', expiresOn: undefined, refused: false }] });
    expect(readFileSync(file()).toString() + JSON.stringify(onDisk())).not.toContain(A.token);
    // An answer about the old token says nothing about the new one.
    await vault.learn(A.token, 'refused');
    expect(vault.status().logins[1].refused).toBe(false);
  });
  it('are named after their account once, and never twice the same', async () => {
    const vault = await started();
    await vault.save(A);
    await vault.suggestName('Acme');
    await vault.suggestName('Other');
    await vault.save(B);
    await vault.suggestName('acme');
    expect(names(vault)).toEqual(['Acme', 'acme 2']);
    await vault.rename(idOf(vault, 'acme 2'), '  View only ');
    expect(names(await started())).toEqual(['Acme', 'View only']);
    expect(freeName('x'.repeat(80), ['x'.repeat(60)])).toBe(`${'x'.repeat(56)} 2`);
    expect(freeName('Acme', ['ACME', 'acme 2'])).toBe('Acme 3');
  });
  it('learn a new date, but keep the known one if Cloudflare does not tell', async () => {
    const vault = await started();
    await vault.save(A);
    await vault.learn(A.token, { token: A.token } as object);
    expect(onDisk().expiresOn).toBe(A.expiresOn);
    await vault.learn(A.token, { expiresOn: '2028-01-01T00:00:00Z' });
    expect(onDisk().expiresOn).toBe('2028-01-01T00:00:00Z');
  });
  it('are removed from the disk one by one, and the file with the last', async () => {
    const vault = await started();
    await vault.save(A, { name: 'Work' });
    await vault.save(B, { name: 'Home' });
    await vault.remove(idOf(vault, 'Work'));
    expect(vault.token).toBe(B.token);
    expect(JSON.stringify(onDisk())).not.toContain(A.token);
    await vault.remove(idOf(vault, 'Home'));
    expect(vault.status()).toMatchObject({ connected: false, logins: [] });
    expect(readdirSync(os.folder)).toEqual([]);
  });
  it('do not mix up changes that are made at the same time', async () => {
    const vault = await started();
    await Promise.all([vault.save(A, { name: 'Work' }), vault.save(B, { name: 'Home' }), vault.suggestName('Never used'), vault.save(C, { name: 'Lab' })]);
    await Promise.all([vault.rename(idOf(vault, 'Work'), 'Office'), vault.remove(idOf(vault, 'Home')), vault.use(idOf(vault, 'Work'))]);
    expect(vault.token).toBe(A.token);
    expect((await started()).status()).toEqual(vault.status());
    expect(names(vault)).toEqual(['Lab', 'Office']);
  });
});

describe('going back to an older version', () => {
  it('reads the file of 0.2 and 0.3', async () => {
    writeFileSync(file(), encrypt(JSON.stringify(A)));
    const vault = await started();
    expect(vault.token).toBe(A.token);
    expect(vault.status()).toMatchObject({ connected: true, logins: [{ name: '', hint: 'aaaa', expiresOn: A.expiresOn, persisted: true }] });
    // Reading changes nothing, and the login is the same at every start.
    expect(onDisk()).toEqual(A);
    expect((await started()).status()).toEqual(vault.status());
    await vault.save(B, { name: 'Home' });
    await vault.suggestName('Ignored');
    expect((await started()).status().logins.map((l) => l.hint)).toEqual(['aaaa', 'bbbb']);
  });
  it('leaves the login in use where 0.2 and 0.3 look for it', async () => {
    const vault = await started();
    await vault.save(B, { name: 'Home' });
    await vault.save(A, { name: 'Work' });
    expect(olderVersion()).toEqual({ connected: true, hint: 'aaaa', expiresOn: A.expiresOn });
    await vault.use(idOf(vault, 'Home'));
    expect(olderVersion()).toEqual({ connected: true, hint: 'bbbb', expiresOn: undefined });
  });
  it('gives them a login to start with when none is in use, but does not use it here', async () => {
    const vault = await started();
    await vault.save(A, { name: 'Work' });
    await vault.save(B, { name: 'Home' });
    await vault.remove(idOf(vault, 'Home'));
    expect(olderVersion()).toMatchObject({ connected: true, hint: 'aaaa' });
    const again = await started();
    expect(again.token).toBeNull();
    expect(again.status()).toMatchObject({ connected: false, login: undefined, logins: [{ name: 'Work' }] });
    await again.use(idOf(again, 'Work'));
    expect((await started()).token).toBe(A.token);
  });
});

describe('a file that cannot be read', () => {
  const whole = () => encrypt(JSON.stringify({ ...A, id: 'a', name: 'Work', others: [{ ...B, id: 'b', name: 'Home' }] }));
  const damaged: [string, () => Buffer][] = [
    ['other bytes', () => Buffer.from('not encrypted at all')],
    ['half of it', () => whole().subarray(0, 60)],
    ['a list without a login', () => encrypt('{"others":[]}')],
    ['something else', () => encrypt('null')],
    ['others that are no list', () => encrypt(JSON.stringify({ ...A, others: 'x' }))],
  ];
  it.each(damaged)('stays as it is: %s', async (_what, bytes) => {
    writeFileSync(file(), bytes());
    const vault = await started();
    expect(vault.status()).toEqual({ connected: false, login: undefined, logins: [], unreadable: file() });
    // Nothing that happens by itself may write.
    await vault.save(C);
    await vault.suggestName('Lab');
    await expect(vault.rename(vault.status().login!, 'Lab 2')).rejects.toThrow('could not be saved');
    expect(vault.status()).toMatchObject({ connected: true, logins: [{ hint: 'cccc', persisted: false }] });
    await vault.remove(vault.status().login!);
    expect(readFileSync(file())).toEqual(bytes());
    expect(readdirSync(os.folder)).toEqual(['credentials.bin']);
  });
  it('is replaced when the person says so', async () => {
    writeFileSync(file(), 'damaged');
    const vault = await started();
    await vault.save(C, { replace: true });
    expect(vault.status()).toMatchObject({ unreadable: undefined, logins: [{ hint: 'cccc', persisted: true }] });
    expect((await started()).token).toBe(C.token);
  });
  it('works again as soon as Windows can decrypt it', async () => {
    writeFileSync(file(), whole());
    os.encrypts = false;
    const vault = await started();
    expect(vault.unreadable).toBe(true);
    os.encrypts = true;
    await vault.load();
    expect(vault.status()).toMatchObject({ connected: true, login: 'a', logins: [{ name: 'Home' }, { name: 'Work' }], unreadable: undefined });
  });
  it('gets its logins back beside the ones that were added while it could not be read', async () => {
    writeFileSync(file(), whole());
    os.read = () => { throw failing('EBUSY'); };
    const vault = await started();
    await vault.save(C, { name: 'Work' });
    expect(vault.status()).toMatchObject({ unreadable: expect.any(String), logins: [{ name: 'Work', persisted: false }] });
    // Still held: nothing of this session is lost.
    await vault.load();
    expect(vault.token).toBe(C.token);
    os.read = null;
    await vault.load();
    expect(vault.token).toBe(C.token);
    expect(vault.status()).toMatchObject({ unreadable: undefined, logins: [{ name: 'Home', persisted: true }, { name: 'Work', persisted: true }, { name: 'Work 2', persisted: true }] });
    expect((await started()).tokens).toHaveLength(3);
  });
  it('is read again if another program only holds on to it for a moment', async () => {
    writeFileSync(file(), whole());
    let left = 2;
    os.read = () => { if (left-- > 0) throw failing('EBUSY'); };
    expect((await started()).status()).toMatchObject({ login: 'a', unreadable: undefined });
    os.read = () => { throw failing('EPERM'); };
    expect((await started()).unreadable).toBe(true);
  });
  it('is not one that an older version has emptied', async () => {
    writeFileSync(file(), '');
    expect((await started()).status()).toMatchObject({ connected: false, unreadable: undefined });
  });
  it('is not one with a single broken entry', async () => {
    writeFileSync(file(), encrypt(JSON.stringify({ ...A, id: 'a', name: 7, others: [null, { id: 'x' }, { ...B, id: 'b', name: 'Home' }] })));
    expect((await started()).status()).toMatchObject({ login: 'a', logins: [{ id: 'a', name: '' }, { id: 'b', name: 'Home' }] });
  });
});

describe('writing that fails', () => {
  const two = async () => {
    const vault = await started();
    await vault.save(A, { name: 'Work' });
    await vault.save(B, { name: 'Home' });
    return vault;
  };
  it('half way leaves the old file whole', async () => {
    const vault = await two(), before = readFileSync(file());
    os.write = (path, data) => {
      writeFileSync(path, data.subarray(0, data.length / 2));
      throw failing('ENOSPC');
    };
    await vault.save(C, { name: 'Lab' });
    expect(vault.token).toBe(C.token);
    expect(vault.status().logins.map((l) => [l.name, l.persisted])).toEqual([['Home', true], ['Lab', false], ['Work', true]]);
    await expect(vault.rename(idOf(vault, 'Home'), 'House')).rejects.toThrow('could not be saved');
    expect(names(vault)).toEqual(['Home', 'Lab', 'Work']);
    expect(readFileSync(file())).toEqual(before);
    expect(readdirSync(os.folder)).toEqual(['credentials.bin']);
    // The next change that works takes everything along.
    os.write = null;
    await vault.use(idOf(vault, 'Home'));
    expect((await started()).status()).toEqual(vault.status());
    expect(vault.status().logins.every((l) => l.persisted)).toBe(true);
  });
  it('waits for a program that holds on to the file', async () => {
    const vault = await two();
    let left = 2;
    os.rename = () => { if (left-- > 0) throw failing('EBUSY'); };
    await vault.save(C);
    expect((await started()).token).toBe(C.token);
    os.rename = () => { throw failing('EPERM'); };
    const before = readFileSync(file());
    await vault.save({ token: 'token-of-the-fourth-login-dddd' });
    expect(vault.status().logins.filter((l) => !l.persisted).map((l) => l.hint)).toEqual(['dddd']);
    expect(readFileSync(file())).toEqual(before);
    expect(readdirSync(os.folder)).toEqual(['credentials.bin']);
  });
  it('does not touch what is saved when Windows cannot encrypt', async () => {
    const vault = await two(), before = readFileSync(file());
    os.encrypts = false;
    await vault.save(C);
    expect(vault.status().logins.find((l) => l.hint === 'cccc')?.persisted).toBe(false);
    expect(readFileSync(file())).toEqual(before);
  });
  it('tells when a removed token is still on disk, and forgets it all the same', async () => {
    const vault = await two(), id = idOf(vault, 'Home');
    os.write = () => { throw failing('EACCES'); };
    await expect(vault.remove(id)).rejects.toThrow('EACCES');
    expect([vault.token, names(vault)]).toEqual([null, ['Work']]);
    // The last one needs no writing, so the file is gone after this, with everything in it.
    await vault.remove(idOf(vault, 'Work'));
    expect(readdirSync(os.folder)).toEqual([]);
  });
  it('tells when the file cannot be deleted', async () => {
    const vault = await started();
    await vault.save(A);
    rmSync(file());
    mkdirSync(file());
    await expect(vault.remove(vault.status().login!)).rejects.toThrow();
    expect(vault.token).toBeNull();
  });
  it('says nothing about a token that was never on disk', async () => {
    os.encrypts = false;
    const vault = await started();
    await vault.save(A);
    os.encrypts = true;
    os.write = () => { throw failing('EACCES'); };
    await vault.remove(vault.status().login!);
    expect(vault.status().logins).toEqual([]);
  });
});

describe('changing the login', () => {
  const ok = (result: unknown) => new Response(JSON.stringify({ success: true, errors: [], result }), { headers: { 'content-type': 'application/json' } });
  /** Sessions like those of the app. Cloudflare answers when the test says so. */
  function setUp() {
    const sent: string[] = [], told: unknown[] = [];
    const waiting = new Map<string, (res: Response) => void>();
    const fetch = (async (url: string, init: RequestInit) => {
      const path = new URL(url).pathname.replace('/client/v4', ''), line = `${init.method} ${path}`;
      sent.push(`${line} ${(init.headers as Record<string, string>).Authorization.replace('Bearer ', '')}`);
      return new Promise<Response>((done, fail) => {
        waiting.set(line, done);
        init.signal?.addEventListener('abort', () => fail(init.signal!.reason));
      });
    }) as typeof globalThis.fetch;
    const sessions = new Sessions((token) => new Session(token, (tell) => {
      const client = new CloudflareClient(() => token, DEFAULT_BASE, fetch);
      const uploads = new Uploads({ client, send: async () => ok({}), token: () => token, tell: (u) => tell('upload', u) });
      return { client, tails: new Tails(client, true, (m) => tell('tail', m)), uploads, downloads: new Downloads({ client, buckets: uploads.buckets, tell: (d) => tell('download', d) }) };
    }, (channel, message) => told.push([channel, message])));
    const answer = async (line: string, result: unknown) => { await vi.waitFor(() => expect(waiting.has(line)).toBe(true)); waiting.get(line)!(ok(result)); };
    return { sessions, sent, told, answer };
  }

  it('never sends what a page of the login before still asks for', async () => {
    const { sessions, sent, answer } = setUp();
    sessions.begin('token-a');
    const page = sessions.current!.id;
    /** A page that reads twice, as every long list does. */
    const list = async () => {
      const items = [];
      for (const n of [1, 2]) items.push((await sessions.of(page).client.request({ path: `/list/${n}` })).result);
      return items;
    };
    const loading = list();
    const stopped = expect(loading).rejects.toThrow('This login is not in use any more.');
    sessions.begin('token-b');
    await answer('GET /list/1', 'of a');
    await stopped;
    expect(sent).toEqual(['GET /list/1 token-a']);
    // Neither with the old name, nor without one.
    expect(() => sessions.of(undefined)).toThrow('not in use');
    void sessions.of(sessions.current!.id).client.request({ path: '/list/1' });
    expect(sent.at(-1)).toBe('GET /list/1 token-b');
    sessions.begin(null);
    expect(() => sessions.of(page)).toThrow('Not connected');
  });
  it('is also a change when the same token comes back', () => {
    const { sessions } = setUp();
    sessions.begin('token-a');
    const page = sessions.current!.id;
    sessions.begin('token-a');
    expect(() => sessions.of(page)).toThrow('not in use');
  });
  it('finishes a change that is on its way with its own token', async () => {
    const { sessions, sent, answer } = setUp();
    sessions.begin('token-a');
    const saving = sessions.current!.client.request({ method: 'PUT', path: '/setting', body: 1 });
    sessions.begin('token-b');
    await answer('PUT /setting', 'saved');
    expect((await saving).result).toBe('saved');
    expect(sent).toEqual(['PUT /setting token-a']);
  });
  it('ends live logs with the token that started them, also when Cloudflare is slow to start one', async () => {
    const closed = vi.fn();
    vi.stubGlobal('WebSocket', class { close = closed; });
    try {
      const { sessions, sent, told, answer } = setUp();
      sessions.begin('token-a');
      const { tails } = sessions.current!;
      const first = tails.start('acc', 'one');
      await answer('POST /accounts/acc/workers/scripts/one/tails', { id: 't1', url: 'wss://tail.example.com' });
      await first;
      const second = tails.start('acc', 'two');
      sessions.begin('token-b');
      await answer('POST /accounts/acc/workers/scripts/two/tails', { id: 't2', url: 'wss://tail.example.com' });
      await answer('DELETE /accounts/acc/workers/scripts/one/tails/t1', null);
      await answer('DELETE /accounts/acc/workers/scripts/two/tails/t2', null);
      expect(await second).toEqual({ error: 'This login is not in use any more.' });
      expect(closed).toHaveBeenCalledOnce();
      expect(sent.every((line) => line.endsWith(' token-a'))).toBe(true);
      expect(sent).toHaveLength(4);
      expect(told).toEqual([]);
    } finally {
      vi.unstubAllGlobals();
    }
  });
  it('stops work with files, counts it until then, and tells the next page nothing about it', async () => {
    const { sessions, told } = setUp();
    sessions.begin('token-a');
    const a = sessions.current!;
    const work = a.transfer('sent', (signal) => new Promise<void>((_, fail) => signal.addEventListener('abort', () => fail(signal.reason))));
    const saving = a.transfer('saved', async () => {});
    expect(a.work).toEqual({ uploads: 1, publishing: 0, downloads: 1 });
    await saving;
    a.tell('r2:progress', 1);
    const stopped = expect(work).rejects.toThrow('not in use');
    sessions.begin('token-b');
    await stopped;
    a.tell('r2:progress', 2);
    sessions.current!.tell('r2:progress', 3);
    expect(told).toEqual([['r2:progress', 1], ['r2:progress', 3]]);
    // Work that waited for a person, for example in a window of Windows, does not begin any more.
    expect(() => a.check()).toThrow('not in use');
    await expect(a.transfer('sent', async () => {})).rejects.toThrow('not in use');
    expect(a.work).toEqual({ uploads: 0, publishing: 0, downloads: 0 });
  });
  it('waits at the end for what every login still has to clean up', async () => {
    vi.stubGlobal('WebSocket', class { close() {} });
    try {
      const { sessions, answer } = setUp();
      sessions.begin('token-a');
      const start = sessions.current!.tails.start('acc', 'one');
      await answer('POST /accounts/acc/workers/scripts/one/tails', { id: 't1', url: 'wss://tail.example.com' });
      await start;
      sessions.begin('token-b');
      let over = false;
      const end = sessions.end().then(() => { over = true; });
      await new Promise((done) => setTimeout(done, 20));
      expect(over).toBe(false);
      await answer('DELETE /accounts/acc/workers/scripts/one/tails/t1', null);
      await end;
      expect(sessions.current).toBeNull();
    } finally {
      vi.unstubAllGlobals();
    }
  });
  it('waits until a download that it stops has taken its unfinished file away', async () => {
    const { sessions } = setUp();
    sessions.begin('token-a');
    const steps: string[] = [];
    const saving = sessions.current!.transfer('exported', async (signal) => {
      await new Promise<void>((done) => signal.addEventListener('abort', () => done()));
      steps.push('stopped');
      await new Promise((done) => setTimeout(done, 20));
      steps.push('taken away');
      signal.throwIfAborted();
    });
    const failed = expect(saving).rejects.toThrow('not in use');
    await sessions.end().then(() => steps.push('over'));
    await failed;
    expect(steps).toEqual(['stopped', 'taken away', 'over']);
  });
  it('leaves a page with the login that it was opened for', async () => {
    const asked: unknown[][] = [];
    let session: string | undefined = 'one';
    os.invoke = async (...args) => {
      asked.push(args);
      return args[0] === 'auth:status' ? [session, { connected: true, logins: [] }] : {};
    };
    await import('../../src/preload/index');
    const bridge = os.exposed as Bridge;
    expect(await bridge.auth.status()).toEqual({ connected: true, logins: [] });
    await bridge.request({ path: '/a' });
    session = 'two';
    await bridge.auth.status();
    await bridge.request({ path: '/a' });
    await bridge.tail.stop('t');
    await bridge.uploadToR2({ accountId: 'a', bucket: 'b', prefix: '' });
    expect(asked.filter(([channel]) => channel !== 'auth:status').map((args) => args.slice(0, 2))).toEqual([['api:request', 'one'], ['api:request', 'one'], ['tail:stop', 'one'], ['r2:upload', 'one']]);
  });
});

describe('what the app says about a login', () => {
  const now = Date.parse('2026-06-01T12:00:00Z');
  const login = (more: Partial<Login>): Login => ({ id: '1', name: 'Work', hint: 'aaaa', persisted: true, refused: false, ...more });
  it('says when a token ends, has ended, or is not accepted', () => {
    expect(tokenState(login({}), now)).toBeNull();
    expect(tokenState(login({ expiresOn: '2027-06-01T12:00:00Z' }), now)).toMatchObject({ text: expect.stringMatching(/^Expires on .*2027/), tone: undefined });
    expect(tokenState(login({ expiresOn: '2026-06-10T12:00:00Z' }), now)).toMatchObject({ text: expect.stringContaining('Expires on'), tone: 'warn' });
    expect(tokenState(login({ expiresOn: '2026-05-31T12:00:00Z', refused: true }), now)).toMatchObject({ text: expect.stringContaining('Expired on'), tone: 'bad' });
    expect(tokenState(login({ expiresOn: '2027-06-01T12:00:00Z', refused: true }), now)).toEqual({ text: 'Cloudflare does not accept it any more', tone: 'bad' });
  });
  it('says before a login is removed what goes with it, and offers a new token only where its button is', () => {
    expect(removalText(login({}), now)).toMatch(/pinned pages and recent searches of this login are removed as well\.$/);
    expect(removalText(login({ expiresOn: '2027-06-01T12:00:00Z' }), now)).not.toContain('New token');
    for (const more of [{ refused: true }, { expiresOn: '2026-06-10T12:00:00Z' }, { expiresOn: '2026-05-31T12:00:00Z' }]) expect(removalText(login(more), now)).toMatch(/To keep them, choose New token instead\.$/);
  });
  it('checks names', () => {
    const logins = [login({}), login({ id: '2', name: '', hint: 'bbbb' })];
    expect(nameProblem('  ', logins)).toBe('Enter a name.');
    expect(nameProblem('work ', logins, '2')).toBe('Another login has this name.');
    expect(nameProblem('Login ending bbbb', logins)).toBe('Another login has this name.');
    expect(nameProblem('WORK', logins, '1')).toBeNull();
    expect([nameFrom([]), nameFrom([{ name: 'Acme' }]), nameFrom([{ name: 'Acme' }, { name: 'B' }, { name: 'C' }])]).toEqual(['', 'Acme', 'Acme and 2 more']);
  });
});

describe('what is remembered for a login', () => {
  /** Like localStorage: the keys are properties, the functions are not. */
  function storage(content: Record<string, string>) {
    const hidden = (value: unknown) => ({ value, enumerable: false });
    return Object.defineProperties({ ...content } as Record<string, string>, {
      getItem: hidden(function (this: Record<string, string>, key: string) { return Object.hasOwn(this, key) ? this[key] : null; }),
      setItem: hidden(function (this: Record<string, string>, key: string, value: string) { this[key] = String(value); }),
      removeItem: hidden(function (this: Record<string, string>, key: string) { delete this[key]; }),
    }) as unknown as Storage;
  }
  const own = { account: 'acc-1', 'recent:acc-1': '[1]', 'pins:acc-1': '[2]' };
  it('is out of sight with another login, and back with its own', () => {
    const store = storage({ ...own, theme: 'dark' });
    rememberFor('a', ['a'], store);
    expect({ ...store }).toEqual({ ...own, theme: 'dark', login: 'a' });
    rememberFor('b', ['a', 'b'], store);
    expect({ ...store }).toEqual({ theme: 'dark', login: 'b', 'aside:a': JSON.stringify(own) });
    store.setItem('account', 'acc-2');
    rememberFor('a', ['a', 'b'], store);
    expect({ ...store }).toEqual({ ...own, theme: 'dark', login: 'a', 'aside:b': '{"account":"acc-2"}' });
  });
  it('is deleted together with the login', () => {
    const store = storage({ ...own, login: 'a', 'aside:b': '{"account":"acc-2"}' });
    rememberFor(undefined, ['b'], store);
    expect({ ...store }).toEqual({ login: '', 'aside:b': '{"account":"acc-2"}' });
    rememberFor('c', ['c'], store);
    expect({ ...store }).toEqual({ login: 'c' });
  });
  it('takes nothing from a damaged entry', () => {
    const store = storage({ login: 'a', 'aside:b': '{"account":5,"theme":"dark","recent:x":"[]"}' });
    rememberFor('b', ['a', 'b'], store);
    expect({ ...store }).toEqual({ login: 'b', 'recent:x': '[]' });
    const broken = storage({ login: 'a', 'aside:b': 'no json' });
    rememberFor('b', ['a', 'b'], broken);
    expect({ ...broken }).toEqual({ login: 'b' });
  });
});
