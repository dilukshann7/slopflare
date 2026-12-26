import { app, BrowserWindow, clipboard, ClipboardItem, dialog, ipcMain, net, shell, type IpcMainInvokeEvent } from 'electron';
import electronUpdater from 'electron-updater';
import { randomUUID } from 'node:crypto';
import { createWriteStream, readFileSync, writeFileSync } from 'node:fs';
import { readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { pathToFileURL } from 'node:url';
import type { ApiRequest, ApiResponse, AuthResult, AuthStatus, BucketChoice, BucketPlan, DataPlace, Running, SqlChoice, TailTarget, UnfinishedUpload, Upload, UploadTarget } from '../shared/types';
import { Background, desktop, IN_TRAY, type Desktop } from './background';
import { CloudflareClient, DEFAULT_BASE } from './client';
import { checkToken } from './connect';
import { isPage, markAsDownloaded, safeName } from './files';
import { typeOf } from './mime';
import { Moves } from './moves';
import { Downloads } from './r2-download';
import { picture } from './picture';
import { Refused } from './refused';
import { sendWith } from './send';
import { Session, Sessions } from './session';
import { Tails } from './tail';
import { Updates, type Updater } from './updates';
import { closeQuestion, Uploads } from './uploads';
import { Vault } from './vault';

// Pointing the app at another server is for tests only, so installed builds ignore it.
const base = (!app.isPackaged && process.env.SLOPFLARE_API_BASE) || DEFAULT_BASE;
const rendererFile = join(import.meta.dirname, '../renderer/index.html');
const devUrl = app.isPackaged ? undefined : process.env.ELECTRON_RENDERER_URL;

let win: BrowserWindow | null = null;
let vault: Vault;
let sessions: Sessions;
/** For tokens that are not in use, or not yet. It has none of its own. */
let anybody: CloudflareClient;
let updates: Updates;
let background: Background | undefined;
/** Windows started the app, and nobody has asked for its window yet. */
let inTray = process.argv.includes(IN_TRAY);
/** The user agreed already that uploads may stop. */
let leaving = false;
/** The whole app is meant to end, and not only its window. */
let quitting = false;
/** The dark theme is on. */
let dark = false;
/** The page is about to make place for that of another login. */
let changing = false;

const boundsFile = () => join(app.getPath('userData'), 'window.json');

function readBounds(): Partial<Electron.Rectangle> & { maximized?: boolean; dark?: boolean } {
  try {
    return JSON.parse(readFileSync(boundsFile(), 'utf8'));
  } catch {
    return {};
  }
}

function openExternal(url: string) {
  // Only web links: other schemes could start local programs.
  if (URL.canParse(url) && new URL(url).protocol === 'https:') return shell.openExternal(url);
  return Promise.resolve();
}

const backColor = () => (dark ? '#0f1011' : '#f1f2f4');
function setDark(on: boolean) {
  dark = on === true;
  win?.setBackgroundColor(backColor());
}

function createWindow() {
  const { maximized, width = 1320, height = 860, dark: before = dark } = readBounds();
  dark = before;
  win = new BrowserWindow({
    width,
    height,
    minWidth: 940,
    minHeight: 600,
    show: false,
    title: 'Slopflare',
    backgroundColor: backColor(),
    titleBarStyle: 'hidden',
    // Transparent, so that the artwork behind the header reaches the window's corner.
    titleBarOverlay: { color: '#00000000', symbolColor: '#ffffff', height: 52 },
    webPreferences: {
      preload: join(import.meta.dirname, '../preload/index.cjs'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
    },
  });
  if (maximized) win.maximize();
  win.once('ready-to-show', () => win?.show());
  win.on('close', (event) => {
    if (!win) return;
    const hide = !leaving && !quitting && background?.tray;
    if (!leaving && !hide && !mayStopUploads(win)) {
      quitting = false;
      return event.preventDefault();
    }
    const { width, height } = win.getNormalBounds();
    try {
      writeFileSync(boundsFile(), JSON.stringify({ width, height, maximized: win.isMaximized(), dark }));
    } catch {
      // Losing the window size is harmless.
    }
    if (!hide) return;
    event.preventDefault();
    win.hide();
  });
  win.on('closed', () => {
    win = null;
  });

  // The window only ever shows the bundled interface.
  win.webContents.on('will-navigate', (event) => event.preventDefault());
  // Pages with unsaved text hold on to the window. Before a change of login and an update, they have asked already.
  win.webContents.on('will-prevent-unload', (event) => {
    if (changing || leaving) event.preventDefault();
    // The page asks about the text, which nobody would see in the tray.
    else if (!win?.isVisible()) open();
  });
  win.webContents.setWindowOpenHandler(({ url }) => {
    void openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.session.setPermissionRequestHandler((_wc, _permission, done) => done(false));

  void openPage(win);
}

/** Brings the window to the front, and makes one if the app runs in the tray alone. */
function open() {
  // Not started yet: the window comes by itself.
  if (!background) return;
  if (!win) return createWindow();
  // A window whose page has crashed stays empty, also when it is closed to the tray and opened again.
  if (win.webContents.isCrashed()) void openPage(win);
  if (win.isMinimized()) win.restore();
  if (!win.isVisible()) win.show();
  win.focus();
}

/** From the tray. The question about uploads needs a window that can be seen. */
function quit() {
  if (sessions.current?.busy) open();
  app.quit();
}

/** Tests against another server get what would be shown. They leave Windows alone, because it knows the installed app by the same name. */
const forTests: Desktop | undefined = base === DEFAULT_BASE ? undefined : {
  autostart: false,
  show(notice, click, shown) {
    app.emit('notice', notice, click);
    shown?.();
    return () => app.emit('notice-closed', notice);
  },
};

/** Loads the interface, also in place of a page that belongs to another login: what that one holds or still does ends with it. */
async function openPage(window: BrowserWindow) {
  // loadFile does not encode "%" and "#", so the window would stay empty in a folder with such a name.
  await window.loadURL(devUrl ?? pathToFileURL(rendererFile).href).catch(() => {});
  // The way back leads to items of the login before.
  if (!window.isDestroyed()) window.webContents.navigationHistory.clear();
}

const mayStopUploads = (window: BrowserWindow) => !sessions.current?.busy || dialog.showMessageBoxSync(window, {
  type: 'question',
  ...closeQuestion(sessions.current),
  defaultId: 1,
  cancelId: 1,
  noLink: true,
}) === 0;

/** Registers a handler that only answers the bundled interface. */
function handle<A extends unknown[]>(channel: string, fn: (...args: A) => unknown) {
  ipcMain.handle(channel, (event: IpcMainInvokeEvent, ...args) => {
    const url = event.senderFrame?.url;
    if (!(devUrl ? url?.startsWith(devUrl) : isPage(url, rendererFile))) throw new Error('Request from an unknown page');
    return fn(...(args as A));
  });
}

/** Registers a handler for work with the login that the page belongs to. The preload script names it first. */
const handleWork = <A extends unknown[]>(channel: string, fn: (session: Session, ...args: A) => unknown) =>
  handle(channel, (id: string, ...args: A) => fn(sessions.of(id), ...args));

/** What the next page has to tell. */
let warning: string | undefined;
const status = (): AuthStatus => ({ ...vault.status(), warning });

function replacePage() {
  // The page that asked for this gets its answer first.
  setImmediate(async () => {
    if (!win) return;
    changing = true;
    await openPage(win);
    changing = false;
  });
}

/** Everything that happens from here on belongs to this token, also what is watched in the background. */
function startSession(token: string | null) {
  sessions.begin(token);
  const { login, logins } = vault.status();
  background?.begin(token === null ? null : login ?? null, sessions.current?.client, logins.map((l) => l.id));
}

/** From here on, everything happens with the login that the vault has in use. */
function begin() {
  warning = undefined;
  startSession(vault.token);
  replacePage();
}

/** Only the newest question to Cloudflare about a token counts. */
let question = new AbortController();
function ask() {
  question.abort();
  question = new AbortController();
  return question.signal;
}

async function connect(input: string, { name, renew, replace }: { name?: string; renew?: string; replace?: boolean } = {}): Promise<AuthResult> {
  const signal = ask();
  const checked = await checkToken(anybody, input, signal);
  if (signal.aborted) return { ok: false, cancelled: true };
  if ('error' in checked) return { ok: false, error: checked.error, detail: checked.detail };
  // The program that held on to the file may be done with it. Then the other logins are still there, and nothing has to be replaced.
  if (vault.unreadable) await vault.load();
  if (vault.unreadable && !replace) return { ok: false, error: 'The logins that are saved on this computer cannot be read. Nothing was changed.' };
  const owner = vault.owner(checked.token);
  if (renew && owner && owner.id !== renew) return { ok: false, error: `This token belongs to another saved login${owner.name && `, “${owner.name}”`}. Create a new one in Cloudflare.` };
  await vault.save(checked, { id: renew ?? owner?.id, name, replace });
  begin();
  return { ok: true };
}

async function use(id: string): Promise<AuthResult> {
  const signal = ask();
  const token = vault.tokenOf(id);
  if (!token) return { ok: false, error: 'This login is not saved any more.' };
  const checked = await checkToken(anybody, token, signal, true);
  if (signal.aborted) return { ok: false, cancelled: true };
  // Without an answer, the login is used all the same. Its pages say that Cloudflare cannot be reached.
  if ('error' in checked && !checked.unclear) {
    await vault.learn(token, 'refused');
    return { ok: false, refused: true, error: checked.error, detail: checked.detail };
  }
  if (!('error' in checked)) await vault.learn(token, checked);
  await vault.use(id);
  begin();
  return { ok: true };
}

async function remove(id: string): Promise<AuthStatus> {
  const inUse = vault.status().login === id;
  // What ends the logs and uploads has the token already, so the vault does not have to wait for it.
  if (inUse) startSession(null);
  const failed = await vault.remove(id).then(
    () => undefined,
    () => `The token could not be deleted from this computer, so this login is back at the next start. To remove it yourself, delete this file, which holds all saved logins: ${vault.file}`,
  );
  background?.forget(id);
  if (inUse) {
    warning = failed;
    replacePage();
  }
  return { ...vault.status(), warning: failed };
}

const CHECKS_APART = 60_000;
let checkedAt = 0;

/** Every token is only ever sent for itself. */
async function check(): Promise<AuthStatus> {
  if (Date.now() - checkedAt > CHECKS_APART) {
    checkedAt = Date.now();
    await Promise.all(vault.tokens.map(async (token) => {
      const checked = await checkToken(anybody, token);
      if (!('error' in checked)) await vault.learn(token, checked);
      else if (!checked.unclear) await vault.learn(token, 'refused');
    }));
  }
  return status();
}

async function reload(): Promise<boolean> {
  await vault.load();
  if (!vault.unreadable) begin();
  return !vault.unreadable;
}

const NOTHING: Running = { uploads: 0, publishing: 0, downloads: 0 };

/** Ends all work, but never waits long for the network. Parts of a large file would stay at Cloudflare and cost storage, so deleting them gets more time. */
function endWork() {
  const longest = sessions.current?.uploads.buckets.running.size ? 6000 : 1500;
  return Promise.race([sessions.end(), new Promise((done) => setTimeout(done, longest))]);
}

/** Windows keeps text with this format out of the clipboard history, and does not send it to other devices. */
const PRIVATE = 'electron application/osclipboard;format="ExcludeClipboardContentFromMonitorProcessing"';

const copy = (text: string, secret?: boolean) =>
  secret ? clipboard.write([new ClipboardItem({ 'text/plain': String(text), [PRIVATE]: '1' })]) : clipboard.writeText(String(text));

async function download(session: Session, req: ApiRequest, suggestedName: string) {
  const picked = await dialog.showSaveDialog(win!, { defaultPath: join(app.getPath('downloads'), safeName(suggestedName)) });
  if (picked.canceled || !picked.filePath) return null;

  const target = picked.filePath;
  // Written beside the target first, so a failed download never replaces an existing file.
  const partial = `${target}.${randomUUID().slice(0, 8)}.part`;
  return session.transfer('saved', async (signal) => {
    try {
      const res = await session.client.raw({ ...req, method: 'GET' }, undefined, signal);
      if (!res.ok || !res.body) {
        const text = await res.text();
        let message = `Cloudflare returned HTTP ${res.status}`;
        try {
          message = JSON.parse(text).errors?.[0]?.message ?? message;
        } catch {
          // Not JSON: keep the status.
        }
        return { ok: false, error: message };
      }
      await pipeline(Readable.fromWeb(res.body as never), createWriteStream(partial), { signal });
      await markAsDownloaded(partial);
      await rename(partial, target);
      return { ok: true, path: target };
    } catch (e) {
      await rm(partial, { force: true });
      const { message } = e as Error;
      return { ok: false, error: message.includes('ERR_CONTENT_DECODING') ? 'This file is marked as compressed, but it is not. It cannot be saved here.' : message };
    }
  });
}

/** Limit of Cloudflare Images for one picture. */
const MAX_IMAGE = 10 * 1000 * 1000;

async function uploadImages(session: Session, accountId: string) {
  const picked = await dialog.showOpenDialog(win!, {
    properties: ['openFile', 'multiSelections'],
    filters: [{ name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'avif'] }],
  });
  if (picked.canceled) return null;
  return session.transfer('sent', async (signal) => {
    const errors: string[] = [];
    for (const file of picked.filePaths) {
      signal.throwIfAborted();
      const name = basename(file);
      try {
        if ((await stat(file)).size > MAX_IMAGE) throw new Error('larger than the 10 MB limit of Cloudflare Images');
        const res = await session.client.upload(`/accounts/${encodeURIComponent(accountId)}/images/v1`, name, await readFile(file), typeOf(name), signal);
        if (!res.ok) throw new Error(res.errors[0].message);
      } catch (e) {
        errors.push(`${name}: ${(e as Error).message}`);
      }
    }
    return { uploaded: picked.filePaths.length - errors.length, errors };
  });
}

/** What Stream takes: https://developers.cloudflare.com/stream/uploading-videos/ */
const VIDEOS = ['mp4', 'm4v', 'mov', 'qt', 'mkv', 'webm', 'avi', 'flv', 'mpg', 'mpeg', 'ts', 'm2ts', 'mts', 'mxf', 'lxf', 'gxf', '3gp'];

async function uploadVideos(session: Session, accountId: string) {
  const picked = await dialog.showOpenDialog(win!, { title: 'Upload videos', buttonLabel: 'Upload', properties: ['openFile', 'multiSelections'], filters: [{ name: 'Videos', extensions: VIDEOS }, { name: 'All files', extensions: ['*'] }] });
  if (picked.canceled) return null;
  session.check();
  return session.uploads.videos(accountId, picked.filePaths);
}

async function chooseSite({ uploads }: Session, target: { accountId: string; project: string }) {
  const picked = await dialog.showOpenDialog(win!, { title: 'Choose the folder of your site', buttonLabel: 'Choose folder', properties: ['openDirectory'] });
  return picked.canceled ? null : uploads.lookInto(picked.filePaths[0], target);
}

async function chooseFile({ uploads }: Session, extensions: string[]) {
  const picked = await dialog.showOpenDialog(win!, { properties: ['openFile'], filters: [{ name: 'Files', extensions: extensions.map(String) }] });
  return picked.canceled ? null : uploads.remember(picked.filePaths[0]);
}

async function saveText(text: string, suggestedName: string) {
  const picked = await dialog.showSaveDialog(win!, { defaultPath: join(app.getPath('downloads'), safeName(suggestedName)) });
  if (picked.canceled || !picked.filePath) return null;
  try {
    await writeFile(picked.filePath, String(text), 'utf8');
    return { ok: true, path: picked.filePath };
  } catch (e) {
    return { ok: false, error: (e as Error).message };
  }
}

/** For answers that the page has to understand: it names the permission that is missing. */
const answered = <T>(work: Promise<T>): Promise<ApiResponse<T>> => work.then(
  (result) => ({ ok: true, status: 200, ms: 0, errors: [], result }),
  (error: Error) => ({ ok: false, status: 0, ms: 0, errors: [{ message: error.message }], ...(error instanceof Refused && { status: error.status, errors: error.errors }) }),
);

/** Starts at once, unless there is something to decide first. */
async function uploadToR2(session: Session, target: UploadTarget): Promise<{ plan?: BucketPlan; upload?: Upload } | null> {
  const picked = await dialog.showOpenDialog(win!, { title: 'Upload files', buttonLabel: 'Upload', properties: ['openFile', 'multiSelections'] });
  if (picked.canceled) return null;
  const { uploads } = session, plan = await uploads.lookAt(picked.filePaths, target);
  session.check();
  if (plan.replaces || plan.unsure || plan.skipped.length || plan.problems.length || plan.notes.length) return { plan };
  return { upload: await uploads.sendToBucket(plan.id, 'keep') };
}

async function chooseForR2({ uploads }: Session, target: UploadTarget) {
  const picked = await dialog.showOpenDialog(win!, { title: 'Choose a folder to upload', buttonLabel: 'Choose folder', properties: ['openDirectory'] });
  return picked.canceled ? null : uploads.lookAt(picked.filePaths, target);
}

async function chooseFromR2({ downloads }: Session, choice: BucketChoice) {
  const picked = await dialog.showOpenDialog(win!, { title: 'Choose where to save', buttonLabel: 'Save here', defaultPath: app.getPath('downloads'), properties: ['openDirectory', 'createDirectory'] });
  return picked.canceled ? null : downloads.lookAt(choice, picked.filePaths[0]);
}

/** Asks for a file with data and looks into it. */
async function chooseData<T>(session: Session, title: string, kind: 'SQL' | 'JSON', look: (file: string, signal: AbortSignal) => Promise<T>) {
  const picked = await dialog.showOpenDialog(win!, { title, buttonLabel: 'Choose', properties: ['openFile'], filters: [{ name: `${kind} files`, extensions: [kind.toLowerCase()] }, { name: 'All files', extensions: ['*'] }] });
  return picked.canceled ? null : session.transfer('read', (signal) => look(picked.filePaths[0], signal));
}

async function exportData(session: Session, name: string, work: (file: string, signal: AbortSignal) => Promise<unknown>) {
  const picked = await dialog.showSaveDialog(win!, { title: 'Export', buttonLabel: 'Export', defaultPath: join(app.getPath('downloads'), safeName(name)), filters: [{ name: name.endsWith('.sql') ? 'SQL files' : 'JSON files', extensions: [name.slice(name.lastIndexOf('.') + 1)] }] });
  return picked.canceled || !picked.filePath ? null : session.transfer('exported', (signal) => work(picked.filePath, signal));
}

/** Only an installed app updates itself. Tests can name a file that says where their versions are, which installed apps ignore. */
function updater(): Updater | undefined {
  const config = !app.isPackaged && process.env.SLOPFLARE_UPDATE_CONFIG;
  if (!app.isPackaged && !config) return undefined;
  const { autoUpdater } = electronUpdater;
  if (config) {
    autoUpdater.updateConfigPath = config;
    autoUpdater.forceDevUpdateConfig = true;
  }
  return autoUpdater as unknown as Updater;
}

/** The installer starts before the app closes, so all questions have to come first. The page has asked about its text already. */
function installUpdate() {
  if (win && !mayStopUploads(win)) return false;
  leaving = true;
  updates.install();
  // The app quits at once. If it does not, the installer could not start, and closing the window has to ask again.
  setTimeout(() => { leaving = quitting; }, 1000);
  return true;
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.setAppUserModelId('dev.slopflare.app');
  let ending = false, again = false;
  app.on('second-instance', (_event, argv) => {
    if (argv.includes(IN_TRAY)) return;
    inTray = false;
    if (!ending) return open();
    // A new window would vanish with this process, so the app starts once more after it. After an update, the installer does that.
    if (leaving || again) return;
    again = true;
    app.relaunch({ args: process.argv.slice(1).filter((arg) => arg !== IN_TRAY) });
  });
  app.on('window-all-closed', () => app.quit());
  app.on('before-quit', () => { quitting = true; });
  app.on('will-quit', (event) => {
    // Log sessions that stay open count towards Cloudflare's limit, so they get a moment to end.
    if (ending || !sessions) return;
    ending = true;
    event.preventDefault();
    background?.end();
    void endWork().finally(() => app.exit());
  });

  void app.whenReady().then(async () => {
    vault = new Vault();
    await vault.load();
    // Chromium's network stack follows the Windows proxy and certificate settings.
    const ownFetch = ((url: string, init: RequestInit) => net.fetch(url, { ...init, credentials: 'omit', cache: 'no-store' })) as typeof fetch;
    anybody = new CloudflareClient(() => null, base, ownFetch);
    sessions = new Sessions((token) => new Session(token, (tell) => {
      const client = new CloudflareClient(() => token, base, ownFetch);
      const send = sendWith((options) => net.request(options));
      const uploads = new Uploads({ client, send, token: () => token, tell: (upload) => tell('uploads:progress', upload) });
      return {
        client,
        tails: new Tails(client, base === DEFAULT_BASE, (message) => tell('tail:message', message), base === DEFAULT_BASE ? undefined : new URL(base).origin.replace(/^http/, 'ws')),
        uploads,
        downloads: new Downloads({ client, buckets: uploads.buckets, tell: (saving) => tell('downloads:progress', saving) }),
        moves: new Moves({ client, send, tell: (move) => tell('data:progress', move) }),
      };
    }, (channel, message) => win?.webContents.send(channel, message)));

    updates = new Updates(updater(), app.getVersion(), join(app.getPath('userData'), 'updates.json'), (state) => win?.webContents.send('updates:change', state));
    updates.start();

    background = new Background({
      desktop: forTests ?? desktop(open),
      folder: app.getPath('userData'),
      open,
      update: () => {
        background!.lead({ section: 'updates' });
        void updates.check();
      },
      quit,
      send: (channel, message) => win?.webContents.send(channel, message),
    });
    startSession(vault.token);

    handle('auth:status', () => [sessions.current?.id, status()]);
    handle('auth:connect', connect);
    handle('auth:use', use);
    handle('auth:cancel', () => question.abort());
    handle('auth:rename', (id: string, name: string) => vault.rename(id, String(name)).then(status));
    handleWork('auth:suggest-name', (_session, name: string) => vault.suggestName(String(name)).then(status));
    handle('auth:remove', remove);
    handle('auth:check', check);
    handle('auth:running', () => sessions.current?.work ?? NOTHING);
    handle('auth:reload', reload);
    handleWork('api:request', ({ client }, req: ApiRequest) => client.request(req));
    // A test server has no such pictures, and tests never ask the real servers.
    handleWork('api:picture', (_session, url: unknown) => (base === DEFAULT_BASE ? picture(url, ownFetch) : null));
    handleWork('api:download', download);
    handleWork('r2:upload', (session, target: UploadTarget) => answered(uploadToR2(session, target)));
    handleWork('r2:choose-folder', (session, target: UploadTarget) => answered(chooseForR2(session, target)));
    handleWork('r2:dropped', ({ uploads }, paths: string[], target: UploadTarget) => answered(uploads.lookAt(paths, target)));
    handleWork('r2:send', ({ uploads }, id: string, existing: 'replace' | 'keep') => uploads.sendToBucket(id, existing));
    handleWork('r2:again', ({ uploads }, id: string) => uploads.again(id));
    handleWork('r2:unfinished', ({ uploads }, target: UploadTarget) => answered(uploads.unfinished(target)));
    handleWork('r2:clear', ({ uploads }, target: UploadTarget, upload: UnfinishedUpload) => answered(uploads.clearUnfinished(target, upload)));
    handleWork('r2:choose-download', (session, choice: BucketChoice) => answered(chooseFromR2(session, choice)));
    handleWork('r2:save', (session, id: string) => session.transfer('saved', (signal) => session.downloads.save(id, signal)));
    handleWork('r2:save-again', (session, id: string) => session.transfer('saved', (signal) => session.downloads.again(id, signal)));
    handleWork('r2:cancel-save', ({ downloads }, id: string) => downloads.cancel(id));
    handleWork('images:upload', uploadImages);
    handleWork('uploads:videos', uploadVideos);
    handleWork('uploads:choose-site', chooseSite);
    handleWork('uploads:deploy-site', ({ uploads }, site: Parameters<Uploads['deploy']>[0]) => uploads.deploy(site));
    handleWork('uploads:cancel', ({ uploads }, id: string) => uploads.cancel(id));
    handleWork('uploads:pause', ({ uploads }, id: string) => uploads.pause(id));
    handleWork('uploads:resume', ({ uploads }, id: string) => uploads.resume(id));
    handleWork('uploads:choose-file', chooseFile);
    handleWork('uploads:file', (session, id: string, path: string) => session.transfer('sent', (signal) => session.uploads.sendFile(id, path, signal)));
    handleWork('data:export-sql', (session, place: DataPlace, choice: SqlChoice) => exportData(session, `${place.name}.sql`, (file, signal) => session.moves!.exportSql(place, choice, file, signal)));
    handleWork('data:choose-sql', (session, place: DataPlace) => answered(chooseData(session, `Import into ${place.name}`, 'SQL', (file, signal) => session.moves!.chooseSql(file, place, signal))));
    handleWork('data:import-sql', (session, id: string, blind: boolean) => session.transfer('imported', (signal) => session.moves!.importSql(id, blind, signal)));
    handleWork('data:export-pairs', (session, place: DataPlace, prefix: string, total?: number) => exportData(session, `${place.name}.json`, (file, signal) => session.moves!.exportPairs(place, prefix, total, file, signal)));
    handleWork('data:choose-pairs', (session, place: DataPlace) => answered(chooseData(session, `Import into ${place.name}`, 'JSON', (file, signal) => session.moves!.choosePairs(file, place, signal))));
    handleWork('data:import-pairs', (session, id: string, existing: 'replace' | 'keep') => session.transfer('imported', (signal) => session.moves!.importPairs(id, existing !== 'replace', signal)));
    handleWork('data:cancel', ({ moves }, id: string) => moves!.cancel(id));
    handle('app:save-text', saveText);
    handleWork('tail:start', ({ tails }, accountId: string, target: TailTarget) => tails.start(accountId, target));
    handleWork('tail:stop', ({ tails }, id: string) => tails.stop(id));
    handle('updates:state', () => updates.state);
    handle('updates:check', () => updates.check());
    handle('updates:download', () => updates.download());
    handle('updates:install', installUpdate);
    handle('updates:auto', (on: boolean) => updates.setAuto(on));
    handle('background:state', () => background!.state);
    handle('background:set', (what: unknown, on: unknown) => background!.set(what, on));
    handle('background:test', () => background!.test());
    handle('background:told', (id: unknown) => background!.openTold(id));
    handle('background:page', () => background!.takePage());
    handle('background:section', () => background!.takeSection());
    handle('background:stay', () => { leaving = quitting = false; });
    handle('app:open-external', openExternal);
    handle('app:dark', setDark);
    handle('app:copy', copy);
    if (!inTray || !background.tray) createWindow();
  });
}
