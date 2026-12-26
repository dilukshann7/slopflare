import { Activity, ArrowDown, ArrowUp, CalendarClock, Code2, Copy, Radio, TriangleAlert } from 'lucide-react';
import { useState } from 'react';
import { useAccount } from '../lib/account';
import { copy, graphql, useApi } from '../lib/api';
import { ago, dash, dateTime, num, plural } from '../lib/format';
import { usePins } from '../lib/pins';
import { pct, share } from '../lib/ranges';
import { go } from '../lib/route';
import type { WorkerScript } from '../lib/types';
import { bucketHours, fillHours, PERIODS, periodStart, type Hour, type Period } from '../lib/worker';
import { FREE_REQUESTS, nextOrder, sortWorkers, untilReset, type Order, type SortKey, type WorkerFigures } from '../lib/worker-settings';
import { Async, Button, IconButton } from '../ui/kit';
import { RowPin } from '../ui/pin';
import { Trend } from '../ui/trend';
import { useSubdomain } from './worker-domains';

/* ---------- Figures ---------- */

export interface Overview {
  period: Period;
  buckets: Hour[];
  scripts: Map<string, WorkerFigures>;
}

/** Requests of all Workers over time, and the figures of each one. */
export function useOverview(period: Period) {
  const account = useAccount();
  return useApi(['workers-overview', account.id, period], async (): Promise<Overview> => {
    const start = periodStart(period), { hours, bucket } = PERIODS[period];
    const data = await graphql<{ viewer: { accounts: {
      hours: { dimensions: { datetimeHour: string }; sum: { requests: number; errors: number } }[];
      scripts: { dimensions: { scriptName: string }; sum: { requests: number; errors: number }; quantiles: { cpuTimeP50: number; cpuTimeP99: number } }[];
    }[] } }>(
      `query WorkersOverview($account: string, $since: string, $until: string) {
        viewer { accounts(filter: { accountTag: $account }) {
          hours: workersInvocationsAdaptive(limit: 1000, orderBy: [datetimeHour_ASC], filter: { datetime_geq: $since, datetime_leq: $until }) { dimensions { datetimeHour } sum { requests errors } }
          scripts: workersInvocationsAdaptive(limit: 1000, filter: { datetime_geq: $since, datetime_leq: $until }) { dimensions { scriptName } sum { requests errors } quantiles { cpuTimeP50 cpuTimeP99 } }
        } }
      }`,
      { account: account.id, since: new Date(start).toISOString(), until: new Date().toISOString() },
    );
    const result = data.viewer.accounts[0];
    return {
      period,
      buckets: bucketHours(fillHours((result?.hours ?? []).map((h) => ({ t: Date.parse(h.dimensions.datetimeHour), subrequests: 0, ...h.sum })), start, hours), bucket),
      scripts: new Map((result?.scripts ?? []).map((s) => [s.dimensions.scriptName, { ...s.sum, p50: s.quantiles.cpuTimeP50, p99: s.quantiles.cpuTimeP99 }])),
    };
  }, { keep: true });
}

/** Everything that counts towards the free requests of a day: Workers and Pages Functions. */
function useToday() {
  const account = useAccount();
  return useApi(['workers-today', account.id], async () => {
    const data = await graphql<{ viewer: { accounts: { workers: { sum: { requests: number } }[]; functions: { sum: { requests: number } }[] }[] } }>(
      `query WorkersToday($account: string, $since: string, $until: string) {
        viewer { accounts(filter: { accountTag: $account }) {
          workers: workersInvocationsAdaptive(limit: 1, filter: { datetime_geq: $since, datetime_leq: $until }) { sum { requests } }
          functions: pagesFunctionsInvocationsAdaptiveGroups(limit: 1, filter: { datetime_geq: $since, datetime_leq: $until }) { sum { requests } }
        } }
      }`,
      { account: account.id, since: new Date(Math.floor(Date.now() / 86_400_000) * 86_400_000).toISOString(), until: new Date().toISOString() },
    );
    const [found] = data.viewer.accounts;
    return { workers: found?.workers[0]?.sum.requests ?? 0, functions: found?.functions[0]?.sum.requests ?? 0 };
  });
}

