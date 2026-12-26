import { ChevronRight, Eraser, Info, Pause, Play, Square } from 'lucide-react';
import { memo, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { TailMessage } from '../../../shared/types';
import { useAccount } from '../lib/account';
import { bridge, call, enc, get, useAction, useApi } from '../lib/api';
import { dash, num, percent } from '../lib/format';
import { addEntries, keepsLogs, loggedShare, matches, MAX_EVENTS, outcomeLabel, toEntry, withLogs, type LogEntry, type Observability } from '../lib/worker';
import { Badge, Button, Card, Empty, IconButton, SearchBox, Segmented } from '../ui/kit';
import { EventsView } from './observability-events';
import { Export, SpanPicker, useForget, useView, wantsStored, type View } from './observability-parts';

export function WorkerLogs({ name }: { name: string }) {
  const account = useAccount();
  const [source, setSource] = useState<'live' | 'stored'>(() => (wantsStored(account.id, name) ? 'stored' : 'live'));
  const [view, change] = useView(name);
  useForget('telemetry', account.id, name);
  return (
    <div className="stack">
      <div className="row between"><Segmented label="Show" value={source} onChange={setSource} options={[['live', 'Live'], ['stored', 'Stored']]} />{source === 'stored' && <SpanPicker view={view} change={change} />}</div>
      {/* The session goes on in the background, so that a look at stored events does not lose the live ones. */}
      <div hidden={source !== 'live'}><Live name={name} /></div>
      {source === 'stored' && <Stored name={name} view={view} change={change} />}
    </div>
  );
}

function Stored({ name, view, change }: { name: string; view: View; change: (next: Partial<View>) => void }) {
  const { query, change: keep, on } = useKeepLogs(name), share = loggedShare(query.data?.observability), off = !!query.data && !on;
  return (
    <EventsView
      worker={name} view={view} change={change} note={on && share < 1 ? `Only ${percent(share, 1)} of the requests are logged.` : undefined}
      off={off && 'Cloudflare can store what this Worker does and logs for up to 7 days, so that you can search it here. It starts with the next request.'}
      offAction={off && <Button kind="primary" busy={keep.isPending} onClick={() => keep.mutate(true)}>Keep logs</Button>}
    />
  );
}

/** Whether Cloudflare stores the logs of a Worker, and the way to change that. */
export function useKeepLogs(name: string) {
  const account = useAccount();
  const path = `/accounts/${account.id}/workers/scripts/${enc(name)}/script-settings`;
  const key = ['worker-script-settings', account.id, name];
  const load = () => get<{ observability?: Observability | null }>(path);
  const query = useApi(key, load);
  const change = useAction(async (on: boolean) => call({ method: 'PATCH', path, body: { observability: withLogs((await load()).observability, on) } }), {
    success: (on) => (on ? 'Cloudflare keeps the logs now' : 'Cloudflare no longer keeps the logs'), refresh: [key], needs: 'Workers Scripts',
  });
  return { query, change, on: keepsLogs(query.data?.observability) };
}

/* ---------- Live ---------- */

type State = 'connecting' | 'live' | 'stopped' | 'failed';

/** What a Worker does right now, or the Functions of one deployment of a Pages project. */
export function Live({ name, deployment, actions }: { name: string; deployment?: string; actions?: ReactNode }) {
  const account = useAccount();
  const [run, setRun] = useState(1);
  const [state, setState] = useState<State>('connecting');
  const [error, setError] = useState('');
  const [denied, setDenied] = useState(false);
  const [entries, setEntries] = useState<LogEntry[]>([]);
  const [dropped, setDropped] = useState(false);
  const [paused, setPaused] = useState(false);
  const [waiting, setWaiting] = useState(0);
  const [text, setText] = useState('');
  const [show, setShow] = useState<'all' | 'errors'>('all');
  const inbox = useRef<LogEntry[]>([]);
  const nextId = useRef(1);
  const hold = useRef(false);
  hold.current = paused;

  useEffect(() => {
    if (!run) return;
    let id: string | undefined;
    let left = false;
    let renewal: ReturnType<typeof setTimeout> | undefined;
    const early: TailMessage[] = [];

    const read = (m: TailMessage) => {
      // The first messages can arrive before the answer that says which session is ours.
      if (id === undefined) early.push(m);
      if (id === undefined || m.id !== id) return;
      if (m.kind === 'open') setState('live');
      else if (m.kind === 'event') inbox.current = [...inbox.current, toEntry(m.event, nextId.current++)].slice(-MAX_EVENTS);
      else if (m.kind === 'closed') {
        setState(m.error ? 'failed' : 'stopped');
        setError(m.error ?? 'Cloudflare ended the session.');
      }
    };
    const fail = (message: string) => {
      setState('failed');
      setError(message);
    };

    setState('connecting');
    setError('');
    const off = bridge.tail.onMessage(read);
    bridge.tail.start(account.id, deployment ? { project: name, deployment } : name).then(
      (res) => {
        if (left) return void (res.id && bridge.tail.stop(res.id));
        setDenied(res.status === 403);
        if (!res.id) return fail(res.error ?? 'Cloudflare did not start a log session.');
        id = res.id;
        // Cloudflare falls silent at this time without a sign, so a new session starts shortly before.
        const rest = Date.parse(res.expiresAt ?? '') - Date.now() - 20_000;
        if (rest > 0 && rest < 2 ** 31) renewal = setTimeout(() => setRun(Date.now()), rest);
        early.splice(0).forEach(read);
      },
      (e: Error) => !left && fail(e.message),
    );
    return () => {
      left = true;
      clearTimeout(renewal);
      off();
      if (id) void bridge.tail.stop(id);
    };
  }, [run, account.id, name, deployment]);

  // A busy Worker sends many events a second, so they are added in groups.
  useEffect(() => {
    const flush = () => {
      if (hold.current) return setWaiting(inbox.current.length);
      const batch = inbox.current;
      if (!batch.length) return;
      inbox.current = [];
      setEntries((list) => {
        if (list.length + batch.length > MAX_EVENTS) setDropped(true);
        return addEntries(list, batch);
      });
    };
    flush();
    const timer = setInterval(flush, 200);
    return () => clearInterval(timer);
  }, [paused]);

  const shown = useMemo(() => entries.filter((e) => matches(e, text, show === 'errors')), [entries, text, show]);
  const running = state === 'live' || state === 'connecting';
  const stop = () => {
    setRun(0);
    setState('stopped');
    setError('');
  };
  const start = () => setRun(Date.now());
  const clear = () => {
    inbox.current = [];
    setEntries([]);
    setDropped(false);
    setWaiting(0);
  };

  return (
    <Card
      title={
        <div className="row" role="status">
          <h2>Live logs</h2>
          {state === 'live' ? (paused ? <Badge status="paused" label={waiting ? `Paused, ${num(waiting)} waiting` : 'Paused'} /> : <span className="row small muted" style={{ gap: 7 }}><i className="wk-pulse" />Live</span>) : <Badge status={state === 'failed' ? 'failed' : 'inactive'} label={{ connecting: 'Connecting', stopped: 'Stopped', failed: 'Failed' }[state]} />}
        </div>
      }
      actions={
        <>
          {actions}
          <SearchBox value={text} onChange={setText} placeholder="Filter events" />
          <Segmented label="Events" value={show} onChange={setShow} options={[['all', 'All'], ['errors', 'Errors only']]} />
          {state === 'live' && <Button onClick={() => setPaused(!paused)}>{paused ? <><Play size={13} /> Continue</> : <><Pause size={13} /> Pause</>}</Button>}
          {running ? <Button onClick={stop}><Square size={12} /> Stop</Button> : state === 'stopped' && <Button kind="primary" onClick={start}><Play size={13} /> Start</Button>}
          <span className="row" style={{ gap: 2 }}>
            <Export name={name} entries={shown} />
            <IconButton label="Clear events" disabled={!entries.length && !waiting} onClick={clear}><Eraser size={15} /></IconButton>
          </span>
        </>
      }
    >
      {state === 'failed' && (
        <div className="error-box wk-error" role="alert">
          <Info size={17} />
          <div className="grow"><strong>The live logs are not running</strong><div className="muted small">{error.replace(/[^.!?]$/, '$&.')} {denied ? <>Add the permission <b>{deployment ? 'Cloudflare Pages Edit' : 'Workers Tail Read'}</b> to your API token in Cloudflare.</> : `At most 10 people can watch one ${deployment ? 'deployment' : 'Worker'} at a time.`}</div></div>
          <Button onClick={start}>Try again</Button>
        </div>
      )}
      {state === 'stopped' && error && <div className="note-box wk-in-card"><Info size={15} /><div>{error} Start again to see new events.</div></div>}
      {!shown.length ? (
        state === 'failed' && !entries.length ? null : entries.length ? <Empty title="No event matches your filter">{num(entries.length)} events are hidden.</Empty>
          : state === 'stopped' ? <Empty title="Stopped">Start again to see what {deployment ? 'the Functions do' : 'the Worker does'} from now on.</Empty>
          : state === 'connecting' ? <Empty title="Connecting">This takes a few seconds.</Empty>
          : <Empty title="Waiting for the first event">{deployment ? 'Requests to Functions of this deployment appear here while this page is open. Cloudflare does not keep them, and static files are not listed.' : 'Requests, scheduled runs and queue messages appear here while this page is open. Earlier ones are under Stored, if Cloudflare keeps the logs of this Worker.'}</Empty>
      ) : (
        <Events entries={shown} />
      )}
      {entries.length > 0 && <div className="table-foot"><span>{dropped ? `Showing the newest ${MAX_EVENTS} events. Older ones were dropped.` : `${num(entries.length)} event${entries.length === 1 ? '' : 's'}. This page keeps the newest ${MAX_EVENTS}, until you leave it.`}</span></div>}
    </Card>
  );
}

/* ---------- Events ---------- */

function Events({ entries }: { entries: LogEntry[] }) {
  return (
    <div className="wk-log">
      <div className="wk-log-head" aria-hidden="true"><span /><span>Time</span><span>Event</span><span>Detail</span><span>Status</span><span>Result</span></div>
      {entries.map((entry) => <Row key={entry.id} entry={entry} />)}
    </div>
  );
}

const time = (t: number) => new Date(t).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
const Lines = ({ lines }: { lines: LogEntry['lines'] }) => <dl className="wk-lines">{lines.map((l, i) => <div key={i}><dt className={l.level}>{l.level}</dt><dd>{l.text}</dd></div>)}</dl>;

const Row = memo(function Row({ entry }: { entry: LogEntry }) {
  const [open, setOpen] = useState(false);
  const { kind, what, url, status, outcome, failed, lines, exceptions } = entry;
  const preview = exceptions.length ? `${exceptions[0].name}: ${exceptions[0].message}` : lines.at(-1)?.text;
  return (
    <div className="wk-log-item">
      <button className="wk-log-row" aria-expanded={open} onClick={() => setOpen(!open)}>
        <ChevronRight size={14} />
        <time>{time(entry.time)}</time>
        <span className="tag plain">{kind}</span>
        <span className="what"><span className="mono">{what || dash}</span>{preview && <small className={exceptions.length ? 'bad' : ''}>{preview}</small>}</span>
        <span className={`code ${status !== undefined && status >= 500 ? 'bad' : ''}`}>{status ?? dash}</span>
        <span>{outcome === 'ok' && failed ? <Badge status="failed" label="Error" /> : failed ? <Badge status="failed" label={outcomeLabel(outcome) || 'Error'} /> : <span className="muted small">{outcomeLabel(outcome) || dash}</span>}</span>
      </button>
      {open && (
        <div className="wk-log-open">
          {url && <div className="mono url">{url}</div>}
          {lines.length > 0 && <Lines lines={lines} />}
          {exceptions.map((x, i) => <div key={i} className="wk-crash"><b>{x.name}: {x.message}</b>{x.stack && `\n${x.stack}`}</div>)}
          {!lines.length && !exceptions.length && <p className="muted small">The Worker logged nothing for this event.</p>}
        </div>
      )}
    </div>
  );
});
