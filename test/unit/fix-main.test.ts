import { mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CloudflareClient, DEFAULT_BASE } from '../../src/main/client';
import { checkToken } from '../../src/main/connect';
import { isPage, markAsDownloaded, safeName } from '../../src/main/files';
import { Tails } from '../../src/main/tail';
import { Vault } from '../../src/main/vault';
import { byHand, permissionName } from '../../src/renderer/src/lib/token';

const os = vi.hoisted(() => ({ folder: '', encrypts: true }));
vi.mock('electron', () => ({
  app: { getPath: () => os.folder },
  safeStorage: {
    isEncryptionAvailable: () => os.encrypts,
    encryptString: (text: string) => Buffer.from(text).reverse(),
    decryptString: (data: Buffer) => Buffer.from(data).reverse().toString(),
  },
}));

beforeEach(() => { os.folder = mkdtempSync(join(tmpdir(), 'slopflare-main-')); os.encrypts = true; });
afterEach(() => { rmSync(os.folder, { recursive: true, force: true }); });

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

describe('own page', () => {
  const file = 'D:\\apps\\My [x] ~1\\100%20\\#1\\renderer\\index.html';
  it.each([
    'file:///D:/apps/My%20[x]%20~1/100%2520/%231/renderer/index.html',
    'file:///d:/apps/My%20%5Bx%5D%20%7E1/100%2520/%231/renderer/index.html#/zones/a',
    'file:///D:/Apps/my%20[x]%20~1/100%2520/%231/renderer/index.html?a=1',
  ])('knows %s', (url) => expect(isPage(url, file)).toBe(true));
  it('knows the address that the window opens, however the app was started', () => {
    for (const path of [file, file.replace('D:', 'd:'), '\\\\server\\share\\index.html']) expect(isPage(pathToFileURL(path, { windows: true }).href, path)).toBe(true);
  });
  it.each([undefined, '', 'about:blank', 'https://example.com/D:/apps/index.html', 'file:///D:/apps/other/index.html', 'file:///D:/apps/My%20[x]%20~1/100%2520/%231/renderer/index.html.evil', 'file:///D:/apps/My%20[x]%20~1/100%2520/%231/renderer/index.html/x', 'file:///D:/apps/My%20[x]%20~1/100%2520/%231/renderer/%zz'])(
    'refuses %s',
    (url) => expect(isPage(url, file)).toBe(false),
  );
});

describe('downloaded files', () => {
  it('replaces characters that hide the type of a file, and keeps other scripts and emoji', () => {
    expect(safeName('invoice\u202Efdp.exe')).toBe('invoice_fdp.exe');
    expect(safeName('a\u2066b\u200Fc\u061C\u0007\u0085.txt')).toBe('a_b_c___.txt');
    expect(safeName('docs/a:b?.txt')).toBe('a_b_.txt');
    for (const name of ['größe.pdf', '\u{1F468}\u200D\u{1F469}.png', 'می\u200Cخواهم.txt']) expect(safeName(name)).toBe(name);
    expect(safeName('/')).toBe('download');
  });
  it.runIf(process.platform === 'win32')('carry the mark of the internet, also after they are renamed', async () => {
    const partial = join(os.folder, 'cv.docm.1.part'), file = join(os.folder, 'cv.docm');
    writeFileSync(partial, 'x');
    await markAsDownloaded(partial);
    renameSync(partial, file);
    expect(readFileSync(`${file}:Zone.Identifier`, 'utf8')).toBe('[ZoneTransfer]\r\nZoneId=3\r\n');
    expect(readFileSync(file, 'utf8')).toBe('x');
  });
  it('does not fail where the mark cannot be stored', () => expect(markAsDownloaded(join(os.folder, 'missing', 'a.txt'))).resolves.toBeUndefined());
});

