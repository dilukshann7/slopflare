import { useApi, graphql } from '../lib/api';
import type { Filter } from '../lib/filters';
import { bytes, num, percent } from '../lib/format';
import type { RangeId } from '../lib/ranges';
import type { Zone } from '../lib/types';
import { browserName, contentName, placeName, statusName } from '../lib/zone-names';
import { isLong, periodsFor, type Allowed } from '../lib/zone-query';
import { BarList, LineChart } from '../ui/chart';
import { Tile } from '../ui/figures';
import { Async, Card, Empty, Segmented } from '../ui/kit';
import { CacheFigures } from './zone-cache';
import { FilterBar, NEED, PeriodPicker, RuleButton, shortOf, useFilters, useLimits, usePeriod } from './zone-data';
import type { PartProps } from './zone-parts';
import { Performance } from './zone-performance';
import { AllTraffic } from './zone-protection';
import { Traffic } from './zone-traffic';
import { RealVisitors } from './zone-visitors';
import { ZoneWorkers } from './zone-workers';
import './zone.css';

/** What every part with filters gets. */
export interface FigureProps {
  zone: Zone;
  period: RangeId;
  filters: Filter[];
  setFilters: (filters: Filter[]) => void;
  limits: Allowed;
}

type Part = 'traffic' | 'security' | 'cache' | 'performance' | 'workers' | 'visitors';
const PARTS: [Part, string][] = [['traffic', 'Traffic'], ['security', 'Security'], ['cache', 'Cache'], ['performance', 'Performance'], ['workers', 'Workers'], ['visitors', 'Real visitors']];

/** One period and one set of filters for all parts, as far as Cloudflare can filter what they show. */
export function Analytics({ zone, part: wanted, onPart }: PartProps) {
  const part = PARTS.find(([id]) => id === wanted)?.[0] ?? 'traffic';
  const { limits, ready } = useLimits(zone);
  const [filters, setFilters] = useFilters(zone);
  const filtered = part !== 'workers' && part !== 'visitors';
  const offered = part === 'visitors' ? (['24h', '7d', '30d'] as const).slice() : part === 'workers' ? periodsFor(limits.workers).filter((p) => p !== '1h') : periodsFor(limits.requests, part === 'traffic' ? limits.daily : null);
  const [period, setPeriod] = usePeriod(offered);
  const props: FigureProps = { zone, period: shortOf(period), filters, setFilters, limits };
  return (
    <div className="stack">
      <Segmented label="Show" value={part} onChange={onPart} options={PARTS} />
      <div className="row wrap">
        <PeriodPicker value={period} offered={offered} onChange={setPeriod} />
        {filtered && !isLong(period) && <FilterBar limits={limits.requests} value={filters} onChange={setFilters} />}
        {part === 'security' && <RuleButton zone={zone} filters={filters} />}
      </div>
      {!ready && part !== 'visitors' ? <Card><div className="loading" role="status" aria-label="Loading"><i style={{ width: '40%' }} /><i /><i style={{ width: '70%' }} /></div></Card>
        : isLong(period) && part === 'traffic' ? <ByDay zone={zone} days={period === '90d' ? 90 : 365} />
        : part === 'security' ? <AllTraffic {...props} />
        : part === 'cache' ? <CacheFigures {...props} />
        : part === 'performance' ? <Performance {...props} />
        : part === 'workers' ? <ZoneWorkers {...props} />
        : part === 'visitors' ? <RealVisitors {...props} />
        : <Traffic {...props} />}
    </div>
  );
}

/* ---------- More than a month: totals by day ---------- */

interface Sum {
  requests: number;
  cachedRequests: number;
  bytes: number;
  pageViews: number;
  threats: number;
  countryMap: { clientCountryName: string; requests: number }[];
  responseStatusMap: { edgeResponseStatus: number; requests: number }[];
  contentTypeMap: { edgeResponseContentTypeName: string; requests: number }[];
  browserMap: { uaBrowserFamily: string; pageViews: number }[];
}
interface Day {
  dimensions: { date: string };
  uniq: { uniques: number };
  sum: Sum;
}
const NOTHING: Omit<Day, 'dimensions'> = { uniq: { uniques: 0 }, sum: { requests: 0, cachedRequests: 0, bytes: 0, pageViews: 0, threats: 0, countryMap: [], responseStatusMap: [], contentTypeMap: [], browserMap: [] } };

