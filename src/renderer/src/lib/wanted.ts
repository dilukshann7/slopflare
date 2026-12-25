import { useEffect, useSyncExternalStore } from 'react';
import { toast } from '../ui/toast';
import type { Pin } from './pins';
import { go, useRoute } from './route';

let wanted: { at: string; list: string; id: string; until: number } | null = null;
/** A list that could not be loaded must not open a row long afterwards. */
const PATIENCE = 30_000;
const listeners = new Set<() => void>();
const set = (next: typeof wanted) => {
  wanted = next;
  for (const tell of listeners) tell();
};
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
};

/** Opens the page of a pin, and there its row. */
export function openPin({ to, row }: Pick<Pin, 'to' | 'row'>) {
  set(row ? { ...row, at: to.join('/'), until: Date.now() + PATIENCE } : null);
  go(...to);
}

/** The row that a pin asks for. The same list of another domain, still on screen for a moment, does not get to see it. */
function useAsked(list: string) {
  const at = useRoute().join('/');
  const now = () => (wanted?.list === list && wanted.at === at && Date.now() < wanted.until ? wanted.id : null);
  return useSyncExternalStore(subscribe, now, () => null);
}

/** Opens a pinned row that is looked up by itself, because its list may not have it loaded. */
export function useWanted(list: string, open: (id: string) => unknown) {
  const id = useAsked(list);
  useEffect(() => {
    if (id === null) return;
    set(null);
    void Promise.resolve(open(id)).catch((error: Error) => toast.error(`The pinned item could not be opened. ${error.message}`));
  }, [id]);
}

/** Opens a pinned row as soon as its list has it, and says so if a fresh list does not. */
export function useWantedRow<T>(list: string, { rows, loading, idOf, noun }: { rows?: T[]; loading: boolean; idOf: (row: T) => string; noun: string }, open: (row: T) => void) {
  const id = useAsked(list);
  const row = id === null ? undefined : rows?.find((r) => idOf(r) === id);
  const settled = id !== null && (row !== undefined || (!!rows && !loading));
  useEffect(() => {
    if (!settled) return;
    set(null);
    if (row) open(row);
    else toast.error(`This ${noun} is not in the list any more. You can unpin it on the Overview.`);
  }, [id, settled]);
}
