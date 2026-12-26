import { ExternalLink, Hourglass, Pencil, Trash2, UserPlus, Users } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { ZONE } from '../data/resources';
import { bridge, call, enc, get, graphql, useAction, useApi } from '../lib/api';
import { patch } from '../lib/careful';
import { stretch } from '../lib/compute-figures';
import { measured } from '../lib/data-metrics';
import { ago, dash, dateTime, num } from '../lib/format';
import { leave } from '../lib/leave';
import { course, finest, pointNames, pointNote, rangeOf, type RangeId } from '../lib/ranges';
import type { Resource } from '../lib/resource';
import { go } from '../lib/route';
import type { Zone } from '../lib/types';
import { languageName, languages, limitsEffect, limitsProblem, methodName, METHODS, readRoutes, roomState, showRoutes, type Room, type RoomStatus } from '../lib/waiting-rooms';
import { Figures, RangePicker, Tile, useRange } from '../ui/figures';
import { ask, Async, Badge, Button, Card, Empty, Field, FormError, Page, Switch, Tabs } from '../ui/kit';
import { ResourceCard, useResource, type MoreColumn } from '../ui/resource';
import { Choices } from '../ui/steps';
import { Trend, Trends } from '../ui/trend';
import { isRefused } from './balancing-parts';
import { ChangeDialog } from './compute-forms';
import { Remarks } from './stores';
import { Events } from './waiting-events';
import type { ZoneItemProps } from './zone-items';
import { Toggle } from './zone-ssl';
import './balancing.css';

const ROOMS = ZONE.balancing[2];
const NEEDS = 'Waiting Rooms', RANGES: RangeId[] = ['1h', '24h', '7d', '30d'], ADVANCED = 'Needs the extra Waiting Room Advanced of the Enterprise plan.';
type Tab = 'metrics' | 'events' | 'exceptions' | 'settings';
const TABS: [Tab, string][] = [['metrics', 'Metrics'], ['events', 'Events'], ['exceptions', 'Exceptions'], ['settings', 'Settings']];
export const roomPath = (zone: Zone, id: string) => `/zones/${zone.id}/waiting_rooms/${enc(id)}`;

const useStatus = (zone: string, room: Pick<Room, 'id' | 'suspended'>, poll?: number) => useApi(['room-status', zone, room.id], () => get<RoomStatus>(`/zones/${zone}/waiting_rooms/${enc(room.id)}/status`), { enabled: !!room.id && !room.suspended, poll });

export function RoomPage({ zone, id, tab: at }: ZoneItemProps) {
  const { query } = useResource(ROOMS, zone), room = query.data?.rows.find((r) => r.id === id) as Room | undefined, tab = TABS.find(([t]) => t === at)?.[0] ?? 'metrics', [range, setRange] = useRange('waiting-room'), list = () => go('zones', zone.id, 'balancing', ROOMS.id);
  const status = useStatus(zone.id, room ?? { id: '' }, 15_000).data, state = room && roomState(room, status);
  return (
    <Page
      title={room?.name ?? (query.data ? id : undefined)} back={{ label: `Waiting rooms of ${zone.name}`, onClick: list }} part={TABS.find(([t]) => t === at)?.[1]}
      sub={room && state && <span className="row"><Badge status={state[0]} label={state[1]} /><span className="truncate mono">{room.host}{room.path}</span></span>}
      actions={room && (tab === 'metrics' ? <RangePicker value={range} onChange={setRange} options={RANGES} /> : <Button onClick={() => bridge.openExternal(`https://${room.host}${room.path ?? '/'}`)}><ExternalLink size={14} /> Open the page</Button>)}
    >
      <Tabs tabs={TABS} value={tab} onChange={(t) => go('zones', zone.id, 'balancing', ROOMS.id, id, t)} />
      <Async query={query} bare needs={NEEDS}>
        {() => !room ? <Card><Empty title="This waiting room no longer exists" action={<Button onClick={list}>Show all waiting rooms</Button>}>It may have been deleted since the list was loaded.</Empty></Card>
          : tab === 'events' ? <Events zone={zone} room={room} /> : tab === 'exceptions' ? <ResourceCard def={exceptions(room.id)} zone={zone} /> : tab === 'settings' ? <Settings zone={zone} room={room} status={status} />
          : <div className="stack"><Now zone={zone} room={room} /><Metrics zone={zone} room={room} range={range} /></div>}
      </Async>
    </Page>
  );
}

