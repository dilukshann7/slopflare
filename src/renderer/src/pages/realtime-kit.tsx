import { keepPreviousData, useInfiniteQuery } from '@tanstack/react-query';
import { CalendarDays, Clapperboard, Clock, Download, Pencil, Plus, Trash2 } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { useAccount } from '../lib/account';
import { plural } from '../lib/ai-search';
import { bridge, call, enc, get, useAction, useApi, type CfError } from '../lib/api';
import { differences } from '../lib/careful';
import { ANALYTICS, figures, today } from '../lib/data-metrics';
import { ago, bytes, dash, dateTime, num } from '../lib/format';
import { byDay, canDownload, eventName, KIT, KIT_EVENTS, KIT_PAGE, lastDays, minutes, monthStart, morePages, recordingState, webhookProblem, type KitAnswer, type KitApp, type KitDays, type KitMeeting, type KitPerson, type KitRecording, type KitSession, type KitWebhook, type Minutes } from '../lib/realtime';
import { changedSince } from '../lib/resource';
import { go } from '../lib/route';
import { length } from '../lib/stream';
import { Figures } from '../ui/figures';
import { ask, Async, Badge, Button, Card, CopyButton, Dialog, Empty, Field, IconButton, Page, SearchBox, Switch, Tabs } from '../ui/kit';
import { Trend, Trends } from '../ui/trend';
import { EditDialog, exact, More, Setting, Toggle } from './media-parts';
import { Rename } from './realtime';
import type { ItemProps } from './registry';
import { Allowance, Remarks } from './stores';

const PAGE = 'realtime', KITS = 'kit', NEEDS = 'Realtime';

/** The minutes of this month, of one app or of all. */
function useMonth(app?: string) {
  const account = useAccount();
  return useApi(['kit-month', account.id, app ?? null], async () => {
    const data = await figures<{ rows: { sum: Minutes }[] }>(account.id, `query KitMonth($account: string!, $since: Time!, $until: Time!${app ? ', $app: string!' : ''}) {
      viewer { accounts(filter: { accountTag: $account }) { rows: realtimeKitUsageAdaptiveGroups(limit: 1, filter: { datetime_geq: $since, datetime_leq: $until${app ? ', appId: $app' : ''} }) { sum { mediaMinutes audioMinutes exportMinutes exportAudioMinutes } } } }
    }`, { since: monthStart(), until: new Date().toISOString(), ...(app && { app }) });
    return data?.rows[0]?.sum ?? { mediaMinutes: 0, audioMinutes: 0, exportMinutes: 0, exportAudioMinutes: 0 };
  });
}
const cents = (n: number) => `$${n}`;
const MONTH = <Remarks>All apps share the free minutes. After that, a minute costs {KIT.map((k) => `${cents(k.price)} (${k.label.toLowerCase()})`).join(', ')}. Every person in a call counts on their own.</Remarks>;
const inMinutes = (n: number) => `${exact(n)} min`;
/** Above the list of apps. */
export function KitUsage() {
  const query = useMonth();
  return <Figures query={query} what="the minutes of RealtimeKit" needs={ANALYTICS}>{(sum) => <><div className="md-quarter">{KIT.map((k) => <Allowance key={k.id} label={k.label} value={sum[k.id]} free={k.free} per="a month" plan="Free:" format={inMinutes} />)}</div>{MONTH}</>}</Figures>;
}

type Tab = 'usage' | 'sessions' | 'meetings' | 'recordings' | 'settings';
const TABS: [Tab, string][] = [['usage', 'Usage'], ['sessions', 'Sessions'], ['meetings', 'Meetings'], ['recordings', 'Recordings'], ['settings', 'Settings']];

