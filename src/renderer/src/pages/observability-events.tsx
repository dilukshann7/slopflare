import { keepPreviousData, useInfiniteQuery } from '@tanstack/react-query';
import { Activity, Braces, ChevronRight, Copy, ExternalLink, Info, LoaderCircle, RefreshCw, Waypoints, X } from 'lucide-react';
import { memo, useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { useAccount } from '../lib/account';
import { bridge, call, copy, useApi, type CfError } from '../lib/api';
import { withFilter, type Filter } from '../lib/filters';
import { country, dash, num } from '../lib/format';
import {
  chartQuery, entryOf, EVENT_PAGE, eventsQuery, extras, GROUP_LIMIT, groupLabel, groupQuery, GROUPS, groupsOf, isEmpty, momentNames, pointsOf, runQuery, runsOf, spanLabel, stacksOf, stepLabel, stepOf, took, filterValue,
  type Calculation, type Frame, type Look, type Run, type StackBy, type TelemetryEvent,
} from '../lib/observability';
import { total } from '../lib/ranges';
import { go } from '../lib/route';
import { keepsLogs, outcomeLabel, type LogEntry } from '../lib/worker';
import { Async, Badge, Button, Card, Dialog, Empty, IconButton, SearchBox, Segmented } from '../ui/kit';
import { Filters } from '../ui/filters';
import { Trend } from '../ui/trend';
import { Export, LimitNote, READ, telemetry, useFields, useFrame, useScripts, type View } from './observability-parts';
import { TraceInline } from './observability-traces';
import './ai.css';
import './workers.css';
import './observability.css';

const DASHBOARD = 'https://dash.cloudflare.com/?to=/:account/workers-and-pages/observability';

/** The field for words. Cloudflare searches through everything it has, so it is asked only after the typing stops. */
export function Words({ value, onChange, placeholder }: { value: string; onChange: (words: string) => void; placeholder: string }) {
  const [text, setText] = useState(value), latest = useRef(onChange);
  // Something else can be chosen before the typing counts, and that must stay.
  latest.current = onChange;
  useEffect(() => setText((now) => (now.trim() === value ? now : value)), [value]);
  useEffect(() => {
    if (text.trim() === value) return;
    const timer = setTimeout(() => latest.current(text.trim()), 500);
    return () => clearTimeout(timer);
  }, [text, value]);
  return <SearchBox value={text} onChange={setText} placeholder={placeholder} />;
}

/** The way back from a range that was chosen, or that a click into the chart made. */
export const OwnSpan = ({ view, change }: { view: View; change: (next: Partial<View>) => void }) => ('hours' in view.span ? null : (
  <button type="button" className="filter" aria-label="Remove the time range" title={`Back to the last ${view.hours < 1 ? `${view.hours * 60} minutes` : view.hours === 1 ? 'hour' : `${view.hours} hours`}`} onClick={() => change({ span: { hours: view.hours } })}><span>{spanLabel(view.span)}</span><X size={13} /></button>
));

interface EventsProps {
  /** Only this Worker. Without it, all of them. */
  worker?: string;
  view: View;
  change: (next: Partial<View>) => void;
  /** Said when this Worker keeps no logs, with the way to change that. */
  off?: ReactNode;
  offAction?: ReactNode;
  /** Stands below the list. */
  note?: ReactNode;
}

/** The events of Workers: how many there were, and each request with everything it logged. */
export function EventsView({ worker, view, change, off, offAction, note }: EventsProps) {
  const account = useAccount();
  const [frame, refresh] = useFrame(view.span);
  const look: Look = { ...view.look, worker }, { filters } = view.look;
  const set = (next: Partial<Look>) => change({ look: { ...view.look, ...next } });
  const add = useRef((_: Filter) => {});
  add.current = (filter) => set({ filters: withFilter(filters, filter) });
  // The same function every time, so that the rows are not drawn again without a reason.
  const onFilter = useCallback((filter: Filter) => add.current(filter), []);
  const fields = useFields({ worker, frame, used: filters });
  const key = ['telemetry', account.id, worker ?? '', 'events'], path = `${telemetry(account.id)}/telemetry/query`;
  const list = useInfiniteQuery<{ events: TelemetryEvent[]; total?: number }, CfError, { events: TelemetryEvent[]; total?: number }[], unknown[], string | undefined>({
    queryKey: [...key, frame, look],
    queryFn: async ({ pageParam }) => {
      const { result } = await call<{ events?: { count?: number; events?: TelemetryEvent[] } }>({ method: 'POST', path, body: eventsQuery(frame, look, pageParam) });
      return { events: result?.events?.events ?? [], total: result?.events?.count };
    },
    initialPageParam: undefined,
    getNextPageParam: ({ events }) => (events.length < EVENT_PAGE ? undefined : events.at(-1)!.$metadata.id),
    select: ({ pages }) => pages,
    enabled: !view.group,
    // The range does not move, so what was found in it stays right.
    staleTime: Infinity,
    placeholderData: keepPreviousData,
  });
  const events = list.data?.flatMap((p) => p.events) ?? [], runs = runsOf(events), count = Math.max(list.data?.[0]?.total ?? 0, events.length);
  const errorsOnly = view.look.errors;

  return (
    <div className="stack">
      <LimitNote />
      <div className="ob-bar">
        <Words value={view.look.words} onChange={(words) => set({ words })} placeholder="Search in all logs" />
        <Segmented label="Events" value={errorsOnly ? 'errors' : 'all'} onChange={(id) => set({ errors: id === 'errors' })} options={[['all', 'All'], ['errors', 'Errors only']]} />
        <OwnSpan view={view} change={change} />
        <Filters fields={fields} value={filters} onChange={(next) => set({ filters: next })} />
        <span className="ob-tools">
          <IconButton label="Load the newest events" onClick={refresh}><RefreshCw size={15} className={list.isFetching && !list.isFetchingNextPage ? 'spin' : ''} /></IconButton>
          <Export name={worker ?? 'workers'} entries={runs.map(entryOf)} />
          <IconButton label="Open logs in the Cloudflare dashboard" onClick={() => bridge.openExternal(DASHBOARD)}><ExternalLink size={15} /></IconButton>
        </span>
      </div>
      {(!off || !!view.group || events.length > 0) && <Chart worker={worker} view={view} change={change} frame={frame} look={look} quiet={!!view.group || !!list.error} />}
      <Card
        title={<><h2>{view.group ? 'Groups' : 'Requests'}</h2>{!view.group && count > 0 && <span className="count">{num(count)} event{count === 1 ? '' : 's'}</span>}</>}
        actions={<label className="ob-group"><span>Group by</span><select value={view.group} onChange={(e) => change({ group: e.target.value })}><option value="">Each request</option>{GROUPS.filter(([id]) => id !== 'worker' || !worker).map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select></label>}
      >
        {view.group ? <Groups worker={worker} id={view.group} frame={frame} look={look} onPick={(value) => change({ group: '', look: { ...view.look, filters: withFilter(filters, { field: view.group, op: 'is', value: filterValue(view.group, value) }) } })} /> : (
          <Async query={list} rows={8} needs={READ}>
            {() => runs.length ? (
              <>
                {off && <div className="note-box wk-in-card wk-one-run"><Info size={15} /><div className="grow">Cloudflare does not keep new logs of this Worker.</div>{offAction}</div>}
                <Runs runs={runs} worker={worker} frame={frame} onFilter={onFilter} />
              </>
            ) : <Nothing worker={worker} look={view.look} off={off} offAction={offAction} />}
          </Async>
        )}
        {list.isFetchNextPageError && <p className="wk-bad wk-in-card" role="alert">{list.error?.message}</p>}
        {!view.group && runs.length > 0 && (
          <div className="table-foot">
            <span>{num(runs.length)} request{runs.length === 1 ? '' : 's'} from {num(events.length)} of {num(count)} event{count === 1 ? '' : 's'}. {note ?? 'New ones appear about a minute after they happened.'}</span>
            {list.hasNextPage && <Button busy={list.isFetchingNextPage} onClick={() => list.fetchNextPage()}>Load more</Button>}
          </div>
        )}
      </Card>
      {!worker && <WithoutLogs />}
    </div>
  );
}

/** Why a list is empty, and what helps. */
function Nothing({ worker, look, off, offAction }: { worker?: string; look: Look; off?: ReactNode; offAction?: ReactNode }) {
  const scripts = useScripts();
  if (off) return <Empty title="Logs are not kept" action={offAction}>{off}</Empty>;
  if (!isEmpty(look)) return <Empty title={look.errors && !look.words && !look.filters.length ? 'No errors in this period' : 'Nothing matches'}>Try a longer period{look.words || look.filters.length ? ', other words or fewer filters' : ''}.</Empty>;
  if (!worker && scripts.data?.length && !scripts.data.some((s) => keepsLogs(s.observability))) return <Empty title="Logs are not kept" action={<Button kind="primary" onClick={() => go('observability', 'recording')}>Choose what is recorded</Button>}>None of your Workers keeps its logs. Cloudflare can store what they do for up to 7 days.</Empty>;
  return <Empty title="No events in this period">New events appear here about a minute after they happened.</Empty>;
}

/** Somebody who misses a Worker in the list finds out why. */
function WithoutLogs() {
  const { data } = useScripts(), without = data?.filter((s) => !keepsLogs(s.observability)) ?? [];
  if (!without.length || without.length === data!.length) return null;
  return <p className="small muted">{without.length === 1 ? <><b>{without[0].id}</b> keeps no logs</> : `${without.length} of ${data!.length} Workers keep no logs`}, so {without.length === 1 ? 'it is' : 'they are'} missing here. <button type="button" className="link go" onClick={() => go('observability', 'recording')}>Choose what is recorded</button></p>;
}

/* ---------- The chart ---------- */

function Chart({ worker, view, change, frame, look, quiet }: { worker?: string; view: View; change: (next: Partial<View>) => void; frame: Frame; look: Look; quiet: boolean }) {
  const account = useAccount();
  const { by } = view;
  const query = useApi(['telemetry', account.id, worker ?? '', 'chart', frame, look, by], async () => {
    const { result } = await call<{ calculations?: Calculation[] }>({ method: 'POST', path: `${telemetry(account.id)}/telemetry/query`, body: chartQuery(frame, look, by) });
    return { frame, by, stacks: stacksOf(result?.calculations?.[0], frame, by) };
  }, { keep: true });
  // The list below says the same already.
  if (query.error && !query.data) return quiet ? null : <p className="ai-quiet">The chart could not be loaded. {query.error.message}</p>;
  if (!query.data) return <section className="card"><div className="loading" role="status" aria-label="Loading"><i style={{ width: '20%' }} /><i /><i /></div></section>;
  const { stacks, frame: shown } = query.data, step = stepOf(shown), points = pointsOf(shown, step), sum = stacks.reduce((n, s) => n + total(s.values), 0), closer = sum > 0 && step > 10_000;
  const failed = stacks.find((s) => s.name === 'Errors' || s.name === '5xx');
  return (
    <div className={query.isPlaceholderData ? 'stale' : ''}>
      <Trend
        wide title={query.data.by === 'status' ? 'Answers by status code' : 'Events'} icon={Activity} value={num(sum)}
        delta={failed ? `${num(total(failed.values))} ${failed.name === '5xx' ? 'with 5xx' : `error${total(failed.values) === 1 ? '' : 's'}`}` : null}
        note={`Each bar is ${stepLabel(step)}.${closer ? ' Click one to look closer.' : ''}`}
        actions={<Segmented label="Stack by" value={by} onChange={(id) => change({ by: id })} options={([['level', 'Level'], ['status', 'Status'], ['worker', 'Worker']] as [StackBy, string][]).filter(([id]) => id !== 'worker' || !worker)} />}
        bars points={momentNames(points)} lines={stacks.length ? stacks : [{ name: 'Events', values: points.map(() => 0) }]}
        onPick={closer ? (i) => change({ span: { from: Math.max(points[i], shown.from), to: Math.min(points[i] + step, shown.to) } }) : undefined}
      />
    </div>
  );
}

/* ---------- Groups ---------- */

function Groups({ worker, id, frame, look, onPick }: { worker?: string; id: string; frame: Frame; look: Look; onPick: (value: string) => void }) {
  const account = useAccount();
  const query = useApi(['telemetry', account.id, worker ?? '', 'groups', frame, look, id], async () => {
    const { result } = await call<{ calculations?: Calculation[] }>({ method: 'POST', path: `${telemetry(account.id)}/telemetry/query`, body: groupQuery(frame, look, id) });
    return groupsOf(result?.calculations);
  });
  // Only the summary of a request has its time, and not each line that it logged.
  const timed = !['message', 'error', 'level'].includes(id);
  return (
    <Async query={query} rows={6} needs={READ}>
      {(rows) => !rows.length ? <Empty title="Nothing to group">There are no events in this period that match.</Empty> : (
        <>
          <div className="table-wrap">
            <table>
              <thead><tr><th>{GROUPS.find(([g]) => g === id)![1]}</th><th className="num">Events</th><th className="num">Requests</th>{timed && <><th className="num">Median time</th><th className="num">Slowest 1%</th></>}</tr></thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id}>
                    <td className="ob-fill"><div className="cell" title={r.id}>{r.id ? <button type="button" className="link" title={`Show only: ${groupLabel(id, r.id)}`} onClick={() => onPick(r.id)}>{groupLabel(id, r.id)}</button> : <span className="faint">{groupLabel(id, r.id)}</span>}</div></td>
                    <td className="num">{num(r.events)}</td><td className="num">{num(r.runs)}</td>{timed && <><td className="num">{took(r.median)}</td><td className="num">{took(r.slowest)}</td></>}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="table-foot"><span>{rows.length >= GROUP_LIMIT ? `The ${GROUP_LIMIT} most common. ` : ''}Click one to see its requests.</span></div>
        </>
      )}
    </Async>
  );
}

/* ---------- One request ---------- */

const time = (t: number) => new Date(t).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
const dayTime = (t: number) => `${new Date(t).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}, ${time(t)}`;
export const Result = ({ failed, outcome }: { failed: boolean; outcome?: string }) => (failed ? <Badge status="failed" label={outcome === 'ok' ? 'Error' : outcomeLabel(outcome) || 'Error'} /> : <span className="muted small">{outcomeLabel(outcome) || dash}</span>);

function Runs({ runs, worker, frame, onFilter }: { runs: Run[]; worker?: string; frame: Frame; onFilter: (filter: Filter) => void }) {
  const long = frame.to - frame.from > 86_400_000;
  return (
    <div className={`wk-log ob-runs ${worker ? 'one' : ''} ${long ? 'long' : ''}`}>
      <div className="wk-log-head" aria-hidden="true"><span /><span>Time</span>{!worker && <span>Worker</span>}<span>Event</span><span>Detail</span><span>Status</span><span>Result</span><span className="ob-took">Took</span></div>
      {runs.map((run) => <RunRow key={run.id} run={run} worker={worker} long={long} onFilter={onFilter} />)}
    </div>
  );
}

const RunRow = memo(function RunRow({ run, worker, long, onFilter }: { run: Run; worker?: string; long: boolean; onFilter: (filter: Filter) => void }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="wk-log-item">
      <button type="button" className="wk-log-row" aria-expanded={open} onClick={() => setOpen(!open)}>
        <ChevronRight size={14} />
        <time>{long ? dayTime(run.time) : time(run.time)}</time>
        {!worker && <span className="truncate" title={run.worker}>{run.worker ?? dash}</span>}
        <span className="tag plain">{run.kind}</span>
        <span className="what"><span className="mono">{run.what || dash}</span>{run.hint && <small className={run.hint.bad ? 'bad' : ''}>{run.hint.text}</small>}</span>
        <span className={`code ${(run.status ?? 0) >= 500 ? 'bad' : ''}`}>{run.status ?? dash}</span>
        <span><Result failed={run.failed} outcome={run.outcome} /></span>
        <span className="ob-took">{took(run.wall)}</span>
      </button>
      {open && <RunDetails run={run} worker={worker} onFilter={onFilter} />}
    </div>
  );
}, (a, b) => a.run.events.length === b.run.events.length && a.run.id === b.run.id && a.long === b.long && a.worker === b.worker && a.onFilter === b.onFilter);

