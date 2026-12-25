import type { Dirent } from 'node:fs';
import { lstat, readdir, readFile } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import type { Module, SitePlan } from '../shared/types';

/** Limits of Pages: https://developers.cloudflare.com/pages/platform/limits/ */
export const MAX_FILES = 20_000;
/** On paid plans. A folder with more files is not looked through to the end. */
const MOST_FILES = 100_000;
export const MAX_FILE = 25 * 1024 * 1024;

export interface SiteFile {
  /** Below the folder, with "/" on every system. */
  path: string;
  size: number;
  mtime: number;
}

export interface Site {
  folder: string;
  files: SiteFile[];
  /** What goes along with the deployment instead of being a file of the site. */
  parts: Module[];
  plan: Omit<SitePlan, 'id'>;
}

const SETTINGS = ['_headers', '_redirects', '_routes.json', '_worker.js'];
const CODE = /\.[cm]?[jt]sx?$/i;

/** Wrangler leaves out the same files, except for those that often hold passwords: it would publish them. */
function reason(name: string, top: boolean): string | undefined {
  if (name === 'node_modules') return 'Packages, only needed to build the site';
  if (name === '.git') return 'History of the source code';
  if (name === '.DS_Store') return 'Made by macOS';
  if (name === '.wrangler') return 'Working files of Wrangler';
  if (top && name === 'functions') return 'Pages Functions, not part of the site itself';
  if (/^\.(env|dev\.vars)(\..+)?$|^\.npmrc$/i.test(name)) return 'May hold passwords';
}

/** On Windows, a list calls everything a link that some other program looks after, also the files and folders of OneDrive and Dropbox. Asking for the entry itself tells what it is. If Windows cannot open it, as with links that Linux made, it stays a link. */
export const kindOf = async (entry: Dirent, path: string) => (entry.isSymbolicLink() ? lstat(path).catch(() => entry) : entry);
export const LINK = 'A link to another place';

const mib = (size: number) => `${(size / 1024 ** 2).toFixed(1).replace('.0', '')} MiB`;
const some = (list: string[], text: (name: string) => string) => [...list.slice(0, 5).map(text), ...(list.length > 5 ? [`The same goes for ${list.length - 5} more files.`] : [])];