const exceptions = (room: string): Resource => ({
  id: 'exceptions', title: 'Exceptions', noun: 'exception', about: 'Requests that match an exception never wait, such as your own office or a payment service that calls you back. Exceptions need the extra Waiting Room Advanced of the Enterprise plan.', path: `waiting_rooms/${enc(room)}/rules`, scope: 'zone', paging: 'none', key: 'id', name: 'description', needs: NEEDS,
  columns: [{ label: 'Name', path: 'description', or: 'expression' }, { label: 'Requests that never wait', path: 'expression', as: 'mono' }, { label: 'Changed', path: 'last_updated', as: 'date' }],
  fields: [{ path: 'description', label: 'Name', placeholder: 'Our office' }, { path: 'expression', label: 'Requests that never wait', type: 'area', placeholder: 'ip.src in {203.0.113.0/24}', hint: 'An expression in Cloudflare’s Rules language.' }],
  create: { fixed: { action: 'bypass_waiting_room', enabled: true } }, edit: { keep: ['action', 'description', 'enabled', 'expression'] }, toggle: { path: 'enabled', label: 'On', on: true, off: false }, remove: { warning: 'These requests have to wait like all others.' },
});

/* ---------- Metrics ---------- */

function Now({ zone, room }: { zone: Zone; room: Room }) {
  const query = useStatus(zone.id, room);
  if (room.suspended) return <div className="note-box"><div>This waiting room is off, so everybody gets in at once and nobody is counted.</div></div>;
  return (
    <Figures query={query} what="who waits now" needs={`${NEEDS} Read`}>
      {(s) => (
        <div className="tiles">
          <Tile label="On the site now" value={num(s.estimated_total_active_users)} note={`Up to ${num(room.total_active_users)} at once`} />
          <Tile label="Waiting now" value={num(s.estimated_queued_users)} note={room.queue_all ? 'Everybody waits, because nobody is let in' : s.status === 'event_prequeueing' ? 'They line up for the event' : s.estimated_queued_users ? 'In the waiting room' : 'Everybody gets in at once'} />
          <Tile label="Longest wait" value={s.estimated_queued_users && !room.queue_all ? stretch((s.max_estimated_time_minutes ?? 0) * 60_000) : dash} note="Estimated for who comes now" />
        </div>
      )}
    </Figures>
  );
}

interface Group {
  max: { totalActiveUsers: number; totalQueuedUsers: number; totalActiveUsersConfig: number };
  avg: { newUsersPerMinute: number; newUsersPerMinuteConfig: number };
  avgWeighted: { totalTimeWaitedP50: number; totalTimeWaitedP95: number; timeOnOriginP50: number };
  dimensions: { time: string };
}
async function load(zone: string, id: string, at: RangeId) {
  const range = rangeOf(at), filter = 'filter: { waitingRoomId: $id, datetime_geq: $since, datetime_leq: $until }', fields = 'max { totalActiveUsers totalQueuedUsers totalActiveUsersConfig } avg { newUsersPerMinute newUsersPerMinuteConfig } avgWeighted { totalTimeWaitedP50 totalTimeWaitedP95 timeOnOriginP50 }';
  const data = await graphql<{ viewer: { zones: { slots: Group[]; whole: Omit<Group, 'dimensions'>[] }[] } }>(`query RoomMetrics($zone: string!, $id: string!, $since: Time!, $until: Time!) {
    viewer { zones(filter: { zoneTag: $zone }) {
      slots: waitingRoomAnalyticsAdaptiveGroups(limit: 5000, ${filter}, orderBy: [${range.field}_ASC]) { ${fields} dimensions { time: ${range.field} } }
      whole: waitingRoomAnalyticsAdaptiveGroups(limit: 1, ${filter}) { ${fields} }
    } }
  }`, { zone, id, since: range.since, until: range.until });
  const found = data.viewer.zones[0];
  return { range, slots: found?.slots ?? [], whole: found?.whole?.[0] };
}
const wait = (seconds: number | null | undefined) => (measured(seconds) === null ? dash : stretch(seconds! * 1000));

