/** Files on their way to and from a bucket: what is kept of them outside of the page, and what the page says about them. */
import { useSyncExternalStore } from 'react';
import type { BucketPlan, Download, DownloadPlan, Upload } from '../../../shared/types';
import { amount, files, withUpdate } from './uploads';

/** Work with files goes on when its page is left, so it is kept outside of it. What failed stays until the user hides it. */
export function keep<T extends { id: string; state: string }>(listen: (cb: (item: T) => void) => unknown) {
  let list: T[] = [];
  // The answer to a request can be here before the last message about it.
  const hidden = new Set<string>();
  const watchers = new Set<() => void>();
  const change = (next: T[]) => { list = next; watchers.forEach((w) => w()); };
  listen((item) => { if (!hidden.has(item.id)) change(withUpdate(list, item)); });
  const watch = (cb: () => void) => { watchers.add(cb); return () => { watchers.delete(cb); }; };
  return {
    use: () => useSyncExternalStore(watch, () => list),
    now: () => list,
    hide: (ids: string[]) => { ids.forEach((id) => hidden.add(id)); change(list.filter((item) => !hidden.has(item.id))); },
  };
}

/** What a notice says at the end. */
export interface News {
  ok?: string;
  error?: string;
}

export function uploadNews({ state, leftover, r2 }: Pick<Upload, 'state' | 'leftover' | 'r2'>): News {
  const { bucket, done, failed } = r2!;
  if (state === 'cancelled') return {
    ok: done ? `Upload cancelled. ${files(done)} had arrived before and ${done === 1 ? 'stays' : 'stay'} in ${bucket}` : undefined,
    error: leftover ? `Parts of a file could not be deleted at Cloudflare. The settings of ${bucket} list them under unfinished uploads.` : undefined,
  };
  if (state === 'error') return { error: `The upload to ${bucket} stopped. The bucket's page shows why.` };
  return {
    ok: done ? (done === 1 ? 'File uploaded' : `${files(done)} uploaded`) : undefined,
    error: failed ? `${files(failed)} could not be uploaded to ${bucket}. The bucket's page shows why.` : undefined,
  };
}

export function downloadNews({ state, folder, r2: { bucket, files: all, done, failed } }: Pick<Download, 'state' | 'folder' | 'r2'>): News {
  if (state === 'cancelled') return { ok: done ? `Download cancelled. ${files(done)} ${done === 1 ? 'is' : 'are'} in ${folder} already` : undefined };
  if (state === 'error') return { error: `The download from ${bucket} stopped. The bucket's page shows why.` };
  return {
    ok: done ? `${done === 1 ? 'File' : files(done)} saved to ${folder}` : all ? undefined : `Empty folder saved to ${folder}`,
    // Some of them may be on this computer, but unpacked.
    error: failed ? `${files(failed)} could not be saved as ${failed === 1 ? 'it is' : 'they are'} in ${bucket}. The bucket's page shows why.` : undefined,
  };
}

export const downloading = (d: Pick<Download, 'state'>) => d.state === 'active' || d.state === 'waiting';

export function downloadText({ state, saved, total, r2 }: Pick<Download, 'state' | 'saved' | 'total' | 'r2'>): string {
  if (state === 'waiting') return 'Interrupted. Trying again soon';
  if (state === 'done' && !r2.failed) return `${files(r2.done)} saved`;
  return state === 'error' || state === 'done' ? `${r2.done.toLocaleString('en-US')} of ${files(r2.files)} saved${r2.failed ? ' unchanged' : ''}` : amount(r2, saved, total);
}

/** There is nothing to decide, and nothing that the person has to know before files are saved. */
export const plain = ({ bytes: size, free, renamed, problems, notes }: DownloadPlan) => !renamed && !problems.length && !notes.length && !tooSmall({ bytes: size, free });
export const tooSmall = ({ bytes: size, free }: Pick<DownloadPlan, 'bytes' | 'free'>) => free !== undefined && free < size;

/** How many files an upload sends, with and without those that replace others. */
export const sends = (plan: Pick<BucketPlan, 'files' | 'replaces'>, existing: 'replace' | 'keep') => (existing === 'keep' ? plan.files - plan.replaces : plan.files);
