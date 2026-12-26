import { Activity, Gauge, KeyRound, Pencil, Play, Power, Radio, Timer, Trash2, Users } from 'lucide-react';
import { useState } from 'react';
import { SECTIONS } from '../data/resources';
import { useAccount } from '../lib/account';
import { bridge, call, enc, get, useAction, useApi } from '../lib/api';
import { useOpened } from '../lib/careful';
import { ANALYTICS, bits, figures, ms } from '../lib/data-metrics';
import { ago, dash, dateTime, num } from '../lib/format';
import { leave } from '../lib/leave';
import { course, finest, pct, pointNames, pointNote, rangeOf, type Range, type RangeId } from '../lib/ranges';
import { go } from '../lib/route';
import { addressesOf, connection, eventHelp, healthAdvice, hostOf, isError, LIVE_NAMES, liveBody, liveDraft, liveProblem, liveState, nameOf, unique, withoutKeys, type LiveDraft, type LiveInput, type LiveView, type Way } from '../lib/stream';
import { RangePicker, useRange } from '../ui/figures';
import { ask, Async, Badge, Button, Card, CopyButton, Empty, Field, Page, Segmented, Tabs } from '../ui/kit';
import { ResourceCard } from '../ui/resource';
import { Trend, Trends } from '../ui/trend';
import { confirmWord, EditDialog, Line, More, SecretButton, Setting, Toggle, useSecret } from './media-parts';
import type { ItemProps } from './registry';
import { Remarks } from './stores';
import { LIVE, PAGE, STREAM, useVideos, VideoRows } from './stream';
import { viewersIn } from './stream-analytics';
import { Share } from './stream-video';

type Tab = 'overview' | 'health' | 'recordings' | 'outputs' | 'settings';
const TABS: [Tab, string][] = [['overview', 'Overview'], ['health', 'Health'], ['recordings', 'Recordings'], ['outputs', 'Outputs'], ['settings', 'Settings']];
const DEF = SECTIONS.stream.find((d) => d.id === LIVE)!;
interface Props { input: LiveView; path: string }

export function LivePage({ id, tab: at }: ItemProps) {
  const account = useAccount(), path = `/accounts/${account.id}/stream/live_inputs/${enc(id)}`, key = ['stream-live', account.id, id];
  const query = useApi(key, async () => withoutKeys(await get<LiveInput>(path)), { poll: 15_000 });
  const input = query.data, tab = TABS.find(([t]) => t === at)?.[0] ?? 'overview', now = input && liveState(input), [range, setRange] = useRange('live', '1h'), host = input && hostOf(input);
  return (
    <Page
      title={input ? nameOf(input) : '\u00a0'} back={{ label: 'Live inputs', onClick: () => go(PAGE, LIVE) }} part={TABS.find(([t]) => t === at)?.[1]}
      sub={now && <span className="row"><Badge status={LIVE_NAMES[now.state][0]} label={LIVE_NAMES[now.state][1]} /><span className="row" style={{ gap: 2 }}><span className="mono">{id}</span> <CopyButton text={id} label="Copy ID" /></span></span>}
      actions={tab === 'health' ? <RangePicker value={range} onChange={setRange} options={['1h', '24h', '7d']} /> : host && input.recording?.mode === 'automatic' && !input.recording.requireSignedURLs && <Button kind="primary" onClick={() => bridge.openExternal(addressesOf(host, id).watch)}><Play size={14} /> Watch in the browser</Button>}
    >
      <Tabs value={tab} onChange={(t) => go(PAGE, LIVE, id, t)} tabs={TABS} />
      {tab === 'health' ? <Health id={id} range={range} /> : tab === 'recordings' ? <Recordings id={id} on={input?.recording?.mode === 'automatic'} /> : tab === 'outputs' ? <ResourceCard def={DEF.child!({ uid: id })} parent={{ uid: id }} /> : (
        <Async query={query} bare needs={STREAM} rows={8}>{(i) => (tab === 'settings' ? <Settings input={i} path={path} /> : <Overview input={i} path={path} />)}</Async>
      )}
    </Page>
  );
}

/* ---------- Overview ---------- */