function Metrics({ zone, room, range: id }: { zone: Zone; room: Room; range: RangeId }) {
  const query = useApi(['room-metrics', zone.id, room.id, id], () => load(zone.id, room.id, id), { keep: true });
  if (!query.data && isRefused(query.error)) return <Card><Empty title="No figures for this plan">Cloudflare counts visitors of waiting rooms on the Business plan and higher. If the domain has such a plan, add the permission “Analytics Read” to your API token.</Empty></Card>;
  return (
    <Async query={query} bare needs="Analytics Read" rows={8}>
      {({ range, slots, whole }) => {
        if (!whole || !slots.length) return <Card><Empty title="No visitors in this period">Nobody came to {room.host}{room.path}, or the waiting room was off.</Empty></Card>;
        const points = pointNames(range), each = finest(range), names = pointNames(each), timeOf = (g: Group) => g.dimensions.time, most = (value: (g: Group) => number) => course(range, slots, timeOf, (g) => measured(value(g)), 'max'), line = (value: (g: Group) => number) => course(each, slots, timeOf, (g) => measured(value(g)), 'last'), minutes = (values: (number | null)[]) => values.map((v) => v && v * 1000), limit = 'var(--rest-mark)';
        return (
          <div className="stack zf-four">
            <Trends>
              <Trend title="Visitors on the site" icon={Users} value={num(measured(whole.max.totalActiveUsers))} note="Most at the same time" points={points} lines={[{ name: 'On the site', values: most((g) => g.max.totalActiveUsers) }, { name: 'Limit', values: most((g) => g.max.totalActiveUsersConfig), color: limit }]} />
              <Trend title="Waiting" icon={Hourglass} value={num(measured(whole.max.totalQueuedUsers))} note={measured(whole.max.totalQueuedUsers) ? 'Most at the same time' : 'Nobody had to wait'} bars points={points} lines={[{ name: 'Waiting', values: most((g) => g.max.totalQueuedUsers), color: 'var(--series-2)' }]} />
              <Trend title="New visitors per minute" icon={UserPlus} value={num(measured(whole.avg.newUsersPerMinute))} note="On average" points={names} lines={[{ name: 'New per minute', values: line((g) => g.avg.newUsersPerMinute) }, { name: 'Limit', values: line((g) => g.avg.newUsersPerMinuteConfig), color: limit }]} />
              <Trend title="Time in the queue" icon={Hourglass} value={wait(whole.avgWeighted.totalTimeWaitedP50)} note={measured(whole.avgWeighted.totalTimeWaitedP50) ? `Typical, for those who got in. The longest 5% waited ${wait(whole.avgWeighted.totalTimeWaitedP95)} or more` : 'Nobody had to wait'} format={stretch} points={names} lines={[{ name: 'Typical', values: minutes(line((g) => g.avgWeighted.totalTimeWaitedP50)) }, { name: 'Longest 5%', values: minutes(line((g) => g.avgWeighted.totalTimeWaitedP95)) }]} />
            </Trends>
            <Remarks>{pointNote(range, true)} A visitor typically stayed {wait(whole.avgWeighted.timeOnOriginP50)} on these pages. The figures are estimates, and Cloudflare keeps them for 30 days.</Remarks>
          </div>
        );
      }}
    </Async>
  );
}

/* ---------- Settings ---------- */

