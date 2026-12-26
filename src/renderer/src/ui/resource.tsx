import { useQueryClient, type QueryKey } from '@tanstack/react-query';
import { ArrowDown, ArrowUp, ArrowUpRight, BellOff, CircleStop, Copy, Download, Eraser, ExternalLink, Info, KeyRound, LogOut, Pause, Pencil, Play, Plus, RefreshCw, RotateCcw, Save, Send, Trash2, type LucideIcon } from 'lucide-react';
import { useDeferredValue, useEffect, useMemo, useRef, useState, type ComponentType, type ReactNode } from 'react';
import type { ApiRequest } from '../../../shared/types';
import { useAccount } from '../lib/account';
import { bridge, call, CfError, copy, useAction, useApi } from '../lib/api';
import { ago, bytes, dash, dateTime, num } from '../lib/format';
import { useKept } from '../lib/kept';
import { useLeaveGuard } from '../lib/leave';
import { usePins, type Pin } from '../lib/pins';
import { changedSince, createBody, dropPath, editBody, fillPath, formProblem, getPath, revealed, sendsBack, toCsv, toForm, toggleBody, toggleWarning, visible, type Action, type Column, type Field as FieldDef, type Form, type Resource, type Row, type Source, type Write } from '../lib/resource';
import { go, useRoute } from '../lib/route';
import type { Zone } from '../lib/types';
import { useWantedRow } from '../lib/wanted';
import { ask, Async, Badge, Button, Card, CopyButton, Dialog, Empty, Field, FormError, IconButton, SearchBox, Switch } from './kit';
import { RowPin } from './pin';
import { toast } from './toast';

const ICONS: Record<Action['icon'], LucideIcon> = { play: Play, pause: Pause, stop: CircleStop, signout: LogOut, restart: RotateCcw, key: KeyRound, send: Send, clear: Eraser, dismiss: BellOff, refresh: RefreshCw, copy: Copy };

/* ---------- Loading ---------- */

interface Loaded {
  rows: Row[];
  /** Cloudflare has more items than were loaded. */
  more: boolean;
}

const asRows = (value: unknown): Row[] => (Array.isArray(value) ? value : value && typeof value === 'object' ? (Object.values(value) as Row[]) : []);

async function load(def: Resource, path: string, query: ApiRequest['query']): Promise<Loaded> {
  const read = (result: unknown) => {
    const rows = asRows(def.at ? getPath(result, def.at) : result);
    for (const path of def.hide ?? []) for (const row of rows) dropPath(row, path);
    if (def.tidy) rows.forEach(def.tidy);
    return rows;
  };
  if (def.paging === 'none') {
    const res = await call({ path, query }).catch((error) => {
      if (def.missing && error instanceof CfError && error.status === 404) return undefined;
      throw error;
    });
    return { rows: read(res?.result), more: false };
  }
  const max = def.max ?? 5000;
  const per = def.perPage ?? 50;
  // With a cursor, a page can be short or empty although more follow.
  const last = 2 * Math.ceil(max / per);
  const rows: Row[] = [];
  let cursor: string | undefined;
  for (let page = 1; rows.length < max && page <= last; page++) {
    const res = await call({ path, query: { ...query, ...(def.paging === 'offset' ? { limit: per, offset: rows.length } : { per_page: per, ...(def.paging === 'cursor' ? { cursor } : { page }) }) } });
    const batch = read(res.result);
    rows.push(...batch);
    const info = res.resultInfo ?? {};
    if (def.paging === 'cursor') {
      cursor = info.cursor || info.cursors?.after || info.next_cursor || undefined;
      if (!cursor) return { rows, more: false };
    } else if (def.paging === 'offset') {
      const total = Number((res.result as Row | undefined)?.total ?? 0);
      if (!batch.length || rows.length >= total) return { rows, more: rows.length < total };
    } else {
      const done = info.total_pages !== undefined ? page >= info.total_pages : info.total_count !== undefined ? rows.length >= info.total_count : batch.length < per;
      if (done) return { rows, more: false };
    }
    if (!batch.length && def.paging !== 'cursor') return { rows, more: false };
  }
  return { rows, more: true };
}

/** The question behind the list of an account, and its place in memory, for somebody who only needs the names. */
export function listOf(def: Resource, account: string) {
  const path = def.listPath ?? def.path, list = path.startsWith('/') ? path : `/accounts/${account}/${path}`;
  return { key: ['resource', list, def.query ?? null], load: () => load(def, list, def.query) };
}

/** Everything that depends on where the resource lives. */
export function useResource(def: Resource, zone?: Zone, enabled = true) {
  const account = useAccount();
  const client = useQueryClient();
  const base = def.scope === 'zone' ? `/zones/${zone!.id}` : `/accounts/${account.id}`;
  const resolve = (path: string) => (path.startsWith('/') ? path : `${base}/${path}`);
  const list = resolve(def.listPath ?? def.path);
  const query = def.query && Object.fromEntries(Object.entries(def.query).map(([k, v]) => [k, v === '{zone}' ? zone!.id : v]));
  const key = ['resource', list, query ?? null];
  const all = () => load(def, list, query);
  return { key, resolve, query: useApi(key, all, { enabled }), /** Asks Cloudflare again, also if the list has just been loaded. */ reload: () => client.fetchQuery({ queryKey: key, queryFn: all, staleTime: 0 }) };
}

