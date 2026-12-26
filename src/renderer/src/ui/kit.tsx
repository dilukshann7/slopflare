import { ChevronLeft, CircleAlert, CloudOff, Copy, LoaderCircle, Search, X } from 'lucide-react';
import { cloneElement, createContext, isValidElement, useContext, useEffect, useId, useLayoutEffect, useRef, useState, type ButtonHTMLAttributes, type PointerEvent, type ReactNode } from 'react';
import { createPortal, flushSync } from 'react-dom';
import { useAccount } from '../lib/account';
import { bridge, CfError, copy, explain } from '../lib/api';
import { dropSecondClick, Entered } from '../lib/dialog';
import { startOf } from '../lib/focus';
import { dateTime } from '../lib/format';
import { openLogins } from '../lib/logins';
import { visited } from '../lib/pins';
import { useRoute, wayBack } from '../lib/route';
import { permissionName } from '../lib/token';
import { groupOf, itemOf } from '../nav';
import { PinButton } from './pin';

export function Button({ kind, busy, children, disabled, className = '', ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { kind?: 'primary' | 'danger'; busy?: boolean }) {
  return (
    <button type="button" className={`btn ${kind ?? ''} ${className}`} disabled={disabled || busy} {...rest}>
      {busy && <LoaderCircle size={14} className="spin" />}
      {children}
    </button>
  );
}

export function IconButton({ label, children, danger, ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { label: string; danger?: boolean }) {
  return (
    <button type="button" className={`icon-btn ${danger ? 'danger' : ''}`} aria-label={label} title={label} {...rest}>
      {children}
    </button>
  );
}

/** Place in the header where the current page puts its title and buttons. */
export const HeroSlot = createContext<HTMLElement | null>(null);

/** A line in the header has no room for more, so a long text shows itself in full under the mouse. */
const inFull = (e: PointerEvent<HTMLElement>) => { const { currentTarget: line } = e; line.title = line.scrollWidth > line.clientWidth ? (line.textContent ?? '') : ''; };

interface PageProps {
  /** An empty one still loads. */
  title?: ReactNode;
  /** For quick access, if the title is not plain text. */
  name?: string;
  /** One line. Without it, a product says what it is for. */
  sub?: ReactNode;
  back?: { label: string; onClick: () => void };
  /** In place of the area, above the title. */
  above?: string;
  actions?: ReactNode;
  /** The name of the open tab, if the address has one. */
  part?: string;
  children: ReactNode;
}

/** The header has the same height and the same places on every page, whatever a page puts into it. */
export function Page({ title, name = typeof title === 'string' ? title.trim() : '', sub, back, above, actions, part, children }: PageProps) {
  const slot = useContext(HeroSlot);
  const account = useAccount();
  const to = useRoute(), [page] = to;
  const group = groupOf(page), product = itemOf(page);
  const line = sub ?? (back ? undefined : product?.about);
  const pin = name && product && page !== 'home' ? (back ? { name, to, note: part } : { name: part ?? name, to }) : undefined;
  const place = pin && account.id && JSON.stringify(pin);
  useEffect(() => { if (place) visited(account.id, pin!); }, [account.id, place]);
  const head = (
    <div className="page-head">
      <div className="grow">
        {back ? <button className="crumb" onClick={() => wayBack(back.onClick)}><ChevronLeft size={14} /> <span className="truncate">{back.label}</span></button>
          : <span className="crumb"><span className="truncate">{above ?? (group.items.length > 1 ? group.label : account.name)}</span></span>}
        <div className="page-title"><h1 className="truncate" onPointerEnter={inFull}>{title ?? '\u00a0'}</h1>{pin && <PinButton pin={pin} />}</div>
        <div className="sub" onPointerEnter={inFull}>{line}</div>
      </div>
      {actions && <div className="actions">{actions}</div>}
    </div>
  );
  return (
    <>
      {slot && createPortal(head, slot)}
      <div className="page">{children}</div>
    </>
  );
}

export function Card({ title, actions, children, pad }: { title?: ReactNode; actions?: ReactNode; children: ReactNode; pad?: boolean }) {
  return (
    <section className="card">
      {(title || actions) && (
        <div className="card-head">
          {typeof title === 'string' ? <h2>{title}</h2> : title}
          {actions && <div className="end">{actions}</div>}
        </div>
      )}
      {pad ? <div className="card-body">{children}</div> : children}
    </section>
  );
}

export function Tabs<T extends string>({ tabs, value, onChange }: { tabs: [T, string][]; value: T; onChange: (tab: T) => void }) {
  return (
    <div className="tabs" role="tablist">
      {tabs.map(([id, label]) => (
        <button key={id} type="button" role="tab" className="tab" aria-selected={id === value} onClick={() => onChange(id)}>
          {label}
        </button>
      ))}
    </div>
  );
}

export function Segmented<T extends string>({ options, value, onChange, label }: { options: [id: T, text: string, count?: number][]; value: T; onChange: (value: T) => void; label: string }) {
  return (
    <div className="segmented" role="group" aria-label={label}>
      {options.map(([id, text, count]) => (
        <button key={id} type="button" aria-pressed={id === value} aria-label={count ? text : undefined} title={count ? `${text}: ${count}` : undefined} data-count={count || undefined} onClick={() => onChange(id)}>
          {text}
        </button>
      ))}
    </div>
  );
}

export function Field({ label, hint, children }: { label: string; hint?: ReactNode; children: ReactNode }) {
  const id = useId();
  // The hint describes the field but is not part of its name, so it is hidden from the label's text.
  const described = typeof hint === 'string' && isValidElement<{ 'aria-describedby'?: string }>(children);
  return (
    <label className="field">
      <span>{label}</span>
      {described ? cloneElement(children, { 'aria-describedby': id }) : children}
      {hint && <span className="hint" id={id} aria-hidden={described || undefined}>{hint}</span>}
    </label>
  );
}

export function Switch({ checked, onChange, label, disabled }: { checked: boolean; onChange: (value: boolean) => void; label: string; disabled?: boolean }) {
  return <button type="button" role="switch" className="switch" aria-checked={checked} aria-label={label} disabled={disabled} onClick={() => onChange(!checked)} />;
}

export function SearchBox({ value, onChange, placeholder }: { value: string; onChange: (value: string) => void; placeholder: string }) {
  return (
    <div className="search">
      <Search size={14} />
      <input type="search" value={value} placeholder={placeholder} aria-label={placeholder} onChange={(e) => onChange(e.target.value)} />
    </div>
  );
}

const GOOD = new Set(['active', 'healthy', 'success', 'accepted', 'enabled', 'on', 'ready', 'running', 'complete', 'completed', 'allow', 'paid', 'live-inprogress', 'low', 'whitelist', 'provisioned']);
const BAD = new Set(['failure', 'error', 'errored', 'down', 'block', 'blocked', 'deny', 'moved', 'deleted', 'fail', 'failed', 'unhealthy', 'critical', 'expired', 'revoked', 'suspended', 'redemption_period']);
const IDLE = new Set(['inactive', 'disabled', 'skipped', 'canceled', 'cancelled', 'off', 'idle', 'paused', 'terminated', 'unknown', 'log', 'bypass', 'skip', 'non_identity']);

export function Badge({ status, label }: { status: string; label?: string }) {
  const id = status.toLowerCase();
  const kind = GOOD.has(id) ? 'good' : BAD.has(id) ? 'bad' : IDLE.has(id) ? '' : 'warn';
  const words = status.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[-_]/g, ' ');
  const text = label ?? (/[a-z] [A-Z]/.test(words) ? words.toLowerCase() : words);
  return <span className={`badge ${kind}`}>{text.charAt(0).toUpperCase() + text.slice(1)}</span>;
}

export function Empty({ title, children, action }: { title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="empty">
      <h3>{title}</h3>
      {children && <p>{children}</p>}
      {action}
    </div>
  );
}

export function ErrorBox({ error, retry, bare, needs }: { error: Error; retry?: () => void; bare?: boolean; /** Permission to add, as Cloudflare names it. */ needs?: string }) {
  const account = useAccount();
  const { denied, rejected, withoutR2 } = error instanceof CfError ? error : ({} as Partial<CfError>);
  const answer = <>Cloudflare answered: {error.message}</>;
  return (
    <div className={`error-box ${bare ? 'bare' : ''}`} role="alert">
      <CircleAlert size={17} />
      <div className="grow stack tight">
        <div>
          <strong>{rejected ? 'Cloudflare no longer accepts your API token' : withoutR2 ? 'R2 is not turned on for this account' : denied ? 'Your API token cannot access this' : 'Cloudflare could not complete the request'}</strong>
          <div className="muted small">
            {rejected ? <>It may have expired or been deleted. Create a new one in Cloudflare. {answer}</>
              : withoutR2 ? <>Turn it on in the Cloudflare dashboard, then try again. {answer}</>
              : denied && needs ? <>Add the permission <b>{permissionName(needs)}</b> to it in Cloudflare. {answer}</>
              : error.message}
          </div>
        </div>
        <div className="row wrap">
          {retry && <Button onClick={retry}>Try again</Button>}
          {rejected && <Button onClick={() => openLogins('renew')}>Paste a new token</Button>}
          {denied && <Button onClick={() => bridge.openExternal('https://dash.cloudflare.com/profile/api-tokens')}>Edit token permissions</Button>}
          {withoutR2 && <Button onClick={() => bridge.openExternal(`https://dash.cloudflare.com/${account.id}/r2/overview`)}>Open R2 in the dashboard</Button>}
        </div>
      </div>
    </div>
  );
}

/** The problem with a form. Scrolls into view once per attempt, because a small window shows only part of a long form. */
export function FormError({ error, attempt }: { error?: string | Error | null; /** Counts how often the form was sent, so that the same problem shows itself again. */ attempt?: number }) {
  const ref = useRef<HTMLParagraphElement>(null);
  const text = error instanceof Error ? explain(error) : error;
  useEffect(() => { ref.current?.scrollIntoView({ block: 'nearest' }); }, [text, attempt]);
  return text ? <p ref={ref} role="alert" className="form-error">{text}</p> : null;
}

interface QueryLike<T> {
  data: T | undefined;
  error: Error | null;
  isPlaceholderData?: boolean;
  /** When the data arrived. */
  dataUpdatedAt?: number;
  /** False if only a further page could not be loaded. */
  isRefetchError?: boolean;
  refetch: () => unknown;
}

/** Says that the data on screen is old, because it could not be refreshed. */
export function StaleNote({ query: { data, error, dataUpdatedAt, isRefetchError, refetch }, bare }: { query: QueryLike<unknown>; bare?: boolean }) {
  if (data === undefined || !error || isRefetchError === false) return null;
  const today = !!dataUpdatedAt && new Date(dataUpdatedAt).toDateString() === new Date().toDateString();
  const since = dataUpdatedAt && (today ? new Date(dataUpdatedAt).toLocaleTimeString(undefined, { timeStyle: 'short' }) : dateTime(dataUpdatedAt));
  const { denied, rejected } = error instanceof CfError ? error : ({} as Partial<CfError>);
  return (
    <div className={`stale-note ${bare ? 'bare' : ''}`} role="status">
      <CloudOff size={15} />
      <span className="grow">Could not refresh.{since && ` This is from ${since}.`} {rejected ? 'Cloudflare no longer accepts your API token.' : denied ? 'Your API token cannot access this any more.' : error.message}</span>
      <button type="button" className="link go" onClick={() => (rejected ? openLogins('renew') : refetch())}>{rejected ? 'Paste a new token' : 'Try again'}</button>
    </div>
  );
}

/** What takes the place of the grey bars comes in softly. */
function softly(bars: HTMLElement | null) {
  if (!bars) return;
  const { parentElement: parent, previousSibling: before, nextSibling: after } = bars;
  return () => {
    // React has not put the new parts in yet.
    queueMicrotask(() => {
      if (!parent?.isConnected || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
      for (let node = before ? before.nextSibling : parent.firstChild; node && node !== after; node = node.nextSibling) if (node instanceof HTMLElement) node.animate([{ opacity: 0, transform: 'translateY(5px)' }, {}], { duration: 220, easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)' });
    });
  };
}

/** Grey bars until something arrives. */
const Loading = ({ rows }: { rows: number }) => (
  <div ref={softly} className="loading" role="status" aria-label="Loading">
    {Array.from({ length: rows }, (_, i) => <i key={i} style={{ width: `${92 - ((i * 17) % 45)}%` }} />)}
  </div>
);

/** Shows a query's loading, error and loaded states. */
export function Async<T>({ query, children, rows = 4, bare, needs }: { query: QueryLike<T>; children: (data: T) => ReactNode; rows?: number; bare?: boolean; needs?: string }) {
  if (query.data !== undefined) return <><StaleNote query={query} bare={bare} /><div className={query.isPlaceholderData ? 'stale' : ''}>{children(query.data)}</div></>;
  if (query.error) return <ErrorBox error={query.error} retry={() => query.refetch()} bare={bare} needs={needs} />;
  return <Loading rows={rows} />;
}

export function CopyButton({ text, label = 'Copy', secret }: { text: string; label?: string; /** Keeps it out of the clipboard history. */ secret?: boolean }) {
  return (
    <IconButton label={label} onClick={() => copy(text, undefined, secret)}>
      <Copy size={14} />
    </IconButton>
  );
}

interface DialogProps {
  title: string;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
  wide?: boolean;
  onSubmit?: () => void;
  /** Escape does not close it, for content that cannot be shown again. */
  stay?: boolean;
  /** Escape closes it without a question, whatever was entered. For questions, and where `onClose` asks itself. */
  loose?: boolean;
}

const InDialog = createContext(false);

/**
 * The button on the side of a mouse goes back in the history, and a window goes away with its page. Asks before that
 * if something is lost. `leave` closes the window and goes on, if the person agrees. A page that opens another one by
 * itself, for example after saving, is not asked.
 */
export function useBackGuard(drops: () => boolean, leave: (then: () => void) => void) {
  const latest = useRef({ drops, leave });
  latest.current = { drops, leave };
  useEffect(() => {
    const onNavigate = (e: NavigateEvent) => {
      if (e.navigationType !== 'traverse' || !e.cancelable || e.defaultPrevented || !latest.current.drops()) return;
      e.preventDefault();
      const { key } = e.destination;
      latest.current.leave(() => {
        const { committed, finished } = navigation.traverseTo(key);
        // Another page can still be asked, and stay.
        for (const done of [committed, finished]) done?.catch(() => {});
      });
    };
    navigation.addEventListener('navigate', onNavigate);
    return () => navigation.removeEventListener('navigate', onNavigate);
  }, []);
}

export function Dialog({ title, onClose, children, footer, wide, onSubmit, stay, loose }: DialogProps) {
  const inside = useContext(InDialog);
  const ref = useRef<HTMLDialogElement>(null);
  const [entered] = useState(() => new Entered());
  const asking = useRef(false);
  useLayoutEffect(() => {
    const dialog = ref.current!;
    const opener = document.activeElement as HTMLElement | null;
    dialog.showModal();
    startOf(dialog)?.focus();
    entered.look(document.activeElement);
    return () => {
      dropSecondClick();
      // The browser gives the focus back only if the dialog is closed before React removes it.
      dialog.close();
      if (opener?.isConnected && document.activeElement === document.body) opener.focus();
    };
  }, []);
  /** The button is disabled while the form is on its way, and loses the focus with that. After a refusal it gets it back. */
  const sent = useRef(false);
  useEffect(() => {
    if (sent.current && !stay && [document.body, ref.current].includes(document.activeElement as HTMLElement)) ref.current!.querySelector<HTMLElement>('[type="submit"]')?.focus({ preventScroll: true });
    sent.current = !!stay;
  }, [stay]);
  /** Events of a dialog that this one has opened arrive here as well. */
  const own = (target: EventTarget) => (target as Element).closest('dialog') === ref.current;
  /** Whether something that was entered is lost. While the form is on its way, nothing is. A button that only looks something up is not disabled. */
  const drops = () => !loose && !!onSubmit && entered.any && !ref.current!.querySelector('[type="submit"]:disabled .spin');
  const discard = async (then?: () => void) => {
    if (asking.current) return;
    asking.current = true;
    const yes = await ask({ title: 'Close without saving?', body: 'What you entered is lost.', action: 'Discard changes' });
    // The key press that closed the question can reach this window right after it.
    setTimeout(() => { asking.current = false; }, 300);
    if (!yes || !ref.current) return;
    onClose();
    then?.();
  };
  /** Escape is often pressed by habit, for example to close a list. So it does not drop what was entered without a question. */
  const escape = () => {
    if (stay || asking.current) return;
    if (drops()) void discard();
    else onClose();
  };
  useBackGuard(drops, discard);
  const dialog = (
    <dialog
      ref={ref}
      className={wide ? 'wide' : ''}
      aria-label={title}
      closedby={stay ? 'none' : undefined}
      onCancel={(e) => {
        if (e.target !== ref.current) return;
        e.preventDefault();
        if (e.cancelable) escape();
      }}
      // The browser closes a dialog itself when Escape is pressed repeatedly. Whether it closes is not its decision.
      onClose={(e) => {
        if (e.target !== ref.current || ref.current.open) return;
        ref.current.showModal();
        escape();
      }}
    >
      <form
        style={{ display: 'contents' }}
        onFocus={(e) => entered.look(e.target)}
        onInput={(e) => { if (own(e.target)) entered.note(e.target); }}
        onClick={(e) => { if (own(e.target)) entered.press(e.target as Element); }}
        onSubmit={(e) => {
          e.preventDefault();
          e.stopPropagation();
          onSubmit?.();
        }}
      >
        <div className="dialog-head">
          <h2>{title}</h2>
          <IconButton label="Close" onClick={onClose}>
            <X size={16} />
          </IconButton>
        </div>
        <InDialog value={true}>
          <div className="dialog-body">{children}</div>
          {footer && <div className="dialog-foot">{footer}</div>}
        </InDialog>
      </form>
    </dialog>
  );
  // The browser never sends a form that stands inside another form.
  return inside ? createPortal(dialog, document.body) : dialog;
}

interface Question {
  title: string;
  body: ReactNode;
  action: string;
  /** For changes that destroy data: the user must type this to continue. */
  typeToConfirm?: string;
  safe?: boolean;
}

type Asked = Question & { id: number; answer: (yes: boolean) => void };
let openQuestion: ((q: Asked) => void) | null = null;
let asked = 0;

/** Asks before doing something that is hard to undo. */
export function ask(question: Question): Promise<boolean> {
  return new Promise((resolve) => (openQuestion ? openQuestion({ ...question, id: ++asked, answer: resolve }) : resolve(false)));
}

export function ConfirmHost() {
  const [question, setQuestion] = useState<Asked | null>(null);
  const [typed, setTyped] = useState('');
  useEffect(() => {
    openQuestion = (q) => {
      setTyped('');
      setQuestion((old) => {
        old?.answer(false);
        return q;
      });
    };
    return () => {
      openQuestion = null;
    };
  }, []);
  if (!question) return null;
  const finish = (yes: boolean) => {
    // Gone first, so that the window below it can give the focus back if the answer closes it.
    flushSync(() => setQuestion(null));
    question.answer(yes);
  };
  const ready = !question.typeToConfirm || typed === question.typeToConfirm;
  return (
    <Dialog
      loose
      key={question.id}
      title={question.title}
      onClose={() => finish(false)}
      onSubmit={() => ready && finish(true)}
      footer={
        <>
          <Button onClick={() => finish(false)}>Cancel</Button>
          <Button type="submit" kind={question.safe ? 'primary' : 'danger'} className="solid" disabled={!ready}>
            {question.action}
          </Button>
        </>
      }
    >
      <div className="muted break">{question.body}</div>
      {question.typeToConfirm && (
        <Field label={`Type ${question.typeToConfirm} to confirm`}>
          <input value={typed} spellCheck={false} onChange={(e) => setTyped(e.target.value)} />
        </Field>
      )}
    </Dialog>
  );
}
