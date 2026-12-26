import { createHash } from 'node:crypto';
import { open, readdir, stat, type FileHandle } from 'node:fs/promises';
import { basename, join } from 'node:path';
import type { BucketFiles, BucketPlan, Upload, UploadTarget } from '../shared/types';
import { buildUrl, type CloudflareClient } from './client';
import { firstAlone, inLanes, type Flow } from './hold';
import { typeOf } from './mime';
import { pause, Refused, resultOf } from './refused';
import { hasS3, S3Refused, type Buckets, type S3 } from './s3';
import type { Send } from './send';
import { entriesOf, kindOf, LINK } from './site';
import { readAt } from './video';

const MIB = 1024 ** 2;
export const SIZES = {
  /** The API takes files up to this size. Larger ones go to the S3 address in parts. */
  request: 300 * 1000 * 1000,
  /** The same among many files, when several of them are in memory at once. */
  amongMany: 64 * MIB,
  /** Up to this size, many files are sent at once. Together they need less memory than three of the size above. */
  small: 8 * MIB,
  /** Every part has this size except for the last, as R2 demands. Files that would have too many get larger ones. */
  part: 16 * MIB,
};
/** 5 TiB less 5 GiB: https://developers.cloudflare.com/r2/platform/limits/ */
export const MAX_OBJECT = 5 * 1024 ** 4 - 5 * 1024 ** 3;
export const MOST_PARTS = 10_000;
/** With more files than this, all of them go to the S3 address: the API allows 1,200 requests in five minutes for everything together. */
export const MANY = 200;
/** What is sent at the same time is in memory. */
const LANES = 3;
/** Small files mostly wait for answers, so more of them are sent at the same time. */
const SMALL_LANES = 8;
/** The S3 address only speaks HTTP/1.1, and Chromium opens no more connections than this to one address. */
export const S3_LANES = 6;
const MOST_MEMORY = 512 * MIB;
/** Seconds between tries after the connection was lost. After the last one the upload is paused, so that nothing is lost. */
export const TRIES = [1, 3, 5, 10, 20, 30, 60, 60, 60, 60];

/* ---------- What was chosen ---------- */

export interface LocalFile {
  path: string;
  /** Its name in the bucket. */
  key: string;
  size: number;
  /** Whether the bucket has a file with this name. Unknown if the bucket is too large to look. */
  exists?: boolean;
}

/** More files are not looked through to the end. */
export const MOST_FILES = 100_000;
const MOST_SHOWN = 100;
const OF_WINDOWS = /^(desktop\.ini|thumbs\.db|\.ds_store)$/i;
const PASSWORDS = /^(\.(env|dev\.vars)(\..+)?|\.npmrc|id_(rsa|ecdsa|ed25519)|.+\.(pem|ppk|kdbx))$/i;

export const nameIn = (key: string, prefix: string) => key.slice(prefix.length);
export const some = (names: string[]) => `${names.slice(0, 5).join(', ')}${names.length > 5 ? ` and ${names.length - 5} more` : ''}`;

