import { Database, Eye, Lightbulb, ListPlus, PackageOpen, SquareTerminal, Timer } from 'lucide-react';
import { useState } from 'react';
import { useAccount } from '../lib/account';
import { plural } from '../lib/ai-search';
import { call, get, useAction, useApi, type CfError } from '../lib/api';
import { ANALYTICS, delta, deltaNote, figures, level, ms, queryHint, type D1Query, type QueryOrder } from '../lib/data-metrics';
import { ago, bytes, dash, num } from '../lib/format';
import { course, finest, pointNames, pointNote, rangeOf, top, type RangeId } from '../lib/ranges';
import { locationName } from '../lib/storage';
import { BarList } from '../ui/chart';
import { ask, Async, Badge, Button, Card, Dialog, Empty, Segmented } from '../ui/kit';
import { Trend, Trends } from '../ui/trend';
import { Code, Web } from './moving-parts';
import { Remarks } from './stores';

const NEEDS = 'D1';

interface Sums { readQueries: number; writeQueries: number; rowsRead: number; rowsWritten: number; queryBatchResponseBytes: number }
interface Times { queryBatchTimeMsP50: number; queryBatchTimeMsP99: number }
interface Figures {
  slots: { sum: Sums; quantiles: Times; dimensions: { slot: string } }[];
  now: { sum: Sums; quantiles: Times }[];
  before: { sum: Sums; quantiles: Times }[];
  regions: { count: number; dimensions: { servedByRegion: string; databaseRole: string } }[];
  storage: { max: { databaseSizeBytes: number }; dimensions: { datetimeHour: string } }[];
}

async function load(account: string, id: string, at: RangeId) {
  const range = rangeOf(at), { since, until, before, firstDay } = range;
  const parts = 'sum { readQueries writeQueries rowsRead rowsWritten queryBatchResponseBytes } quantiles { queryBatchTimeMsP50 queryBatchTimeMsP99 }';
  // On the longest range, the time before is too old for Cloudflare.
  const compare = at !== '30d';
  const data = await figures<Figures>(account, `query D1Metrics($account: string!, $id: string!, $since: Time!, $until: Time!, $day: Date!${compare ? ', $before: Time!' : ''}) {
    viewer { accounts(filter: { accountTag: $account }) {
      slots: d1AnalyticsAdaptiveGroups(limit: 10000, filter: { databaseId: $id, datetime_geq: $since, datetime_leq: $until }) { ${parts} dimensions { slot: ${range.field} } }
      now: d1AnalyticsAdaptiveGroups(limit: 1, filter: { databaseId: $id, datetime_geq: $since, datetime_leq: $until }) { ${parts} }
      ${compare ? `before: d1AnalyticsAdaptiveGroups(limit: 1, filter: { databaseId: $id, datetime_geq: $before, datetime_lt: $since }) { ${parts} }` : ''}
      regions: d1AnalyticsAdaptiveGroups(limit: 100, filter: { databaseId: $id, datetime_geq: $since, datetime_leq: $until }) { count dimensions { servedByRegion databaseRole } }
      storage: d1StorageAdaptiveGroups(limit: 10000, filter: { databaseId: $id, date_geq: $day }, orderBy: [datetimeHour_ASC]) { max { databaseSizeBytes } dimensions { datetimeHour } }
    } }
  }`, { id, since, until, day: firstDay, ...(compare && { before }) });
  return { range, slots: [], now: [], before: [], regions: [], storage: [], ...data } as Figures & { range: typeof range };
}

