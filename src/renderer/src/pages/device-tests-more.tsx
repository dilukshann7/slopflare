import { useInfiniteQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { deviceTests } from '../data/zerotrust';
import { useAccount } from '../lib/account';
import { enc, get, useApi, type CfError } from '../lib/api';
import { ms } from '../lib/data-metrics';
import { dash, dateTime, num } from '../lib/format';
import type { Row } from '../lib/resource';
import { linesOf, PERIODS, rangeOf, timeOf, type Period } from '../lib/zerotrust';
import { LineChart } from '../ui/chart';
import { Figures, Tile, useRange } from '../ui/figures';
import { Async, Button, Card, Empty, Segmented } from '../ui/kit';
import type { MoreColumn } from '../ui/resource';

const NEEDS = deviceTests.needs!, pct = (n?: number | null) => (n === null || n === undefined ? dash : `${num(n)}%`);

const RANGES = { hour: '1h', day: '24h', week: '7d' } as const;
/** The period of these pages. It stays until the app is closed, as on the other pages. */
export function usePeriod() {
  const [range, setRange] = useRange('device-tests');
  return [PERIODS.find(([p]) => RANGES[p] === range)?.[0] ?? 'day', (p: Period) => setRange(RANGES[p])] as const;
}

/* ---------- Beside the list of tests ---------- */

interface Overview { overviewMetrics?: { testsTotal?: number; avgHttpAvailabilityPct?: number | null; avgTracerouteAvailabilityPct?: number | null }; tests?: (Row & { id: string })[] }
const useOverview = () => { const account = useAccount(); return useApi(['dex-overview', account.id], async () => (await get<Overview | null>(`/accounts/${account.id}/dex/tests/overview`, { per_page: 50 })) ?? {}); };

export function TestTotals() {
  return <Figures query={useOverview()} what="the results of the tests">{({ overviewMetrics: m }) => (!m || (m.avgHttpAvailabilityPct === null && m.avgTracerouteAvailabilityPct === null) ? null : <div className="tiles"><Tile label="Websites that answered" value={pct(m.avgHttpAvailabilityPct)} note="Of all requests" /><Tile label="Servers that were reached" value={pct(m.avgTracerouteAvailabilityPct)} note="Of all traces" /></div>)}</Figures>;
}
function TimeCell({ row }: { row: Row }) {
  const test = useOverview().data?.tests?.find((t) => t.id === row.test_id), time = test?.httpResults?.resourceFetchTime?.avgMs ?? test?.tracerouteResults?.roundTripTime?.avgMs;
  return <>{ms(time)}</>;
}
export const TEST_COLUMNS: MoreColumn[] = [{ label: 'Average time', cell: TimeCell }];

/* ---------- One test ---------- */

type Percentiles = Record<string, { p50?: number | null; p90?: number | null; p95?: number | null; p99?: number | null } | undefined>;
const ROWS: Record<'http' | 'traceroute', [id: string, label: string, format: (n?: number | null) => string][]> = { http: [['resourceFetchTimeMs', 'Whole answer', ms], ['serverResponseTimeMs', 'First answer', ms], ['dnsResponseTimeMs', 'DNS lookup', ms]], traceroute: [['roundTripTimeMs', 'Round trip', ms], ['packetLossPct', 'Lost packets', pct]] };
/** An average hides the few who wait long. */
export function Slowest({ id, kind, period }: { id: string; kind: 'http' | 'traceroute'; period: Period }) {
  const account = useAccount(), query = useApi(['dex-percentiles', account.id, id, period], async () => { const { from, to } = rangeOf(period); return (await get<Percentiles | null>(`/accounts/${account.id}/dex/${kind}-tests/${enc(id)}/percentiles`, { from, to })) ?? {}; }, { keep: true });
  return (
    <Figures query={query} what="how long the slowest ones took">
      {(p) => (!ROWS[kind].some(([m]) => typeof p[m]?.p50 === 'number') ? null : (
        <Card title="From the usual to the slowest">
          <div className="table-wrap"><table>
            <thead><tr><th /><th className="num">Half are below</th><th className="num">90% are below</th><th className="num">95% are below</th><th className="num">99% are below</th></tr></thead>
            <tbody>{ROWS[kind].map(([m, label, format]) => <tr key={m}><td>{label}</td>{(['p50', 'p90', 'p95', 'p99'] as const).map((x) => <td key={x} className="num">{format(p[m]?.[x])}</td>)}</tr>)}</tbody>
          </table></div>
        </Card>
      ))}
    </Figures>
  );
}

/* ---------- All devices over time ---------- */

interface Over { deviceStats?: { byStatus?: { timestamp: string; value: string; uniqueDevicesTotal: number }[] | null } }
const STATES: [string, string][] = [['connected', 'Connected'], ['disconnected', 'Not connected'], ['paused', 'Paused']];
export function FleetHistory() {
  const account = useAccount(), [period, setPeriod] = usePeriod(), query = useApi(['dex-over-time', account.id, period], async () => { const { from, to } = rangeOf(period); return (await get<Over | null>(`/accounts/${account.id}/dex/fleet-status/over-time`, { from, to }))?.deviceStats?.byStatus ?? []; }, { keep: true });
  return (
    <div className="stack">
      <div className="row wrap between"><h2>Over time</h2><Segmented label="Period" value={period} onChange={setPeriod} options={PERIODS} /></div>
      <Figures query={query} what="how many devices were connected">
        {(list) => {
          // Cloudflare leaves out states that no device had.
          const times = [...new Set(list.map((s) => s.timestamp))], shown = STATES.filter(([id]) => list.some((s) => s.value.toLowerCase() === id)), slots = shown.map(([id]) => times.map((timestamp) => ({ timestamp, value: list.find((s) => s.timestamp === timestamp && s.value.toLowerCase() === id)?.uniqueDevicesTotal ?? 0 }))), { labels, values } = linesOf(slots, period);
          return labels.length ? <LineChart title="Devices" labels={labels} series={shown.map(([, name], i) => ({ name, values: values[i] }))} /> : <Card><Empty title="Nothing in this time">No device with the client reported something.</Empty></Card>;
        }}
      </Figures>
      <TurnedOff period={period} />
    </div>
  );
}

interface Toggled { hostname?: string; user_email?: string; timestamp?: string; device_id?: string }
const PAGE = 50;
/** Who turned the client off. It says something about single people, so it is loaded only on request and not kept. */
function TurnedOff({ period }: { period: Period }) {
  const account = useAccount(), [open, setOpen] = useState(false), query = useInfiniteQuery<Toggled[], CfError, Toggled[], unknown[], number>({
    queryKey: ['dex-turned-off', account.id, period], enabled: open, gcTime: 0, initialPageParam: 1, getNextPageParam: (last, all) => (last.length < PAGE ? undefined : all.length + 1), select: (d) => d.pages.flat(),
    queryFn: async ({ pageParam }) => { const { from, to } = rangeOf(period); return (await get<Toggled[] | null>(`/accounts/${account.id}/dex/warp-change-events`, { from, to, type: 'toggle', toggle: 'off', sort_order: 'DESC', page: pageParam, per_page: PAGE })) ?? []; },
  });
  return (
    <Card>
      <div className="setting"><div className="grow"><h3>Who turned the client off</h3><p>Without the client, no policy counts on a device. The list names people, so it is only loaded when you ask for it.</p></div><Button aria-expanded={open} onClick={() => setOpen(!open)}>{open ? 'Hide the list' : 'Show the list'}</Button></div>
      {open && (
        <Async query={query} needs={NEEDS} rows={3}>
          {(list) => !list.length ? <Empty title="Nobody turned it off">In this time, the client stayed on everywhere.</Empty> : (
            <>
              <div className="table-wrap"><table><thead><tr><th>Time</th><th>Device</th><th>Person</th></tr></thead><tbody>{list.map((e, i) => <tr key={i}><td>{e.timestamp ? dateTime(timeOf(e.timestamp)) : dash}</td><td><div className="cell">{e.hostname || e.device_id || dash}</div></td><td><div className="cell">{e.user_email || dash}</div></td></tr>)}</tbody></table></div>
              {query.hasNextPage && <div className="table-foot"><span>Showing {num(list.length)}, newest first.</span><Button busy={query.isFetchingNextPage} onClick={() => query.fetchNextPage()}>Load more</Button></div>}
            </>
          )}
        </Async>
      )}
    </Card>
  );
}