/** Looks through files and folders that a person chose. Nothing is sent. */
export async function lookAt(paths: string[], { prefix, jurisdiction }: Pick<UploadTarget, 'prefix' | 'jurisdiction'>): Promise<{ files: LocalFile[]; plan: Pick<BucketPlan, 'files' | 'bytes' | 'entries' | 'skipped' | 'problems' | 'notes'> }> {
  const files: LocalFile[] = [];
  const skipped: BucketPlan['skipped'] = [];
  const problems: string[] = [];
  const keys = new Set<string>();
  let empty = 0;

  const add = (path: string, name: string, size: number) => {
    // R2 keeps names in this form too, so two that look the same are the same.
    const key = (prefix + name).normalize();
    const why = Buffer.from(name).toString() !== name ? 'Its name has characters that cannot be sent'
      : Buffer.byteLength(key) > 1024 ? 'Its name with all folders is longer than 1,024 bytes'
      : size > MAX_OBJECT ? 'Larger than 4.995 TiB, the most that R2 takes'
      : size > SIZES.request && !hasS3(jurisdiction) ? 'Larger than 300 MB. Cloudflare names no address for such files in FedRAMP High buckets'
      : keys.has(key) ? 'Another file with this name is uploaded already'
      : undefined;
    if (why) return void skipped.push({ path: name, why });
    keys.add(key);
    files.push({ path, key, size });
  };
  const walk = async (folder: string, name: string) => {
    const entries = await readdir(folder, { withFileTypes: true }).catch(() => null);
    if (!entries) return void skipped.push({ path: name, why: 'This folder cannot be opened' });
    if (!entries.length) empty++;
    for (const entry of entries.sort((a, b) => (a.name < b.name ? -1 : 1))) {
      if (files.length > MOST_FILES) return;
      const path = join(folder, entry.name), inside = name + entry.name;
      const kind = await kindOf(entry, path);
      if (OF_WINDOWS.test(entry.name)) skipped.push({ path: inside, why: 'Made by Windows or macOS for itself' });
      else if (kind.isSymbolicLink()) skipped.push({ path: inside, why: LINK });
      else if (kind.isDirectory()) await walk(path, `${inside}/`);
      else if (!kind.isFile()) skipped.push({ path: inside, why: 'Not a file' });
      else {
        const info = await stat(path).catch(() => null);
        if (info) add(path, inside, info.size);
        else skipped.push({ path: inside, why: 'This file cannot be opened' });
      }
    }
  };

  for (const path of paths) {
    const name = basename(path);
    const info = await stat(path).catch(() => null);
    if (!name) problems.push('A whole drive cannot be uploaded. Choose a folder on it.');
    else if (!info) skipped.push({ path: name, why: 'This cannot be opened' });
    else if (info.isDirectory()) await walk(path, `${name}/`);
    else if (info.isFile()) add(path, name, info.size);
  }

  if (files.length > MOST_FILES) problems.push('There are more than 100,000 files here. Choose fewer at a time.');
  else if (!files.length && !problems.length) problems.push('There is nothing to upload here.');
  const secret = files.map((f) => nameIn(f.key, prefix)).filter((name) => PASSWORDS.test(basename(name)));
  const notes: string[] = [];
  if (secret.length) notes.push(`${some(secret)} may hold passwords or keys. If this bucket is public, everybody can read ${secret.length === 1 ? 'it' : 'them'}.`);
  if (empty) notes.push(`${empty === 1 ? 'An empty folder is' : `${empty} empty folders are`} left out. R2 keeps folders only as a part of file names.`);
  const named = files.map((f) => ({ path: nameIn(f.key, prefix), size: f.size }));
  return { files, plan: { files: files.length, bytes: named.reduce((sum, f) => sum + f.size, 0), entries: entriesOf(named), skipped, problems, notes } };
}

/* ---------- What is in the bucket already ---------- */

const PAGES = 100;
const ASK_BY_NAME = 20;

export const objectsPath = ({ accountId, bucket }: Pick<UploadTarget, 'accountId' | 'bucket'>) => `/accounts/${encodeURIComponent(accountId)}/r2/buckets/${encodeURIComponent(bucket)}/objects`;