/** What the database did, which of its queries cost most, and what would help. */
export function D1Metrics({ id, size, range, onQuery }: { id: string; /** Bytes that the database has now. */ size?: number; range: RangeId; onQuery: (sql: string) => void }) {
  const account = useAccount();
  const query = useApi(['d1-metrics', account.id, id, range], () => load(account.id, id, range), { keep: true });
  return (
    <div className="stack">
      <Async query={query} bare needs={ANALYTICS} rows={8}>
        {({ range, slots, now: [now], before: [before], regions, storage }) => {
          const points = pointNames(range), each = finest(range), of = (part: keyof Sums) => course(range, slots, (g) => g.dimensions.slot, (g) => g.sum[part], 'sum');
          const time = (part: keyof Times) => course(each, slots, (g) => g.dimensions.slot, (g) => g.quantiles[part], 'last');
          const compared = (part: keyof Sums) => delta(range, now?.sum[part], before?.sum[part]), note = deltaNote(range);
          const queries = (s?: Sums) => (s ? s.readQueries + s.writeQueries : 0);
          const sizes = level(range, storage, (g) => g.dimensions.datetimeHour, (g) => g.max.databaseSizeBytes);
          return (
            <div className="stack st-six">
              <Trends>
                <Trend title="Rows read" icon={Eye} value={num(now?.sum.rowsRead ?? 0)} delta={compared('rowsRead')} note={note} bars points={points} lines={[{ name: 'Rows read', values: of('rowsRead') }]} />
                <Trend title="Rows written" icon={ListPlus} value={num(now?.sum.rowsWritten ?? 0)} delta={compared('rowsWritten')} note={note} bars points={points} lines={[{ name: 'Rows written', values: of('rowsWritten'), color: 'var(--series-2)' }]} />
                <Trend title="Queries" icon={SquareTerminal} value={num(queries(now?.sum))} delta={before && delta(range, queries(now?.sum), queries(before.sum))} note={now ? `${num(now.sum.writeQueries)} of them write` : 'Nothing ran in this period'} bars points={points} lines={[{ name: 'Read', values: of('readQueries') }, { name: 'Write', values: of('writeQueries') }]} />
                <Trend title="Query time" icon={Timer} value={ms(now?.quantiles.queryBatchTimeMsP50)} delta={now && before && delta(range, now.quantiles.queryBatchTimeMsP50, before.quantiles.queryBatchTimeMsP50)} note={now ? `Median. The slowest 1% took ${ms(now.quantiles.queryBatchTimeMsP99)} or more` : ''} format={ms} points={pointNames(each)} lines={[{ name: 'Median', values: time('queryBatchTimeMsP50') }, { name: 'Slowest 1%', values: time('queryBatchTimeMsP99') }]} />
                <Trend title="Data returned" icon={PackageOpen} value={bytes(now?.sum.queryBatchResponseBytes ?? 0)} delta={compared('queryBatchResponseBytes')} note={note} format={bytes} bars points={points} lines={[{ name: 'Data returned', values: of('queryBatchResponseBytes') }]} />
                <Trend title="Database size" icon={Database} value={bytes(size ?? sizes.at(-1) ?? undefined)} note={sizes.some((s) => s !== null) ? '' : 'No readings in this period'} format={bytes} points={points} lines={[{ name: 'Size', values: sizes, color: 'var(--series-2)' }]} />
              </Trends>
              {new Set(regions.map((r) => r.dimensions.servedByRegion)).size > 1 && <BarList title="Queries by place" empty="" items={top(regions, (r) => `${locationName(r.dimensions.servedByRegion) ?? r.dimensions.servedByRegion}, ${r.dimensions.databaseRole === 'primary' ? 'main database' : 'copy for reading'}`, (r) => r.count)} />}
              <Remarks>{pointNote(range, true)} Query time is only the time inside of D1, without the way to it. Cloudflare bills rows that are read and written.</Remarks>
            </div>
          );
        }}
      </Async>
      <Queries id={id} range={range} onQuery={onQuery} />
      <Failures id={id} range={range} />
      <Indexes id={id} onQuery={onQuery} />
    </div>
  );
}

/* ---------- Queries ---------- */

const ORDERS: [QueryOrder, string][] = [['rows_read', 'Rows read'], ['duration', 'Time'], ['executions', 'Runs']];

