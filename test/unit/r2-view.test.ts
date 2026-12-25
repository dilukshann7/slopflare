import { describe, expect, it } from 'vitest';
import type { BucketFiles, Download, DownloadPlan, Upload } from '../../src/shared/types';
import { ageText, deletesMore, hasCatalog, maintenanceChange, maintenanceForm, maintenanceProblem } from '../../src/renderer/src/lib/catalog';
import { downloadNews, downloadText, keep, plain, sends, uploadNews } from '../../src/renderer/src/lib/transfers';
import { canCancel, isRunning, progressText, share } from '../../src/renderer/src/lib/uploads';
import { closeQuestion } from '../../src/main/uploads';

const r2 = (change: Partial<BucketFiles> = {}): BucketFiles => ({ bucket: 'media', jurisdiction: 'default', files: 3, done: 3, problems: [], failed: 0, ...change });
const upload = (change: Partial<Upload>): Upload => ({ id: '1', kind: 'r2', accountId: 'a', name: 'album', state: 'active', sent: 0, total: 0, r2: r2({ done: 0 }), ...change });

describe('files on their way', () => {
  it('say how far they are', () => {
    expect([
      upload({}), upload({ sent: 1_500_000, total: 3_000_000, r2: r2({ done: 1 }) }), upload({ sent: 1_500_000, total: 3_000_000, r2: r2({ files: 1, done: 0 }) }), upload({ r2: r2({ files: 1, done: 0 }) }),
      upload({ state: 'paused' }), upload({ state: 'queued' }), upload({ state: 'waiting' }), upload({ state: 'done' }),
    ].map(progressText)).toEqual(['0 of 3 files', '1 of 3 files, 1.5 MB of 3 MB', '1.5 MB of 3 MB', 'Starting', 'Paused', 'Waiting for its turn', 'Interrupted. Trying again soon', 'Done']);
    const down = (change: Partial<Download>): Download => ({ id: '1', accountId: 'a', r2: r2({ done: 2 }), folder: 'D:\\Saved', state: 'active', saved: 10, total: 20, ...change });
    expect([down({}), down({ state: 'waiting' }), down({ state: 'error' })].map(downloadText)).toEqual(['2 of 3 files, 10 B of 20 B', 'Interrupted. Trying again soon', '2 of 3 files saved']);
    // A file that was unpacked on the way is saved, but not as it is in the bucket.
    expect([down({ state: 'done', r2: r2() }), down({ state: 'done', r2: r2({ files: 1, done: 0, failed: 1 }) }), down({ state: 'error', r2: r2({ done: 1, failed: 1 }) })].map(downloadText)).toEqual(['3 files saved', '0 of 1 file saved unchanged', '1 of 3 files saved unchanged']);
  });

  it('can still be cancelled while they are paused', () => {
    const paused = upload({ state: 'paused', sent: 1, total: 4 });
    expect([isRunning(paused), canCancel(paused), share(paused)]).toEqual([true, true, 25]);
  });

  it('tell at the end what became of them', () => {
    const end = (state: Upload['state'], change: Partial<BucketFiles> = {}, leftover?: boolean) => uploadNews({ state, leftover, r2: r2(change) });
    expect(end('done', { files: 1, done: 1 })).toEqual({ ok: 'File uploaded', error: undefined });
    expect(end('done', { done: 1200 })).toEqual({ ok: '1,200 files uploaded', error: undefined });
    expect(end('done', { done: 2, failed: 1 })).toEqual({ ok: '2 files uploaded', error: "1 file could not be uploaded to media. The bucket's page shows why." });
    expect(end('done', { done: 0, failed: 3 }).ok).toBeUndefined();
    expect(end('error', { done: 2 })).toEqual({ error: "The upload to media stopped. The bucket's page shows why." });
    expect(end('cancelled', { done: 0 })).toEqual({});
    expect(end('cancelled', { done: 1 }).ok).toBe('Upload cancelled. 1 file had arrived before and stays in media');
    expect(end('cancelled', { done: 0 }, true).error).toContain('under unfinished uploads');
    const saved = (state: Download['state'], change: Partial<BucketFiles> = {}) => downloadNews({ state, folder: 'D:\\Saved', r2: r2(change) });
    expect(saved('done', { files: 1, done: 1 }).ok).toBe('File saved to D:\\Saved');
    expect(saved('done', { done: 2, failed: 1 })).toEqual({ ok: '2 files saved to D:\\Saved', error: "1 file could not be saved as it is in media. The bucket's page shows why." });
    expect(saved('done', { done: 0, failed: 3 })).toEqual({ ok: undefined, error: "3 files could not be saved as they are in media. The bucket's page shows why." });
    expect(saved('done', { files: 0, done: 0 }).ok).toBe('Empty folder saved to D:\\Saved');
    expect(saved('cancelled', { done: 0 })).toEqual({});
    expect(saved('error').error).toContain('stopped');
  });

  it('are kept while another page is open, until they are cancelled or hidden', () => {
    let tell!: (item: { id: string; state: string }) => void;
    const list = keep<{ id: string; state: string }>((cb) => { tell = cb; });
    for (const id of ['1', '2', '3']) tell({ id, state: 'active' });
    tell({ id: '2', state: 'cancelled' });
    tell({ id: '1', state: 'error' });
    expect(list.now()).toEqual([{ id: '1', state: 'error' }, { id: '3', state: 'active' }]);
    list.hide(['1']);
    expect(list.now().map((i) => i.id)).toEqual(['3']);
    tell({ id: '1', state: 'done' });
    expect(list.now().map((i) => i.id)).toEqual(['3']);
  });
});