describe('token check', () => {
  const TOKEN = 'cfut_abcdefghijklmnopqrstuvwxyz';
  const fail = (status: number, message = 'Invalid API Token', code = 1000) => json({ success: false, errors: [{ code, message }], result: null }, status);
  const list = (...result: object[]) => json({ success: true, errors: [], result });
  const check = async (answers: Record<string, () => Response>, token = TOKEN) => {
    const asked: string[] = [];
    const client = new CloudflareClient(() => null, DEFAULT_BASE, (async (url: string, init: RequestInit) => {
      const path = new URL(url).pathname.replace('/client/v4', '');
      expect(init.headers).toEqual({ Authorization: `Bearer ${token}` });
      asked.push(path);
      return (answers[path] ?? (() => fail(403, 'Invalid access token', 9109)))();
    }) as typeof fetch);
    return { checked: await checkToken(client, ` Bearer ${token}\n`), asked };
  };
  const verified = (status: string) => ({ '/user/tokens/verify': () => json({ success: true, errors: [], result: { status, expires_on: '2027-01-01T00:00:00Z' } }) });

  it('accepts an active token of a user', async () => {
    expect(await check(verified('active'))).toEqual({ checked: { token: TOKEN, expiresOn: '2027-01-01T00:00:00Z' }, asked: ['/user/tokens/verify'] });
  });
  it('says what to do about a token that expired or is turned off', async () => {
    expect((await check(verified('expired'))).checked).toEqual({ error: 'This token has expired. Create a new one in Cloudflare.', detail: 'Cloudflare answered: expired' });
    expect((await check(verified('disabled'))).checked).toEqual({ error: expect.stringContaining('Turn it on again'), detail: 'Cloudflare answered: disabled' });
  });
  it('accepts a token of an account that sees an account, or only a domain', async () => {
    const token = 'cfat_abcdefghijklmnopqrstuvwxyz';
    expect(await check({ '/user/tokens/verify': () => fail(401), '/accounts': () => list({ id: 'a' }) }, token)).toEqual({ checked: { token }, asked: ['/user/tokens/verify', '/accounts'] });
    for (const accounts of [() => list(), () => fail(403)]) {
      expect(await check({ '/user/tokens/verify': () => fail(401), '/accounts': accounts, '/zones': () => list({ id: 'z' }) }, token)).toEqual({ checked: { token }, asked: ['/user/tokens/verify', '/accounts', '/zones'] });
    }
  });
  it('tells an unknown token from one that sees nothing', async () => {
    expect((await check({ '/user/tokens/verify': () => fail(401) })).checked).toEqual({ error: expect.stringContaining('does not know this token'), detail: 'Cloudflare answered: Invalid API Token' });
    expect((await check({ '/user/tokens/verify': () => fail(401) }, 'cfat_abcdefghijklmnopqrstuvwxyz')).checked).toEqual({ error: expect.stringContaining('or it cannot see any account or domain'), detail: 'Cloudflare answered: Invalid access token' });
    expect((await check({ '/user/tokens/verify': () => fail(401), '/accounts': () => list(), '/zones': () => list() })).checked).toEqual({ error: expect.stringContaining('cannot see any account or domain') });
  });
  it.each([429, 500, 503])('does not blame the token for HTTP %d', async (status) => {
    const busy = () => new Response('', { status });
    for (const answers of [{ '/user/tokens/verify': busy } as Record<string, () => Response>, { '/user/tokens/verify': () => fail(401), '/accounts': busy }]) {
      expect((await check(answers)).checked).toEqual({ error: 'Cloudflare could not check the token now. Wait a moment, then try again.', detail: expect.stringContaining('Cloudflare') });
    }
  });
  it('asks once when there is no connection', async () => {
    const { checked, asked } = await check({ '/user/tokens/verify': () => { throw new Error('net::ERR_NAME_NOT_RESOLVED'); } });
    expect(checked).toEqual({ error: 'Could not reach Cloudflare. Check your internet connection, then try again.', detail: 'Could not reach Cloudflare (net::ERR_NAME_NOT_RESOLVED)' });
    expect(asked).toHaveLength(1);
  });
  it('sends nothing for text that is no token', async () => {
    expect(await check({}, 'too-short')).toEqual({ checked: { error: expect.stringContaining('does not look like an API token') }, asked: [] });
  });
});

