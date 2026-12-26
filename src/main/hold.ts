import type { Upload } from '../shared/types';
import type { Refused } from './refused';

/** Waits for something, but not longer than until the signal ends. */
const until = <T>(work: Promise<T>, signal: AbortSignal) =>
  new Promise<T>((resolve, reject) => {
    signal.throwIfAborted();
    const stop = () => reject(signal.reason);
    signal.addEventListener('abort', stop, { once: true });
    work.then(resolve, reject).finally(() => signal.removeEventListener('abort', stop));
  });

/** Lets one after the other pass, in the order in which they came. */
export class Turns {
  private last: Promise<void> = Promise.resolve();

  /** Resolves when everybody before is through, to what has to be called at the end. */
  async take(signal: AbortSignal): Promise<() => void> {
    const before = this.last;
    let over!: () => void;
    const mine = new Promise<void>((resolve) => { over = resolve; });
    this.last = before.then(() => mine);
    try {
      await until(before, signal);
    } catch (error) {
      over();
      throw error;
    }
    return over;
  }
}

/** What an upload has to ask while it runs. */
export interface Flow {
  /** Ends when the person cancels, or the login ends. */
  signal: AbortSignal;
  /** Resolves as soon as the upload may go on, to a signal that also ends with the next pause. */
  ready(): Promise<AbortSignal>;
  /** Pauses the upload without the person, who gets to see why. */
  pause(failure: Refused): void;
}

/** An upload that can be paused. It makes place for the next one meanwhile. */
export class Hold implements Flow {
  private halt = new AbortController();
  private paused: { over: Promise<void>; go: () => void; resuming?: boolean } | null = null;
  private leave = () => {};

  constructor(readonly signal: AbortSignal, private readonly turns: Turns, private readonly report: (change: Partial<Upload>) => void) {}

  async start() {
    this.leave = await this.turns.take(this.signal);
  }

  end() {
    this.leave();
  }

  async ready() {
    while (this.paused) await until(this.paused.over, this.signal);
    this.signal.throwIfAborted();
    return AbortSignal.any([this.signal, this.halt.signal]);
  }

  pause(failure?: Refused) {
    if (this.paused || this.signal.aborted) return;
    let go!: () => void;
    const over = new Promise<void>((resolve) => { go = resolve; });
    this.paused = { over, go };
    this.halt.abort(new Error('Paused'));
    this.halt = new AbortController();
    this.leave();
    this.report({ state: 'paused', failure: failure && { status: failure.status, errors: failure.errors } });
  }

  async resume() {
    const { paused } = this;
    if (!paused || paused.resuming) return;
    paused.resuming = true;
    this.report({ state: 'queued', failure: undefined });
    try {
      await this.start();
    } catch {
      // It was cancelled while it waited for its turn.
      return;
    }
    this.paused = null;
    this.report({ state: 'active' });
    paused.go();
  }
}

/** Does several things at once, but never more than `lanes`. After a failure, everything else stops too. */
export async function inLanes(lanes: number, count: number, work: (n: number, stop: AbortSignal) => Promise<void>) {
  const stop = new AbortController();
  let next = 0;
  const lane = async () => {
    while (next < count && !stop.signal.aborted) {
      try {
        await work(next++, stop.signal);
      } catch (error) {
        // Only the first reason counts: the others follow from it.
        if (!stop.signal.aborted) stop.abort(error);
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(lanes, count) }, lane));
  stop.signal.throwIfAborted();
}

/** Does the first thing alone, and then several at once. If the token may not do it, one refusal is enough. */
export async function firstAlone(lanes: number, count: number, work: (n: number, stop: AbortSignal) => Promise<void>) {
  await inLanes(1, Math.min(1, count), work);
  await inLanes(lanes, Math.max(0, count - 1), (n, stop) => work(n + 1, stop));
}