type Part = 'limits' | 'order' | 'place' | 'page' | 'answer';
function Settings({ zone, room, status }: { zone: Zone; room: Room; status?: RoomStatus }) {
  const { key } = useResource(ROOMS, zone), path = roomPath(zone, room.id), refresh = [key, ['room-status', zone.id, room.id]], [open, setOpen] = useState<{ part: Part; was: Room }>();
  const change = useAction(({ next }: { next: Partial<Room>; done: string }) => patch(path, room, next, 'waiting room'), { success: (v) => v.done, refresh, needs: NEEDS });
  const remove = useAction(() => call({ method: 'DELETE', path }), { success: 'Waiting room deleted', refresh: [key], needs: NEEDS, onDone: () => leave(['zones', zone.id, 'balancing', ROOMS.id, room.id], 'zones', zone.id, 'balancing', ROOMS.id) });
  const row = (title: string, text: string, part: Part, label: string) => <div className="setting"><div className="grow"><h3>{title}</h3><p className="break">{text}</p></div><Button onClick={() => setOpen({ part, was: room })}><Pencil size={14} /> {label}</Button></div>;
  // A form belongs to the room as it was when it opened.
  const waiting = status?.estimated_queued_users ?? 0, was = open?.was ?? room, form = { zone, room: was, status, save: (next: Partial<Room>) => patch(path, was, next, 'waiting room'), refresh, onClose: () => setOpen(undefined) }, routes = room.additional_routes ?? [];
  return (
    <div className="stack">
      <Card>
        <div className="setting"><div className="grow"><h3>Use this waiting room</h3><p>{room.suspended ? 'Off. Everybody gets in at once.' : 'Visitors wait here when too many come at once.'}</p></div>
          <Switch label="Use this waiting room" checked={!room.suspended} disabled={change.isPending} onChange={async (on) => { if (on || (await ask({ title: `Turn off the waiting room ${room.name}?`, body: `Everybody who waits is let in at once${waiting ? `, which are about ${num(waiting)} visitors now` : ''}. Check that your server can take them.`, action: 'Turn off waiting room' }))) change.mutate({ next: { suspended: !on }, done: on ? 'Waiting room turned on' : 'Waiting room turned off' }); }} />
        </div>
        <div className="setting"><div className="grow"><h3>Let nobody in</h3><p>Every new visitor sees the waiting room, whatever the limits say. Visitors who are on the site can stay until their session ends.</p></div>
          <Switch label="Let nobody in" checked={!!room.queue_all} disabled={change.isPending} onChange={async (on) => { if (await ask(on ? { title: `Let nobody into ${room.host}${room.path ?? '/'}?`, body: 'No new visitor gets in until you turn this off again. They see the waiting room without a time.', action: 'Let nobody in' } : { title: 'Let visitors in again?', body: `Those who wait get in up to the limits: ${num(room.new_users_per_minute)} per minute, and ${num(room.total_active_users)} at once.`, action: 'Let visitors in', safe: true })) change.mutate({ next: { queue_all: on }, done: on ? 'Nobody is let in now' : 'Visitors are let in again' }); }} />
        </div>
        {row('Limits', `${num(room.total_active_users)} visitors at once, and ${num(room.new_users_per_minute)} new ones per minute. Who leaves can come back within ${room.session_duration ?? 5} ${room.session_duration === 1 ? 'minute' : 'minutes'} without waiting.`, 'limits', 'Change limits')}
        {row('Who gets in first', `${methodName(room.queueing_method)}. ${METHODS.find(([m]) => m === (room.queueing_method || 'fifo'))?.[2] ?? ''}`, 'order', 'Change order')}
        {row('Pages', [`${room.host}${room.path ?? '/'} and everything below`, ...routes.map((r) => `${r.host}${r.path ?? '/'}`)].join(', '), 'place', 'Change pages')}
        {row('What visitors see', room.custom_page_html ? 'A page of your own.' : `The page of Cloudflare, in ${languageName(room.default_template_language)}.`, 'page', 'Change page')}
        {row('Answer for programs', `Status ${room.queueing_status_code ?? 200}${room.json_response_enabled ? ', and JSON for apps that ask for it' : ''}.`, 'answer', 'Change answer')}
        <div className="setting"><div className="grow"><h3>End the visit after its time</h3><p>Everybody has to wait again after {room.session_duration ?? 5} minutes, also while they are active. Otherwise their time starts anew with each click. {ADVANCED}</p></div><Switch label="End the visit after its time" checked={!!room.disable_session_renewal} disabled={change.isPending} onChange={async (on) => { if (!on || (await ask({ title: 'End each visit after its time?', body: `Visitors who are in the middle of something, such as a payment, are sent back to the waiting room after ${room.session_duration ?? 5} minutes.`, action: 'End visits' }))) change.mutate({ next: { disable_session_renewal: on }, done: 'Waiting room saved' }); }} /></div>
      </Card>
      <Card>
        <div className="setting"><div className="grow"><h3>Delete this waiting room</h3><p>Its settings and events are deleted. Everybody who waits is let in at once.</p></div><Button kind="danger" busy={remove.isPending} onClick={async () => { if (await ask({ title: `Delete the waiting room ${room.name}?`, body: `Everybody who waits is let in at once${waiting ? `, which are about ${num(waiting)} visitors now` : ''}. Its planned events are deleted too.`, action: 'Delete waiting room', typeToConfirm: room.name.length <= 40 ? room.name : 'delete' })) remove.mutate(); }}><Trash2 size={14} /> Delete waiting room</Button></div>
      </Card>
      <p className="small muted">{room.created_on && <>Created {ago(room.created_on)}</>}{room.modified_on && <>, changed <span title={dateTime(room.modified_on)}>{ago(room.modified_on)}</span></>}</p>
      {open?.part === 'limits' && <LimitsDialog {...form} />}
      {open?.part === 'order' && <OrderDialog {...form} />}
      {open?.part === 'place' && <PagesDialog {...form} />}
      {open?.part === 'page' && <LookDialog {...form} />}
      {open?.part === 'answer' && <AnswerDialog {...form} />}
    </div>
  );
}