function Overview({ input: i, path }: Props) {
  const now = liveState(i), host = hostOf(i), recorded = i.recording?.mode === 'automatic', settings = (text: string) => <button type="button" className="link go" onClick={() => go(PAGE, LIVE, i.uid, 'settings')}>{text}</button>;
  return (
    <div className="stack">
      <section className="card md-state" data-state={now.state}>
        <span className="md-lamp" aria-hidden><Radio size={20} /></span>
        <div className="grow"><h2>{LIVE_NAMES[now.state][1]}</h2><p className="muted">{now.text}{now.since && ` Since ${dateTime(now.since)}.`}{now.protocol && ` It uses ${now.protocol}.`}</p></div>
        <Button onClick={() => go(PAGE, LIVE, i.uid, now.state === 'off' ? 'settings' : 'health')}>{now.state === 'off' ? <><Power size={14} /> Turn on</> : <><Activity size={14} /> Look at its health</>}</Button>
      </section>
      <Connect input={i} path={path} />
      {!recorded ? <div className="note-box"><Radio size={16} /><div>What you send is only passed on to the outputs. It cannot be watched in the player, and it is not recorded. You can change this under {settings('Settings')}.</div></div>
        : host && <>{i.recording?.requireSignedURLs && <div className="note-box"><KeyRound size={16} /><div>This stream is private. In the addresses below, a signed token has to stand in place of the ID.</div></div>}<Share host={host} id={i.uid} live /></>}
    </div>
  );
}

const WAYS: [Way, string][] = [['rtmps', 'RTMPS'], ['srt', 'SRT'], ['webrtc', 'WebRTC']];
const ABOUT: Record<Way, string> = { rtmps: 'For OBS and most other programs. Choose “Custom” as the service and enter both.', srt: 'For encoders that can use SRT as the caller. It copes better with a weak connection.', webrtc: 'For sending right out of a browser, or with a program that can use WHIP. The address is the key.' };

function Connect({ input, path }: Props) {
  const [way, setWay] = useState<Way>('rtmps'), secret = useSecret(() => get<LiveInput>(path), STREAM), what = way === 'webrtc' ? 'address' : 'key';
  const server = way === 'rtmps' ? input.servers.rtmps : way === 'srt' ? input.servers.srt : undefined, labels = way === 'rtmps' ? ['Stream key'] : way === 'srt' ? ['Stream ID', 'Passphrase'] : ['Address for WHIP'];
  return (
    <Card title="Connect your encoder" actions={<><Segmented label="Way to connect" value={way} onChange={setWay} options={WAYS} /><SecretButton of={nameOf(input)} what={what} busy={secret.busy} shown={!!secret.value} onShow={secret.show} onHide={secret.hide} /></>}>
      <p className="muted small md-text">{ABOUT[way]}</p>
      <div className="md-lines">
        {secret.value ? connection(secret.value, way).map(([label, value, hidden]) => <Line key={label} label={label} value={value} secret={hidden} />) : (
          <>
            {server && <Line label="Server" value={server} />}
            {labels.map((label) => <div className="md-line" key={label}><span className="muted">{label}</span><span className="faint">Hidden. Everybody who has it can send to this input.</span></div>)}
          </>
        )}
      </div>
    </Card>
  );
}

/* ---------- Health ---------- */

interface Sent { count: number; avg: { gopDuration: number; gopByteSize: number; uploadDurationRatio: number }; max: { gopDuration: number } }
interface Answer {
  sum: Sent[];
  slots: (Omit<Sent, 'max'> & { dimensions: { slot: string } })[];
  seen: { uniq: { viewers: number }; avg: { bufferStarvationDuration: number } }[];
  viewers: { uniq: { viewers: number }; dimensions: { slot: string } }[];
  events: { datetime: string; eventCode: string; eventDescription: string; coloCode: string }[];
}
async function load(account: string, id: string, at: RangeId) {
  const range = rangeOf(at), { since, until, field } = range, only = 'inputId: $id, datetime_geq: $since, datetime_leq: $until';
  const data = await figures<Answer>(account, `query LiveHealth($account: string!, $id: string!, $since: Time!, $until: Time!) {
    viewer { accounts(filter: { accountTag: $account }) {
      sum: liveInputEventsAdaptiveGroups(limit: 1, filter: { ${only} }) { count avg { gopDuration gopByteSize uploadDurationRatio } max { gopDuration } }
      slots: liveInputEventsAdaptiveGroups(limit: 10000, filter: { ${only} }) { count avg { gopDuration gopByteSize uploadDurationRatio } dimensions { slot: ${field} } }
      seen: streamCMCDAdaptiveGroups(limit: 1, filter: { ${only} }) { uniq { viewers } avg { bufferStarvationDuration } }
      viewers: streamCMCDAdaptiveGroups(limit: 10000, filter: { ${only} }) { uniq { viewers } dimensions { slot: ${field} } }
      events: liveInputEventsAdaptive(limit: 100, filter: { ${only} }, orderBy: [datetime_DESC]) { datetime eventCode eventDescription coloCode }
    } }
  }`, { id, since, until });
  return { range, sum: [], slots: [], seen: [], viewers: [], events: [], ...data } as Answer & { range: Range };
}
/** From the size and length of the pieces between two keyframes, as Cloudflare's guide does it. */
const rateOf = ({ gopByteSize, gopDuration }: { gopByteSize: number; gopDuration: number }) => (gopDuration > 0 ? (8000 * gopByteSize) / gopDuration : undefined);
const seconds = (n: number | null | undefined) => (n === null || n === undefined ? dash : `${num(n / 1000)} s`);

