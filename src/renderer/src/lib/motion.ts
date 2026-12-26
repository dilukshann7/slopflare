import { flushSync } from 'react-dom';
import { SECTIONS } from '../data/resources';
import { NAV } from '../nav';
import { onChange } from './route';

const ORDER = NAV.flatMap((g) => g.items.map((i) => i.id));

/** Products with parts like those in data/resources.ts, but with pages of their own. */
const PARTS = new Set(['account', 'agents', 'audit', 'browser-run', 'observability']);
/** What can follow without being an item: tabs beside the models of Workers AI, and parts of Gateway where the next part is a choice. */
const NO_ITEM = new Set(['ai/others', 'ai/usage', 'gateway/apps', 'gateway/logs', 'gateway/overview']);

/** Lists of a domain whose items have pages of their own, which are those of ZONE_ITEMS in pages/zone-items.tsx, and what one item is called. */
export const ZONE_PAGES: Record<string, string> = { 'balancing/balancers': 'Load balancer', 'balancing/health': 'Health check', 'balancing/waiting': 'Waiting room', 'hostnames/hostnames': 'Custom hostname' };
/** What stands at an address if it is such an item. */
export const zoneItemAt = ([page, , tab, list, item]: string[]): string | undefined => (page === 'zones' && item ? ZONE_PAGES[`${tab}/${list}`] : undefined);

/** What stays on screen while its parts change. In most products the second part of the address is an item. In the others it chooses a list, and the third is the item. */
export function viewOf([page, first = '', second = '', third = '', item = '']: string[]): string {
  if (zoneItemAt([page, first, second, third, item])) return [page, first, second, third, item].join('/');
  const parts = SECTIONS[page] || PARTS.has(page);
  if (NO_ITEM.has(`${page}/${first}`)) return parts ? page : `${page}/`;
  return parts ? (second ? `${page}/${first}/${second}` : page) : `${page}/${first}`;
}

/** Where the next page comes from: `same` for another tab, `in` and `out` for an item and back, and the side on which the product stands in the menu. */
export function wayOf(from: string[], to: string[]): 'same' | 'in' | 'out' | 'left' | 'right' {
  if (viewOf(from) === viewOf(to)) return 'same';
  if (from[0] !== to[0]) return ORDER.indexOf(to[0]) < ORDER.indexOf(from[0]) ? 'left' : 'right';
  return to.length < from.length ? 'out' : 'in';
}

let running = 0;

/**
 * Changes of the page move, and nothing else does: the header, the menu and everything that stays is not
 * drawn again. The styles name what takes part, and read the direction from the document.
 */
export function movePages() {
  onChange((from, to, draw) => {
    const root = document.documentElement;
    if (!document.startViewTransition || document.hidden || matchMedia('(prefers-reduced-motion: reduce)').matches) return draw();
    const turn = ++running;
    root.dataset.way = wayOf(from, to);
    const transition = document.startViewTransition(() => flushSync(draw));
    // A second click ends the first animation. That is no error.
    transition.ready.catch(() => {});
    void transition.finished.catch(() => {}).then(() => { if (turn === running) delete root.dataset.way; });
  });
}
