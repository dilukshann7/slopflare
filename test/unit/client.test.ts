import { describe, expect, it } from 'vitest';
import { buildUrl, CloudflareClient, DEFAULT_BASE } from '../../src/main/client';

const url = (path: string, query?: Record<string, string | number | string[] | undefined>) => buildUrl(DEFAULT_BASE, path, query).href;

describe('buildUrl', () => {
  it('sends a list as the same parameter several times', () => expect(url('/x', { 'a.not': ['one', '', 'two'], b: 1 })).toBe('https://api.cloudflare.com/client/v4/x?a.not=one&a.not=two&b=1'));
  it('appends path and query, skipping empty values', () => {
    expect(url('/zones', { page: 2, name: 'a b', status: undefined, type: '' })).toBe(`${DEFAULT_BASE}/zones?page=2&name=a+b`);
  });
  it('keeps encoded slashes in object keys', () => {
    expect(url(`/r2/objects/${encodeURIComponent('a/b c?#.txt')}`)).toBe(`${DEFAULT_BASE}/r2/objects/a%2Fb%20c%3F%23.txt`);
  });
  // Each of these would otherwise reach a different resource than the one named.
  it.each(['/a/objects/..', '/a/objects/.', '/a/%2e%2e', '/a/%2E./b', '/a//b', '/a/objects/', '/', 'zones', '//evil.example/x', '/a\\..\\b', '/a?x=1', '/a#b', '/a/%zz'])(
    'refuses %s',
    (path) => expect(() => url(path)).toThrow(),
  );
  it('allows names that merely contain dots', () => {
    expect(url(`/a/${encodeURIComponent('../x')}`)).toBe(`${DEFAULT_BASE}/a/..%2Fx`);
    expect(url('/a/...')).toBe(`${DEFAULT_BASE}/a/...`);
  });
});

function clientWith(response: () => Response) {
  const calls: { url: string; init: RequestInit }[] = [];
  const client = new CloudflareClient(() => 'tok', DEFAULT_BASE, (async (u: string, init: RequestInit) => {
    calls.push({ url: u, init });
    return response();
  }) as typeof fetch);
  return { client, calls };
}
const json = (body: unknown, status = 200, headers = {}) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });

