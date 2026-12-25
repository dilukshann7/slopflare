import { readFileSync, writeFileSync } from 'node:fs';
import type { UpdateState } from '../shared/types';

/** What is used of electron-updater. */
export interface Updater {
  autoDownload: boolean;
  autoInstallOnAppQuit: boolean;
  disableWebInstaller: boolean;
  requestHeaders: Record<string, string> | null;
  logger: unknown;
  on(event: 'download-progress', listener: (progress: { percent: number }) => void): unknown;
  on(event: 'error', listener: (error: Error) => void): unknown;
  checkForUpdates(): Promise<{ isUpdateAvailable: boolean; updateInfo: { version: string } } | null>;
  downloadUpdate(): Promise<unknown>;
  quitAndInstall(silent: boolean, runAfter: boolean): void;
}

const FIRST = 10_000;
const EVERY = 12 * 60 * 60 * 1000;

/** Looks for new versions on GitHub. Downloading and installing one only happens when the user says so. */
export class Updates {
  #state: UpdateState;
  #timers: NodeJS.Timeout[] = [];

  /** Without an updater, for example while developing, this copy stays as it is. `file` keeps the choice of the user. */
  constructor(private updater: Updater | undefined, version: string, private file: string, private tell: (state: UpdateState) => void) {
    this.#state = { version, supported: !!updater, auto: this.#readAuto(), step: 'idle' };
    if (!updater) return;
    updater.autoDownload = false;
    updater.autoInstallOnAppQuit = false;
    updater.disableWebInstaller = true;
    updater.logger = null;
    // The library would send a lasting number with every request, by which GitHub could tell this computer from others.
    updater.requestHeaders = { 'x-user-staging-id': 'none' };
    updater.on('download-progress', ({ percent }) => { if (this.#state.step === 'downloading') this.#set({ percent: Math.floor(percent) }); });
    // The same errors reject the calls below. Without a listener, they would end the app.
    updater.on('error', () => {});
  }

  get state() { return { ...this.#state }; }

  #readAuto() {
    try {
      return JSON.parse(readFileSync(this.file, 'utf8')).auto !== false;
    } catch {
      return true;
    }
  }

  #set(change: Partial<UpdateState>) {
    this.#state = { ...this.#state, ...change };
    this.tell(this.state);
  }

  start(first = FIRST, every = EVERY) {
    if (!this.updater) return;
    const look = () => { if (this.#state.auto) void this.check(true); };
    this.#timers = [setTimeout(look, first), setInterval(look, every)];
  }

  stop() {
    this.#timers.forEach(clearTimeout);
  }

  setAuto(auto: boolean) {
    writeFileSync(this.file, JSON.stringify({ auto: auto === true }));
    this.#set({ auto: auto === true });
    return this.state;
  }

  /** `quiet` is for checks that nobody asked for. They only say something if there is a new version. */
  async check(quiet = false) {
    const { step, next } = this.#state;
    if (!this.updater || ['checking', 'downloading', 'ready'].includes(step)) return this.state;
    if (!quiet) this.#set({ step: 'checking', error: undefined });
    try {
      const found = await this.updater.checkForUpdates();
      // Meanwhile the user may have started the download of what an earlier check found.
      if (quiet && this.#state.step !== step) return this.state;
      if (found?.isUpdateAvailable) this.#set({ step: 'available', next: found.updateInfo.version, error: undefined });
      else this.#set({ step: quiet ? 'idle' : 'current', next: undefined, error: undefined });
    } catch (error) {
      if (!quiet) this.#set({ step: next ? 'available' : 'idle', error: said(error, 'Slopflare could not look for a new version.') });
    }
    return this.state;
  }

  async download() {
    if (!this.updater || this.#state.step !== 'available') return this.state;
    this.#set({ step: 'downloading', percent: 0, error: undefined });
    try {
      await this.updater.downloadUpdate();
      this.#set({ step: 'ready', percent: undefined });
    } catch (error) {
      this.#set({ step: 'available', percent: undefined, error: said(error, 'The new version could not be downloaded, so nothing was changed.') });
    }
    return this.state;
  }

  /** Closes the app, installs what was downloaded, and opens it again. */
  install() {
    if (this.updater && this.#state.step === 'ready') this.updater.quitAndInstall(true, true);
  }
}

/** The library puts whole answers with their headers into its messages. */
function said(error: unknown, what: string) {
  const { message = '', code } = error as Error & { code?: string };
  if (code === 'ERR_CHECKSUM_MISMATCH') return `${what} The file is not the one that was published.`;
  if (/ERR_(INTERNET_DISCONNECTED|NAME_NOT_RESOLVED|PROXY|CONNECTION|TIMED_OUT|NETWORK)|ECONN|ENOTFOUND/.test(message)) return `${what} GitHub could not be reached.`;
  const line = message.split('\n')[0].slice(0, 200);
  return line ? `${what} ${line}` : what;
}
