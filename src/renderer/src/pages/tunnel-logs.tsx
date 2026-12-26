import { ChevronRight, Eraser, Info, Pause, Play, Save, Square } from 'lucide-react';
import { memo, useEffect, useMemo, useRef, useState } from 'react';
import type { TailMessage } from '../../../shared/types';
import { useAccount } from '../lib/account';
import { bridge } from '../lib/api';
import { num } from '../lib/format';
import { permissionName } from '../lib/token';
import { platform, type Connector, type TunnelInfo } from '../lib/tunnel';
import { addEntries, helpFor, isBad, KINDS, kindName, LEVELS, matches, MOST, toEntry, toFile, type Kind, type Level, type LogEntry } from '../lib/tunnel-log';
import { ask, Badge, Button, Card, Empty, IconButton, SearchBox } from '../ui/kit';
import { toast } from '../ui/toast';
import './workers.css';
import './security.css';

/** One session for each computer that runs the tunnel. */
interface Session { state: 'connecting' | 'live' | 'ended'; error?: string; denied?: boolean }

/** The same system can run on several of them, so they need a part of their ID as well. */
export const computerName = (c: Connector) => `${platform(c.arch) || 'Computer'}, ${c.id.slice(0, 8)}`;

/** What cloudflared writes right now. Nothing of it is kept: entries can contain addresses and names of people who use the service. */
export function TunnelLogs({ tunnel, connectors }: { tunnel: TunnelInfo; connectors: Connector[] | undefined }) {
  const account = useAccount();
  const [run, setRun] = useState(1);
  const [level, setLevel] = useState<Level>('info'), [kind, setKind] = useState<Kind | ''>(''), [computer, setComputer] = useState('');
  const [sessions, setSessions] = useState<Record<string, Session>>({});
  const [entries, setEntries] = useState<LogEntry[]>([]);
  const [paused, setPaused] = useState(false), [waiting, setWaiting] = useState(0);
  const [text, setText] = useState('');
  const inbox = useRef<LogEntry[]>([]), nextId = useRef(1), hold = useRef(false);
  hold.current = paused;

  const ids = (connectors ?? []).map((c) => c.id), many = ids.length > 1;
  // The list of computers is loaded again and again. Only another choice starts new sessions.
  const wanted = (ids.includes(computer) ? [computer] : ids).join(' ');
  const nameOf = useRef<(id: string) => string | undefined>(() => undefined);
  nameOf.current = (id) => { const c = many && connectors?.find((x) => x.id === id); return c ? computerName(c) : undefined; };

  useEffect(() => {
    if (!run || !wanted) return;
    const computers = wanted.split(' '), mine = new Map<string, string>(), early: TailMessage[] = [];
    let left = false, asked = computers.length;
    const set = (id: string, next: Session) => setSessions((old) => ({ ...old, [id]: next }));
    const read = (m: TailMessage) => {
      const from = mine.get(m.id);
      // The first messages can arrive before the answer that says which session is ours.
      if (!from) { if (asked) early.push(m); return; }
      if (m.kind === 'open') set(from, { state: 'live' });
      else if (m.kind === 'lines') inbox.current = [...inbox.current, ...m.lines.map((line) => toEntry(line, nextId.current++, nameOf.current(from)))].slice(-MOST);
      else if (m.kind === 'closed') set(from, { state: 'ended', error: m.error ?? 'cloudflared ended the session.' });
    };
    setSessions(Object.fromEntries(computers.map((id) => [id, { state: 'connecting' }])));
    const off = bridge.tail.onMessage(read);
    for (const connector of computers) {
      bridge.tail.start(account.id, { tunnel: tunnel.id, connector, level, ...(kind && { events: [kind] }) }).then(
        (res) => {
          asked--;
          if (left) return void (res.id && bridge.tail.stop(res.id));
          if (!res.id) return set(connector, { state: 'ended', error: res.error ?? 'Cloudflare did not start a log session.', denied: res.status === 403 });
          mine.set(res.id, connector);
          early.filter((m) => m.id === res.id).forEach(read);
        },
        (e: Error) => { asked--; if (!left) set(connector, { state: 'ended', error: e.message }); },
      );
    }
    return () => {
      left = true;
      off();
      for (const id of mine.keys()) void bridge.tail.stop(id);
    };
  }, [run, account.id, tunnel.id, wanted, level, kind]);

  // A busy tunnel writes many lines a second, so they are added in groups.
  useEffect(() => {
    const flush = () => {
      if (hold.current) return setWaiting(inbox.current.length);
      const batch = inbox.current;
      if (!batch.length) return;
      inbox.current = [];
      setEntries((list) => addEntries(list, batch));
    };
    flush();
    const timer = setInterval(flush, 200);
    return () => clearInterval(timer);
  }, [paused]);

  const shown = useMemo(() => entries.filter((e) => matches(e, text)), [entries, text]);
  const all = Object.values(sessions), live = !!run && all.some((s) => s.state === 'live'), connecting = !!run && !live && (!all.length || all.some((s) => s.state === 'connecting'));
  const ended = Object.entries(sessions).filter(([, s]) => s.state === 'ended'), stopped = !run || (!live && !connecting), denied = ended.some(([, s]) => s.denied);
  const stop = () => { setRun(0); setSessions({}); };
  const start = () => setRun(Date.now());
  const clear = () => { inbox.current = []; setEntries([]); setWaiting(0); };
  const chooseLevel = async (next: Level) => {
    if (next === 'debug' && !(await ask({ title: 'Show everything?', body: 'cloudflared then also writes the headers of each request, with cookies and sign-in data of the people who use your service. It also has more work to do.', action: 'Show everything' }))) return;
    setLevel(next);
  };
  const save = async () => {
    const res = await bridge.saveText(toFile(shown), `${tunnel.name.replace(/[^\w.-]+/g, '-')}.log`);
    if (res?.ok) toast.ok(`Saved to ${res.path}`);
    else if (res) toast.error(res.error ?? 'Could not save the file');
  };

  if (connectors && !ids.length) return <Card title="Live logs"><Empty title="This tunnel is not connected">Its log comes straight from the computer that runs it. Start the tunnel there, then come back.</Empty></Card>;
  const troubles = [...new Set(ended.map(([, s]) => s.error).filter(Boolean))] as string[];
  return (
    <Card
      title={(
        <div className="row" role="status">
          <h2>Live logs</h2>
          {live ? (paused ? <Badge status="paused" label={waiting ? `Paused, ${num(waiting)} waiting` : 'Paused'} /> : <span className="row small muted" style={{ gap: 7 }}><i className="wk-pulse" />Live</span>) : <Badge status={connecting ? 'inactive' : troubles.length ? 'failed' : 'inactive'} label={connecting ? 'Connecting' : troubles.length ? 'Not running' : 'Stopped'} />}
        </div>
      )}
      actions={(
        <>
          <SearchBox value={text} onChange={setText} placeholder="Filter entries" />
          {live && <Button onClick={() => setPaused(!paused)}>{paused ? <><Play size={13} /> Continue</> : <><Pause size={13} /> Pause</>}</Button>}
          {stopped ? <Button kind="primary" onClick={start}><Play size={13} /> Start</Button> : <Button onClick={stop}><Square size={12} /> Stop</Button>}
          <span className="row" style={{ gap: 2 }}>
            <IconButton label="Save entries to a file" disabled={!shown.length} onClick={save}><Save size={15} /></IconButton>
            <IconButton label="Clear entries" disabled={!entries.length && !waiting} onClick={clear}><Eraser size={15} /></IconButton>
          </span>
        </>
      )}
    >
      <div className="tn-choose">
        <select aria-label="Level" value={level} onChange={(e) => chooseLevel(e.target.value as Level)}>{LEVELS.map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select>
        <select aria-label="About" value={kind} onChange={(e) => setKind(e.target.value as Kind | '')}><option value="">About everything</option>{KINDS.map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select>
        {many && <select aria-label="Computer" value={ids.includes(computer) ? computer : ''} onChange={(e) => setComputer(e.target.value)}><option value="">All {num(ids.length)} computers</option>{connectors!.map((c) => <option key={c.id} value={c.id}>{computerName(c)}</option>)}</select>}
      </div>
      {!!run && troubles.length > 0 && (
        <div className="note-box wk-in-card" role="alert">
          <Info size={16} />
          <div>{ended.length < all.length && `${num(ended.length)} of ${num(all.length)} computers ${ended.length === 1 ? 'is' : 'are'} missing. `}{troubles.map((t) => t.replace(/[^.!?]$/, '$&.')).join(' ')}{denied && <> Add the permission <b>{permissionName('Cloudflare Tunnel', 'Edit')}</b> to your API token in Cloudflare.</>}</div>
        </div>
      )}
      {shown.length > 0 ? (
        <div className="wk-log tn-log">
          <div className="wk-log-head" aria-hidden="true"><span /><span>Time</span><span>Level</span><span>About</span><span>Entry</span></div>
          {shown.map((entry) => <Row key={entry.id} entry={entry} />)}
        </div>
      ) : entries.length ? <Empty title="No entry matches your filter">{num(entries.length)} entries are hidden.</Empty>
        : connecting ? <Empty title="Connecting">This takes a few seconds.</Empty>
        : live ? <Empty title="Waiting for the first entry">{level === 'info' ? 'cloudflared writes little while all is well: connections, changes of the configuration, and what goes wrong. Choose “Everything” to see each request.' : 'What cloudflared writes from now on appears here while this page is open.'}</Empty>
        : troubles.length ? null : <Empty title="Stopped">Start again to see what cloudflared writes from now on.</Empty>}
      {entries.length > 0 && <div className="table-foot"><span>{entries.length >= MOST ? `The newest ${num(MOST)} entries. Older ones were dropped.` : `${num(entries.length)} ${entries.length === 1 ? 'entry' : 'entries'}.`} They stay until you leave this page. A busy tunnel may leave some out.</span></div>}
    </Card>
  );
}

const time = (t: number) => new Date(t).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
const TONE: Record<string, [status: string, label: string]> = { debug: ['inactive', 'Debug'], info: ['inactive', 'Info'], warn: ['warning', 'Warning'], error: ['error', 'Error'], fatal: ['error', 'Fatal'] };

const Row = memo(function Row({ entry: e }: { entry: LogEntry }) {
  const [open, setOpen] = useState(false), [status, label] = TONE[e.level] ?? ['inactive', e.level], help = helpFor(e);
  return (
    <div className="wk-log-item">
      <button className="wk-log-row" aria-expanded={open} onClick={() => setOpen(!open)}>
        <ChevronRight size={14} />
        <time>{time(e.time)}</time>
        <span><Badge status={status} label={label} /></span>
        <span className="tag plain">{kindName(e.kind)}</span>
        <span className="what"><span>{e.text || 'No message'}</span>{e.problem && <small className={isBad(e) ? 'bad' : ''}>{e.problem}</small>}{e.from && <small>{e.from}</small>}</span>
      </button>
      {open && (
        <div className="wk-log-open">
          {help && <p>{help}</p>}
          <div className="url">{e.text}</div>
          <dl className="wk-lines">
            {e.problem && <div><dt className="error">error</dt><dd>{e.problem}</dd></div>}
            {e.fields.map(([name, value]) => <div key={name}><dt>{name}</dt><dd>{value}</dd></div>)}
            {e.from && <div><dt>computer</dt><dd>{e.from}</dd></div>}
          </dl>
        </div>
      )}
    </div>
  );
});