describe('size of answers', () => {
  const MB = 1024 * 1024;
  /** An answer of `size` bytes that counts how much of it was read. */
  function sized(size: number, headers: Record<string, string>) {
    const seen = { read: 0, ended: false, signal: undefined as AbortSignal | undefined };
    const client = new CloudflareClient(() => 'tok', DEFAULT_BASE, (async (_url: string, init: RequestInit) => {
      seen.signal = init.signal!;
      return new Response(new ReadableStream({
        pull(c) {
          if (seen.read >= size) return c.close();
          c.enqueue(new Uint8Array(MB).fill(0x20));
          seen.read += MB;
        },
        cancel() { seen.ended = true; },
      }, { highWaterMark: 0 }), { headers });
    }) as typeof fetch);
    return { client, seen };
  }
  it('does not start to read a file that is too large', async () => {
    const { client, seen } = sized(4000 * MB, { 'content-type': 'video/mp4', 'content-length': String(4000 * MB) });
    expect(await client.request({ path: '/a' })).toMatchObject({ ok: true, binary: { bytes: 4000 * MB, contentType: 'video/mp4' } });
    expect([seen.read, seen.ended, seen.signal?.aborted]).toEqual([0, true, true]);
  });
  it('stops at the limit when the size is not known, or is that of a compressed answer', async () => {
    for (const headers of [{} as Record<string, string>, { 'content-length': '1000', 'content-encoding': 'gzip' }]) {
      const { client, seen } = sized(4000 * MB, { 'content-type': 'text/plain', ...headers });
      const res = await client.request({ path: '/a' });
      expect([res.binary, res.text]).toEqual([{ bytes: undefined, contentType: 'text/plain' }, undefined]);
      expect([seen.read, seen.ended]).toEqual([9 * MB, true]);
    }
  });
  it('shows text up to the limit', async () => {
    const { client, seen } = sized(8 * MB, { 'content-type': 'text/plain' });
    expect((await client.request({ path: '/a' })).text).toHaveLength(8 * MB);
    expect(seen.signal?.aborted).toBe(false);
  });
  it('allows more for JSON, and explains when that is too much as well', async () => {
    const long = JSON.stringify({ success: true, errors: [], result: 'x'.repeat(9 * MB) });
    const client = new CloudflareClient(() => 'tok', DEFAULT_BASE, (async () => new Response(long, { headers: { 'content-type': 'application/json' } })) as typeof fetch);
    expect((await client.request<string>({ path: '/a' })).result).toHaveLength(9 * MB);
    const huge = sized(900 * MB, { 'content-type': 'application/json', 'content-length': String(900 * MB) });
    expect(await huge.client.request({ path: '/a' })).toMatchObject({ ok: false, errors: [{ message: expect.stringContaining('larger than 64 MB') }] });
    expect(huge.seen.read).toBe(0);
  });
});

describe('byte order mark', () => {
  const marked = new Uint8Array([0xef, 0xbb, 0xbf, 0x61]);
  const reply = (response: () => Response) => new CloudflareClient(() => 'tok', DEFAULT_BASE, (async () => response()) as typeof fetch).request({ path: '/a', raw: true });
  it('stays in values and in files of a Worker', async () => {
    const value = await reply(() => new Response(marked));
    expect(Buffer.from(value.text!)).toEqual(Buffer.from(marked));
    const form = new FormData();
    form.append('a.txt', new Blob([marked], { type: 'text/plain' }), 'a.txt');
    const worker = await reply(() => new Response(form));
    expect(Buffer.from(worker.modules![0].text!)).toEqual(Buffer.from(marked));
  });
});