export function KitPage({ id, tab: at }: ItemProps) {
  const account = useAccount(), base = `/accounts/${account.id}/realtime/kit`, key = ['kit-app', account.id, id], query = useApi(key, async () => (await get<KitAnswer<KitApp>>(`${base}/apps/${enc(id)}`)).data ?? { id });
  const tab = TABS.find(([t]) => t === at)?.[0] ?? 'usage', app = query.data, path = `${base}/${enc(id)}`;
  return (
    <Page
      title={app ? app.name || id : '\u00a0'} back={{ label: 'RealtimeKit apps', onClick: () => go(PAGE, KITS) }} part={TABS.find(([t]) => t === at)?.[1]}
      sub={<span className="row" style={{ gap: 5 }}>App ID <span className="mono truncate">{id}</span> <CopyButton text={id} label="Copy App ID" /></span>}
    >
      <Tabs value={tab} onChange={(t) => go(PAGE, KITS, id, t)} tabs={TABS} />
      {tab === 'usage' ? <Usage id={id} path={path} /> : tab === 'sessions' ? <Sessions path={path} /> : tab === 'meetings' ? <Meetings path={path} /> : tab === 'recordings' ? <Recordings path={path} /> : (
        <Async query={query} bare needs={NEEDS} rows={5}>{(a) => <Settings app={a} path={path} refresh={[key, ['resource', `${base}/apps`]]} base={base} />}</Async>
      )}
    </Page>
  );
}

/* ---------- Usage ---------- */

function Usage({ id, path }: { id: string; path: string }) {
  const account = useAccount(), month = useMonth(id), days = lastDays(30), names = days.map((d) => new Date(`${d}T00:00:00Z`).toLocaleDateString(undefined, { month: 'short', day: 'numeric', timeZone: 'UTC' }));
  const query = useApi(['kit-days', account.id, id], async () => (await get<KitAnswer<KitDays>>(`${path}/analytics/daywise`, { start_date: days[0], end_date: today() })).data ?? {});
  return (
    <div className="stack">
      <Figures query={month} what="the minutes of this month" needs={ANALYTICS}>{(sum) => <div className="md-quarter">{KIT.map((k) => <Allowance key={k.id} label={`${k.label} this month`} value={sum[k.id]} free={k.free} per="for all apps" plan="Free:" format={inMinutes} />)}</div>}</Figures>
      <Async query={query} bare needs={NEEDS} rows={5}>
        {({ session_stats: s = {}, recording_stats: r = {} }) => (
          <Trends>
            <Trend title="Minutes in sessions" icon={Clock} value={exact(s.sessions_minutes_consumed ?? 0)} note="Last 30 days, all people together" bars points={names} lines={[{ name: 'Minutes', values: byDay(days, s.day_stats, 'total_session_minutes') }]} />
            <Trend title="Sessions" icon={CalendarDays} value={num(s.sessions_count ?? 0)} note="Last 30 days" bars points={names} lines={[{ name: 'Sessions', values: byDay(days, s.day_stats, 'total_sessions') }]} />
            <Trend title="Recorded minutes" icon={Clapperboard} value={exact(r.recording_minutes_consumed ?? 0)} note={`${plural(r.recording_count ?? 0, 'recording')} in 30 days`} bars points={names} lines={[{ name: 'Recorded minutes', values: byDay(days, r.day_stats, 'total_recording_minutes'), color: 'var(--series-2)' }]} />
          </Trends>
        )}
      </Async>
      <Remarks>Days are in UTC. Every person in a call counts on their own. Figures are estimates, and some minutes late.</Remarks>
    </div>
  );
}

/* ---------- Lists ---------- */

