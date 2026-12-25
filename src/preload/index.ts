import { contextBridge, ipcRenderer } from 'electron';
import type { Bridge, TailMessage, UpdateState, Upload, UploadProgress } from '../shared/types';

/** Electron puts the name of the channel in front of every error, which means nothing to people. */
const invoke = (channel: string, ...args: unknown[]) =>
  ipcRenderer.invoke(channel, ...args).catch((e: Error) => {
    throw new Error(e.message.replace(/^Error invoking remote method '[^']*': (\w*Error: )?/, ''));
  });

const bridge: Bridge = {
  auth: {
    status: () => invoke('auth:status'),
    connect: (token) => invoke('auth:connect', token),
    disconnect: () => invoke('auth:disconnect'),
  },
  request: (req) => invoke('api:request', req),
  download: (req, name) => invoke('api:download', req, name),
  uploadToR2: (target) => invoke('r2:upload', target),
  onUploadProgress: (cb) => {
    const listener = (_: unknown, p: UploadProgress) => cb(p);
    ipcRenderer.on('r2:progress', listener);
    return () => ipcRenderer.off('r2:progress', listener);
  },
  uploadImages: (accountId) => invoke('images:upload', accountId),
  uploadVideos: (accountId) => invoke('uploads:videos', accountId),
  chooseSite: (target) => invoke('uploads:choose-site', target),
  deploySite: (site) => invoke('uploads:deploy-site', site),
  onUpload: (cb) => {
    const listener = (_: unknown, u: Upload) => cb(u);
    ipcRenderer.on('uploads:progress', listener);
    return () => ipcRenderer.off('uploads:progress', listener);
  },
  cancelUpload: (id) => invoke('uploads:cancel', id),
  chooseFile: (extensions) => invoke('uploads:choose-file', extensions),
  uploadFile: (id, path) => invoke('uploads:file', id, path),
  saveText: (text, name) => invoke('app:save-text', text, name),
  tail: {
    start: (accountId, script) => invoke('tail:start', accountId, script),
    stop: (id) => invoke('tail:stop', id),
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
  openExternal: (url) => invoke('app:open-external', url),
  copy: (text, secret) => invoke('app:copy', text, secret),
};

contextBridge.exposeInMainWorld('slopflare', bridge);
