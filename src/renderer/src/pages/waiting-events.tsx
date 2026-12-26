import { Pencil, Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { call, enc, getAll, useAction, useApi } from '../lib/api';
import { patch } from '../lib/careful';
import { dateTime, num } from '../lib/format';
import type { Zone } from '../lib/types';
import { eventBody, eventForm, eventProblem, eventState, methodName, METHODS, type EventForm, type Room, type RoomEvent } from '../lib/waiting-rooms';
import { DateInput } from '../ui/date-input';
import { ask, Async, Badge, Button, Card, Empty, Field, IconButton, Switch } from '../ui/kit';
import { ChangeDialog } from './compute-forms';
import { roomPath } from './waiting-room';
import { Toggle } from './zone-ssl';

const NEEDS = 'Waiting Rooms', MOST = 5;

/** Times with other rules, such as the start of a sale. */
export function Events({ zone, room }: { zone: Zone; room: Room }) {
  const path = `${roomPath(zone, room.id)}/events`, key = ['room-events', zone.id, room.id], query = useApi(key, () => getAll<RoomEvent>(path)), [open, setOpen] = useState<{ event?: RoomEvent }>(), events = [...(query.data ?? [])].sort((a, b) => Date.parse(b.event_start_time) - Date.parse(a.event_start_time));
  const refresh = [key, ['resource', `/zones/${zone.id}/waiting_rooms`]];
  const toggle = useAction(({ event, on }: { event: RoomEvent; on: boolean }) => patch(`${path}/${enc(event.id)}`, event, { suspended: !on }, 'event'), { success: ({ event, on }) => `${event.name} is ${on ? 'on' : 'off'}`, refresh, needs: NEEDS });
  const remove = useAction((event: RoomEvent) => call({ method: 'DELETE', path: `${path}/${enc(event.id)}` }), { success: 'Event deleted', refresh, needs: NEEDS });
  const running = (e: RoomEvent) => ['Running', 'Lining up'].includes(eventState(e)[1]);
  const askToggle = async (event: RoomEvent, on: boolean) => { if (!running(event) || (await ask({ title: on ? `Start ${event.name} now?` : `Stop ${event.name}?`, body: on ? 'It is time for this event, so its settings count at once.' : 'The settings of the waiting room count again at once. Visitors who lined up for the event may get in.', action: on ? 'Turn on event' : 'Turn off event', safe: on }))) toggle.mutate({ event, on }); };
  const add = <Button kind="primary" disabled={events.length >= MOST} title={events.length >= MOST ? 'A waiting room can have five events. Delete an old one first.' : undefined} onClick={() => setOpen({})}><Plus size={15} /> Plan event</Button>;
  return (
    <div className="stack">
      {room.suspended && events.some((e) => !e.suspended && Date.parse(e.event_end_time) > Date.now()) && <div className="note-box"><div>The waiting room is off, so its events do not start. Turn it on in the settings before the event.</div></div>}
      <Card title={<><h2>Events</h2>{events.length > 0 && <span className="count">{events.length} of {MOST}</span>}</>} actions={events.length > 0 && add}>
        <Async query={query} needs={NEEDS}>
          {() => !events.length ? <Empty title="No events planned" action={add}>For the time of an event, a waiting room can have other limits. Visitors can line up before it starts, and be drawn by lot. Events need the extra Waiting Room Advanced of the Enterprise plan.</Empty> : (
            <div className="table-wrap">
              <table>
                <thead><tr><th>Event</th><th>State</th><th>Starts</th><th>Ends</th><th>While it runs</th><th>On</th><th><span className="sr">Actions</span></th></tr></thead>
                <tbody>
                  {events.map((e) => {
                    const [status, label] = eventState(e), other = [e.total_active_users && `${num(e.total_active_users)} at once, ${num(e.new_users_per_minute)} per minute`, e.queueing_method && methodName(e.queueing_method).toLowerCase(), e.session_duration && `sessions of ${e.session_duration} min`].filter(Boolean).join(', ');
                    return (
                      <tr key={e.id}>
                        <td><div className="cell">{e.name}</div>{e.description && <div className="small faint cell">{e.description}</div>}</td><td><Badge status={status} label={label} /></td>
                        <td>{dateTime(e.event_start_time)}{e.prequeue_start_time && <div className="small muted">Line from {dateTime(e.prequeue_start_time)}{e.shuffle_at_event_start && ', then by lot'}</div>}</td><td>{dateTime(e.event_end_time)}</td><td>{other ? other.replace(/^./, (c) => c.toUpperCase()) : <span className="muted">As always</span>}</td>
                        <td><Switch label={`On: ${e.name}`} checked={!e.suspended} disabled={toggle.isPending} onChange={(on) => askToggle(e, on)} /></td>
                        <td className="end"><IconButton label={`Edit ${e.name}`} onClick={() => setOpen({ event: e })}><Pencil size={15} /></IconButton><IconButton danger label={`Delete ${e.name}`} disabled={remove.isPending} onClick={async () => { if (await ask({ title: `Delete the event ${e.name}?`, body: running(e) ? 'It is running now. The settings of the waiting room count again at once.' : 'It does not take place.', action: 'Delete event' })) remove.mutate(e); }}><Trash2 size={15} /></IconButton></td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </Async>
        {events.length > 0 && <div className="table-foot"><span>Times are those of this computer.</span></div>}
      </Card>
      {open && <EventDialog path={path} room={room} event={open.event} others={events.filter((e) => e.id !== open.event?.id)} refresh={refresh} onClose={() => setOpen(undefined)} />}
    </div>
  );
}

function EventDialog({ path, room, event, others, refresh, onClose }: { path: string; room: Room; event?: RoomEvent; others: RoomEvent[]; refresh: unknown[][]; onClose: () => void }) {
  const [start] = useState(() => eventForm(event)), [f, setForm] = useState<EventForm>(start), set = (c: Partial<EventForm>) => setForm((x) => ({ ...x, ...c })), running = !!event && ['Running', 'Lining up'].includes(eventState(event)[1]);
  const time = (key: 'start' | 'end' | 'before', label: string, hint?: string) => <Field label={label} hint={hint}><DateInput type="datetime-local" value={f[key]} onChange={(e) => set({ [key]: e.target.value })} /></Field>;
  return (
    <ChangeDialog wide title={event ? `Edit ${event.name}` : 'Plan event'} action={event ? 'Save event' : 'Plan event'} success={event ? 'Event saved' : 'Event planned'} needs={NEEDS} refresh={refresh} onClose={onClose} problem={() => eventProblem(f, room, others)} same={() => !!event && JSON.stringify(f) === JSON.stringify(start)}
      sure={async () => !running || event?.suspended || ask({ title: 'Change a running event?', body: 'The new settings count within a minute, also for the visitors who wait now.', action: 'Save event' })}
      send={() => (event ? patch(`${path}/${enc(event.id)}`, event, eventBody(f, event), 'event') : call({ method: 'POST', path, body: eventBody(f) }))}>
      <div className="mv-pair">
        <Field label="Name" hint="Letters, numbers, hyphens and underscores."><input value={f.name} spellCheck={false} placeholder="spring_sale" onChange={(e) => set({ name: e.target.value })} /></Field>
        <Field label="Note (optional)"><input value={f.note} onChange={(e) => set({ note: e.target.value })} /></Field>
      </div>
      <div className="mv-pair">
        {time('start', 'Starts')}{time('end', 'Ends')}
        {time('before', 'Visitors can line up from (optional)', 'From then on, every new visitor waits for the start.')}
      </div>
      {f.before && <Toggle label="Draw by lot at the start" hint="Everybody who lined up gets a place by chance, so that nobody has an advantage by coming first." checked={f.shuffle} onChange={(shuffle) => set({ shuffle })} />}
      <p className="small muted">While the event runs, these replace the settings of the waiting room. Empty fields stay as they are there.</p>
      <div className="mv-pair">
        <Field label="Visitors at once"><input inputMode="numeric" value={f.total} placeholder={String(room.total_active_users)} onChange={(e) => set({ total: e.target.value })} /></Field>
        <Field label="New visitors per minute"><input inputMode="numeric" value={f.perMinute} placeholder={String(room.new_users_per_minute)} onChange={(e) => set({ perMinute: e.target.value })} /></Field>
        <Field label="Session, in minutes"><input inputMode="numeric" value={f.session} placeholder={String(room.session_duration ?? 5)} onChange={(e) => set({ session: e.target.value })} /></Field>
        <Field label="Who gets in first"><select value={f.method} onChange={(e) => set({ method: e.target.value })}><option value="">As always: {methodName(room.queueing_method).toLowerCase()}</option>{METHODS.map(([id, name]) => <option key={id} value={id}>{name}</option>)}</select></Field>
      </div>
    </ChangeDialog>
  );
}
