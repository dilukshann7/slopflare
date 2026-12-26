import { ArrowDownUp, Clock, Eraser, Hourglass, Info, Layers, Pencil, RotateCw, Send, Trash2, TriangleAlert, Users } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { SECTIONS } from '../data/resources';
import { useAccount } from '../lib/account';
import { call, enc, get, useAction, useApi, type CfError } from '../lib/api';
import { useOpened } from '../lib/careful';
import { messageBody } from '../lib/compute';
import { INCLUDED, stretch } from '../lib/compute-figures';
import { ANALYTICS, compares, delta, deltaNote, figures, today } from '../lib/data-metrics';
import { ago, bytes, dash, dateTime, num } from '../lib/format';
import { leave } from '../lib/leave';
import { countOf, inUnit, LIMITS, producerName, readTime, timeText, UNITS, wayOf, type Operations, type Queue, type Way } from '../lib/queues';
import { average, course, finest, pct, pointNames, pointNote, rangeOf, share, type Range, type RangeId } from '../lib/ranges';
import { createBody, type Row } from '../lib/resource';
import { go } from '../lib/route';
import { Figures, RangePicker, Tile, useRange } from '../ui/figures';
import { ask, Async, Button, Card, CopyButton, Empty, Field, Page, Switch, Tabs } from '../ui/kit';
import { FormDialog, ResourceCard, useResource, type MoreColumn } from '../ui/resource';
import { Trend, Trends } from '../ui/trend';
import { ChangeDialog } from './compute-forms';
import { usePolling } from './compute-parts';
import { QueueMessages } from './queue-messages';
import { QueueSubscriptions } from './queue-subscriptions';
import type { ItemProps } from './registry';
import { Allowance, Remarks } from './stores';

const NEEDS = 'Queues', PAGE = 'queues', LIST = 'queues';
const queues = SECTIONS.queues[0];

interface Backlog { backlog_count: number; backlog_bytes: number; oldest_message_timestamp_ms: number }
function useBacklog(id: string, enabled = true) {
  const account = useAccount();
  return useApi(['queue-metrics', account.id, id], () => get<Backlog>(`/accounts/${account.id}/queues/${enc(id)}/metrics`), { enabled });
}

/* ---------- The list ---------- */

interface Totals { today: { sum: { billableOperations: number } }[]; month: Operations[] }

/** Above the list: what all queues did. */
export function QueueTotals() {
  const account = useAccount();
  const query = useApi(['queue-totals', account.id], () => figures<Totals>(account.id, `query QueueTotals($account: string!, $since: Time!, $today: Time!) {
    viewer { accounts(filter: { accountTag: $account }) {
      today: queueMessageOperationsAdaptiveGroups(limit: 1, filter: { datetime_geq: $today }) { sum { billableOperations } }
      month: queueMessageOperationsAdaptiveGroups(limit: 100, filter: { datetime_geq: $since }) { count sum { billableOperations bytes } dimensions { actionType outcome } }
    } }
  }`, { since: new Date(Date.now() - 30 * 86_400_000).toISOString(), today: `${today()}T00:00:00Z` }));
  return (
    <Figures query={query} what="what your queues do" needs={ANALYTICS}>
      {(data) => {
        if (!data?.month.length) return null;
        const { month } = data, moved = countOf(month, 'moved'), lost = countOf(month, 'lost');
        return (
          <div className="tiles">
            <Allowance label="Operations today" value={data.today[0]?.sum.billableOperations ?? 0} free={INCLUDED.queues.operations} per="a day" />
            <Tile label="Operations, 30 days" value={num(month.reduce((n, g) => n + (g.sum?.billableOperations ?? 0), 0))} note="Workers Paid includes 1 million a month, then a million costs $0.40" />
            <Tile label="Messages sent, 30 days" value={num(countOf(month, 'in'))} note="A message usually takes three operations" />
            <Tile label="Not handled, 30 days" value={num(moved + lost)} note={moved + lost ? `${num(moved)} moved to another queue, ${num(lost)} deleted` : 'Every message was handled'} />
          </div>
        );
      }}
    </Figures>
  );
}