describe('saved token', () => {
  const file = () => join(os.folder, 'credentials.bin');
  const started = async () => { const vault = new Vault(); await vault.load(); return vault; };
  it('comes back at the next start, until it is cleared', async () => {
    const vault = await started();
    await vault.save({ token: 'first-token-1234' });
    expect(vault.status()).toMatchObject({ connected: true, persisted: true, hint: '1234' });
    expect((await started()).token).toBe('first-token-1234');
    await vault.clear();
    expect(readdirSync(os.folder)).toEqual([]);
    expect((await started()).status().connected).toBe(false);
  });
  it('lasts for the session when it cannot be encrypted, and the one before does not come back', async () => {
    await (await started()).save({ token: 'first-token-1234' });
    const vault = await started();
    os.encrypts = false;
    await vault.save({ token: 'second-token-5678' });
    expect(vault.status()).toMatchObject({ connected: true, persisted: false, hint: '5678' });
    os.encrypts = true;
    expect((await started()).token).toBeNull();
  });
  it('does not fail to connect when the file cannot be written', async () => {
    mkdirSync(file());
    const vault = await started();
    await vault.save({ token: 'second-token-5678' });
    expect(vault.status()).toMatchObject({ connected: true, persisted: false });
  });
  it('is forgotten in memory even if the file cannot be deleted', async () => {
    const vault = await started();
    await vault.save({ token: 'first-token-1234' });
    rmSync(file());
    mkdirSync(file());
    await expect(vault.clear()).rejects.toThrow();
    expect([vault.token, vault.status().connected, vault.file]).toEqual([null, false, file()]);
  });
});

it('ends log sessions with the token, although it is deleted at once', async () => {
  class Socket { close() {} }
  vi.stubGlobal('WebSocket', Socket);
  try {
    let token: string | null = 'tok';
    const sent: string[] = [];
    const client = new CloudflareClient(() => token, DEFAULT_BASE, (async (_url: string, init: RequestInit) => {
      sent.push(`${init.method} ${(init.headers as Record<string, string>).Authorization}`);
      return json({ success: true, errors: [], result: { id: 't', url: 'wss://tail.example.com' } });
    }) as typeof fetch);
    const tails = new Tails(client, true, () => {});
    await tails.start('a', 'one');
    await tails.start('a', 'two');
    const ended = tails.stopAll();
    token = null;
    await ended;
    expect(sent).toEqual(['POST Bearer tok', 'POST Bearer tok', 'DELETE Bearer tok', 'DELETE Bearer tok']);
  } finally {
    vi.unstubAllGlobals();
  }
});

describe('permission names', () => {
  it('uses the names of the token form', () => {
    expect(['Mass URL Redirects Write', 'Workers CI Read', 'Workers CI', 'Registrar Domains Admin', 'Registrar Domains Write', 'DNS Read'].map((n) => permissionName(n))).toEqual(['Bulk URL Redirects Edit', 'Workers Builds Configuration Read', 'Workers Builds Configuration', 'Registrar Domains Admin', 'Registrar Domains Admin', 'DNS Read']);
    expect(['Registrar Domains', 'Mass URL Redirects', 'Workers CI Read'].map((n) => permissionName(n, 'Edit'))).toEqual(['Registrar Domains Admin', 'Bulk URL Redirects Edit', 'Workers Builds Configuration Read']);
  });
  it('asks for reading only where nothing can be changed, and warns about the power over tokens', () => {
    const edit = byHand('edit');
    expect(edit.find((p) => p.name === 'Workers Observability')?.access).toBe('Read');
    expect(edit.filter((p) => ['Bulk URL Redirects', 'Workers Builds Configuration'].includes(p.name)).map((p) => p.access)).toEqual(['Edit', 'Edit']);
    expect(edit.find((p) => p.name === 'Account API Tokens')?.uses.join()).toContain('Only for revoking');
    expect(edit.map((p) => p.name)).not.toContain('Access: Audit Logs');
  });
});
