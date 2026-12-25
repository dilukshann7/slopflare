import { useSyncExternalStore } from 'react';

type Change = (from: string[], to: string[], draw: () => void) => void;
/** Draws the next page. lib/motion.ts puts an animation around it. */
let change: Change = (_from, _to, draw) => draw();
export const onChange = (run: Change) => { change = run; };

/** The address of the page on screen. It is a moment behind the window's own while a page moves in. */
let drawn: string | undefined;
const hash = () => drawn ?? window.location.hash;
const partsOf = (text: string) => {
  const parts = text.replace(/^#\/?/, '').split('/').filter(Boolean).map(decodeURIComponent);
  return parts.length ? parts : ['home'];
};

const listeners = new Set<() => void>();
const next = () => {
  const from = hash(), to = window.location.hash;
  if (from === to) return;
  drawn = from;
  change(partsOf(from), partsOf(to), () => {
    // Another click may have led somewhere else in the meantime.
    drawn = window.location.hash;
    for (const tell of listeners) tell();
  });
};

/** Routes live in the URL hash, so the back button and Alt+Left work as in a browser. */
const subscribe = (cb: () => void) => {
  if (!listeners.size) {
    drawn = window.location.hash;
    window.addEventListener('hashchange', next);
  }
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
    if (listeners.size) return;
    drawn = undefined;
    window.removeEventListener('hashchange', next);
  };
};

export function useRoute(): string[] {
  return partsOf(useSyncExternalStore(subscribe, hash, hash));
}

export function go(...parts: string[]) {
  window.location.hash = '/' + parts.map(encodeURIComponent).join('/');
}
