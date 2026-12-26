import { useQueryClient } from '@tanstack/react-query';
import { Copy, Download, TriangleAlert } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { useAccount } from '../lib/account';
import { bridge, call, copy, get, useApi } from '../lib/api';
import { num } from '../lib/format';
import type { Filter } from '../lib/filters';
import { filterFields, frameOf, frameProblem, KEPT, limitNote, NOTHING, SPANS, type FoundKey, type Frame, type Look, type Span, type StackBy, type UsageLimit } from '../lib/observability';
import type { WorkerScript } from '../lib/types';
import { logText, type LogEntry, type Observability } from '../lib/worker';
import { DateInput } from '../ui/date-input';
import { Button, Dialog, Field, FormError, IconButton, Segmented } from '../ui/kit';
import { toast } from '../ui/toast';

export const READ = 'Workers Observability Read';
export const WRITE = 'Workers Observability';
export const telemetry = (account: string) => `/accounts/${account}/workers/observability`;

/* ---------- What somebody looks at ---------- */

export interface View {
  span: Span;
  /** Where the way back from an own range leads. */
  hours: number;
  look: Look;
  traces: Look;
  by: StackBy;
  /** A field of lib/observability.ts, or empty for one line per request. */
  group: string;
}
const FIRST: View = { span: { hours: 24 }, hours: 24, look: NOTHING, traces: NOTHING, by: 'level', group: '' };
/** Only what was chosen, never what was found. It is gone when the app is closed. */
const chosen = new Map<string, View>();
const placeOf = (account: string, worker = '') => `${account}/${worker}`;

export function useView(worker?: string) {
  const place = placeOf(useAccount().id, worker);
  const [view, setView] = useState(chosen.get(place) ?? FIRST);
  const change = (next: Partial<View>) => {
    const to = { ...view, ...next, ...(next.span && 'hours' in next.span ? { hours: next.span.hours } : {}) };
    chosen.set(place, to);
    setView(to);
  };
  return [view, change] as const;
}

const stored = new Set<string>();
/** Prepares the logs of a Worker, or of all, for the page that is opened next. */
export function lookFor(account: string, worker: string | undefined, look: Partial<Look>, hours = 24) {
  const place = placeOf(account, worker);
  chosen.set(place, { ...FIRST, span: { hours }, hours, look: { ...NOTHING, ...look } });
  stored.add(place);
}
/** Whether somebody comes from `lookFor`, and not to watch what happens now. */
export const wantsStored = (account: string, worker: string) => stored.delete(placeOf(account, worker));

/** The range as two moments. They stay the same until somebody asks for newer events, so that a chart, a list and its next part fit together. */
export function useFrame(span: Span): [Frame, () => void] {
  const [at, setAt] = useState({ span, now: Date.now() });
  if (at.span !== span) setAt({ span, now: Date.now() });
  return [useMemo(() => frameOf(span, at.now), [span, at.now]), () => setAt({ span, now: Date.now() })];
}

/** Log lines leave memory together with the page that showed them. */
export function useForget(...key: string[]) {
  const client = useQueryClient();
  useEffect(() => () => { client.removeQueries({ queryKey: key }); }, [key.join('/')]);
}

/* ---------- The time range ---------- */

const local = (t: number) => new Date(t - new Date(t).getTimezoneOffset() * 60_000).toISOString().slice(0, 16);

export function SpanPicker({ view, change }: { view: View; change: (next: Partial<View>) => void }) {
  const [asking, setAsking] = useState(false);
  const own = !('hours' in view.span);
  return (
    <>
      <Segmented label="Period" value={own ? 'own' : String((view.span as { hours: number }).hours)} onChange={(id) => (id === 'own' ? setAsking(true) : change({ span: { hours: Number(id) } }))} options={[...SPANS, ['own', 'Own range']]} />
      {asking && <OwnRange first={frameOf(view.span, Date.now())} onClose={() => setAsking(false)} onSave={(span) => { change({ span }); setAsking(false); }} />}
    </>
  );
}

