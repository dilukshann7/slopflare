import { Activity, HardDrive } from 'lucide-react';
import { useState } from 'react';
import { useAccount } from '../lib/account';
import { bridge, call, enc, get, useAction, useApi } from '../lib/api';
import { bytes, dash, num } from '../lib/format';
import { daysUntil, usageOf, type Usage } from '../lib/observability';
import { total } from '../lib/ranges';
import { recordingOf, recordingText, recordsMore, shareProblem, withRecording, type Recording } from '../lib/recording';
import { go } from '../lib/route';
import type { Observability } from '../lib/worker';
import { Figures, Tile } from '../ui/figures';
import { Async, Badge, Button, Card, Dialog, Empty, Field, FormError, SearchBox, Segmented, Switch } from '../ui/kit';
import { Trend, Trends } from '../ui/trend';
import { useDestinations } from './observability-export';
import { LimitNote, READ, telemetry, useLimit, useScripts, type Script } from './observability-parts';
import './observability.css';

const NEEDS = 'Workers Scripts';
const PRICES = 'https://developers.cloudflare.com/observability/pricing/';
const settingsPath = (account: string, name: string) => `/accounts/${account}/workers/scripts/${enc(name)}/script-settings`;

/** 10 GB for a whole month are free. Data stays for 7 days, so these are about 43 GB that come in. */
const STORING = 'Storing has its own allowance, which is used up at about 43 GB a month. After that, each GB that is kept for a month costs $0.10.';

/* ---------- How much, and of which Worker ---------- */

export type Days = '7' | '30' | '90';
export const DaysPicker = ({ value, onChange }: { value: Days; onChange: (days: Days) => void }) => <Segmented label="Period" value={value} onChange={onChange} options={[['7', '7 days'], ['30', '30 days'], ['90', '90 days']]} />;

