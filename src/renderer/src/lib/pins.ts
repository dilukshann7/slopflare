import { useMemo, useSyncExternalStore } from 'react';
import { groupOf, itemOf } from '../nav';
import { viewOf, zoneItemAt } from './motion';

/** Something that the user keeps for quick access. Only its name and address, because this is saved on disk. */
export interface Pin {
  name: string;
  /** Where it opens. The first part is the product. */
  to: string[];
  /** The open tab, or what kind of thing it is. */
  note?: string;
  /** One row of a list on that page, by the list and what Cloudflare calls the row. */
  row?: Row;
}
export interface Row { list: string; id: string }

/** Products whose items have a name of their own beside the name of the product. */
export const KIND: Record<string, string> = { zones: 'Domain', workers: 'Worker', pages: 'Pages project', r2: 'R2 bucket', kv: 'KV namespace', d1: 'D1 database', tunnels: 'Tunnel', mesh: 'Mesh node' };

export const placeOf = ({ to, row }: Pick<Pin, 'to' | 'row'>) => to.map(encodeURIComponent).join('/') + (row ? `?${encodeURIComponent(row.list)}=${encodeURIComponent(row.id)}` : '');
export const isPinned = (list: Pin[], pin: Pick<Pin, 'to' | 'row'>) => list.some((p) => placeOf(p) === placeOf(pin));
export const without = (list: Pin[], pin: Pick<Pin, 'to' | 'row'>) => list.filter((p) => placeOf(p) !== placeOf(pin));

/** The figures of all buckets stand where a bucket would. No name of a bucket can begin with this sign. */
export const isFigures = (to: string[]) => to[0] === 'r2' && to[1] === '_metrics';

/** What stands below the name of a pin. */
export function aboutPin({ name, to, note, row }: Pin): string {
  const product = itemOf(to[0]), group = groupOf(to[0]);
  const kind = (!row && (zoneItemAt(to) ?? (to.length > 1 && !isFigures(to) && KIND[to[0]]))) || (product?.label === name ? group.label : product?.label);
  return [kind === name ? undefined : kind, note].filter(Boolean).join(', ');
}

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

const isText = (value: unknown): value is string => typeof value === 'string';

/** What is saved could be damaged, or be from another version. */
export function read(saved: string | null): Pin[] {
  try {
    const list: unknown = JSON.parse(saved ?? '[]');
    return Array.isArray(list) ? list.filter((p) => isText(p?.name) && Array.isArray(p.to) && p.to.length > 0 && p.to.every(isText)).map(clean) : [];
  } catch {
    return [];
  }
}

const clean = ({ name, to, note, row }: Pin): Pin => ({ name, to, ...(isText(note) && note && { note }), ...(isText(row?.list) && isText(row.id) && { row: { list: row.list, id: row.id } }) });

/** A list this long may have been cut off, so something can be missing in it and still exist. */
const CUT = 1000;
/** The current name of a pinned thing, or null if a list does not have it any more. */
export function nameNow(pin: Pin, items?: { id: string; name: string }[]): string | null {
  const found = items?.find((i) => i.id === pin.to[1]);
  return found?.name ?? (items && items.length < CUT ? null : pin.name);
}

/* ---------- What is saved. lib/logins.ts puts these entries aside while another login is in use. ---------- */

const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
};
const useSaved = (key: string) => {
  const saved = useSyncExternalStore(subscribe, () => localStorage.getItem(key), () => null);
  return useMemo(() => read(saved), [saved]);
};
function save(key: string, list: Pin[]) {
  if (list.length) localStorage.setItem(key, JSON.stringify(list.map(clean)));
  else localStorage.removeItem(key);
  for (const tell of listeners) tell();
}

/** The pins of an account, and how to change them. */
export const usePins = (account: string): [Pin[], (next: Pin[]) => void] => [useSaved(`pins:${account}`), (next) => save(`pins:${account}`, next)];

/** The pages that were open last, newest first. */
export const useVisited = (account: string) => useSaved(`visited:${account}`);
const LAST = 8;
/** An item stands there once, with the tab that was open last. */
export const visit = (list: Pin[], pin: Pin): Pin[] => [pin, ...list.filter((p) => viewOf(p.to) !== viewOf(pin.to))].slice(0, LAST);
export function visited(account: string, pin: Pin) {
  const key = `visited:${account}`, before = read(localStorage.getItem(key));
  if (JSON.stringify(before[0]) !== JSON.stringify(clean(pin))) save(key, visit(before, pin));
}
