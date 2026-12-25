import { randomUUID } from 'node:crypto';
import { basename } from 'node:path';
import type { DataPlace, KvPlan, Move, SqlChoice, SqlPlan } from '../shared/types';
import type { CloudflareClient } from './client';
import { exportSql, importSql, lookAtSql, type MoveJob, type SqlFile } from './d1-files';
import { exportPairs, importPairs, lookAtPairs, type KvFile } from './kv-files';
import { because } from './r2-upload';
import { pause, Refused } from './refused';
import type { Send } from './send';

interface MovesOptions {
  client: CloudflareClient;
  send: Send;
  tell: (move: Move) => void;
  /** Tests do not wait. */
  wait?: typeof pause;
}

/** Data of databases and namespaces on its way to a file and back. */
export class Moves {
  private readonly jobs = new Map<string, { move: Move; stop: AbortController }>();
  /** The files that were chosen last. */
  private sql: SqlFile | null = null;
  private pairs: KvFile | null = null;

  constructor(private readonly options: MovesOptions) {}

  async chooseSql(path: string, place: DataPlace, signal: AbortSignal): Promise<SqlPlan> {
    const { plan, file } = await lookAtSql(path, place, signal).catch(explained);
    this.sql = plan.problems.length ? null : file;
    return plan;
  }

  async choosePairs(path: string, place: DataPlace, signal: AbortSignal): Promise<KvPlan> {
    const { plan, file } = await lookAtPairs(this.options.client, path, place, signal).catch(explained);
    this.pairs = plan.problems.length ? null : file;
    return plan;
  }

  exportSql(place: DataPlace, choice: SqlChoice, file: string, signal: AbortSignal) {
    return this.run({ kind: 'd1-export', place, file }, signal, (job) => exportSql(job, place, choice, file));
  }

  async importSql(id: string, blind: boolean, signal: AbortSignal) {
    const { sql } = this;
    if (sql?.id !== id) throw new Error('Choose the file again.');
    this.sql = null;
    return this.run({ kind: 'd1-import', place: sql.place, file: basename(sql.path) }, signal, (job) => importSql(job, sql, blind));
  }

  exportPairs(place: DataPlace, prefix: string, total: number | undefined, file: string, signal: AbortSignal) {
    return this.run({ kind: 'kv-export', place, file, total }, signal, async (job) => {
      const { gone } = await exportPairs(job, place, prefix, file);
      job.report({ gone });
    });
  }

  async importPairs(id: string, keep: boolean, signal: AbortSignal) {
    const { pairs } = this;
    if (pairs?.id !== id) throw new Error('Choose the file again.');
    this.pairs = null;
    return this.run({ kind: 'kv-import', place: pairs.place, file: basename(pairs.path), total: pairs.pairs - (keep ? pairs.existing.size : 0) }, signal, (job) => importPairs(job, pairs, keep));
  }

  /** Does nothing once Cloudflare has begun to import: that goes on without the app. */
  cancel(id: string) {
    const job = this.jobs.get(id);
    if (job && !job.move.fixed) job.stop.abort();
  }

  private async run(first: Pick<Move, 'kind' | 'place' | 'file' | 'total'>, over: AbortSignal, work: (job: MoveJob) => Promise<void>): Promise<Move> {
    const { client, send, tell, wait = pause } = this.options;
    // Cloudflare works on a database for one of them at a time, and an export in the middle of an import would be neither the old nor the new.
    if ([...this.jobs.values()].some(({ move }) => move.place.id === first.place.id)) throw new Error('Another export or import is still running here. Wait until it has ended.');
    const stop = new AbortController(), signal = AbortSignal.any([over, stop.signal]);
    const move: Move = { id: randomUUID(), ...first, state: 'active', done: 0 };
    let told = 0;
    const report: MoveJob['report'] = (change, now = true) => {
      Object.assign(move, change);
      if (!now && Date.now() - told < 150) return;
      told = Date.now();
      tell({ ...move });
    };
    this.jobs.set(move.id, { move, stop });
    report({});
    try {
      await work({ client, send, signal, report, wait });
      report({ state: 'done' });
    } catch (error) {
      if (signal.aborted) report({ state: 'cancelled' });
      else report({ state: 'error', failure: error instanceof Refused ? { status: error.status, errors: error.errors } : { status: 0, errors: [{ message: fromDrive(error) }] } });
    } finally {
      this.jobs.delete(move.id);
    }
    return { ...move };
  }
}

const fromDrive = (error: unknown) => ((error as NodeJS.ErrnoException).code === 'ENOSPC' ? 'The drive is full.' : because(error));
const explained = (error: unknown): never => { throw error instanceof Refused ? error : new Error(fromDrive(error)); };
