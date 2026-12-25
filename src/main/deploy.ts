import { readFile } from 'node:fs/promises';
import { extname, join } from 'node:path';
import type { ApiRequest, Upload } from '../shared/types';
import { blake3 } from './blake3';
import { buildUrl, type CloudflareClient } from './client';
import { typeOf } from './mime';
import { pause, Refused, resultOf } from './refused';
import type { Send } from './send';
import { MAX_FILES, type Site, type SiteFile } from './site';

/** Files that are sent together. Wrangler allows more, but three of these groups are in memory at once. */
export const GROUP_BYTES = 25 * 1024 * 1024;
export const GROUP_FILES = 1000;
const LANES = 3;
const TRIES = 5;
const LOGIN_EXPIRED = 8000013;
const UNKNOWN_ERROR = 8000000;

export interface SiteJob {
  client: CloudflareClient;
  send: Send;
  token: string;
  accountId: string;
  project: string;
  /** Uploads for the project's production branch go live, all others become a preview. */
  branch: string;
  message?: string;
  site: Site;
  signal: AbortSignal;
  report: (progress: Pick<Partial<Upload>, 'step' | 'state' | 'sent' | 'total'>) => void;
  /** Tests do not wait. */
  wait?: typeof pause;
}

interface Deployment {
  id: string;
  url?: string;
  aliases?: string[] | null;
  environment?: string;
  latest_stage?: { name?: string; status?: string } | null;
}

/** The name of a file's content at Cloudflare: https://developers.cloudflare.com/api/resources/pages/subresources/projects/subresources/deployments/methods/create/ */
export const assetHash = (data: Buffer, name: string) => blake3(Buffer.from(data.toString('base64') + extname(name).slice(1))).slice(0, 32);

const projectPath = (accountId: string, project: string) => `/accounts/${encodeURIComponent(accountId)}/pages/projects/${encodeURIComponent(project)}`;

/** A login for the files of one project. It says how many files the account may upload and when it ends. */
async function uploadLogin(client: CloudflareClient, token: string, accountId: string, project: string, signal?: AbortSignal) {
  const { jwt } = await resultOf(client.request<{ jwt: string }>({ path: `${projectPath(accountId, project)}/upload-token` }, token, signal), signal);
  let claims: { exp?: unknown; max_file_count_allowed?: unknown } = {};
  try {
    claims = JSON.parse(Buffer.from(jwt.split('.')[1], 'base64url').toString('utf8')) ?? {};
  } catch {
    // Then the limits for everybody apply, as in Wrangler.
  }
  return { jwt, ends: typeof claims.exp === 'number' ? claims.exp * 1000 : Infinity, files: typeof claims.max_file_count_allowed === 'number' ? claims.max_file_count_allowed : MAX_FILES };
}

export const filesAllowed = async (client: CloudflareClient, token: string, accountId: string, project: string) => (await uploadLogin(client, token, accountId, project)).files;

export interface Asset extends SiteFile {
  hash: string;
}

/** Splits files into groups, large files first and spread evenly, so that small sites use all connections too. */
export function groupsOf(files: Asset[]): Asset[][] {
  const groups = Array.from({ length: LANES }, () => ({ files: [] as Asset[], bytes: 0 }));
  [...files].sort((a, b) => b.size - a.size).forEach((file, n) => {
    const order = groups.map((_, i) => groups[(i + n) % groups.length]);
    let group = order.find((g) => g.bytes + file.size <= GROUP_BYTES && g.files.length < GROUP_FILES);
    if (!group) groups.push((group = { files: [], bytes: 0 }));
    group.files.push(file);
    group.bytes += file.size;
  });
  return groups.map((g) => g.files).filter((g) => g.length);
}

/** Publishes a folder in the same steps as `wrangler pages deploy`. */
export async function deploySite(job: SiteJob): Promise<Pick<Upload, 'url' | 'unfinished'>> {
  const { client, token, accountId, project, site, signal, report } = job;
  const { files } = site;
  let login = await uploadLogin(client, token, accountId, project, signal);
  if (files.length > login.files) throw new Error(`This folder has ${files.length.toLocaleString('en-US')} files. Cloudflare takes ${login.files.toLocaleString('en-US')} per upload from this account.`);

  report({ step: 'prepare', sent: 0, total: files.length });
  const assets: Asset[] = [];
  for (const file of files) {
    signal.throwIfAborted();
    assets.push({ ...file, hash: assetHash(await readFile(join(site.folder, file.path)), file.path) });
    report({ sent: assets.length });
  }

  /** Repeats a request with a new login or after a pause, as long as that can help. */
  const persist = async <T>(attempt: (jwt: string) => Promise<T>, onTrouble?: (error: Refused) => void): Promise<T> => {
    for (let tries = 0; ; tries++) {
      try {
        return await attempt(login.jwt);
      } catch (error) {
        signal.throwIfAborted();
        if (!(error instanceof Refused) || tries === TRIES) throw error;
        if (error.errors.some((e) => e.code === LOGIN_EXPIRED) || Date.now() >= login.ends) {
          login = await uploadLogin(client, token, accountId, project, signal);
          continue;
        }
        if (!error.passing) throw error;
        onTrouble?.(error);
        report({ state: 'waiting' });
        await (job.wait ?? pause)(2 ** tries * 1000, signal);
        report({ state: 'active' });
      }
    }
  };
  /** Requests about files take the login for them, not the API token. */
  const assetsCall = <T>(path: string, body: unknown) => persist((jwt) => resultOf(client.request<T>({ method: 'POST', path: `/pages/assets/${path}`, body }, jwt, signal), signal));

  const unique = [...new Map(assets.map((a) => [a.hash, a])).values()];
  const hashes = unique.map((a) => a.hash);
  if (hashes.length) {
    const missing = new Set(await assetsCall<string[]>('check-missing', { hashes }));
    await sendFiles(job, unique.filter((a) => missing.has(a.hash)), persist);
    // Only tells Cloudflare to keep the files for the next upload, so a failure does not matter.
    await assetsCall('upsert-hashes', { hashes }).catch(() => signal.throwIfAborted());
  }

  signal.throwIfAborted();
  return publish(job, assets);
}