function Health({ id, range: at }: { id: string; range: RangeId }) {
  const account = useAccount(), query = useApi(['stream-live-health', account.id, id, at], () => load(account.id, id, at), { keep: true, poll: at === '1h' ? 30_000 : undefined });
  return (
    <Async query={query} bare needs={ANALYTICS} rows={8}>
      {({ range, sum: [all], slots, seen: [seen], viewers, events }) => {
        const points = pointNames(range), each = finest(range), names = pointNames(each), slotOf = (g: { dimensions: { slot: string } }) => g.dimensions.slot, sent = !!all?.count, mean = (of: (g: Answer['slots'][number]) => number | undefined) => course(each, slots, slotOf, of, 'last');
        const advice = sent ? healthAdvice({ count: all.count, gop: all.avg.gopDuration, longest: all.max.gopDuration, ratio: all.avg.uploadDurationRatio, rate: rateOf(all.avg) }) : [];
        return (
          <div className="stack">
            {!sent ? <Card><Empty title="Nothing was sent in this period">While an encoder sends to this input, you see here whether the broadcast is healthy.</Empty></Card> : (
              <>
                {advice.length > 0 ? <div className="note-box md-warn"><Gauge size={16} /><div className="stack tight">{advice.map((a) => <p key={a}>{a}</p>)}</div></div> : <div className="note-box md-good"><Gauge size={16} /><div>This broadcast looks healthy: the keyframes come at a good pace and the upload keeps up.</div></div>}
                <Trends>
                  <Trend title="Bitrate" icon={Gauge} value={bits(rateOf(all.avg))} note="Cloudflare asks for 2 to 14 Mbit/s" format={bits} points={names} lines={[{ name: 'Bitrate', values: mean((g) => rateOf(g.avg)) }]} />
                  <Trend title="Time between keyframes" icon={Timer} value={seconds(all.avg.gopDuration)} note="A flat line at 4 seconds is best. 2 to 8 seconds are fine" format={seconds} points={names} lines={[{ name: 'Time between keyframes', values: mean((g) => g.avg.gopDuration) }]} />
                  <Trend title="Upload time" icon={Activity} value={pct(all.avg.uploadDurationRatio * 100)} note="Of the time that the video lasts. Above 100% viewers have to wait" format={pct} points={names} lines={[{ name: 'Upload time', values: mean((g) => g.avg.uploadDurationRatio * 100), color: 'var(--series-2)' }]} />
                  <Trend title="Viewers" icon={Users} value={num(seen?.uniq.viewers ?? 0)} note={seen ? `Sessions in the player. They waited ${ms(seen.avg.bufferStarvationDuration)} on average` : 'No player reported to Cloudflare'} points={points} lines={[{ name: 'Viewers', values: viewersIn(range, viewers) }]} />
                </Trends>
              </>
            )}
            <Card title="What happened">
              {!events.length ? <Empty title="No messages in this period">Cloudflare writes down here when an encoder connects or leaves, and what went wrong.</Empty> : (
                <div className="table-wrap">
                  <table>
                    <thead><tr><th>Time</th><th>Message</th><th>Data center</th></tr></thead>
                    <tbody>{events.map((e, n) => <tr key={`${e.datetime}-${n}`}><td title={dateTime(e.datetime)}>{ago(e.datetime)}</td><td className="md-event">{isError(e.eventCode) && <Badge status="error" label="Problem" />} {e.eventDescription || e.eventCode}{eventHelp(e.eventCode) && <div className="small muted">{eventHelp(e.eventCode)}</div>}</td><td>{e.coloCode || dash}</td></tr>)}</tbody>
                  </table>
                </div>
              )}
            </Card>
            <Remarks>{pointNote(range, true)} These are samples, and some seconds late.</Remarks>
          </div>
        );
      }}
    </Async>
  );
}

