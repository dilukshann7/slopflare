import { randomUUID } from 'node:crypto';
import { readFile, stat } from 'node:fs/promises';
import { basename } from 'node:path';
import type { ApiResponse, BucketPlan, ChosenFile, SitePlan, UnfinishedUpload, Upload, UploadTarget } from '../shared/types';
import { buildUrl, type CloudflareClient } from './client';
import { deploySite, filesAllowed } from './deploy';
import { Hold, Turns } from './hold';
import { lookAt, markExisting, nameIn, replaced, some, uploadFiles, type BucketJob, type LocalFile } from './r2-upload';
import { typeOf } from './mime';
import type { pause } from './refused';
import { Refused } from './refused';
import { Buckets } from './s3';
import type { Send } from './send';
import { readSite, type Site } from './site';
import { uploadVideo } from './video';

/** Types that Cloudflare names for files to Markdown, and that Wrangler's list lacks. */
const MORE_TYPES: Record<string, string> = { xlsm: 'application/vnd.ms-excel.sheet.macroenabled.12', xlsb: 'application/vnd.ms-excel.sheet.binary.macroenabled.12', numbers: 'application/vnd.apple.numbers' };

interface FileTarget {
  path: RegExp;
  limit: number;
  /** The file goes into this field of a form. Without it, the file is the whole body. */
  field?: string;
  /** The only names that the file may have. The name is then sent as "file_name" too. */
  names?: string[];
}

/** Where `uploadFile` may send a file to, and how large it may be. The interface names only the path, so nothing else can be reached. */
const FILE_TARGETS: FileTarget[] = [
  // A new version of a word list for data loss prevention. Cloudflare allows 1,000,000 cells per account.
  { path: /^\/accounts\/[0-9a-f]{32}\/dlp\/datasets\/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}\/upload\/\d{1,15}$/, limit: 50 * 1000 * 1000 },
  { path: /^\/accounts\/[0-9a-f]{32}\/ai\/tomarkdown$/, limit: 50 * 1000 * 1000, field: 'files' },
  // The two files of a fine-tuned model.
  { path: /^\/accounts\/[0-9a-f]{32}\/ai\/finetunes\/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}\/finetune-assets$/, limit: 300 * 1000 * 1000, field: 'file', names: ['adapter_config.json', 'adapter_model.safetensors'] },
  // A file for the storage of an AI Search instance. Cloudflare takes 4 MiB for most kinds, and 10 MiB for plain text.
  { path: /^\/accounts\/[0-9a-f]{32}\/ai-search\/namespaces\/[a-z0-9]([a-z0-9-]{0,26}[a-z0-9])?\/instances\/[a-z0-9_]+(-[a-z0-9_]+)*\/items$/, limit: 10 * 1024 * 1024, field: 'file' },
];
export const fileTarget = (path: string) => FILE_TARGETS.find((t) => t.path.test(path));

interface Job {
  upload: Upload;
  stop: AbortController;
  /** Files for a bucket can be paused. */
  hold?: Hold;
  /** The names in the bucket that are still going to be taken. */
  coming?: Set<string>;
}

/** Files that a person chose for a bucket, and has agreed to or not yet. */
interface Batch {
  id: string;
  target: UploadTarget;
  files: LocalFile[];
  /** Its name, if the files are those of one folder. */
  folder?: string;
}

export interface UploadsOptions {
  client: CloudflareClient;
  send: Send;
  token: () => string | null;
  tell: (upload: Upload) => void;
  /** Tests do not wait, and have small files. */
  wait?: typeof pause;
  sizes?: BucketJob['sizes'];
}

