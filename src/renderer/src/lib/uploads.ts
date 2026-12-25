import type { BucketFiles, Running, Upload } from '../../../shared/types';
import { bytes } from './format';

export const files = (n: number) => `${n.toLocaleString('en-US')} ${n === 1 ? 'file' : 'files'}`;

/** How much of the files is through. */
export const amount = ({ files: all, done }: Pick<BucketFiles, 'files' | 'done'>, moved: number, total: number) => [all > 1 && `${done.toLocaleString('en-US')} of ${files(all)}`, total > 0 && `${bytes(moved)} of ${bytes(total)}`].filter(Boolean).join(', ') || 'Starting';

export const isRunning = (u: Upload) => u.state === 'queued' || u.state === 'active' || u.state === 'waiting' || u.state === 'paused';

/** While Cloudflare publishes a site, nobody could tell whether stopping came in time. */
export const canCancel = (u: Upload) => isRunning(u) && u.step !== 'publish';

/** What a change of the login means for the work that is still running. `changing`: the answer to a change is not there yet. */
export function whenDisconnected({ uploads, publishing, downloads, imports = 0 }: Running, changing = false): string {
  return [
    publishing > 0 && 'Cloudflare is already publishing the site. It will probably go live even if you go on.',
    uploads > publishing && (publishing ? 'Everything else that is uploaded stops.' : 'The upload that is still running stops.'),
    downloads > 0 && 'The file that is still being saved stops, and nothing of it is kept.',
    imports > 0 && 'An import is still running. You do not see how it ends, and what Cloudflare has already got stays there.',
    changing && 'A change is still on its way to Cloudflare. It may not be completed.',
  ].filter(Boolean).join(' ');
}

/** Takes in what an upload or a download tells about itself. One that was cancelled disappears. */
export function withUpdate<T extends { id: string; state: string }>(list: T[], u: T): T[] {
  if (u.state === 'cancelled') return list.filter((old) => old.id !== u.id);
  return list.some((old) => old.id === u.id) ? list.map((old) => (old.id === u.id ? u : old)) : [...list, u];
}

/** How far an upload is, in percent. */
export const share = (u: Upload) => (u.state === 'done' || u.step === 'publish' ? 100 : u.total ? Math.min(100, (u.sent / u.total) * 100) : 0);

export function progressText(u: Upload): string {
  if (u.state === 'queued') return 'Waiting for its turn';
  if (u.state === 'waiting') return 'Interrupted. Trying again soon';
  if (u.state === 'paused') return 'Paused';
  if (u.state === 'done') return 'Done';
  if (u.r2) return amount(u.r2, u.sent, u.total);
  if (u.step === 'prepare') return `Reading file ${u.sent.toLocaleString('en-US')} of ${u.total.toLocaleString('en-US')}`;
  if (u.step === 'publish') return 'Publishing the site';
  if (u.step === 'send' && !u.total) return 'Cloudflare has all files already';
  return u.total ? `${bytes(u.sent)} of ${bytes(u.total)}` : 'Starting';
}

/** Names that Git allows for a branch and that make a readable address. */
export const validBranch = (name: string) => /^[a-z0-9]([a-z0-9._/-]{0,98}[a-z0-9])?$/i.test(name) && !/\.\.|\/\/|\.lock$/.test(name);