/* ---------- Recordings ---------- */

function Recordings({ id, on }: { id: string; on: boolean }) {
  const query = useVideos({ words: '', state: '', input: id }), videos = unique((query.data ?? []).map((p) => p.videos));
  return (
    <Card title="Recordings">
      <Async query={query} needs={STREAM} rows={5}>
        {() => !videos.length ? <Empty title="No recordings yet" action={!on && <Button onClick={() => go(PAGE, LIVE, id, 'settings')}>Open settings</Button>}>{on ? 'Every broadcast to this input becomes a video. It is here about a minute after the end.' : 'Recording is switched off for this input.'}</Empty>
          : <><VideoRows videos={videos} /><More query={query} shown={videos.length} total={query.data?.[0]?.total} what="recordings" /></>}
      </Async>
    </Card>
  );
}

/* ---------- Settings ---------- */

type Part = 'name' | 'recording' | 'access' | null;

function Settings({ input: i, path }: Props) {
  const account = useAccount(), [open, setOpen] = useState<Part>(null), close = () => setOpen(null), name = nameOf(i);
  const list = ['resource', `/accounts/${account.id}/stream/live_inputs`], refresh = [['stream-live', account.id, i.uid], list], off = i.enabled === false, r = i.recording ?? {}, live = liveState(i).state === 'live';
  const turn = useAction((to: string) => call({ method: 'POST', path: `${path}/${to}` }), { success: (to) => (to === 'enable' ? 'Encoders can connect again' : 'Switched off'), refresh, needs: STREAM });
  const rotate = useAction(() => call({ method: 'POST', path: `${path}/rotate_keys` }).then(() => {}), { success: 'New keys made. Look at them under Overview', refresh, needs: STREAM, onDone: () => go(PAGE, LIVE, i.uid) });
  const remove = useAction(() => call({ method: 'DELETE', path }), { success: 'Live input deleted', refresh: [list], needs: STREAM, onDone: () => leave([PAGE, LIVE, i.uid], PAGE, LIVE) });
  const change = (part: Part, label: string) => <Button onClick={() => setOpen(part)}><Pencil size={14} /> {label}</Button>, edit = { input: i, path, refresh, onClose: close };
  return (
    <div className="stack">
      <Card>
        <Setting title="Name" action={change('name', 'Rename')}>{name}</Setting>
        <Setting title="Watching and recording" action={change('recording', 'Change recording')}>{r.mode === 'automatic' ? <>Every broadcast can be watched and is recorded. {i.deleteRecordingAfterDays ? `Recordings are deleted after ${num(i.deleteRecordingAfterDays)} days.` : 'Recordings stay until you delete them.'}{i.preferLowLatency && ' With low latency.'}</> : 'Off. Broadcasts are only passed on to the outputs.'}</Setting>
        <Setting title="Who can watch" action={change('access', 'Change access')}>{r.requireSignedURLs ? 'Only people with a signed link.' : 'Everybody who knows the address.'} {r.allowedOrigins?.length ? `Only on ${r.allowedOrigins.join(', ')}.` : 'On every website.'}{r.hideLiveViewerCount && ' The number of viewers is hidden.'}</Setting>
      </Card>
      <Card>
        <Setting title="New keys" action={<Button busy={rotate.isPending} onClick={async () => { if (await ask({ title: `Make new keys for ${name}?`, body: <>The keys for RTMPS, SRT and WebRTC stop working at once, and a broadcast that is running now ends. Enter the new ones in your encoder. {live && <b>This input is live at the moment.</b>}</>, action: 'Make new keys', typeToConfirm: live ? 'end broadcast' : undefined })) rotate.mutate(); }}><KeyRound size={14} /> Make new keys</Button>}>If somebody else has seen a key. {i.keysRotatedAt ? `The last ones were made ${ago(i.keysRotatedAt)}.` : 'The keys are still the first ones.'}</Setting>
        <Setting title={off ? 'Switched off' : 'Switched on'} action={<Button busy={turn.isPending} onClick={async () => { if (off || (await ask({ title: `Switch off ${name}?`, body: <>Encoders can no longer connect until you switch it on again, and a running broadcast ends. {live && <b>This input is live at the moment.</b>}</>, action: 'Switch off' }))) turn.mutate(off ? 'enable' : 'disable'); }}><Power size={14} /> {off ? 'Switch on' : 'Switch off'}</Button>}>{off ? 'Encoders cannot connect to this input.' : 'Encoders can connect and send.'}</Setting>
        <Setting title="Delete this live input" action={<Button kind="danger" busy={remove.isPending} onClick={async () => { if (await ask({ title: `Delete ${name}?`, body: 'Its keys and addresses stop working for good, and websites that show it stay empty. Recordings are kept.', action: 'Delete live input', typeToConfirm: confirmWord(name) })) remove.mutate(); }}><Trash2 size={14} /> Delete live input</Button>}>Recordings are kept.</Setting>
      </Card>
      <p className="small muted">Created {ago(i.created)}{i.modified && `, changed ${ago(i.modified)}`}.</p>
      {open && <LiveDialog key={open} part={open} {...edit} />}
    </div>
  );
}

