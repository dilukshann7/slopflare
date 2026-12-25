import { randomUUID } from 'node:crypto';
import { readFile, stat } from 'node:fs/promises';
import { basename } from 'node:path';
import type { ApiResponse, ChosenFile, SitePlan, Upload } from '../shared/types';
import { buildUrl, type CloudflareClient } from './client';
import { deploySite, filesAllowed } from './deploy';
import type { pause } from './refused';
import { Refused } from './refused';
import type { Send } from './send';
import { readSite, type Site } from './site';
import { uploadVideo } from './video';

/** Where `uploadFile` may send a file to, and how large it may be. The interface names only the path, so nothing else can be reached. */
const FILE_TARGETS = [
  // A new version of a word list for data loss prevention. Cloudflare allows 1,000,000 cells per account.
  { path: /^\/accounts\/[0-9a-f]{32}\/dlp\/datasets\/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}\/upload\/\d{1,15}$/, limit: 50 * 1000 * 1000 },
];
export const fileTarget = (path: string) => FILE_TARGETS.find((t) => t.path.test(path));

interface Job {
  upload: Upload;
  stop: AbortController;
}

export interface UploadsOptions {
  client: CloudflareClient;
  send: Send;
  token: () => string | null;
  tell: (upload: Upload) => void;
  /** Tests do not wait. */
  wait?: typeof pause;
}

/** What to ask before the app closes while something is uploaded. */
export const closeQuestion = ({ running, publishing }: Pick<Uploads, 'running' | 'publishing'>) => (publishing ? {
  message: 'Cloudflare is already publishing the site.',
  detail: `It will probably go live even if you close Slopflare now.${running > publishing ? ' Everything else that is uploaded stops and has to start again from the beginning.' : ''}`,
  buttons: ['Close', 'Keep Slopflare open'],
} : {
  message: 'An upload is still running.',
  detail: 'If you close Slopflare now, the upload stops and has to start again from the beginning.',
  buttons: ['Stop the upload and close', 'Keep Slopflare open'],
});

/** Everything that this computer sends to Cloudflare in the background, and what the person chose for it. */
export class Uploads {
  private readonly jobs = new Map<string, Job>();
  private readonly ended = new Set<Promise<unknown>>();
  private site: { id: string; site: Site } | null = null;
  private file: { id: string; path: string } | null = null;

  constructor(private readonly options: UploadsOptions) {}

  get running() {
    return this.jobs.size;
  }

  /** How many sites Cloudflare is publishing. Nothing here can stop that any more. */
  get publishing() {
    return [...this.jobs.values()].filter(({ upload }) => upload.step === 'publish').length;
  }

  private token() {
    const token = this.options.token();
    if (!token) throw new Error('Not connected to Cloudflare');
    return token;
  }

  private add(kind: Upload['kind'], accountId: string, name: string, site?: Upload['site']): Job {
    const job: Job = { upload: { id: randomUUID(), kind, accountId, name, site, state: 'queued', sent: 0, total: 0 }, stop: new AbortController() };
    this.jobs.set(job.upload.id, job);
    this.options.tell({ ...job.upload });
    return job;
  }

  /** Runs one upload to its end. What happens is told on the way, and at the latest after the last change. */
  private async run({ upload, stop }: Job, work: (signal: AbortSignal, report: (p: Partial<Upload>) => void) => Promise<Partial<Upload> | void>): Promise<Upload> {
    let told = 0;
    const report = (change: Partial<Upload>, now = true) => {
      // What was still on its way when the upload ended does not start it again.
      if (!this.jobs.has(upload.id)) return;
      Object.assign(upload, change);
      if (!now && Date.now() - told < 150) return;
      told = Date.now();
      this.options.tell({ ...upload });
    };
    if (upload.state !== 'cancelled') {
      try {
        report({ state: 'active' });
        const result = await work(stop.signal, (change) => report(change, Object.keys(change).some((key) => key !== 'sent')));
        report({ ...result, state: 'done', sent: upload.total });
      } catch (error) {
        if (stop.signal.aborted) report({ state: 'cancelled' });
        else report({ state: 'error', failure: error instanceof Refused ? { status: error.status, errors: error.errors } : { status: 0, errors: [{ message: (error as Error).message }] } });
      }
    }
    this.jobs.delete(upload.id);
    return { ...upload };
  }

