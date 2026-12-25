import { EventEmitter } from 'node:events';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AuthResult, AuthStatus, ChosenFile, Running } from '../../src/shared/types';

/** The real main process, with a Windows that only writes down what it is asked for. */
const os = vi.hoisted(() => ({
  app: null as unknown as import('node:events').EventEmitter & { quit: () => void; relaunch: import('vitest').Mock; exit: import('vitest').Mock },
  updater: null as unknown as import('node:events').EventEmitter & { quitAndInstall: import('vitest').Mock },
  windows: [] as FakeWindow[],
  handlers: new Map<string, (event: unknown, ...args: unknown[]) => unknown>(),
  asked: 0, answer: 1, chosen: '',
  fetch: null as unknown as (url: string, init: RequestInit) => Promise<Response>,
  request: null as unknown as () => unknown,
  locked: 0,
}));

interface FakeWindow extends EventEmitter {
  webContents: EventEmitter & { crashed: boolean };
  loaded: number;
  close(): void;
  isVisible(): boolean;
}

vi.mock('electron', async () => {
  const { EventEmitter: Events } = await import('node:events');
  class BrowserWindow extends Events {
    loaded = 0;
    visible = true;
    gone = false;
    webContents = Object.assign(new Events(), {
      crashed: false, isCrashed: () => this.webContents.crashed, send() {}, setWindowOpenHandler() {},
      navigationHistory: { clear() {} }, session: { setPermissionRequestHandler() {} },
    });
    constructor() { super(); os.windows.push(this as unknown as FakeWindow); }
    async loadURL() { this.loaded++; this.webContents.crashed = false; }
    getNormalBounds() { return { width: 1320, height: 860 }; }
    isMaximized() { return false; }
    isMinimized() { return false; }
    isVisible() { return this.visible; }
    isDestroyed() { return this.gone; }
    show() { this.visible = true; }
    hide() { this.visible = false; }
    focus() {}
    /** As in Electron: the page may hold on to the window, unless that is prevented. */
    close() {
      let stays = false;
      this.emit('close', { preventDefault: () => { stays = true; } });
      if (stays) return;
      this.gone = true;
      this.emit('closed');
    }
  }
  return {
    get app() { return os.app; },
    BrowserWindow,
    ipcMain: { handle: (channel: string, fn: never) => { os.handlers.set(channel, fn); } },
    net: { fetch: (url: string, init: RequestInit) => os.fetch(url, init), request: () => os.request(), isOnline: () => true },
    dialog: { showMessageBoxSync: () => { os.asked++; return os.answer; }, showOpenDialog: async () => ({ canceled: false, filePaths: [os.chosen] }) },
    safeStorage: { isEncryptionAvailable: () => true, encryptString: (text: string) => Buffer.from(text).reverse(), decryptString: (data: Buffer) => Buffer.from(data).reverse().toString() },
    Tray: class { setToolTip() {} on() {} setContextMenu() {} destroy() {} },
    Menu: { buildFromTemplate: () => ({}) },
    nativeImage: { createFromDataURL: () => ({ resize: () => ({}) }) },
    screen: { getPrimaryDisplay: () => ({ scaleFactor: 1 }) },
    clipboard: {}, ClipboardItem: class {}, shell: {}, Notification: class {},
  };
});
vi.mock('electron-updater', () => ({ default: { get autoUpdater() { return os.updater; } } }));
vi.mock('node:fs/promises', async (original) => {
  const real = await original<typeof import('node:fs/promises')>();
  return { ...real, readFile: async (path: string, ...more: never[]) => {
    if (String(path).endsWith('credentials.bin') && os.locked-- > 0) throw Object.assign(new Error('EBUSY: locked'), { code: 'EBUSY' });
    return real.readFile(path, ...more);
  } };
});

