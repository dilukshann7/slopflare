import { createHash, createHmac, webcrypto } from 'node:crypto';
import { DEFAULT_BASE, type CloudflareClient } from './client';
import { Refused } from './refused';
import type { Send } from './send';

/** What R2's S3 address knows about a token. The token itself is not a part of it. */
export interface Keys {
  id: string;
  secret: string;
}

/** What a signature covers. */
export interface Signable {
  method: string;
  host: string;
  /** Exactly as it is sent. S3 does not tidy it up. */
  path: string;
  query: string;
  headers: Record<string, string>;
  /** SHA-256 of the body. */
  hash: string;
}

const hmac = (key: string | Buffer, text: string) => createHmac('sha256', key).update(text).digest();
const sha256 = async (data: Uint8Array<ArrayBuffer>) => Buffer.from(await webcrypto.subtle.digest('SHA-256', data)).toString('hex');

/** Signature Version 4 of AWS: https://docs.aws.amazon.com/IAM/latest/UserGuide/reference_sigv-create-signed-request.html */
export function sign({ method, host, path, query, headers, hash }: Signable, { id, secret }: Keys, now = new Date(), region = 'auto', service = 's3') {
  const time = now.toISOString().replace(/[-:]|\.\d+/g, '');
  const day = time.slice(0, 8);
  const all = Object.entries({ ...headers, host, 'x-amz-date': time }).map(([name, value]) => [name.toLowerCase(), value.trim().replace(/\s+/g, ' ')]).sort(([a], [b]) => (a < b ? -1 : 1));
  const names = all.map(([name]) => name).join(';');
  const canonical = [method, path, query, ...all.map((h) => h.join(':')), '', names, hash].join('\n');
  const scope = [day, region, service, 'aws4_request'].join('/');
  const toSign = ['AWS4-HMAC-SHA256', time, scope, createHash('sha256').update(canonical).digest('hex')].join('\n');
  const key = [region, service, 'aws4_request'].reduce<Buffer>(hmac, hmac(`AWS4${secret}`, day));
  return { 'x-amz-date': time, Authorization: `AWS4-HMAC-SHA256 Credential=${id}/${scope}, SignedHeaders=${names}, Signature=${hmac(key, toSign).toString('hex')}` };
}

/** Encodes everything except letters, digits and -._~, as signatures need it. */
export const encoded = (text: string) => encodeURIComponent(text).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
/** Sorted by the names, as signatures need it. */
export const queryOf = (query: Record<string, string | number>) =>
  Object.entries(query).map(([name, value]) => [encoded(name), encoded(String(value))]).sort(([a], [b]) => (a < b ? -1 : 1)).map((pair) => pair.join('=')).join('&');

/** https://developers.cloudflare.com/r2/reference/data-location/#using-jurisdictions-with-the-s3-api */
const PLACES: Record<string, string> = { default: '', eu: 'eu.', us: 'us.', fedramp: 'fedramp.' };
export const hasS3 = (jurisdiction = 'default') => Object.hasOwn(PLACES, jurisdiction);

/** Where the files of an account can be reached besides the API. Tests have one server for both. */
export function s3Address(base: string, accountId: string, jurisdiction = 'default'): string {
  if (!/^[0-9a-f]{32}$/.test(accountId)) throw new Error('This is not the ID of an account.');
  if (!hasS3(jurisdiction)) throw new Error('Cloudflare names no address for large files in FedRAMP High buckets.');
  const host = `${accountId}.${PLACES[jurisdiction]}r2.cloudflarestorage.com`;
  return base === DEFAULT_BASE ? `https://${host}` : `${new URL(base).origin}/s3/${host}`;
}

/** The access key of a token is its ID, and the secret is the hash of its value: https://developers.cloudflare.com/r2/api/tokens/#get-s3-api-credentials-from-an-api-token */
export async function keysOf(client: CloudflareClient, token: string, accountId: string): Promise<Keys> {
  const user = '/user/tokens/verify', account = `/accounts/${encodeURIComponent(accountId)}/tokens/verify`;
  let refused: Refused | undefined;
  // Tokens that belong to an account start with cfat_, those of a person with cfut_. Older ones do not tell.
  for (const path of token.startsWith('cfat_') ? [account] : token.startsWith('cfut_') ? [user] : [user, account]) {
    const res = await client.request<{ id?: string }>({ path }, token);
    if (res.ok && res.result?.id) return { id: res.result.id, secret: createHash('sha256').update(token).digest('hex') };
    refused ??= new Refused(res);
    if (new Refused(res).passing) throw new Refused(res);
  }
  // The usual text would blame a permission.
  throw new Refused({ status: 400, errors: [{ message: `Cloudflare did not tell the ID of your API token, which is needed for this. ${refused?.message ?? ''}`.trim() }] });
}

