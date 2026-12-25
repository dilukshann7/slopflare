import { flushSync } from 'react-dom';
import { SECTIONS } from '../data/resources';
import { NAV } from '../nav';
import { onChange } from './route';

const ORDER = NAV.flatMap((g) => g.items.map((i) => i.id));

/** Products with parts like those in data/resources.ts, but with pages of their own. */
const PARTS = new Set(['observability']);

/** What stays on screen while its parts change. In most products the second part of the address is an item. In the others it chooses a list, and the third is the item. */
export const viewOf = ([page, first = '', second = '']: string[]) => (SECTIONS[page] || PARTS.has(page) ? (second ? `${page}/${first}/${second}` : page) : `${page}/${first}`);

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
