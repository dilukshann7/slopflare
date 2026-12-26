import { Pencil, Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { useAccount } from '../lib/account';
import { call, enc, get, getAll, useAction, useApi } from '../lib/api';
import { patch } from '../lib/careful';
import { ago, dateTime, num } from '../lib/format';
import { eventName, sourceName, sourceOf, SOURCES, subscriptionBody, subscriptionProblem, type Queue, type Subscription, type SubscriptionDraft } from '../lib/queues';
import { ask, Async, Button, Card, Empty, Field, IconButton, Switch } from '../ui/kit';
import { ChangeDialog } from './compute-forms';

const NEEDS = 'Queues';

/** Which events of Cloudflare's own products become messages in a queue. */
export function QueueSubscriptions({ queue }: { queue: Queue }) {
  const account = useAccount(), path = `/accounts/${account.id}/event_subscriptions/subscriptions`, key = ['queue-subscriptions', account.id, queue.queue_id];
  const query = useApi(key, () => getAll<Subscription>(path, { queue_id: queue.queue_id }, 100));
  const [open, setOpen] = useState<Subscription | 'new' | null>(null);
  const toggle = useAction(({ id, enabled }: Subscription) => call({ method: 'PATCH', path: `${path}/${enc(id)}`, body: { enabled: !enabled } }), { success: ({ name, enabled }) => `${name} is ${enabled ? 'off' : 'on'}`, refresh: [key], needs: NEEDS });
  const remove = useAction(({ id }: Subscription) => call({ method: 'DELETE', path: `${path}/${enc(id)}` }), { success: 'Subscription deleted', refresh: [key], needs: NEEDS });
  const add = <Button kind="primary" onClick={() => setOpen('new')}><Plus size={15} /> Add subscription</Button>;
  return (
    <Card title={<><h2>Events of Cloudflare</h2>{!!query.data?.length && <span className="count">{num(query.data.length)}</span>}</>} actions={!!query.data?.length && add}>
      <Async query={query} needs={NEEDS}>
        {(list) => !list.length ? <Empty title="No events come into this queue" action={add}>Cloudflare can send a message when something happens in your account, such as a build that failed or a bucket that was deleted. A Worker can then react to it.</Empty> : (
          <div className="table-wrap">
            <table>
              <thead><tr><th>Name</th><th>From</th><th>Events</th><th>Created</th><th>On</th><th><span className="sr">Actions</span></th></tr></thead>
              <tbody>
                {list.map((s) => {
                  const of = sourceOf(s.source), events = s.events.map((e) => eventName(s.source.type, e)).join(', ');
                  return (
                    <tr key={s.id}>
                      <td><div className="cell"><button type="button" className="link" onClick={() => setOpen(s)}>{s.name}</button></div></td>
                      <td>{sourceName(s.source.type)}{of && <div className="small faint cell" title={of}>{of}</div>}</td>
                      <td><div className="cell cx-events" title={events}>{events}</div></td>
                      <td title={dateTime(s.created_at)}>{ago(s.created_at)}</td>
                      <td><Switch label={`On: ${s.name}`} checked={s.enabled} disabled={toggle.isPending} onChange={() => toggle.mutate(s)} /></td>
                      <td className="end">
                        <IconButton label={`Edit ${s.name}`} onClick={() => setOpen(s)}><Pencil size={15} /></IconButton>
                        <IconButton label={`Delete ${s.name}`} danger disabled={remove.isPending} onClick={async () => { if (await ask({ title: `Delete the subscription ${s.name}?`, body: 'These events stop coming into the queue at once. Messages that are already in it stay.', action: 'Delete subscription' })) remove.mutate(s); }}><Trash2 size={15} /></IconButton>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Async>
      {open && <SubscriptionDialog key={open === 'new' ? 'new' : open.id} old={open === 'new' ? undefined : open} queue={queue} path={path} refresh={key} onClose={() => setOpen(null)} />}
    </Card>
  );
}

/** What a source can be, if the account has a list of it. */
function useChoices(field?: string) {
  const account = useAccount(), base = `/accounts/${account.id}`;
  return useApi(['subscription-choices', account.id, field], async () => (field === 'worker_name'
    ? (await get<{ id: string }[]>(`${base}/workers/scripts`)).map((w) => w.id)
    : (await getAll<{ name: string }>(`${base}/workflows`, {}, 100)).map((w) => w.name)).sort(), { enabled: field === 'worker_name' || field === 'workflow_name' });
}

function SubscriptionDialog({ old, queue, path, refresh, onClose }: { old?: Subscription; queue: Queue; path: string; refresh: unknown[]; onClose: () => void }) {
  const [draft, setDraft] = useState<SubscriptionDraft>(() => ({ name: old?.name ?? '', type: old?.source.type ?? 'r2', of: old ? sourceOf(old.source) : '', events: old?.events ?? Object.keys(SOURCES.r2.events) }));
  const set = (change: Partial<SubscriptionDraft>) => setDraft((now) => ({ ...now, ...change }));
  const source = SOURCES[draft.type], one = old ? undefined : source?.one, choices = useChoices(one?.field);
  // An event that this app does not know stays in the list, so that it is not lost when something else changes.
  const known = Object.keys(source?.events ?? {}), events = [...known, ...(old?.events ?? []).filter((e) => !known.includes(e))];
  const name = draft.name.trim(), changes = { ...(name !== old?.name && { name }), ...([...draft.events].sort().join() !== [...(old?.events ?? [])].sort().join() && { events: draft.events }) };
  return (
    <ChangeDialog
      title={old ? 'Edit subscription' : 'Add subscription'} action={old ? 'Save subscription' : 'Add subscription'} success={old ? 'Subscription saved' : 'Subscription added'} refresh={[refresh]} needs={NEEDS} onClose={onClose}
      problem={() => subscriptionProblem(old ? { ...draft, of: draft.of || '-' } : draft)} same={() => !!old && !Object.keys(changes).length}
      send={() => (old ? patch(`${path}/${enc(old.id)}`, old, changes, 'subscription') : call({ method: 'POST', path, body: subscriptionBody(draft, queue.queue_id) }))}
    >
      <Field label="Name"><input value={draft.name} maxLength={200} placeholder="Failed builds" spellCheck={false} onChange={(e) => set({ name: e.target.value })} /></Field>
      {old ? <p className="muted">From {sourceName(draft.type)}{draft.of && `: ${draft.of}`}. For another source, add another subscription.</p> : (
        <Field label="From">
          <select value={draft.type} onChange={(e) => set({ type: e.target.value, of: '', events: Object.keys(SOURCES[e.target.value].events) })}>{Object.entries(SOURCES).map(([type, s]) => <option key={type} value={type}>{s.label}</option>)}</select>
        </Field>
      )}
      {one && (one.field === 'model_name' || choices.error
        ? <Field label={one.label} hint={one.field === 'model_name' ? 'Its full name, such as @cf/baai/bge-m3. Only models that can work in batches report events.' : `The list could not be loaded, so enter the name. ${choices.error?.message ?? ''}`}><input className="mono" value={draft.of} spellCheck={false} onChange={(e) => set({ of: e.target.value })} /></Field>
        : <Field label={one.label}><select value={draft.of} disabled={!choices.data} onChange={(e) => set({ of: e.target.value })}><option value="">{choices.data ? (choices.data.length ? 'Choose one' : 'There is none yet') : 'Loading'}</option>{choices.data?.map((c) => <option key={c} value={c}>{c}</option>)}</select></Field>)}
      <div className="field">
        <span>Events</span>
        <div className="checks" role="group" aria-label="Events">
          {events.map((e) => <label key={e}><input type="checkbox" checked={draft.events.includes(e)} onChange={() => set({ events: draft.events.includes(e) ? draft.events.filter((x) => x !== e) : events.filter((x) => x === e || draft.events.includes(x)) })} />{eventName(draft.type, e)}</label>)}
        </div>
      </div>
      {!old && <p className="muted small">Each event is one message and counts as operations of Queues.</p>}
    </ChangeDialog>
  );
}
