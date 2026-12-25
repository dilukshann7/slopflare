import { describe, expect, it } from 'vitest';
import { moveAdvice, moveNews, moveShare, moveText, pairsSent, sqlWarnings } from '../../src/renderer/src/lib/moves';
import { whenDisconnected } from '../../src/renderer/src/lib/uploads';
import type { Move, SqlPlan } from '../../src/shared/types';

const move = (more: Partial<Move>): Move => ({ id: '1', kind: 'kv-export', place: { accountId: 'a', id: 'n', name: 'sessions' }, file: 'C:\\Files\\sessions.json', state: 'active', done: 0, ...more });

it('says how far it is', () => {
  expect(moveText(move({ done: 1200, total: 5000 }))).toBe('1,200 of 5,000 pairs saved');
  expect(moveText(move({ done: 1 }))).toBe('1 pair saved');
  expect(moveText(move({ kind: 'd1-export', step: 'work' }))).toBe('Cloudflare writes the file');
  expect(moveText(move({ kind: 'd1-export', step: 'save', done: 500, total: 2000 }))).toBe('500 B of 2 kB');
  expect(moveText(move({ kind: 'd1-import', step: 'work', fixed: true }))).toBe('Cloudflare runs the statements');
  expect(moveText(move({ kind: 'kv-import', state: 'done', done: 9, total: 10, failed: { count: 1, keys: ['a'] } }))).toBe('9 of 10 pairs imported');
  expect(moveText(move({ kind: 'd1-import', state: 'done', unsure: true }))).toBe('Result unknown');
  expect(moveShare(move({ step: 'work', total: 5 }))).toBeUndefined();
  expect(moveShare(move({ step: 'save', done: 1, total: 4 }))).toBe(25);
});

describe('at the end', () => {
  it('names the file, or that there is none', () => {
    expect(moveNews(move({ state: 'done' }))).toEqual({ ok: 'Saved to C:\\Files\\sessions.json' });
    expect(moveNews(move({ state: 'done', gone: 2 })).ok).toContain('. 2 keys expired or deleted meanwhile are not in it');
    expect(moveNews(move({ state: 'cancelled', done: 100 }))).toEqual({ ok: 'Export cancelled. No file was saved' });
    expect(moveNews(move({ kind: 'kv-import', state: 'cancelled', done: 1000 })).ok).toContain('1,000 pairs had arrived before');
    expect(moveNews(move({ kind: 'kv-import', state: 'done', done: 3 })).ok).toBe('3 pairs imported into sessions');
  });
  it('never calls something done that may not be', () => {
    for (const bad of [{ unsure: true }, { failed: { count: 1, keys: ['a'] } }]) expect(moveNews(move({ kind: 'kv-import', state: 'done', ...bad }))).toEqual({ error: 'The import into sessions has ended with a problem. Its page shows why.' });
    expect(moveNews(move({ state: 'error' })).ok).toBeUndefined();
  });
  it('never says that nothing was imported if nobody knows', () => {
    const kv = { kind: 'kv-import', state: 'cancelled' } as const;
    expect(moveNews(move(kv))).toEqual({ ok: 'Import cancelled. Nothing was imported' });
    expect(moveNews(move({ ...kv, unsure: true }))).toEqual({ error: 'Import cancelled. The last pairs that were sent may have arrived in sessions. Look at its keys.' });
    expect(moveNews(move({ ...kv, unsure: true, done: 1000 }))).toEqual({ error: 'Import cancelled. 1,000 pairs had arrived before and stay. The last pairs that were sent may have arrived in sessions. Look at its keys.' });
    expect(moveAdvice({ kind: 'kv-import', state: 'error', done: 0 })).toBe('Nothing was imported.');
    expect(moveAdvice({ kind: 'kv-import', state: 'error', done: 0, unsure: true })).toBe('The answer to the last request is missing, so its pairs may have arrived. Look at the keys, or import the same file again.');
    expect(moveAdvice({ kind: 'kv-import', state: 'error', done: 5, unsure: true })).toContain('5 pairs had arrived before and stay. The answer');
    // While it runs, the answer is always missing.
    expect(moveAdvice({ kind: 'kv-import', state: 'active', done: 0, unsure: true })).toBeUndefined();
  });
  it('says what is left behind', () => {
    const d1 = { kind: 'd1-import', state: 'error', done: 0 } as const;
    expect(moveAdvice(d1)).toBe('The database was not changed.');
    expect(moveAdvice({ ...d1, fixed: true })).toContain('back to how it was');
    expect(moveAdvice({ ...d1, fixed: true, unsure: true })).toContain('may be in the database');
    expect(moveAdvice({ kind: 'kv-import', state: 'error', done: 5 })).toContain('5 pairs had arrived');
    expect(moveAdvice({ kind: 'kv-export', state: 'done', done: 5 })).toBeUndefined();
  });
});

describe('an SQL file', () => {
  const plan = (more: Partial<SqlPlan>): SqlPlan => ({ id: '1', file: 'a.sql', size: 1, statements: 9, creates: [], drops: [], changes: 0, long: 0, problems: [], ...more });
  it('warns about tables that are there', () => {
    expect(sqlWarnings(plan({ creates: ['Users', 'new'] }), ['users', 'orders'])).toEqual(['It creates a table that exists already: Users. Then Cloudflare refuses the whole file.']);
    expect(sqlWarnings(plan({ drops: ['orders', 'gone'], changes: 5 }), ['orders'])).toEqual(['It deletes a table with everything in it: orders.', '3 statements change or delete what may be there already.']);
    expect(sqlWarnings(plan({ creates: ['new'] }), ['users'])).toEqual([]);
  });
});

it('counts what an import sends', () => {
  expect(pairsSent({ pairs: 10, replaces: 4 }, 'keep')).toBe(6);
  expect(pairsSent({ pairs: 10, replaces: 4 }, 'replace')).toBe(10);
});

it('warns before another login stops an import', () => {
  expect(whenDisconnected({ uploads: 0, publishing: 0, downloads: 0, imports: 1 })).toContain('An import is still running.');
});