describe('CloudflareClient', () => {
  it('unwraps the envelope', async () => {
    const { client, calls } = clientWith(() => json({ success: true, result: [1], result_info: { page: 1 }, errors: [] }));
    expect(await client.request({ path: '/zones' })).toMatchObject({ ok: true, status: 200, result: [1], resultInfo: { page: 1 }, errors: [] });
    expect(calls[0].init.headers).toMatchObject({ Authorization: 'Bearer tok' });
    expect(calls[0].init.redirect).toBe('error');
  });
  it('treats success: false as a failure even with HTTP 200', async () => {
    const { client } = clientWith(() => json({ success: false, errors: [{ code: 1, message: 'No', error_chain: [{ message: 'why' }] }] }));
    expect(await client.request({ path: '/zones' })).toMatchObject({ ok: false, errors: [{ code: 1, message: 'No: why' }] });
  });
  it('returns stored JSON untouched when raw, even if it looks like an envelope', async () => {
    const stored = { success: false, errors: ['mine'] };
    const { client } = clientWith(() => json(stored));
    const res = await client.request({ path: '/kv/values/k', raw: true });
    expect(res.ok).toBe(true);
    expect(JSON.parse(res.text!)).toEqual(stored);
  });
  it('still reads errors of raw requests', async () => {
    const { client } = clientWith(() => json({ success: false, errors: [{ code: 10009, message: 'key not found' }] }, 404));
    expect(await client.request({ path: '/kv/values/k', raw: true })).toMatchObject({ ok: false, errors: [{ message: 'key not found' }] });
  });
  it('reports binary data instead of garbled text', async () => {
    const { client } = clientWith(() => new Response(new Uint8Array([0xff, 0xfe, 0x00])));
    const res = await client.request({ path: '/kv/values/k', raw: true });
    expect(res.binary?.bytes).toBe(3);
    expect(res.text).toBeUndefined();
  });
  it('explains rate limits, connection failures and bad paths', async () => {
    const limited = clientWith(() => new Response('', { status: 429, headers: { 'retry-after': '30' } }));
    expect((await limited.client.request({ path: '/zones' })).errors[0].message).toContain('try again in 30s');
    const offline = clientWith(() => { throw new Error('net::ERR_INTERNET_DISCONNECTED'); });
    expect(await offline.client.request({ path: '/zones' })).toMatchObject({ ok: false, status: 0, errors: [{ message: expect.stringContaining('Could not reach') }] });
    const bad = clientWith(() => json({}));
    expect((await bad.client.request({ method: 'DELETE', path: '/r2/objects/..' })).ok).toBe(false);
    expect(bad.calls).toHaveLength(0);
  });
  it('sends JSON, text and form bodies', async () => {
    const { client, calls } = clientWith(() => json({ success: true, result: null, errors: [] }));
    await client.request({ method: 'POST', path: '/a', body: { x: 1 } });
    await client.request({ method: 'PUT', path: '/a', text: 'hi' });
    await client.request({ method: 'POST', path: '/a', form: { file: 'zone' } });
    expect(calls[0].init.body).toBe('{"x":1}');
    expect(calls[1].init.body).toBe('hi');
    expect((calls[2].init.body as FormData).get('file')).toBe('zone');
    expect(calls[2].init.headers).not.toHaveProperty('Content-Type');
  });
  it('refuses to send without a token', async () => {
    const sent: string[] = [];
    const client = new CloudflareClient(() => null, DEFAULT_BASE, (async (u: string) => { sent.push(u); return json({}); }) as typeof fetch);
    expect((await client.request({ path: '/zones' })).errors[0].message).toBe('Not connected to Cloudflare');
    expect((await client.upload('/a', 'x.png', Buffer.from('x'))).errors[0]?.message).toBe('Not connected to Cloudflare');
    expect(sent).toEqual([]);
  });
  it('reads GraphQL answers and their errors', async () => {
    const good = clientWith(() => json({ data: { viewer: 1 }, errors: null }));
    expect(await good.client.request({ method: 'POST', path: '/graphql', body: {} })).toMatchObject({ ok: true, result: { data: { viewer: 1 } }, errors: [] });
    const bad = clientWith(() => json({ data: null, errors: [{ message: 'unknown field' }] }));
    expect((await bad.client.request({ method: 'POST', path: '/graphql', body: {} })).errors).toEqual([{ code: undefined, message: 'unknown field' }]);
  });
  it('does not fail on an answer that claims to be JSON', async () => {
    const { client } = clientWith(() => new Response('<html>', { status: 502, headers: { 'content-type': 'application/json' } }));
    expect(await client.request({ path: '/zones' })).toMatchObject({ ok: false, status: 502, text: '<html>', errors: [{ message: 'Cloudflare returned HTTP 502' }] });
  });
  it('sends the token only in the header, and an R2 jurisdiction only when it is not the default', async () => {
    const { client, calls } = clientWith(() => json({ success: true, result: null, errors: [] }));
    await client.request({ path: '/a', jurisdiction: 'eu', body: { ignored: true } });
    await client.request({ path: '/a', jurisdiction: 'default' });
    await client.request({ path: '/a' }, 'other');
    expect(calls.map((c) => c.init.headers)).toEqual([{ Authorization: 'Bearer tok', 'cf-r2-jurisdiction': 'eu' }, { Authorization: 'Bearer tok' }, { Authorization: 'Bearer other' }]);
    expect(calls[0].init.body).toBeUndefined();
    expect(calls.every((c) => !c.url.includes('tok'))).toBe(true);
  });
  it('refuses methods that Cloudflare does not use', async () => {
    const { client, calls } = clientWith(() => json({}));
    expect((await client.request({ method: 'TRACE' as never, path: '/a' })).ok).toBe(false);
    expect(calls).toHaveLength(0);
  });
  it('reports a connection that breaks while the answer arrives', async () => {
    const { client } = clientWith(() => new Response(new ReadableStream({ pull: (c) => c.error(new TypeError('terminated')) }), { headers: { 'content-type': 'application/json' } }));
    expect(await client.request({ path: '/zones' }).catch((e) => `not handled: ${e.message}`)).toMatchObject({ ok: false, errors: [{ message: expect.any(String) }] });
  });
});