interface FormProps { zone: Zone; room: Room; status?: RoomStatus; save: (change: Partial<Room>) => Promise<unknown>; refresh: unknown[][]; onClose: () => void }

function LimitsDialog({ room, status, save, refresh, onClose }: FormProps) {
  const [total, setTotal] = useState(String(room.total_active_users)), [perMinute, setPerMinute] = useState(String(room.new_users_per_minute)), [session, setSession] = useState(String(room.session_duration ?? 5));
  const change: Partial<Room> = { ...(Number(total) !== room.total_active_users && { total_active_users: Number(total) }), ...(Number(perMinute) !== room.new_users_per_minute && { new_users_per_minute: Number(perMinute) }), ...(Number(session) !== (room.session_duration ?? 5) && { session_duration: Number(session) }) };
  const sure = async () => { const effect = room.suspended ? null : limitsEffect(room, Number(total), Number(perMinute), status); return !effect || ask({ title: 'Change the limits?', body: effect, action: 'Save limits' }); };
  return (
    <ChangeDialog title="Limits" action="Save limits" success="Limits saved" needs={NEEDS} refresh={refresh} onClose={onClose} problem={() => limitsProblem(total, perMinute, session)} same={() => !Object.keys(change).length} sure={sure} send={() => save(change)}>
      <div className="mv-pair">
        <Field label="Visitors at once" hint="About three quarters of what your server can take."><input inputMode="numeric" value={total} onChange={(e) => setTotal(e.target.value)} /></Field>
        <Field label="New visitors per minute" hint="As many as you expect at most. The line starts above this."><input inputMode="numeric" value={perMinute} onChange={(e) => setPerMinute(e.target.value)} /></Field>
      </div>
      <Field label="Session, in minutes" hint="Who does nothing for this long gives the place to somebody else. From 1 to 30."><input inputMode="numeric" value={session} onChange={(e) => setSession(e.target.value)} /></Field>
      <p className="small muted">Cloudflare counts all over the world, so there can be a few more or fewer visitors than this.</p>
    </ChangeDialog>
  );
}

function OrderDialog({ room, status, save, refresh, onClose }: FormProps) {
  const now = room.queueing_method || 'fifo', [id, setId] = useState(now), waiting = status?.estimated_queued_users ?? 0;
  const sure = async () => (id === 'reject' ? ask({ title: `Let nobody into ${room.host}${room.path ?? '/'}?`, body: 'Every new visitor sees the page, and nobody gets in until you choose another order.', action: 'Let nobody in' }) : id === 'passthrough' && !room.suspended ? ask({ title: 'Let everybody in?', body: `Nobody waits any more${waiting ? `, so about ${num(waiting)} visitors get in at once` : ''}.`, action: 'Let everybody in' }) : true);
  return (
    <ChangeDialog wide title="Who gets in first" action="Save order" success="Order saved" needs={NEEDS} refresh={refresh} onClose={onClose} same={() => id === now} sure={sure} send={() => save({ queueing_method: id })}>
      <Choices label="When places are free" value={id} onChange={setId} options={METHODS} />
      <p className="small muted">Everything except “{METHODS[0][1]}” needs the extra Waiting Room Advanced of the Enterprise plan.</p>
    </ChangeDialog>
  );
}

