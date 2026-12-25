import { createHash, randomUUID } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { readFile, rename, rm, stat } from 'node:fs/promises';
import { basename } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { DataPlace, Move, SqlChoice, SqlPlan } from '../shared/types';
import type { CloudflareClient } from './client';
import { markAsDownloaded } from './files';
import { pause, Refused, resultOf } from './refused';
import type { Send } from './send';
import { signedAddress } from './signed';
import { SqlReader } from './sql-file';

export interface MoveJob {
  client: CloudflareClient;
  send: Send;
  signal: AbortSignal;
  /** Tells how far it is. Small steps may be left out. */
  report: (change: Partial<Move>, now?: boolean) => void;
  wait: typeof pause;
}

/** Seconds between tries after the connection was lost. */
const TRIES = [1, 3, 10, 30];

/** Asks again if the connection was lost. Only for what may happen twice. */
export async function patiently<T>({ report, signal, wait }: Pick<MoveJob, 'report' | 'signal' | 'wait'>, ask: () => Promise<T>, tries = TRIES): Promise<T> {
  for (let n = 0; ; n++) {
    try {
      return await ask();
    } catch (error) {
      signal.throwIfAborted();
      if (!(error instanceof Refused && error.passing) || n === tries.length) throw error;
      report({ state: 'waiting' });
      await wait(tries[n] * 1000, signal);
      report({ state: 'active' });
    }
  }
}

export const lost = (error: unknown) => (error instanceof Refused ? error : new Refused({ status: 0, errors: [{ message: `The connection was lost (${(error as Error).message})` }] }));

/** Writes beside the file first, so that a file with this name is always a complete one. */
export async function saveWhole(file: string, write: (partial: string) => Promise<void>) {
  const partial = `${file}.${randomUUID().slice(0, 8)}.part`;
  try {
    await write(partial);
    await markAsDownloaded(partial);
    await rename(partial, file);
  } catch (error) {
    await rm(partial, { force: true });
    throw error;
  }
}

/** What Cloudflare answers while it works on a database. The published description leaves a part of this out, and Wrangler reads it. */
interface Step {
  success?: boolean;
  status?: string;
  at_bookmark?: string;
  error?: string;
  errors?: string[];
  filename?: string;
  upload_url?: string;
  result?: { filename?: string; signed_url?: string; num_queries?: number; meta?: { rows_written?: number } };
}

const EVERY = 1000;
const pathOf = ({ accountId, id }: DataPlace) => `/accounts/${encodeURIComponent(accountId)}/d1/database/${encodeURIComponent(id)}`;
const troubleOf = (step: Step, otherwise: string) => new Refused({ status: 200, errors: [{ message: step.error || step.errors?.filter(Boolean).join(' ') || otherwise }] });

/* ---------- Export ---------- */

/**
 * Cloudflare writes the file, and has to be asked again and again meanwhile: an export that nobody
 * asks about any more is cancelled. Then the file waits at a signed address.
 */
export async function exportSql(job: MoveJob, place: DataPlace, { tables, contents }: SqlChoice, file: string): Promise<void> {
  const { client, send, signal, report, wait } = job;
  const ask = (current_bookmark?: string) => resultOf<Step>(client.request({
    method: 'POST', path: `${pathOf(place)}/export`,
    body: { output_format: 'polling', dump_options: { ...(tables.length ? { tables } : {}), ...(contents === 'schema' ? { no_data: true } : contents === 'data' ? { no_schema: true } : {}) }, ...(current_bookmark ? { current_bookmark } : {}) },
  }, undefined, signal), signal);

  report({ step: 'work' });
  let step = await ask(), bookmark: string | undefined;
  while (step.success !== false && step.status !== 'complete' && step.status !== 'error') {
    bookmark = step.at_bookmark ?? bookmark;
    if (!bookmark) throw new Error('Cloudflare gave an answer that this app does not understand. Nothing was saved.');
    await wait(EVERY, signal);
    step = await patiently(job, () => ask(bookmark));
  }
  if (step.success === false || step.status === 'error') throw troubleOf(step, 'Cloudflare could not export this database.');

  const url = signedAddress(step.result?.signed_url, client.base);
  report({ step: 'save', done: 0 });
  await saveWhole(file, (partial) => patiently(job, async () => {
    const res = await send({ method: 'GET', url, signal }).catch((error) => { throw lost(error); });
    if (!res.ok) throw new Refused({ status: res.status, errors: [{ message: `Cloudflare has written the file but did not hand it out (HTTP ${res.status}).` }] });
    const total = (!res.headers.has('content-encoding') && Number(res.headers.get('content-length'))) || undefined;
    let done = 0;
    report({ done, total });
    const body = async function* () {
      try {
        for await (const part of res.body ? Readable.fromWeb(res.body as never) : []) {
          yield part as Buffer;
          report({ done: (done += (part as Buffer).length) }, false);
        }
      } catch (error) {
        throw lost(error);
      }
      if (total !== undefined && done !== total) throw lost(new Error('the file is not complete'));
    };
    await pipeline(body, createWriteStream(partial), { signal });
    report({ done, total: done });
  }));
}

/* ---------- Import ---------- */

/** The file goes to Cloudflare as a whole and with its length, so it has to fit into memory. Wrangler sends up to 5 GiB. */
const LARGEST = 300 * 1000 * 1000;

export interface SqlFile {
  id: string;
  path: string;
  place: DataPlace;
  /** What the file was when the person agreed. */
  hash: string;
}