export function RecordingView({ count }: { count: Days }) {
  const account = useAccount();
  const scripts = useScripts(), limit = useLimit();
  const [text, setText] = useState(''), [editing, setEditing] = useState<Script>();
  const query = useApi(['observability-usage', account.id, count], async () => {
    const days = daysUntil(Number(count));
    return { days, ...usageOf(await get<Usage>(`${telemetry(account.id)}/usage`, { from: String(days[0]), to: String(Date.now()) }), days) };
  }, { keep: true });
  const used = query.data?.workers, words = text.trim().toLowerCase();
  const rows = (scripts.data ?? []).filter((s) => s.id.toLowerCase().includes(words)).sort((a, b) => (used?.get(b.id)?.bytes ?? 0) - (used?.get(a.id)?.bytes ?? 0) || a.id.localeCompare(b.id));
  const plan = limit.data;
  return (
    <div className="stack">
      <LimitNote />
      <Figures query={query} what="how much is recorded" needs={READ}>
        {({ days, events, bytes: sizes }) => {
          const points = days.map((t) => new Date(t).toLocaleDateString(undefined, { month: 'short', day: 'numeric', timeZone: 'UTC' })), today = sizes.at(-1) ?? 0, todayEvents = events.at(-1) ?? 0;
          const part = plan && plan.limit.daily > 0 ? ((plan.limit.unit === 'bytes' ? today : todayEvents) / plan.limit.daily) * 100 : null;
          return (
            <Trends>
              <Trend title="Recorded data" icon={HardDrive} value={bytes(total(sizes))} note={`In ${count} days, everything together`} bars points={points} lines={[{ name: 'Data', values: sizes }]} format={bytes} />
              <Trend title="Events" icon={Activity} value={num(total(events))} note="Log lines, requests and steps of traces" bars points={points} lines={[{ name: 'Events', values: events, color: 'var(--series-2)' }]} />
              <section className="card ob-today">
                <Tile label="Today" value={plan?.limit.unit === 'events' ? num(todayEvents) : bytes(today)} note={plan ? `of ${plan.limit.unit === 'bytes' ? bytes(plan.limit.daily) : `${num(plan.limit.daily)} events`} a day` : 'Counted in UTC'} />
                {part !== null && <div className="track" role="img" aria-label={`${Math.round(part)}% of the daily limit`}><i className={part >= 90 ? 'full' : ''} style={{ width: `${part && Math.min(100, Math.max(part, 0.5))}%` }} /></div>}
                <p className="small muted">{plan?.plan === 'free' ? 'Above the limit, Cloudflare records nothing until midnight UTC. On this plan it never costs money.' : `Workers Paid includes 50 GB a month. Then each GB costs $0.25. ${STORING}`} <button type="button" className="link go" onClick={() => bridge.openExternal(PRICES)}>See prices</button></p>
              </section>
            </Trends>
          );
        }}
      </Figures>
      <Card
        title={<><h2>What each Worker records</h2>{!!scripts.data?.length && <span className="count">{num(scripts.data.length)}</span>}</>}
        actions={!!scripts.data?.length && <SearchBox value={text} onChange={setText} placeholder="Filter Workers" />}
      >
        <Async query={scripts} rows={5} needs={NEEDS}>
          {(all) => !all.length ? <Empty title="No Workers yet" action={<Button onClick={() => go('workers')}>Open Workers</Button>}>As soon as you have a Worker, you can choose here what Cloudflare records of it.</Empty> : !rows.length ? <Empty title={`Nothing matches “${text.trim()}”`} /> : (
            <div className="table-wrap">
              <table>
                <thead><tr><th>Worker</th><th>Logs</th><th>Traces</th><th>Issues</th><th className="num">Events</th><th className="num">Data</th><th><span className="sr">Actions</span></th></tr></thead>
                <tbody>
                  {rows.map((s) => {
                    const r = recordingOf(s.observability), u = used?.get(s.id);
                    return (
                      <tr key={s.id}>
                        <td><div className="cell"><button type="button" className="link" title={s.id} onClick={() => go('workers', s.id, 'logs')}>{s.id}</button></div></td>
                        <td><State on={r.logs} share={r.logShare} away={!r.keepLogs} /></td><td><State on={r.traces} share={r.traceShare} away={!r.keepTraces} /></td><td><State on={r.issues} /></td>
                        <td className="num">{num(u?.events)}</td><td className="num">{bytes(u?.bytes)}</td>
                        <td className="end"><Button aria-label={`Change what is recorded of ${s.id}`} onClick={() => setEditing(s)}>Change</Button></td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </Async>
        <div className="table-foot"><span>Days are counted in UTC. Everything recorded is kept for 7 days.</span></div>
      </Card>
      {editing && <RecordingDialog name={editing.id} fromWrangler={editing.last_deployed_from === 'wrangler'} onClose={() => setEditing(undefined)} />}
    </div>
  );
}

const State = ({ on, share = 100, away }: { on: boolean; share?: number; away?: boolean }) => (on ? <Badge status="on" label={away ? 'Only sent on' : share === 100 ? 'On' : `${num(share)}%`} /> : <span className="faint">Off</span>);

/* ---------- One Worker ---------- */

/** For the settings of a Worker: what is recorded, and the way to change it. */
export function RecordingSetting({ name, fromWrangler }: { name: string; fromWrangler: boolean }) {
  const account = useAccount();
  const [open, setOpen] = useState(false);
  const { data } = useApi(['worker-script-settings', account.id, name], () => get<{ observability?: Observability | null }>(settingsPath(account.id, name)));
  return (
    <div className="setting">
      <div className="grow"><h3>What is recorded</h3><p>{data ? `${recordingText(recordingOf(data.observability))}${recordingOf(data.observability).hideQuery ? ', without query strings' : ''}` : dash}</p></div>
      <Button disabled={!data} aria-label="Change what is recorded" onClick={() => setOpen(true)}>Change</Button>
      {open && <RecordingDialog name={name} fromWrangler={fromWrangler} onClose={() => setOpen(false)} />}
    </div>
  );
}

export function RecordingDialog(props: { name: string; fromWrangler: boolean; onClose: () => void }) {
  const account = useAccount();
  const query = useApi(['worker-script-settings', account.id, props.name], () => get<{ observability?: Observability | null }>(settingsPath(account.id, props.name)));
  // What is on screen has to be what Cloudflare has now, and not what a list knew earlier. From then on the form stays, because the settings are loaded again after an error and when the window gets the focus.
  const [first, setFirst] = useState<typeof query.data>(), shown = first ?? (query.isFetching ? undefined : query.data);
  if (shown && !first) setFirst(shown);
  if (shown) return <RecordingForm {...props} old={shown.observability} />;
  return <Dialog title={`What ${props.name} records`} onClose={props.onClose} footer={<Button onClick={props.onClose}>Close</Button>}><Async query={{ ...query, data: undefined }} bare rows={5} needs={NEEDS}>{() => null}</Async></Dialog>;
}

function RecordingForm({ name, fromWrangler, old, onClose }: { name: string; fromWrangler: boolean; old?: Observability | null; onClose: () => void }) {
  const account = useAccount();
  const [first] = useState(() => recordingOf(old)), [form, setForm] = useState(first);
  const [logShare, setLogShare] = useState(String(first.logShare)), [traceShare, setTraceShare] = useState(String(first.traceShare)), [tried, setTried] = useState(0);
  const destinations = useDestinations();
  const set = (next: Partial<Recording>) => setForm((f) => ({ ...f, ...next }));
  const read = (text: string) => Number(text.trim().replace(',', '.'));
  const wrong = (form.logs && shareProblem(logShare) && `Logs: ${shareProblem(logShare)}`) || (form.traces && shareProblem(traceShare) && `Traces: ${shareProblem(traceShare)}`) || null;
  const next: Recording = { ...form, logShare: shareProblem(logShare) ? first.logShare : read(logShare), traceShare: shareProblem(traceShare) ? first.traceShare : read(traceShare) };
  const path = settingsPath(account.id, name);
  const save = useAction(async () => {
    // The whole setting is replaced, so the change is made to the one that Cloudflare has now.
    const now = (await get<{ observability?: Observability | null }>(path)).observability;
    if (JSON.stringify(recordingOf(now)) !== JSON.stringify(first)) throw new Error('This was changed elsewhere after you opened it, so nothing was saved. Close this window and open it again, so that the other change is not lost.');
    await call({ method: 'PATCH', path, body: { observability: withRecording(now, next) } });
  }, { success: `Saved for ${name}`, refresh: [['worker-script-settings', account.id, name], ['workers', account.id]], needs: NEEDS, inline: true, onDone: onClose });
  const places = (kind: 'logs' | 'traces') => (destinations.data ?? []).filter((d) => d.configuration.logpushDataset === `opentelemetry-${kind}`);
  const send = (kind: 'logs' | 'traces', chosen: string[], onChange: (list: string[]) => void) => {
    const names = [...new Set([...places(kind).map((d) => d.name), ...chosen])];
    return names.length ? <div className="field"><span>Also send to</span><div className="checks">{names.map((d) => <label key={d}><input type="checkbox" checked={chosen.includes(d)} onChange={(e) => onChange(e.target.checked ? [...chosen, d] : chosen.filter((x) => x !== d))} />{d}</label>)}</div></div> : null;
  };
  const row = (label: string, about: string, checked: boolean, change: (on: boolean) => void) => <div className="ob-choice"><div className="grow"><h3>{label}</h3><p className="muted small">{about}</p></div><Switch label={label} checked={checked} onChange={change} /></div>;
  return (
    <Dialog title={`What ${name} records`} stay={save.isPending} onClose={() => { if (!save.isPending) onClose(); }} onSubmit={() => (wrong ? setTried(tried + 1) : save.mutate())} footer={<><Button disabled={save.isPending} onClick={onClose}>Cancel</Button><Button type="submit" kind="primary" busy={save.isPending}>Save</Button></>}>
      {row('Logs', 'What the code writes with console.log, and errors', form.logs, (logs) => set({ logs }))}
      {form.logs && (
        <div className="inset stack ob-more">
          {row('Summary of each request', 'Address, status, result and time, also if the code logs nothing', form.runs, (runs) => set({ runs }))}
          <Field label="Share of the requests, in percent" hint="Fewer requests need less room. The figures under Metrics always count all of them."><input value={logShare} inputMode="decimal" onChange={(e) => setLogShare(e.target.value)} /></Field>
          {send('logs', form.logTo, (logTo) => set({ logTo, ...(logTo.length ? {} : { keepLogs: true }) }))}
          {form.logTo.length > 0 && row('Keep them at Cloudflare too', 'Otherwise nothing shows up under Observability', form.keepLogs, (keepLogs) => set({ keepLogs }))}
        </div>
      )}
      {row('Traces', 'Every step of a request with its time, such as calls to KV, D1 or other servers', form.traces, (traces) => set({ traces }))}
      {form.traces && (
        <div className="inset stack ob-more">
          <Field label="Share of the requests to trace, in percent" hint="One request can have hundreds of steps. For a busy Worker, 5% or less is enough."><input value={traceShare} inputMode="decimal" onChange={(e) => setTraceShare(e.target.value)} /></Field>
          {send('traces', form.traceTo, (traceTo) => set({ traceTo, ...(traceTo.length ? {} : { keepTraces: true }) }))}
          {form.traceTo.length > 0 && row('Keep traces at Cloudflare too', 'Otherwise nothing shows up under Observability', form.keepTraces, (keepTraces) => set({ keepTraces }))}
        </div>
      )}
      {row('Issues', 'Puts the same errors together, with the line of code. It needs no logs', form.issues, (issues) => set({ issues }))}
      {row('Hide query strings', 'Leaves out what stands behind the ? in addresses, for example names or tokens', form.hideQuery, (hideQuery) => set({ hideQuery }))}
      {recordsMore(first, next) && <p className="note-box ob-cost">This records more than before. All Workers together may record 0.5 GB a day on the free plan and 50 GB a month on Workers Paid. Above that, a paid account pays $0.25 for each GB. {STORING}</p>}
      <p className="small muted">It counts for new requests at once, without a new version.{fromWrangler ? ' This Worker comes from Wrangler. The next deploy from its project puts back what its settings say.' : ''}</p>
      <FormError error={(tried > 0 && wrong) || save.error} attempt={tried + save.failureCount} />
    </Dialog>
  );
}
