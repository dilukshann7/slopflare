import type { Upload } from '../../../shared/types';
import { bytes } from './format';

export const isRunning = (u: Upload) => u.state === 'queued' || u.state === 'active' || u.state === 'waiting';

/** While Cloudflare publishes a site, nobody could tell whether stopping came in time. */
export const canCancel = (u: Upload) => isRunning(u) && u.step !== 'publish';

/** What disconnecting means for the uploads that are still running. */
export function whenDisconnected(list: Upload[]): string {
  const running = list.filter(isRunning);
  const publishing = running.filter((u) => u.step === 'publish').length;
  const stops = running.length > publishing && (publishing ? 'Everything else that is uploaded stops.' : 'The upload that is still running stops.');
  return [publishing > 0 && 'Cloudflare is already publishing the site. It will probably go live even if you disconnect now.', stops].filter(Boolean).join(' ');
}

/** Takes in what an upload tells about itself. One that was cancelled disappears. */
export function withUpdate(list: Upload[], u: Upload): Upload[] {
  if (u.state === 'cancelled') return list.filter((old) => old.id !== u.id);
  return list.some((old) => old.id === u.id) ? list.map((old) => (old.id === u.id ? u : old)) : [...list, u];
}

/** How far an upload is, in percent. */
export const share = (u: Upload) => (u.state === 'done' || u.step === 'publish' ? 100 : u.total ? Math.min(100, (u.sent / u.total) * 100) : 0);

export function progressText(u: Upload): string {
  if (u.state === 'queued') return 'Waiting for its turn';
  if (u.state === 'waiting') return 'Interrupted. Trying again soon';
  if (u.state === 'done') return 'Done';
  if (u.step === 'prepare') return `Reading file ${u.sent.toLocaleString('en-US')} of ${u.total.toLocaleString('en-US')}`;
  if (u.step === 'publish') return 'Publishing the site';
  if (u.step === 'send' && !u.total) return 'Cloudflare has all files already';
  return u.total ? `${bytes(u.sent)} of ${bytes(u.total)}` : 'Starting';
}

/** Names that Git allows for a branch and that make a readable address. */
export const validBranch = (name: string) => /^[a-z0-9]([a-z0-9._/-]{0,98}[a-z0-9])?$/i.test(name) && !/\.\.|\/\/|\.lock$/.test(name);
