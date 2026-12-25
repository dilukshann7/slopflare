import { contextBridge, ipcRenderer, webUtils } from 'electron';
import type { AuthStatus, BackgroundState, Bridge, Download, Move, TailMessage, UpdateState, Upload } from '../shared/types';

/** Electron puts the name of the channel in front of every error, which means nothing to people. */
const invoke = (channel: string, ...args: unknown[]) =>
  ipcRenderer.invoke(channel, ...args).catch((e: Error) => {
    throw new Error(e.message.replace(/^Error invoking remote method '[^']*': (\w*Error: )?/, ''));
  });

/**
 * The login that this page works with. It never changes: another login gets a new page. The main
 * process refuses requests that name an earlier one, so what this page still does after a change
 * never reaches Cloudflare with the next token.
 */
let session: string | undefined;
const work = (channel: string, ...args: unknown[]) => invoke(channel, session, ...args);

const bridge: Bridge = {
  auth: {
    status: async () => {
      const [id, status] = (await invoke('auth:status')) as [string | undefined, AuthStatus];
      session ??= id;
      return status;
    },
    connect: (token, options) => invoke('auth:connect', token, options),
    use: (id) => invoke('auth:use', id),
    cancel: () => invoke('auth:cancel'),
    rename: (id, name) => invoke('auth:rename', id, name),
    suggestName: (name) => work('auth:suggest-name', name),
    remove: (id) => invoke('auth:remove', id),
    check: () => invoke('auth:check'),
    running: () => invoke('auth:running'),
    reload: () => invoke('auth:reload'),
  },
  request: (req) => work('api:request', req),
  picture: (url) => work('api:picture', url),
  download: (req, name) => work('api:download', req, name),
  uploadToR2: (target) => work('r2:upload', target),
  chooseForR2: (target) => work('r2:choose-folder', target),
  // Only a file that was dropped or chosen has a place on the computer. The page never gets to name one, nor to see it.
  dropForR2: (files, target) => work('r2:dropped', files.map((file) => webUtils.getPathForFile(file)).filter(Boolean), target),
  sendToR2: (id, existing) => work('r2:send', id, existing),
  pauseUpload: (id) => work('uploads:pause', id),
  resumeUpload: (id) => work('uploads:resume', id),
  uploadAgain: (id) => work('r2:again', id),
  unfinishedInR2: (target) => work('r2:unfinished', target),
  clearUnfinished: (target, upload) => work('r2:clear', target, upload),
  chooseFromR2: (choice) => work('r2:choose-download', choice),
  saveFromR2: (id) => work('r2:save', id),
  saveAgain: (id) => work('r2:save-again', id),
  cancelDownload: (id) => work('r2:cancel-save', id),
  onDownload: (cb) => {
    const listener = (_: unknown, d: Download) => cb(d);
    ipcRenderer.on('downloads:progress', listener);
    return () => ipcRenderer.off('downloads:progress', listener);
  },
  uploadImages: (accountId) => work('images:upload', accountId),
  uploadVideos: (accountId) => work('uploads:videos', accountId),
  chooseSite: (target) => work('uploads:choose-site', target),
  deploySite: (site) => work('uploads:deploy-site', site),
  onUpload: (cb) => {
    const listener = (_: unknown, u: Upload) => cb(u);
    ipcRenderer.on('uploads:progress', listener);
    return () => ipcRenderer.off('uploads:progress', listener);
  },
  cancelUpload: (id) => work('uploads:cancel', id),
  chooseFile: (extensions) => work('uploads:choose-file', extensions),
  uploadFile: (id, path) => work('uploads:file', id, path),
  data: {
    exportSql: (place, choice) => work('data:export-sql', place, choice),
    chooseSql: (place) => work('data:choose-sql', place),
    importSql: (id, blind) => work('data:import-sql', id, blind),
    exportPairs: (place, prefix, total) => work('data:export-pairs', place, prefix, total),
    choosePairs: (place) => work('data:choose-pairs', place),
    importPairs: (id, existing) => work('data:import-pairs', id, existing),
    cancel: (id) => work('data:cancel', id),
    onMove: (cb) => {
      const listener = (_: unknown, m: Move) => cb(m);
      ipcRenderer.on('data:progress', listener);
      return () => ipcRenderer.off('data:progress', listener);
    },
  },
  saveText: (text, name) => invoke('app:save-text', text, name),
  tail: {
    start: (accountId, target) => work('tail:start', accountId, target),
    stop: (id) => work('tail:stop', id),
    onMessage: (cb) => {
      const listener = (_: unknown, m: TailMessage) => cb(m);
      ipcRenderer.on('tail:message', listener);
      return () => ipcRenderer.off('tail:message', listener);
    },
  },
  updates: {
    state: () => invoke('updates:state'),
    check: () => invoke('updates:check'),
    download: () => invoke('updates:download'),
    install: () => invoke('updates:install'),
    setAuto: (on) => invoke('updates:auto', on),
    onChange: (cb) => {
      const listener = (_: unknown, s: UpdateState) => cb(s);
      ipcRenderer.on('updates:change', listener);
      return () => ipcRenderer.off('updates:change', listener);
    },
  },
  setDark: (dark) => invoke('app:dark', dark),
  background: {
    state: () => invoke('background:state'),
    set: (what, on) => invoke('background:set', what, on),
    onChange: (cb) => {
      const listener = (_: unknown, s: BackgroundState) => cb(s);
      ipcRenderer.on('background:change', listener);
      return () => ipcRenderer.off('background:change', listener);
    },
    test: () => invoke('background:test'),
    openTold: (id) => invoke('background:told', id),
    wantedPage: () => invoke('background:page'),
    wantedSettings: () => invoke('background:section'),
    onWanted: (cb) => {
      const listener = () => cb();
      ipcRenderer.on('background:wanted', listener);
      return () => ipcRenderer.off('background:wanted', listener);
    },
    stay: () => invoke('background:stay'),
  },
  openExternal: (url) => invoke('app:open-external', url),
  copy: (text, secret) => invoke('app:copy', text, secret),
};

contextBridge.exposeInMainWorld('slopflare', bridge);