const listKey = (path: string, what: string) => ['kit-list', path, what];
/** One page after the other. `pick` takes the rows out of the answer. */
function useKitList<T>(path: string, what: string, filter: Record<string, string | undefined>, pick: (data: never) => T[] | undefined = (d) => d) {
  const query = useInfiniteQuery<{ rows: T[]; total?: number; more: boolean }, CfError, { rows: T[]; total?: number }, unknown[], number>({
    queryKey: [...listKey(path, what), filter], initialPageParam: 1, placeholderData: keepPreviousData,
    queryFn: async ({ pageParam }) => {
      const { data, paging } = await get<KitAnswer<never>>(`${path}/${what}`, { page_no: pageParam, per_page: KIT_PAGE, ...filter }), rows = (data && pick(data)) ?? [];
      return { rows, total: paging?.total_count, more: morePages({ data: rows, paging }, (pageParam - 1) * KIT_PAGE + rows.length) };
    },
    getNextPageParam: ({ more, rows }, pages) => (more && rows.length ? pages.length + 1 : undefined),
    select: ({ pages }) => ({ rows: pages.flatMap((p) => p.rows), total: pages[0].total }),
  });
  return query;
}
/** Waits until somebody stops typing. */
function useWords() {
  const [text, setText] = useState(''), [words, setWords] = useState('');
  useEffect(() => { const timer = setTimeout(() => setWords(text.trim()), 400); return () => clearTimeout(timer); }, [text]);
  return { text, setText, words: words || undefined };
}
/** The frame of all three lists: search, filter, rows and the button for more. */
function Rows<T>({ title, what, query, search, filter, filtered, empty, action, head, row }: { title: string; what: string; query: ReturnType<typeof useKitList<T>>; search: ReturnType<typeof useWords>; filter?: ReactNode; filtered: boolean; empty: string; action?: ReactNode; head: string[]; row: (item: T) => ReactNode }) {
  const { data } = query, none = !!data && !data.rows.length && !filtered && !query.isPlaceholderData;
  return (
    <Card title={title} actions={data && !none && <><SearchBox value={search.text} onChange={search.setText} placeholder="Title or ID" />{filter}{action}</>}>
      <Async query={query} needs={NEEDS} rows={6}>
        {({ rows, total }) => none ? <Empty title={`No ${what} yet`} action={action}>{empty}</Empty> : !rows.length ? <Empty title="Nothing fits">Change the words or the filter.</Empty> : (
          <>
            <div className="table-wrap"><table><thead><tr>{head.map((h) => <th key={h}>{h === 'Actions' ? <span className="sr">Actions</span> : h}</th>)}</tr></thead><tbody>{rows.map(row)}</tbody></table></div>
            <More query={query} shown={rows.length} total={total} what={what} />
          </>
        )}
      </Async>
    </Card>
  );
}
const Filter = ({ label, value, options, onChange }: { label: string; value: string; options: [string, string][]; onChange: (value: string) => void }) => <select aria-label={label} value={value} onChange={(e) => onChange(e.target.value)}><option value="">Every state</option>{options.map(([id, name]) => <option key={id} value={id}>{name}</option>)}</select>;

function Sessions({ path }: { path: string }) {
  const search = useWords(), [status, setStatus] = useState(''), [open, setOpen] = useState<KitSession | null>(null);
  const query = useKitList<KitSession>(path, 'sessions', { search: search.words, status: status || undefined, sort_by: 'createdAt', sort_order: 'DESC' }, (d: { sessions?: KitSession[] }) => d.sessions);
  return (
    <>
      <Rows
        title="Sessions" what="sessions" query={query} search={search} filtered={!!search.words || !!status} empty="A session begins when the first person joins a meeting, and ends when the last one leaves."
        filter={<Filter label="State" value={status} options={[['LIVE', 'Live now'], ['ENDED', 'Ended']]} onChange={setStatus} />} head={['Meeting', 'State', 'Started', 'Ended', 'Most people at once', 'Minutes used']}
        row={(s) => (
          <tr key={s.id}>
            <td><div className="cell"><button type="button" className="link" onClick={() => setOpen(s)}>{s.meeting_display_name || 'Without a title'}</button></div></td>
            <td><Badge status={s.status === 'LIVE' ? 'running' : 'idle'} label={s.status === 'LIVE' ? `Live, ${num(s.live_participants)} in it` : 'Ended'} /></td>
            <td title={dateTime(s.started_at)}>{ago(s.started_at)}</td><td title={dateTime(s.ended_at)}>{s.ended_at ? ago(s.ended_at) : dash}</td><td className="num">{num(s.max_concurrent_participants)}</td><td className="num">{minutes(s.minutes_consumed)}</td>
          </tr>
        )}
      />
      {open && <SessionDialog session={open} path={path} onClose={() => setOpen(null)} />}
    </>
  );
}
/** Who was there. Names of people are loaded only now. */
function SessionDialog({ session: s, path, onClose }: { session: KitSession; path: string; onClose: () => void }) {
  const query = useApi(['kit-people', path, s.id], async () => (await get<KitAnswer<{ participants?: KitPerson[] }>>(`${path}/sessions/${enc(s.id)}/participants`, { per_page: 200, sort_by: 'joinedAt', sort_order: 'ASC' })).data?.participants ?? []);
  return (
    <Dialog wide title={s.meeting_display_name || 'Session'} onClose={onClose} footer={<Button kind="primary" onClick={onClose}>Close</Button>}>
      <dl className="kv-list"><dt>Session ID</dt><dd className="row" style={{ gap: 2 }}><span className="mono">{s.id}</span> <CopyButton text={s.id} label="Copy session ID" /></dd><dt>Started</dt><dd>{dateTime(s.started_at)}</dd><dt>Ended</dt><dd>{s.ended_at ? dateTime(s.ended_at) : 'Still going on'}</dd><dt>Minutes used</dt><dd>{minutes(s.minutes_consumed)}</dd></dl>
      <Async query={query} bare needs={NEEDS} rows={4}>
        {(people) => !people.length ? <p className="muted">Cloudflare knows nobody who was in this session.</p> : (
          <div className="table-wrap md-inner"><table><thead><tr><th>Person</th><th>Role</th><th>Joined</th><th>Stayed</th></tr></thead><tbody>{people.map((p) => <tr key={p.id}><td>{p.display_name || <span className="faint">Without a name</span>}</td><td>{p.preset_name || dash}</td><td>{dateTime(p.joined_at)}</td><td>{minutes(p.duration)}</td></tr>)}</tbody></table></div>
        )}
      </Async>
      {query.data && query.data.length >= 200 && <p className="small muted">These are the first 200 people.</p>}
    </Dialog>
  );
}