  /** Keeps track of work that quitting should not cut off at once. */
  private track<T>(work: Promise<T>): Promise<T> {
    const end = work.then(() => {}, () => {}).then(() => void this.ended.delete(end));
    this.ended.add(end);
    return work;
  }

  /** One after the other: together, they would only slow each other down. */
  async videos(accountId: string, files: string[]): Promise<Upload[]> {
    const { client, send, wait } = this.options;
    const token = this.token();
    const jobs = files.map((file) => this.add('video', accountId, basename(file)));
    const results: Upload[] = [];
    for (const [i, file] of files.entries()) {
      results.push(await this.track(this.run(jobs[i], (signal, report) => uploadVideo({ client, send, token, accountId, file, name: basename(file), signal, report, wait }))));
    }
    return results;
  }

  /** Looks into a folder. It stays here until the next one is chosen. */
  async lookInto(folder: string, { accountId, project }: { accountId: string; project: string }): Promise<SitePlan> {
    const site = await readSite(folder, () => filesAllowed(this.options.client, this.token(), accountId, project));
    this.site = { id: randomUUID(), site };
    return { ...site.plan, id: this.site.id };
  }

  async deploy({ id, accountId, project, branch, message }: { id: string; accountId: string; project: string; branch: string; message?: string }): Promise<Upload> {
    const { client, send, wait } = this.options;
    const token = this.token();
    if (this.site?.id !== id) throw new Error('Choose the folder again.');
    const { site } = this.site;
    if (site.plan.problems.length) throw new Error(site.plan.problems[0]);
    if (typeof branch !== 'string' || !branch.trim()) throw new Error('The branch is missing.');
    if ([...this.jobs.values()].some(({ upload: u }) => u.kind === 'site' && u.accountId === accountId && u.name === project)) throw new Error('Another upload to this project is still running.');
    return this.track(this.run(this.add('site', accountId, project, { folder: site.plan.folder, branch: branch.trim() }), async (signal, report) => {
      // What is published has to be what the person saw and agreed to.
      const now = await readSite(site.folder, async () => Infinity);
      if (JSON.stringify([now.files, now.parts]) !== JSON.stringify([site.files, site.parts])) throw new Error('The folder has changed since you chose it. Choose it again.');
      return deploySite({ client, send, token, accountId, project, branch: branch.trim(), message: message?.trim(), site, signal, report, wait });
    }));
  }

  async remember(path: string): Promise<ChosenFile> {
    const { size } = await stat(path);
    this.file = { id: randomUUID(), path };
    return { id: this.file.id, name: basename(path), size };
  }

  async sendFile(id: string, path: string): Promise<ApiResponse> {
    const { client, send } = this.options;
    const target = typeof path === 'string' ? fileTarget(path) : undefined;
    if (!target) throw new Error('Files cannot be sent to this address.');
    if (this.file?.id !== id) throw new Error('Choose the file again.');
    const token = this.token();
    const { size } = await stat(this.file.path);
    if (!size) throw new Error('This file is empty.');
    if (size > target.limit) throw new Error(`This file is larger than ${target.limit / 1e6} MB, the most that can be uploaded here.`);
    const body = await readFile(this.file.path);
    return client.answer((signal) => send({ method: 'POST', url: buildUrl(client.base, path).href, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/octet-stream' }, body, signal }));
  }

  cancel(id: string) {
    const job = this.jobs.get(id);
    // Nobody could tell whether the site is live if it was stopped while Cloudflare publishes it.
    if (!job || job.upload.step === 'publish') return;
    job.stop.abort();
    if (job.upload.state === 'queued') {
      job.upload.state = 'cancelled';
      this.options.tell({ ...job.upload });
    }
  }

  /** Stops everything, and waits until unfinished videos are deleted at Cloudflare. */
  async cancelAll() {
    for (const { stop } of this.jobs.values()) stop.abort();
    await Promise.all(this.ended);
  }
}