/** An answer of the S3 address that says no. */
export class S3Refused extends Refused {
  constructor(readonly code: string | undefined, status: number, message: string) {
    super(
      code === 'NotEntitled' ? { status, errors: [{ code: 10042, message }] }
      : code === 'Unauthorized' || code === 'AccessDenied' ? { status, errors: [{ code: 10000, message }] }
      // These two are cut off connections, although their status blames the request.
      : code === 'ClientDisconnect' || code === 'IncompleteBody' ? { status: 408, errors: [{ message }] }
      // No permission would change these.
      : code === 'ExpiredRequest' || code === 'RequestTimeTooSkewed' ? { status: 400, errors: [{ message: 'The clock of this computer is wrong, so R2 refused the request. Set the time in the settings of Windows, then try again.' }] }
      : code === 'SignatureDoesNotMatch' ? { status: 400, errors: [{ message: `R2 did not accept the signature of this request. ${message}` }] }
      : { status, errors: [{ message }] },
    );
  }
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const plain = (xml: string) => xml.replace(/&(?:#x([0-9a-f]+)|#(\d+)|(\w+));/gi, (all, hex, dec, name) => (hex || dec ? String.fromCodePoint(hex ? parseInt(hex, 16) : Number(dec)) : ENTITIES[name] ?? all));
/** The answers are simple and flat, so they need no real parser. */
const tag = (xml: string, name: string) => { const m = xml.match(new RegExp(`<${name}>([^<]*)</${name}>`)); return m ? plain(m[1]) : undefined; };
const escaped = (text: string) => text.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]!);

export interface Unfinished {
  key: string;
  uploadId: string;
  started?: string;
}

interface Call {
  key?: string;
  query?: Record<string, string | number>;
  headers?: Record<string, string>;
  body?: Buffer<ArrayBuffer>;
  onSent?: (bytes: number) => void;
  signal?: AbortSignal;
}

const EMPTY = createHash('sha256').digest('hex');
const etagOf = (headers: Headers) => headers.get('etag')?.replace(/^(W\/)?"|"$/g, '');

/** One bucket, reached through R2's S3 address. Requests carry the ID of the token and a signature, and never the token. */
export class S3 {
  constructor(private readonly client: CloudflareClient, private readonly send: Send, private readonly keys: Keys, private readonly address: string, private readonly bucket: string) {
    if (!/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/.test(bucket)) throw new Error('This is not the name of a bucket.');
  }

  private async request(method: string, { key, query = {}, headers = {}, body, onSent, signal }: Call) {
    // Every part of an address that is "." or ".." is resolved on the way, also if it is encoded.
    if (key?.split('/').some((part) => part === '.' || part === '..')) throw new Error('A name with a part that is only “.” or “..” cannot be used here.');
    const { host, origin, pathname } = new URL(this.address);
    const path = `${pathname === '/' ? '' : pathname}/${this.bucket}${key === undefined ? '' : `/${key.split('/').map(encoded).join('/')}`}`;
    const search = queryOf(query), hash = body ? await sha256(body) : EMPTY;
    signal?.throwIfAborted();
    const all = { ...headers, 'x-amz-content-sha256': hash };
    return this.send({
      method,
      url: `${origin}${path}${search && `?${search}`}`,
      headers: { ...all, ...sign({ method, host, path, query: search, headers: all, hash }, this.keys) },
      body,
      onSent,
      signal: signal ?? new AbortController().signal,
    });
  }

  private async call(method: string, call: Call) {
    let headers = new Headers();
    const res = await this.client.answer(async () => {
      const answer = await this.request(method, call);
      headers = answer.headers;
      return answer;
    });
    call.signal?.throwIfAborted();
    const text = res.text ?? '';
    // S3 may find out that something is wrong when it has answered with 200 already.
    if (res.ok && !/^\s*(<\?xml[^>]*>)?\s*<Error>/.test(text)) return { text, headers };
    throw new S3Refused(tag(text, 'Code'), res.ok ? 500 : res.status, tag(text, 'Message') ?? res.errors[0]?.message ?? `R2 returned HTTP ${res.status}`);
  }

  /** `fresh` refuses to replace a file. */
  async put(key: string, body: Buffer<ArrayBuffer>, type: string, fresh: boolean, signal?: AbortSignal, onSent?: (bytes: number) => void) {
    await this.call('PUT', { key, body, headers: { 'content-type': type, ...(fresh && { 'if-none-match': '*' }) }, signal, onSent });
  }