/** Reads a chosen file, without sending anything. */
export async function lookAtSql(path: string, place: DataPlace, signal: AbortSignal): Promise<{ plan: SqlPlan; file: SqlFile }> {
  const { size } = await stat(path);
  const plan: SqlPlan = { id: randomUUID(), file: basename(path), size, statements: 0, creates: [], drops: [], changes: 0, long: 0, problems: [] };
  const made = (hash: string) => ({ plan, file: { id: plan.id, path, place, hash } });
  if (size > LARGEST) {
    plan.problems.push('This file is larger than 300 MB, which is more than this app sends. Split it into several files, or import it with Wrangler, which takes up to 5 GiB.');
    return made('');
  }
  const hash = createHash('md5'), reader = new SqlReader(), decoder = new TextDecoder('utf-8', { fatal: true });
  let first = true;
  try {
    for await (const part of createReadStream(path, { signal, highWaterMark: 1024 * 1024 }) as AsyncIterable<Buffer>) {
      if (first && part.subarray(0, 15).toString('latin1') === 'SQLite format 3') {
        plan.problems.push('This is a SQLite database and not an SQL file. Turn it into one first with “sqlite3 file.db .dump”.');
        return made('');
      }
      first = false;
      hash.update(part);
      reader.read(decoder.decode(part, { stream: true }));
    }
    reader.read(decoder.decode());
  } catch (error) {
    if (!(error instanceof TypeError)) throw error;
    plan.problems.push('This file is not UTF-8 text. Save it as UTF-8 and choose it again.');
    return made('');
  }
  reader.end();
  const { statements, changes, long } = reader;
  // All of the names: they are counted, and compared with the tables of the database.
  Object.assign(plan, { statements, changes, long, creates: [...reader.creates], drops: [...reader.drops] });
  if (!statements) plan.problems.push('There is no SQL statement in this file.');
  if (reader.transaction) plan.problems.push('This file begins or ends a transaction itself, which Cloudflare refuses. Remove the lines BEGIN TRANSACTION and COMMIT, and choose it again.');
  if (reader.reserved) plan.problems.push('This file creates the table _cf_KV, which Cloudflare keeps for itself. Remove that statement and choose the file again.');
  return made(hash.digest('hex'));
}

/** The moment that Time Travel can go back to. */
const bookmarkOf = async (client: CloudflareClient, place: DataPlace, signal: AbortSignal) =>
  (await resultOf<{ bookmark?: string }>(client.request({ path: `${pathOf(place)}/time_travel/bookmark` }, undefined, signal), signal)).bookmark;

/** `blind`: the person agreed that there is no way back. */
export async function importSql(job: MoveJob, { path, place, hash }: SqlFile, blind: boolean): Promise<void> {
  const { client, send, signal, report, wait } = job;
  const etag = hash;
  const ask = (body: object, cancel?: AbortSignal) => resultOf<Step>(client.request({ method: 'POST', path: `${pathOf(place)}/import`, body }, undefined, cancel), cancel);
  const mark = async () => {
    const bookmark = blind ? undefined : await patiently(job, () => bookmarkOf(client, place, signal));
    if (!blind && !bookmark) throw new Error('Cloudflare gave no bookmark of the database, so there would be no way back. Nothing was imported.');
    report({ bookmark });
  };
  /** From here on, Cloudflare works on the database whatever happens here. */
  const begin = async (body: object) => {
    signal.throwIfAborted();
    report({ step: 'work', fixed: true });
    try {
      return await ask(body);
    } catch (error) {
      if (error instanceof Refused && error.passing && error.status !== 429) report({ unsure: true });
      throw error;
    }
  };

  report({ step: 'send', done: 0 });
  const data = await readFile(path, { signal });
  if (createHash('md5').update(data).digest('hex') !== etag) throw new Error('The file was changed after you chose it. Nothing was imported. Choose it again.');
  await mark();
  // If Cloudflare has this file from an earlier try, this starts the import already.
  let step = await begin({ action: 'init', etag });
  if (step.upload_url) {
    report({ step: 'send', fixed: false, total: data.length });
    const url = signedAddress(step.upload_url, client.base), { filename } = step;
    await patiently(job, async () => {
      const res = await send({ method: 'PUT', url, body: data, signal, onSent: (done) => report({ done }, false) }).catch((error) => { throw lost(error); });
      if (res.status !== 200) throw new Refused({ status: res.status, errors: [{ message: `Cloudflare did not take the file (HTTP ${res.status}). Nothing was imported.` }] });
      if (res.headers.get('etag')?.replace(/^"|"$/g, '') !== etag) throw new Refused({ status: 0, errors: [{ message: 'The file did not arrive as it is on this computer. Nothing was imported.' }] });
    });
    report({ done: data.length });
    // Sending may have taken a while.
    await mark();
    step = await begin({ action: 'ingest', etag, filename });
  }
  for (let bookmark = step.at_bookmark; step.status !== 'complete'; ) {
    // Only an import that has ended is not going on. This does not tell how it went.
    if (step.error === 'Not currently importing anything.') return report({ unsure: true });
    if (step.success === false || step.status === 'error') throw troubleOf(step, 'Cloudflare could not import this file.');
    bookmark = step.at_bookmark ?? bookmark;
    try {
      signal.throwIfAborted();
      if (!bookmark) throw new Error('Cloudflare gave an answer that this app does not understand.');
      await wait(EVERY, signal);
      step = await patiently(job, () => ask({ action: 'poll', current_bookmark: bookmark }, signal));
    } catch (error) {
      report({ unsure: true });
      throw error;
    }
  }
  report({ written: step.result?.meta?.rows_written, statements: step.result?.num_queries });
}