/** Each queue is one request, so a very long list does not ask for all of them. */
const ASKED = 40;
const cell = (value: (backlog: Backlog) => ReactNode) => function Cell({ row }: { row: Row }) {
  const place = useResource(queues).query.data?.rows.findIndex((r) => r.queue_id === row.queue_id) ?? -1;
  const { data } = useBacklog(row.queue_id, place >= 0 && place < ASKED);
  return <>{data ? value(data) : <span className="faint">{dash}</span>}</>;
};
export const QUEUE_COLUMNS: MoreColumn[] = [
  { label: 'Waiting', cell: cell((b) => num(b.backlog_count)) },
  { label: 'Oldest', cell: cell((b) => (b.oldest_message_timestamp_ms ? <span title={dateTime(b.oldest_message_timestamp_ms)}>{ago(b.oldest_message_timestamp_ms)}</span> : <span className="faint">{dash}</span>)) },
];

/* ---------- One queue ---------- */

type Tab = 'metrics' | 'messages' | 'consumers' | 'events' | 'settings';
const TABS: [Tab, string][] = [['metrics', 'Metrics'], ['messages', 'Messages'], ['consumers', 'Producers and consumers'], ['events', 'Events of Cloudflare'], ['settings', 'Settings']];
const send = queues.actions![0];

export function QueuePage({ id, tab: at }: ItemProps) {
  const account = useAccount(), path = `/accounts/${account.id}/queues/${enc(id)}`, key = ['queue', account.id, id];
  const query = useApi(key, () => get<Queue>(path)), queue = query.data;
  const backlog = useBacklog(id);
  const tab = TABS.find(([t]) => t === at)?.[0] ?? 'metrics';
  const [range, setRange] = useRange('queue');
  const [sending, setSending] = useState(false);
  const refresh = [['queue-metrics', account.id, id], ['queue-messages', account.id, id]];
  const post = useAction((body: Row) => call({ method: 'POST', path: `${path}/messages`, body }), { success: 'Message sent', refresh, needs: NEEDS, inline: true, onDone: () => setSending(false) });
  const purge = useAction(() => call({ method: 'POST', path: `${path}/purge`, body: { delete_messages_permanently: true } }), { success: 'Deleting all messages', refresh: [...refresh, ['queue-purge', account.id, id]], needs: NEEDS });
  const paused = queue?.settings?.delivery_paused, open = (t: Tab) => go(PAGE, LIST, id, t);
  const clear = async () => { if (await ask({ title: `Delete all messages in ${queue!.queue_name}?`, body: 'Every waiting message is deleted without being delivered. This cannot be undone. The queue itself stays.', action: 'Delete all messages', typeToConfirm: 'delete' })) purge.mutate(); };
  return (
    <Page
      title={queue?.queue_name ?? '\u00a0'} back={{ label: 'Queues', onClick: () => go(PAGE) }} part={TABS.find(([t]) => t === at)?.[1]}
      sub={queue && <span className="row wrap"><span className="stat-pill">{paused ? 'Delivery is paused' : 'Delivering'}</span><span className="row" style={{ gap: 2 }}><span className="mono">{id}</span> <CopyButton text={id} label="Copy ID" /></span></span>}
      actions={tab === 'metrics' ? <RangePicker value={range} onChange={setRange} /> : tab === 'messages' && queue && <><Button busy={purge.isPending} onClick={clear}><Eraser size={14} /> Delete all messages</Button><Button kind="primary" onClick={() => setSending(true)}><Send size={14} /> Send a message</Button></>}
    >
      <Tabs value={tab} onChange={open} tabs={TABS} />
      {(query.error as CfError | null)?.status === 404 ? <Card><Empty title="This queue no longer exists" action={<Button onClick={() => go(PAGE)}>Show all queues</Button>}>It may have been deleted since the list was loaded.</Empty></Card> : tab === 'metrics' ? (
        <div className="stack">
          {queue && <Notes queue={queue} waiting={backlog.data?.backlog_count ?? 0} open={open} />}
          <Now id={id} />
          <Metrics id={id} range={range} />
        </div>
      ) : (
        <Async query={query} bare needs={NEEDS}>
          {(q) => tab === 'messages' ? <div className="stack"><Purging path={path} id={id} /><QueueMessages id={id} /></div> : tab === 'consumers' ? <Connections queue={q} refresh={key} /> : tab === 'events' ? <QueueSubscriptions queue={q} /> : <Settings queue={q} path={path} refresh={key} />}
        </Async>
      )}
      {sending && <FormDialog title={send.label} action="Send" mode="create" fields={send.fields!} body={(form) => messageBody(createBody(send.fields!, form))} send={(body) => post.mutateAsync(body as Row)} onClose={() => setSending(false)} />}
    </Page>
  );
}

