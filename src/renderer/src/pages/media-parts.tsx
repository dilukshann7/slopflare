import { ExternalLink, Eye, EyeOff, type LucideIcon } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { bridge, call, useAction, useApi, type CfError } from '../lib/api';
import { Button, CopyButton, Dialog, FormError, IconButton, Switch } from '../ui/kit';
import './media.css';

/** Parts that the pages of Stream, Images and Realtime share. */

/* ---------- Pictures ---------- */

/** The page may not load anything from the internet itself, so pictures come through the main process. */
export interface Loaded { src: string; bytes?: number }

let running = 0;
const waiting: (() => void)[] = [];
/** A few at a time, so that a long list of large pictures does not hold up everything else. */
async function inTurn<T>(load: () => Promise<T>): Promise<T> {
  if (running >= 4) await new Promise<void>((go) => waiting.push(go));
  running++;
  try { return await load(); } finally { running--; waiting.shift()?.(); }
}
const toUrl = (type: string, base64: string) => `data:${type};base64,${base64}`;
/** Makes a small copy, so that a list does not keep whole photos in memory. */
async function shrink(type: string, base64: string, height: number): Promise<string> {
  const picture = await createImageBitmap(new Blob([Uint8Array.from(atob(base64), (c) => c.charCodeAt(0))], { type }), { resizeHeight: height, resizeQuality: 'medium' });
  const canvas = Object.assign(document.createElement('canvas'), { width: picture.width, height: picture.height });
  canvas.getContext('2d')!.drawImage(picture, 0, 0);
  picture.close();
  return canvas.toDataURL('image/webp', 0.82);
}

/** A picture that Cloudflare's API answers with. Null if it is of a kind or size that cannot be shown here. */
export async function apiPicture(path: string, height?: number): Promise<Loaded | null> {
  const { text, binary } = await call({ path, raw: true });
  if (text !== undefined) return /<svg[\s>]/i.test(text.slice(0, 2000)) ? { src: `data:image/svg+xml,${encodeURIComponent(text)}`, bytes: new Blob([text]).size } : null;
  if (!binary?.base64) return null;
  const { contentType, base64, bytes } = binary, src = toUrl(contentType, base64);
  return { src: height ? await shrink(contentType, base64, height).catch(() => src) : src, bytes };
}
/** A picture at a public address of Cloudflare's media servers. Null as long as the app has no way to load it. */
export async function webPicture(url: string): Promise<Loaded | null> {
  const found = await bridge.picture(url);
  return found && { src: toUrl(found.type, found.base64) };
}

/** Loads when it comes into sight. `load` is left out where there is nothing to load. */
export function Still({ id, load, icon: Icon, alt, className = '', children, onSize }: { id: unknown[]; load?: () => Promise<Loaded | null>; icon: LucideIcon; alt: string; className?: string; /** On top of the picture. */ children?: ReactNode; onSize?: (width: number, height: number) => void }) {
  const box = useRef<HTMLSpanElement>(null), [seen, setSeen] = useState(false);
  useEffect(() => {
    const watcher = new IntersectionObserver(([e]) => { if (e.isIntersecting) { setSeen(true); watcher.disconnect(); } }, { rootMargin: '120px' });
    watcher.observe(box.current!);
    return () => watcher.disconnect();
  }, []);
  const query = useApi(['picture', ...id], () => inTurn(load!), { enabled: seen && !!load });
  return (
    <span ref={box} className={`md-still ${className}`} data-busy={query.isFetching && !query.data ? '' : undefined}>
      {query.data ? <img src={query.data.src} alt={alt} onLoad={(e) => onSize?.(e.currentTarget.naturalWidth, e.currentTarget.naturalHeight)} /> : <Icon size={className ? 30 : 17} aria-hidden />}
      {children}
    </span>
  );
}

/* ---------- Addresses and keys ---------- */

/** A line with an address or a code, and buttons for it. */
export function Line({ label, value, open, secret, shown = value, children }: { label: string; value: string; /** Opens it in the browser. */ open?: boolean; secret?: boolean; /** What stands there, if it is not the value itself. */ shown?: ReactNode; children?: ReactNode }) {
  return (
    <div className="md-line">
      <span className="muted">{label}</span>
      <span className="mono truncate" title={secret || typeof shown !== 'string' ? undefined : shown}>{shown}</span>
      <span className="row">{children}<CopyButton text={value} secret={secret} label={`Copy ${label.toLowerCase()}`} />{open && <IconButton label={`Open ${label.toLowerCase()} in the browser`} onClick={() => bridge.openExternal(value)}><ExternalLink size={14} /></IconButton>}</span>
    </div>
  );
}
/** A code for a website, in several lines. */
export const Code = ({ label, text }: { label: string; text: string }) => <div className="inset md-code"><pre aria-label={label} tabIndex={0}>{text}</pre><CopyButton text={text} label={`Copy ${label.toLowerCase()}`} /></div>;