const page = pathToFileURL(join(import.meta.dirname, '../../src/renderer/index.html')).href;
const TOKEN = 'made-up-token-for-the-tests-aaaa', OTHER = 'made-up-token-for-the-tests-bbbb';
let folder: string;

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), 'slopflare-window-'));
  Object.assign(os, { windows: [], handlers: new Map(), asked: 0, answer: 1, chosen: join(folder, 'adapter_config.json'), locked: 0 });
  os.fetch = async () => new Response(JSON.stringify({ success: true, errors: [], result: { status: 'active' } }), { headers: { 'content-type': 'application/json' } });
  os.app = Object.assign(new EventEmitter(), {
    isPackaged: false, getPath: () => folder, getVersion: () => '0.4.0', requestSingleInstanceLock: () => true, setAppUserModelId() {}, whenReady: async () => {},
    relaunch: vi.fn(), exit: vi.fn(),
    /** Closes the windows, and ends the app if they let it. */
    quit: vi.fn(() => {
      os.app.emit('before-quit');
      for (const window of os.windows) if (!(window as unknown as { gone: boolean }).gone) window.close();
      if (os.windows.every((window) => (window as unknown as { gone: boolean }).gone)) os.app.emit('will-quit', { preventDefault() {} });
    }),
  });
  os.updater = Object.assign(new EventEmitter(), { checkForUpdates: async () => ({ isUpdateAvailable: true, updateInfo: { version: '9.0.0' } }), downloadUpdate: async () => {}, quitAndInstall: vi.fn() });
  vi.stubEnv('SLOPFLARE_API_BASE', 'http://127.0.0.1:9/client/v4');
  vi.stubEnv('SLOPFLARE_UPDATE_CONFIG', join(folder, 'app-update.yml'));
});
afterEach(async () => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  // The timers of the updates and of the watch end with the app.
  os.app.emit('will-quit', { preventDefault() {} });
  await vi.waitFor(() => expect(os.app.exit).toHaveBeenCalled());
  rmSync(folder, { recursive: true, force: true });
});

const invoke = async <T>(channel: string, ...args: unknown[]) => (await os.handlers.get(channel)!({ senderFrame: { url: page } }, ...args)) as T;
async function start(saved?: object, tray = false) {
  if (saved) writeFileSync(join(folder, 'credentials.bin'), Buffer.from(JSON.stringify(saved)).reverse());
  if (tray) writeFileSync(join(folder, 'background.json'), JSON.stringify({ tray: true }));
  vi.resetModules();
  await import('../../src/main/index');
  await vi.waitFor(() => expect(os.windows).toHaveLength(1));
  return os.windows[0];
}
const again = () => os.app.emit('second-instance', {}, ['Slopflare.exe']);
/** Whether the page can hold on to the window with unsaved text. */
const pageCanHold = (window: FakeWindow) => { const prevent = vi.fn(); window.webContents.emit('will-prevent-unload', { preventDefault: prevent }); return !prevent.mock.calls.length; };
/** Starts an upload that Cloudflare does not answer. */
async function upload() {
  writeFileSync(os.chosen, '{"r":8}');
  const req = Object.assign(new EventEmitter(), { setHeader() {}, end: vi.fn(), abort: vi.fn() });
  os.request = () => req;
  const [session] = await invoke<[string, AuthStatus]>('auth:status');
  const { id } = await invoke<ChosenFile>('uploads:choose-file', session, ['json']);
  const sent = invoke<{ ok: boolean }>('uploads:file', session, id, `/accounts/${'a'.repeat(32)}/ai/finetunes/182bd5e5-6e1a-4fe4-a799-aa6d9a6ab26e/finetune-assets`);
  await vi.waitFor(() => expect(req.end).toHaveBeenCalled());
  return { req, sent };
}

