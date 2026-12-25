import { useInfiniteQuery } from '@tanstack/react-query';
import { Check, ChevronLeft, ChevronRight, CircleAlert, EyeOff, Repeat, RotateCcw } from 'lucide-react';
import { useState } from 'react';
import { useAccount } from '../lib/account';
import { call, enc, get, useAction, useApi, type CfError } from '../lib/api';
import { ago, dash, dateTime, num } from '../lib/format';
import { ISSUE_STATUS, mechanism, millis, stackOnly, startOf, took, type Issue, type IssueStatus, type Occurrence } from '../lib/observability';
import { recordingOf } from '../lib/recording';
import { go } from '../lib/route';
import { Figures, Tile } from '../ui/figures';
import { Async, Badge, Button, Card, Empty, IconButton, Page, Segmented, StaleNote } from '../ui/kit';
import { Words } from './observability-events';
import { lookFor, READ, telemetry, useForget, useScripts, WRITE } from './observability-parts';
import './observability.css';

const BADGE: Record<IssueStatus, string> = { active: 'error', resolved: 'success', ignored: 'off' };
const Status = ({ status }: { status: IssueStatus }) => <Badge status={BADGE[status] ?? 'unknown'} label={ISSUE_STATUS[status] ?? status} />;
const keysOf = (account: string) => [['issues', account], ['issue', account]];

interface Summary { activeIssues: number; activeOccurrences: number; resolvedIssues: number; /** When it was. */ lastIssue: number | null }
const PER_PAGE = 50;

/* ---------- The list ---------- */

