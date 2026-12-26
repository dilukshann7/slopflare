import { randomUUID } from 'node:crypto';
import { createWriteStream, existsSync } from 'node:fs';
import { mkdir, open, readdir, realpath, rename, rm, statfs } from 'node:fs/promises';
import { isAbsolute, join, relative, sep } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { BucketChoice, Download, DownloadPlan } from '../shared/types';
import type { CloudflareClient } from './client';
import { markAsDownloaded } from './files';
import { firstAlone, Turns } from './hold';
import { counter, hopeless, MANY, MOST_FILES, objectsPath, S3_LANES } from './r2-upload';
import { pause, Refused } from './refused';
import { hasS3, type Buckets, type S3 } from './s3';

/* ---------- Names in a bucket become places on this computer ---------- */

/** Windows opens these devices instead of a file, whatever comes after a dot. */
const DEVICE = /^(con|prn|aux|nul|conin\$|conout\$|(com|lpt)[0-9\u00b9\u00b2\u00b3])\s*(\.|$)/i;
/** Windows allows 255, and some of them are needed for "(2)" and ".part". */
const LONGEST = 200;

/** Where the ending of a name begins. */
const endingAt = (name: string) => { const dot = name.lastIndexOf('.'); return dot > 0 && name.length - dot <= 20 ? dot : name.length; };

