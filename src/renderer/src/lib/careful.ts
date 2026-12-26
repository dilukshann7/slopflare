import { useEffect, useRef, useState } from 'react';
import { call, get } from './api';
import { changedSince, type Row } from './resource';

/**
 * An item as it was when its form opened. Lists load again in the background, and a form that is filled once must not
 * be compared with the newer item: then a change made elsewhere would look like one of the person at the form.
 */
export const useOpened = <T,>(item: T): T => useState(item)[0];

/** False once the window is closed, so that nothing is asked or sent afterwards. */
export function useHere() {
  const here = useRef(true);
  useEffect(() => {
    here.current = true;
    return () => { here.current = false; };
  }, []);
  return here;
}

/** What an item is at Cloudflare now. Stops if somebody else changed one of the same properties after `seen` was loaded. */
export async function fresh<T extends object>(path: string, seen: T, change: object, what: string): Promise<T> {
  const now = await get<T>(path);
  if (changedSince(seen as Row, now as Row, change, {})) throw new Error(`This ${what} was changed elsewhere after you opened it, so nothing was saved. Close this window and open it again, so that the other change is not lost.`);
  return now;
}

/** Changes some properties of an item. Cloudflare replaces each of them as a whole, so lists and objects have to be complete. */
export async function patch<T extends object>(path: string, seen: T, change: object, what: string) {
  await fresh(path, seen, change, what);
  return call({ method: 'PATCH', path, body: change });
}

/** The properties that differ between two versions of a request. */
export const differences = (before: Row, after: Row): Row => Object.fromEntries(Object.entries(after).filter(([k, v]) => JSON.stringify(v) !== JSON.stringify(before[k])));

/** Lets only so many requests run at the same time. The others wait for their turn. */
export function turns(most: number) {
  let running = 0;
  const waiting: (() => void)[] = [];
  return async <T>(run: () => Promise<T>): Promise<T> => {
    if (running >= most) await new Promise<void>((go) => waiting.push(go));
    running++;
    try { return await run(); } finally { running--; waiting.shift()?.(); }
  };
}
