import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { CloudflareClient, DEFAULT_BASE } from '../../src/main/client';
import { encoded, hasS3, keysOf, queryOf, S3, S3Refused, s3Address, sign } from '../../src/main/s3';
import { CfError, explain } from '../../src/renderer/src/lib/errors';

const ACCOUNT = 'a'.repeat(32);
const sha256 = (text: string) => createHash('sha256').update(text).digest('hex');

/**
 * All signatures of the official test suite for requests that are sent as they are, without a path that is
 * tidied up first: https://github.com/awslabs/aws-c-auth/tree/main/tests/aws-signing-test-suite/v4
 */
const VECTORS: [name: string, line: string, headers: string[], body: string, signature: string][] = [
  ['get-header-key-duplicate', 'GET /', ['My-Header1:value2', 'My-Header1:value2', 'My-Header1:value1'], '', 'c9d5ea9f3f72853aea855b47ea873832890dbdd183b4468f858259531a5138ea'],
  ['get-header-value-multiline', 'GET /', ['My-Header1:value1', '  value2', '     value3'], '', 'cfd34249e4b1c8d6b91ef74165d41a32e5fab3306300901bb65a51a73575eefd'],
  ['get-header-value-order', 'GET /', ['My-Header1:value4', 'My-Header1:value1', 'My-Header1:value3', 'My-Header1:value2'], '', '08c7e5a9acfcfeb3ab6b2185e75ce8b1deb5e634ec47601a50643f830c755c01'],
  ['get-header-value-trim', 'GET /', ['My-Header1: value1', 'My-Header2: "a   b   c"'], '', 'acc3ed3afb60bb290fc8d2dd0098b9911fcaa05412b367055dee359757a9c736'],
  ['get-relative-relative-unnormalized', 'GET /example1/example2/../..', [], '', 'dc33e0856fd4baca4d7aa2146c38958283844764f38c74252a333df5e613003b'],
  ['get-relative-unnormalized', 'GET /example/..', [], '', 'eca7ead57bb5aa5c8e28007acd4ff04e1ff9a0ff3b237ec1554a184887ff9282'],
  ['get-slash-dot-slash-unnormalized', 'GET /./', [], '', '68714168e6557f8f2de0ef956fc24dc2593a4bd2961f8df51898d8a134695145'],
  ['get-slash-pointless-dot-unnormalized', 'GET /./example', [], '', 'beb03f223f7deae4146464f06e29eebbee9c8afbe15c290cf07aa8b119e14cff'],
  ['get-slash-unnormalized', 'GET //', [], '', 'c88bcd3d312d75078c0cd961d6deae3f4c754924b01669efcfcb439fd5e5b76e'],
  ['get-slashes-unnormalized', 'GET //example//', [], '', '87cca117541a147f6df867677d98a7d80dff226d2bfca9e4ffa899665623c7e5'],
  ['get-space-unnormalized', 'GET /example space/', [], '', '652487583200325589f1fba4c7e578f72c47cb61beeca81406b39ddec1366741'],
  ['get-unreserved', 'GET /-._~0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz', [], '', '07ef7494c76fa4850883e2b006601f940f8a34d404d0cfa977f52a65bbf5f24f'],
  ['get-utf8', 'GET /ሴ', [], '', '8318018e0b0f223aa2bbf98705b62bb787dc9c0e678f255a891fd03141be5d85'],
  ['get-vanilla-empty-query-key', 'GET /?Param1=value1', [], '', 'a67d582fa61cc504c4bae71f336f98b97f1ea3c7a6bfe1b6e45aec72011b9aeb'],
  ['get-vanilla-query-order-encoded', 'GET /?Param-3=Value3&Param=Value2&%E1%88%B4=Value1', [], '', '371d3713e185cc334048618a97f809c9ffe339c62934c032af5a0e595648fcac'],
  ['get-vanilla-query-order-key-case', 'GET /?Param2=value2&Param1=value1', [], '', 'b97d918cfa904a5beff61c982a1b6f458b799221646efd99d3219ec94cdf2500'],
  ['get-vanilla-query-unreserved', 'GET /?-._~0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz=-._~0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz', [], '', '9c3e54bfcdf0b19771a7f523ee5669cdf59bc7cc0884027167c21bb143a40197'],
  ['get-vanilla-query', 'GET /', [], '', '5fa00fa31553b73ebf1942676e86291e8372ff2a2260956d9b8aae1d763fbf31'],
  ['get-vanilla-utf8-query', 'GET /?ሴ=bar', [], '', '2cdec8eed098649ff3a119c94853b13c643bcf08f8b0a1d91e12c9027818dd04'],
  ['get-vanilla-with-session-token', 'GET /', ['X-Amz-Security-Token:6e86291e8372ff2a2260956d9b8aae1d763fbf315fa00fa31553b73ebf194267'], '', '07ec1639c89043aa0e3e2de82b96708f198cceab042d4a97044c66dd9f74e7f8'],
  ['get-vanilla', 'GET /', [], '', '5fa00fa31553b73ebf1942676e86291e8372ff2a2260956d9b8aae1d763fbf31'],
  ['post-header-key-case', 'POST /', [], '', '5da7c1a2acd57cee7505fc6676e4e544621c30862966e37dddb68e92efbe5d6b'],
  ['post-header-key-sort', 'POST /', ['My-Header1:value1'], '', 'c5410059b04c1ee005303aed430f6e6645f61f4dc9e1461ec8f8916fdf18852c'],
  ['post-header-value-case', 'POST /', ['My-Header1:VALUE1'], '', 'cdbc9802e29d2942e5e10b5bccfdd67c5f22c7c4e8ae67b53629efa58b974b7d'],
  ['post-sts-header-after', 'POST /', [], '', '5da7c1a2acd57cee7505fc6676e4e544621c30862966e37dddb68e92efbe5d6b'],
  ['post-sts-header-before', 'POST /', ['X-Amz-Security-Token:AQoDYXdzEPT//////////wEXAMPLEtc764bNrC9SAPBSM22wDOk4x4HIZ8j4FZTwdQWLWsKWHGBuFqwAeMicRXmxfpSPfIeoIYRqTflfKD8YUuwthAx7mSEI/qkPpKPi/kMcGdQrmGdeehM4IC1NtBmUpp2wUE8phUZampKsburEDy0KPkyQDYwT7WZ0wq5VSXDvp75YU9HFvlRd8Tx6q6fE8YQcHNVXAkiY9q6d+xo0rKwT38xVqr7ZD0u0iPPkUL64lIZbqBAz+scqKmlzm8FDrypNC9Yjc8fPOLn9FX9KSYvKTr4rvx3iSIlTJabIQwj2ICCR/oLxBA=='], '', '85d96828115b5dc0cfc3bd16ad9e210dd772bbebba041836c64533a82be05ead'],
  ['post-vanilla-empty-query-value', 'POST /?Param1=value1', [], '', '28038455d6de14eafc1f9222cf5aa6f1a96197d7deb8263271d420d138af7f11'],
  ['post-vanilla-query', 'POST /?Param1=value1', [], '', '28038455d6de14eafc1f9222cf5aa6f1a96197d7deb8263271d420d138af7f11'],
  ['post-vanilla', 'POST /', [], '', '5da7c1a2acd57cee7505fc6676e4e544621c30862966e37dddb68e92efbe5d6b'],
  ['post-x-www-form-urlencoded-parameters', 'POST /', ['Content-Type:application/x-www-form-urlencoded; charset=utf-8', 'Content-Length:13'], 'Param1=value1', '328d1b9eaadca9f5818ef05e8392801e091653bafec24fcab71e7344e7f51422'],
  ['post-x-www-form-urlencoded', 'POST /', ['Content-Type:application/x-www-form-urlencoded', 'Content-Length:13'], 'Param1=value1', 'd3875051da38690788ef43de4db0d8f280229d82040bfac253562e56c3f20e0b'],
];