/** Looks through a folder and says what an upload would do. Nothing is sent. `limit` tells how many files the account may upload; it is only asked if the folder has more than every account may. */
export async function readSite(folder: string, limit: () => Promise<number> = async () => MAX_FILES): Promise<Site> {
  const files: SiteFile[] = [];
  const skipped: SitePlan['skipped'] = [];
  const settings = new Set<string>();
  const problems: string[] = [];
  const notes: string[] = [];
  const top = await readdir(folder, { withFileTypes: true });

  const walk = async (dir: string, entries: typeof top) => {
    for (const entry of entries.sort((a, b) => (a.name < b.name ? -1 : 1))) {
      if (files.length > MOST_FILES) return;
      const path = dir + entry.name;
      const kind = await kindOf(entry, join(folder, path));
      const why = reason(entry.name, !dir) ?? (kind.isSymbolicLink() ? LINK : kind.isFile() || kind.isDirectory() ? undefined : 'Not a file');
      if (why) skipped.push({ path, why });
      else if (!dir && SETTINGS.includes(entry.name) && kind.isFile()) settings.add(entry.name);
      else if (!dir && entry.name === '_worker.js') problems.push('_worker.js is a folder here. Only Wrangler can put it together, so upload this site with Wrangler.');
      else if (kind.isDirectory()) await walk(`${path}/`, await readdir(join(folder, path), { withFileTypes: true }));
      else {
        const { size, mtimeMs } = await lstat(join(folder, path));
        files.push({ path, size, mtime: mtimeMs });
      }
    }
  };
  await walk('', top);
  const links = skipped.filter((s) => s.why === LINK).map((s) => s.path);
  if (links.length) notes.push(`${links.length === 1 ? '1 link to another place is' : `${links.length} links to other places are`} left out: ${links.slice(0, 5).join(', ')}${links.length > 5 ? ' and others' : ''}. If the site needs ${links.length === 1 ? 'it' : 'them'}, copy the files themselves into this folder.`);

  const text = async (name: string) => (settings.has(name) ? (await readFile(join(folder, name))).toString('utf8') : '');
  const worker = await text('_worker.js');
  const parts: Module[] = [];
  for (const name of ['_headers', '_redirects']) {
    const content = await text(name);
    if (content) parts.push({ name, type: 'text/plain', text: content });
  }
  if (settings.has('_worker.js')) {
    if (Buffer.byteLength(worker) > MAX_FILE) problems.push(`_worker.js is too large (${mib(Buffer.byteLength(worker))}). Pages takes up to 25 MiB.`);
    if (!worker.trim()) problems.push('_worker.js is empty.');
    if (/(\bfrom|\bimport)\s*\(?\s*["']\.{1,2}\//.test(worker)) notes.push('_worker.js uses code from other files. Slopflare only sends _worker.js itself, so that code would be missing. Bundle it into one file first, or use Wrangler.');
    parts.push({ name: '_worker.js', type: 'application/javascript+module', text: worker });
    const routes = await text('_routes.json');
    const wrong = settings.has('_routes.json') && wrongRoutes(routes);
    if (wrong) problems.push(`_routes.json: ${wrong}`);
    else if (routes) parts.push({ name: '_routes.json', type: 'application/json', text: routes });
  } else {
    if (settings.delete('_routes.json')) skipped.push({ path: '_routes.json', why: 'Only used together with _worker.js' });
    if (await hasCode(join(folder, 'functions'))) problems.push('This folder has Pages Functions in “functions”. They have to be built first, which only Wrangler can do. Without them, parts of the site would not work. Upload this site with Wrangler.');
    else if (await hasCode(join(dirname(folder), 'functions'))) notes.push('There is a “functions” folder beside this one. If these are the Pages Functions of the site, use Wrangler: Slopflare uploads the site without them.');
    if (files.length && !files.some((f) => f.path.toLowerCase() === 'index.html')) {
      notes.push(files.some((f) => f.path === 'package.json')
        ? 'This looks like the source code of a site. Choose the folder that its build makes, often named dist, build, out or public.'
        : 'There is no index.html at the top of this folder, so the site has no start page.');
    }
  }

  if (!files.length && !worker) problems.push('There is nothing to upload in this folder.');
  const large = new Map(files.filter((f) => f.size > MAX_FILE).map((f) => [f.path, f.size]));
  problems.push(...some([...large.keys()], (path) => `${path} is too large (${mib(large.get(path)!)}). Pages takes files up to 25 MiB.`));
  if (files.length > MOST_FILES) problems.push('This folder has more than 100,000 files. That is more than Pages takes on any plan.');
  else if (files.length > MAX_FILES) {
    const most = await limit();
    if (files.length > most) problems.push(`This folder has ${files.length.toLocaleString('en-US')} files. Cloudflare takes ${most.toLocaleString('en-US')} per upload from this account.`);
  }

  return {
    folder,
    files,
    parts,
    plan: { folder: basename(folder) || folder, files: files.length, bytes: files.reduce((sum, f) => sum + f.size, 0), entries: entriesOf(files), skipped, settings: [...settings], problems, notes },
  };
}

/** What Wrangler would build. Other files in the folder mean nothing. */
async function hasCode(folder: string): Promise<boolean> {
  try {
    for (const entry of await readdir(folder, { withFileTypes: true })) {
      const path = join(folder, entry.name), kind = await kindOf(entry, path);
      if (kind.isDirectory() ? await hasCode(path) : kind.isFile() && CODE.test(entry.name)) return true;
    }
  } catch {
    // There is no such folder, or it cannot be read.
  }
  return false;
}

export function entriesOf(files: Pick<SiteFile, 'path' | 'size'>[]): SitePlan['entries'] {
  const found = new Map<string, SitePlan['entries'][number]>();
  for (const { path, size } of files) {
    const [name, more] = path.split('/', 2);
    const entry = found.get(name) ?? { name, files: more === undefined ? undefined : 0, bytes: 0 };
    entry.bytes += size;
    if (entry.files !== undefined) entry.files++;
    found.set(name, entry);
  }
  return [...found.values()].sort((a, b) => Number(b.files !== undefined) - Number(a.files !== undefined));
}

/** The same checks as in Wrangler. */
export function wrongRoutes(text: string): string | undefined {
  let routes: { version?: unknown; include?: unknown; exclude?: unknown } | null;
  try {
    routes = JSON.parse(text);
  } catch {
    return 'This is not valid JSON.';
  }
  const { version, include, exclude } = routes ?? {};
  if (version !== 1 || !Array.isArray(include) || !Array.isArray(exclude)) return 'It needs "version": 1 and the lists "include" and "exclude".';
  const rules: unknown[] = [...include, ...exclude];
  if (!include.length) return '"include" needs at least one rule.';
  if (rules.length > 100) return `It has ${rules.length} rules. The limit is 100.`;
  for (const rule of rules) {
    if (typeof rule !== 'string' || !rule.startsWith('/')) return `The rule ${JSON.stringify(rule)} has to start with a slash.`;
    if (rule.length > 100) return `The rule ${rule.slice(0, 40)}… is longer than 100 characters.`;
  }
  for (const list of [include, exclude] as string[][]) {
    for (const wide of list.filter((rule) => rule.endsWith('/*'))) {
      const covered = list.find((rule) => rule !== wide && rule.startsWith(wide.slice(0, -1)));
      if (covered) return `The rule ${wide} already covers ${covered}.`;
    }
  }
}
