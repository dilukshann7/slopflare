import { keepPreviousData, useInfiniteQuery } from '@tanstack/react-query';
import { CircleStop, RefreshCw } from 'lucide-react';
import { useState } from 'react';
import { endReason, every, hasSource, isRunning, lineTime, type Job } from '../lib/ai-search';
import { call, enc, useAction, type CfError } from '../lib/api';
import { ago, dash, dateTime, num } from '../lib/format';
import { ask, Async, Badge, Button, Card, Dialog, Empty, IconButton } from '../ui/kit';
import { NEEDS, open, useIndexNow, useInstance, type SearchTabProps } from './ai-search-data';
import { usePolling } from './compute-parts';

const PAGE = 50;
const badgeOf = (job: Job) => (isRunning(job) ? 'running' : !job.ended_at ? 'queued' : /fail|error/i.test(job.end_reason ?? '') ? 'error' : /cancel/i.test(job.end_reason ?? '') ? 'cancelled' : 'complete');
const span = (job: Job) => {
  if (!job.started_at) return dash;
  const s = Math.max(0, ((job.ended_at ? Date.parse(job.ended_at) : Date.now()) - Date.parse(job.started_at)) / 1000);
  return s < 60 ? `${Math.round(s)} s` : s < 3600 ? `${Math.floor(s / 60)} min ${Math.round(s % 60)} s` : `${Math.floor(s / 3600)} h ${Math.round((s % 3600) / 60)} min`;
};