export const keyOf = (def: Resource, row: Row) => String(getPath(row, def.key) ?? '');
/** What the list shows as the name, so that dialogs say the same. */
export function nameOf(def: Resource, row: Row): string {
  const column = def.columns.find((c) => c.path === def.name);
  const value = column ? read(row, column) : getPath(row, def.name);
  return never(value) ? keyOf(def, row) : ((column && wordOf(def, column, value)) ?? String(value));
}

/* ---------- Showing values ---------- */

const LONG: [number, string][] = [[86_400, 'day'], [3600, 'hour'], [60, 'minute'], [1, 'second']];
function duration(seconds: number): string {
  if (!seconds) return 'Off';
  const [size, unit] = LONG.find(([s]) => seconds >= s && Number.isInteger(seconds / s)) ?? [1, 'second'];
  const n = seconds / size;
  return `${num(n)} ${unit}${n === 1 ? '' : 's'}`;
}

const never = (v: unknown) => v === undefined || v === null || v === '' || (typeof v === 'string' && v.startsWith('0001-01-01'));
const plain = (v: unknown): string => (never(v) ? '' : Array.isArray(v) ? v.map(plain).filter(Boolean).join(', ') : typeof v === 'object' ? JSON.stringify(v) : String(v));

const read = (row: Row, c: Column) => { const value = getPath(row, c.path); return never(value) && c.or ? getPath(row, c.or) : value; };
const CAPITALS = /\b(a(?= record)|aaaa|api|cname|dkim|dmarc|dns|https?|ip|l[347]|mfa|mx|os|spf|ssl|tls|waf)\b/gi;
const inWords = (code: string) => cap(code.replace(/[-_]/g, ' ').replace(CAPITALS, (s) => s.toUpperCase()));
const wordOf = (def: Resource, c: Column, value: unknown) => c.labels?.[String(value)] ?? def.fields?.find((f) => f.path === c.path && f.options)?.options!.find(([id]) => id === String(value))?.[1];
/** Seconds of a time such as 1h30m. */
const spanOf = (text: string) => [...text.matchAll(/(\d+)([smhd])/g)].reduce((sum, [, n, unit]) => sum + Number(n) * { s: 1, m: 60, h: 3600, d: 86_400 }[unit as 's' | 'm' | 'h' | 'd'], 0);
const isOn = (def: Resource, row: Row) => { const value = getPath(row, def.toggle!.path); return value === def.toggle!.on || (value === undefined && def.toggle!.on === false); };
/** For the middle of a sentence. Names in capitals, such as DNS, stay as they are. */
const lower = (title: string) => title.replace(/\b[A-Z][a-z\d]*\b/g, (word) => word.toLowerCase());

/** The state of a switch in words. A dash if Cloudflare does not say it. */
const stateOf = (def: Resource, row: Row) => (isOn(def, row) ? 'Yes' : typeof getPath(row, def.toggle!.path) === typeof def.toggle!.off ? 'No' : dash);

const expired = (c: Column, value: unknown) => !!c.expires && Date.parse(String(value)) < Date.now();
const subOf = (row: Row, c: Column) => c.note?.(row) ?? (c.sub && plain(getPath(row, c.sub)));

function Value({ def, column, row }: { def: Resource; column: Column; row: Row }) {
  const value = read(row, column);
  if (column.as === 'yesno') return value && column.alarm ? <Badge status="critical" label={column.alarm} /> : <>{value ? 'Yes' : 'No'}</>;
  if (column.as === 'count') return <>{Array.isArray(value) ? value.length : dash}</>;
  if (never(value)) return <span className="faint">{dash}</span>;
  const word = wordOf(def, column, value);
  if (word && column.as !== 'badge' && column.as !== 'list') return <>{word}</>;
  switch (column.as) {
    case 'badge': return <Badge status={String(value)} label={word} />;
    case 'word': return <>{inWords(String(value))}</>;
    case 'span': return <>{spanOf(String(value)) ? duration(spanOf(String(value))) : String(value)}</>;
    case 'day': return <>{new Date(value as string).toLocaleDateString(undefined, { dateStyle: 'medium', timeZone: 'UTC' })}</>;
    case 'ms': return <>{Number(value).toLocaleString('en-US', { maximumFractionDigits: 0 })} ms</>;
    case 'date': return <span title={dateTime(value as string)}>{expired(column, value) ? <Badge status="expired" /> : ago(value as string)}</span>;
    case 'num': return <>{num(Number(value))}</>;
    case 'bytes': return <>{bytes(Number(value))}</>;
    case 'seconds': return <>{duration(Math.round(Number(value)))}</>;
    case 'money': return <>{new Intl.NumberFormat('en-US', { style: 'currency', currency: String(row.currency ?? row.BillingCurrency ?? 'USD') }).format(Number(value))}</>;
    case 'list': {
      const items = (Array.isArray(value) ? value.flat() : [value]).map((v) => wordOf(def, column, v) ?? plain(v)).filter(Boolean);
      if (!items.length) return <span className="faint">{dash}</span>;
      return <span title={items.join('\n')}>{items.slice(0, 2).join(', ')}{items.length > 2 && ` and ${items.length - 2} more`}</span>;
    }
    default: return <>{plain(value)}</>;
  }
}

