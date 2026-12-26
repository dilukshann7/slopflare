import { MemoryStick, Timer } from 'lucide-react';
import type { ReactNode } from 'react';
import { useAccount } from '../lib/account';
import { call, enc, get, graphql, useApi } from '../lib/api';
import { bytes, dash, num } from '../lib/format';
import { groupQuery, groupsOf, marksOf, NOTHING, startLabel, took, type Calculation } from '../lib/observability';
import { pct, share } from '../lib/ranges';
import type { Deployment } from '../lib/releases';
import { go } from '../lib/route';
import { PERIODS, periodStart, type Period } from '../lib/worker';
import { BarList } from '../ui/chart';
import { Async, Button, Card, Empty, StaleNote } from '../ui/kit';
import { Trend } from '../ui/trend';
import { lookFor, READ, telemetry, useForget } from './observability-parts';
import { useKeepLogs } from './worker-logs';
import './observability.css';

/** What went live and when, for the lines in the charts. */
export function useDeployed(name: string) {
  const account = useAccount();
  const { data } = useApi(['worker-deployments', account.id, name], async () => (await get<{ deployments: Deployment[] }>(`/accounts/${account.id}/workers/scripts/${enc(name)}/deployments`, { per_page: 50 })).deployments);
  return (times: number[]) => marksOf(times, data ?? []);
}

const ms = (us: number | null | undefined) => (us === null || us === undefined ? dash : took(us / 1000));

interface Quantiles { wallTimeP50: number; wallTimeP99: number; memoryUsageBytesP50: number; memoryUsageBytesP99: number }
type Counted<D> = { dimensions: D; sum: { requests: number } }[];
/** The table shows only the busiest versions. */
const VERSIONS = 8;

async function loadDetails(account: string, name: string, period: Period) {
  const start = periodStart(period), filter = 'filter: { scriptName: $name, datetime_geq: $since, datetime_leq: $until }', quantiles = 'quantiles { wallTimeP50 wallTimeP99 memoryUsageBytesP50 memoryUsageBytesP99 }';
  const data = await graphql<{ viewer: { accounts: {
    hours: { dimensions: { datetimeHour: string }; quantiles: Quantiles }[];
    total: { sum: { requests: number }; quantiles: Quantiles }[];
    codes: Counted<{ httpResponseStatus: number }>;
    kinds: Counted<{ eventType: string }>;
    versions: { dimensions: { scriptVersion: string }; sum: { requests: number; errors: number }; quantiles: { cpuTimeP50: number; wallTimeP50: number } }[];
    hosts: { dimensions: { hostname: string }; sum: { subrequests: number }; quantiles: { timeToResponseUsP50: number; timeToResponseUsP99: number } }[];
  }[] } }>(
    `query WorkerDetails($account: string, $name: string, $since: string, $until: string) {
      viewer { accounts(filter: { accountTag: $account }) {
        hours: workersInvocationsAdaptive(limit: 1000, orderBy: [datetimeHour_ASC], ${filter}) { dimensions { datetimeHour } ${quantiles} }
        total: workersInvocationsAdaptive(limit: 1, ${filter}) { sum { requests } ${quantiles} }
        codes: workersInvocationsAdaptive(limit: 30, orderBy: [sum_requests_DESC], ${filter}) { dimensions { httpResponseStatus } sum { requests } }
        kinds: workersInvocationsAdaptive(limit: 20, orderBy: [sum_requests_DESC], ${filter}) { dimensions { eventType } sum { requests } }
        versions: workersInvocationsAdaptive(limit: ${VERSIONS}, orderBy: [sum_requests_DESC], ${filter}) { dimensions { scriptVersion } sum { requests errors } quantiles { cpuTimeP50 wallTimeP50 } }
        hosts: workersSubrequestsAdaptiveGroups(limit: 8, orderBy: [sum_subrequests_DESC], ${filter}) { dimensions { hostname } sum { subrequests } quantiles { timeToResponseUsP50 timeToResponseUsP99 } }
      } }
    }`,
    { account, name, since: new Date(start).toISOString(), until: new Date().toISOString() },
  );
  const found = data.viewer.accounts[0], byHour = new Map(found?.hours.map((h) => [Date.parse(h.dimensions.datetimeHour), h.quantiles]));
  return { period, times: Array.from({ length: PERIODS[period].hours }, (_, i) => start + i * 3_600_000), byHour, total: found?.total[0]?.quantiles, requests: found?.total[0]?.sum.requests ?? 0, codes: found?.codes ?? [], kinds: found?.kinds ?? [], versions: found?.versions ?? [], hosts: found?.hosts ?? [] };
}