async function sendFiles({ client, send, site, signal: cancel, report }: SiteJob, files: Asset[], persist: <T>(attempt: (jwt: string) => Promise<T>, onTrouble?: (error: Refused) => void) => Promise<T>) {
  const total = files.reduce((sum, f) => sum + f.size, 0);
  report({ step: 'send', sent: 0, total });
  const groups = groupsOf(files);
  const sent = groups.map(() => 0);
  const url = buildUrl(client.base, '/pages/assets/upload').href;
  // When one group fails for good, the others stop as well.
  const stop = new AbortController();
  const signal = AbortSignal.any([cancel, stop.signal]);
  let lanes = LANES;
  let next = 0;

  const sendGroup = async (n: number) => {
    const size = groups[n].reduce((sum, f) => sum + f.size, 0);
    const progress = (part: number) => {
      sent[n] = size * part;
      report({ sent: Math.round(sent.reduce((a, b) => a + b, 0)) });
    };
    const body = Buffer.from(JSON.stringify(await Promise.all(groups[n].map(async (file) => {
      const data = await readFile(join(site.folder, file.path));
      // Cloudflare would keep the wrong content under this name, also for later uploads.
      if (assetHash(data, file.path) !== file.hash) throw new Error(`${file.path} changed while the site was uploaded. Upload it again when no other program changes the folder.`);
      return { key: file.hash, value: data.toString('base64'), metadata: { contentType: typeOf(file.path) }, base64: true };
    }))));
    await persist((jwt) => {
      progress(0);
      return resultOf(client.answer(() => send({ method: 'POST', url, headers: { Authorization: `Bearer ${jwt}`, 'Content-Type': 'application/json' }, body, onSent: (bytes) => progress(Math.min(1, bytes / body.length)), signal })), signal);
    }, (error) => {
      // Cloudflare is busy: go on with one group at a time.
      if ([502, 503, 504, 524].includes(error.status)) lanes = 1;
    });
    progress(1);
  };
  const lane = async (_: unknown, n: number) => {
    while (next < groups.length && n < lanes) await sendGroup(next++);
  };
  try {
    await Promise.all(Array.from({ length: LANES }, lane));
  } catch (error) {
    stop.abort(error);
    throw error;
  }
}

async function publish({ client, token, accountId, project, branch, message, site, signal, report, wait = pause }: SiteJob, assets: Asset[]): Promise<Pick<Upload, 'url' | 'unfinished'>> {
  // From here on the upload cannot be cancelled: nobody could tell whether the site is live.
  report({ step: 'publish', sent: 0, total: 0 });
  const path = `${projectPath(accountId, project)}/deployments`;
  const request: ApiRequest = {
    method: 'POST',
    path,
    form: { manifest: JSON.stringify(Object.fromEntries(assets.map((a) => [`/${a.path}`, a.hash]))), branch, ...(message ? { commit_message: message } : {}) },
    files: site.parts,
  };
  let made: Deployment;
  for (let tries = 1; ; tries++) {
    try {
      made = await resultOf(client.request<Deployment>(request, token));
      break;
    } catch (error) {
      if (!(error instanceof Refused && error.errors.some((e) => e.code === UNKNOWN_ERROR)) || tries === 3) throw error;
      await wait(2 ** tries * 1000, signal);
    }
  }

  const deployment = `${path}/${encodeURIComponent(made.id)}`;
  let now = made;
  for (let tries = 0; tries < 5 && !finished(now); tries++) {
    await wait(2 ** tries * 1000, signal);
    const res = await client.request<Deployment>({ path: deployment }, token);
    if (res.ok && res.result) now = res.result;
  }
  if (now.latest_stage?.status === 'failure') {
    const logs = await client.request<{ data?: { line?: string }[] }>({ path: `${deployment}/history/logs` }, token);
    throw new Error(logs.result?.data?.at(-1)?.line ?? 'Cloudflare could not publish the site. The build log of this deployment may tell why.');
  }
  return { url: now.aliases?.find((alias) => alias.endsWith('.pages.dev')) ?? now.url, unfinished: !finished(now) };
}

const finished = ({ latest_stage: stage }: Deployment) => stage?.status === 'failure' || (stage?.name === 'deploy' && stage.status === 'success');