const NUMERIC = new Set(['num', 'bytes', 'count', 'money', 'ms']);

/* ---------- Forms ---------- */

function useSource(source?: Source) {
  const account = useAccount();
  const path = source && (source.path.startsWith('/') ? source.path : `/accounts/${account.id}/${source.path}`);
  return useApi(
    ['source', account.id, path, source?.query ?? null, source?.grouped ?? false],
    async () => {
      const def = { paging: source!.perPage ? 'page' : 'none', perPage: source!.perPage, at: source!.at, hide: source!.hide } as Resource;
      const query = path === '/zones' ? { 'account.id': account.id, ...source!.query } : source!.query;
      const { rows } = await load(def, path!, query);
      return source!.grouped ? rows.flatMap((r) => r as unknown as Row[]) : rows;
    },
    { enabled: !!source },
  );
}

function Input({ field, value, mode, onChange, onPick }: { field: FieldDef; value: Form[string]; mode: 'create' | 'edit'; onChange: (value: Form[string]) => void; onPick: (row?: Row) => void }) {
  const source = useSource(field.from);
  const label = field.optional ? `${field.label} (optional)` : field.label;
  if (value === null) return <Field label={label}><span className="hint">{field.unlisted ?? 'This value is more detailed than this form can show, so it stays as it is. Use “Edit as JSON” to change it.'}</span></Field>;
  if (field.type === 'switch') {
    return (
      <div className="row between">
        <div><div>{field.label}</div>{field.hint && <div className="small muted">{field.hint}</div>}</div>
        <Switch label={field.label} checked={value === true} onChange={onChange} />
      </div>
    );
  }
  const options: [string, string][] | undefined = field.from ? source.data?.map((r) => [String(getPath(r, field.from!.value)), String(getPath(r, field.from!.label) || getPath(r, field.from!.value))]) : field.options;
  const failed = source.error && <span className="hint" role="alert">Could not load the choices: {source.error.message}</span>;
  if (field.type === 'checks') {
    const chosen = value as string[];
    if (field.unlisted && options && chosen.some((id) => !options.some(([o]) => o === id))) return <Field label={label}><span className="hint">{field.unlisted}</span></Field>;
    const toggle = (id: string) => onChange(chosen.includes(id) ? chosen.filter((x) => x !== id) : [...chosen, id]);
    const move = (at: number, by: number) => onChange(chosen.map((id, i) => (i === at ? chosen[at + by] : i === at + by ? chosen[at] : id)));
    // Chosen entries come first, in their order. One that is not among the choices shows its ID, so that it can be moved and taken out too.
    const list = options && field.ordered ? [...chosen.map((id): [string, string] => options.find(([o]) => o === id) ?? [id, id]), ...options.filter(([id]) => !chosen.includes(id))] : options;
    return (
      <div className="field" role="group" aria-label={field.label}>
        <span>{label}</span>
        {failed || (
          <div className="checks">
            {!list ? <span className="hint">Loading</span> : !list.length ? <span className="hint" style={{ padding: 6 }}>There is nothing to choose yet.</span> : list.map(([id, text]) => {
              const at = field.ordered ? chosen.indexOf(id) : -1;
              return (
                <div key={id} className="check-row">
                  <label><input type="checkbox" checked={chosen.includes(id)} onChange={() => toggle(id)} /> {text}</label>
                  {at >= 0 && chosen.length > 1 && (
                    <>
                      <span className="small faint">{at + 1} of {chosen.length}</span>
                      <IconButton label={`Move ${text} up`} disabled={at === 0} onClick={() => move(at, -1)}><ArrowUp size={14} /></IconButton>
                      <IconButton label={`Move ${text} down`} disabled={at === chosen.length - 1} onClick={() => move(at, 1)}><ArrowDown size={14} /></IconButton>
                    </>
                  )}
                </div>
              );
            })}
          </div>
        )}
        {field.hint && <span className="hint">{field.hint}</span>}
      </div>
    );
  }
  const text = value as string;
  const hint = failed || (mode === 'edit' && field.type === 'secret' ? 'Leave empty to keep the current one.' : field.hint);
  if (field.type === 'select') {
    return (
      <Field label={label} hint={hint}>
        <select
          value={text}
          onChange={(e) => {
            onChange(e.target.value);
            onPick(source.data?.find((r) => String(getPath(r, field.from!.value)) === e.target.value));
          }}
        >
          {(field.from || !options?.some(([id]) => id === text)) && <option value={options?.some(([id]) => id === text) ? '' : text}>{text && !options?.some(([id]) => id === text) ? text : field.from && !options ? 'Loading' : field.optional ? 'None' : 'Choose one'}</option>}
          {options?.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
        </select>
      </Field>
    );
  }
  if (field.type === 'lines' || field.type === 'area' || field.type === 'json') {
    return <Field label={label} hint={hint}><textarea rows={field.type === 'area' ? 5 : 3} value={text} placeholder={field.placeholder} spellCheck={false} onChange={(e) => onChange(e.target.value)} /></Field>;
  }
  return (
    <Field label={label} hint={hint}>
      <input type={field.type === 'secret' ? 'password' : 'text'} inputMode={field.type === 'number' ? 'decimal' : undefined} autoComplete="off" spellCheck={false} value={text} placeholder={field.placeholder} onChange={(e) => onChange(e.target.value)} />
    </Field>
  );
}

/**
 * Form for one item. "Edit as JSON" shows the exact request body, so properties that have
 * no field here can still be set.
 */
export function FormDialog({ title, note, action, fields, row, mode, body, confirm, send, onClose, json = true }: {
  title: string;
  note?: string;
  action: string;
  fields: FieldDef[];
  row?: Row;
  mode: 'create' | 'edit';
  /** Turns the form into the request body. May throw an explanation. */
  body: (form: Form, picked: Record<string, Row | undefined>) => unknown;
  /** A question to ask before this body is sent. */
  confirm?: (body: Row, row?: Row) => string | undefined;
  send: (body: unknown) => Promise<unknown>;
  onClose: () => void;
  json?: boolean;
}) {
  const [start] = useState<Form>(() => toForm(fields, row));
  const [form, setForm] = useState(start);
  const [picked, setPicked] = useState<Record<string, Row | undefined>>({});
  const [text, setText] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    if (busy) return;
    setError('');
    setAttempt((n) => n + 1);
    let payload: unknown;
    if (text !== null) {
      try {
        payload = JSON.parse(text);
      } catch (e) {
        return setError(`This is not valid JSON. ${(e as Error).message}`);
      }
    } else if (mode === 'edit' && JSON.stringify(form) === JSON.stringify(start)) {
      toast.ok('Nothing was changed');
      return onClose();
    } else {
      const problem = formProblem(fields, form, mode, row);
      if (problem) return setError(problem);
      try {
        payload = body(form, picked);
      } catch (e) {
        return setError((e as Error).message);
      }
    }
    const question = confirm?.(payload as Row, row);
    if (question && !(await ask({ title: mode === 'edit' ? 'Save these changes?' : `${title}?`, body: question, action: mode === 'edit' ? 'Save' : title, safe: true }))) return;
    setBusy(true);
    try {
      await send(payload);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const toJson = () => {
    try {
      setText(JSON.stringify(body(form, picked), null, 2));
      setError('');
    } catch (e) {
      setAttempt((n) => n + 1);
      setError((e as Error).message);
    }
  };
  return (
    <Dialog
      title={title}
      stay={busy} onClose={() => { if (!busy) onClose(); }}
      onSubmit={submit}
      footer={
        <>
          {json && <Button className="left" onClick={() => { if (text === null) return toJson(); setText(null); setError(''); }}>{text === null ? 'Edit as JSON' : 'Back to the form'}</Button>}
          <Button disabled={busy} onClick={onClose}>Cancel</Button>
          <Button type="submit" kind="primary" busy={busy}>{action}</Button>
        </>
      }
    >
      {note && <p className="muted">{note}</p>}
      {text !== null ? (
        <Field label="Request body" hint="Sent to Cloudflare exactly as written. Going back to the form drops changes made here."><textarea rows={14} value={text} spellCheck={false} onChange={(e) => setText(e.target.value)} /></Field>
      ) : (
        visible(fields, form, mode).map((f) => (
          <Input key={f.path} field={f} mode={mode} value={form[f.path]} onChange={(v) => setForm((old) => ({ ...old, [f.path]: v }))} onPick={(r) => setPicked((old) => ({ ...old, [f.path]: r }))} />
        ))
      )}
      <FormError error={error} attempt={attempt} />
    </Dialog>
  );
}

/** A value to show, with a name for it. With a file name, it can also be saved to a file. */
export type Revealed = [label: string, value: string, fileName?: string];

/** Saves text that the app holds to a file that the user chooses. */
async function saveText(text: string, name: string) {
  const res = await bridge.saveText(text, name);
  if (res?.ok) toast.ok(`Saved to ${res.path}`);
  else if (res) toast.error(res.error ?? 'Could not save the file');
}

/** Values that Cloudflare returns once, right after creating something. Give it a new key for every new secret. */
export function RevealDialog({ title, values, onClose }: { title: string; values: Revealed[]; onClose: () => void }) {
  const question = { title: 'Leave without saving this?', body: 'Cloudflare may not show it again, and Slopflare does not keep it.', action: 'Leave' };
  useLeaveGuard(() => true, question, { ...question, title: 'Close without saving this?', action: 'Close' });
  return (
    <Dialog stay title={title} onClose={onClose} footer={<Button kind="primary" onClick={onClose}>I have saved it</Button>}>
      <p className="muted">Copy this now. Cloudflare may not show it again, and Slopflare does not keep it.</p>
      {values.map(([label, value, fileName]) => (
        <div className="field" key={label}>
          <span>{label}</span>
          <div className="row inset"><span className="mono break grow" style={{ userSelect: 'text', whiteSpace: 'pre-wrap', maxHeight: 180, overflowY: 'auto' }}>{value}</span>{fileName && <IconButton label={`Save ${label} to a file`} onClick={() => saveText(value, fileName)}><Save size={14} /></IconButton>}<CopyButton secret text={value} label={`Copy ${label}`} /></div>
        </div>
      ))}
    </Dialog>
  );
}

/* ---------- The list ---------- */

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
/** Rows shown at first, and added by "Show more". */
const PAGE = 200;

type Opened = { kind: 'create' } | { kind: 'edit' | 'details'; row: Row } | { kind: 'action'; row: Row; action: Action };

interface Job {
  /** Built when it is sent, from the newest state of the item. */
  req: () => ApiRequest | Promise<ApiRequest>;
  done: string;
  write?: Write;
  /** Title of the dialog that shows what Cloudflare returned once. */
  title?: string;
  /** The dialog that this was sent from. */
  dialog?: Opened;
}

/** Keyed by their place. One that takes the place of another, as "Open again" does after "Dismiss", is the same button then and keeps the focus. */
export const rowActions = (def: Resource, row: Row, act: (row: Row, action: Action) => void) => def.actions?.filter((a) => !a.when || a.when(row)).map((a, i) => {
  const Icon = ICONS[a.icon];
  return <IconButton key={i} label={`${a.label}: ${nameOf(def, row)}`} title={a.label} onClick={() => act(row, a)}><Icon size={15} /></IconButton>;
});

const editable = (def: Resource, row: Row) => !!def.edit && !!def.fields && (!def.edit.when || def.edit.when(row));

/** List of one product, with everything that can be done to its items. */
/** A column whose values come from somewhere else than the list, such as figures. */
export interface MoreColumn { label: string; cell: ComponentType<{ row: Row }>; /** Words instead of a number. */ text?: true }

export function ResourceCard({ def, zone, parent, place, onOpen = place && ((id) => go(...place, id)), toolbar, more, refresh = [] }: { def: Resource; zone?: Zone; parent?: Row; /** The address of the page that each item has, without the item. */ place?: string[]; /** For items that open in another way. */ onOpen?: (key: string) => void; toolbar?: ReactNode; /** Numbers beside the columns of the definition. */ more?: MoreColumn[]; /** What else a change here makes old. */ refresh?: QueryKey[] }) {
  const account = useAccount();
  const { key, resolve, query, reload } = useResource(def, zone);
  const [text, setText] = useKept(['filter', ...key], '');
  const [limit, setLimit] = useState(PAGE);
  const [dialog, setDialog] = useState<Opened | null>(null);
  const [reveal, setReveal] = useState<{ id: number; title: string; values: Revealed[] } | null>(null);
  const showing = useRef(dialog);
  showing.current = dialog;
  const heading = useRef<HTMLHeadingElement>(null);
  const removing = useRef(false);

  const item = (row: Row) => `${def.path}/${encodeURIComponent(keyOf(def, row))}`;
  const request = (write: Write, method: ApiRequest['method'], path: string, body: unknown): ApiRequest => ({
    method: write.method ?? method,
    path: resolve(path),
    ...(body === undefined ? {} : write.form ? { form: Object.fromEntries(Object.entries(body as Row).map(([k, v]) => [k, String(v)])) } : { body }),
  });
  const run = useAction(async ({ req, write, title }: Job) => {
    const res = await call(await req()), problem = write?.failed?.(res.result);
    if (problem) throw new Error(problem);
    const values = write ? revealed(res.result, write) : [];
    if (values.length) setReveal((old) => ({ id: (old?.id ?? 0) + 1, title: title ?? '', values }));
  }, {
    success: (v) => v.done,
    refresh: [key, ...refresh],
    needs: def.needs,
    // The form shows the error itself, as long as it is still open.
    inline: (v) => !!v.dialog && v.dialog === showing.current,
    // Another dialog may be open by now.
    onDone: (v) => { if (v.dialog) setDialog((now) => (now === v.dialog ? null : now)); },
  });

  /** The item as it is at Cloudflare now. Taken from the list, because the answer for a single item can have another shape. */
  const current = async (row: Row): Promise<Row> => {
    const now = (await reload()).rows.find((r) => keyOf(def, r) === keyOf(def, row));
    if (!now) throw new Error(`This ${def.noun} is no longer in the list. It may have been deleted elsewhere.`);
    return now;
  };
  const target = (row: Row) => (def.edit!.path ? fillPath(def.edit!.path, row) : item(row));

  const toggle = async (row: Row, on: boolean) => {
    const name = nameOf(def, row), word = on ? 'on' : 'off', warning = toggleWarning(row, def, on), verb = def.toggle!.verbs?.[on ? 0 : 1];
    if (warning && !(await ask({ title: verb ? `${verb} ${name}?` : `Turn ${word} the ${def.noun} ${name}?`, body: warning, action: verb ?? `Turn ${word} ${def.noun}`, safe: on && !def.toggle!.typed, typeToConfirm: def.toggle!.typed && name }))) return;
    run.mutate({ done: verb ? 'Cloudflare is making the change' : `${name} is ${word}`, req: async () => {
      const now = def.edit!.keep || def.toggle!.path.includes('.') ? await current(row) : row;
      const body = toggleBody(now, def, on);
      return request(def.edit!, 'PATCH', target(now), def.edit!.prepare ? def.edit!.prepare(body, { row: now, picked: {}, zone, parent }) : body);
    } });
  };
  const save = async (row: Row, body: unknown): Promise<ApiRequest> => {
    if (sendsBack(body, def.edit!) && changedSince(row, await current(row), body, def.edit!)) throw new Error(`This ${def.noun} was changed elsewhere after you opened it. Close this window and open it again, so that the other change is not lost.`);
    return request(def.edit!, 'PATCH', target(row), body);
  };
  const remove = async (row: Row) => {
    const { warning, typed, verb = 'Delete', prepare, path } = def.remove!;
    const name = nameOf(def, row);
    const yes = await ask({ title: `${verb} the ${def.noun} ${name}?`, body: typeof warning === 'function' ? warning(row) : warning, action: `${verb} ${def.noun}`, typeToConfirm: typed ? (name.length <= 40 ? name : verb.toLowerCase()) : undefined });
    if (!yes) return;
    removing.current = true;
    run.mutate({ req: () => request(def.remove!, 'DELETE', path ? fillPath(path, row) : item(row), prepare?.({}, { row, picked: {}, zone, parent })), done: `${cap(def.noun)} ${verb === 'Delete' ? 'deleted' : verb === 'Revoke' ? 'revoked' : 'removed'}` }, { onError: () => { removing.current = false; } });
  };
  const act = async (row: Row, action: Action) => {
    if (action.fields) return setDialog({ kind: 'action', row, action });
    if (action.confirm && !(await ask({ title: `${action.label}?`, body: <><b>{nameOf(def, row)}</b><br />{action.confirm}</>, action: action.label, safe: !['clear', 'stop', 'signout'].includes(action.icon) }))) return;
    const body = action.prepare ? action.prepare({ ...action.fixed }, { row, picked: {}, zone, parent }) : action.fixed;
    run.mutate({ req: () => request(action, 'POST', `${def.path}/${fillPath(action.path!, row)}`, body), write: action, title: action.label, done: action.done ?? 'Done' });
  };
  const exportCsv = async (rows: Row[]) => {
    const columns = def.columns.flatMap((c) => [[c.label, c.path, c.or], ...(c.sub ? [[`${c.label}, detail`, c.sub]] : [])] as [string, string, string?][]);
    const cells = rows.map((r) => columns.map(([, path, or]) => { const v = getPath(r, path) ?? (or && getPath(r, or)); return typeof v === 'number' || typeof v === 'boolean' ? v : plain(v); }));
    await saveText(toCsv([columns.map(([label]) => label), ...cells]), `${def.title.toLowerCase().replace(/\W+/g, '-')}.csv`);
  };

  const error = query.data ? undefined : query.error;
  const refusal = def.offer && error instanceof CfError && !error.rejected && error.status >= 400 && error.status < 500 && error.status !== 429 ? (error.denied ? 'token' : 'account') : undefined;
  const dashboard = def.dashboard && <Button onClick={() => bridge.openExternal(def.dashboard!.startsWith('https:') ? def.dashboard! : `https://dash.cloudflare.com/${account.id}/${zone ? `${zone.name}/` : ''}${def.dashboard}`)}><ArrowUpRight size={14} /> Open in Cloudflare</Button>;

  const rows = query.data?.rows, opens = !!(def.child || def.opens) && !!onOpen;
  const words = useDeferredValue(text).toLowerCase().trim();
  const filtering = !!words;
  // Prepared once per load, because a list can have thousands of rows.
  const texts = useMemo(() => (filtering ? rows?.map((r) => JSON.stringify(r).toLowerCase()) : undefined), [rows, filtering]);
  const shown = useMemo(() => (texts ? rows!.filter((_, i) => texts[i].includes(words)) : (rows ?? [])), [rows, texts, words]);
  const filter = (value: string) => {
    setText(() => value);
    setLimit(PAGE);
  };
  useEffect(() => {
    // The button that had the focus went away with its row.
    if (removing.current && document.activeElement === document.body) heading.current?.focus();
    removing.current = false;
  }, [rows]);
  const pins = usePins(account.id), at = useRoute();
  /** An item with a page of its own is pinned with that page. The others are found in this list. */
  const pinOf = (row: Row): Pin => { const id = keyOf(def, row), note = cap(def.noun); return place && opens ? { name: nameOf(def, row), to: [...place, id], note } : { name: nameOf(def, row), to: at, note, row: { list: def.id, id } }; };
  useWantedRow(def.id, { rows, loading: query.isFetching, idOf: (r) => keyOf(def, r), noun: def.noun }, (row) => (opens ? onOpen!(keyOf(def, row)) : setDialog({ kind: 'details', row })));
  const canCreate = !!def.create && (!!rows || !query.error);
  const createButton = canCreate && <Button kind="primary" onClick={() => setDialog({ kind: 'create' })}><Plus size={15} /> {def.create!.label ?? `Add ${def.noun}`}</Button>;

  return (
    <Card
      title={<><h2 ref={heading} tabIndex={-1}>{def.title}</h2>{rows && rows.length > 0 && <span className="count">{num(rows.length)}{query.data!.more && '+'}</span>}</>}
      actions={
        <>
          {rows && rows.length > 0 && (
            <>
              {(rows.length > 5 || text) && <SearchBox value={text} onChange={filter} placeholder={`Filter ${lower(def.title)}`} />}
              <Button onClick={() => exportCsv(shown)}><Download size={14} /> Export CSV</Button>
            </>
          )}
          {rows && dashboard}
          {toolbar}
          {rows && rows.length > 0 && createButton}
        </>
      }
    >
      {refusal === 'account' ? <Empty title={def.offer!.title} action={dashboard}>{def.offer!.text} Cloudflare answered: {error!.message}</Empty> : <Async query={query} needs={def.needs}>
        {() => !rows!.length ? <Empty title={`No ${lower(def.title)}${def.create ? ' yet' : ''}`} action={createButton}>{def.about}</Empty> : !shown.length ? <Empty title={`Nothing matches “${text}”`} action={<Button onClick={() => filter('')}>Clear filter</Button>} /> : (
          <>
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    {def.columns.map((c) => <th key={c.label} className={NUMERIC.has(c.as ?? '') ? 'num' : ''}>{c.label}</th>)}
                    {more?.map((m) => <th key={m.label} className={m.text ? undefined : 'num'}>{m.label}</th>)}
                    {def.toggle && <th>{def.toggle.label}</th>}
                    <th><span className="sr">Actions</span></th>
                  </tr>
                </thead>
                <tbody>
                  {shown.slice(0, limit).map((row, i) => {
                    const id = keyOf(def, row);
                    const link = def.link && getPath(row, def.link), name = nameOf(def, row);
                    return (
                      <tr key={`${id}-${i}`}>
                        {def.columns.map((c, n) => {
                          const sub = subOf(row, c);
                          return (
                            <td key={c.label} className={NUMERIC.has(c.as ?? '') ? 'num' : c.as === 'mono' ? 'mono' : ''}>
                              <div className={c.as === 'badge' ? '' : 'cell'} title={!c.as || c.as === 'mono' ? wordOf(def, c, read(row, c)) ?? plain(read(row, c)) : undefined}>
                                {n === 0 ? <button className="link" onClick={() => (opens ? onOpen!(id) : setDialog({ kind: 'details', row }))}><Value def={def} column={c} row={row} /></button> : <Value def={def} column={c} row={row} />}
                              </div>
                              {sub && sub !== plain(read(row, c)) && <div className="small faint cell" title={sub}>{sub}</div>}
                            </td>
                          );
                        })}
                        {more?.map(({ label, cell: Cell, text: words }) => <td key={label} className={words ? undefined : 'num'}><Cell row={row} /></td>)}
                        {def.toggle && <td>{def.toggle.when && !def.toggle.when(row) ? stateOf(def, row) : <Switch label={`${def.toggle.label}: ${name}`} checked={isOn(def, row)} disabled={run.isPending} onChange={(on) => toggle(row, on)} />}</td>}
                          <td className="end">
                            <RowPin pin={pinOf(row)} pins={pins} />
                            {rowActions(def, row, act)}
                            {typeof link === 'string' && link && <IconButton label={`Open in browser: ${name}`} title="Open in browser" onClick={() => bridge.openExternal(/^https?:/.test(link) ? link.replace(/^http:/, 'https:') : `https://${link}`)}><ExternalLink size={15} /></IconButton>}
                            {editable(def, row) && <IconButton label={`Edit ${name}`} onClick={() => setDialog({ kind: 'edit', row })}><Pencil size={15} /></IconButton>}
                            {def.remove && (!def.remove.when || def.remove.when(row)) && <IconButton label={`${def.remove.verb ?? 'Delete'} ${name}`} danger onClick={() => remove(row)}><Trash2 size={15} /></IconButton>}
                          </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            {(query.data!.more || shown.length > limit) && (
              <div className="table-foot">
                <span>{shown.length > limit && `Showing ${num(limit)} of ${num(shown.length)}.`} {query.data!.more && `Only the first ${num(rows!.length)} were loaded.`}</span>
                {shown.length > limit && <Button onClick={() => setLimit(limit + PAGE)}>Show more</Button>}
              </div>
            )}
          </>
        )}
      </Async>}
      {refusal === 'token' && <div className="table-foot"><span>{def.offer!.text}</span></div>}

      {dialog?.kind === 'create' && (
        <FormDialog
          title={def.create!.label ?? `Add ${def.noun}`} note={def.create!.note} action={(def.create!.label ?? 'Add').split(' ')[0]} mode="create" fields={def.fields!}
          body={(form, picked) => { const body = createBody(def.fields!, form, def.create!.fixed); return def.create!.prepare ? def.create!.prepare(body, { picked, zone, parent }) : body; }}
          confirm={def.create!.confirm}
          send={(body) => run.mutateAsync({ dialog, req: () => request(def.create!, 'POST', def.create!.path ?? def.path, body), write: def.create!, title: `${cap(def.noun)} added`, done: `${cap(def.noun)} added` })}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog?.kind === 'edit' && (
        <FormDialog
          title={`Edit ${nameOf(def, dialog.row)}`} action="Save" mode="edit" fields={def.fields!} row={dialog.row}
          body={(form, picked) => { const body = editBody(def.fields!, form, dialog.row, def.edit!); return def.edit!.prepare ? def.edit!.prepare(body, { row: dialog.row, picked, zone, parent }) : body; }}
          confirm={def.edit!.confirm}
          send={(body) => run.mutateAsync({ dialog, req: () => save(dialog.row, body), write: def.edit!, title: `${cap(def.noun)} saved`, done: 'Changes saved' })}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog?.kind === 'action' && (
        <FormDialog
          title={dialog.action.label} note={dialog.action.confirm} action={dialog.action.label.split(' ')[0]} mode="create"
          fields={dialog.action.fields!.map((f) => (dialog.action.takes?.includes(f.path) ? { ...f, value: toForm([f], dialog.row)[f.path] ?? undefined } : f))}
          body={(form, picked) => { const body = createBody(dialog.action.fields!, form, dialog.action.fixed); return dialog.action.prepare ? dialog.action.prepare(body, { row: dialog.row, picked, zone, parent }) : body; }}
          send={(body) => run.mutateAsync({ dialog, req: () => request(dialog.action, 'POST', `${def.path}/${fillPath(dialog.action.path!, dialog.row)}`, body), write: dialog.action, title: dialog.action.label, done: dialog.action.done ?? 'Done' })}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog?.kind === 'details' && <Details def={def} row={dialog.row} onClose={() => setDialog(null)} onEdit={editable(def, dialog.row) ? () => setDialog({ kind: 'edit', row: dialog.row }) : undefined} />}
      {reveal && <RevealDialog key={reveal.id} title={reveal.title} values={reveal.values} onClose={() => setReveal(null)} />}
    </Card>
  );
}

function Details({ def, row, onClose, onEdit }: { def: Resource; row: Row; onClose: () => void; onEdit?: () => void }) {
  const account = useAccount();
  const json = JSON.stringify(row, null, 2);
  const closed = onEdit ? undefined : def.edit?.closed;
  return (
    <Dialog wide title={nameOf(def, row)} onClose={onClose} footer={<><Button className="left" onClick={() => copy(json, 'JSON copied')}>Copy as JSON</Button>{onEdit && <Button onClick={onEdit}>Edit</Button>}<Button kind="primary" onClick={onClose}>Close</Button></>}>
      {closed && <div className="note-box"><Info size={16} /><div>{closed.text} {closed.url && <button type="button" className="link go" onClick={() => bridge.openExternal(closed.url!.replace('{account}', account.id))}>Open it in Cloudflare</button>}</div></div>}
      <dl className="kv-list">
        {def.columns.map((c) => {
          const value = read(row, c);
          const sub = subOf(row, c);
          return (
            <div key={c.label} style={{ display: 'contents' }}>
              <dt>{c.label}</dt>
              <dd className={c.as === 'mono' ? 'mono' : ''}>
                {c.as === 'date' && !never(value) ? <>{dateTime(value as string)} {expired(c, value) && <Badge status="expired" />}</> : c.as === 'list' ? [value].flat(2).map((v) => wordOf(def, c, v) ?? plain(v)).filter(Boolean).join(', ') || dash : <Value def={def} column={c} row={row} />}
                {sub && sub !== plain(value) && <div className="small faint">{sub}</div>}
              </dd>
            </div>
          );
        })}
        {def.toggle && <><dt>{def.toggle.label}</dt><dd>{stateOf(def, row)}</dd></>}
      </dl>
      <div className="inset"><pre style={{ padding: 0, maxHeight: 320 }}>{json}</pre></div>
    </Dialog>
  );
}
