import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Updates, type Updater } from '../../src/main/updates';
import type { UpdateState } from '../../src/shared/types';

let folder: string, file: string;
beforeEach(() => { folder = mkdtempSync(join(tmpdir(), 'slopflare-updates-')); file = join(folder, 'updates.json'); });
afterEach(() => { vi.useRealTimers(); rmSync(folder, { recursive: true, force: true }); });

/** An updater that finds this version, or nothing, or fails. */
function fake(found: string | Error | undefined, file_: Error | undefined = undefined) {
  const listeners: Record<string, (value: never) => void> = {};
  const updater = {
    autoDownload: true, autoInstallOnAppQuit: true, disableWebInstaller: false, requestHeaders: null, logger: console, found,
    on: (event: string, listener: (value: never) => void) => { listeners[event] = listener; },
    checkForUpdates: vi.fn(async () => {
      if (updater.found instanceof Error) throw updater.found;
      return { isUpdateAvailable: !!updater.found, updateInfo: { version: updater.found ?? '0.3.0' } };
    }),
    downloadUpdate: vi.fn(async () => { listeners['download-progress']({ percent: 41.7 } as never); if (file_) throw file_; }),
    quitAndInstall: vi.fn(),
  };
  const told: UpdateState[] = [];
  return { updater, told, listeners, updates: new Updates(updater as unknown as Updater, '0.3.0', file, (s) => told.push(s)) };
}

describe('updates', () => {
  it('are only downloaded and installed when the user says so', async () => {
    const { updater, updates, told } = fake('0.4.0');
    expect(updater).toMatchObject({ autoDownload: false, autoInstallOnAppQuit: false, disableWebInstaller: true, requestHeaders: { 'x-user-staging-id': 'none' } });
    await updates.download();
    updates.install();
    expect(await updates.check()).toEqual({ version: '0.3.0', supported: true, auto: true, step: 'available', next: '0.4.0' });
    updates.install();
    expect([updater.downloadUpdate.mock.calls.length, updater.quitAndInstall.mock.calls.length]).toEqual([0, 0]);
    expect(await updates.download()).toMatchObject({ step: 'ready', next: '0.4.0' });
    expect(told.map((s) => [s.step, s.percent])).toEqual([['checking', undefined], ['available', undefined], ['downloading', 0], ['downloading', 41], ['ready', undefined]]);
    // Another check must not lose what is downloaded.
    await updates.check();
    expect(updater.checkForUpdates).toHaveBeenCalledOnce();
    updates.install();
    expect(updater.quitAndInstall).toHaveBeenCalledExactlyOnceWith(true, true);
  });
  it('say that there is none, or why nobody knows', async () => {
    expect(await fake(undefined).updates.check()).toMatchObject({ step: 'current', next: undefined });
    const { updates, updater } = fake(new Error('net::ERR_INTERNET_DISCONNECTED'));
    expect(await updates.check()).toMatchObject({ step: 'idle', error: 'Slopflare could not look for a new version. GitHub could not be reached.' });
    updater.found = new Error(`Cannot find latest.yml\nHeaders: ${'x'.repeat(5000)}`);
    expect((await updates.check()).error).toBe('Slopflare could not look for a new version. Cannot find latest.yml');
    updater.found = '0.4.0';
    expect(await updates.check()).toMatchObject({ step: 'available', error: undefined });
  });
  it('can be downloaded again after an error', async () => {
    const { updates } = fake('0.4.0', Object.assign(new Error('sha512 checksum mismatch, expected a, got b'), { code: 'ERR_CHECKSUM_MISMATCH' }));
    await updates.check();
    expect(await updates.download()).toMatchObject({ step: 'available', percent: undefined, error: 'The new version could not be downloaded, so nothing was changed. The file is not the one that was published.' });
  });
  it('are looked for after the start and twice a day, unless that is turned off', async () => {
    vi.useFakeTimers();
    const { updates, updater, told } = fake(new Error('offline'));
    updates.start();
    await vi.advanceTimersByTimeAsync(11_000);
    expect(updater.checkForUpdates).toHaveBeenCalledOnce();
    // Nobody asked, so nobody is told that it did not work.
    expect(told).toEqual([]);
    updater.found = '0.4.0';
    await vi.advanceTimersByTimeAsync(12 * 60 * 60 * 1000);
    expect(told).toEqual([expect.objectContaining({ step: 'available', next: '0.4.0' })]);
    expect(updates.setAuto(false).auto).toBe(false);
    await vi.advanceTimersByTimeAsync(48 * 60 * 60 * 1000);
    expect(updater.checkForUpdates).toHaveBeenCalledTimes(2);
    updates.stop();
    expect(fake(undefined).updates.state.auto).toBe(false);
  });
  it('do not end the app with an error that nobody handles', () => expect(() => fake(undefined).listeners.error(new Error('x') as never)).not.toThrow());
  it('do nothing in a copy that was not installed', async () => {
    const updates = new Updates(undefined, '0.3.0', file, () => { throw new Error('told'); });
    updates.start();
    expect(await updates.check()).toEqual({ version: '0.3.0', supported: false, auto: true, step: 'idle' });
    await updates.download();
    updates.install();
  });
});