/** Why messages stay in the queue, if the reason is known. */
function Notes({ queue, waiting, open }: { queue: Queue; waiting: number; open: (tab: Tab) => void }) {
  const note = (text: string, tab: Tab, label: string) => <div className="note-box"><Info size={16} /><div>{text} <button type="button" className="link go" onClick={() => open(tab)}>{label}</button></div></div>;
  if (queue.settings?.delivery_paused) return note('Delivery is paused. Messages are kept until they are too old, and no consumer receives them.', 'settings', 'Resume delivery in the settings');
  if (waiting && queue.consumers_total_count === 0) return note('Messages are waiting, and nothing takes them out of this queue.', 'consumers', 'Add a consumer');
  return null;
}

function Now({ id }: { id: string }) {
  return (
    <Figures query={useBacklog(id)} what="how full this queue is" needs={NEEDS}>
      {({ backlog_count: count, backlog_bytes, oldest_message_timestamp_ms: oldest }) => (
        <div className="tiles">
          <Tile label="Waiting now" value={num(count)} note="Counted by Cloudflare from time to time" />
          <Tile label="Their size" value={bytes(backlog_bytes)} note="A queue holds up to 25 GB" />
          <Tile label="Oldest message" value={oldest ? ago(oldest) : dash} note={oldest ? dateTime(oldest) : count ? 'Cloudflare does not know it' : 'Nothing is waiting'} />
        </div>
      )}
    </Figures>
  );
}

/* ---------- Metrics ---------- */

type Slot = { dimensions: { slot: string } };
interface Answer {
  backlog: ({ avg: { messages: number } } & Slot)[];
  delayed: ({ avg: { messages: number } } & Slot)[];
  slots: Operations[];
  totals: Operations[];
  before: Operations[];
  consumers: ({ avg: { concurrency: number } } & Slot)[];
}

async function load(account: string, id: string, at: RangeId) {
  const range = rangeOf(at), { since, until, before, field } = range, compare = compares(range), now = 'queueId: $id, datetime_geq: $since, datetime_leq: $until';
  const data = await figures<Answer>(account, `query QueueMetrics($account: string!, $id: string!, $since: Time!, $until: Time!${compare ? ', $before: Time!' : ''}) {
    viewer { accounts(filter: { accountTag: $account }) {
      backlog: queueBacklogAdaptiveGroups(limit: 10000, filter: { ${now} }) { avg { messages } dimensions { slot: ${field} } }
      delayed: queueDelayedBacklogAdaptiveGroups(limit: 10000, filter: { ${now} }) { avg { messages } dimensions { slot: ${field} } }
      slots: queueMessageOperationsAdaptiveGroups(limit: 10000, filter: { ${now} }) { count avg { lagTime retryCount } dimensions { slot: ${field} actionType outcome } }
      totals: queueMessageOperationsAdaptiveGroups(limit: 100, filter: { ${now} }) { count avg { lagTime retryCount } sum { billableOperations bytes } dimensions { actionType outcome } }
      ${compare ? 'before: queueMessageOperationsAdaptiveGroups(limit: 100, filter: { queueId: $id, datetime_geq: $before, datetime_lt: $since }) { count dimensions { actionType outcome } }' : ''}
      consumers: queueConsumerMetricsAdaptiveGroups(limit: 10000, filter: { ${now} }) { avg { concurrency } dimensions { slot: ${field} } }
    } }
  }`, { id, since, until, ...(compare && { before }) });
  return { range, backlog: [], delayed: [], slots: [], totals: [], before: [], consumers: [], ...data } as Answer & { range: Range };
}

const fine = (n: number | undefined) => (n === undefined ? dash : n >= 1 || !n ? num(n) : n.toFixed(2));
const peak = (values: (number | null)[]) => { const known = values.filter((v) => v !== null); return known.length ? Math.max(...known) : undefined; };