/** Everything about one run. The list may have only some of its lines, so the rest is loaded as soon as it is opened. */
function RunDetails({ run: known, worker, onFilter }: { run: Run; worker?: string; onFilter: (filter: Filter) => void }) {
  const account = useAccount();
  const [trace, setTrace] = useState(false), [raw, setRaw] = useState(false);
  const query = useApi(['telemetry', account.id, worker ?? '', 'run', known.request], async () => {
    const { result } = await call<{ events?: { events?: TelemetryEvent[] } }>({ method: 'POST', path: `${telemetry(account.id)}/telemetry/query`, body: runQuery(known.request!, known.time) });
    return runsOf(result?.events?.events ?? []).find((r) => r.id === known.id) ?? null;
  }, { enabled: !!known.request });
  const run = query.data ?? known;
  const facts: [label: string, value: ReactNode, filter?: Filter][] = [
    ...(worker || !run.worker ? [] : [['Worker', run.worker, { field: 'worker', op: 'is', value: run.worker }] as [string, ReactNode, Filter]]),
    ['Result', outcomeLabel(run.outcome), run.outcome ? { field: 'outcome', op: 'is', value: run.outcome } : undefined],
    ['Total time', run.wall === undefined ? '' : took(run.wall)],
    ['CPU time', run.cpu === undefined ? '' : took(run.cpu)],
    ['Version', run.version?.id && [run.version.id.slice(0, 8), run.version.tag, run.version.message].filter(Boolean).join(', '), run.version?.id ? { field: 'version', op: 'is', value: run.version.id } : undefined],
    ['Entrypoint', run.entrypoint !== 'default' && run.entrypoint, { field: 'entrypoint', op: 'is', value: run.entrypoint ?? '' }],
    ['Durable Object', run.object && <span className="mono">{run.object}</span>],
    ['Where', [run.place, run.country && country(run.country)].filter(Boolean).join(', ')],
    ['Ray ID', run.ray && <span className="mono">{run.ray}</span>],
    ['Request ID', run.request && <span className="mono">{run.request}</span>],
  ];
  const json = () => JSON.stringify(run.events, null, 2);
  return (
    <div className="wk-log-open">
      {run.url && <div className="mono url">{run.url}</div>}
      <LogLines lines={run.lines} start={run.time} />
      {query.isLoading && <p className="muted small row" role="status"><LoaderCircle size={13} className="spin" /> Loading the rest of this request</p>}
      {query.error && !query.data && <p className="muted small">Only what the list has is shown. {query.error.message}</p>}
      {!run.lines.length && !query.isLoading && <p className="muted small">The code logged nothing here.</p>}
      {run.cut && <p className="muted small">Cloudflare left out a part, because this request logged too much.</p>}
      <dl className="ob-facts">
        {facts.filter(([, value]) => value).map(([label, value, filter]) => <div key={label}><dt>{label}</dt><dd>{filter ? <button type="button" className="link" title={`Show only requests with this: ${label}`} onClick={() => onFilter(filter)}>{value}</button> : value}</dd></div>)}
      </dl>
      <div className="row wrap">
        {run.trace && <Button aria-expanded={trace} onClick={() => setTrace(!trace)}><Waypoints size={14} /> {trace ? 'Hide steps' : 'Show steps'}</Button>}
        <Button onClick={() => setRaw(true)}><Braces size={14} /> All fields</Button>
        {run.request && <Button onClick={() => copy(run.request!, 'Request ID copied')}><Copy size={13} /> Copy ID</Button>}
      </div>
      {trace && <TraceInline id={run.trace!} time={run.time} worker={worker} />}
      {raw && <Dialog wide loose title="All fields" onClose={() => setRaw(false)} footer={<><Button className="left" onClick={() => copy(json(), 'JSON copied')}>Copy as JSON</Button><Button kind="primary" onClick={() => setRaw(false)}>Close</Button></>}><div className="inset"><pre style={{ padding: 0 }}>{json()}</pre></div></Dialog>}
    </div>
  );
}