function Meetings({ path }: { path: string }) {
  const search = useWords(), [status, setStatus] = useState(''), [open, setOpen] = useState<KitMeeting | 'new' | null>(null);
  const query = useKitList<KitMeeting>(path, 'meetings', { search: search.words, status: status || undefined });
  return (
    <>
      <Rows
        title="Meetings" what="meetings" query={query} search={search} filtered={!!search.words || !!status} empty="A meeting is a room that people can join as often as they want. Your app usually makes them. You can also make one here."
        filter={<Filter label="State" value={status} options={[['ACTIVE', 'Open'], ['INACTIVE', 'Closed']]} onChange={setStatus} />} action={<Button kind="primary" onClick={() => setOpen('new')}><Plus size={15} /> New meeting</Button>} head={['Title', 'State', 'Recording', 'Created', 'Actions']}
        row={(m) => (
          <tr key={m.id}>
            <td><div className="cell">{m.title || 'Without a title'}</div><div className="small faint cell row" style={{ gap: 2 }}><span className="truncate">{m.id}</span> <CopyButton text={m.id} label={`Copy the ID of ${m.title || 'this meeting'}`} /></div></td>
            <td><Badge status={m.status === 'INACTIVE' ? 'off' : 'active'} label={m.status === 'INACTIVE' ? 'Closed' : 'Open'} /></td><td>{m.record_on_start ? 'From the start' : 'Only if somebody starts it'}</td><td title={dateTime(m.created_at)}>{ago(m.created_at)}</td>
            <td className="end"><IconButton label={`Change ${m.title || 'this meeting'}`} onClick={() => setOpen(m)}><Pencil size={15} /></IconButton></td>
          </tr>
        )}
      />
      {open && <MeetingDialog meeting={open === 'new' ? undefined : open} path={path} onClose={() => setOpen(null)} />}
    </>
  );
}
function MeetingDialog({ meeting: m, path, onClose }: { meeting?: KitMeeting; path: string; onClose: () => void }) {
  const [title, setTitle] = useState(m?.title ?? ''), [record, setRecord] = useState(!!m?.record_on_start), [active, setActive] = useState(m?.status !== 'INACTIVE');
  return (
    <EditDialog
      title={m ? 'Change meeting' : 'New meeting'} action={m ? 'Save meeting' : 'Make meeting'} needs={NEEDS} success={m ? 'Meeting saved' : 'Meeting made'} refresh={[listKey(path, 'meetings')]} onClose={onClose} problem={() => (title.trim() ? null : 'Enter a title.')}
      body={() => { const b = { ...(title.trim() !== (m?.title ?? '') && { title: title.trim() }), ...(record !== !!m?.record_on_start && { record_on_start: record }), ...(m && active !== (m.status !== 'INACTIVE') && { status: active ? 'ACTIVE' : 'INACTIVE' }) }; return Object.keys(b).length ? b as Record<string, unknown> : null; }}
      sure={async (b) => b.status !== 'INACTIVE' || ask({ title: `Close ${title.trim()}?`, body: 'Nobody can join this meeting until you open it again.', action: 'Close meeting' })}
      save={(body) => call({ method: m ? 'PATCH' : 'POST', path: `${path}/meetings${m ? `/${enc(m.id)}` : ''}`, body })}
    >
      <Field label="Title"><input value={title} onChange={(e) => setTitle(e.target.value)} /></Field>
      <Toggle label="Record from the start" text="Every session is recorded as soon as somebody joins. Recorded minutes cost extra after the free part." checked={record} onChange={setRecord} />
      {m && <Toggle label="Open" text="People can join." checked={active} onChange={setActive} />}
    </EditDialog>
  );
}