function Queries({ id, range, onQuery }: { id: string; range: RangeId; onQuery: (sql: string) => void }) {
  const account = useAccount();
  const [order, setOrder] = useState<QueryOrder>('rows_read');
  const [open, setOpen] = useState<D1Query | null>(null);
  // Cloudflare looks at 7 days at most here.
  const span = range === '30d' ? '7d' : range;
  const query = useApi(['d1-queries', account.id, id, span, order], () => {
    const { since, until } = rangeOf(span);
    return get<D1Query[]>(`/accounts/${account.id}/d1/insights/queries`, { database_id: id, order_by: order, since, until, limit: 25 });
  }, { keep: true });
  const value = (q: D1Query) => (order === 'duration' ? q.total_duration_ms : q[order]);
  return (
    <Card title={<><h2>Queries that cost most</h2>{range === '30d' && <span className="count">Last 7 days</span>}</>} actions={<Segmented label="Sort by" value={order} onChange={setOrder} options={ORDERS} />}>
      <Async query={query} rows={4} needs={`${NEEDS} Read`}>
        {(list) => {
          const most = Math.max(1, ...(list ?? []).map(value));
          return !list?.length ? <Empty title="No queries in this period" /> : (
            <div className="table-wrap"><table>
              <thead><tr><th>Query</th><th><span className="sr">Share</span></th><th className="num">Runs</th><th className="num">Average time</th><th className="num">Rows read</th><th className="num">Returned</th><th className="num">Written</th></tr></thead>
              <tbody>{list.map((q) => (
                <tr key={q.query}>
                  <td><div className="cell st-query"><button className="link mono" title={q.query} onClick={() => setOpen(q)}>{q.query.replace(/\s+/g, ' ')}</button></div></td>
                  <td><div className="st-share mv-track" aria-hidden><i style={{ width: `${(value(q) / most) * 100}%` }} /></div></td>
                  <td className="num">{num(q.executions)}</td><td className="num">{ms(q.avg_duration_ms)}</td><td className="num">{num(q.rows_read)}</td><td className="num">{num(q.rows_returned)}</td><td className="num">{num(q.rows_written)}</td>
                </tr>
              ))}</tbody>
            </table></div>
          );
        }}
      </Async>
      {open && <QueryDialog query={open} onClose={() => setOpen(null)} onQuery={onQuery} />}
    </Card>
  );
}

function QueryDialog({ query: q, onClose, onQuery }: { query: D1Query; onClose: () => void; onQuery: (sql: string) => void }) {
  const hint = queryHint(q), each = (n: number) => (q.executions ? num(n / q.executions) : dash);
  return (
    <Dialog wide title="Query" onClose={onClose} footer={<><Button onClick={onClose}>Close</Button><Button kind="primary" onClick={() => { onClose(); onQuery(q.query); }}>Open in SQL console</Button></>}>
      <Code label="SQL" text={q.query} />
      {q.query.length >= 4096 && <p className="muted small">Cloudflare cuts queries off here.</p>}
      {hint && <div className="note-box"><Lightbulb size={16} /><div>{hint}</div></div>}
      <div className="table-wrap"><table>
        <thead><tr><th /><th className="num">Each time</th><th className="num">In total</th></tr></thead>
        <tbody>
          <tr><td>Time</td><td className="num">{ms(q.avg_duration_ms)}</td><td className="num">{ms(q.total_duration_ms)}</td></tr>
          <tr><td>Rows read</td><td className="num">{each(q.rows_read)}</td><td className="num">{num(q.rows_read)}</td></tr>
          <tr><td>Rows returned</td><td className="num">{each(q.rows_returned)}</td><td className="num">{num(q.rows_returned)}</td></tr>
          <tr><td>Rows written</td><td className="num">{each(q.rows_written)}</td><td className="num">{num(q.rows_written)}</td></tr>
        </tbody>
      </table></div>
      <p className="muted small">It ran {num(q.executions)} {q.executions === 1 ? 'time' : 'times'}. A question mark stands for a value that was bound to the query.</p>
    </Dialog>
  );
}

/** Errors that D1 answered with. The card is only there if there were some. */
function Failures({ id, range }: { id: string; range: RangeId }) {
  const account = useAccount();
  const query = useApi(['d1-errors', account.id, id, range], async () => {
    const { since, until } = rangeOf(range);
    const data = await figures<{ rows: { count: number; dimensions: { error: string } }[] }>(account.id, `query D1Errors($account: string!, $id: string!, $since: Time!, $until: Time!) {
      viewer { accounts(filter: { accountTag: $account }) {
        rows: d1QueriesAdaptiveGroups(limit: 50, filter: { databaseId: $id, datetime_geq: $since, datetime_leq: $until, error_neq: "" }, orderBy: [count_DESC]) { count dimensions { error } }
      } }
    }`, { id, since, until });
    return data?.rows ?? [];
  }, { keep: true });
  return query.data?.length ? <BarList title="Failed queries" empty="" items={top(query.data, (r) => r.dimensions.error, (r) => r.count)} /> : null;
}

/* ---------- Indexes ---------- */

interface Recommendation {
  id: string;
  summary: string;
  reasoning?: string;
  priority?: 'high' | 'low';
  generated_at?: string;
  suggestions?: { kind: string; sql: string }[];
  impacted_queries?: { query: string; metrics?: { execution_count?: number; p95_query_duration_ms?: number; total_rows_read?: number } }[];
}

const DOCS = 'https://developers.cloudflare.com/d1/observability/metrics-analytics/index-recommendations/';