describe('Signature Version 4', () => {
  const decoded = (text: string) => { try { return decodeURIComponent(text); } catch { return text; } };

  it.each(VECTORS)('%s', (_name, line, lines, body, signature) => {
    const [method, target] = line.split(/ (.*)/s), [path, search] = target.split('?');
    const headers: Record<string, string> = {};
    let last = '';
    for (const text of lines) {
      const [, name, value] = text.match(/^(\S+?):(.*)$/) ?? [];
      // Lines that start with a space go on with the header before. The same header twice counts as one with a comma.
      if (!name) headers[last] += text;
      else headers[(last = name.toLowerCase())] = last in headers ? `${headers[last]},${value}` : value;
    }
    const hash = sha256(body);
    if (body) headers['x-amz-content-sha256'] = hash;
    const query = Object.fromEntries((search ?? '').split('&').filter(Boolean).map((p) => p.split(/=(.*)/s).map(decoded)));
    const signed = sign(
      { method, host: 'example.amazonaws.com', path: path.split('/').map((part) => encoded(decoded(part))).join('/'), query: queryOf(query), headers, hash },
      { id: 'AKIDEXAMPLE', secret: 'wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY' }, new Date('2015-08-30T12:36:00Z'), 'us-east-1', 'service',
    );
    expect(signed.Authorization).toMatch(/^AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE\/20150830\/us-east-1\/service\/aws4_request, SignedHeaders=[\w;-]+, Signature=[0-9a-f]{64}$/);
    expect(signed.Authorization.slice(-64)).toBe(signature);
    expect(signed['x-amz-date']).toBe('20150830T123600Z');
  });

  // https://docs.aws.amazon.com/AmazonS3/latest/developerguide/sig-v4-header-based-auth.html
  it.each([
    ['a part of a file', 'GET', '/test.txt', {}, { Range: 'bytes=0-9' }, '', 'f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41'],
    ['a new file', 'PUT', `/${encoded('test$file.text')}`, {}, { Date: 'Fri, 24 May 2013 00:00:00 GMT', 'x-amz-storage-class': 'REDUCED_REDUNDANCY' }, 'Welcome to Amazon S3.', '98ad721746da40c64f1a55b78f14c238d841ea1380cd77a1b5971af0ece108bd'],
    ['a question without a value', 'GET', '/', { lifecycle: '' }, {}, '', 'fea454ca298b7da1c68078a5d1bdbfbbe0d65c699e0f91ac7a200a0136783543'],
    ['a list', 'GET', '/', { prefix: 'J', 'max-keys': 2 }, {}, '', '34b48302e7b5fa45bde8084f4b7868a86f0a534bc59db6670ed5711ef69dc6f7'],
  ] as [string, string, string, Record<string, string | number>, Record<string, string>, string, string][])('of S3: %s', (_name, method, path, query, headers, body, signature) => {
    const hash = sha256(body);
    const signed = sign(
      { method, host: 'examplebucket.s3.amazonaws.com', path, query: queryOf(query), headers: { ...headers, 'x-amz-content-sha256': hash }, hash },
      { id: 'AKIAIOSFODNN7EXAMPLE', secret: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY' }, new Date('2013-05-24T00:00:00Z'), 'us-east-1', 's3',
    );
    expect(signed.Authorization.slice(-64)).toBe(signature);
  });

  it('encodes everything that has a meaning, and sorts by the names alone', () => {
    expect(encoded("a b+c/d'(!*)~é.-_")).toBe('a%20b%2Bc%2Fd%27%28%21%2A%29~%C3%A9.-_');
    expect(queryOf({ 'a-b': 1, a: 2, 'a b': '=&' })).toBe('a=2&a%20b=%3D%26&a-b=1');
  });
});

describe('the S3 address', () => {
  it('is the one that Cloudflare documents for each place', () => {
    expect(['default', undefined, 'eu', 'us', 'fedramp'].map((place) => s3Address(DEFAULT_BASE, ACCOUNT, place))).toEqual([
      `https://${ACCOUNT}.r2.cloudflarestorage.com`, `https://${ACCOUNT}.r2.cloudflarestorage.com`, `https://${ACCOUNT}.eu.r2.cloudflarestorage.com`, `https://${ACCOUNT}.us.r2.cloudflarestorage.com`, `https://${ACCOUNT}.fedramp.r2.cloudflarestorage.com`,
    ]);
    expect([hasS3('fedramp-high'), hasS3('toString')]).toEqual([false, false]);
    expect(() => s3Address(DEFAULT_BASE, ACCOUNT, 'fedramp-high')).toThrow('FedRAMP High');
  });
  it('cannot be turned into another one', () => {
    for (const id of ['', 'evil.example/', `${ACCOUNT}.evil.example#`, ACCOUNT.toUpperCase()]) expect(() => s3Address(DEFAULT_BASE, id)).toThrow('not the ID');
    const s3 = (bucket: string) => new S3(new CloudflareClient(() => 'x'), async () => new Response(), { id: 'i', secret: 's' }, s3Address(DEFAULT_BASE, ACCOUNT), bucket);
    for (const name of ['..', 'a/b', 'media?x', 'Media', '-a-']) expect(() => s3(name)).toThrow('not the name of a bucket');
  });
  it('gets names byte for byte, and none that an address would resolve', async () => {
    const urls: string[] = [];
    const s3 = new S3(new CloudflareClient(() => 'x'), async ({ url }) => { urls.push(url); return new Response('', { headers: { etag: '"e"' } }); }, { id: 'i', secret: 's' }, s3Address(DEFAULT_BASE, ACCOUNT), 'media');
    for (const key of ["it's (1)+2 & #?.txt", 'a//b/', '/a', 'größe/日本.txt', '..a/b..', '%2E%2E/x']) {
      await s3.etag(key);
      const url = new URL(urls.at(-1)!);
      expect([url.href, url.host, decodeURIComponent(url.pathname)]).toEqual([urls.at(-1), `${ACCOUNT}.r2.cloudflarestorage.com`, `/media/${key}`]);
    }
    for (const key of ['..', 'a/../b', './x', 'a/.']) await expect(s3.etag(key)).rejects.toThrow('cannot be used here');
    expect(urls).toHaveLength(6);
  });
});

describe('the access key', () => {
  const asked: string[] = [];
  const client = (answers: Record<string, [number, unknown]>) => {
    asked.length = 0;
    return new CloudflareClient(() => 'another-token', DEFAULT_BASE, (async (url: string, init: RequestInit) => {
      const path = new URL(url).pathname.replace('/client/v4', '');
      asked.push(`${path} ${(init.headers as Record<string, string>).Authorization}`);
      const [status, result] = answers[path] ?? [401, null];
      return new Response(JSON.stringify({ success: status === 200, errors: status === 200 ? [] : [{ code: 1000, message: 'Invalid API Token' }], result }), { status, headers: { 'content-type': 'application/json' } });
    }) as typeof fetch);
  };
  const USER = '/user/tokens/verify', OWN = `/accounts/${ACCOUNT}/tokens/verify`;

  it('is the ID of the token, and the secret is the hash of its value', async () => {
    const token = 'cfut_made-up';
    expect(await keysOf(client({ [USER]: [200, { id: 'token-id', status: 'active' }] }), token, ACCOUNT)).toEqual({ id: 'token-id', secret: sha256(token) });
    expect(asked).toEqual([`${USER} Bearer ${token}`]);
  });
  it('is asked from the account if the token belongs to one', async () => {
    expect((await keysOf(client({ [OWN]: [200, { id: 'its-id' }] }), 'cfat_made-up', ACCOUNT)).id).toBe('its-id');
    expect(asked).toEqual([`${OWN} Bearer cfat_made-up`]);
    // Older tokens do not tell which kind they are.
    expect((await keysOf(client({ [OWN]: [200, { id: 'its-id' }] }), 'old', ACCOUNT)).id).toBe('its-id');
    expect(asked).toEqual([`${USER} Bearer old`, `${OWN} Bearer old`]);
  });
  it('says so if Cloudflare does not tell it, and tries again later if Cloudflare cannot answer now', async () => {
    await expect(keysOf(client({}), 'old', ACCOUNT)).rejects.toMatchObject({ status: 400, passing: false, message: 'Cloudflare did not tell the ID of your API token, which is needed for this. Invalid API Token' });
    await expect(keysOf(client({ [USER]: [503, null] }), 'old', ACCOUNT)).rejects.toMatchObject({ status: 503, passing: true });
    expect(asked).toHaveLength(1);
  });
});

it('explains what the S3 address refuses', () => {
  const said = (code: string, status: number, message = code) => { const e = new S3Refused(code, status, message); return explain(new CfError(e.errors, e.status), 'Workers R2 Storage'); };
  expect(said('AccessDenied', 403)).toBe('Your API token is not allowed to change this. Add the permission Workers R2 Storage Edit in Cloudflare. Cloudflare answered: AccessDenied');
  expect(said('Unauthorized', 401)).toContain('Add the permission Workers R2 Storage Edit');
  expect(said('NotEntitled', 403)).toContain('R2 is not turned on for this account');
  expect(said('RequestTimeTooSkewed', 403)).toContain('The clock of this computer is wrong');
  expect(said('SignatureDoesNotMatch', 403, 'Wrong.')).toBe('R2 did not accept the signature of this request. Wrong.');
  expect([new S3Refused('ClientDisconnect', 400, '').passing, new S3Refused('InternalError', 500, '').passing, new S3Refused('InvalidPart', 400, '').passing]).toEqual([true, true, false]);
});