describe('multipart', () => {
  const module = (name: string, text: string, type = 'application/javascript+module') => ({ name, text, type });
  it('sends each file under its own name and type, next to plain fields', async () => {
    const { client, calls } = clientWith(() => json({ success: true, result: {}, errors: [] }));
    await client.request({ method: 'PUT', path: '/scripts/a/content', form: { metadata: '{"main_module":"index.js"}' }, files: [module('index.js', 'export default {}'), module('lib/größe.js', 'export const a = 1')] });
    const { body, headers } = calls[0].init;
    const form = body as FormData;
    expect([...form.keys()]).toEqual(['metadata', 'index.js', 'lib/größe.js']);
    expect(form.get('metadata')).toBe('{"main_module":"index.js"}');
    const file = form.get('lib/größe.js') as File;
    expect([file.name, file.type, await file.text()]).toEqual(['lib/größe.js', 'application/javascript+module', 'export const a = 1']);
    // fetch has to add the boundary itself.
    expect(headers).not.toHaveProperty('Content-Type');
  });

  const answer = (parts: [string, string | Blob][], headers = {}) => {
    const form = new FormData();
    for (const [name, part] of parts) if (typeof part === 'string') form.append(name, part); else form.append(name, part, name);
    const encoded = new Response(form);
    return new Response(encoded.body, { headers: { 'content-type': encoded.headers.get('content-type')!, ...headers } });
  };
  it('returns the parts of a Worker made of modules', async () => {
    const { client } = clientWith(() => answer([['index.js', new Blob(['export default {} // größe'], { type: 'application/javascript+module' })], ['note', 'plain'], ['add.wasm', new Blob([new Uint8Array([0x00, 0x61, 0x73, 0x6d, 0xff])], { type: 'application/wasm' })]], { 'cf-entrypoint': 'index.js' }));
    const res = await client.request({ path: '/scripts/a/content/v2' });
    expect(res).toMatchObject({ ok: true, entrypoint: 'index.js' });
    expect(res.modules).toEqual([
      { name: 'index.js', type: 'application/javascript+module', text: 'export default {} // größe' },
      { name: 'note', type: 'text/plain', text: 'plain' },
      // Saving a binary part as text would destroy it, so it must not look like text.
      { name: 'add.wasm', type: 'application/wasm', text: undefined },
    ]);
  });
  it('returns a Worker made of one file as text, with its name', async () => {
    const { client } = clientWith(() => new Response('addEventListener()', { headers: { 'content-type': 'application/javascript', 'cf-entrypoint': 'worker.js' } }));
    expect(await client.request({ path: '/scripts/a/content/v2' })).toMatchObject({ ok: true, text: 'addEventListener()', entrypoint: 'worker.js' });
  });
  it('explains a multipart answer that is damaged', async () => {
    const { client } = clientWith(() => new Response('--x\r\nbroken', { headers: { 'content-type': 'multipart/form-data; boundary=x' } }));
    expect(await client.request({ path: '/scripts/a/content/v2' }).catch((e) => `not handled: ${e.message}`)).toMatchObject({ ok: false, errors: [{ message: expect.any(String) }] });
  });
});

describe('upload', () => {
  it('sends the bytes unchanged as the field "file"', async () => {
    const { client, calls } = clientWith(() => json({ success: true, result: { id: 'i' }, errors: [] }));
    const bytes = Buffer.from([0xff, 0xd8, 0x00, 0x0a, 0x0d]);
    expect(await client.upload('/accounts/a/images/v1', 'photo one.jpg', bytes, 'image/jpeg')).toMatchObject({ ok: true, result: { id: 'i' } });
    const { url: to, init } = calls[0];
    expect([to, init.method, init.redirect, init.headers]).toEqual([`${DEFAULT_BASE}/accounts/a/images/v1`, 'POST', 'error', { Authorization: 'Bearer tok' }]);
    const file = (init.body as FormData).get('file') as File;
    expect([file.name, file.type]).toEqual(['photo one.jpg', 'image/jpeg']);
    expect(Buffer.from(await file.arrayBuffer())).toEqual(bytes);
  });
  it('takes only the bytes of the file, not the memory around them', async () => {
    const { client, calls } = clientWith(() => json({ success: true, result: null, errors: [] }));
    await client.upload('/a', 'x', Buffer.from('secret-part-secret').subarray(7, 11));
    expect(await ((calls[0].init.body as FormData).get('file') as File).text()).toBe('part');
  });
  it('explains a refusal, and never leaves the given path', async () => {
    const { client, calls } = clientWith(() => json({ success: false, errors: [{ code: 5455, message: 'Unsupported file' }] }, 415));
    expect(await client.upload('/a', 'x', Buffer.from('x'))).toMatchObject({ ok: false, errors: [{ code: 5455, message: 'Unsupported file' }] });
    expect((await client.upload('/accounts/a/images/..', 'x', Buffer.from('x'))).ok).toBe(false);
    expect(calls).toHaveLength(1);
  });
});