/** Something secret. It is asked for only when somebody wants to see it, and forgotten together with the page. */
export function useSecret<T>(load: () => Promise<T>, needs: string) {
  const [value, setValue] = useState<T | null>(null);
  const ask = useAction(async () => { setValue(await load()); }, { needs });
  return { value, busy: ask.isPending, show: () => ask.mutate(), hide: () => setValue(null), set: setValue };
}
export const SecretButton = ({ of, what, busy, shown, onShow, onHide }: { of: string; what: string; busy: boolean; shown: boolean; onShow: () => void; onHide: () => void }) => (
  <Button busy={busy} aria-label={`${shown ? 'Hide' : 'Show'} ${what} of ${of}`} onClick={shown ? onHide : onShow}>{!busy && (shown ? <EyeOff size={14} /> : <Eye size={14} />)} {shown ? 'Hide' : 'Show'} {what}</Button>
);

/* ---------- Lists ---------- */

/** For counts and limits, where 41.3K would say too little. */
export const exact = (n: number) => Math.round(n).toLocaleString('en-US');
interface Pages { hasNextPage: boolean; isFetchingNextPage: boolean; isFetchNextPageError: boolean; error: CfError | null; fetchNextPage: () => unknown }
/** Below a list that loads its pages one after the other. */
export function More({ query, shown, total, what, children }: { query: Pages; shown: number; total?: number; what: string; children?: ReactNode }) {
  return (
    <div className="table-foot md-more">
      <span>{!query.hasNextPage ? `All ${exact(shown)} ${what} are here.` : total === undefined ? `${exact(shown)} ${what} loaded.` : `${exact(shown)} of ${exact(Math.max(total, shown))} ${what}.`} {children}{query.isFetchNextPageError && <span className="form-error"> The next ones could not be loaded. {query.error?.message}</span>}</span>
      {query.hasNextPage && <Button busy={query.isFetchingNextPage} onClick={() => query.fetchNextPage()}>Load more</Button>}
    </div>
  );
}

/* ---------- Settings ---------- */

/** One line of settings: what it is, how it is now, and a button. */
export const Setting = ({ title, children, action }: { title: string; children: ReactNode; action?: ReactNode }) => <div className="setting"><div className="grow"><h3>{title}</h3><p className="break">{children}</p></div>{action}</div>;

/** A form for one part of the settings. It closes after it was saved, and stays open with the reason if it was not. */
export function EditDialog<T>({ title, action, wide, needs, success, refresh, problem, body, sure, save, onSaved, onClose, children }: {
  title: string; action: string; wide?: boolean; needs: string; success: string; refresh: unknown[][];
  problem: () => string | null;
  /** Null if nothing changed. */
  body: () => T | null;
  /** Asked before it is saved. */
  sure?: (body: T) => Promise<boolean>;
  save: (body: T) => Promise<unknown>;
  /** Default: closes the window. */
  onSaved?: () => void;
  onClose: () => void;
  children: ReactNode;
}) {
  const [wrong, setWrong] = useState<string | null>(null), [attempt, setAttempt] = useState(0);
  const send = useAction(save, { success, refresh, needs, inline: true, onDone: onSaved ?? onClose });
  const submit = async () => {
    if (send.isPending) return;
    const text = problem();
    setAttempt(attempt + 1);
    setWrong(text);
    if (text) return;
    const change = body();
    if (change === null) return onClose();
    if (!sure || (await sure(change))) send.mutate(change);
  };
  return (
    <Dialog title={title} wide={wide} stay={send.isPending} onClose={() => { if (!send.isPending) onClose(); }} onSubmit={submit} footer={<><Button disabled={send.isPending} onClick={onClose}>Cancel</Button><Button type="submit" kind="primary" busy={send.isPending}>{action}</Button></>}>
      {children}
      <FormError error={wrong ?? send.error} attempt={attempt} />
    </Dialog>
  );
}
/** A switch with its explanation, for forms. */
export const Toggle = ({ label, text, checked, disabled, onChange }: { label: string; text?: ReactNode; checked: boolean; disabled?: boolean; onChange: (on: boolean) => void }) => <div className="row between"><div><div>{label}</div>{text && <div className="small muted">{text}</div>}</div><Switch label={label} checked={checked} disabled={disabled} onChange={onChange} /></div>;
/** What has to be typed before something is gone for good. */
export const confirmWord = (name: string) => (name.length <= 40 ? name : 'delete');
