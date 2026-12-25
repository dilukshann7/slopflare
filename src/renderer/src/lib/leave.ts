import { useEffect, useRef, type ReactNode, type RefObject } from 'react';
import { ask } from '../ui/kit';
import { bridge } from './api';
import { go } from './route';

/** Whether an address belongs to an item, in any of its tabs. */
export function isAt(hash: string, item: string[]): boolean {
  const parts = hash.replace(/^#\/?/, '').split('/').map(decodeURIComponent);
  return item.every((part, i) => parts[i] === part);
}

/** Goes on after an item was deleted, unless the user has left its page in the meantime. */
export function leave(item: string[], ...to: string[]) {
  if (isAt(location.hash, item)) go(...to);
}

interface Question {
  title: string;
  body: ReactNode;
  action: string;
}

const guards = new Set<() => Promise<boolean>>();
/** A second try to close the window asks again, in place of the first question. */
let closings = 0;

/** Asks about everything unsaved before all pages close, for another login. Resolves to false if the user stays. */
export async function mayLeave(): Promise<boolean> {
  for (const agreed of [...guards]) if (!(await agreed())) return false;
  return true;
}

/**
 * Asks before the page is left or the window is closed while something is unsaved. The result turns
 * true once the user agreed to lose it. It stays false when the page is closed without a question,
 * for example by choosing another account, so that a page can still keep the changes.
 */
export function useLeaveGuard(unsaved: () => boolean, question: Question, closing = question): RefObject<boolean> {
  const latest = useRef({ unsaved, question, closing });
  latest.current = { unsaved, question, closing };
  const left = useRef(false);
  useEffect(() => {
    let gone = false;
    // Asked before the address changes: afterwards, the page would already be gone.
    const onNavigate = (e: NavigateEvent) => {
      if (!latest.current.unsaved() || left.current || !e.cancelable || e.navigationType === 'reload' || e.destination.url === location.href) return;
      e.preventDefault();
      const target = e.destination.url;
      setTimeout(async () => {
        // Another account or a disconnect closes the page in any case.
        if (!gone && !(await ask(latest.current.question))) return;
        left.current = true;
        location.href = target;
      }, 50);
    };
    const onUnload = (e: BeforeUnloadEvent) => {
      if (!latest.current.unsaved() || left.current) return;
      e.preventDefault();
      const closing = ++closings;
      void ask(latest.current.closing).then((yes) => {
        if (!yes) {
          if (closing === closings) void bridge.background.stay();
          return;
        }
        left.current = true;
        window.close();
      });
    };
    // Does not remember the answer: the change of login may still fail, and then the text is there as before.
    const agreed = async () => !latest.current.unsaved() || left.current || ask(latest.current.question);
    guards.add(agreed);
    navigation.addEventListener('navigate', onNavigate);
    window.addEventListener('beforeunload', onUnload);
    return () => {
      gone = true;
      guards.delete(agreed);
      navigation.removeEventListener('navigate', onNavigate);
      window.removeEventListener('beforeunload', onUnload);
    };
  }, []);
  return left;
}