function PagesDialog({ zone, room, save, refresh, onClose }: FormProps) {
  const start = { host: room.host, path: room.path ?? '/', more: showRoutes(room.additional_routes), suffix: room.cookie_suffix ?? '' }, [f, setForm] = useState(start), set = (c: Partial<typeof start>) => setForm((x) => ({ ...x, ...c })), routes = readRoutes(f.more);
  const problem = () => (![f.host.trim(), ...routes.map((r) => r.host)].every((h) => /^[\w.-]+\.[\w-]+$/.test(h)) ? 'Enter hostnames without https://, such as shop.example.com.' : !f.path.trim().startsWith('/') || /[?*]/.test(f.path) ? 'The path starts with a slash, and has no * and no ?.' : routes.length && !f.suffix.trim() ? 'With more than one page, the cookie needs a name of its own.' : null);
  const moved = f.host.trim() !== room.host || f.path.trim() !== (room.path ?? '/');
  return (
    <ChangeDialog title="Pages" action="Save pages" success="Pages saved" needs={NEEDS} refresh={refresh} onClose={onClose} problem={problem} same={() => JSON.stringify(f) === JSON.stringify(start)}
      sure={async () => !moved || room.suspended || ask({ title: `Move the waiting room to ${f.host.trim()}${f.path.trim()}?`, body: `${room.host}${room.path ?? '/'} is no longer protected, and everybody who waits there gets in at once.`, action: 'Save pages' })}
      send={() => save({ ...(f.host.trim() !== room.host && { host: f.host.trim() }), ...(f.path.trim() !== (room.path ?? '/') && { path: f.path.trim() }), ...(f.more !== start.more && { additional_routes: routes }), ...(f.suffix.trim() !== start.suffix && { cookie_suffix: f.suffix.trim() }) })}>
      <div className="mv-pair">
        <Field label="Hostname"><input className="mono" value={f.host} spellCheck={false} placeholder={`shop.${zone.name}`} onChange={(e) => set({ host: e.target.value })} /></Field>
        <Field label="Path" hint="Everything below it is covered too."><input className="mono" value={f.path} spellCheck={false} onChange={(e) => set({ path: e.target.value })} /></Field>
      </div>
      <Field label="More pages (optional)" hint={`One per line, such as shop.${zone.name}/checkout. ${ADVANCED}`}><textarea rows={2} value={f.more} spellCheck={false} onChange={(e) => set({ more: e.target.value })} /></Field>
      {(routes.length > 0 || f.suffix) && <Field label="End of the cookie’s name" hint="Cloudflare remembers with a cookie who waits. A new name lets everybody line up again."><input className="mono" value={f.suffix} spellCheck={false} placeholder="shop" onChange={(e) => set({ suffix: e.target.value })} /></Field>}
    </ChangeDialog>
  );
}

const TEMPLATE = `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><title>One moment</title></head>
<body>
  <h1>Many people are here right now</h1>
  {{#waitTimeKnown}}<p>You get in after about {{waitTimeFormatted}}.</p>{{/waitTimeKnown}}
  {{^waitTimeKnown}}<p>We let you in as soon as we can.</p>{{/waitTimeKnown}}
  <p>This page reloads by itself. Please keep it open.</p>
</body>
</html>`;

function LookDialog({ zone, room, save, refresh, onClose }: FormProps) {
  const [own, setOwn] = useState(!!room.custom_page_html), [html, setHtml] = useState(room.custom_page_html || TEMPLATE), [language, setLanguage] = useState(room.default_template_language || 'en-US');
  const look = useAction(async () => {
    const { result } = await call<{ preview_url?: string }>({ method: 'POST', path: `/zones/${zone.id}/waiting_rooms/preview`, body: { custom_html: html } });
    if (!result?.preview_url) throw new Error('Cloudflare did not return an address for the preview.');
    await bridge.openExternal(result.preview_url.replace(/^http:/, 'https:'));
  }, { needs: NEEDS, inline: true });
  const next = own ? html : '', change: Partial<Room> = { ...(next !== (room.custom_page_html ?? '') && { custom_page_html: next }), ...(!own && language !== (room.default_template_language || 'en-US') && { default_template_language: language }) };
  return (
    <ChangeDialog wide title="What visitors see" action="Save page" success="Page saved" needs={NEEDS} refresh={refresh} onClose={onClose} problem={() => (own && !html.trim() ? 'Enter the HTML of the page.' : null)} same={() => !Object.keys(change).length} sure={async () => own || !room.custom_page_html || ask({ title: 'Go back to the page of Cloudflare?', body: 'The HTML of your own page is deleted here. Copy it first if you may need it again.', action: 'Use the page of Cloudflare' })} send={() => save(change)}>
      <Choices label="Page" value={own ? 'own' : 'usual'} onChange={(v) => setOwn(v === 'own')} options={[['usual', 'The page of Cloudflare', 'Simple, in one of 39 languages'], ['own', 'A page of your own', ADVANCED]]} />
      {own ? (
        <div className="lb-html stack tight">
          <Field label="HTML" hint="{{waitTimeFormatted}} becomes the time to wait. What stands between {{#waitTimeKnown}} and {{/waitTimeKnown}} shows only if that is known."><textarea value={html} spellCheck={false} onChange={(e) => setHtml(e.target.value)} /></Field>
          <div className="row"><Button busy={look.isPending} disabled={!html.trim()} onClick={() => look.mutate()}>{!look.isPending && <ExternalLink size={14} />} See it in the browser</Button><span className="small muted">Cloudflare shows it under a public address for a while.</span></div>
          <FormError error={look.error} />
        </div>
      ) : <Field label="Language"><select value={language} onChange={(e) => setLanguage(e.target.value)}>{languages().map(([id, name]) => <option key={id} value={id}>{name}</option>)}</select></Field>}
    </ChangeDialog>
  );
}