function OwnRange({ first, onSave, onClose }: { first: Frame; onSave: (frame: Frame) => void; onClose: () => void }) {
  const [from, setFrom] = useState(local(first.from)), [to, setTo] = useState(local(first.to));
  const [tried, setTried] = useState(0);
  const now = Date.now(), frame = { from: new Date(from).getTime(), to: new Date(to).getTime() }, wrong = frameProblem(frame, now);
  return (
    <Dialog loose title="Choose a time range" onClose={onClose} onSubmit={() => (wrong ? setTried(tried + 1) : onSave({ from: Math.max(frame.from, now - KEPT), to: Math.min(frame.to, now) }))} footer={<><Button onClick={onClose}>Cancel</Button><Button kind="primary" type="submit">Show this range</Button></>}>
      <div className="cols">
        <Field label="From"><DateInput type="datetime-local" value={from} min={local(now - KEPT)} max={local(now)} onChange={(e) => setFrom(e.target.value)} /></Field>
        <Field label="To"><DateInput type="datetime-local" value={to} min={local(now - KEPT)} max={local(now + 60_000)} onChange={(e) => setTo(e.target.value)} /></Field>
      </div>
      <p className="small muted">Your local time. Cloudflare keeps logs and traces for 7 days.</p>
      {tried > 0 && wrong && <FormError error={wrong} attempt={tried} />}
    </Dialog>
  );
}

/* ---------- Shared data ---------- */

export type Script = WorkerScript & { observability?: Observability | null };
/** The list of Workers says what each of them records. */
export const useScripts = () => {
  const account = useAccount();
  return useApi(['workers', account.id], () => get<Script[]>(`/accounts/${account.id}/workers/scripts`));
};

/** The fields for filters: known ones, everything that the logs have, and the values that exist. */
export function useFields({ worker, frame, used, traces }: { worker?: string; frame: Frame; used: Filter[]; traces?: boolean }) {
  const account = useAccount();
  const scripts = useScripts();
  const only = worker ? { filters: [{ key: '$metadata.service', operation: 'eq', type: 'string', value: worker }] } : {};
  const keys = useApi(['telemetry', account.id, worker ?? '', 'keys'], async () => (await call<FoundKey[]>({ method: 'POST', path: `${telemetry(account.id)}/telemetry/keys`, body: { ...frame, limit: 1000, ...only } })).result ?? []);
  const suggest = async ({ key, type }: FoundKey, typed: string) => {
    const { result } = await call<{ value: string | number | boolean }[]>({ method: 'POST', path: `${telemetry(account.id)}/telemetry/values`, body: { datasets: [], key, type, timeframe: frame, limit: 50, ...only, ...(typed ? { needle: { value: typed } } : {}) } });
    return [...new Set((result ?? []).map((v) => String(v.value)))].filter((v) => v && v.toLowerCase().includes(typed.toLowerCase())).slice(0, 30);
  };
  return filterFields({ workers: worker ? undefined : scripts.data?.map((s) => s.id) ?? [], found: keys.data, used, traces, suggest });
}

export const useLimit = () => {
  const account = useAccount();
  return useApi(['observability-limit', account.id], () => get<UsageLimit>(`/accounts/${account.id}/observability/usage/limit`));
};

/** Why events are missing, if Cloudflare leaves some out. A thin list without a reason looks like an error of the app. */
export function LimitNote() {
  const { data } = useLimit(), note = data && limitNote(data);
  return note ? <div className="stale-note bare" role="status"><TriangleAlert size={15} /><span className="grow">{note}</span></div> : null;
}

export function Export({ name, entries }: { name: string; entries: LogEntry[] }) {
  const save = async () => {
    const res = await bridge.saveText(logText(entries), `${name}-logs-${new Date().toISOString().slice(0, 19).replaceAll(':', '-')}.txt`);
    if (res?.ok) toast.ok(`Saved to ${res.path}`);
    else if (res) toast.error(res.error ?? 'The file could not be saved.');
  };
  return (
    <>
      <IconButton label="Copy events" disabled={!entries.length} onClick={() => copy(logText(entries), `${num(entries.length)} event${entries.length === 1 ? '' : 's'} copied`)}><Copy size={15} /></IconButton>
      <IconButton label="Save events as a file" disabled={!entries.length} onClick={save}><Download size={15} /></IconButton>
    </>
  );
}