const TITLES = { name: ['Rename live input', 'Rename', 'Name saved'], recording: ['Watching and recording', 'Save recording', 'Recording saved'], access: ['Who can watch', 'Save access', 'Access saved'] } as const;

function LiveDialog({ part, input: given, path, refresh, onClose }: Props & { part: 'name' | 'recording' | 'access'; refresh: unknown[][]; onClose: () => void }) {
  const input = useOpened(given), [d, setDraft] = useState(() => liveDraft(input)), set = (change: Partial<LiveDraft>) => setDraft((old) => ({ ...old, ...change })), [title, action, success] = TITLES[part];
  return (
    <EditDialog
      title={title} action={action} needs={STREAM} success={success} refresh={refresh} onClose={onClose} problem={() => liveProblem(d)} body={() => (liveBody(input, d) ? d : null)}
      sure={part === 'recording' && !d.record && input.recording?.mode === 'automatic' ? () => ask({ title: 'Stop watching and recording?', body: 'From the next broadcast on, nobody can watch this input in the player, and nothing is recorded. The outputs still get it.', action: 'Switch off' }) : undefined}
      save={async (draft) => {
        // Cloudflare replaces all settings of the input, so they are read again right before.
        const now = withoutKeys(await get<LiveInput>(path));
        if (JSON.stringify(liveDraft(now)) !== JSON.stringify(liveDraft(input))) throw new Error('This live input was changed elsewhere after you opened it, so nothing was saved. Close this window and open it again, so that the other change is not lost.');
        await call({ method: 'PUT', path, body: liveBody(now, draft) });
      }}
    >
      {part === 'name' && <Field label="Name"><input value={d.name} onChange={(e) => set({ name: e.target.value })} /></Field>}
      {part === 'recording' && (
        <>
          <Toggle label="Watch and record" text="Broadcasts play in the player, and each one becomes a video that counts as stored minutes." checked={d.record} onChange={(record) => set(record ? { record } : { record, lowLatency: false })} />
          {d.record && <Toggle label="Low latency" text="Viewers are only a few seconds behind. Not every player can use it, and Cloudflare still calls it beta." checked={d.lowLatency} onChange={(lowLatency) => set({ lowLatency })} />}
          <div className="cols">
            <Field label="Delete recordings after (days)" hint="30 to 1096. Empty keeps them."><input inputMode="numeric" value={d.days} onChange={(e) => set({ days: e.target.value })} /></Field>
            <Field label="Wait for a lost encoder (seconds)" hint="If it is back within this time, the broadcast goes on in the same video. 0 is best for most."><input inputMode="numeric" value={d.timeout} onChange={(e) => set({ timeout: e.target.value })} /></Field>
          </div>
          <p className="muted small">Changes count from the next broadcast on.</p>
        </>
      )}
      {part === 'access' && (
        <>
          <Toggle label="Private" text="Only signed links play the stream and its new recordings." checked={d.isPrivate} onChange={(isPrivate) => set({ isPrivate })} />
          <Field label="Websites that may show it (optional)" hint="One per line, such as example.com or *.example.com. Leave it empty to allow every website."><textarea rows={3} value={d.origins} spellCheck={false} onChange={(e) => set({ origins: e.target.value })} /></Field>
          <Toggle label="Hide the number of viewers" text="The player does not show how many people are watching." checked={d.hideCount} onChange={(hideCount) => set({ hideCount })} />
        </>
      )}
    </EditDialog>
  );
}
