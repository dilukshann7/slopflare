import { keepPreviousData, useInfiniteQuery } from '@tanstack/react-query';
import { CircleStop, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { SECTIONS } from '../data/resources';
import { useAccount } from '../lib/account';
import { call, enc, get, useAction, type CfError } from '../lib/api';
import { canStop, isActive, isOver, RUN_STATUS, STARTED_BY } from '../lib/compute';
import { chunks } from '../lib/email';
import { ago, dateTime, num } from '../lib/format';
import type { Action, Row } from '../lib/resource';
import { go } from '../lib/route';
import { ask, Async, Badge, Button, Card, Empty, IconButton } from '../ui/kit';
import { rowActions } from '../ui/resource';
import { usePolling } from './compute-parts';
import './dns-many.css';
import './storage.css';

const NEEDS = 'Workers Scripts';
const FILTERS = ['running', 'queued', 'waiting', 'paused', 'complete', 'errored', 'terminated'];
const PERIODS: [hours: number, label: string][] = [[0, 'Any time'], [1, 'Last hour'], [24, 'Last 24 hours'], [168, 'Last 7 days'], [720, 'Last 30 days']];
const PER_PAGE = 100;
export const runsKey = (account: string, name: string) => ['workflow-runs', account, name];
const count = (n: number) => `${num(n)} run${n === 1 ? '' : 's'}`;

/** Cloudflare stops runs in the background, and only one group of them at a time. */
async function settled(path: string) {
  for (let n = 0; n < 60; n++) {
    if ((await get<{ status: string }>(`${path}/terminate`)).status !== 'running') return;
    await new Promise((done) => setTimeout(done, 2000));
  }
  throw new Error('Cloudflare is still stopping the first of these runs. Look at the list again in some minutes, and stop the others then.');
}

/** All runs of a workflow, with a selection to end or delete many of them. */
export function WorkflowRuns({ name, onChanged }: { name: string; onChanged: () => Promise<unknown> }) {
  const account = useAccount(), path = `/accounts/${account.id}/workflows/${enc(name)}/instances`, key = runsKey(account.id, name);
  const [status, setStatus] = useState(''), [period, setPeriod] = useState({ hours: 0, since: '' }), [direction, setDirection] = useState<'desc' | 'asc'>('desc'), [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const def = SECTIONS.workflows[0].child!({ name });
  const query = useInfiniteQuery<{ rows: Row[]; cursor?: string }, CfError, { rows: Row[]; more: boolean }, unknown[], string | undefined>({
    queryKey: [...key, status, period.since, direction],
    queryFn: async ({ pageParam }) => {
      const { result, resultInfo } = await call<Row[]>({ path, query: { per_page: PER_PAGE, direction, status: status || undefined, date_start: period.since || undefined, cursor: pageParam } });
      return { rows: result ?? [], cursor: (resultInfo as { cursor?: string } | undefined)?.cursor };
    },
    initialPageParam: undefined,
    getNextPageParam: ({ rows, cursor }) => (rows.length < PER_PAGE ? undefined : cursor || undefined),
    // A run that starts while pages are loaded moves the others.
    select: ({ pages }) => ({ rows: [...new Map(pages.flatMap((p) => p.rows).map((r) => [r.id, r])).values()], more: pages.length > 0 }),
    placeholderData: keepPreviousData,
  });
  const rows = query.data?.rows ?? [], chosen = rows.filter((r) => picked.has(r.id)), toStop = chosen.filter((r) => canStop(r.status)), toDelete = chosen.filter((r) => isOver(r.status));
  // Every page would be asked for again, so a long list stays as it is until somebody loads it anew.
  const live = rows.some((r) => isActive(r.status)) && rows.length <= PER_PAGE;
  usePolling(`${account.id}/${name}`, live, 10_000, () => Promise.all([query.refetch(), onChanged()]));

  const refresh = [key];
  const change = useAction(({ row, action }: { row: Row; action: Action }) => call({ method: action.method, path: `${path}/${enc(row.id)}/status`, body: action.fixed }), { success: (v) => v.action.done!, refresh, needs: NEEDS, onDone: () => void onChanged() });
  const remove = useAction((id: string) => call({ method: 'DELETE', path: `${path}/${enc(id)}` }), { success: 'Run deleted', refresh, needs: NEEDS, onDone: () => void onChanged() });
  const stopMany = useAction(async (ids: string[]) => {
    for (const [i, part] of chunks(ids, PER_PAGE).entries()) {
      if (i) await settled(path);
      const { result } = await call<{ status: string }>({ method: 'POST', path: `${path}/batch/terminate`, body: part });
      if (result?.status === 'already_running') throw new Error('Cloudflare is still stopping other runs of this workflow. Wait a minute, and then try again.');
    }
  }, { success: (ids) => `Stopping ${count(ids.length)}`, refresh, needs: NEEDS, onDone: () => { setPicked(new Set()); void onChanged(); } });
  const removeMany = useAction(async (ids: string[]) => {
    let gone = 0;
    const failed: { message: string }[] = [];
    for (const part of chunks(ids, PER_PAGE)) {
      const { result } = await call<{ deleted: { id: string }[]; errors: { message: string }[] }>({ method: 'POST', path: `${path}/batch/delete`, body: { instances: part } });
      gone += result?.deleted.length ?? 0;
      failed.push(...(result?.errors ?? []));
    }
    if (failed.length) throw new Error(`${count(gone)} ${gone === 1 ? 'was' : 'were'} deleted, but ${num(failed.length)} could not be. Cloudflare said: ${failed[0].message}`);
  }, { success: (ids) => `${count(ids.length)} deleted`, refresh, needs: NEEDS, onDone: () => { setPicked(new Set()); void onChanged(); } });

  const act = async (row: Row, action: Action) => {
    if (!action.confirm || (await ask({ title: `${action.label} this run?`, body: action.confirm, action: `${action.label} run` }))) change.mutate({ row, action });
  };
  const show = (next: () => void) => { setPicked(new Set()); next(); };
  const toggle = (id: string) => { const next = new Set(picked); if (!next.delete(id)) next.add(id); setPicked(next); };
  const busy = stopMany.isPending || removeMany.isPending, filtered = !!status || !!period.hours;
  return (
    <Card title={<><h2>Runs</h2>{rows.length > 0 && <span className="count">{num(rows.length)}{query.hasNextPage && '+'}</span>}</>} actions={(
      <>
        <select aria-label="Show runs with this status" value={status} onChange={(e) => show(() => setStatus(e.target.value))}><option value="">Every status</option>{FILTERS.map((id) => <option key={id} value={id}>{RUN_STATUS[id]}</option>)}</select>
        <select aria-label="Show runs of this period" value={period.hours} onChange={(e) => { const hours = Number(e.target.value); show(() => setPeriod({ hours, since: hours ? new Date(Date.now() - hours * 3_600_000).toISOString() : '' })); }}>{PERIODS.map(([hours, label]) => <option key={hours} value={hours}>{label}</option>)}</select>
        <select aria-label="Order of the runs" value={direction} onChange={(e) => show(() => setDirection(e.target.value as 'desc'))}><option value="desc">Newest first</option><option value="asc">Oldest first</option></select>
      </>
    )}>
      <Async query={query} needs={NEEDS} rows={8}>
        {() => !rows.length ? <Empty title={filtered ? 'No run matches' : 'No runs yet'}>{filtered ? 'Choose another status or a longer period.' : def.about}</Empty> : (
          <>
            <div className="table-wrap">
              <table>
                <thead><tr><th className="s-check"><input type="checkbox" aria-label="Select all runs in the list" checked={chosen.length === rows.length} ref={(el) => { if (el) el.indeterminate = chosen.length > 0 && chosen.length < rows.length; }} onChange={() => setPicked(chosen.length === rows.length ? new Set() : new Set(rows.map((r) => r.id)))} /></th><th>Run</th><th>Status</th><th>Started by</th><th>Started</th><th>Ended</th><th><span className="sr">Actions</span></th></tr></thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.id}>
                      <td className="s-check"><input type="checkbox" aria-label={`Select ${r.id}`} checked={picked.has(r.id)} onChange={() => toggle(r.id)} /></td>
                      <td className="mono"><div className="cell" title={r.id}><button type="button" className="link" onClick={() => go('workflows', 'workflows', name, r.id)}>{r.id}</button></div></td>
                      <td><Badge status={r.status} label={RUN_STATUS[r.status] ?? r.status} /></td>
                      <td>{STARTED_BY[r.trigger_source] ?? r.trigger_source ?? '–'}</td>
                      <td title={dateTime(r.started_on)}>{ago(r.started_on)}</td>
                      <td title={dateTime(r.ended_on)}>{ago(r.ended_on)}</td>
                      <td className="end">{rowActions(def, r, act)}{isOver(r.status) && <IconButton label={`Delete ${r.id}`} title="Delete" danger onClick={async () => { if (await ask({ title: 'Delete this run?', body: def.remove!.warning as string, action: 'Delete run' })) remove.mutate(r.id); }}><Trash2 size={15} /></IconButton>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className={`table-foot ${chosen.length ? 'many-foot' : ''}`}>
              {chosen.length ? (
                <>
                  <span>{num(chosen.length)} selected</span>
                  <span className="row wrap">
                    <Button disabled={busy} onClick={() => setPicked(new Set())}>Clear</Button>
                    {toStop.length > 0 && <Button busy={stopMany.isPending} disabled={busy} onClick={async () => { if (await ask({ title: `Stop ${count(toStop.length)}?`, body: `They end now and cannot be resumed, and finished steps are not undone.${toStop.length < chosen.length ? ' The other selected runs have ended already.' : ''}`, action: `Stop ${count(toStop.length)}` })) stopMany.mutate(toStop.map((r) => r.id)); }}><CircleStop size={14} /> Stop {count(toStop.length)}</Button>}
                    {toDelete.length > 0 && <Button kind="danger" busy={removeMany.isPending} disabled={busy} onClick={async () => { if (await ask({ title: `Delete ${count(toDelete.length)}?`, body: `They disappear with the results of all of their steps. This cannot be undone.${toDelete.length < chosen.length ? ' The other selected runs have not ended yet, so they stay.' : ''}`, action: `Delete ${count(toDelete.length)}` })) removeMany.mutate(toDelete.map((r) => r.id)); }}><Trash2 size={14} /> Delete {count(toDelete.length)}</Button>}
                  </span>
                </>
              ) : <span>{live ? 'This list updates by itself.' : `${num(rows.length)} loaded.`}</span>}
              {query.hasNextPage && <Button busy={query.isFetchingNextPage} onClick={() => query.fetchNextPage()}>Load more</Button>}
            </div>
          </>
        )}
      </Async>
    </Card>
  );
}
