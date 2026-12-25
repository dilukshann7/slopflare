import { useMemo, useSyncExternalStore } from 'react';

/** Something that the user keeps on the Overview. Only its name and address, because this is saved on disk. */
export interface Pin {
  name: string;
  /** Where it opens. The first part is the kind, and the second its ID or name. */
  to: string[];
}

export const placeOf = (pin: Pin) => pin.to.join('/');
export const isPinned = (list: Pin[], to: string[]) => list.some((p) => placeOf(p) === to.join('/'));
export const without = (list: Pin[], pin: Pin) => list.filter((p) => placeOf(p) !== placeOf(pin));

/** Moves a pin by one place. At the end of the list, nothing changes. */
export function move(list: Pin[], pin: Pin, by: 1 | -1): Pin[] {
  const at = list.findIndex((p) => placeOf(p) === placeOf(pin)), to = at + by;
  if (at < 0 || to < 0 || to >= list.length) return list;
  const next = [...list];
  [next[at], next[to]] = [next[to], next[at]];
  return next;
}

/** Puts the pins that are shown into a new order. A kind that this version does not know is not shown, but it stays saved in its place. */
export function arrange(all: Pin[], shown: Pin[]): Pin[] {
  const places = new Set(shown.map(placeOf)), next = [...shown];
  return all.map((p) => (places.has(placeOf(p)) ? next.shift()! : p));
}

/** What is saved could be damaged, or be from another version. */
export function read(saved: string | null): Pin[] {
  try {
    const list: unknown = JSON.parse(saved ?? '[]');
    return Array.isArray(list) ? list.filter((p) => typeof p?.name === 'string' && Array.isArray(p.to) && p.to.length > 1 && p.to.every((part: unknown) => typeof part === 'string')) : [];
  } catch {
    return [];
  }
}

/** A list this long may have been cut off, so something can be missing in it and still exist. */
const CUT = 1000;
/** The current name of a pinned thing, or null if a list does not have it any more. */
export function nameNow(pin: Pin, items?: { id: string; name: string }[]): string | null {
  const found = items?.find((i) => i.id === pin.to[1]);
  return found?.name ?? (items && items.length < CUT ? null : pin.name);
}

/** lib/logins.ts puts every entry of this name aside while another login is in use. */
const key = (account: string) => `pins:${account}`;
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
};

/** The pins of an account, and how to change them. */
export function usePins(account: string): [Pin[], (next: Pin[]) => void] {
  const saved = useSyncExternalStore(subscribe, () => localStorage.getItem(key(account)));
  return [useMemo(() => read(saved), [saved]), (next) => {
    if (next.length) localStorage.setItem(key(account), JSON.stringify(next.map(({ name, to }) => ({ name, to }))));
    else localStorage.removeItem(key(account));
    for (const tell of listeners) tell();
  }];
}