const pointName = (t: number, period: Period) => {
  const clock = new Date(t).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
  return period === '24h' ? clock : period === '30d' ? new Date(t).toLocaleDateString(undefined, { month: 'short', day: 'numeric', timeZone: 'UTC' }) : `${new Date(t).toLocaleDateString(undefined, { weekday: 'short' })} ${clock}`;
};

export function OverviewCards({ query, period, onChoose }: { query: ReturnType<typeof useOverview>; period: Period; /** Asks for a name on workers.dev. */ onChoose: () => void }) {
  const { data } = query;
  const requests = data?.buckets.reduce((n, h) => n + h.requests, 0) ?? 0, errors = data?.buckets.reduce((n, h) => n + h.errors, 0) ?? 0;
  const points = data?.buckets.map((h) => pointName(h.t, data.period)) ?? [];
  return (
    <div className="trends">
      {data ? (
        <>
          <Trend title={`Requests, last ${PERIODS[data.period].label}`} icon={Activity} value={num(requests)} note="All Workers together" bars points={points} lines={[{ name: 'Requests', values: data.buckets.map((h) => h.requests), color: 'var(--series-1)' }]} />
          <Trend title={`Error rate, last ${PERIODS[data.period].label}`} icon={TriangleAlert} value={pct(share(errors, requests))} note={`${plural(errors, 'request')} failed`} format={pct} points={points} lines={[{ name: 'Failed', values: data.buckets.map((h) => share(h.errors, h.requests)), color: 'var(--series-2)' }]} />
        </>
      ) : (
        <section className="card trend-card" style={{ gridColumn: 'span 2' }}>
          <header><span className="chip-icon"><Activity size={14} /></span><h2>Requests, last {PERIODS[period].label}</h2></header>
          <Async query={query} bare needs="Account Analytics Read" rows={6}>{() => null}</Async>
        </section>
      )}
      <Today onChoose={onChoose} />
    </div>
  );
}

/** On the free plan everything stops at a fixed number of requests a day, so this is worth a look. */
function Today({ onChoose }: { onChoose: () => void }) {
  const query = useToday(), subdomain = useSubdomain();
  const { data } = query, used = data ? data.workers + data.functions : 0, over = used >= FREE_REQUESTS;
  return (
    <section className="card trend-card">
      <header><span className="chip-icon"><CalendarClock size={14} /></span><h2>Requests today, since midnight UTC</h2></header>
      {data ? (
        <>
          <div className="trend-figure"><b>{num(used)}</b></div>
          <div className="trend-note">{data.functions > 0 ? `${num(data.functions)} of them by Pages Functions. ` : ''}Starts again in {untilReset()}</div>
          <div className="ws-day">
            <span className={`bar-track ${over ? 'full' : ''}`} role="img" aria-label={`${pct(share(used, FREE_REQUESTS))} of the free requests`}><i style={{ width: `${Math.min(100, (used / FREE_REQUESTS) * 100)}%` }} /></span>
            <p className="small muted">{over ? `More than the ${num(FREE_REQUESTS)} of the free plan. On that plan, Workers now answer with an error until midnight UTC.` : `${pct(share(used, FREE_REQUESTS))} of the ${num(FREE_REQUESTS)} that the free plan allows. After that, Workers answer with an error. The paid plan has no daily limit.`}</p>
          </div>
        </>
      ) : <Async query={query} bare rows={3} needs="Account Analytics Read">{() => null}</Async>}
      {(subdomain.data || subdomain.data === null) && (
        <div className="ws-subdomain row">
          {subdomain.data ? <><span className="grow break">Addresses end in <span className="mono">{subdomain.data}.workers.dev</span></span><IconButton label="Copy address" onClick={() => copy(`${subdomain.data}.workers.dev`)}><Copy size={14} /></IconButton></>
            : <><span className="grow">Your account has no name on workers.dev yet</span><Button onClick={onChoose}>Choose a name</Button></>}
        </div>
      )}
    </section>
  );
}

