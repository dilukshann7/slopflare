import { CircleAlert, CircleCheck, X } from 'lucide-react';
import { useEffect, useRef, useSyncExternalStore } from 'react';

interface Toast {
  id: number;
  kind: 'ok' | 'error';
  text: string;
}

let toasts: Toast[] = [];
let next = 1;
const listeners = new Set<() => void>();

function set(value: Toast[]) {
  toasts = value;
  listeners.forEach((l) => l());
}

function dismiss(id: number) {
  set(toasts.filter((t) => t.id !== id));
}

function push(kind: Toast['kind'], text: string) {
  const id = next++;
  set([...toasts.slice(-3), { id, kind, text }]);
  // Errors stay long enough to read and copy.
  setTimeout(() => dismiss(id), kind === 'ok' ? 3500 : 12_000);
}

export const toast = {
  ok: (text: string) => push('ok', text),
  error: (text: string) => push('error', text),
};

export function Toaster() {
  const items = useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => toasts,
  );
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // Shown again for every message, because only the newest entry of the top layer is above an open dialog.
    if (ref.current?.matches(':popover-open')) ref.current.hidePopover();
    if (items.length) ref.current?.showPopover();
  }, [items]);
  return (
    <div ref={ref} popover="manual" className="toasts" role="status" aria-live="polite">
      {items.map((t) => (
        <div key={t.id} className={`toast ${t.kind}`}>
          {t.kind === 'ok' ? <CircleCheck size={16} /> : <CircleAlert size={16} />}
          <span>{t.text}</span>
          {/* Hidden by the styles while a dialog is open, because nothing outside of it can be clicked. */}
          <button className="icon-btn" aria-label="Dismiss" onClick={() => dismiss(t.id)}>
            <X size={14} />
          </button>
        </div>
      ))}
    </div>
  );
}