function Metrics({ id, range }: { id: string; range: RangeId }) {
  const account = useAccount();
  const query = useApi(['queue-course', account.id, id, range], () => load(account.id, id, range), { keep: true });
  return (
    <Async query={query} bare needs={ANALYTICS} rows={8}>
      {({ range, backlog, delayed, slots, totals, before, consumers }) => {
        if (!totals.length && !backlog.length) return <Card><Empty title="Nothing went through this queue">There were no messages in this period. Cloudflare writes down figures only while messages are sent or received.</Empty></Card>;
        const points = pointNames(range), each = finest(range), slotOf = (g: { dimensions: { slot?: string } }) => g.dimensions.slot!;
        const count = (way: Way) => course(range, slots.filter((g) => wayOf(g) === way), slotOf, (g) => g.count, 'sum');
        const reads = slots.filter((g) => wayOf(g) === 'read'), read = totals.find((g) => wayOf(g) === 'read')?.avg;
        const sent = countOf(totals, 'in'), done = countOf(totals, 'done'), moved = countOf(totals, 'moved'), lost = countOf(totals, 'lost'), bad = moved + lost;
        const waiting = course(range, backlog, slotOf, (g) => g.avg.messages, 'max'), late = course(range, delayed, slotOf, (g) => g.avg.messages, 'max'), busy = course(each, consumers, slotOf, (g) => g.avg.concurrency, 'last');
        const operations = totals.reduce((n, g) => n + (g.sum?.billableOperations ?? 0), 0), moving = totals.reduce((n, g) => n + (g.sum?.bytes ?? 0), 0);
        return (
          <div className="stack st-six">
            <Trends>
              <Trend title="Waiting messages" icon={Layers} value={num(peak(waiting))} note="Most at the same time" points={points} lines={[{ name: 'Waiting', values: waiting }, ...(late.some((n) => n) ? [{ name: 'Delayed on purpose', values: late }] : [])]} />
              <Trend title="Messages in and out" icon={ArrowDownUp} value={num(sent)} delta={delta(range, sent, before.length ? countOf(before, 'in') : undefined)} note={`Sent to the queue. ${num(done)} were handled${compares(range) ? `. ${deltaNote(range)}` : ''}`} points={points} lines={[{ name: 'Sent', values: count('in') }, { name: 'Handled', values: count('done') }]} />
              <Trend title="Time until delivery" icon={Hourglass} value={stretch(read?.lagTime)} note={read ? 'On average, from sending to a consumer' : 'Nothing was delivered'} format={stretch} points={points} lines={[{ name: 'Time until delivery', values: average(range, reads, slotOf, (g) => g.avg?.lagTime, (g) => g.count) }]} />
              <Trend title="Retries" icon={RotateCw} value={fine(read?.retryCount)} note={read ? 'On average for each delivery. 0 means the first try worked' : 'Nothing was delivered'} format={fine} points={points} lines={[{ name: 'Retries', values: average(range, reads, slotOf, (g) => g.avg?.retryCount, (g) => g.count) }]} />
              <Trend title="Not handled" icon={TriangleAlert} value={num(bad)} note={bad ? `${pct(share(bad, bad + done))} of all messages that left the queue` : 'No message failed for good'} bars points={points} lines={[{ name: 'Moved to the queue for failed messages', values: count('moved'), color: 'var(--series-3)' }, { name: 'Deleted', values: count('lost'), color: 'var(--series-2)' }]} />
              <Trend title="Consumers at the same time" icon={Users} value={fine(peak(busy))} note={consumers.length ? 'Most in this period. Cloudflare adds more when messages pile up' : 'No Worker was receiving messages'} format={fine} points={pointNames(each)} lines={[{ name: 'Consumers', values: busy }]} />
            </Trends>
            <Remarks>{pointNote(range, true)} The figures are estimates from samples. Without any messages there are none, so a quiet queue has gaps. {operations > 0 && `${num(operations)} operations count for the bill in this period, with ${bytes(moving)} sent, read and deleted.`}</Remarks>
          </div>
        );
      }}
    </Async>
  );
}

/* ---------- Messages ---------- */

