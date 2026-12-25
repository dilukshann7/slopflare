/** What the pages of D1 and KV say about data on its way to a file and back. */
import type { KvPlan, Move, SqlPlan } from '../../../shared/types';
import { bytes } from './format';
import type { News } from './transfers';

/** A number in full, for what a person has to decide about. */
export const exact = (n: number) => n.toLocaleString('en-US');
export const some = (n: number, noun: string) => `${exact(n)} ${noun}${n === 1 ? '' : 's'}`;

export const isMoving = (m: Pick<Move, 'state'>) => m.state === 'active' || m.state === 'waiting';
const isExport = (m: Pick<Move, 'kind'>) => m.kind.endsWith('export');

/** In percent. Undefined if nobody knows how long it takes. */
export const moveShare = ({ state, step, done, total }: Pick<Move, 'state' | 'step' | 'done' | 'total'>) =>
  state === 'done' ? 100 : step === 'work' || !total ? undefined : Math.min(100, (done / total) * 100);

export function moveText({ kind, state, step, done, total, failed, unsure }: Pick<Move, 'kind' | 'state' | 'step' | 'done' | 'total' | 'failed' | 'unsure'>): string {
  if (state === 'waiting') return 'Interrupted. Trying again soon';
  if (state === 'done' && unsure) return 'Result unknown';
  if (state === 'error') return 'Stopped';
  if (kind === 'd1-export') return step !== 'save' ? 'Cloudflare writes the file' : total ? `${bytes(done)} of ${bytes(total)}` : bytes(done);
  if (kind === 'd1-import') return state === 'done' ? 'Imported' : step === 'work' ? 'Cloudflare runs the statements' : total ? `${bytes(done)} of ${bytes(total)} sent` : 'Starting';
  const word = kind === 'kv-export' ? 'saved' : 'imported';
  return `${total === undefined || (state === 'done' && !failed) ? some(done, 'pair') : `${exact(done)} of ${some(total, 'pair')}`} ${word}`;
}

/** What a notice says at the end. */
export function moveNews(m: Move): News {
  const { kind, state, file, done, place: { name }, unsure, failed, gone } = m;
  const way = isExport(m) ? 'export' : 'import';
  const without = gone ? `. ${some(gone, 'key')} expired or deleted meanwhile ${gone === 1 ? 'is' : 'are'} not in it` : '';
  if (state === 'cancelled' && kind === 'kv-import' && unsure) return { error: `Import cancelled. ${done ? `${some(done, 'pair')} had arrived before and stay. ` : ''}The last pairs that were sent may have arrived in ${name}. Look at its keys.` };
  if (state === 'cancelled') return { ok: way === 'export' ? 'Export cancelled. No file was saved' : done && kind === 'kv-import' ? `Import cancelled. ${some(done, 'pair')} had arrived before and stay in ${name}` : 'Import cancelled. Nothing was imported' };
  if (state === 'error' || unsure || failed) return { error: `The ${way} ${way === 'export' ? 'of' : 'into'} ${name} ${state === 'error' ? 'stopped' : 'has ended with a problem'}. Its page shows why.` };
  return { ok: way === 'export' ? `Saved to ${file}${without}` : kind === 'd1-import' ? `${file} imported into ${name}` : `${some(done, 'pair')} imported into ${name}` };
}

/** What to know about an import that did not end well. */
export function moveAdvice({ kind, state, unsure, fixed, done }: Pick<Move, 'kind' | 'state' | 'unsure' | 'fixed' | 'done'>): string | undefined {
  if (kind === 'd1-import' && unsure) return 'Cloudflare had begun to import, but its last answer is missing. The file may be in the database. Look at the tables before you try again.';
  if (state !== 'error') return undefined;
  if (kind === 'd1-import') return fixed ? 'Cloudflare takes a database back to how it was when an import fails, so you can correct the file and try again.' : 'The database was not changed.';
  if (kind === 'kv-import') {
    const before = done ? `${some(done, 'pair')} had arrived before and stay. ` : '';
    if (unsure) return `${before}The answer to the last request is missing, so its pairs may have arrived. Look at the keys, or import the same file again.`;
    return done ? `${before}You can import the same file again.` : 'Nothing was imported.';
  }
  return 'No file was saved.';
}

/* ---------- Before an import ---------- */

const few = (names: string[]) => (names.length > 5 ? `${names.slice(0, 5).join(', ')} and ${exact(names.length - 5)} more` : names.join(', '));

/** What a person should know about an SQL file before it runs. `tables` are those of the database. */
export function sqlWarnings({ creates, drops, changes, long }: SqlPlan, tables: string[]): string[] {
  const there = new Set(tables.map((t) => t.toLowerCase()));
  const again = creates.filter((t) => there.has(t.toLowerCase())), gone = drops.filter((t) => there.has(t.toLowerCase()));
  // What deletes whole tables is said by name, and not once more as a number.
  const others = changes - drops.length;
  return [
    gone.length > 0 && `It deletes ${gone.length === 1 ? 'a table' : `${exact(gone.length)} tables`} with everything in ${gone.length === 1 ? 'it' : 'them'}: ${few(gone)}.`,
    others > 0 && `${some(others, 'statement')} ${others === 1 ? 'changes or deletes' : 'change or delete'} what may be there already.`,
    again.length > 0 && `It creates ${again.length === 1 ? 'a table that exists' : `${exact(again.length)} tables that exist`} already: ${few(again)}. Then Cloudflare refuses the whole file.`,
    long > 0 && `${some(long, 'statement')} ${long === 1 ? 'is' : 'are'} longer than the 100 kB that Cloudflare allows. Then it refuses the whole file. Split large INSERT statements into smaller ones.`,
  ].filter((s) => s !== false);
}

/** How many pairs an import sends. */
export const pairsSent = ({ pairs, replaces }: Pick<KvPlan, 'pairs' | 'replaces'>, existing: 'replace' | 'keep') => (existing === 'keep' ? pairs - replaces : pairs);
