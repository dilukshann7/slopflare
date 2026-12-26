import { useEffect, useLayoutEffect, useRef, useSyncExternalStore } from 'react';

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

/* ---------- How far down a page was ---------- */

let returning = false;
/** Runs the way back at the top of a page. It leads to a new entry of the history, but means the one from before. */
export function wayBack(run: () => void) {
  returning = true;
  try { run(); } finally { returning = false; }
}
/** The entry of the history whose place counts after a navigation. None for a page that is opened anew. */
export function returnsTo(e: { navigationType: string; destination: { key: string; url: string | null } }, entries: { key: string; url: string | null }[], now: number, back = returning): string | undefined {
  if (e.navigationType === 'traverse') return e.destination.key;
  return back ? entries.slice(0, now).findLast((x) => x.url === e.destination.url)?.key : undefined;
}

/** So long a list may load until its place is forgotten. */
const PATIENCE = 3000;
/** Every page starts at its top. Only going back or forward leads to the place where somebody was, once the page is long enough for it. */
export function useScrollPlace(page: string) {
  const places = useRef(new Map<string, number>()), wanted = useRef<string>(undefined);
  useEffect(() => {
    const onNavigate = (e: NavigateEvent) => {
      const now = navigation.currentEntry;
      if (now) places.current.set(now.key, document.querySelector('.main')?.scrollTop ?? 0);
      wanted.current = returnsTo(e, navigation.entries(), now?.index ?? 0);
    };
    navigation.addEventListener('navigate', onNavigate);
    return () => navigation.removeEventListener('navigate', onNavigate);
  }, []);
  useLayoutEffect(() => {
    const area = document.querySelector('.main'), top = (wanted.current && places.current.get(wanted.current)) || 0;
    wanted.current = undefined;
    if (!area) return;
    const fits = () => area.scrollHeight - area.clientHeight >= top;
    area.scrollTo(0, fits() ? top : 0);
    if (fits()) return;
    const look = new ResizeObserver(() => { if (fits()) { area.scrollTo(0, top); stop(); } }), timer = setTimeout(() => stop(), PATIENCE), signs = ['wheel', 'pointerdown', 'keydown'];
    // Whoever does something in the meantime does not want to be moved.
    const stop = () => { look.disconnect(); clearTimeout(timer); for (const sign of signs) window.removeEventListener(sign, stop, true); };
    for (const child of area.children) look.observe(child);
    for (const sign of signs) window.addEventListener(sign, stop, { capture: true, passive: true });
    return stop;
  }, [page]);
}
