import { Eye, RefreshCw, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { useAccount } from '../lib/account';
import { call, enc, get, useAction, useApi } from '../lib/api';
import { readMessage, type Waiting } from '../lib/compute';
import { ago, bytes, dateTime, num } from '../lib/format';
import type { Row } from '../lib/resource';
import { Figures, Tile } from '../ui/figures';
import { ask, Async, Button, Card, Dialog, Empty, IconButton } from '../ui/kit';
import { LongText } from './compute-parts';

const NEEDS = 'Queues';
/** As many as one request gives. */
const BATCH = 100;

/** How full a queue is, and what waits in it. Looking does not take a message out, so no consumer misses one. */
export function QueueOverview({ parent }: { parent: Row }) {
  const account = useAccount();
  const path = `/accounts/${account.id}/queues/${enc(parent.queue_id)}`;
  const keys = { metrics: ['queue-metrics', account.id, parent.queue_id], messages: ['queue-messages', account.id, parent.queue_id] };
  const metrics = useApi(keys.metrics, () => get<{ backlog_count: number; backlog_bytes: number; oldest_message_timestamp_ms: number }>(`${path}/metrics`));
  const [asked, setAsked] = useState(false);
  const [open, setOpen] = useState<Waiting | null>(null);
  const messages = useApi(keys.messages, async () => (await call<{ messages?: Waiting[] }>({ method: 'POST', path: `${path}/messages/peek`, body: { batch_size: BATCH } })).result?.messages ?? [], { enabled: asked });
  const remove = useAction(async ({ ref }: Waiting) => {
    const { result } = await call<{ warnings?: Record<string, string>; errors?: { message?: string }[] }>({ method: 'POST', path: `${path}/messages/purge`, body: { refs: [{ ref }] } });
    const problem = result?.errors?.[0]?.message ?? result?.warnings?.[ref!];
    if (problem) throw new Error(`The message may still be in the queue. Cloudflare answered: ${problem}`);
  }, { success: 'Message deleted', refresh: [keys.messages, keys.metrics], needs: NEEDS, onDone: () => setOpen(null) });
  const drop = async (m: Waiting) => {
    if (await ask({ title: 'Delete this message?', body: 'No consumer receives it, and it does not go to the queue for failed messages.', action: 'Delete message' })) remove.mutate(m);
  };
  const shown = open && readMessage(open);

  return (
    <>
      <Figures query={metrics} what="how full this queue is" needs={NEEDS}>
        {(m) => (
          <div className="tiles">
            <Tile label="Waiting messages" value={num(m.backlog_count)} note="Counted by Cloudflare from time to time" />
            <Tile label="Their size" value={bytes(m.backlog_bytes)} />
            <Tile label="Oldest message" value={m.oldest_message_timestamp_ms ? ago(m.oldest_message_timestamp_ms) : '–'} note={m.oldest_message_timestamp_ms ? dateTime(m.oldest_message_timestamp_ms) : m.backlog_count ? 'Cloudflare does not know it' : 'Nothing is waiting'} />
          </div>
        )}
      </Figures>
      <Card title={<><h2>Waiting messages</h2>{asked && !!messages.data?.length && <span className="count">{num(messages.data.length)}{messages.data.length >= BATCH && '+'}</span>}</>} actions={asked && <Button busy={messages.isFetching} onClick={() => messages.refetch()}>{!messages.isFetching && <RefreshCw size={14} />} Look again</Button>}>
        {!asked ? <Empty title="See what is waiting" action={<Button onClick={() => setAsked(true)}><Eye size={14} /> Look at messages</Button>}>This shows up to {BATCH} messages. They stay in the queue, and your consumers still receive them.</Empty> : (
          <Async query={messages} needs={NEEDS}>
            {(list) => !list.length ? <Empty title="No messages are waiting">Messages that a consumer handles at this moment, or that are delayed, may not be shown.</Empty> : (
              <>
                <div className="table-wrap">
                  <table>
                    <thead><tr><th>Message</th><th>Type</th><th className="num">Attempts</th><th>Sent</th><th><span className="sr">Actions</span></th></tr></thead>
                    <tbody>
                      {list.map((m, i) => {
                        const { text, kind } = readMessage(m), name = m.id ?? `message ${i + 1}`;
                        return (
                          <tr key={m.id ?? i}>
                            <td className="mono"><div className="cell main"><button className="link" aria-label={`Show ${name}`} onClick={() => setOpen(m)}>{text.replace(/\s+/g, ' ').slice(0, 200) || 'Empty message'}</button></div></td>
                            <td className="muted">{kind}</td>
                            <td className="num">{num(m.attempts)}</td>
                            <td title={dateTime(m.timestamp_ms)}>{ago(m.timestamp_ms)}</td>
                            <td className="end">{m.ref && <IconButton label={`Delete ${name}`} danger disabled={remove.isPending} onClick={() => drop(m)}><Trash2 size={14} /></IconButton>}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
                {list.length >= BATCH && <div className="table-foot"><span>These are the first {BATCH}. More may be waiting.</span></div>}
              </>
            )}
          </Async>
        )}
      </Card>
      {open && shown && (
        <Dialog wide title="Message" onClose={() => setOpen(null)} footer={<>{open.ref && <Button className="left" kind="danger" busy={remove.isPending} onClick={() => drop(open)}>Delete message</Button>}<Button kind="primary" onClick={() => setOpen(null)}>Close</Button></>}>
          <dl className="kv-list">
            <dt>ID</dt><dd className="mono">{open.id ?? '–'}</dd>
            <dt>Sent</dt><dd>{dateTime(open.timestamp_ms)}</dd>
            <dt>Attempts</dt><dd>{num(open.attempts)}</dd>
            <dt>Type</dt><dd>{shown.kind}</dd>
          </dl>
          {shown.text ? <LongText text={shown.text} label="Content of the message" file={`message-${open.id ?? 'content'}`} /> : <p className="muted">This message is empty.</p>}
        </Dialog>
      )}
    </>
  );
}