/** Turns one part of a name into one that Windows takes, and that can only mean a file or folder right here. */
export function safePart(part: string): string {
  // Also replaces the characters that turn the direction of text, because they can make "fdp.exe" look like "exe.pdf".
  let name = part.replace(/[<>:"/\\|?*\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]|\p{Cc}/gu, '_');
  if (name.length > LONGEST) {
    const ending = name.slice(endingAt(name));
    name = name.slice(0, LONGEST - ending.length).replace(/[\ud800-\udbff]$/, '') + ending;
  }
  // Windows drops these at the end, so "..", "a." and "a" would be something else than they look like.
  name = name.replace(/[. ]+$/, (end) => '_'.repeat(end.length));
  return DEVICE.test(name) ? `_${name}` : name || '_';
}

const numbered = (name: string, n: number) => (n < 2 ? name : `${name.slice(0, endingAt(name))} (${n})${name.slice(endingAt(name))}`);
/** Names that Windows may take for the same one. */
const alike = (name: string) => name.normalize().toUpperCase();

interface Level {
  folders: Map<string, { name: string; inside: Level }>;
  used: Set<string>;
  tries: Map<string, number>;
}
const level = (taken: string[] = []): Level => ({ folders: new Map(), used: new Set(taken.map(alike)), tries: new Map() });

/** A place for every name. No two get the same one, and nothing that is there already gets replaced. `changes` tells which names became other ones. */
export function localPaths(items: { name: string; folder?: boolean }[], taken: string[] = []): { paths: string[][]; changes: { from: string; to: string }[] } {
  const top = level(taken);
  const changes: { from: string; to: string }[] = [];
  const give = (at: Level, part: string) => {
    const wanted = safePart(part);
    let n = at.tries.get(alike(wanted)) ?? 1;
    while (at.used.has(alike(numbered(wanted, n)))) n++;
    at.tries.set(alike(wanted), n + 1);
    const name = numbered(wanted, n);
    at.used.add(alike(name));
    return name;
  };
  const paths = items.map(({ name, folder }) => {
    const parts = (folder ? name.replace(/\/$/, '') : name).split('/');
    const path: string[] = [];
    let at = top;
    parts.forEach((part, i) => {
      const from = () => parts.slice(0, i + 1).join('/');
      if (!folder && i === parts.length - 1) {
        path.push(give(at, part));
        if (path[i] !== part) changes.push({ from: from(), to: path.join('/') });
        return;
      }
      let next = at.folders.get(part);
      if (!next) {
        at.folders.set(part, (next = { name: give(at, part), inside: level() }));
        if (next.name !== part) changes.push({ from: `${from()}/`, to: `${[...path, next.name].join('/')}/` });
      }
      path.push(next.name);
      at = next.inside;
    });
    return path;
  });
  return { paths, changes };
}

export function isInside(folder: string, path: string): boolean {
  const way = relative(folder, path);
  return way !== '..' && !way.startsWith(`..${sep}`) && !isAbsolute(way);
}

/* ---------- Downloading ---------- */

/** What Chromium's network stack unpacks while it reads an answer. */
const PACKED = /\b(gzip|deflate|br|zstd)\b/i;

interface Item {
  key: string;
  size: number;
  name: string;
  folder?: boolean;
  path: string[];
}

interface Plan {
  id: string;
  choice: BucketChoice;
  folder: string;
  items: Item[];
  /** Folders that this download made. */
  made: Set<string>;
  /** Files that are saved at the same time may need the same new folder. */
  turns: Turns;
}

interface DownloadsOptions {
  client: CloudflareClient;
  buckets: Buckets;
  tell: (download: Download) => void;
  /** Tests do not wait. */
  wait?: typeof pause;
}

/** Seconds between tries after the connection was lost. A file starts again from its beginning. */
const TRIES = [1, 5, 20, 60];
/** So many files are asked for at the same time. They go to the drive as they arrive, so they need little memory. */
const LANES = 16;
const MOST_SHOWN = 100;
const exact = (n: number) => n.toLocaleString('en-US');

/** Saves several files of a bucket, many of them at the same time. */
export class Downloads {
  private plan: Plan | null = null;
  private readonly jobs = new Map<string, AbortController>();
  /** What is left of downloads that failed, by their ID. */
  private readonly rest = new Map<string, Plan>();

  constructor(private readonly options: DownloadsOptions) {}

  /** Downloads that would stop with the app. */
  get running() {
    return this.jobs.size;
  }

  /** Finds out what there is to download, and where it would go. It stays here until the next choice. */
  async lookAt(choice: BucketChoice, folder: string): Promise<DownloadPlan> {
    const { jurisdiction } = choice, prefix = choice.prefix.normalize();
    const found = new Map<string, Omit<Item, 'path'>>();
    const add = (key: string, size: number) => {
      // Names that differ only in their Unicode form are the same for R2, but it lists them as they were uploaded.
      const whole = key.normalize();
      if (!whole.startsWith(prefix)) throw new Error('This file is in another folder.');
      // Some programs keep empty files with such names, so that a folder is there without files.
      found.set(key, { key, size, name: whole.slice(prefix.length), folder: key.endsWith('/') && !size });
    };
    for (const { key, size } of choice.files) add(key, size);
    let rare = choice.files.filter((file) => file.rare).length, packed = choice.files.filter((file) => file.packed).length, more = false;
    for (const start of choice.folders) {
      for (let cursor: string | undefined; !more; ) {
        const res = await this.options.client.request<{ key: string; size: number; storage_class?: string; http_metadata?: { contentEncoding?: string } }[]>({ path: objectsPath(choice), query: { prefix: start, per_page: 1000, cursor }, jurisdiction });
        if (!res.ok) throw new Refused(res);
        for (const { key, size, storage_class, http_metadata } of res.result ?? []) {
          add(key, size);
          if (storage_class === 'InfrequentAccess') rare++;
          if (PACKED.test(http_metadata?.contentEncoding ?? '')) packed++;
        }
        more = found.size > MOST_FILES;
        cursor = res.resultInfo?.is_truncated ? res.resultInfo.cursor : undefined;
        if (!cursor) break;
      }
    }
    // An empty file for the folder itself that is looked at has no name here.
    const items = [...found.values()].filter((item) => item.name);
    const { paths, changes } = localPaths(items, await readdir(folder));
    const files = items.filter((item) => !item.folder);
    const space = await statfs(folder).catch(() => null);
    this.plan = { id: randomUUID(), choice, folder, items: items.map((item, i) => ({ ...item, path: paths[i] })), made: new Set(), turns: new Turns() };
    return {
      id: this.plan.id,
      folder,
      files: files.length,
      bytes: files.reduce((sum, item) => sum + item.size, 0),
      free: space ? space.bavail * space.bsize : undefined,
      renamed: changes.length,
      names: changes.slice(0, MOST_SHOWN),
      problems: more ? ['There are more than 100,000 files in here. Choose fewer at a time.'] : items.length ? [] : ['There is nothing to download here.'],
      notes: [
        ...(rare ? [`${exact(rare)} of these files ${rare === 1 ? 'is' : 'are'} in infrequent access. Cloudflare charges for reading ${rare === 1 ? 'it' : 'them'}.`] : []),
        ...(packed ? [`${exact(packed)} of these files ${packed === 1 ? 'is' : 'are'} stored compressed, and may be saved unpacked. Then ${packed === 1 ? 'it is' : 'they are'} not the same as in the bucket, and you see that at the end.`] : []),
      ],
    };
  }

  async save(id: string, signal: AbortSignal): Promise<Download> {
    const { plan } = this;
    if (plan?.id !== id) throw new Error('Choose the files again.');
    this.plan = null;
    return this.run(plan, signal);
  }

  async again(id: string, signal: AbortSignal): Promise<Download> {
    const plan = this.rest.get(id);
    if (!plan) throw new Error('Choose the files again.');
    this.rest.delete(id);
    return this.run(plan, signal);
  }

  cancel(id: string) {
    this.jobs.get(id)?.abort();
  }

  private async run(plan: Plan, over: AbortSignal): Promise<Download> {
    const { client, buckets, tell, wait = pause } = this.options;
    const { choice, items } = plan;
    const stop = new AbortController();
    const signal = AbortSignal.any([over, stop.signal]);
    const files = items.filter((item) => !item.folder);
    let told = 0;
    const report = (change: Partial<Download>, now = true) => {
      Object.assign(download, change);
      if (!now && Date.now() - told < 150) return;
      told = Date.now();
      tell({ ...download });
    };
    const download: Download = { id: randomUUID(), accountId: choice.accountId, folder: plan.folder, state: 'active', saved: 0, total: files.reduce((sum, item) => sum + item.size, 0), r2: { bucket: choice.bucket, jurisdiction: choice.jurisdiction ?? 'default', files: files.length, done: 0, problems: [], failed: 0 } };
    this.jobs.set(download.id, stop);
    const count = counter(choice, files.length, (r2) => report({ r2 }, false));
    const left = new Set(items);
    /** What has arrived of the files that are not finished. */
    const onTheWay = new Map<Item, number>();
    let saved = 0;

    /** Asks for one file and saves it. Starts again if the connection is lost. */
    const save = async (item: Item, s3: S3 | null, signal: AbortSignal) => {
      if (/^\.\.?$/.test(item.key)) throw new Error('Cloudflare cannot be asked for a file with this name.');
      for (let tries = 0; ; ) {
        try {
          return await this.saveOne(plan, item, () => (s3 ? s3.get(item.key, signal) : client.raw({ path: `${objectsPath(choice)}/${encodeURIComponent(item.key)}`, jurisdiction: choice.jurisdiction }, undefined, signal)), signal, (bytes) => {
            onTheWay.set(item, bytes);
            report({ saved: saved + [...onTheWay.values()].reduce((a, b) => a + b, 0) }, false);
          });
        } catch (error) {
          signal.throwIfAborted();
          if (!(error instanceof Refused && error.passing) || tries === TRIES.length) throw error;
          report({ state: 'waiting' });
          await wait(TRIES[tries++] * 1000, signal);
          report({ state: 'active' });
        }
      }
    };
    try {
      const many = files.length > MANY && hasS3(choice.jurisdiction) ? await buckets.open(choice).catch(() => null) : null;
      for (const item of items.filter((item) => item.folder)) {
        signal.throwIfAborted();
        await this.folder(plan, item.path);
        left.delete(item);
      }
      // Very many files without the S3 address would only reach the limit of the API sooner.
      await firstAlone(many ? S3_LANES : files.length > MANY ? 1 : LANES, files.length, async (n, failed) => {
        const item = files[n], until = AbortSignal.any([signal, failed]);
        until.throwIfAborted();
        count.now(item.name);
        try {
          // The S3 address cannot reach names with such parts, and the API can.
          const { bytes, unpacked } = await save(item, item.key.split('/').some((part) => part === '.' || part === '..') ? null : many, until);
          left.delete(item);
          if (bytes === item.size) count.done();
          else count.failed(item.name, new Error(unpacked ? `It was saved unpacked: it has ${exact(bytes)} bytes here and ${exact(item.size)} in the bucket.` : `It was saved with ${exact(bytes)} bytes, but the bucket listed ${exact(item.size)}. It was probably changed there meanwhile.`), n);
        } catch (error) {
          until.throwIfAborted();
          if (hopeless(error) || (error as NodeJS.ErrnoException).code === 'ENOSPC' || (error instanceof Refused && error.passing)) throw error;
          count.failed(item.name, error, n);
        }
        onTheWay.delete(item);
        saved += item.size;
      });
      count.now();
      report({ state: 'done', saved: download.total, again: left.size > 0 });
    } catch (error) {
      if (signal.aborted) report({ state: 'cancelled' });
      else report({ state: 'error', again: true, failure: error instanceof Refused ? { status: error.status, errors: error.errors } : { status: 0, errors: [{ message: (error as NodeJS.ErrnoException).code === 'ENOSPC' ? 'The drive is full.' : (error as Error).message }] } });
    }
    this.jobs.delete(download.id);
    if (download.again) this.rest.set(download.id, { ...plan, items: [...left] });
    return { ...download };
  }

  /** Makes a folder with all that it is in, and refuses to leave the chosen one. */
  private async folder(plan: Plan, path: string[]): Promise<string> {
    const { folder: root, made } = plan, folder = join(root, ...path);
    if (!isInside(root, folder)) throw new Error('This file would be saved outside of the chosen folder.');
    if (!path.length) return folder;
    if (!made.has(folder) || !existsSync(folder)) {
      await this.folder(plan, path.slice(0, -1));
      await mkdir(folder).catch((error: NodeJS.ErrnoException) => {
        // Inside a folder that this download made, Windows may know another one by this name too.
        if (error.code !== 'EEXIST' || path.length === 1) throw error.code === 'EEXIST' ? new Error(`There is something called “${path[0]}” in the chosen folder now. Choose the files again.`) : error;
      });
    }
    // Whatever is there by now, it may not lead to another place.
    if (!isInside(await realpath(root), await realpath(folder))) throw new Error('This file would be saved outside of the chosen folder.');
    made.add(folder);
    return folder;
  }

  /** Tells how much was saved, and whether it was unpacked on the way. */
  private async saveOne(plan: Plan, { path }: Item, ask: () => Promise<Response>, signal: AbortSignal, onBytes: (bytes: number) => void): Promise<{ bytes: number; unpacked: boolean }> {
    const name = path[path.length - 1];
    const over = await plan.turns.take(signal);
    const folder = await this.folder(plan, path.slice(0, -1)).finally(over);
    if (!isInside(folder, join(folder, name)) || relative(folder, join(folder, name)) !== name) throw new Error('This file would be saved outside of the chosen folder.');
    const lost = (error: unknown) => {
      if (error instanceof Refused) return error;
      const { message } = error as Error;
      // The next try would fail in the same way, but the next file may work.
      if (message.includes('ERR_CONTENT_DECODING')) return new Error('This file is marked as compressed, but it is not. It cannot be saved here.');
      return new Refused({ status: 0, errors: [{ message: `The connection was lost (${message})` }] });
    };
    onBytes(0);
    const res = await ask().catch((error) => { throw lost(error); });
    if (!res.ok) throw new Refused(await this.options.client.answer(async () => res));
    let bytes = 0;
    const body = async function* () {
      try {
        for await (const chunk of res.body ? Readable.fromWeb(res.body as never) : []) {
          yield chunk as Buffer;
          onBytes((bytes += (chunk as Buffer).length));
        }
      } catch (error) {
        throw lost(error);
      }
    };
    const partial = join(folder, `${name}.${randomUUID().slice(0, 8)}.part`);
    let file = '';
    try {
      await pipeline(body, createWriteStream(partial, { flags: 'wx' }), { signal });
      await markAsDownloaded(partial);
      // The empty file takes the name, so that nothing else can be there when the full one replaces it.
      for (let n = 1; !file; n++) {
        const wanted = join(folder, numbered(name, n));
        const free = await open(wanted, 'wx').catch((error: NodeJS.ErrnoException) => { if (error.code !== 'EEXIST') throw error; });
        await free?.close();
        if (free) file = wanted;
      }
      await rename(partial, file);
      return { bytes, unpacked: PACKED.test(res.headers.get('content-encoding') ?? '') };
    } catch (error) {
      await rm(partial, { force: true });
      if (file) await rm(file, { force: true });
      throw error;
    }
  }
}