function AnswerDialog({ room, save, refresh, onClose }: FormProps) {
  const [status, setStatus] = useState(String(room.queueing_status_code ?? 200)), [json, setJson] = useState(!!room.json_response_enabled);
  return (
    <ChangeDialog title="Answer for programs" action="Save answer" success="Answer saved" needs={NEEDS} refresh={refresh} onClose={onClose} same={() => Number(status) === (room.queueing_status_code ?? 200) && json === !!room.json_response_enabled} send={() => save({ ...(Number(status) !== (room.queueing_status_code ?? 200) && { queueing_status_code: Number(status) }), ...(json !== !!room.json_response_enabled && { json_response_enabled: json }) })}>
      <Field label="Status code while waiting" hint="Browsers show the page with each of them. Programs and search engines understand 429 as “come back later”."><select value={status} onChange={(e) => setStatus(e.target.value)}><option value="200">200, all is well</option><option value="202">202, accepted for later</option><option value="429">429, too many requests</option></select></Field>
      <Toggle label="JSON for apps" hint={`Requests that ask for JSON get the place in the line as data instead of the page. ${ADVANCED}`} checked={json} onChange={setJson} />
    </ChangeDialog>
  );
}

/* ---------- The list ---------- */

export const roomColumns = (zone: Zone): MoreColumn[] => {
  const cell = (show: (s: RoomStatus, room: Room) => ReactNode) => function Cell({ row }: { row: object }) { const room = row as Room, { data } = useStatus(zone.id, room); return <>{room.suspended ? <Badge status="off" /> : data ? show(data, room) : <span className="faint">{dash}</span>}</>; };
  return [{ label: 'Now', text: true, cell: cell((s, room) => { const [status, label] = roomState(room, s); return <Badge status={status} label={label} />; }) }, { label: 'Waiting', cell: ({ row }) => { const { data } = useStatus(zone.id, row as Room); return <>{data ? num(data.estimated_queued_users) : <span className="faint">{dash}</span>}</>; } }];
};

/** One switch for all waiting rooms of the domain. */
export function Crawlers({ zone }: { zone: Zone }) {
  const path = `/zones/${zone.id}/waiting_rooms/settings`, key = ['room-settings', zone.id], any = !!useResource(ROOMS, zone).query.data?.rows.length, query = useApi(key, () => get<{ search_engine_crawler_bypass?: boolean }>(path), { enabled: any });
  const save = useAction((on: boolean) => call({ method: 'PATCH', path, body: { search_engine_crawler_bypass: on } }), { success: (on) => (on ? 'Search engines never wait now' : 'Search engines wait like everybody'), refresh: [key], needs: NEEDS });
  if (!any || !query.data) return null;
  return <Card><div className="setting"><div className="grow"><h3>Search engines never wait</h3><p>Verified crawlers get past all waiting rooms of this domain, so that search engines do not list the waiting room instead of your pages. They are not counted.</p></div><Switch label="Search engines never wait" checked={(save.isPending ? save.variables : query.data.search_engine_crawler_bypass) ?? false} disabled={save.isPending} onChange={(on) => save.mutate(on)} /></div></Card>;
}
