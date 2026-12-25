import { app, Menu, nativeImage, net, Notification, screen, Tray } from 'electron';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { BackgroundState, Target, Told, WatchKind } from '../shared/types';
import type { CloudflareClient } from './client';
import picture from './tray.png?inline';
import { Watch, WATCHED, type Memory, type Notice } from './watch';

/** Windows starts the app with this, so that no window opens. */
export const IN_TRAY = '--in-tray';
/** Windows finds the app by this when somebody clicks on an older notification. It must stay the same in all versions. */
const ACTIVATOR = '{40F75341-9AFE-4298-BDBC-D325513F1AA1}';
const MINUTE = 60_000;
/** Notifications that can still be clicked. */
const KEPT = 20;

/** What Windows does for this copy of the app. */
export interface Desktop {
  autostart: boolean;
  /** Shows a notification, and gives back what takes it away. */
  show(notice: Pick<Notice, 'title' | 'body'>, click: () => void, shown?: (error?: string) => void): () => void;
}

/**
 * Windows knows an app by its shortcut and its name in the registry, and Electron writes both along
 * with the first notification. So this is for the installed copy alone: any other one would take its place.
 */
export function desktop(open: () => void): Desktop | undefined {
  if (!app.isPackaged || !existsSync(join(dirname(process.execPath), `Uninstall ${app.name}.exe`))) return undefined;
  app.setToastActivatorCLSID(ACTIVATOR);
  // Of one that is left from an earlier run, Windows does not say what it was about.
  Notification.handleActivation(open);
  return {
    get autostart() {
      const { openAtLogin, executableWillLaunchAtLogin } = app.getLoginItemSettings({ args: [IN_TRAY] });
      return openAtLogin && executableWillLaunchAtLogin;
    },
    set autostart(on) { app.setLoginItemSettings({ openAtLogin: on, args: [IN_TRAY] }); },
    show({ title, body }, click, shown) {
      const notification = new Notification({ title, body });
      notification.on('click', click);
      if (shown) notification.on('show', () => shown()).on('failed', (_event, error) => shown(error));
      notification.show();
      return () => notification.close();
    },
  };
}

interface Tools {
  /** Without it, this copy neither starts with Windows nor shows notifications. */
  desktop?: Desktop;
  /** Folder for the files. */
  folder: string;
  /** Brings the window to the front, or makes one. */
  open(): void;
  update(): void;
  quit(): void;
  send(channel: string, message?: unknown): void;
}

/** What the app does without its window: the tray, the start with Windows, and notifications. */
export class Background {
  private readonly file: string;
  private readonly settings: Pick<BackgroundState, 'tray' | 'notify'>;
  private readonly watch: Watch;
  private icon?: Tray;
  private heart?: NodeJS.Timeout;
  private shown: (() => void)[] = [];
  /** Only in memory, because it is full of names. */
  private told: (Told & Pick<Notice, 'target'>)[] = [];
  private count = 0;
  private page?: Target;
  private section?: string;

  constructor(private readonly tools: Tools) {
    this.file = join(tools.folder, 'background.json');
    const saved = read<Partial<BackgroundState>>(this.file);
    this.settings = { tray: saved.tray === true, notify: Object.fromEntries(WATCHED.map((kind) => [kind, saved.notify?.[kind] === true])) as Record<WatchKind, boolean> };
    const memory = join(tools.folder, 'watch.json');
    this.watch = new Watch({
      clock: { now: () => Date.now(), wait: (ms) => new Promise((done) => setTimeout(done, ms)) },
      store: { read: () => read<Memory>(memory), write: (value) => write(memory, value) },
      online: () => net.isOnline(),
      tell: (notice) => this.show(notice),
      changed: () => this.changed(),
    });
    if (this.tray) this.addIcon();
    this.look();
  }

  /** Closing the window leaves the app in the tray. */
  get tray() { return this.settings.tray; }

  get state(): BackgroundState {
    const { desktop } = this.tools;
    return { installed: !!desktop, autostart: desktop?.autostart ?? false, ...this.settings, looks: this.watch.looks, recent: this.told.map(({ target: _target, ...told }) => told) };
  }

