import { Clock, History, Pencil, Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { useAccount } from '../lib/account';
import { call, get, graphql, useAction, useApi } from '../lib/api';
import { cronProblem, nextRuns } from '../lib/cron';
import { ago, dash, dateTime, num } from '../lib/format';
import { took } from '../lib/observability';
import { outcomeLabel } from '../lib/worker';
import { Figures } from '../ui/figures';
import { ask, Async, Badge, Button, Card, Dialog, Empty, Field, FormError, IconButton } from '../ui/kit';

const NEEDS = 'Workers Scripts';
const PAST = 100;

interface Run { cron: string; datetime: string; scheduledDatetime: string; cpuTimeUs: number; status: string }

/** The latest runs of all triggers of a Worker, the newest first. */
function usePast(name: string, enabled: boolean) {
  const account = useAccount();
  return useApi(['worker-cron-runs', account.id, name], async () => {
    const now = Date.now();
    const data = await graphql<{ viewer: { accounts: { runs: Run[] }[] } }>(
      `query WorkerCrons($account: string, $name: string, $since: string, $until: string) {
        viewer { accounts(filter: { accountTag: $account }) {
          runs: workersInvocationsScheduled(limit: ${PAST}, orderBy: [datetime_DESC], filter: { scriptName: $name, datetime_geq: $since, datetime_leq: $until }) { cron datetime scheduledDatetime cpuTimeUs status }
        } }
      }`,
      { account: account.id, name, since: new Date(now - 30 * 86_400_000).toISOString(), until: new Date(now).toISOString() },
    );
    return data.viewer.accounts[0]?.runs ?? [];
  }, { enabled });
}

const Status = ({ status }: { status: string }) => (status === 'success' ? <span className="muted">Success</span> : <Badge status="failed" label={outcomeLabel(status) || status} />);

/** When a Worker runs by itself: next time, last time, and all times before. */
export function CronCard({ name, path }: { name: string; path: string }) {
  const account = useAccount();
  const key = ['worker-crons', account.id, name];
  const load = async () => (await get<{ schedules: { cron: string }[] }>(`${path}/schedules`)).schedules;
  const query = useApi(key, load);
  const past = usePast(name, !!query.data?.length);
  const [dialog, setDialog] = useState<{ old?: string } | 'past' | null>(null);
  const save = useAction(async ({ old, cron }: { old?: string; cron?: string }) => {
    // The whole list is replaced, so the change is made to the one that Cloudflare has now.
    const now = (await load()).map((c) => c.cron);
    if (old && !now.includes(old)) throw new Error('This trigger was changed elsewhere in the meantime, so nothing was saved.');
    const next = new Set(old ? now.flatMap((c) => (c === old ? (cron ? [cron] : []) : [c])) : [...now, cron!]);
    await call({ method: 'PUT', path: `${path}/schedules`, body: [...next].map((c) => ({ cron: c })) });
  }, { success: 'Schedule updated', refresh: [key], needs: NEEDS, onDone: () => setDialog((now) => (now === 'past' ? now : null)) });
  const list = query.data ?? [], now = Date.now();
  return (
    <Card title="Cron triggers" actions={<>{list.length > 0 && <Button onClick={() => setDialog('past')}><History size={14} /> Past runs</Button>}<Button disabled={!query.data || save.isPending} onClick={() => setDialog({})}><Plus size={14} /> Add trigger</Button></>}>
      <Async query={query} rows={2} needs={NEEDS}>
        {() => !list.length ? <Empty title="Not scheduled">Cron triggers run the Worker at set times, in UTC.</Empty> : list.map(({ cron }) => {
          const [next] = nextRuns(cron, 1, now), last = past.data?.find((r) => r.cron === cron);
          return (
            <div key={cron} className="setting">
              <div className="grow">
                <span className="row"><Clock size={14} className="faint" /><span className="mono">{cron}</span></span>
                <p>{next ? <span title={dateTime(next)}>Runs {ago(next, now)}</span> : 'Runs in UTC'}{last && <span title={dateTime(last.datetime)}>. Last run {ago(last.datetime, now)}{last.status !== 'success' && <>: <span className="wk-bad">{outcomeLabel(last.status) || last.status}</span></>}</span>}</p>
              </div>
              <span className="row" style={{ gap: 2 }}>
                <IconButton label={`Edit ${cron}`} disabled={save.isPending} onClick={() => setDialog({ old: cron })}><Pencil size={14} /></IconButton>
                <IconButton label={`Delete ${cron}`} danger disabled={save.isPending} onClick={async () => {
                  if (await ask({ title: 'Delete this trigger?', body: <><span className="mono">{cron}</span><br />The Worker no longer runs at these times.</>, action: 'Delete trigger' })) save.mutate({ old: cron });
                }}><Trash2 size={14} /></IconButton>
              </span>
            </div>
          );
        })}
      </Async>
      {dialog === 'past' && (
        <Dialog wide loose title={`Past runs of ${name}`} onClose={() => setDialog(null)} footer={<Button kind="primary" onClick={() => setDialog(null)}>Close</Button>}>
          <Figures query={past} what="past runs" needs="Account Analytics Read">
            {(runs) => !runs.length ? <Empty title="No runs in 30 days">New runs appear here a few minutes after they happened.</Empty> : (
              <>
                <div className="table-wrap">
                  <table>
                    <thead><tr><th>Started</th><th>Trigger</th><th>Result</th><th className="num">Late by</th><th className="num">CPU time</th></tr></thead>
                    <tbody>{runs.map((r, i) => <tr key={i}><td>{dateTime(r.datetime)}</td><td className="mono">{r.cron || dash}</td><td><Status status={r.status} /></td><td className="num">{took(Math.max(0, Date.parse(r.datetime) - Date.parse(r.scheduledDatetime)))}</td><td className="num">{took(r.cpuTimeUs / 1000)}</td></tr>)}</tbody>
                  </table>
                </div>
                <p className="small muted">{runs.length >= PAST ? `The latest ${PAST} runs.` : `${num(runs.length)} run${runs.length === 1 ? '' : 's'} in 30 days.`} The newest ones can still be missing.</p>
              </>
            )}
          </Figures>
        </Dialog>
      )}
      {dialog && dialog !== 'past' && <CronDialog old={dialog.old} taken={list.map((c) => c.cron)} busy={save.isPending} onClose={() => setDialog(null)} onSave={(cron) => save.mutate({ old: dialog.old, cron })} />}
    </Card>
  );
}

const EXAMPLES: [cron: string, label: string][] = [['*/30 * * * *', 'Every 30 minutes'], ['0 * * * *', 'Every hour'], ['0 3 * * *', 'Every day at 3:00'], ['0 9 * * mon', 'Every Monday at 9:00']];

function CronDialog({ old, taken, busy, onClose, onSave }: { old?: string; taken: string[]; busy: boolean; onClose: () => void; onSave: (cron: string) => void }) {
  const [text, setText] = useState(old ?? ''), [tried, setTried] = useState(0);
  const cron = text.trim().split(/\s+/).join(' '), problem = cronProblem(cron) ?? (cron !== old && taken.includes(cron) ? 'This Worker already has this trigger.' : null), next = problem ? [] : nextRuns(cron, 3);
  return (
    <Dialog title={old ? 'Edit cron trigger' : 'Add cron trigger'} stay={busy} onClose={() => { if (!busy) onClose(); }} onSubmit={() => (problem ? setTried(tried + 1) : cron === old ? onClose() : onSave(cron))} footer={<><Button disabled={busy} onClick={onClose}>Cancel</Button><Button type="submit" kind="primary" busy={busy}>{old ? 'Save trigger' : 'Add trigger'}</Button></>}>
      <Field label="Cron expression" hint="Minute, hour, day of month, month and weekday, in UTC."><input className="mono" value={text} placeholder="*/30 * * * *" spellCheck={false} onChange={(e) => setText(e.target.value)} /></Field>
      <div className="row wrap">{EXAMPLES.map(([value, label]) => <button key={value} type="button" className="filter" onClick={() => setText(value)}><span>{label}</span></button>)}</div>
      {next.length > 0 && <div className="inset"><p className="small muted">The next runs, in your local time</p>{next.map((t) => <p key={t}>{dateTime(t)}</p>)}</div>}
      <p className="small muted">A change can take up to 15 minutes until it counts everywhere.</p>
      <FormError error={tried > 0 ? problem : null} attempt={tried} />
    </Dialog>
  );
}