interface Props {
  name: string;
  period: Period;
  /** How the hours of a period are called. */
  hourly: (t: number) => string;
  /** From the figures above, which are loaded on their own. */
  subrequests: ReactNode;
  outcomes: ReactNode;
}

/** Below the three main figures: how long it takes, what went wrong, and what each version and each server did. */
export function MoreMetrics({ name, period, hourly, subrequests, outcomes }: Props) {
  const account = useAccount();
  const marks = useDeployed(name);
  const query = useApi(['worker-details', account.id, name, period], () => loadDetails(account.id, name, period), { keep: true });
  const { data } = query, half = (one: ReactNode, two: ReactNode) => <div className="wk-half even">{one}{two}</div>;
  // Without these figures the others stay.
  if (!data) return <><div className="wk-half even">{subrequests}{outcomes}</div><CommonErrors name={name} period={period} />{query.error ? <p className="small muted">The other figures could not be loaded. {query.error.message}</p> : <section className="card"><div className="loading" role="status" aria-label="Loading"><i style={{ width: '40%' }} /><i /><i /></div></section>}</>;
  const { times, byHour, total, requests, codes, kinds, versions, hosts } = data, points = times.map(hourly);
  const line = (f: (q: Quantiles) => number) => times.map((t) => { const q = byHour.get(t); return q ? f(q) : null; });
  return (
    <>
      <StaleNote query={query} bare />
      <div className={`trends ${query.isPlaceholderData ? 'stale' : ''}`}>
        <Trend title="Total time" icon={Timer} value={ms(total?.wallTimeP50)} note={total ? `Median, with waiting. The slowest 1% took ${ms(total.wallTimeP99)} or more` : ''} format={ms} points={points} marks={marks(times)} lines={[{ name: 'Median', values: line((q) => q.wallTimeP50), color: 'var(--series-1)' }, { name: 'Slowest 1%', values: line((q) => q.wallTimeP99), color: 'var(--series-2)' }]} />
        <Trend title="Memory" icon={MemoryStick} value={bytes(total?.memoryUsageBytesP50)} note={total ? `Median. The top 1% used ${bytes(total.memoryUsageBytesP99)} or more of 128 MB` : ''} format={bytes} points={points} lines={[{ name: 'Median', values: line((q) => q.memoryUsageBytesP50), color: 'var(--series-1)' }, { name: 'Highest 1%', values: line((q) => q.memoryUsageBytesP99), color: 'var(--series-2)' }]} />
        {subrequests}
      </div>
      {half(<CommonErrors name={name} period={period} />, outcomes)}
      {half(
        <BarList title="Status codes" empty="Nothing ran in this period." items={codes.map((c) => ({ label: c.dimensions.httpResponseStatus ? String(c.dimensions.httpResponseStatus) : 'No web answer', value: c.sum.requests }))} />,
        <BarList title="What started it" empty="Nothing ran in this period." items={kinds.map((k) => ({ label: startLabel(k.dimensions.eventType) || 'Not known', value: k.sum.requests }))} />,
      )}
      <Card title="Versions">
        {versions.length ? (
          <div className="table-wrap">
            <table>
              <thead><tr><th>Version</th><th className="num">Requests</th><th className="num">Share</th><th className="num">Failed</th><th className="num">CPU time</th><th className="num">Total time</th></tr></thead>
              <tbody>{versions.map(({ dimensions: { scriptVersion: id }, sum, quantiles }) => <tr key={id}><td className="mono" title={id}>{id ? id.slice(0, 8) : <span className="faint">Not known</span>}</td><td className="num">{num(sum.requests)}</td><td className="num">{pct(share(sum.requests, requests))}</td><td className="num">{pct(share(sum.errors, sum.requests))}</td><td className="num">{ms(quantiles.cpuTimeP50)}</td><td className="num">{ms(quantiles.wallTimeP50)}</td></tr>)}</tbody>
            </table>
          </div>
        ) : <Empty title="Nothing ran in this period" />}
        {versions.length > 1 && <div className="table-foot"><span>{versions.length === VERSIONS ? `The ${VERSIONS} versions with the most requests. ` : ''}Times are medians.</span><button type="button" className="link go" onClick={() => go('workers', name, 'deployments')}>All deployments</button></div>}
      </Card>
      <Card title="Servers it called">
        {hosts.length ? (
          <div className="table-wrap">
            <table>
              <thead><tr><th>Host</th><th className="num">Requests</th><th className="num">Median answer</th><th className="num">Slowest 1%</th></tr></thead>
              <tbody>{hosts.map(({ dimensions: { hostname }, sum, quantiles }) => <tr key={hostname}><td><div className="cell" title={hostname}>{hostname || <span className="faint">Inside Cloudflare</span>}</div></td><td className="num">{num(sum.subrequests)}</td><td className="num">{ms(quantiles.timeToResponseUsP50)}</td><td className="num">{ms(quantiles.timeToResponseUsP99)}</td></tr>)}</tbody>
            </table>
          </div>
        ) : <Empty title="It called no other server">Requests that the code makes with fetch show up here, with the time until the answer came.</Empty>}
      </Card>
    </>
  );
}