  set(what: unknown, on: unknown): BackgroundState {
    const { settings, tools: { desktop } } = this, value = on === true;
    if (what === 'tray') {
      this.save({ ...settings, tray: value });
      if (value) this.addIcon();
      else this.removeIcon();
      // It starts in the tray, so it needs one.
      if (!value && desktop?.autostart) desktop.autostart = false;
    } else if (what === 'autostart') {
      if (!desktop || (value && !this.tray)) throw new Error('Slopflare can only start with Windows if it is installed and stays in the tray.');
      desktop.autostart = value;
    } else if (WATCHED.includes(what as WatchKind)) {
      this.save({ ...settings, notify: { ...settings.notify, [what as WatchKind]: value } });
      this.look();
    } else throw new Error('There is no such setting.');
    this.changed();
    return this.state;
  }

  /** Another login is in use now, or none. `logins` are all that are saved. */
  begin(login: string | null, client?: CloudflareClient, logins?: string[]) {
    for (const close of this.shown.splice(0)) close();
    this.told = [];
    this.page = undefined;
    this.watch.begin(login, client, logins);
    this.changed();
  }

  /** Shows how a notification looks, and says why Windows does not show it. */
  test() {
    const { desktop } = this.tools;
    if (!desktop) throw new Error('Windows only shows notifications of a copy that was installed.');
    return new Promise<void>((done, fail) => {
      const timer = setTimeout(() => fail(new Error('Windows did not say whether it showed the notification.')), 5000);
      this.keep(desktop.show({ title: 'Notifications work', body: 'This is how Slopflare tells you what happens in your Cloudflare account.' }, () => this.lead({ section: 'notifications' }), (error) => {
        clearTimeout(timer);
        if (error === undefined) done();
        else fail(new Error(`Windows did not show the notification. Allow it in the Windows settings, under System and Notifications. (${error})`));
      }));
    });
  }

  openTold(id: unknown) {
    const told = this.told.find((t) => t.id === id);
    if (told) this.lead({ page: told.target });
  }

  forget(login: string) { this.watch.forget(login); }

  /** Opens the window at a page or a section of the settings. */
  lead(to: { page: Target } | { section: string }) {
    if ('page' in to) this.page = to.page;
    else this.section = to.section;
    this.tools.open();
    this.tools.send('background:wanted');
  }

  takePage() {
    const { page } = this;
    this.page = undefined;
    return page;
  }

  takeSection() {
    const { section } = this;
    this.section = undefined;
    return section;
  }

  end() {
    clearInterval(this.heart);
    this.watch.begin(null);
    this.removeIcon();
  }

  private changed() { this.tools.send('background:change', this.state); }

  private save(settings: Pick<BackgroundState, 'tray' | 'notify'>) {
    writeFileSync(this.file, JSON.stringify(settings));
    Object.assign(this.settings, settings);
  }

  /** Nothing runs while all notifications are off. */
  private look() {
    clearInterval(this.heart);
    const { notify } = this.settings, { desktop } = this.tools;
    if (desktop && Object.values(notify).some(Boolean)) this.heart = setInterval(() => void this.watch.tick(), MINUTE);
    void this.watch.set(desktop ? notify : (Object.fromEntries(WATCHED.map((kind) => [kind, false])) as Record<WatchKind, boolean>));
  }

  private show(notice: Notice) {
    const { title, body, target } = notice;
    this.told = [{ id: ++this.count, at: Date.now(), title, body, target }, ...this.told].slice(0, KEPT);
    const close = this.tools.desktop?.show(notice, () => this.lead({ page: target }));
    if (close) this.keep(close);
    this.changed();
  }

  private keep(close: () => void) {
    this.shown.push(close);
    // Electron forgets what a notification leads to as soon as nobody holds on to it.
    this.shown.splice(0, this.shown.length - KEPT);
  }

  private addIcon() {
    if (this.icon) return;
    const { open, update, quit } = this.tools;
    const size = Math.round(16 * screen.getPrimaryDisplay().scaleFactor);
    this.icon = new Tray(nativeImage.createFromDataURL(picture).resize({ width: size, height: size, quality: 'best' }));
    this.icon.setToolTip('Slopflare');
    this.icon.on('click', open);
    this.icon.setContextMenu(Menu.buildFromTemplate([
      { label: 'Open', click: open },
      { label: 'Look for a new version', click: update },
      { type: 'separator' },
      { label: 'Quit', click: quit },
    ]));
  }

  private removeIcon() {
    this.icon?.destroy();
    this.icon = undefined;
  }
}

function read<T extends object>(file: string): T | Record<string, never> {
  try {
    const value = JSON.parse(readFileSync(file, 'utf8'));
    return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  } catch {
    return {};
  }
}

function write(file: string, value: unknown) {
  try {
    writeFileSync(file, JSON.stringify(value));
  } catch {
    // Then the next start may tell something twice.
  }
}
