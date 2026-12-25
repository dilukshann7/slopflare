import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Background, desktop, IN_TRAY, type Desktop } from '../../src/main/background';
import { WATCHED } from '../../src/main/watch';

const os = vi.hoisted(() => ({ trays: [] as { menu: { label?: string; click?: () => void }[]; gone: boolean; click: () => void }[], login: { openAtLogin: false } as Record<string, unknown>, notifications: 0, activator: '', packaged: false }));
vi.mock('electron', () => ({
  app: {
    name: 'Slopflare', get isPackaged() { return os.packaged; }, setToastActivatorCLSID: (id: string) => { os.activator = id; },
    getLoginItemSettings: () => ({ openAtLogin: os.login.openAtLogin, executableWillLaunchAtLogin: os.login.openAtLogin }), setLoginItemSettings: (settings: object) => { os.login = { ...settings }; },
  },
  Tray: class {
    own = { menu: [], gone: false, click: () => {} } as (typeof os.trays)[number];
    constructor() { os.trays.push(this.own); }
    setToolTip() {}
    on(_event: string, click: () => void) { this.own.click = click; }
    setContextMenu(menu: never) { this.own.menu = menu; }
    destroy() { this.own.gone = true; }
  },
  Menu: { buildFromTemplate: (items: unknown) => items },
  Notification: class { static handleActivation() {} constructor() { os.notifications++; } },
  nativeImage: { createFromDataURL: (url: string) => { expect(url).toMatch(/^data:image\/png;base64,/); return { resize: () => ({}) }; } },
  net: { isOnline: () => true },
  screen: { getPrimaryDisplay: () => ({ scaleFactor: 1.5 }) },
}));

let folder: string;
beforeEach(() => { folder = mkdtempSync(join(tmpdir(), 'slopflare-background-')); Object.assign(os, { trays: [], login: { openAtLogin: false }, notifications: 0, activator: '', packaged: false }); });
afterEach(() => { vi.useRealTimers(); rmSync(folder, { recursive: true, force: true }); });

const file = () => join(folder, 'background.json');
const OFF = Object.fromEntries(WATCHED.map((kind) => [kind, false]));
function made(own: Desktop | null = { autostart: false, show: () => () => {} }) {
  const tools = { desktop: own ?? undefined, folder, open: vi.fn(), update: vi.fn(), quit: vi.fn(), send: vi.fn() };
  return { tools, background: new Background(tools) };
}