function Recordings({ path }: { path: string }) {
  const search = useWords(), query = useKitList<KitRecording>(path, 'recordings', { search: search.words, sort_by: 'invokedTime', sort_order: 'DESC' });
  return (
    <Rows
      title="Recordings" what="recordings" query={query} search={search} filtered={!!search.words} empty="Your app can start a recording, or a meeting can be recorded from the start." head={['File', 'State', 'Length', 'Size', 'Started', 'Actions']}
      row={(r) => {
        const [status, label] = recordingState(r.status);
        return (
          <tr key={r.id}>
            <td><div className="cell">{r.output_file_name || r.id}</div></td><td><Badge status={status} label={label} /></td><td className="num">{r.recording_duration ? length(r.recording_duration) : dash}</td><td className="num">{r.file_size ? bytes(r.file_size) : dash}</td><td title={dateTime(r.started_time)}>{ago(r.started_time)}</td>
            <td className="end">{canDownload(r) ? <IconButton label={`Download ${r.output_file_name || 'this recording'} in the browser`} onClick={() => bridge.openExternal(r.download_url!)}><Download size={15} /></IconButton> : r.status === 'UPLOADED' && <span className="small faint">{r.download_url_expiry ? 'Expired' : 'In your storage'}</span>}</td>
          </tr>
        );
      }}
    />
  );
}

/* ---------- Settings ---------- */

function Settings({ app, path, base, refresh }: { app: KitApp; path: string; base: string; refresh: unknown[][] }) {
  const [renaming, setRenaming] = useState(false);
  return (
    <div className="stack">
      <Card><Setting title="Name" action={<Button onClick={() => setRenaming(true)}><Pencil size={14} /> Rename</Button>}>{app.name || app.id}{app.created_at && `, created ${ago(app.created_at)}`}</Setting></Card>
      <Webhooks path={path} />
      <p className="small muted">Cloudflare has no way to delete a RealtimeKit app. One that nobody uses costs nothing.</p>
      {renaming && <Rename name={app.name ?? ''} path={`${base}/apps/${enc(app.id)}`} method="PATCH" max={150} refresh={refresh} onClose={() => setRenaming(false)} />}
    </div>
  );
}