export function IssuesView() {
  const account = useAccount();
  const scripts = useScripts();
  const [status, setStatus] = useState<IssueStatus | 'all'>('active'), [words, setWords] = useState(''), [service, setService] = useState(''), [order, setOrder] = useState<'lastObserved' | 'count' | 'firstObserved'>('lastObserved');
  const path = `${telemetry(account.id)}/issues`;
  const summary = useApi(['issues', account.id, 'summary', service], () => get<Summary>(`${path}/summary`, service ? { service } : {}), { keep: true });
  const list = useInfiniteQuery<{ rows: Issue[]; total: number; pages: number; page: number }, CfError, { rows: Issue[]; total: number; pages: number; page: number }[], unknown[], number>({
    queryKey: ['issues', account.id, 'list', status, words, service, order],
    queryFn: async ({ pageParam }) => {
      const { result, resultInfo } = await call<Issue[]>({ path, query: { page: pageParam, perPage: PER_PAGE, order: 'desc', orderBy: order, ...(status === 'all' ? {} : { status }), ...(words ? { search: words.slice(0, 256) } : {}), ...(service ? { service } : {}) } });
      return { rows: result ?? [], page: pageParam, total: resultInfo?.total_count ?? result?.length ?? 0, pages: resultInfo?.total_pages ?? 1 };
    },
    initialPageParam: 1,
    getNextPageParam: ({ page, pages }) => (page < pages ? page + 1 : undefined),
    select: ({ pages }) => pages,
    placeholderData: (old) => old,
  });
  const rows = [...new Map(list.data?.flatMap((p) => p.rows).map((i) => [i.id, i])).values()], total = list.data?.[0]?.total ?? 0;
  const change = useStatus();
  const watched = scripts.data?.filter((s) => recordingOf(s.observability).issues) ?? [];
  return (
    <div className="stack">
      <Figures query={summary} what="how many issues there are">
        {(s) => (
          <div className="tiles">
            <Tile label="Active issues" value={num(s.activeIssues)} note={s.activeIssues ? `${num(s.activeOccurrences)} time${s.activeOccurrences === 1 ? '' : 's'} in total` : 'Nothing to look at'} />
            <Tile label="Last issue" value={s.lastIssue ? ago(millis(s.lastIssue)) : dash} note={s.lastIssue ? dateTime(millis(s.lastIssue)) : 'None so far'} />
            <Tile label="Resolved" value={num(s.resolvedIssues)} note="They open again if the error comes back" />
          </div>
        )}
      </Figures>
      <div className="ob-bar">
        <Words value={words} onChange={setWords} placeholder="Search issues" />
        <Segmented label="Status" value={status} onChange={setStatus} options={[...(Object.entries(ISSUE_STATUS) as [IssueStatus, string][]), ['all', 'All']]} />
        <select aria-label="Worker" value={service} onChange={(e) => setService(e.target.value)}><option value="">All Workers</option>{scripts.data?.map((s) => <option key={s.id} value={s.id}>{s.id}</option>)}</select>
        <select aria-label="Sort by" value={order} onChange={(e) => setOrder(e.target.value as typeof order)}><option value="lastObserved">Last seen first</option><option value="firstObserved">Newest first</option><option value="count">Most common first</option></select>
      </div>
      <Card title={<><h2>Issues</h2>{total > 0 && <span className="count">{num(total)}</span>}</>}>
        <Async query={list} rows={6} needs={READ}>
          {() => !rows.length ? (
            words || service || (status !== 'active' && status !== 'all') ? <Empty title="No issue matches">Try other words, another Worker or another status.</Empty>
              : watched.length ? <Empty title={status === 'active' ? 'No active issues' : 'No issues yet'}>{watched.length === 1 ? <><b>{watched[0].id}</b> is watched</> : `${watched.length} Workers are watched`}. A new error shows up here within a few minutes.</Empty>
              : <Empty title="Issues are off" action={<Button kind="primary" onClick={() => go('observability', 'recording')}>Choose what is recorded</Button>}>Cloudflare can put the errors of a Worker together, so that you see each problem once: how often it happens, since when, and in which line of code. It needs no logs. Turn it on for each Worker.</Empty>
          ) : (
            <div className="table-wrap">
              <table>
                <thead><tr><th>Problem</th><th>Worker</th><th className="num">Times</th><th>First seen</th><th>Last seen</th><th>Status</th><th><span className="sr">Actions</span></th></tr></thead>
                <tbody>
                  {rows.map((i) => (
                    <tr key={i.id}>
                      <td className="ob-fill"><div className="cell"><button type="button" className="link" title={i.title} onClick={() => go('observability', 'issues', i.id)}>{i.title}</button></div></td>
                      <td className="muted"><div className="cell" title={i.service}>{i.service}</div></td>
                      <td className="num">{num(i.count)}</td>
                      <td className="muted" title={dateTime(millis(i.firstObserved))}>{ago(millis(i.firstObserved))}</td>
                      <td className="muted" title={dateTime(millis(i.lastObserved))}>{ago(millis(i.lastObserved))}</td>
                      <td><Status status={i.status} /></td>
                      <td className="end">{i.status === 'active' ? <IconButton label={`Mark as resolved: ${i.title}`} disabled={change.isPending} onClick={() => change.mutate({ id: i.id, status: 'resolved' })}><Check size={15} /></IconButton> : <IconButton label={`Open again: ${i.title}`} disabled={change.isPending} onClick={() => change.mutate({ id: i.id, status: 'active' })}><RotateCcw size={14} /></IconButton>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Async>
        {rows.length > 0 && <div className="table-foot"><span>{num(rows.length)} of {num(total)}</span>{list.hasNextPage && <Button busy={list.isFetchingNextPage} onClick={() => list.fetchNextPage()}>Load more</Button>}</div>}
      </Card>
      {rows.length > 0 && scripts.data && watched.length < scripts.data.length && <p className="small muted">{watched.length} of {scripts.data.length} Workers are watched for issues. <button type="button" className="link go" onClick={() => go('observability', 'recording')}>Choose what is recorded</button></p>}
    </div>
  );
}

const DONE: Record<IssueStatus, string> = { active: 'Issue is active again', resolved: 'Marked as resolved', ignored: 'Issue is ignored' };
function useStatus() {
  const account = useAccount();
  return useAction(({ id, status }: { id: string; status: IssueStatus }) => call({ method: 'PATCH', path: `${telemetry(account.id)}/issues/${enc(id)}`, body: { status } }), { success: ({ status }) => DONE[status], refresh: keysOf(account.id), needs: WRITE });
}

/* ---------- One issue ---------- */

export function IssuePage({ id }: { id: string }) {
  const account = useAccount();
  useForget('occurrences', account.id, id);
  const query = useApi(['issue', account.id, id], async () => (await get<{ issue: Issue }>(`${telemetry(account.id)}/issues/${enc(id)}`)).issue);
  const change = useStatus(), issue = query.data, set = (status: IssueStatus) => change.mutate({ id, status });
  return (
    // Its title is the text of an error, and the names of pages that were open are saved.
    <Page
      title={issue?.title ?? (query.isLoading ? '\u00a0' : 'Issue')} name={issue ? `Issue in ${issue.service}` : ''} sub={issue && <>{issue.service}, {ISSUE_STATUS[issue.status]?.toLowerCase() ?? issue.status}</>} back={{ label: 'Issues', onClick: () => go('observability', 'issues') }}
      actions={issue && (issue.status === 'active' ? <><Button busy={change.isPending} onClick={() => set('ignored')}><EyeOff size={14} /> Ignore</Button><Button kind="primary" busy={change.isPending} onClick={() => set('resolved')}><Check size={14} /> Mark as resolved</Button></> : <Button busy={change.isPending} onClick={() => set('active')}><RotateCcw size={14} /> Open again</Button>)}
    >
      <Async query={query} bare rows={8} needs={READ}>
        {(i) => (
          <div className="stack">
            <div className="tiles">
              <Tile label={<><CircleAlert size={14} /> Status</>} value={<span className="ob-word">{ISSUE_STATUS[i.status] ?? i.status}</span>} note={i.status === 'ignored' ? 'Stays ignored when it happens again' : i.status === 'resolved' ? 'Opens again if it comes back' : `Since ${dateTime(millis(i.statusUpdated))}`} />
              <Tile label={<><Repeat size={14} /> Times</>} value={num(i.count)} note="Since it was first seen" />
              <Tile label="First seen" value={ago(millis(i.firstObserved))} note={dateTime(millis(i.firstObserved))} />
              <Tile label="Last seen" value={ago(millis(i.lastObserved))} note={dateTime(millis(i.lastObserved))} />
            </div>
            <Occurrences issue={i} />
          </div>
        )}
      </Async>
    </Page>
  );
}

/** Each time that the error happened, the newest first. They are private data of visitors, so they are gone with the page. */
function Occurrences({ issue }: { issue: Issue }) {
  const account = useAccount();
  const [at, setAt] = useState(0);
  const query = useInfiniteQuery<{ rows: Occurrence[]; next?: string }, CfError, { rows: Occurrence[]; next?: string }[], unknown[], string | undefined>({
    queryKey: ['occurrences', account.id, issue.id],
    queryFn: async ({ pageParam }) => {
      const { result, resultInfo } = await call<Occurrence[]>({ path: `${telemetry(account.id)}/issues/${enc(issue.id)}/occurrences`, query: { per_page: 25, ...(pageParam ? { cursor: pageParam } : {}) } });
      return { rows: result ?? [], next: resultInfo?.cursors?.after || undefined };
    },
    initialPageParam: undefined,
    getNextPageParam: ({ next }) => next,
    select: ({ pages }) => pages,
    staleTime: Infinity,
  });
  const rows = query.data?.flatMap((p) => p.rows) ?? [], one = rows[Math.min(at, rows.length - 1)], more = at < rows.length - 1 || query.hasNextPage;
  const older = async () => {
    if (at < rows.length - 1) return setAt(at + 1);
    const res = await query.fetchNextPage();
    if ((res.data?.flatMap((p) => p.rows).length ?? 0) > at + 1) setAt(at + 1);
  };
  return (
    <Card
      title={<><h2>{at ? 'An earlier time' : 'The last time'}</h2>{one && <span className="count">{dateTime(one.timestamp)}</span>}</>}
      actions={rows.length > 0 && <><span className="small muted">{num(at + 1)} of {num(rows.length)}{query.hasNextPage ? ' or more' : ''}</span><IconButton label="Newer" disabled={!at} onClick={() => setAt(at - 1)}><ChevronLeft size={16} /></IconButton><IconButton label="Earlier" disabled={!more || query.isFetchingNextPage} onClick={older}><ChevronRight size={16} /></IconButton></>}
    >
      <Async query={query} rows={6} needs={READ}>{() => (one ? <Details key={one.id} one={one} /> : <Empty title="No details left">Cloudflare keeps the details of an error for 7 days. This one did not happen since then.</Empty>)}</Async>
      {query.isFetchNextPageError && <StaleNote query={{ ...query, isRefetchError: true }} />}
    </Card>
  );
}

function Details({ one }: { one: Occurrence }) {
  const account = useAccount();
  const { error, invocation: run, worker, trail = [], context = {}, request } = one, stack = stackOnly(error.stack);
  const facts: [string, string | number | undefined][] = [
    ['Started by', startOf(run)], ['Status code', run.statusCode], ['Found as', mechanism(error.mechanism)], ['Version', worker.scriptVersion && [worker.scriptVersion.id.slice(0, 8), worker.scriptVersion.tag].filter(Boolean).join(', ')], ['Entrypoint', worker.entrypoint],
    ['Runs in', worker.executionModel === 'durableObject' ? 'Durable Object' : undefined], ['Ray ID', run.rayId], ['Request ID', run.id], ['User', context?.user], ['Account', context?.account], ['Session', context?.session],
  ];
  const headers = Object.entries(request?.headers ?? {});
  return (
    <div className="card-body stack">
      <div className="wk-crash ob-stack"><b>{error.name}: {error.message}</b>{stack && `\n${stack}`}</div>
      <div className="ob-two">
        <section>
          <h3>What happened before</h3>
          {trail.length ? (
            <ol className="ob-trail">
              {trail.map((t, i) => <li key={i} className={t.type === 'log' ? t.level : 'step'}><time>{t.timestamp <= one.timestamp ? `\u2212${took(one.timestamp - t.timestamp)}` : `+${took(t.timestamp - one.timestamp)}`}</time><span className="level">{t.type === 'log' ? t.level : 'step'}</span><span className="text">{t.type === 'log' ? t.message : `${t.name}${t.ongoing ? ', still running' : ''}`}</span></li>)}
            </ol>
          ) : <p className="muted small">Nothing was logged before the error.</p>}
        </section>
        <section>
          <h3>Details</h3>
          <dl className="ob-facts one">{facts.filter(([, v]) => v).map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
          {headers.length > 0 && <details className="ob-headers"><summary>{num(headers.length)} request header{headers.length === 1 ? '' : 's'}</summary><dl className="ob-facts one">{headers.map(([name, value]) => <div key={name}><dt>{name}</dt><dd>{value}</dd></div>)}</dl></details>}
        </section>
      </div>
      <div className="row wrap">
        <Button onClick={() => { lookFor(account.id, undefined, { filters: [{ field: 'request', op: 'is', value: run.id }] }, 168); go('observability'); }}>Show this request in the logs</Button>
        {run.traceId && <Button onClick={() => go('observability', 'traces', run.traceId!)}>Open its trace</Button>}
        <Button onClick={() => go('workers', worker.scriptName, 'deployments')}>Deployments of {worker.scriptName}</Button>
      </div>
    </div>
  );
}