/** What to ask before the app closes while files are on their way. `saving` counts downloads of several files. */
export const closeQuestion = ({ running, publishing, saving = 0, importing = 0 }: Pick<Uploads, 'running' | 'publishing'> & { saving?: number; importing?: number }) => (!running && saving ? {
  message: 'Files are still being saved.',
  detail: 'If you close Slopflare now, the download stops. Files that are complete stay, and the others are not saved.',
  buttons: ['Stop the download and close', 'Keep Slopflare open'],
} : publishing ? {
  message: 'Cloudflare is already publishing the site.',
  detail: `It will probably go live even if you close Slopflare now.${running > publishing ? ' Everything else that is uploaded stops and has to start again from the beginning.' : ''}`,
  buttons: ['Close', 'Keep Slopflare open'],
} : importing && importing === running ? {
  message: 'Data is still being imported.',
  detail: 'If you close Slopflare now, you do not see how it ends. What Cloudflare has already got is imported, and the rest is not.',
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
  private batch: Batch | null = null;
  private readonly turns = new Turns();
  /** What is left of uploads that failed, by their ID. */
  private readonly rest = new Map<string, Batch>();
  readonly buckets: Buckets;

  constructor(private readonly options: UploadsOptions) {
    this.buckets = new Buckets(options.client, options.send, options.token);
  }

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

  private add(kind: Upload['kind'], accountId: string, name: string, more?: Pick<Upload, 'site' | 'r2'> & { total?: number }): Job {
    const job: Job = { upload: { id: randomUUID(), kind, accountId, name, state: 'queued', sent: 0, total: 0, ...more }, stop: new AbortController() };
    this.jobs.set(job.upload.id, job);
    this.options.tell({ ...job.upload });
    return job;
  }

  private change({ upload }: Job, change: Partial<Upload>) {
    // What was still on its way when the upload ended does not start it again.
    if (!this.jobs.has(upload.id)) return;
    Object.assign(upload, change);
    this.options.tell({ ...upload });
  }

  /** Runs one upload to its end. What happens is told on the way, and at the latest after the last change. */
  private async run(job: Job, work: (signal: AbortSignal, report: (p: Partial<Upload>) => void) => Promise<Partial<Upload> | void>): Promise<Upload> {
    const { upload, stop } = job;
    let told = 0;
    const report = (change: Partial<Upload>, now = true) => {
      if (!now && Date.now() - told < 150) return void Object.assign(upload, change);
      told = Date.now();
      this.change(job, change);
    };
    if (upload.state !== 'cancelled') {
      try {
        report({ state: 'active' });
        const result = await work(stop.signal, (change) => report(change, Object.keys(change).some((key) => key !== 'sent' && key !== 'r2')));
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

  /** The names that uploads to this bucket are still going to take, also if they wait or are paused. */
  private coming({ accountId, bucket, jurisdiction = 'default' }: UploadTarget): Set<string> {
    const here = [...this.jobs.values()].filter(({ upload: { accountId: account, r2 }, stop }) => account === accountId && r2?.bucket === bucket && r2.jurisdiction === jurisdiction && !stop.signal.aborted);
    return new Set(here.flatMap((job) => [...(job.coming ?? [])]));
  }

  /** Looks through files and folders for a bucket. They stay here until the next ones are chosen. */
  async lookAt(paths: string[], place: UploadTarget): Promise<BucketPlan> {
    // R2 compares names in this form but lists them as they were uploaded. Otherwise the folder would not be what the names of its files begin with.
    const target = { ...place, prefix: place.prefix.normalize() };
    const { files, plan } = await lookAt(paths, target);
    // Asked first, because a file may arrive while the bucket is looked at.
    const coming = this.coming(target);
    const complete = plan.problems.length > 0 || (await markExisting(this.options.client, target, files));
    for (const file of files) if (coming.has(file.key)) file.exists = true;
    // Not those that arrived while the bucket was looked at.
    const still = this.coming(target), own = files.filter((file) => still.has(file.key));
    if (own.length) plan.notes.push(`${some(own.map((file) => nameIn(file.key, target.prefix)))} ${own.length === 1 ? 'is' : 'are'} still on ${own.length === 1 ? 'its' : 'their'} way to this bucket from another upload. If ${own.length === 1 ? 'that one arrives' : 'those arrive'} later, ${own.length === 1 ? 'it' : 'they'} may replace what you upload now.`);
    this.batch = { id: randomUUID(), target, files, folder: plan.entries.length === 1 && plan.entries[0].files !== undefined ? plan.entries[0].name : undefined };
    return { ...plan, ...replaced(files, target, complete), id: this.batch.id };
  }

  /** Uploads what `lookAt` has found. */
  async sendToBucket(id: string, existing: 'replace' | 'keep'): Promise<Upload> {
    const { batch } = this;
    if (batch?.id !== id) throw new Error('Choose the files again.');
    this.batch = null;
    const files = existing === 'replace' ? batch.files : batch.files.filter((f) => f.exists === false);
    if (!files.length) throw new Error('There is nothing to upload.');
    return this.toBucket({ ...batch, files });
  }

  /** Sends what is left of an upload that failed. */
  async again(id: string): Promise<Upload> {
    const batch = this.rest.get(id);
    if (!batch) throw new Error('Choose the files again.');
    this.rest.delete(id);
    return this.toBucket(batch);
  }

  /** One batch after the other. A paused one makes place for the next. */
  private toBucket(batch: Batch): Promise<Upload> {
    const { client, send, wait, sizes } = this.options;
    const { target, files, folder } = batch;
    const token = this.token();
    const job = this.add('r2', target.accountId, folder ?? (files.length === 1 ? nameIn(files[0].key, target.prefix) : `${files.length.toLocaleString('en-US')} files`), {
      r2: { bucket: target.bucket, jurisdiction: target.jurisdiction ?? 'default', files: files.length, done: 0, problems: [], failed: 0 },
      total: files.reduce((sum, file) => sum + file.size, 0),
    });
    const coming = (job.coming = new Set(files.map((file) => file.key)));
    const left = new Set(files);
    return this.track((async () => {
      // Whoever cancels while it waits for its turn is told so below.
      const hold = (job.hold = new Hold(job.stop.signal, this.turns, (change) => this.change(job, change)));
      await hold.start().catch(() => {});
      try {
        return await this.run(job, async (signal, report) => {
          try {
            await uploadFiles({ client, send, token, buckets: this.buckets, target, files, flow: hold, report, wait, sizes, ended: (file, arrived) => { coming.delete(file.key); if (arrived) left.delete(file); } });
          } finally {
            if (left.size && !signal.aborted) {
              this.rest.set(job.upload.id, { ...batch, files: [...left] });
              report({ again: true });
            }
          }
        });
      } finally {
        hold.end();
      }
    })());
  }

  pause(id: string) {
    const job = this.jobs.get(id);
    if (job?.upload.state === 'active' || job?.upload.state === 'waiting') job.hold?.pause();
  }

  async resume(id: string) {
    await this.jobs.get(id)?.hold?.resume();
  }

  /** Large files that never arrived completely, from this app or another. */
  async unfinished(target: Omit<UploadTarget, 'prefix'>): Promise<{ list: UnfinishedUpload[]; more: boolean }> {
    const { list, more } = await (await this.buckets.open(target)).unfinished();
    return { list: list.map((u) => ({ ...u, running: this.buckets.running.has(u.uploadId) || undefined })), more };
  }

  async clearUnfinished(target: Omit<UploadTarget, 'prefix'>, { key, uploadId }: Pick<UnfinishedUpload, 'key' | 'uploadId'>) {
    if (this.buckets.running.has(uploadId)) throw new Error('Slopflare is still sending this file. Cancel the upload instead.');
    await (await this.buckets.open(target)).abort(key, uploadId);
    return null;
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
    return this.track(this.run(this.add('site', accountId, project, { site: { folder: site.plan.folder, branch: branch.trim() } }), async (signal, report) => {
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

  async sendFile(id: string, path: string, stop?: AbortSignal): Promise<ApiResponse> {
    const { client, send } = this.options;
    const target = typeof path === 'string' ? fileTarget(path) : undefined;
    if (!target) throw new Error('Files cannot be sent to this address.');
    if (this.file?.id !== id) throw new Error('Choose the file again.');
    const token = this.token();
    const { size } = await stat(this.file.path);
    if (!size) throw new Error('This file is empty.');
    if (size > target.limit) throw new Error(`This file is larger than ${Math.floor(target.limit / 1e6)} MB, the most that can be uploaded here.`);
    const name = basename(this.file.path);
    if (target.names && !target.names.includes(name)) throw new Error(`Only files called ${target.names.join(' or ')} can be uploaded here.`);
    let body: Buffer = await readFile(this.file.path);
    let type = 'application/octet-stream';
    if (target.field) {
      const form = new FormData();
      form.append(target.field, new Blob([new Uint8Array(body)], { type: MORE_TYPES[name.split('.').pop()!.toLowerCase()] ?? typeOf(name) }), name);
      if (target.names) form.append('file_name', name);
      const packed = new Response(form);
      type = packed.headers.get('content-type')!;
      body = Buffer.from(await packed.arrayBuffer());
    }
    return client.answer((signal) => send({ method: 'POST', url: buildUrl(client.base, path).href, headers: { Authorization: `Bearer ${token}`, 'Content-Type': type }, body, signal: stop ? AbortSignal.any([signal, stop]) : signal }));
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