async function loadDays(zoneId: string, days: number): Promise<Day[]> {
  const today = Date.now(), dates = Array.from({ length: days }, (_, i) => new Date(today - (days - 1 - i) * 86_400_000).toISOString().slice(0, 10));
  const data = await graphql<{ viewer: { zones: { groups: Day[] }[] } }>(
    `query ZoneTrafficDaily($zone: string!, $since: Date!) {
      viewer { zones(filter: { zoneTag: $zone }) {
        groups: httpRequests1dGroups(limit: ${days}, orderBy: [date_ASC], filter: { date_geq: $since }) {
          dimensions { date }
          uniq { uniques }
          sum {
            requests cachedRequests bytes pageViews threats
            countryMap { clientCountryName requests }
            responseStatusMap { edgeResponseStatus requests }
            contentTypeMap { edgeResponseContentTypeName requests }
            browserMap { uaBrowserFamily pageViews }
          }
        }
      } }
    }`,
    { zone: zoneId, since: dates[0] },
  );
  const found = new Map((data.viewer.zones[0]?.groups ?? []).map((g) => [g.dimensions.date, g]));
  // Cloudflare leaves out days without any request.
  return found.size ? dates.map((date) => found.get(date) ?? { dimensions: { date }, ...NOTHING }) : [];
}

/** Adds up one of the lists that come with each day. */
function ranking<T>(days: Day[], pick: (sum: Sum) => T[], label: (t: T) => string, value: (t: T) => number) {
  const totals = new Map<string, number>();
  for (const d of days) for (const item of pick(d.sum)) totals.set(label(item), (totals.get(label(item)) ?? 0) + value(item));
  return [...totals].map(([l, v]) => ({ label: l, value: v })).sort((a, b) => b.value - a.value);
}

function ByDay({ zone, days: length }: { zone: Zone; days: number }) {
  const query = useApi(['zone-days', zone.id, length], () => loadDays(zone.id, length), { keep: true });
  return (
    <Async query={query} bare needs={NEED} rows={8}>
      {(days) => {
        if (!days.length) return <Card><Empty title="No traffic in this period">Cloudflare only counts requests to proxied DNS records.</Empty></Card>;
        const labels = days.map((d) => new Date(`${d.dimensions.date}T00:00:00Z`).toLocaleDateString(undefined, { month: 'short', day: 'numeric', timeZone: 'UTC' })), series = (f: (d: Day) => number) => days.map(f), total = (f: (sum: Sum) => number) => days.reduce((n, d) => n + f(d.sum), 0);
        const requests = total((s) => s.requests), cached = total((s) => s.cachedRequests), visitors = series((d) => d.uniq.uniques), most = visitors.indexOf(Math.max(...visitors));
        return (
          <div className="stack">
            <div className="tiles">
              <Tile label="Requests" value={num(requests)} note={`${percent(cached, requests)} came from the cache`} />
              <Tile label="Data sent" value={bytes(total((s) => s.bytes))} />
              <Tile label="Page views" value={num(total((s) => s.pageViews))} />
              {/* The same people come on several days, so the days cannot be added up. */}
              <Tile label="Visitors on the busiest day" value={num(visitors[most])} note={labels[most]} />
            </div>
            <LineChart title="Requests" labels={labels} series={[{ name: 'All', values: series((d) => d.sum.requests) }, { name: 'From the cache', values: series((d) => d.sum.cachedRequests) }]} height={230} />
            <LineChart title="Visitors per day" labels={labels} series={[{ name: 'Visitors', values: visitors }]} />
            <div className="bar-lists">
              <BarList title="Requests by country" empty="Nothing was counted." items={ranking(days, (s) => s.countryMap, (c) => placeName(c.clientCountryName), (c) => c.requests)} />
              <BarList title="Requests by status code" empty="Nothing was counted." items={ranking(days, (s) => s.responseStatusMap, (s) => statusName(s.edgeResponseStatus), (s) => s.requests)} />
              <BarList title="Requests by content type" empty="Nothing was counted." items={ranking(days, (s) => s.contentTypeMap, (c) => contentName(c.edgeResponseContentTypeName), (c) => c.requests)} />
              <BarList title="Page views by browser" empty="Nothing was counted." items={ranking(days, (s) => s.browserMap, (b) => browserName(b.uaBrowserFamily), (b) => b.pageViews)} />
            </div>
            <p className="small muted">Each point is one day in UTC. For more than 30 days, Cloudflare only keeps totals by day, so they cannot be filtered.</p>
          </div>
        );
      }}
    </Async>
  );
}