/** Marks the files that are in the bucket already. Returns false if the bucket has too many files to look at all of them. */
export async function markExisting(client: CloudflareClient, target: UploadTarget, files: LocalFile[]): Promise<boolean> {
  const { prefix, jurisdiction } = target, path = objectsPath(target);
  const found = new Set<string>();
  let pages = 0;
  const look = async (query: Record<string, string | number>, all = true) => {
    for (let cursor: string | undefined; ; ) {
      const res = await client.request<{ key: string }[]>({ path, query: { ...query, cursor }, jurisdiction });
      if (!res.ok) throw new Refused(res);
      for (const { key } of res.result ?? []) found.add(key.normalize());
      cursor = res.resultInfo?.is_truncated ? res.resultInfo.cursor : undefined;
      if (!cursor || !all) return true;
      if (++pages >= PAGES) return false;
    }
  };
  const alone = files.filter((f) => !nameIn(f.key, prefix).includes('/'));
  let complete = true;
  if (alone.length > ASK_BY_NAME) complete = await look({ prefix, delimiter: '/', per_page: 1000 });
  // The first name that starts like this one is this one itself.
  else for (const { key } of alone) await look({ prefix: key, per_page: 1 }, false);
  const folders = new Set(files.map((f) => nameIn(f.key, prefix)).filter((name) => name.includes('/')).map((name) => prefix + name.slice(0, name.indexOf('/') + 1)));
  for (const folder of folders) complete = (await look({ prefix: folder, per_page: 1000 })) && complete;
  for (const file of files) file.exists = found.has(file.key) || (complete ? false : undefined);
  return complete;
}

export const replaced = (files: LocalFile[], { prefix }: Pick<UploadTarget, 'prefix'>, complete: boolean): Pick<BucketPlan, 'replaces' | 'existing' | 'unsure'> => {
  const existing = files.filter((f) => f.exists);
  return { replaces: existing.length, existing: existing.slice(0, MOST_SHOWN).map((f) => nameIn(f.key, prefix)), unsure: !complete || undefined };
};

/* ---------- Sending ---------- */

export interface BucketJob {
  client: CloudflareClient;
  send: Send;
  token: string;
  buckets: Buckets;
  target: UploadTarget;
  files: LocalFile[];
  flow: Flow;
  report: (change: Partial<Upload>) => void;
  /** Called for every file that has arrived or failed. */
  ended: (file: LocalFile, arrived: boolean) => void;
  /** Tests do not wait, and have small files. */
  wait?: typeof pause;
  sizes?: typeof SIZES;
}

/** Repeats a request for as long as that can help. */
async function persist<T>({ flow, report, wait = pause }: BucketJob, stop: AbortSignal, attempt: (signal: AbortSignal) => Promise<T>): Promise<T> {
  for (let tries = 0; ; ) {
    const signal = AbortSignal.any([await flow.ready(), stop]);
    try {
      return await attempt(signal);
    } catch (error) {
      flow.signal.throwIfAborted();
      stop.throwIfAborted();
      if (signal.aborted) continue;
      if (!(error instanceof Refused && error.passing)) throw error;
      if (tries === TRIES.length) {
        flow.pause(error);
        tries = 0;
        continue;
      }
      report({ state: 'waiting' });
      await wait(TRIES[tries++] * 1000, signal).catch(() => {});
      if (!signal.aborted) report({ state: 'active' });
    }
  }
}

/** Browsers know these under another name than the list for Pages. */
const TYPES: Record<string, string> = { js: 'text/javascript', mjs: 'text/javascript', ico: 'image/x-icon' };
export const typeFor = (key: string) => TYPES[key.slice(key.lastIndexOf('.') + 1).toLowerCase()] ?? typeOf(basename(key));

/** The next file would fail for the same reason. */
export const hopeless = (error: unknown) => error instanceof Refused && (error.status === 401 || error.status === 403 || (error instanceof S3Refused ? error.code === 'NoSuchBucket' : error.errors.some((e) => e.code === 10006)));

export function because(error: unknown): string {
  const { code, message } = error as NodeJS.ErrnoException;
  if (code === 'ENOENT') return 'This file is not there any more.';
  if (code === 'EBUSY' || code === 'EPERM' || code === 'EACCES') return 'Windows does not allow this. Another program may be using the file.';
  return message;
}