describe('before files are on their way', () => {
  const plan = (change: Partial<DownloadPlan> = {}): DownloadPlan => ({ id: 'x', folder: 'D:\\Saved', files: 2, bytes: 100, free: 1000, renamed: 0, names: [], problems: [], notes: [], ...change });
  it('nothing is asked if there is nothing to know', () => {
    expect([plan(), plan({ free: undefined }), plan({ free: 99 }), plan({ renamed: 1 }), plan({ notes: ['x'] }), plan({ problems: ['x'] })].map(plain)).toEqual([true, true, false, false, false, false]);
  });
  it('the number of files follows from what happens to those that are there', () => {
    expect([sends({ files: 5, replaces: 2 }, 'keep'), sends({ files: 5, replaces: 2 }, 'replace')]).toEqual([3, 5]);
  });
});

it('asks before the app closes while files are saved', () => {
  expect(closeQuestion({ running: 0, publishing: 0, saving: 1 }).message).toBe('Files are still being saved.');
  expect(closeQuestion({ running: 1, publishing: 0, saving: 1 }).message).toBe('An upload is still running.');
});

describe('the data catalog', () => {
  const answer = { compaction: { state: 'enabled', target_size_mb: '256' }, snapshot_expiration: { state: 'disabled', max_snapshot_age: '48h', min_snapshots_to_keep: 5 } };
  const now = maintenanceForm(answer);

  it('exists only where Cloudflare offers it', () => {
    expect(['default', 'fedramp', 'eu', 'us', 'fedramp-high'].map(hasCatalog)).toEqual([true, true, false, false, false]);
  });
  it('is shown as Cloudflare answers', () => {
    expect(now).toEqual({ compact: true, size: '256', expire: false, age: '48', unit: 'h', least: '5' });
    expect(maintenanceForm({})).toEqual({ compact: false, size: '128', expire: false, age: '7', unit: 'd', least: '100' });
    expect(['7d', '1h', '2880m', '1s', 'soon'].map(ageText)).toEqual(['7 days', '1 hour', '2,880 minutes', '1 second', 'soon']);
  });
  it('sends only what is different, with all of its values', () => {
    expect(maintenanceChange(now, now)).toBeNull();
    expect(maintenanceChange(now, { ...now, size: '64' })).toEqual({ compaction: { state: 'enabled', target_size_mb: '64' } });
    expect(maintenanceChange(now, { ...now, expire: true, age: '030', unit: 'd' })).toEqual({ snapshot_expiration: { state: 'enabled', max_snapshot_age: '30d', min_snapshots_to_keep: 5 } });
    // Nobody sees the values of something that is off.
    expect(maintenanceChange(now, { ...now, age: 'x', least: '' })).toBeNull();
    expect(maintenanceChange(now, { ...now, compact: false, size: '64' })).toEqual({ compaction: { state: 'disabled', target_size_mb: '256' } });
    const on = { ...now, expire: true };
    expect(maintenanceChange(on, { ...on, expire: false, age: '' })).toEqual({ snapshot_expiration: { state: 'disabled', max_snapshot_age: '48h', min_snapshots_to_keep: 5 } });
  });
  it('checks numbers, but only those that count', () => {
    const on = { ...now, expire: true };
    expect([on, { ...on, age: '0' }, { ...on, age: '1.5' }, { ...on, age: '' }, { ...on, least: '0' }, { ...now, age: '' }].map((f) => maintenanceProblem(f)?.slice(0, 7) ?? null)).toEqual([null, 'The age', 'The age', 'The age', 'At leas', null]);
  });
  it('asks before more snapshots than now are deleted', () => {
    const on = { ...now, expire: true };
    expect([deletesMore(now, on), deletesMore(on, on), deletesMore(on, { ...on, age: '1', unit: 'd' }), deletesMore(on, { ...on, age: '3', unit: 'd' }), deletesMore(on, { ...on, least: '4' }), deletesMore(on, now)]).toEqual([true, false, true, false, true, false]);
  });
});