/* ---------- The table ---------- */

/** Cloudflare reports CPU time in microseconds. */
export const cpu = (us: number | null | undefined) => (us === null || us === undefined ? dash : `${new Intl.NumberFormat('en-US', { maximumFractionDigits: us < 1000 ? 2 : 1 }).format(us / 1000)} ms`);

const COLUMNS: [key: SortKey | '', label: string, title: string, num: boolean][] = [
  ['name', 'Name', 'Sort by name', false], ['', 'Runs on', '', false], ['requests', 'Requests', 'Sort by requests', true], ['errors', 'Failed', 'Sort by the share of requests that failed', true],
  ['p50', 'CPU time', 'Sort by the median CPU time', true], ['p99', 'Slowest 1%', 'Sort by the CPU time of the slowest 1%', true], ['changed', 'Last change', 'Sort by last change', false],
];

let chosen: Order = { key: 'changed', down: true };

export function WorkerTable({ list, figures }: { list: WorkerScript[]; figures?: Map<string, WorkerFigures> }) {
  const pins = usePins(useAccount().id);
  // The order stays until the app is closed, also after a look at one Worker.
  const [order, setOrder] = useState(chosen);
  const sort = (key: SortKey) => { chosen = nextOrder(order, key); setOrder(chosen); };
  return (
    <div className="table-wrap">
      <table className="ws-workers">
        <thead><tr>
          {COLUMNS.map(([key, label, title, right]) => (key ? <th key={label} className={right ? 'num' : ''} aria-sort={order.key === key ? (order.down ? 'descending' : 'ascending') : 'none'}><button type="button" title={title} onClick={() => sort(key)}>{label}{order.key === key && (order.down ? <ArrowDown size={12} /> : <ArrowUp size={12} />)}</button></th> : <th key={label}>{label}</th>))}
          <th><span className="sr">Actions</span></th>
        </tr></thead>
        <tbody>
          {sortWorkers(list, order, figures).map((w) => {
            const f = figures?.get(w.id), about = [w.last_deployed_from && `from ${w.last_deployed_from}`, ...(w.tags ?? [])].filter(Boolean).join(', ');
            return (
              <tr key={w.id}>
                <td><div className="cell"><button className="link wk-name" title={w.id} onClick={() => go('workers', w.id)}>{w.id}</button></div>{about && <div className="cell faint small" title={about}>{about}</div>}</td>
                <td><div className="row wrap" style={{ gap: 5 }}>{w.handlers?.map((h) => <span key={h} className="tag plain">{h}</span>)}{w.has_assets && <span className="tag plain">assets</span>}{!w.handlers?.length && !w.has_assets && <span className="faint">{dash}</span>}</div></td>
                <td className="num">{figures ? num(f?.requests ?? 0) : dash}</td>
                <td className="num" title={f ? `${num(f.errors)} requests` : undefined}>{f ? pct(share(f.errors, f.requests)) : dash}</td>
                <td className="num">{cpu(f?.p50)}</td>
                <td className="num">{cpu(f?.p99)}</td>
                <td className="muted" title={dateTime(w.modified_on)}>{ago(w.modified_on)}</td>
                <td className="end">
                  <RowPin pin={{ name: w.id, to: ['workers', w.id] }} pins={pins} />
                  <IconButton label={`Logs of ${w.id}`} onClick={() => go('workers', w.id, 'logs')}><Radio size={15} /></IconButton>
                  <IconButton label={`Code of ${w.id}`} onClick={() => go('workers', w.id, 'code')}><Code2 size={15} /></IconButton>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