/** Cloudflare deletes the messages of a full queue in the background. */
function Purging({ path, id }: { path: string; id: string }) {
  const account = useAccount();
  const query = useApi(['queue-purge', account.id, id], () => get<{ completed?: string | boolean; started_at?: string } | null>(`${path}/purge`));
  const going = !!query.data?.started_at && String(query.data.completed) === 'false';
  usePolling(`queue-purge/${id}`, going, 5000, query.refetch);
  return going ? <div className="note-box" role="status"><Info size={16} /><div>All messages are being deleted, since {ago(query.data!.started_at)}. This can take some minutes in a full queue.</div></div> : null;
}

/* ---------- Producers and consumers ---------- */

function Connections({ queue, refresh }: { queue: Queue; refresh: unknown[] }) {
  const account = useAccount();
  const producers = queue.producers ?? [];
  return (
    <div className="stack">
      <Card title={<><h2>Producers</h2>{producers.length > 0 && <span className="count">{num(producers.length)}</span>}</>}>
        {!producers.length ? <Empty title="Nothing writes to this queue yet">Add a binding for this queue to a Worker, let an R2 bucket report its changes, or turn on events of Cloudflare.</Empty> : (
          <div className="table-wrap">
            <table>
              <thead><tr><th>Name</th><th>Type</th></tr></thead>
              <tbody>
                {producers.map((p, i) => {
                  const name = producerName(p), bucket = !!p.bucket_name;
                  return <tr key={`${name}-${i}`}><td><button type="button" className="link" onClick={() => (bucket ? go('r2', name, 'default') : go('workers', name))}>{name || dash}</button></td><td>{bucket ? 'R2 bucket, for changes to its files' : 'Worker'}</td></tr>;
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>
      <ResourceCard def={{ needs: NEEDS, ...queues.child!(queue as unknown as Row) }} parent={queue as unknown as Row} refresh={[refresh, ['resource', `/accounts/${account.id}/queues`]]} />
    </div>
  );
}

/* ---------- Settings ---------- */

type Part = 'name' | 'keep' | 'delay' | null;

function Settings({ queue, path, refresh }: { queue: Queue; path: string; refresh: unknown[] }) {
  const account = useAccount(), [open, setOpen] = useState<Part>(null), close = () => setOpen(null);
  const keys = [refresh, ['resource', `/accounts/${account.id}/queues`]], { message_retention_period: keep, delivery_delay: delay = 0, delivery_paused: paused = false } = queue.settings ?? {};
  const patch = (body: Row) => call({ method: 'PATCH', path, body });
  const pause = useAction((delivery_paused: boolean) => patch({ settings: { delivery_paused } }), { success: (p) => (p ? 'Delivery paused' : 'Delivery resumed'), refresh: keys, needs: NEEDS });
  const remove = useAction(() => call({ method: 'DELETE', path }), { success: 'Queue deleted', refresh: [keys[1]], needs: NEEDS, onDone: () => leave([PAGE, LIST, queue.queue_id], PAGE) });
  const change = (part: Part, label: string) => <Button onClick={() => setOpen(part)}><Pencil size={14} /> {label}</Button>;
  const form = { refresh: keys, needs: NEEDS, onClose: close };
  return (
    <div className="stack">
      <Card>
        <div className="setting"><div className="grow"><h3>Deliver messages</h3><p>{paused ? 'Paused. Messages are kept, but no consumer receives them.' : 'Consumers receive messages as they come in.'}</p></div>
          <Switch label="Deliver messages" checked={!paused} disabled={pause.isPending} onChange={async (on) => { if (on || (await ask({ title: `Pause the delivery of ${queue.queue_name}?`, body: `Messages are kept, but no consumer receives them until you turn delivery on again.${keep ? ` A message that waits longer than ${timeText(keep)} is deleted.` : ''}`, action: 'Pause delivery' }))) pause.mutate(!on); }} />
        </div>
        <div className="setting"><div className="grow"><h3>Keep messages</h3><p>{keep ? `Up to ${timeText(keep)}. A message that nobody took until then is deleted.` : 'As long as your plan allows.'}</p></div>{change('keep', 'Change time')}</div>
        <div className="setting"><div className="grow"><h3>Delay</h3><p>{delay ? `Each message waits ${timeText(delay)} before a consumer can receive it.` : 'Consumers can receive a message at once.'}</p></div>{change('delay', 'Change delay')}</div>
        <div className="setting"><div className="grow"><h3>Name</h3><p className="break">{queue.queue_name}</p></div>{change('name', 'Rename')}</div>
      </Card>
      <Card>
        <div className="setting">
          <div className="grow"><h3>Delete this queue</h3><p>Messages that are still waiting are lost. Workers that write to it fail.</p></div>
          <Button kind="danger" busy={remove.isPending} onClick={async () => { if (await ask({ title: `Delete the queue ${queue.queue_name}?`, body: 'Messages that are still waiting are lost, and Workers that write to this queue fail. This cannot be undone.', action: 'Delete queue', typeToConfirm: queue.queue_name.length <= 40 ? queue.queue_name : 'delete' })) remove.mutate(); }}><Trash2 size={14} /> Delete queue</Button>
        </div>
      </Card>
      <p className="small muted row"><Clock size={13} /><span>{queue.jurisdiction && `Messages stay in ${PLACES[queue.jurisdiction] ?? queue.jurisdiction}. `}{queue.created_on && <>Created {ago(queue.created_on)}</>}{queue.modified_on && <>, changed <span title={dateTime(queue.modified_on)}>{ago(queue.modified_on)}</span></>}</span></p>
      {open === 'name' && <NameDialog name={queue.queue_name} send={(queue_name) => patch({ queue_name })} form={form} />}
      {open === 'keep' && <TimeDialog title="Change how long messages are kept" action="Save time" success="Time saved" label="Keep messages for" hint="From 60 seconds to 14 days. With Workers Free it is always 24 hours." start={keep ?? 345_600} limits={LIMITS.message_retention_period} send={(n) => patch({ settings: { message_retention_period: n } })} form={form} />}
      {open === 'delay' && <TimeDialog title="Change delay" action="Save delay" success="Delay saved" label="Wait before delivery" hint="Up to 24 hours. A Worker can choose another delay for a single message." start={delay} limits={LIMITS.delivery_delay} send={(n) => patch({ settings: { delivery_delay: n } })} form={form} />}
    </div>
  );
}
const PLACES: Record<string, string> = { eu: 'the European Union', us: 'the United States', fedramp: 'data centers with FedRAMP approval' };

interface Form { refresh: unknown[][]; needs: string; onClose: () => void }

function NameDialog({ name: live, send, form }: { name: string; send: (name: string) => Promise<unknown>; form: Form }) {
  const old = useOpened(live), [name, setName] = useState(old);
  return (
    <ChangeDialog {...form} title="Rename queue" action="Rename" success="Queue renamed" problem={() => (/^[a-z\d]([a-z\d-]*[a-z\d])?$/.test(name.trim()) ? null : 'Use lowercase letters, numbers and hyphens. A hyphen cannot be first or last.')} same={() => name.trim() === old} send={() => send(name.trim())}>
      <Field label="Name" hint="If you deploy with Wrangler, change the name in your configuration as well. The next deploy fails otherwise."><input value={name} maxLength={63} spellCheck={false} onChange={(e) => setName(e.target.value)} /></Field>
    </ChangeDialog>
  );
}

function TimeDialog({ title, action, success, label, hint, start: live, limits, send, form }: { title: string; action: string; success: string; label: string; hint: string; start: number; limits: readonly [number, number]; send: (seconds: number) => Promise<unknown>; form: Form }) {
  const start = useOpened(live), [first, unit] = inUnit(start), [amount, setAmount] = useState(String(first)), [size, setSize] = useState(unit);
  const seconds = readTime(amount, size, limits);
  return (
    <ChangeDialog {...form} title={title} action={action} success={success} problem={() => (typeof seconds === 'string' ? seconds : null)} same={() => seconds === start} send={() => send(seconds as number)}>
      <div className="cx-time">
        <Field label={label} hint={hint}><input inputMode="numeric" value={amount} onChange={(e) => setAmount(e.target.value)} /></Field>
        <select aria-label={`Unit: ${label.toLowerCase()}`} value={size} onChange={(e) => setSize(Number(e.target.value))}>{UNITS.map(([s, name]) => <option key={s} value={s}>{name}</option>)}</select>
      </div>
    </ChangeDialog>
  );
}
