import { randomUUID } from 'node:crypto';
import { open, type FileHandle } from 'node:fs/promises';
import { buildUrl, type CloudflareClient } from './client';
import { typeOf } from './mime';
import { pause, Refused, resultOf } from './refused';
import type { Send } from './send';

/** Cloudflare takes files below 200 MB in one request. Larger ones have to be sent in parts, with the tus protocol. */
export const ONE_REQUEST = 200 * 1000 * 1000;
export const MAX_VIDEO = 30 * 1000 ** 3;
/** The same for the whole upload: at least 5 MiB, at most 200 MiB, and a multiple of 256 KiB. */
export const PART = 100 * 256 * 1024;
/** Seconds between tries after the connection was lost, about eight minutes in all. */
const TRIES = [1, 3, 5, 10, 20, 30, 60, 60, 60, 60, 60, 60, 60];
const READ = 256 * 1024;

export interface VideoJob {
  client: CloudflareClient;
  send: Send;
  token: string;
  accountId: string;
  file: string;
  name: string;
  signal: AbortSignal;
  report: (progress: { sent?: number; total?: number; state?: 'active' | 'waiting' }) => void;
  /** Tests do not wait. */
  wait?: typeof pause;
}

interface Video {
  uid: string;
  meta?: Record<string, unknown>;
  status?: { state?: string };
}

/** Uploads one video to Stream. */
export async function uploadVideo(job: VideoJob): Promise<void> {
  const file = await open(job.file);
  try {
    const { size } = await file.stat();
    job.report({ total: size });
    if (!size) throw new Error('This file is empty.');
    if (size > MAX_VIDEO) throw new Error('This file is larger than 30 GB, the most that Stream takes.');
    if (size >= ONE_REQUEST) return await inParts(job, file, size);
    try {
      await atOnce(job, file, size);
    } catch (error) {
      // The length of a file that is read while it is sent cannot be told. If Cloudflare insists on it, the parts have one.
      if (!(error instanceof Refused && (error.status === 411 || /content-length/i.test(error.message)))) throw error;
      job.report({ sent: 0 });
      await inParts(job, file, size);
    }
  } finally {
    await file.close();
  }
}

export async function readAt(file: FileHandle, at: number, length: number): Promise<Buffer<ArrayBuffer>> {
  const part = Buffer.allocUnsafe(length);
  for (let done = 0; done < length; ) {
    const { bytesRead } = await file.read(part, done, length - done, at + done);
    if (!bytesRead) throw new Error('The file became shorter while it was uploaded. Upload it again when no other program changes it.');
    done += bytesRead;
  }
  return part;
}

/** Browsers write names in this way. */
const quoted = (name: string) => name.replace(/["\r\n]/g, (c) => encodeURIComponent(c));

async function atOnce({ client, send, token, accountId, name, signal, report }: VideoJob, file: FileHandle, size: number) {
  const path = `/accounts/${encodeURIComponent(accountId)}/stream`;
  const boundary = `----slopflare${randomUUID()}`;
  const head = Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${quoted(name)}"\r\nContent-Type: ${typeOf(name)}\r\n\r\n`);
  const stream = async function* () {
    yield head;
    for (let at = 0; at < size; at += READ) yield await readAt(file, at, Math.min(READ, size - at));
    yield Buffer.from(`\r\n--${boundary}--\r\n`);
  };
  const video = await resultOf(client.answer<Video>(() => send({
    method: 'POST',
    url: buildUrl(client.base, path).href,
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': `multipart/form-data; boundary=${boundary}` },
    stream: stream(),
    onSent: (bytes) => report({ sent: Math.min(size, Math.max(0, bytes - head.length)) }),
    signal,
  })), signal);
  // The documentation does not say whether the video takes the name of the file. Without one, it would be hard to find.
  if (video?.uid && !video.meta?.name) await client.request({ method: 'POST', path: `${path}/${encodeURIComponent(video.uid)}`, body: { meta: { ...video.meta, name } } }, token);
}

/** https://tus.io/protocols/resumable-upload */
async function inParts(job: VideoJob, file: FileHandle, size: number) {
  const { client, send, token, accountId, name, signal, report, wait = pause } = job;
  const path = `/accounts/${encodeURIComponent(accountId)}/stream`;
  const authorization = { Authorization: `Bearer ${token}` };
  /** Everything that tus tells is in the headers of the answers. */
  const tus = async (method: string, url: string, headers: Record<string, string>, body?: { data: Buffer; onSent: (bytes: number) => void }) => {
    let found = new Headers();
    await resultOf(client.answer(async () => {
      const res = await send({ method, url, headers: { 'Tus-Resumable': '1.0.0', ...headers }, body: body?.data, onSent: body?.onSent, signal });
      found = res.headers;
      return res;
    }), signal);
    return found;
  };
  const made = await tus('POST', buildUrl(client.base, path).href, { ...authorization, 'Upload-Length': String(size), 'Upload-Metadata': `name ${Buffer.from(name).toString('base64')}` });
  const uid = made.get('stream-media-id');
  const video = uid && `${path}/${encodeURIComponent(uid)}`;

  try {
    const address = partsAddress(made.get('location'), client.base);
    // An address on another host allows the upload by itself. The token never goes there.
    const own: Record<string, string> = address.startsWith(`${client.base}/accounts/`) ? authorization : {};
    const offsetOf = (headers: Headers, least: number) => {
      const offset = Number(headers.get('upload-offset') ?? NaN);
      if (offset >= least && offset <= size) return offset;
      throw new Refused({ status: 0, errors: [{ message: 'Cloudflare did not say how much of the video arrived.' }] });
    };
    for (let offset = 0, tries = 0, lost = false; offset < size; ) {
      try {
        // How much Cloudflare has of a part that was cut off is asked for, and not guessed.
        if (lost) offset = offsetOf(await tus('HEAD', address, own), 0);
        lost = false;
        report({ sent: offset, state: 'active' });
        if (offset === size) break;
        const data = await readAt(file, offset, Math.min(PART, size - offset));
        const from = offset;
        const headers = await tus('PATCH', address, { ...own, 'Content-Type': 'application/offset+octet-stream', 'Upload-Offset': String(from) }, { data, onSent: (bytes) => report({ sent: from + Math.min(bytes, data.length) }) });
        offset = offsetOf(headers, from + 1);
        tries = 0;
      } catch (error) {
        // 409: Cloudflare has more or less than was assumed. 423: it still holds on to a connection that was lost.
        if (!(error instanceof Refused) || !(error.passing || error.status === 409 || error.status === 423) || tries === TRIES.length) throw error;
        lost = true;
        report({ state: 'waiting' });
        await wait(TRIES[tries++] * 1000, signal);
      }
    }
  } catch (error) {
    if (!video) throw error;
    if (!signal.aborted) {
      // Only the answer to the last part may be missing.
      const now = await client.request<Video>({ path: video }, token);
      if (now.ok && now.result?.status?.state && now.result.status.state !== 'pendingupload') return;
    }
    // Otherwise it stays in the list as a video that waits for its file.
    await client.request({ method: 'DELETE', path: video }, token);
    throw error;
  }
}

/** The address for the parts, as Cloudflare names it. Only tests talk to a server without encryption. */
export function partsAddress(location: string | null, base: string): string {
  if (!location || !URL.canParse(location)) throw new Error('Cloudflare did not return an address for the upload.');
  const url = new URL(location);
  if (url.protocol !== new URL(base).protocol) throw new Error('Cloudflare returned an address that is not encrypted.');
  return url.href;
}