/** Counts the files of an upload or download, and tells after each of them. */
export function counter({ bucket, jurisdiction = 'default' }: Pick<UploadTarget, 'bucket' | 'jurisdiction'>, files: number, tell: (r2: BucketFiles) => void) {
  const state: BucketFiles = { bucket, jurisdiction, files, done: 0, problems: [], failed: 0 };
  const change = (next: Partial<BucketFiles>) => { Object.assign(state, next); tell({ ...state }); };
  /** Several files are on their way at once, but the problems are listed in the order of the files. */
  const places: number[] = [];
  change({});
  return {
    state,
    now: (now?: string) => change({ now }),
    done: () => change({ done: state.done + 1 }),
    failed: (name: string, error: unknown, place: number) => {
      const at = places.findLastIndex((p) => p < place) + 1;
      places.splice(at, 0, place);
      places.splice(MOST_SHOWN);
      change({ failed: state.failed + 1, problems: state.problems.toSpliced(at, 0, { name, why: because(error) }).slice(0, MOST_SHOWN) });
    },
  };
}

/** Sends files to a bucket. One that fails does not stop the others. */
export async function uploadFiles(job: BucketJob): Promise<void> {
  const { target, files, flow, report } = job;
  const count = counter(target, files.length, (r2) => report({ r2 }));
  report({ total: files.reduce((sum, f) => sum + f.size, 0) });
  flow.signal.throwIfAborted();
  // Without the ID of the token, the API is slower but works.
  const s3 = files.length > MANY && hasS3(target.jurisdiction) ? await job.buckets.open(target).catch(() => null) : null;
  const { request, amongMany, small: least } = job.sizes ?? SIZES;
  const limit = s3 ? amongMany : request;
  const onTheWay = new Map<LocalFile, number>(), places = new Map(files.map((file, n) => [file, n]));
  let over = 0;
  const one = async (file: LocalFile, stop: AbortSignal) => {
    const name = nameIn(file.key, target.prefix);
    count.now(name);
    try {
      await uploadFile(job, file, s3, limit, stop, (sent) => {
        onTheWay.set(file, sent);
        report({ sent: over + [...onTheWay.values()].reduce((a, b) => a + b, 0) });
      });
      job.ended(file, true);
      count.done();
    } catch (error) {
      if (flow.signal.aborted || stop.aborted || hopeless(error)) throw error;
      job.ended(file, false);
      count.failed(name, error, places.get(file)!);
    }
    onTheWay.delete(file);
    over += file.size;
  };
  const small = files.filter((f) => f.size <= Math.min(least, limit)), medium = files.filter((f) => f.size > least && f.size <= limit), large = files.filter((f) => f.size > limit);
  // Very many files without the S3 address would only reach the limit of the API sooner.
  await firstAlone(s3 ? S3_LANES : files.length > MANY ? 1 : SMALL_LANES, small.length, (n, stop) => one(small[n], stop));
  await inLanes(s3 ? LANES : 1, medium.length, (n, stop) => one(medium[n], stop));
  await inLanes(1, large.length, (n, stop) => one(large[n], stop));
  count.now();
}

const TAKEN = 'A file with this name was added to the bucket meanwhile. It was not replaced.';
const md5 = (data: Buffer) => createHash('md5').update(data).digest('hex');

/** The file with this name, if there is one. The first name that starts like it is the name itself. */
async function lookFor(client: CloudflareClient, target: UploadTarget, key: string, signal: AbortSignal) {
  const [first] = (await resultOf<{ key: string; etag?: string }[] | null>(client.request({ path: objectsPath(target), query: { prefix: key, per_page: 1 }, jurisdiction: target.jurisdiction }, undefined, signal), signal)) ?? [];
  return first?.key.normalize() === key ? first : undefined;
}