function Indexes({ id, onQuery }: { id: string; onQuery: (sql: string) => void }) {
  const account = useAccount(), path = `/accounts/${account.id}/d1/insights`;
  const list = useApi(['d1-indexes', account.id, id], async () => (await call<{ recommendations?: { items?: Recommendation[] } }>({ path: `${path}/recommendations`, query: { database_id: id, limit: 10 } })).result?.recommendations?.items ?? []);
  // Only people who may read the settings of the account see this. The list works without it.
  const settings = useApi(['d1-ai', account.id], () => get<{ ai_enabled: boolean }>(`${path}/settings`));
  const change = useAction((on: boolean) => call({ method: 'PUT', path: `${path}/settings`, body: { ai_enabled: on } }), { success: (on) => (on ? 'Recommendations turned on' : 'Recommendations turned off'), refresh: [['d1-ai', account.id], ['d1-indexes', account.id]], needs: 'Account Settings Write' });
  const on = settings.data?.ai_enabled;
  const turn = async (to: boolean) => {
    if (to ? await ask({ title: 'Turn on index recommendations?', body: 'This is for all D1 databases of the account. Cloudflare then sends the text of queries that read too many rows, their figures and the schema of the database to Workers AI.', action: 'Turn on', safe: true }) : await ask({ title: 'Turn off index recommendations?', body: 'This is for all D1 databases of the account. The recommendations that exist disappear.', action: 'Turn off' })) change.mutate(to);
  };
  return (
    <Card title={<><h2>Recommended indexes</h2>{!!list.data?.length && <span className="count">{num(list.data.length)}</span>}</>} actions={on !== undefined && list.data !== undefined && (list.data.length > 0 || on) && <Button busy={change.isPending} onClick={() => turn(!on)}>{on ? 'Turn off' : 'Turn on'}</Button>}>
      <Async query={list} rows={3} needs={`${NEEDS} Read`}>
        {(items) => items.length ? (
          <>
            <ul className="st-advice">{items.map((r) => <Advice key={r.id} item={r} onQuery={onQuery} />)}</ul>
            <p className="muted small st-foot">Cloudflare works these out from the queries of the last days, and does not try them out. An index takes storage and adds work to every write. <Web to={DOCS}>How it works</Web></p>
          </>
        ) : on === false ? (
          <Empty title="Recommendations are off" action={<Button busy={change.isPending} onClick={() => turn(true)}>Turn on recommendations</Button>}>Cloudflare can look for queries that read too many rows, and suggest an index for them.</Empty>
        ) : <Empty title="No index to recommend">{on ? 'Cloudflare looks for one from time to time, if the database has enough queries.' : <>Either no index would help, or an administrator has recommendations turned off. {(settings.error as CfError | null)?.denied && 'Your API token cannot see which of the two it is.'}</>}</Empty>}
      </Async>
    </Card>
  );
}

function Advice({ item: r, onQuery }: { item: Recommendation; onQuery: (sql: string) => void }) {
  const sql = r.suggestions?.map((s) => s.sql).filter(Boolean).join('\n') ?? '', queries = r.impacted_queries ?? [];
  return (
    <li>
      <div className="row between"><b className="break">{r.summary}</b>{r.priority && <Badge status={r.priority === 'high' ? 'on' : 'idle'} label={r.priority === 'high' ? 'Helps a lot' : 'Helps a little'} />}</div>
      {r.reasoning && <p className="muted break">{r.reasoning}</p>}
      {sql && <Code label="SQL" text={sql} />}
      <div className="row wrap">
        {sql && <Button onClick={() => onQuery(sql)}>Open in SQL console</Button>}
        {r.generated_at && <span className="faint small">Found {ago(r.generated_at)}</span>}
      </div>
      {queries.length > 0 && (
        <details><summary>{queries.length === 1 ? 'One query gets faster' : `${num(queries.length)} queries get faster`}</summary>
          <ul>{queries.map((q) => <li key={q.query}><code className="break">{q.query}</code>{q.metrics && <span className="muted small">{[q.metrics.execution_count !== undefined && plural(q.metrics.execution_count, 'run'), q.metrics.total_rows_read !== undefined && `${plural(q.metrics.total_rows_read, 'row')} read`, q.metrics.p95_query_duration_ms !== undefined && `the slowest 5% take ${ms(q.metrics.p95_query_duration_ms)} or more`].filter(Boolean).join(', ')}</span>}</li>)}</ul>
        </details>
      )}
    </li>
  );
}