  /** The untouched answer, for saving it as a file. */
  async get(key: string, signal: AbortSignal): Promise<Response> {
    const res = await this.request('GET', { key, signal });
    if (res.ok) return res;
    const text = await res.text();
    throw new S3Refused(tag(text, 'Code'), res.status, tag(text, 'Message') ?? `R2 returned HTTP ${res.status}`);
  }

  async etag(key: string, signal?: AbortSignal): Promise<string | undefined> {
    try {
      return etagOf((await this.call('HEAD', { key, signal })).headers);
    } catch (error) {
      if (error instanceof S3Refused && error.status === 404) return undefined;
      throw error;
    }
  }

  async begin(key: string, type: string, signal?: AbortSignal): Promise<string> {
    const id = tag((await this.call('POST', { key, query: { uploads: '' }, headers: { 'content-type': type }, signal })).text, 'UploadId');
    if (!id) throw new S3Refused(undefined, 502, 'R2 did not return an ID for the upload.');
    return id;
  }

  async part(key: string, uploadId: string, number: number, body: Buffer<ArrayBuffer>, signal: AbortSignal, onSent: (bytes: number) => void): Promise<string> {
    const etag = etagOf((await this.call('PUT', { key, query: { partNumber: number, uploadId }, body, signal, onSent })).headers);
    if (!etag) throw new S3Refused(undefined, 502, 'R2 did not confirm a part of the file.');
    return etag;
  }

  async complete(key: string, uploadId: string, etags: string[], fresh: boolean, signal?: AbortSignal) {
    const parts = etags.map((etag, i) => `<Part><PartNumber>${i + 1}</PartNumber><ETag>"${escaped(etag)}"</ETag></Part>`).join('');
    await this.call('POST', { key, query: { uploadId }, headers: { 'content-type': 'application/xml', ...(fresh && { 'if-none-match': '*' }) }, body: Buffer.from(`<CompleteMultipartUpload>${parts}</CompleteMultipartUpload>`), signal });
  }

  /** Deletes the parts of an upload that never became a file. */
  async abort(key: string, uploadId: string) {
    try {
      await this.call('DELETE', { key, query: { uploadId } });
    } catch (error) {
      // It is gone already.
      if (!(error instanceof S3Refused && error.code === 'NoSuchUpload')) throw error;
    }
  }

  /** Uploads that never became a file. Cloudflare lists up to 1,000 at a time. */
  async unfinished(limit = 5000): Promise<{ list: Unfinished[]; more: boolean }> {
    const list: Unfinished[] = [];
    for (let from: Record<string, string> = {}; ; ) {
      const { text } = await this.call('GET', { query: { uploads: '', 'encoding-type': 'url', ...from } });
      const name = tag(text, 'EncodingType') === 'url' ? (key: string) => decodeURIComponent(key.replace(/\+/g, ' ')) : (key: string) => key;
      for (const [, xml] of text.matchAll(/<Upload>(.*?)<\/Upload>/gs)) list.push({ key: name(tag(xml, 'Key') ?? ''), uploadId: tag(xml, 'UploadId') ?? '', started: tag(xml, 'Initiated') });
      const [key, id] = [tag(text, 'NextKeyMarker'), tag(text, 'NextUploadIdMarker')];
      const more = tag(text, 'IsTruncated') === 'true' && !!key;
      if (!more || list.length >= limit) return { list, more };
      from = { 'key-marker': name(key), ...(id && { 'upload-id-marker': id }) };
    }
  }
}

/** The buckets of one login. The ID of its token is asked for once, and only when it is needed. */
export class Buckets {
  private readonly keys = new Map<string, Promise<Keys>>();
  /** The IDs of the uploads in parts that this app is sending. */
  readonly running = new Set<string>();

  constructor(private readonly client: CloudflareClient, private readonly send: Send, private readonly token: () => string | null) {}

  async open({ accountId, bucket, jurisdiction }: { accountId: string; bucket: string; jurisdiction?: string }): Promise<S3> {
    const token = this.token();
    if (!token) throw new Error('Not connected to Cloudflare');
    const address = s3Address(this.client.base, accountId, jurisdiction);
    let keys = this.keys.get(accountId);
    if (!keys) {
      this.keys.set(accountId, (keys = keysOf(this.client, token, accountId)));
      keys.catch(() => this.keys.delete(accountId));
    }
    return new S3(this.client, this.send, await keys, address, bucket);
  }
}