function Webhooks({ path }: { path: string }) {
  const key = ['kit-webhooks', path], query = useApi(key, async () => (await get<KitAnswer<KitWebhook[]>>(`${path}/webhooks`)).data ?? []), [open, setOpen] = useState<KitWebhook | 'new' | null>(null);
  const turn = useAction(({ id, enabled }: KitWebhook) => call({ method: 'PATCH', path: `${path}/webhooks/${enc(id)}`, body: { enabled: !enabled } }), { success: 'Webhook saved', refresh: [key], needs: NEEDS });
  const remove = useAction((id: string) => call({ method: 'DELETE', path: `${path}/webhooks/${enc(id)}` }), { success: 'Webhook deleted', refresh: [key], needs: NEEDS }), add = <Button kind="primary" onClick={() => setOpen('new')}><Plus size={15} /> Add webhook</Button>;
  return (
    <Card title="Webhooks" actions={!!query.data?.length && add}>
      <Async query={query} needs={NEEDS} rows={3}>
        {(hooks) => !hooks.length ? <Empty title="No webhooks yet" action={add}>Cloudflare can call your server when a session starts or a recording is ready.</Empty> : (
          <div className="table-wrap">
            <table>
              <thead><tr><th>Name</th><th>Address</th><th>Events</th><th>On</th><th><span className="sr">Actions</span></th></tr></thead>
              <tbody>
                {hooks.map((h) => (
                  <tr key={h.id}>
                    <td>{h.name}</td><td><div className="cell mono small" title={h.url}>{h.url}</div></td><td title={h.events?.map(eventName).join(', ')}>{h.events?.length === 1 ? eventName(h.events[0]) : `${num(h.events?.length ?? 0)} events`}</td>
                    <td><Switch label={`${h.name} on`} checked={h.enabled !== false} disabled={turn.isPending} onChange={async () => { if (h.enabled === false || (await ask({ title: `Switch off ${h.name}?`, body: 'Your server no longer hears about these events. What happens in the meantime is not sent later.', action: 'Switch off' }))) turn.mutate({ ...h, enabled: h.enabled !== false }); }} /></td>
                    <td className="end"><IconButton label={`Change ${h.name}`} onClick={() => setOpen(h)}><Pencil size={15} /></IconButton><IconButton label={`Delete ${h.name}`} danger disabled={remove.isPending} onClick={async () => { if (await ask({ title: `Delete the webhook ${h.name}?`, body: 'Your server no longer hears about these events.', action: 'Delete webhook' })) remove.mutate(h.id); }}><Trash2 size={15} /></IconButton></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Async>
      {open && <WebhookDialog hook={open === 'new' ? undefined : open} path={path} refresh={[key]} onClose={() => setOpen(null)} />}
    </Card>
  );
}
function WebhookDialog({ hook: h, path, refresh, onClose }: { hook?: KitWebhook; path: string; refresh: unknown[][]; onClose: () => void }) {
  const [name, setName] = useState(h?.name ?? ''), [url, setUrl] = useState(h?.url ?? ''), [events, setEvents] = useState<string[]>(h?.events ?? ['meeting.started', 'meeting.ended']);
  const now = { name: name.trim(), url: url.trim(), events }, old = { name: h?.name ?? '', url: h?.url ?? '', events: h?.events ?? [] };
  return (
    <EditDialog
      title={h ? 'Change webhook' : 'Add webhook'} action={h ? 'Save webhook' : 'Add webhook'} needs={NEEDS} success={h ? 'Webhook saved' : 'Webhook added'} refresh={refresh} onClose={onClose} problem={() => webhookProblem(now)} body={() => { const change = h ? differences(old, now) : now; return Object.keys(change).length ? change : null; }}
      save={async (body) => {
        if (!h) return call({ method: 'POST', path: `${path}/webhooks`, body });
        const at = `${path}/webhooks/${enc(h.id)}`, { data } = await get<KitAnswer<KitWebhook>>(at);
        if (data && changedSince(h as object, data as object, body, {})) throw new Error('This webhook was changed elsewhere after you opened it, so nothing was saved. Close this window and open it again, so that the other change is not lost.');
        return call({ method: 'PATCH', path: at, body });
      }}
    >
      <Field label="Name"><input value={name} onChange={(e) => setName(e.target.value)} /></Field>
      <Field label="Address of your server"><input inputMode="url" value={url} placeholder="https://example.com/hooks" onChange={(e) => setUrl(e.target.value)} /></Field>
      <fieldset className="md-events"><legend>When</legend>{KIT_EVENTS.map(([id, label]) => <label key={id} className="row small"><input type="checkbox" checked={events.includes(id)} onChange={(e) => setEvents(e.target.checked ? [...events, id] : events.filter((x) => x !== id))} /> {label}</label>)}</fieldset>
    </EditDialog>
  );
}
