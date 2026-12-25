import { useInfiniteQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronRight, Copy, Download, Eraser, ExternalLink, Info, Pause, Play, RefreshCw, Square } from 'lucide-react';
import { memo, useEffect, useMemo, useRef, useState } from 'react';
import type { TailMessage } from '../../../shared/types';
import { useAccount } from '../lib/account';
import { bridge, call, copy, enc, get, useAction, useApi, type CfError } from '../lib/api';
import { dash, num, percent } from '../lib/format';
import { addEntries, keepsLogs, LOG_PAGE, loggedShare, logQuery, logText, matches, MAX_EVENTS, outcomeLabel, toEntry, toStored, withLogs, type LogEntry, type Observability, type StoredEvent } from '../lib/worker';
import { Async, Badge, Button, Card, Empty, IconButton, SearchBox, Segmented } from '../ui/kit';
import { toast } from '../ui/toast';

export function WorkerLogs({ name }: { name: string }) {
  const [source, setSource] = useState<'live' | 'stored'>('live');
  return (
    <div className="stack">
      <Segmented label="Show" value={source} onChange={setSource} options={[['live', 'Live'], ['stored', 'Stored']]} />
      {/* The session goes on in the background, so that a look at stored events does not lose the live ones. */}
      <div hidden={source !== 'live'}><Live name={name} /></div>
      {source === 'stored' && <Stored name={name} />}
    </div>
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

function Export({ name, entries }: { name: string; entries: LogEntry[] }) {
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

/* ---------- Live ---------- */

type State = 'connecting' | 'live' | 'stopped' | 'failed';

function Live({ name }: { name: string }) {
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
      else {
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
    bridge.tail.start(account.id, name).then(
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
  }, [run, account.id, name]);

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
          <div className="grow"><strong>The live logs are not running</strong><div className="muted small">{error.replace(/[^.!?]$/, '$&.')} {denied ? <>Add the permission <b>Workers Tail Read</b> to your API token in Cloudflare.</> : 'At most 10 people can watch one Worker at a time.'}</div></div>
          <Button onClick={start}>Try again</Button>
        </div>
      )}
      {state === 'stopped' && error && <div className="note-box wk-in-card"><Info size={15} /><div>{error} Start again to see new events.</div></div>}
      {!shown.length ? (
        state === 'failed' && !entries.length ? null : entries.length ? <Empty title="No event matches your filter">{num(entries.length)} events are hidden.</Empty>
          : state === 'stopped' ? <Empty title="Stopped">Start again to see what the Worker does from now on.</Empty>
          : state === 'connecting' ? <Empty title="Connecting">This takes a few seconds.</Empty>
          : <Empty title="Waiting for the first event">Requests, scheduled runs and queue messages appear here while this page is open. Earlier ones are under Stored, if Cloudflare keeps the logs of this Worker.</Empty>
      ) : (
        <Events entries={shown} />
      )}
      {entries.length > 0 && <div className="table-foot"><span>{dropped ? `Showing the newest ${MAX_EVENTS} events. Older ones were dropped.` : `${num(entries.length)} event${entries.length === 1 ? '' : 's'}. This page keeps the newest ${MAX_EVENTS}, until you leave it.`}</span></div>}
    </Card>
  );
}

/* ---------- Stored ---------- */

interface Found {
  entries: LogEntry[];
  total?: number;
  /** Where the next part starts, in the period that the first part was found in. */
  next?: { offset: string; from: number; to: number };
}

const DASHBOARD = 'https://dash.cloudflare.com/?to=/:account/workers-and-pages/observability';

