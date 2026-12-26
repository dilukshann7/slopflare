import type { ApiError, ApiRequest, ApiResponse, Query } from '../shared/types';

export const DEFAULT_BASE = 'https://api.cloudflare.com/client/v4';
const METHODS = new Set(['GET', 'POST', 'PUT', 'PATCH', 'DELETE']);
/** Larger text bodies would lock up the window; they can still be downloaded. */
const MAX_INLINE_BYTES = 8 * 1024 * 1024;
/** Long lists arrive as one JSON answer, so those may be larger. */
const MAX_JSON_BYTES = 64 * 1024 * 1024;

/**
 * Builds the request URL and refuses anything that would not reach the exact path given.
 *
 * URL parsing silently resolves "." and ".." segments, encoded or not. Without this check,
 * deleting an R2 object named ".." would send DELETE to the bucket itself.
 */
export function buildUrl(base: string, path: string, query?: Query): URL {
  if (typeof path !== 'string' || !path.startsWith('/')) throw new Error('API path must start with "/"');
  if (/[?#\\\s]/.test(path)) throw new Error('API path contains characters that must be URL-encoded');
  for (const segment of path.slice(1).split('/')) {
    let decoded: string;
    try {
      decoded = decodeURIComponent(segment);
    } catch {
      throw new Error('API path is not valid URL encoding');
    }
    if (decoded === '') throw new Error('API path has an empty segment');
    if (decoded === '.' || decoded === '..') throw new Error('API path may not contain "." or ".." segments');
  }
  const url = new URL(base + path);
  for (const [key, value] of Object.entries(query ?? {})) {
    for (const one of Array.isArray(value) ? value : [value]) if (one !== undefined && one !== null && one !== '') url.searchParams.append(key, String(one));
  }
  return url;
}

/** Reads a body in parts, and gives up as soon as it is larger than the limit. */
async function readUpTo(res: Response, limit: number): Promise<Buffer<ArrayBuffer> | null> {
  if (!res.body) return Buffer.alloc(0);
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let tooLarge = Number(res.headers.get('content-length')) > limit;
  for (let size = 0; !tooLarge; ) {
    const { done, value } = await reader.read();
    if (done) return Buffer.concat(chunks);
    chunks.push(value);
    tooLarge = (size += value.length) > limit;
  }
  reader.cancel().catch(() => {});
  return null;
}

/** Returns undefined for anything that is not valid UTF-8. A byte order mark stays, so that it is not lost when the text is sent back. */
function decode(buffer: Buffer): string | undefined {
  try {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(buffer);
  } catch {
    return undefined;
  }
}

function normalizeErrors(value: unknown): ApiError[] {
  if (!Array.isArray(value)) return [];
  return value.map((e) => {
    if (typeof e === 'string') return { message: e };
    const err = e as { code?: number; message?: string; error_chain?: { message?: string }[] };
    const chain = err.error_chain?.map((c) => c.message).filter(Boolean).join('; ');
    return { code: err.code, message: [err.message ?? 'Unknown error', chain].filter(Boolean).join(': ') };
  });
}

export class CloudflareClient {
  /** A client is for one login. Another login gets another client, so that requests on their way never meet the wrong token. */
  constructor(
    private readonly getToken: () => string | null,
    readonly base = DEFAULT_BASE,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}

  /** Low-level call that returns the untouched response, for streaming. */
  async raw(req: ApiRequest, overrideToken?: string, signal?: AbortSignal): Promise<Response> {
    const method = req.method ?? 'GET';
    if (!METHODS.has(method)) throw new Error(`Unsupported method: ${method}`);
    const token = overrideToken ?? this.getToken();
    if (!token) throw new Error('Not connected to Cloudflare');

    const headers: Record<string, string> = { Authorization: `Bearer ${token}` };
    let body: string | FormData | undefined;
    if (method !== 'GET') {
      if (req.form || req.files) {
        // fetch adds the content type itself, because it includes the part boundary.
        body = new FormData();
        for (const [name, value] of Object.entries(req.form ?? {})) body.append(name, value);
        for (const f of req.files ?? []) body.append(f.name, new Blob([f.text], { type: f.type }), f.name);
      } else if (req.text !== undefined) {
        body = req.text;
        headers['Content-Type'] = req.contentType ?? 'text/plain;charset=UTF-8';
      } else if (req.body !== undefined) {
        body = JSON.stringify(req.body);
        headers['Content-Type'] = 'application/json';
      }
    }
    if (req.jurisdiction && req.jurisdiction !== 'default') headers['cf-r2-jurisdiction'] = req.jurisdiction;
    if (req.storageClass) headers['cf-r2-storage-class'] = req.storageClass;
    if (req.ifMatch) headers['If-Match'] = req.ifMatch;

    return this.fetchImpl(buildUrl(this.base, req.path, req.query).href, {
      method,
      headers,
      body,
      // A redirect to another host must never carry the token along.
      redirect: 'error',
      signal,
    });
  }

  /** Sends one file as the multipart field "file". */
  upload(path: string, name: string, data: Buffer, type = 'application/octet-stream', cancel?: AbortSignal) {
    const body = new FormData();
    body.append('file', new Blob([new Uint8Array(data)], { type }), name);
    return this.answer(async (signal) => {
      const token = this.getToken();
      if (!token) throw new Error('Not connected to Cloudflare');
      return this.fetchImpl(buildUrl(this.base, path).href, { method: 'POST', headers: { Authorization: `Bearer ${token}` }, body, redirect: 'error', signal: cancel ? AbortSignal.any([signal, cancel]) : signal });
    });
  }

  request<T = unknown>(req: ApiRequest, token?: string, cancel?: AbortSignal): Promise<ApiResponse<T>> {
    return this.answer<T>((signal) => this.raw(req, token, cancel ? AbortSignal.any([signal, cancel]) : signal), req.raw);
  }

  /** Reads the answer to a request that was sent in another way, for example a large upload. */
  async answer<T = unknown>(send: (signal: AbortSignal) => Promise<Response>, raw = false): Promise<ApiResponse<T>> {
    const started = performance.now();
    const elapsed = () => Math.round(performance.now() - started);
    const transfer = new AbortController();
    let res: Response;
    let contentType: string;
    let json: boolean;
    let buffer: Buffer<ArrayBuffer> | null;
    try {
      res = await send(transfer.signal);
      contentType = res.headers.get('content-type') ?? '';
      json = contentType.includes('json') && !(raw && res.ok);
      buffer = await readUpTo(res, json ? MAX_JSON_BYTES : MAX_INLINE_BYTES);
      // Without this, the rest could still be downloaded.
      if (!buffer) transfer.abort();
    } catch (e) {
      const err = e as Error & { cause?: { code?: string; message?: string } };
      const cause = err.cause?.code ?? err.cause?.message;
      const offline = err.message === 'fetch failed' || err.message.startsWith('net::');
      const message = offline ? `Could not reach Cloudflare (${cause ?? err.message})` : err.message;
      return { ok: false, status: 0, ms: elapsed(), errors: [{ message }] };
    }

    const out: ApiResponse<T> = { ok: res.ok, status: res.status, ms: elapsed(), errors: [] };

    if (!buffer && json) {
      return { ...out, ok: false, errors: [{ message: 'This answer is larger than 64 MB, which is too much to show. Ask for a smaller part of it.' }] };
    } else if (!buffer) {
      // The length of a compressed answer is not the size of the file.
      out.binary = { bytes: (!res.headers.has('content-encoding') && Number(res.headers.get('content-length'))) || undefined, contentType };
    } else if (json) {
      try {
        const body = JSON.parse(buffer.toString('utf8'));
        if (body && typeof body === 'object' && 'success' in body && ('errors' in body || 'result' in body)) {
          out.ok = res.ok && body.success !== false;
          // The routes of AI Gateway come as `data`.
          out.result = 'result' in body ? body.result : body.data;
          out.resultInfo = body.result_info ?? undefined;
          out.meta = body.meta ?? undefined;
          out.errors = normalizeErrors(body.errors);
        } else {
          // GraphQL answers and raw JSON values stored in KV.
          out.result = body;
          out.errors = normalizeErrors(body?.errors);
          out.text = buffer.toString('utf8');
        }
      } catch {
        out.text = buffer.toString('utf8');
      }
    } else if (res.ok && contentType.startsWith('multipart/form-data')) {
      // Workers made of modules come back as one part per file.
      const form = await new Response(buffer, { headers: { 'content-type': contentType } }).formData().catch(() => null);
      if (!form) return { ...out, ok: false, errors: [{ message: 'Cloudflare returned an answer that could not be read.' }] };
      out.modules = await Promise.all(
        [...form].map(async ([name, part]) => {
          if (typeof part === 'string') return { name, type: 'text/plain', text: part };
          return { name, type: part.type, text: decode(Buffer.from(await part.arrayBuffer())) };
        }),
      );
      out.entrypoint = res.headers.get('cf-entrypoint') ?? undefined;
    } else {
      out.text = decode(buffer);
      if (out.text === undefined) out.binary = { bytes: buffer.length, contentType, ...(/^(image\/(png|jpeg|gif|webp)|audio\/(mpeg|wav|x-wav|ogg|webm|aac|flac|mp4))\b/.test(contentType) && { base64: buffer.toString('base64') }) };
      else out.entrypoint = res.headers.get('cf-entrypoint') ?? undefined;
    }

    if (!out.ok && out.errors.length === 0) {
      const wait = res.headers.get('retry-after');
      out.errors = [
        {
          message:
            res.status === 429
              ? `Cloudflare rate limit reached${wait ? `, try again in ${wait}s` : ''}`
              : `Cloudflare returned HTTP ${res.status}`,
        },
      ];
    }
    return out;
  }
}
