import { ChevronRight, CircleAlert, ExternalLink, RefreshCw } from 'lucide-react';
import { useState } from 'react';
import { useAccount } from '../lib/account';
import { bridge, call, copy, useApi } from '../lib/api';
import { dash, dateTime, num } from '../lib/format';
import { frameOf, isEmpty, openSteps, STEP_KINDS, stepsOf, ticksOf, took, traceName, traceQuery, tracesQuery, TRACE_LIMIT, type Frame, type Look, type Step, type TelemetryEvent, type Trace } from '../lib/observability';
import { go } from '../lib/route';
import { Filters } from '../ui/filters';
import { Tile } from '../ui/figures';
import { Async, Button, Card, Empty, IconButton, Page, Segmented } from '../ui/kit';
import { LogLines, OwnSpan, Words } from './observability-events';
import { READ, telemetry, useFields, useForget, useFrame, useScripts, type View } from './observability-parts';
import './observability.css';

const DASHBOARD = 'https://dash.cloudflare.com/?to=/:account/workers-and-pages/observability';
const HOUR = 3_600_000;

/* ---------- The list ---------- */

export function TracesView({ view, change }: { view: View; change: (next: Partial<View>) => void }) {
  const account = useAccount();
  const [frame, refresh] = useFrame(view.span);
  const [sort, setSort] = useState<'new' | 'slow'>('new');
  const look = view.traces, set = (next: Partial<Look>) => change({ traces: { ...look, ...next } });
  const fields = useFields({ frame, used: look.filters, traces: true });
  const query = useApi(['telemetry', account.id, '', 'traces', frame, look], async () => (await call<{ traces?: Trace[] }>({ method: 'POST', path: `${telemetry(account.id)}/telemetry/query`, body: tracesQuery(frame, look) })).result?.traces ?? [], { keep: true });
  const list = [...(query.data ?? [])].sort((a, b) => (sort === 'slow' ? (b.traceDurationMs ?? 0) - (a.traceDurationMs ?? 0) : (b.traceStartMs ?? 0) - (a.traceStartMs ?? 0)));
  const longest = Math.max(1, ...list.map((t) => t.traceDurationMs ?? 0));
  return (
    <div className="stack">
      <div className="ob-bar">
        <Words value={look.words} onChange={(words) => set({ words })} placeholder="Search in all traces" />
        <Segmented label="Sort" value={sort} onChange={setSort} options={[['new', 'Newest'], ['slow', 'Slowest']]} />
        <OwnSpan view={view} change={change} />
        <Filters fields={fields} value={look.filters} onChange={(filters) => set({ filters })} />
        <span className="ob-tools">
          <IconButton label="Load the newest traces" onClick={refresh}><RefreshCw size={15} className={query.isFetching ? 'spin' : ''} /></IconButton>
          <IconButton label="Open traces in the Cloudflare dashboard" onClick={() => bridge.openExternal(DASHBOARD)}><ExternalLink size={15} /></IconButton>
        </span>
      </div>
      <Card title={<><h2>Traces</h2>{list.length > 0 && <span className="count">{list.length >= TRACE_LIMIT ? `${TRACE_LIMIT} or more` : num(list.length)}</span>}</>}>
        <Async query={query} rows={6} needs={READ}>
          {() => !list.length ? <NoTraces look={look} /> : (
            <>
              <div className="table-wrap">
                <table>
                  <thead><tr><th>Request</th><th>Worker</th><th>Started</th><th className="num">Steps</th><th className="num">Errors</th><th className="ob-long">Time</th></tr></thead>
                  <tbody>
                    {list.map((t) => (
                      <tr key={t.traceId}>
                        <td className="ob-fill"><div className="cell"><button type="button" className="link mono ob-name" title={traceName(t)} onClick={() => go('observability', 'traces', t.traceId)}>{traceName(t)}</button></div></td>
                        <td className="muted"><div className="cell" title={t.service?.join(', ')}>{t.service?.length ? t.service.length > 1 ? `${t.service[0]} and ${t.service.length - 1} more` : t.service[0] : dash}</div></td>
                        <td className="muted">{dateTime(t.traceStartMs)}</td>
                        <td className="num">{num(t.spans)}</td>
                        <td className="num">{t.errors?.length ? <span className="wk-bad" title={t.errors.join('\n')}>{num(t.errors.length)}</span> : <span className="faint">0</span>}</td>
                        <td><div className="ob-time"><span className="track"><i style={{ width: `${((t.traceDurationMs ?? 0) / longest) * 100}%` }} /></span><b>{took(t.traceDurationMs)}</b></div></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {list.length >= TRACE_LIMIT && <div className="table-foot"><span>Cloudflare returns at most {TRACE_LIMIT} traces here. Choose a shorter period or add a filter to see others.</span></div>}
            </>
          )}
        </Async>
      </Card>
    </div>
  );
}

const records = (o?: { traces?: { enabled?: boolean } | null } | null) => !!o?.traces?.enabled;

function NoTraces({ look }: { look: Look }) {
  const scripts = useScripts();
  if (!isEmpty(look)) return <Empty title="Nothing matches">Try a longer period, other words or fewer filters.</Empty>;
  if (scripts.data && !scripts.data.some((s) => records(s.observability))) return <Empty title="Traces are off" action={<Button kind="primary" onClick={() => go('observability', 'recording')}>Choose what is recorded</Button>}>A trace shows every step of a request and how long it took: calls to other servers, KV, D1, R2 and more. Turn traces on for a Worker to see why it is slow.</Empty>;
  return <Empty title="No traces in this period">New traces appear here about a minute after they happened.</Empty>;
}

/* ---------- One trace ---------- */

function useSteps(id: string, frame: Frame, scope: string[]) {
  const account = useAccount();
  return useApi([...scope, 'trace', id], async () => stepsOf((await call<{ events?: { events?: TelemetryEvent[] } }>({ method: 'POST', path: `${telemetry(account.id)}/telemetry/query`, body: traceQuery(id, frame) })).result?.events?.events ?? []));
}

/** The steps of one request, inside its line in the list. */
export function TraceInline({ id, time, worker }: { id: string; time: number; worker?: string }) {
  const account = useAccount();
  const scripts = useScripts();
  const query = useSteps(id, { from: time - HOUR, to: time + HOUR }, ['telemetry', account.id, worker ?? '']);
  return (
    <Async query={query} bare rows={4} needs={READ}>
      {(trace) => trace.steps.length ? <Waterfall {...trace} /> : <p className="muted small">No steps were recorded for this request. {scripts.data?.some((s) => records(s.observability)) ? 'Cloudflare records them only for some requests, and only where traces are on.' : 'Traces are off.'} <button type="button" className="link go" onClick={() => go('observability', 'recording')}>Choose what is recorded</button></p>}
    </Async>
  );
}

export function TracePage({ id }: { id: string }) {
  const account = useAccount();
  useForget('trace', account.id, id);
  const [frame] = useState(() => frameOf({ hours: 168 }, Date.now()));
  const query = useSteps(id, frame, ['trace', account.id, id]);
  const { name, steps = [], ms = 0, start, lines = [] } = query.data ?? {}, workers = [...new Set(steps.map((s) => s.worker).filter(Boolean))], failed = steps.filter((s) => s.failed).length;
  return (
    // The name of a request can hold anything, and the names of pages that were open are saved.
    <Page title={name || (query.isLoading ? '\u00a0' : 'Trace')} name={`Trace ${id.slice(0, 8)}`} sub={<span className="mono">{id}</span>} back={{ label: 'Traces', onClick: () => go('observability', 'traces') }} actions={<Button onClick={() => copy(id, 'Trace ID copied')}>Copy ID</Button>}>
      <Async query={query} bare rows={8} needs={READ}>
        {() => !steps.length ? <Card><Empty title="This trace is gone" action={<Button onClick={() => go('observability', 'traces')}>Back to all traces</Button>}>Cloudflare keeps traces for 7 days. A new one can need a minute until it is complete.</Empty></Card> : (
          <div className="stack">
            <div className="tiles">
              <Tile label="Time" value={took(ms)} note={dateTime(start)} />
              <Tile label="Steps" value={num(steps.length)} note={failed ? `${num(failed)} failed` : 'None failed'} />
              <Tile label={workers.length === 1 ? 'Worker' : 'Workers'} value={workers.length === 1 ? <span className="ob-word">{workers[0]}</span> : num(workers.length)} note={workers.length > 1 ? workers.join(', ') : undefined} />
            </div>
            <Card title="Where the time went"><div className="card-body"><Waterfall steps={steps} ms={ms} /></div></Card>
            {lines.length > 0 && <Card title={<><h2>Logs</h2><span className="count">{num(lines.length)}</span></>}><div className="card-body"><LogLines lines={lines} start={start!} /></div></Card>}
          </div>
        )}
      </Async>
    </Page>
  );
}

/** So many steps are drawn at first. */
const FIRST = 300;

/** Every step as a bar on one axis. A step inside another one stands below it, further to the right. */
export function Waterfall({ steps, ms, kinds: names = STEP_KINDS, note = 'Steps that only compute can show 0 ms, because the clock of a Worker stands still while its code runs.' }: { steps: Step[]; ms: number; /** What the colours stand for. */ kinds?: typeof STEP_KINDS; note?: string }) {
  const [closed, setClosed] = useState(new Set<string>()), [open, setOpen] = useState<string>(), [all, setAll] = useState(false);
  const shown = openSteps(steps, closed), rows = all ? shown : shown.slice(0, FIRST), scale = ms || 1;
  const kinds = names.filter(([kind]) => steps.some((s) => s.kind === kind));
  const colorOf = (s: Step) => (s.failed ? 'var(--bad)' : names.find(([kind]) => kind === s.kind)![2]);
  const toggle = (id: string) => setClosed((old) => { const next = new Set(old); if (!next.delete(id)) next.add(id); return next; });
  return (
    <div className="ob-fall">
      <div className="ob-key">{kinds.map(([kind, label, color]) => <span key={kind}><i style={{ background: color }} />{label}</span>)}{steps.some((s) => s.failed) && <span><i style={{ background: 'var(--bad)' }} />Failed</span>}</div>
      <div className="ob-axis" aria-hidden="true"><span /><div>{ticksOf(ms).map((t) => <span key={t} style={{ left: `${(t / scale) * 100}%` }} className={t / scale > 0.95 ? 'end' : t ? '' : 'start'}>{took(t)}</span>)}</div><span /></div>
      {rows.map((s) => (
        <div key={s.id} className="ob-step">
          <div className="ob-step-name" style={{ paddingLeft: Math.min(s.depth, 12) * 14 }}>
            {s.inside > 0 ? <button type="button" className="ob-fold" aria-expanded={!closed.has(s.id)} aria-label={`Steps inside ${s.name}`} onClick={() => toggle(s.id)}><ChevronRight size={13} /></button> : <span className="ob-fold" />}
            <button type="button" className="ob-pick" aria-expanded={open === s.id} title={s.name} onClick={() => setOpen(open === s.id ? undefined : s.id)}>{s.failed && <CircleAlert size={12} className="wk-bad" />}<span className="truncate">{s.name}</span>{closed.has(s.id) && <small>+{num(s.inside)}</small>}</button>
          </div>
          <div className="ob-lane" onClick={() => setOpen(open === s.id ? undefined : s.id)}>{ticksOf(ms).slice(1).map((t) => <s key={t} style={{ left: `${(t / scale) * 100}%` }} />)}<i style={{ left: `${Math.min(99.6, (s.at / scale) * 100)}%`, width: `${Math.max(0.4, (s.ms / scale) * 100)}%`, background: colorOf(s) }} /></div>
          <span className="ob-ms">{took(s.ms)}</span>
          {open === s.id && (
            <div className="ob-details">
              {s.message && <p className="wk-bad">{s.message}</p>}
              <dl className="ob-facts">
                <div><dt>Started after</dt><dd>{took(s.at)}</dd></div>
                {s.worker && <div><dt>Worker</dt><dd>{s.worker}</dd></div>}
                {s.details.map(([name, value]) => <div key={name}><dt>{name}</dt><dd>{value}</dd></div>)}
              </dl>
            </div>
          )}
        </div>
      ))}
      {shown.length > rows.length && <div className="row"><Button onClick={() => setAll(true)}>Show all {num(shown.length)} steps</Button></div>}
      <p className="muted small">{note}</p>
    </div>
  );
}