/** When Cloudflare looked for new and changed files, and what came of it. */
export function SearchRuns({ instance: i, space }: SearchTabProps) {
  const { path, key } = useInstance(space, i.id), run = useIndexNow(space, i.id), source = hasSource(i);
  const [shown, setShown] = useState<string | null>(null);
  const list = useInfiniteQuery<{ jobs: Job[]; page: number }, CfError, Job[], unknown[], number>({
    queryKey: [...key, 'jobs'], initialPageParam: 1, enabled: source, placeholderData: keepPreviousData,
    queryFn: async ({ pageParam }) => ({ jobs: (await call<Job[]>({ path: `${path}/jobs`, query: { page: pageParam, per_page: PAGE } })).result ?? [], page: pageParam }),
    getNextPageParam: ({ jobs, page }) => (jobs.length === PAGE ? page + 1 : undefined),
    select: (data) => data.pages.flatMap((p) => p.jobs),
  });
  const jobs = list.data ?? [], job = jobs.find((j) => j.id === shown);
  usePolling(`ai-search-jobs-${space}-${i.id}`, jobs.some((j) => !j.ended_at), 5000, list.refetch);
  const cancel = useAction((id: string) => call({ method: 'PATCH', path: `${path}/jobs/${enc(id)}`, body: { action: 'cancel' } }), { success: 'The run is stopped', refresh: [key], needs: NEEDS });
  const stop = async (id: string) => { if (await ask({ title: 'Stop this run?', body: 'Files that are already indexed stay. The others wait for the next run.', action: 'Stop run' })) cancel.mutate(id); };
  if (!source) return <Card><Empty title="Uploaded files need no runs" action={<Button onClick={() => open(space, i.id, 'files')}>Show files</Button>}>Each file is indexed as soon as it is uploaded. Runs are for websites, buckets and databases, which change by themselves.</Empty></Card>;
  const button = <Button kind="primary" busy={run.busy} onClick={run.start}>{!run.busy && <RefreshCw size={14} />} Index now</Button>;
  return (
    <div className="stack">
      <Card title={<><h2>Runs</h2></>}>
        <Async query={{ data: list.data, error: list.error, isRefetchError: list.isRefetchError, dataUpdatedAt: list.dataUpdatedAt, refetch: list.refetch }} needs={NEEDS} rows={6}>
          {() => !jobs.length ? <Empty title="No run yet" action={button}>A run looks for new and changed files, and indexes them.</Empty> : (
            <>
              <div className="table-wrap">
                <table>
                  <thead><tr><th>Started</th><th>By</th><th>Result</th><th className="num">Took</th><th><span className="sr">Actions</span></th></tr></thead>
                  <tbody>
                    {jobs.map((j) => {
                      const when = j.started_at ? dateTime(j.started_at) : 'Not yet';
                      return (
                        <tr key={j.id}>
                          <td><button className="link" title={j.id} onClick={() => setShown(j.id)}>{when}</button>{j.started_at && <div className="small faint">{ago(j.started_at)}</div>}</td>
                          <td>{j.source === 'user' ? 'A person or an app' : 'Schedule'}{j.description && <div className="small faint cell" title={j.description}>{j.description}</div>}</td>
                          <td><Badge status={badgeOf(j)} label={endReason(j)} /></td>
                          <td className="num">{span(j)}</td>
                          <td className="end">{!j.ended_at && <IconButton label={`Stop the run of ${when}`} danger disabled={cancel.isPending} onClick={() => stop(j.id)}><CircleStop size={15} /></IconButton>}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              {list.hasNextPage && <div className="table-foot"><span>Showing the latest {num(jobs.length)} runs.</span><Button busy={list.isFetchingNextPage} onClick={() => list.fetchNextPage()}>Show more</Button></div>}
            </>
          )}
        </Async>
      </Card>
      <p className="small muted">{i.paused ? 'No runs start by themselves, because they are paused.' : `${every(i.sync_interval)}, a run starts by itself. If nobody searches for 31 days, Cloudflare pauses that.`} <button type="button" className="link go" onClick={() => open(space, i.id, 'settings')}>Change this</button></p>
      {job && <RunLog job={job} path={path} keyOf={key} onClose={() => setShown(null)} onStop={() => stop(job.id)} />}
    </div>
  );
}

interface Line { id: number; message: string; message_type: number; created_at: number }
const LINES = 500;
function RunLog({ job: j, path, keyOf, onClose, onStop }: { job: Job; path: string; keyOf: unknown[]; onClose: () => void; onStop: () => void }) {
  const [text, setText] = useState('');
  const list = useInfiniteQuery<{ lines: Line[]; page: number }, CfError, Line[], unknown[], number>({
    queryKey: [...keyOf, 'job', j.id], initialPageParam: 1, gcTime: 0,
    queryFn: async ({ pageParam }) => ({ lines: (await call<Line[]>({ path: `${path}/jobs/${enc(j.id)}/logs`, query: { page: pageParam, per_page: LINES } })).result ?? [], page: pageParam }),
    getNextPageParam: ({ lines, page }) => (lines.length === LINES ? page + 1 : undefined),
    select: (data) => data.pages.flatMap((p) => p.lines),
  });
  usePolling(`ai-search-job-${j.id}`, !j.ended_at, 5000, list.refetch);
  return (
    <Dialog wide title={j.started_at ? `Run of ${dateTime(j.started_at)}` : 'Run that waits'} onClose={onClose} footer={<>{!j.ended_at && <Button className="left" kind="danger" onClick={onStop}>Stop run</Button>}<Button kind="primary" onClick={onClose}>Close</Button></>}>
      <dl className="gw-facts">
        <div><dt>Result</dt><dd><Badge status={badgeOf(j)} label={endReason(j)} /></dd></div>
        <div><dt>Started by</dt><dd>{j.source === 'user' ? 'A person or an app' : 'Schedule'}</dd></div>
        <div><dt>Took</dt><dd>{span(j)}</dd></div>
        <div><dt>Ended</dt><dd>{j.ended_at ? dateTime(j.ended_at) : dash}</dd></div>
      </dl>
      <Async query={{ data: list.data, error: list.error, refetch: list.refetch }} needs={NEEDS} bare>
        {(lines) => {
          const found = text ? lines.filter((l) => l.message.toLowerCase().includes(text.toLowerCase())) : lines;
          return !lines.length ? <Empty title="No lines yet">{j.ended_at ? 'Cloudflare wrote nothing about this run.' : 'The first lines appear here in a moment.'}</Empty> : (
            <>
              {lines.length > 12 && <input type="search" aria-label="Find in these lines" placeholder="Find in these lines" value={text} onChange={(e) => setText(e.target.value)} />}
              <ul className="am-log">{found.map((l) => <li key={l.id}><time>{new Date(lineTime(l.created_at)).toLocaleTimeString()}</time><span>{l.message}</span></li>)}</ul>
              {!found.length && <p className="muted">No line has these words.</p>}
              {list.hasNextPage && <div><Button busy={list.isFetchingNextPage} onClick={() => list.fetchNextPage()}>Show more</Button></div>}
            </>
          );
        }}
      </Async>
    </Dialog>
  );
}
