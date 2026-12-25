import type { ApiResponse } from '../shared/types';

/** A request that Cloudflare refused, or did not get: then the status is 0. */
export class Refused extends Error {
  readonly status: number;
  readonly errors: ApiResponse['errors'];

  constructor({ status, errors }: Pick<ApiResponse, 'status' | 'errors'>) {
    super(errors[0]?.message ?? `Cloudflare returned HTTP ${status}`);
    this.status = status;
    this.errors = errors;
  }

  /** The same request may work a moment later. */
  get passing() {
    return this.status === 0 || this.status === 408 || this.status === 429 || this.status >= 500;
  }
}

/** The content of an answer. Throws if there is none, or if the person cancelled meanwhile. */
export async function resultOf<T>(answer: Promise<ApiResponse<T>>, signal?: AbortSignal): Promise<T> {
  const res = await answer;
  signal?.throwIfAborted();
  if (!res.ok) throw new Refused(res);
  return res.result as T;
}

/** Waits, but not longer than until the person cancels. */
export const pause = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    signal.throwIfAborted();
    const stop = () => {
      clearTimeout(timer);
      reject(signal.reason);
    };
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', stop);
      resolve();
    }, ms);
    signal.addEventListener('abort', stop, { once: true });
  });
