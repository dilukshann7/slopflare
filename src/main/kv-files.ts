import { randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { open, stat } from 'node:fs/promises';
import { basename } from 'node:path';
import type { ApiResponse, DataPlace, KvPlan } from '../shared/types';
import type { CloudflareClient } from './client';
import { lost, patiently, saveWhole, type MoveJob } from './d1-files';
import { FileProblem, objectsIn } from './json-list';
import { Refused, resultOf } from './refused';

/** Seconds between tries. The API lets nobody ask for five minutes after too many questions. */
const TRIES = [2, 10, 60, 300];
/** https://developers.cloudflare.com/kv/platform/limits/ and the API reference */
const LIST = 1000, READ = 100;
const LIMITS = { key: 512, value: 25 * 1024 * 1024, metadata: 1024, request: 100 * 1000 * 1000, ttl: 60 };
/** Smaller than Cloudflare allows, so that a lost connection costs less. Wrangler sends as many pairs at once. */
const SEND = { pairs: 1000, bytes: 50 * 1000 * 1000 };
/** So many names fit into memory without trouble. */
const MOST_PAIRS = 1_000_000;
const MOST_SHOWN = 100;

interface Key {
  name: string;
  expiration?: number;
  metadata?: unknown;
}

/** One value as Cloudflare's bulk upload and Wrangler take it. */
export interface Pair {
  key: string;
  value: string;
  base64?: boolean;
  expiration?: number;
  expiration_ttl?: number;
  metadata?: unknown;
}

const pathOf = ({ accountId, id }: DataPlace) => `/accounts/${encodeURIComponent(accountId)}/storage/kv/namespaces/${encodeURIComponent(id)}`;

async function* keysOf(client: CloudflareClient, place: DataPlace, prefix: string, signal: AbortSignal, ask: <T>(work: () => Promise<T>) => Promise<T>): AsyncGenerator<Key[]> {
  for (let cursor: string | undefined; ; ) {
    const res: ApiResponse<Key[]> = await ask(async () => {
      const answer = await client.request<Key[]>({ path: `${pathOf(place)}/keys`, query: { limit: LIST, prefix, cursor } }, undefined, signal);
      if (!answer.ok) throw new Refused(answer);
      return answer;
    });
    yield res.result ?? [];
    cursor = res.resultInfo?.cursor || undefined;
    if (!cursor) return;
  }
}

/* ---------- Export ---------- */

type Value = Pick<Pair, 'value' | 'base64' | 'expiration' | 'metadata'>;

const textOf = (bytes: Buffer) => {
  try {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    return undefined;
  }
};

/** Whether asking for fewer keys could help: the answer was too large, or one of the values is no text. */
const splits = (error: unknown) => error instanceof Refused && error.status >= 200 && error.status < 500 && ![401, 403, 404, 408, 429].includes(error.status);

/** Writes all pairs to a file, one in each line. Only a hundred of them are in memory at a time. */
export async function exportPairs(job: MoveJob, place: DataPlace, prefix: string, file: string): Promise<{ pairs: number; gone: number }> {
  const { client, signal, report } = job;
  const ask = <T>(work: () => Promise<T>) => patiently(job, work, TRIES);

  /** The bytes of one value. Null if the key is gone. */
  const readOne = (name: string): Promise<Value | null> => ask(async () => {
    const res = await client.raw({ path: `${pathOf(place)}/values/${encodeURIComponent(name)}` }, undefined, signal).catch((error) => { throw lost(error); });
    if (res.status === 404) return null;
    if (!res.ok) throw new Refused(await client.answer(async () => res));
    const bytes = Buffer.from(await res.arrayBuffer().catch((error) => { throw lost(error); })), text = textOf(bytes);
    return text === undefined ? { value: bytes.toString('base64'), base64: true } : { value: text };
  });
  const readMany = async (names: string[]): Promise<Map<string, Value | null>> => {
    let values: Record<string, Value | null>;
    try {
      ({ values } = await ask(() => resultOf<{ values: Record<string, Value | null> }>(client.request({ method: 'POST', path: `${pathOf(place)}/bulk/get`, body: { keys: names, type: 'text', withMetadata: true } }, undefined, signal), signal)));
    } catch (error) {
      if (!splits(error)) throw error;
      if (names.length === 1) return new Map([[names[0], await readOne(names[0])]]);
      const half = Math.ceil(names.length / 2);
      return new Map([...(await readMany(names.slice(0, half))), ...(await readMany(names.slice(half)))]);
    }
    const found = new Map<string, Value | null>();
    for (const name of names) {
      const entry = values && Object.hasOwn(values, name) ? values[name] : undefined;
      // The sign for a character that could not be read. It may stand for bytes that are no text.
      const clear = entry === null || (typeof entry?.value === 'string' && !entry.value.includes('\ufffd'));
      found.set(name, clear ? entry! : await readOne(name).then((value) => value && { expiration: entry?.expiration, metadata: entry?.metadata, ...value }));
    }
    return found;
  };

  let pairs = 0, gone = 0;
  report({ step: 'save', done: 0 });
  await saveWhole(file, async (partial) => {
    const out = await open(partial, 'wx');
    try {
      await out.writeFile('[');
      for await (const keys of keysOf(client, place, prefix, signal, ask)) {
        for (let i = 0; i < keys.length; i += READ) {
          const some = keys.slice(i, i + READ);
          const values = await readMany(some.map((key) => key.name));
          for (const { name, ...listed } of some) {
            const found = values.get(name);
            if (!found) {
              gone++;
              continue;
            }
            const expiration = found.expiration ?? listed.expiration, metadata = found.metadata ?? listed.metadata;
            const pair: Pair = { key: name, value: found.value, ...(found.base64 && { base64: true }), ...(expiration && { expiration }), ...(metadata !== undefined && metadata !== null && { metadata }) };
            await out.writeFile(`${pairs++ ? ',' : ''}\n${JSON.stringify(pair)}`);
          }
          signal.throwIfAborted();
          report({ done: pairs }, false);
        }
      }
      await out.writeFile('\n]\n');
    } finally {
      await out.close();
    }
  });
  report({ done: pairs, total: pairs });
  return { pairs, gone };
}

/* ---------- Import ---------- */

const isBase64 = (text: string) => text.length % 4 === 0 && /^[A-Za-z0-9+/]*={0,2}$/.test(text);
const short = (key: string) => (key.length > 60 ? `${key.slice(0, 60)}…` : key);

/** Checks one entry of a file. What Cloudflare would refuse is better known before anything is sent. */
export function readPair(text: string, now = Date.now()): { pair: Pair; bytes: number; expired: boolean } {
  let item: Record<string, unknown>;
  try {
    item = JSON.parse(text);
  } catch {
    throw new FileProblem('A pair in this file is not valid JSON.');
  }
  const { key, value } = item;
  // What is empty in a file counts as not given: Cloudflare may refuse it.
  const base64 = item.base64 ?? undefined, expiration = item.expiration ?? undefined, ttl = item.expiration_ttl ?? undefined, metadata = item.metadata ?? undefined;
  if (typeof key !== 'string') throw new FileProblem('A pair in this file has no key, or one that is not text.');
  const wrong = (why: string) => new FileProblem(`“${short(key)}” ${why}`);
  if (!key || key === '.' || key === '..') throw new FileProblem('Keys cannot be empty, “.” or “..”.');
  if (Buffer.byteLength(key) > LIMITS.key) throw wrong('is longer than the 512 bytes that a key can have.');
  if (typeof value !== 'string') throw wrong('has no value, or one that is not text.');
  if (base64 !== undefined && typeof base64 !== 'boolean') throw wrong('has something else than true or false as base64.');
  if (base64 && !isBase64(value)) throw wrong('has a value that is not valid base64.');
  if ((base64 ? Buffer.byteLength(value, 'base64') : Buffer.byteLength(value)) > LIMITS.value) throw wrong('has a value that is larger than 25 MB.');
  if (metadata !== undefined && Buffer.byteLength(JSON.stringify(metadata)) > LIMITS.metadata) throw wrong('has more than 1,024 bytes of metadata.');
  if (expiration !== undefined && !(Number.isInteger(expiration) && (expiration as number) > 0)) throw wrong('has an expiration that is not a time in seconds.');
  if (ttl !== undefined && !(Number.isInteger(ttl) && (ttl as number) >= LIMITS.ttl)) throw wrong('has an expiration_ttl of less than 60 seconds.');
  const pair: Pair = { key, value, ...(base64 && { base64 }), ...(ttl === undefined ? expiration !== undefined && { expiration: expiration as number } : { expiration_ttl: ttl as number }), ...(metadata !== undefined && { metadata }) };
  const bytes = Buffer.byteLength(JSON.stringify(pair)) + 1;
  if (bytes + 2 > LIMITS.request) throw wrong('is larger than the 100 MB that Cloudflare takes at once.');
  // Cloudflare takes no time that is less than a minute away.
  return { pair, bytes, expired: pair.expiration !== undefined && pair.expiration * 1000 < now + LIMITS.ttl * 1000 };
}

export interface KvFile {
  id: string;
  path: string;
  place: DataPlace;
  /** What the file was when the person agreed. */
  size: number;
  changed: number;
  pairs: number;
  /** Keys that are in the namespace already, as far as they were found. */
  existing: Set<string>;
}

const partsOf = (path: string, signal: AbortSignal) => createReadStream(path, { signal, highWaterMark: 1024 * 1024 }) as AsyncIterable<Buffer>;

/** What all names begin with. Listing only that part of a namespace is faster. */
export function commonStart(names: Iterable<string>): string {
  let start: string | undefined;
  for (const name of names) {
    if (start === undefined) start = name;
    let same = 0;
    while (same < start.length && start[same] === name[same]) same++;
    start = start.slice(0, same);
    if (!start) break;
  }
  // Half of a character that takes two places means nothing.
  return (start ?? '').replace(/[\ud800-\udbff]$/, '');
}

/** So few keys are asked for one by one. Otherwise, a part of the namespace is listed, up to so many pages. */
const FEW = 20, MOST_PAGES = 100;

async function lookUp(client: CloudflareClient, place: DataPlace, keys: Set<string>, signal: AbortSignal): Promise<{ existing: Set<string>; unsure: boolean }> {
  const existing = new Set<string>();
  const ask = <T>(work: () => Promise<T>) => work();
  const add = (found: Key[]) => { for (const { name } of found) if (keys.has(name)) existing.add(name); };
  if (keys.size <= FEW) {
    // The list is sorted, so the key itself comes before those that begin like it.
    for (const key of keys) add(await resultOf<Key[]>(client.request({ path: `${pathOf(place)}/keys`, query: { limit: 10, prefix: key } }, undefined, signal), signal) ?? []);
    return { existing, unsure: false };
  }
  let pages = 0;
  for await (const found of keysOf(client, place, commonStart(keys), signal, ask)) {
    add(found);
    if (existing.size === keys.size) break;
    if (++pages === MOST_PAGES && found.length === LIST) return { existing, unsure: true };
  }
  return { existing, unsure: false };
}

/** Reads a chosen file and looks which of its keys exist, without changing anything. */
export async function lookAtPairs(client: CloudflareClient, path: string, place: DataPlace, signal: AbortSignal): Promise<{ plan: KvPlan; file: KvFile }> {
  const { size, mtimeMs } = await stat(path);
  const plan: KvPlan = { id: randomUUID(), file: basename(path), size, pairs: 0, expired: 0, replaces: 0, existing: [], problems: [] };
  const file: KvFile = { id: plan.id, path, place, size, changed: mtimeMs, pairs: 0, existing: new Set() };
  const keys = new Set<string>();
  try {
    for await (const text of objectsIn(partsOf(path, signal), LIMITS.request)) {
      const { pair, expired } = readPair(text);
      if (expired) {
        plan.expired++;
        continue;
      }
      if (keys.has(pair.key)) throw new FileProblem(`“${short(pair.key)}” is in this file more than once, so nobody can tell which value is meant.`);
      if (keys.size === MOST_PAIRS) throw new FileProblem('There are more than 1,000,000 pairs in this file. Split it into several files.');
      keys.add(pair.key);
    }
  } catch (error) {
    if (!(error instanceof FileProblem)) throw error;
    plan.problems.push(error.message);
    return { plan, file };
  }
  plan.pairs = keys.size;
  if (!keys.size) {
    plan.problems.push(plan.expired ? 'Everything in this file has expired already.' : 'There are no pairs in this file.');
    return { plan, file };
  }
  const { existing, unsure } = await lookUp(client, place, keys, signal);
  Object.assign(file, { pairs: keys.size, existing });
  return { plan: { ...plan, replaces: existing.size, existing: [...existing].slice(0, MOST_SHOWN), ...(unsure && { unsure }) }, file };
}

/** Sends the pairs of a file, a batch after the other. What has arrived stays, also if a later batch fails. */
export async function importPairs(job: MoveJob, { path, place, size, changed, existing }: KvFile, keep: boolean): Promise<void> {
  const { client, signal, report, wait } = job;
  const now = await stat(path);
  if (now.size !== size || now.mtimeMs !== changed) throw new Error('The file was changed after you chose it. Nothing was imported. Choose it again.');
  const failed: string[] = [];
  let done = 0;
  const put = (pairs: Pair[]) => {
    /** The pairs may have arrived with a try whose answer is missing. */
    let unsure = false;
    return patiently(job, async () => {
      report({ unsure: true }, false);
      try {
        const answer = await resultOf<{ unsuccessful_keys?: string[] } | null>(client.request({ method: 'PUT', path: `${pathOf(place)}/bulk`, body: pairs }, undefined, signal), signal);
        unsure = false;
        return new Set(answer?.unsuccessful_keys);
      } catch (error) {
        // Only an answer that says no tells that nothing was written.
        unsure ||= signal.aborted || !(error instanceof Refused) || (error.passing && error.status !== 429);
        throw error;
      } finally {
        if (!unsure) report({ unsure: undefined }, false);
      }
    }, TRIES);
  };
  const send = async (pairs: Pair[]) => {
    let left = pairs;
    for (const seconds of [0, 1, 5, 20]) {
      if (seconds) await wait(seconds * 1000, signal);
      const missing = await put(left);
      const rest = left.filter((pair) => missing.has(pair.key));
      done += left.length - rest.length;
      report({ done });
      left = rest;
      if (!left.length) return;
    }
    failed.push(...left.map((pair) => pair.key));
    report({ failed: { count: failed.length, keys: failed.slice(0, MOST_SHOWN) } });
  };

  report({ step: 'send', done });
  let batch: Pair[] = [], bytes = 0;
  for await (const text of objectsIn(partsOf(path, signal), LIMITS.request)) {
    const next = readPair(text);
    if (next.expired || (keep && existing.has(next.pair.key))) continue;
    if (batch.length === SEND.pairs || (batch.length && bytes + next.bytes > SEND.bytes)) {
      await send(batch);
      batch = [];
      bytes = 0;
    }
    batch.push(next.pair);
    bytes += next.bytes;
  }
  if (batch.length) await send(batch);
}
