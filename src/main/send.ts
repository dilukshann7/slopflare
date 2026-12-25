import type { net } from 'electron';
import { Readable } from 'node:stream';

/** A request with a large body. Whoever makes it decides which credentials it carries. */
export interface Outgoing {
  method: string;
  url: string;
  headers?: Record<string, string>;
  /** Sent with its length. */
  body?: Buffer;
  /** Read while it is sent, so that a large file is never in memory as a whole. Such a request cannot tell its length. */
  stream?: AsyncIterable<Buffer>;
  /** How many bytes of the body the network has taken. */
  onSent?: (bytes: number) => void;
  signal: AbortSignal;
}

export type Send = (out: Outgoing) => Promise<Response>;

const NO_BODY = new Set([204, 205, 304]);

/** Sends with Chromium's network stack, which follows the Windows proxy and certificate settings. fetch would keep the whole body in memory and tell nothing about its progress. */
export const sendWith = (request: typeof net.request): Send => ({ method, url, headers = {}, body, stream, onSent, signal }) =>
  new Promise<Response>((resolve, reject) => {
    signal.throwIfAborted();
    // A redirect must never carry the token or a file to another host.
    const req = request({ method, url, redirect: 'error', credentials: 'omit', cache: 'no-store' });
    for (const [name, value] of Object.entries(headers)) req.setHeader(name, value);

    const timer = body && onSent && setInterval(() => {
      const { started, current } = req.getUploadProgress();
      if (started) onSent(current);
    }, 200);
    const settle = () => {
      clearInterval(timer);
      signal.removeEventListener('abort', abort);
    };
    const abort = () => {
      settle();
      req.abort();
      reject(signal.reason);
    };
    signal.addEventListener('abort', abort, { once: true });
    req.on('error', (error) => {
      settle();
      // A failed write is often told a moment before the reason for it.
      if (error.message.startsWith('net::')) reject(error);
      else setTimeout(() => reject(error), 500);
    });
    req.on('response', (res) => {
      clearInterval(timer);
      const found = new Headers();
      for (const [name, value] of Object.entries(res.headers)) for (const v of [value].flat()) found.append(name, v);
      const answer = res as unknown as Readable;
      answer.on('end', settle);
      const empty = method === 'HEAD' || NO_BODY.has(res.statusCode);
      if (empty) answer.resume();
      resolve(new Response(empty ? null : (Readable.toWeb(answer) as ReadableStream), { status: res.statusCode, headers: found }));
    });

    if (!stream) {
      req.end(body);
      return;
    }
    req.chunkedEncoding = true;
    // Done when the network has taken the part. If it fails, the error event or an early answer tells why.
    const write = (part: Buffer) => new Promise<boolean>((done) => (req as unknown as NodeJS.WritableStream).write(part, (error) => done(!error)));
    const feed = async () => {
      let sent = 0;
      for await (const part of stream) {
        if (!(await write(part))) return;
        onSent?.((sent += part.length));
      }
      req.end();
    };
    feed().catch((error) => {
      settle();
      req.abort();
      reject(error);
    });
  });