describe('background', () => {
  it('does nothing until something is turned on', () => {
    vi.useFakeTimers();
    const { background } = made();
    expect(background.state).toEqual({ installed: true, tray: false, autostart: false, notify: OFF, looks: {}, recent: [] });
    expect([os.trays.length, vi.getTimerCount(), os.notifications]).toEqual([0, 0, 0]);
    expect(() => readFileSync(file())).toThrow();
    background.set('builds', true);
    expect(vi.getTimerCount()).toBe(1);
    background.set('builds', false);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('keeps the choices, and has an icon with three entries only while it is in the tray', () => {
    const { background, tools } = made();
    background.set('tray', true);
    background.set('tray', true);
    background.set('tunnels', true);
    background.end();
    expect(JSON.parse(readFileSync(file(), 'utf8'))).toEqual({ tray: true, notify: { ...OFF, tunnels: true } });
    expect(os.trays).toHaveLength(1);
    const { menu, click, gone } = os.trays[0];
    expect([gone, menu.map((m) => m.label).filter(Boolean)]).toEqual([true, ['Open', 'Look for a new version', 'Quit']]);
    click();
    for (const item of menu) item.click?.();
    expect([tools.open.mock.calls.length, tools.update.mock.calls.length, tools.quit.mock.calls.length]).toEqual([2, 1, 1]);

    const next = made();
    expect(next.background.state).toMatchObject({ tray: true, notify: { tunnels: true, builds: false } });
    expect(os.trays).toHaveLength(2);
    next.background.set('tray', false);
    expect(os.trays[1].gone).toBe(true);
    next.background.end();
  });

  it('starts with Windows only from the tray', () => {
    const own = { autostart: false, show: () => () => {} };
    const { background } = made(own);
    expect(() => background.set('autostart', true)).toThrow('stays in the tray');
    background.set('tray', true);
    expect(background.set('autostart', true).autostart).toBe(true);
    // Otherwise Windows would open a window at every start.
    expect(background.set('tray', false).autostart).toBe(false);
    expect(own.autostart).toBe(false);
    expect(() => background.set('something', true)).toThrow('no such setting');
    expect(() => background.set('constructor', true)).toThrow('no such setting');
  });

  it('leaves Windows alone in a copy that was not installed', () => {
    expect(desktop(() => {})).toBeUndefined();
    os.packaged = true;
    expect(desktop(() => {})).toBeUndefined();
    expect([os.notifications, os.activator]).toEqual([0, '']);
    vi.useFakeTimers();
    writeFileSync(file(), JSON.stringify({ tray: false, notify: { builds: true } }));
    const { background } = made(null);
    expect(background.state).toMatchObject({ installed: false, autostart: false });
    expect(vi.getTimerCount()).toBe(0);
    expect(() => background.set('autostart', true)).toThrow('installed');
  });

  it('tells Windows to start it in the tray, and sees what Windows says about that', () => {
    os.packaged = true;
    const program = process.execPath;
    Object.defineProperty(process, 'execPath', { value: join(folder, 'Slopflare.exe'), configurable: true });
    try {
      writeFileSync(join(folder, 'Uninstall Slopflare.exe'), '');
      const own = desktop(() => {})!;
      expect(os.activator).toMatch(/^\{[0-9A-F-]{36}\}$/);
      expect([own.autostart, os.notifications]).toEqual([false, 0]);
      own.autostart = true;
      expect(os.login).toEqual({ openAtLogin: true, args: [IN_TRAY] });
      expect(own.autostart).toBe(true);
    } finally {
      Object.defineProperty(process, 'execPath', { value: program, configurable: true });
    }
  });

  it.each(['', '[]', 'null', '{"tray":"yes","notify":7}', '{"notify":{"builds":1,"other":true}}'])('starts with everything off if the file holds %s', (text) => {
    writeFileSync(file(), text);
    writeFileSync(join(folder, 'watch.json'), text);
    expect(made().background.state).toMatchObject({ tray: false, notify: OFF });
  });

  it('gives away the page of a notification once, and forgets it with its login', async () => {
    vi.useFakeTimers({ now: Date.parse('2026-12-01T08:00:00Z') });
    let click = () => {};
    const closed = vi.fn(), show = vi.fn((_notice: unknown, onClick: () => void) => { click = onClick; return closed; });
    const { background, tools } = made({ autostart: false, show });
    let status = 'healthy';
    const answer = (result: unknown) => Promise.resolve({ ok: true, status: 200, ms: 1, errors: [], result });
    const client = { request: ({ path }: { path: string }) => answer(path === '/accounts' ? [{ id: 'acc', name: 'Acme' }] : [{ id: 't1', name: 'office', status }]) } as never;
    background.begin('one', client, ['one']);
    background.set('tunnels', true);
    await vi.advanceTimersByTimeAsync(60_000);
    status = 'down';
    await vi.advanceTimersByTimeAsync(7 * 60_000);
    expect(show).toHaveBeenCalledTimes(1);
    // The bell has it as well, without the page.
    const [told] = background.state.recent;
    expect(background.state.recent).toEqual([{ id: 1, at: expect.any(Number), title: 'Tunnel down: office', body: expect.any(String) }]);
    background.openTold(told.id);
    background.openTold('nothing');
    expect(background.takePage()).toEqual({ account: 'acc', page: ['tunnels', 't1'] });
    tools.open.mockClear();
    click();
    expect(tools.open).toHaveBeenCalledTimes(1);
    expect(tools.send).toHaveBeenCalledWith('background:wanted');
    expect(background.takePage()).toEqual({ account: 'acc', page: ['tunnels', 't1'] });
    expect(background.takePage()).toBeUndefined();

    click();
    background.lead({ section: 'updates' });
    expect(closed).not.toHaveBeenCalled();
    background.begin('two', client, ['one', 'two']);
    expect(closed).toHaveBeenCalledTimes(1);
    expect(background.state.recent).toEqual([]);
    expect([background.takePage(), background.takeSection(), background.takeSection()]).toEqual([undefined, 'updates', undefined]);
    background.end();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('shows a notification to try it, and says why Windows does not', async () => {
    let shown = (_error?: string) => {};
    const { background } = made({ autostart: false, show: (_notice, _click, done) => { shown = done!; return () => {}; } });
    const fine = background.test();
    shown();
    await expect(fine).resolves.toBeUndefined();
    const refused = background.test();
    shown('Settings prevent it');
    await expect(refused).rejects.toThrow(/Allow it in the Windows settings.*Settings prevent it/);
    expect(background.state.recent).toEqual([]);
    expect(() => made(null).background.test()).toThrow('installed');
  });
});