/** The texts of errors come from the logs, so they are there only while Cloudflare keeps those, and gone with the page. */
function CommonErrors({ name, period }: { name: string; period: Period }) {
  const account = useAccount();
  const { query: settings, change: keep, on } = useKeepLogs(name), hours = Math.min(168, PERIODS[period].hours);
  useForget('worker-errors', account.id, name);
  const query = useApi(['worker-errors', account.id, name, hours], async () => {
    const now = Date.now();
    const { result } = await call<{ calculations?: Calculation[] }>({ method: 'POST', path: `${telemetry(account.id)}/telemetry/query`, body: groupQuery({ from: now - hours * 3_600_000, to: now }, { ...NOTHING, worker: name, errors: true }, 'error', 7) });
    return groupsOf(result?.calculations).filter((g) => g.id).slice(0, 6);
  }, { keep: true });
  const open = (error?: string) => { lookFor(account.id, name, error ? { filters: [{ field: 'error', op: 'is', value: error }] } : { errors: true }, hours); go('workers', name, 'logs'); };
  const off = !!settings.data && !on;
  return (
    <Card title="Most common errors" actions={!!query.data?.length && <span className="small muted">{period === '30d' ? 'Last 7 days' : ''}</span>}>
      <Async query={query} rows={4} needs={READ}>
        {(list) => list.length ? (
          <div className="ob-errors">{list.map((e) => <button key={e.id} type="button" title={`Show in the logs: ${e.id}`} onClick={() => open(e.id)}><span className="truncate">{e.id}</span><b>{num(e.events)}</b></button>)}</div>
        ) : off ? <Empty title="Logs are not kept" action={<Button busy={keep.isPending} onClick={() => keep.mutate(true)}>Keep logs</Button>}>Cloudflare can store what this Worker logs for up to 7 days. Then its errors show up here.</Empty>
          : <Empty title={period === '30d' ? 'No errors logged in 7 days' : 'No errors logged in this period'} />}
      </Async>
    </Card>
  );
}
