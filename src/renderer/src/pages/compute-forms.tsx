import { useState, type ReactNode } from 'react';
import { copy, useAction } from '../lib/api';
import { Button, Dialog, FormError } from '../ui/kit';

/** A short form in a window. It stays open with what was entered until the change is saved. */
export function ChangeDialog({ title, action, success, refresh, needs, wide, problem, same, sure, send, onClose, children }: {
  title: string;
  action: string;
  success: string;
  refresh: unknown[][];
  needs: string;
  wide?: boolean;
  /** What is wrong with the entered values. */
  problem?: () => string | null;
  /** Asked before it is saved. */
  sure?: () => Promise<boolean>;
  send: () => Promise<unknown>;
  /** Nothing was entered that differs from what is saved, so the window just closes. */
  same?: () => boolean;
  onClose: () => void;
  children: ReactNode;
}) {
  const [wrong, setWrong] = useState<string | null>(null), [attempt, setAttempt] = useState(0);
  const save = useAction(send, { success, refresh, needs, inline: true, onDone: onClose });
  const submit = async () => {
    if (save.isPending) return;
    const text = problem?.() ?? null;
    setAttempt(attempt + 1);
    setWrong(text);
    if (text) return;
    if (same?.()) return onClose();
    if (!sure || (await sure())) save.mutate();
  };
  return (
    <Dialog title={title} wide={wide} stay={save.isPending} onClose={() => { if (!save.isPending) onClose(); }} onSubmit={submit} footer={<><Button disabled={save.isPending} onClick={onClose}>Cancel</Button><Button type="submit" kind="primary" busy={save.isPending}>{action}</Button></>}>
      {children}
      <FormError error={wrong ?? save.error} attempt={attempt} />
    </Dialog>
  );
}

/** Everything that Cloudflare says about one item. */
export function DetailsDialog({ title, value, note, onClose }: { title: string; value: unknown; note?: string; onClose: () => void }) {
  const json = JSON.stringify(value, null, 2);
  return (
    <Dialog wide title={title} onClose={onClose} footer={<><Button className="left" onClick={() => copy(json, 'JSON copied')}>Copy as JSON</Button><Button kind="primary" onClick={onClose}>Close</Button></>}>
      {note && <p className="muted small">{note}</p>}
      <div className="inset"><pre style={{ padding: 0 }}>{json}</pre></div>
    </Dialog>
  );
}