describe('the window', () => {
  it('gets its page back after a crash, also when it was in the tray', async () => {
    const window = await start(undefined, true);
    window.close();
    again();
    expect([window.isVisible(), window.loaded]).toEqual([true, 1]);
    window.webContents.crashed = true;
    window.close();
    expect(window.isVisible()).toBe(false);
    again();
    expect([window.isVisible(), window.loaded, window.webContents.crashed, os.windows.length]).toEqual([true, 2, false, 1]);
  });
  it('does not close over the upload of a single file without a question', async () => {
    const window = await start({ token: TOKEN });
    const { req, sent } = await upload();
    expect(await invoke<Running>('auth:running')).toMatchObject({ uploads: 1 });
    window.close();
    expect([os.asked, req.abort.mock.calls.length]).toEqual([1, 0]);
    expect(await invoke('updates:install')).toBe(false);
    os.answer = 0;
    window.close();
    os.app.emit('will-quit', { preventDefault() {} });
    expect(await sent).toMatchObject({ ok: false });
    expect(req.abort).toHaveBeenCalled();
  });
});

describe('starting the app again while it ends', () => {
  const args = process.argv;
  afterEach(() => { process.argv = args; });
  it('starts it once more afterwards, with a window', async () => {
    const window = await start();
    process.argv = ['Slopflare.exe', 'app', '--in-tray'];
    window.close();
    os.app.quit();
    os.app.emit('second-instance', {}, ['Slopflare.exe', '--in-tray']);
    expect(os.app.relaunch).not.toHaveBeenCalled();
    again();
    again();
    expect(os.windows).toHaveLength(1);
    expect(os.app.relaunch).toHaveBeenCalledExactlyOnceWith({ args: ['app'] });
  });
  it('leaves it to the installer after an update', async () => {
    await start();
    await invoke('updates:check');
    await invoke('updates:download');
    os.updater.quitAndInstall.mockImplementation(() => setImmediate(os.app.quit));
    await invoke('updates:install');
    await vi.waitFor(() => expect(os.app.exit).toHaveBeenCalled());
    again();
    expect([os.windows.length, os.app.relaunch.mock.calls.length]).toEqual([1, 0]);
  });
});

describe('an update', () => {
  it('is not held up by unsaved text, about which the page has asked before', async () => {
    const window = await start();
    await invoke('updates:check');
    await invoke('updates:download');
    expect(pageCanHold(window)).toBe(true);
    vi.useFakeTimers({ toFake: ['setTimeout'] });
    await invoke('updates:install');
    expect(os.updater.quitAndInstall).toHaveBeenCalledOnce();
    expect(pageCanHold(window)).toBe(false);
    // The installer did not start, so the app goes on, and closing it asks as before.
    vi.advanceTimersByTime(5000);
    expect(pageCanHold(window)).toBe(true);
  });
});

describe('a file with logins that another program holds on to', () => {
  const file = () => JSON.parse(Buffer.from(readFileSync(join(folder, 'credentials.bin'))).reverse().toString());
  it('is read again before a new login takes its place', async () => {
    os.locked = 4;
    await start({ token: TOKEN, id: 'a', name: 'Work', others: [] });
    expect((await invoke<[string, AuthStatus]>('auth:status'))[1]).toMatchObject({ connected: false, logins: [], unreadable: join(folder, 'credentials.bin') });
    expect(await invoke<AuthResult>('auth:connect', OTHER, { name: 'Home', replace: true })).toEqual({ ok: true });
    expect([file().token, file().others.map((l: { name: string; token: string }) => [l.name, l.token])]).toEqual([OTHER, [['Work', TOKEN]]]);
  });
  it('is only replaced if it still cannot be read, and the person agreed', async () => {
    await start({ nothing: true });
    expect(await invoke<AuthResult>('auth:connect', OTHER, {})).toMatchObject({ ok: false, error: expect.stringContaining('cannot be read') });
    expect(file()).toEqual({ nothing: true });
    expect(await invoke<AuthResult>('auth:connect', OTHER, { replace: true })).toEqual({ ok: true });
    expect(file()).toMatchObject({ token: OTHER, others: [] });
    expect(existsSync(join(folder, 'credentials.bin.part'))).toBe(false);
  });
});