async function uploadFile(job: BucketJob, { path, key, exists }: LocalFile, s3: S3 | null, limit: number, stop: AbortSignal, sent: (bytes: number) => void): Promise<void> {
  const { client, send, token, target } = job;
  const file = await open(path);
  try {
    const { size } = await file.stat();
    sent(0);
    if (size > limit) return await inParts(job, file, size, key, exists === false, stop, sent);
    await persist(job, stop, async (signal) => {
      const body = await readAt(file, 0, size);
      signal.throwIfAborted();
      if (s3) {
        try {
          return await s3.put(key, body, typeFor(key), exists === false, signal, sent);
        } catch (error) {
          if (await isThere(s3, key, md5(body), error, signal)) return;
          throw error;
        }
      }
      // The API knows no condition, so it is asked right before. After a lost answer, the file may be the one from the last try.
      const there = exists === false && (await lookFor(client, target, key, signal));
      if (there && there.etag === md5(body)) return;
      if (there) throw new Error(TAKEN);
      await resultOf(client.answer(() => send({
        method: 'PUT',
        url: buildUrl(client.base, `${objectsPath(target)}/${encodeURIComponent(key)}`).href,
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': typeFor(key), ...(target.jurisdiction && target.jurisdiction !== 'default' && { 'cf-r2-jurisdiction': target.jurisdiction }) },
        body,
        onSent: sent,
        signal,
      })), signal);
    });
  } finally {
    await file.close();
  }
}

/** After a lost answer, the next try may be refused only because the first one worked. */
async function isThere(s3: S3, key: string, etag: string, error: unknown, signal: AbortSignal): Promise<boolean> {
  if (!(error instanceof S3Refused) || (error.status !== 412 && error.code !== 'NoSuchUpload')) return false;
  if ((await s3.etag(key, signal)) === etag) return true;
  if (error.status === 412) throw new Error(TAKEN);
  return false;
}

export const partSize = (size: number, least = SIZES.part) => Math.max(least, Math.ceil(size / MOST_PARTS / MIB) * MIB);

/** Deletes the parts at Cloudflare. Otherwise they take up storage until a rule of the bucket does it. */
async function discard({ wait = pause, report }: BucketJob, s3: S3, key: string, id: string) {
  for (const seconds of [1, 3, 0]) {
    try {
      return await s3.abort(key, id);
    } catch (error) {
      if (!seconds || !(error instanceof Refused && error.passing)) return report({ leftover: true });
      await wait(seconds * 1000, new AbortController().signal);
    }
  }
}

/** https://developers.cloudflare.com/r2/objects/upload-objects/#multipart-upload */
async function inParts(job: BucketJob, file: FileHandle, size: number, key: string, fresh: boolean, stop: AbortSignal, sent: (bytes: number) => void) {
  const { mtimeMs } = await file.stat();
  const unchanged = async () => {
    const now = await file.stat();
    if (now.size !== size || now.mtimeMs !== mtimeMs) throw new Error('The file was changed while it was uploaded. Upload it again when no other program changes it.');
  };
  const s3 = await persist(job, stop, () => job.buckets.open(job.target));
  const id = await persist(job, stop, (signal) => s3.begin(key, typeFor(key), signal));
  job.buckets.running.add(id);
  try {
    const part = partSize(size, job.sizes?.part), count = Math.ceil(size / part);
    const etags: string[] = [], bytes: number[] = Array(count).fill(0);
    const tell = (n: number, now: number) => { bytes[n] = now; sent(bytes.reduce((a, b) => a + b, 0)); };
    await inLanes(Math.max(1, Math.min(LANES, Math.floor(MOST_MEMORY / part))), count, async (n, failed) => {
      const until = AbortSignal.any([stop, failed]);
      const length = Math.min(part, size - n * part);
      etags[n] = await persist(job, until, async (signal) => {
        tell(n, 0);
        await unchanged();
        return s3.part(key, id, n + 1, await readAt(file, n * part, length), signal, (now) => tell(n, Math.min(now, length)));
      });
      tell(n, length);
    });
    await unchanged();
    const whole = `${md5(Buffer.from(etags.join(''), 'hex'))}-${count}`;
    await persist(job, stop, async (signal) => {
      try {
        await s3.complete(key, id, etags, fresh, signal);
      } catch (error) {
        if (!(await isThere(s3, key, whole, error, signal))) throw error;
      }
    });
  } catch (error) {
    await discard(job, s3, key, id);
    throw error;
  } finally {
    job.buckets.running.delete(id);
  }
}