const after = (ms: number) => (ms >= 0 ? `+${took(ms)}` : '');
/** What the code logged, as text and never as anything else. */
export function LogLines({ lines, start }: { lines: LogEntry[]; start: number }) {
  if (!lines.length) return null;
  return (
    <div className="ob-lines">
      {lines.map((entry) => {
        const more = extras(entry).filter(([name]) => !/^(exception|stack|error|name)\b/.test(name) || !entry.exceptions.length);
        return (
          <div key={entry.id} className={`ob-line ${entry.exceptions.length ? 'error' : entry.lines[0]?.level ?? ''}`}>
            <time title={new Date(entry.time).toLocaleString()}>{after(entry.time - start)}</time>
            <span className="level">{entry.exceptions.length ? 'error' : entry.lines[0]?.level}</span>
            <div className="text">
              {entry.lines.map((l, i) => <div key={i}>{l.text}</div>)}
              {entry.exceptions.map((x, i) => <div key={i} className="wk-crash"><b>{x.name}: {x.message}</b>{x.stack && `\n${x.stack}`}</div>)}
              {more.length > 0 && <div className="more">{more.map(([name, value]) => <span key={name}><i>{name}</i> {value}</span>)}</div>}
            </div>
          </div>
        );
      })}
    </div>
  );
}
