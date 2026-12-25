import { app, BrowserWindow, clipboard, ClipboardItem, dialog, ipcMain, net, shell, type IpcMainInvokeEvent } from 'electron';
import electronUpdater from 'electron-updater';
import { randomUUID } from 'node:crypto';
import { createWriteStream, readFileSync, writeFileSync } from 'node:fs';
import { readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { pathToFileURL } from 'node:url';
import type { ApiRequest, UploadProgress, UploadTarget } from '../shared/types';
import { buildUrl, CloudflareClient, DEFAULT_BASE } from './client';
import { checkToken } from './connect';
import { isPage, markAsDownloaded, safeName } from './files';
import { typeOf } from './mime';
import { sendWith } from './send';
import { Tails } from './tail';
import { Updates, type Updater } from './updates';
import { closeQuestion, Uploads } from './uploads';
import { Vault } from './vault';

/** Limit of Cloudflare's object upload endpoint. */
const MAX_UPLOAD = 300 * 1000 * 1000;

// Pointing the app at another server is for tests only, so installed builds ignore it.
const base = (!app.isPackaged && process.env.SLOPFLARE_API_BASE) || DEFAULT_BASE;
const rendererFile = join(import.meta.dirname, '../renderer/index.html');
const devUrl = app.isPackaged ? undefined : process.env.ELECTRON_RENDERER_URL;

let win: BrowserWindow | null = null;
let vault: Vault;
let client: CloudflareClient;
let tails: Tails;
let uploads: Uploads;
let updates: Updates;
/** The user agreed already that uploads may stop. */
let leaving = false;

const boundsFile = () => join(app.getPath('userData'), 'window.json');

function readBounds(): Partial<Electron.Rectangle> & { maximized?: boolean } {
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

function createWindow() {
  const { maximized, width = 1320, height = 860 } = readBounds();
  win = new BrowserWindow({
    width,
    height,
    minWidth: 940,
    minHeight: 600,
    show: false,
    title: 'Slopflare',
    backgroundColor: '#f1f2f4',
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
    if (uploads.running && !leaving && !mayStopUploads(win)) return event.preventDefault();
    const { width, height } = win.getNormalBounds();
    try {
      writeFileSync(boundsFile(), JSON.stringify({ width, height, maximized: win.isMaximized() }));
    } catch {
      // Losing the window size is harmless.
    }
  });
  win.on('closed', () => {
    win = null;
  });

  // The window only ever shows the bundled interface.
  win.webContents.on('will-navigate', (event) => event.preventDefault());
  win.webContents.setWindowOpenHandler(({ url }) => {
    void openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.session.setPermissionRequestHandler((_wc, _permission, done) => done(false));

  // loadFile does not encode "%" and "#", so the window would stay empty in a folder with such a name.
  void win.loadURL(devUrl ?? pathToFileURL(rendererFile).href);
}

const mayStopUploads = (window: BrowserWindow) => dialog.showMessageBoxSync(window, {
  type: 'question',
  ...closeQuestion(uploads),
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

async function connect(input: string) {
  const checked = await checkToken(client, input);
  if ('error' in checked) return { ok: false, ...checked, status: vault.status() };
  await vault.save(checked);
  return { ok: true, status: vault.status() };
}

/** Closes the live logs and stops uploads, but never waits long for the network. */
const endWork = () => Promise.race([Promise.allSettled([tails.stopAll(), uploads.cancelAll()]), new Promise((done) => setTimeout(done, 1500))]);

async function disconnect() {
  // The requests that end the logs and uploads have the token already, so nothing has to wait for them.
  const ended = endWork();
  const warning = await vault.clear().then(
    () => undefined,
    () => `The saved token could not be deleted from this computer. Delete this file yourself, or Slopflare connects again at the next start: ${vault.file}`,
  );
  await ended;
  return { ...vault.status(), warning };
}

/** Windows keeps text with this format out of the clipboard history, and does not send it to other devices. */
const PRIVATE = 'electron application/osclipboard;format="ExcludeClipboardContentFromMonitorProcessing"';

const copy = (text: string, secret?: boolean) =>
  secret ? clipboard.write([new ClipboardItem({ 'text/plain': String(text), [PRIVATE]: '1' })]) : clipboard.writeText(String(text));

async function download(req: ApiRequest, suggestedName: string) {
  const picked = await dialog.showSaveDialog(win!, { defaultPath: join(app.getPath('downloads'), safeName(suggestedName)) });
  if (picked.canceled || !picked.filePath) return null;

  // Written beside the target first, so a failed download never replaces an existing file.
  const partial = `${picked.filePath}.${randomUUID().slice(0, 8)}.part`;
  try {
    const res = await client.raw({ ...req, method: 'GET' });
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
    await pipeline(Readable.fromWeb(res.body as never), createWriteStream(partial));
    await markAsDownloaded(partial);
    await rename(partial, picked.filePath);
    return { ok: true, path: picked.filePath };
  } catch (e) {
    await rm(partial, { force: true });
    return { ok: false, error: (e as Error).message };
  }
}

const MIME: Record<string, string> = {
  avif: 'image/avif', css: 'text/css', csv: 'text/csv', gif: 'image/gif', gz: 'application/gzip', html: 'text/html',
  ico: 'image/x-icon', jpeg: 'image/jpeg', jpg: 'image/jpeg', js: 'text/javascript', json: 'application/json',
  md: 'text/markdown', mjs: 'text/javascript', mp3: 'audio/mpeg', mp4: 'video/mp4', pdf: 'application/pdf',
  png: 'image/png', svg: 'image/svg+xml', txt: 'text/plain', wasm: 'application/wasm', wav: 'audio/wav',
  webm: 'video/webm', webp: 'image/webp', woff: 'font/woff', woff2: 'font/woff2', xml: 'application/xml', zip: 'application/zip',
};

async function uploadFile(file: string, target: UploadTarget, report: (p: Partial<UploadProgress>) => void) {
  const { size } = await stat(file);
  report({ total: size });
  if (size > MAX_UPLOAD) throw new Error('Larger than the 300 MB limit of the Cloudflare API');
  const token = vault.token;
  if (!token) throw new Error('Not connected to Cloudflare');

  const key = target.prefix + basename(file);
  const path = ['accounts', target.accountId, 'r2/buckets', target.bucket, 'objects'].join('/');
  const url = buildUrl(base, `/${path}/${encodeURIComponent(key)}`);
  const data = await readFile(file);

  await new Promise<void>((resolve, reject) => {
    const request = net.request({ method: 'PUT', url: url.href, redirect: 'error' });
    request.setHeader('Authorization', `Bearer ${token}`);
    request.setHeader('Content-Type', MIME[file.split('.').pop()!.toLowerCase()] ?? typeOf(basename(file)));
    if (target.jurisdiction && target.jurisdiction !== 'default') {
      request.setHeader('cf-r2-jurisdiction', target.jurisdiction);
    }
    const timer = setInterval(() => {
      const progress = request.getUploadProgress();
      if (progress.started) report({ sent: progress.current });
    }, 150);
    const finish = (error?: Error) => {
      clearInterval(timer);
      if (error) reject(error);
      else resolve();
    };
    request.on('error', finish);
    request.on('response', (response) => {
      let text = '';
      response.on('data', (chunk) => (text += chunk));
      response.on('error', finish);
      response.on('end', () => {
        if (response.statusCode >= 200 && response.statusCode < 300) return finish();
        let message = `Cloudflare returned HTTP ${response.statusCode}`;
        try {
          message = JSON.parse(text).errors?.[0]?.message ?? message;
        } catch {
          // Not JSON: keep the status.
        }
        finish(new Error(message));
      });
    });
    request.end(data);
  });
}

/** Limit of Cloudflare Images for one picture. */
const MAX_IMAGE = 10 * 1000 * 1000;

async function uploadImages(accountId: string) {
  const picked = await dialog.showOpenDialog(win!, {
    properties: ['openFile', 'multiSelections'],
    filters: [{ name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'avif'] }],
  });
  if (picked.canceled) return null;
  const errors: string[] = [];
  for (const file of picked.filePaths) {
    const name = basename(file);
    try {
      if ((await stat(file)).size > MAX_IMAGE) throw new Error('larger than the 10 MB limit of Cloudflare Images');
      const res = await client.upload(`/accounts/${encodeURIComponent(accountId)}/images/v1`, name, await readFile(file), MIME[name.split('.').pop()!.toLowerCase()]);
      if (!res.ok) throw new Error(res.errors[0].message);
    } catch (e) {
      errors.push(`${name}: ${(e as Error).message}`);
    }
  }
  return { uploaded: picked.filePaths.length - errors.length, errors };
}

/** What Stream takes: https://developers.cloudflare.com/stream/uploading-videos/ */
const VIDEOS = ['mp4', 'm4v', 'mov', 'qt', 'mkv', 'webm', 'avi', 'flv', 'mpg', 'mpeg', 'ts', 'm2ts', 'mts', 'mxf', 'lxf', 'gxf', '3gp'];

async function uploadVideos(accountId: string) {
  const picked = await dialog.showOpenDialog(win!, { title: 'Upload videos', buttonLabel: 'Upload', properties: ['openFile', 'multiSelections'], filters: [{ name: 'Videos', extensions: VIDEOS }, { name: 'All files', extensions: ['*'] }] });
  return picked.canceled ? null : uploads.videos(accountId, picked.filePaths);
}

async function chooseSite(target: { accountId: string; project: string }) {
  const picked = await dialog.showOpenDialog(win!, { title: 'Choose the folder of your site', buttonLabel: 'Choose folder', properties: ['openDirectory'] });
  return picked.canceled ? null : uploads.lookInto(picked.filePaths[0], target);
}

async function chooseFile(extensions: string[]) {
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

/** Asks about files that are in the bucket already. Resolves to null if cancelled. */
async function withoutUnwanted(files: string[], target: UploadTarget): Promise<string[] | null> {
  const path = `/${['accounts', target.accountId, 'r2/buckets', target.bucket, 'objects'].join('/')}`;
  const existing: string[] = [];
  for (const file of files) {
    const key = target.prefix + basename(file);
    const res = await client.request<{ key: string }[]>({ path, query: { prefix: key, per_page: 1 }, jurisdiction: target.jurisdiction });
    if (!res.ok) throw new Error(`Could not check which files exist already: ${res.errors[0].message}`);
    if (res.result?.some((object) => object.key === key)) existing.push(file);
  }
  if (!existing.length) return files;
  const one = existing.length === 1;
  const { response } = await dialog.showMessageBox(win!, {
    type: 'question',
    message: one ? `${basename(existing[0])} is already in this folder.` : `${existing.length} of these files are already in this folder.`,
    detail: `${one ? '' : `${existing.slice(0, 10).map((f) => basename(f)).join('\n')}${existing.length > 10 ? `\nand ${existing.length - 10} more` : ''}\n\n`}Replacing a file cannot be undone.`,
    buttons: ['Replace', files.length > existing.length ? 'Upload only the new files' : 'Keep the existing files', 'Cancel'],
    defaultId: 2,
    cancelId: 2,
    noLink: true,
  });
  if (response === 0) return files;
  const fresh = files.filter((file) => !existing.includes(file));
  return response === 1 && fresh.length ? fresh : null;
}

async function uploadToR2(target: UploadTarget) {
  const picked = await dialog.showOpenDialog(win!, { properties: ['openFile', 'multiSelections'] });
  if (picked.canceled) return null;
  const files = await withoutUnwanted(picked.filePaths, target);
  if (!files) return null;
  let failed = 0;
  // One at a time: each file is held in memory while it is sent.
  for (const file of files) {
    const progress: UploadProgress = { ...target, id: randomUUID(), name: basename(file), sent: 0, total: 0, state: 'active' };
    const report = (p: Partial<UploadProgress>) => {
      Object.assign(progress, p);
      win?.webContents.send('r2:progress', { ...progress });
    };
    try {
      await uploadFile(file, target, report);
      report({ state: 'done', sent: progress.total });
    } catch (e) {
      failed++;
      report({ state: 'error', error: (e as Error).message });
    }
  }
  return { uploaded: files.length - failed, failed };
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

/** The installer starts before the app closes, so the question about uploads has to come first. */
function installUpdate() {
  if (uploads.running && win && !mayStopUploads(win)) return false;
  leaving = true;
  updates.install();
  return true;
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.setAppUserModelId('dev.slopflare.app');
  app.on('second-instance', () => {
    if (win?.isMinimized()) win.restore();
    win?.focus();
  });
  app.on('window-all-closed', () => app.quit());
  let ending = false;
  app.on('will-quit', (event) => {
    // Log sessions that stay open count towards Cloudflare's limit, so they get a moment to end.
    if (ending || !tails) return;
    ending = true;
    event.preventDefault();
    void endWork().finally(() => app.exit());
  });

  void app.whenReady().then(async () => {
    vault = new Vault();
    await vault.load();
    // Chromium's network stack follows the Windows proxy and certificate settings.
    client = new CloudflareClient(() => vault.token, base, ((url: string, init: RequestInit) =>
      net.fetch(url, { ...init, credentials: 'omit', cache: 'no-store' })) as typeof fetch);

    tails = new Tails(client, base === DEFAULT_BASE, (message) => win?.webContents.send('tail:message', message));
    uploads = new Uploads({ client, send: sendWith((options) => net.request(options)), token: () => vault.token, tell: (upload) => win?.webContents.send('uploads:progress', upload) });

    updates = new Updates(updater(), app.getVersion(), join(app.getPath('userData'), 'updates.json'), (state) => win?.webContents.send('updates:change', state));
    updates.start();

    handle('auth:status', () => vault.status());
    handle('auth:connect', connect);
    handle('auth:disconnect', disconnect);
    handle('api:request', (req: ApiRequest) => client.request(req));
    handle('api:download', download);
    handle('r2:upload', uploadToR2);
    handle('images:upload', uploadImages);
    handle('uploads:videos', uploadVideos);
    handle('uploads:choose-site', chooseSite);
    handle('uploads:deploy-site', (site: Parameters<Uploads['deploy']>[0]) => uploads.deploy(site));
    handle('uploads:cancel', (id: string) => uploads.cancel(id));
    handle('uploads:choose-file', chooseFile);
    handle('uploads:file', (id: string, path: string) => uploads.sendFile(id, path));
    handle('app:save-text', saveText);
    handle('tail:start', (accountId: string, script: string) => tails.start(accountId, script));
    handle('tail:stop', (id: string) => tails.stop(id));
    handle('updates:state', () => updates.state);
    handle('updates:check', () => updates.check());
    handle('updates:download', () => updates.download());
    handle('updates:install', installUpdate);
    handle('updates:auto', (on: boolean) => updates.setAuto(on));
    handle('app:open-external', openExternal);
    handle('app:copy', copy);
    createWindow();
  });
}