function Stored({ name }: { name: string }) {
  const account = useAccount();
  const { query: settings, change: keep, on } = useKeepLogs(name);
  const [hours, setHours] = useState<'1' | '24' | '168'>('24');
  const [text, setText] = useState('');
  const [words, setWords] = useState('');
  const [show, setShow] = useState<'all' | 'errors'>('all');
  const [run, setRun] = useState<string>();
  // Cloudflare searches through everything it has, so it is asked only after the typing stops.
  useEffect(() => {
    const timer = setTimeout(() => setWords(text.trim()), 500);
    return () => clearTimeout(timer);
  }, [text]);

  const errors = show === 'errors';
  const client = useQueryClient();
  const key = ['worker-logs', account.id, name, hours, ...(run ? [run] : [words, errors])];
  const query = useInfiniteQuery<Found, CfError, Found[], unknown[], Found['next']>({
    queryKey: key,
    queryFn: async ({ pageParam }) => {
      const now = Date.now();
      const { offset, ...time } = pageParam ?? { offset: undefined, from: now - Number(hours) * 3_600_000, to: now };
      const res = await call<{ events?: { count?: number; events?: StoredEvent[] } }>({ method: 'POST', path: `/accounts/${account.id}/workers/observability/telemetry/query`, body: logQuery(name, { words, errors, run }, time, offset) });
      const { events = [], count } = res.result?.events ?? {};
      return { entries: events.map(toStored), total: count, next: events.length < LOG_PAGE ? undefined : { ...time, offset: events.at(-1)!.$metadata.id } };
    },
    initialPageParam: undefined,
    getNextPageParam: (last) => last.next,
    select: (data) => data.pages,
    placeholderData: (old) => old,
  });
  const entries = [...new Map(query.data?.flatMap((p) => p.entries).map((e) => [e.id, e])).values()];
  const total = Math.max(query.data?.[0]?.total ?? 0, entries.length);
  const off = !!settings.data && !on;
  const share = loggedShare(settings.data?.observability);
  const turnOn = <Button kind="primary" busy={keep.isPending} onClick={() => keep.mutate(true)}>Keep logs</Button>;

  return (
    <Card
      title={<><h2>Stored logs</h2>{entries.length > 0 && <span className="count">{num(total)}</span>}</>}
      actions={
        <>
          <Segmented label="Period" value={hours} onChange={setHours} options={[['1', '1 hour'], ['24', '24 hours'], ['168', '7 days']]} />
          {!run && <SearchBox value={text} onChange={setText} placeholder="Search stored events" />}
          {!run && <Segmented label="Events" value={show} onChange={setShow} options={[['all', 'All'], ['errors', 'Errors only']]} />}
          <span className="row" style={{ gap: 2 }}>
            <IconButton label="Load the newest events" disabled={query.isFetching} onClick={() => client.resetQueries({ queryKey: key, exact: true })}><RefreshCw size={15} /></IconButton>
            <Export name={name} entries={entries} />
            <IconButton label="Open logs in the Cloudflare dashboard" onClick={() => bridge.openExternal(DASHBOARD)}><ExternalLink size={15} /></IconButton>
          </span>
        </>
      }
    >
      {run && <div className="note-box wk-in-card wk-one-run"><Info size={15} /><div className="grow">Only the events of one run</div><Button onClick={() => setRun(undefined)}>Show all events</Button></div>}
      {off && entries.length > 0 && <div className="note-box wk-in-card wk-one-run"><Info size={15} /><div className="grow">Cloudflare does not keep new logs of this Worker.</div>{turnOn}</div>}
      <Async query={query} rows={8} needs="Workers Observability Read">
        {() => entries.length ? <Events entries={entries} onRun={run ? undefined : setRun} stored />
          : off ? <Empty title="Logs are not kept" action={turnOn}>Cloudflare can store what this Worker does and logs for up to 7 days, so that you can search it here. It starts with the next event.</Empty>
          : words || errors ? <Empty title={errors && !words ? 'No errors in this period' : 'No event matches your search'}>Try a longer period{words && ' or other words'}.</Empty>
          : <Empty title="No events in this period">New events appear here about a minute after they happened.</Empty>}
      </Async>
      {query.isFetchNextPageError && <p className="wk-bad wk-in-card" role="alert">{query.error.message}</p>}
      {entries.length > 0 && (
        <div className="table-foot">
          <span>{num(entries.length)} of {num(total)} event{total === 1 ? '' : 's'}.{share < 1 && ` Only ${percent(share, 1)} of the runs are logged.`}</span>
          {query.hasNextPage && <Button busy={query.isFetchingNextPage} onClick={() => query.fetchNextPage()}>Load more</Button>}
        </div>
      )}
    </Card>
  );
}

/* ---------- Events ---------- */

function Events({ entries, stored, onRun }: { entries: LogEntry[]; stored?: boolean; onRun?: (run: string) => void }) {
  return (
    <div className={`wk-log ${stored ? 'stored' : ''}`}>
      <div className="wk-log-head" aria-hidden="true"><span /><span>Time</span><span>Event</span><span>Detail</span><span>Status</span><span>Result</span></div>
      {entries.map((entry) => <Row key={entry.id} entry={entry} stored={stored} onRun={onRun} />)}
    </div>
  );
}

const time = (t: number) => new Date(t).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
/** Stored events can be from another day. */
const dayTime = (t: number) => `${new Date(t).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}, ${time(t)}`;
const Lines = ({ lines }: { lines: LogEntry['lines'] }) => <dl className="wk-lines">{lines.map((l, i) => <div key={i}><dt className={l.level}>{l.level}</dt><dd>{l.text}</dd></div>)}</dl>;

const Row = memo(function Row({ entry, stored, onRun }: { entry: LogEntry; stored?: boolean; onRun?: (run: string) => void }) {
  const [open, setOpen] = useState(false);
  const { kind, what, url, status, outcome, failed, lines, exceptions, data, took, run } = entry;
  const preview = exceptions.length ? `${exceptions[0].name}: ${exceptions[0].message}` : lines.at(-1)?.text;
  return (
    <div className="wk-log-item">
      <button className="wk-log-row" aria-expanded={open} onClick={() => setOpen(!open)}>
        <ChevronRight size={14} />
        <time>{stored ? dayTime(entry.time) : time(entry.time)}</time>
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
          {data && <pre>{data}</pre>}
          {took && <p className="muted small">{took}</p>}
          {!stored && !lines.length && !exceptions.length && <p className="muted small">The Worker logged nothing for this event.</p>}
          {onRun && run && <div><Button onClick={() => onRun(run)}>Show the whole run</Button></div>}
        </div>
      )}
    </div>
  );
});
