import { ArrowDownToLine, Eye, FileText, Globe } from 'lucide-react';
import { useApi } from '../lib/api';
import type { Filter } from '../lib/filters';
import { bytes, num } from '../lib/format';
import { course, pointNames, pointNote, rangeOf } from '../lib/ranges';
import { change } from '../lib/worker';
import { canCompare, filterText, gather, TRAFFIC } from '../lib/zone-query';
import { Async, Button, Card, Empty } from '../ui/kit';
import { Trend, Trends } from '../ui/trend';
import { NEED, Rankings, RANKS, SAMPLED } from './zone-data';
import type { FigureProps } from './zone-analytics';

interface Sums { count: number; sum: { edgeResponseBytes: number; visits: number } }
interface Point extends Sums { dimensions: { time: string } }
interface Pages { count: number; dimensions: { time: string } }

export const NoTraffic = ({ filters, onClear }: { filters: Filter[]; onClear: () => void }) => (
  <Card><Empty title={filters.length ? 'No request matches' : 'No traffic in this period'} action={filters.length > 0 && <Button onClick={onClear}>Clear filters</Button>}>{filters.length ? 'Change the filters, or choose a longer period.' : 'Cloudflare only counts requests to proxied DNS records.'}</Empty></Card>
);

export function Traffic({ zone, period, filters, setFilters, limits }: FigureProps) {
  const compare = canCompare(limits.requests, period);
  const query = useApi(['zone-traffic', zone.id, period, filters, compare], async () => {
    const range = rangeOf(period), { text, variables, types } = filterText(TRAFFIC, filters);
    const now = `datetime_geq: $since, datetime_leq: $until, requestSource: "eyeball"${text}`, before = `datetime_geq: $before, datetime_lt: $since, requestSource: "eyeball"${text}`;
    // A page is an answer that worked and is HTML, as in Cloudflare's own analytics.
    const page = 'edgeResponseContentTypeName: "html", edgeResponseStatus_geq: 200, edgeResponseStatus_lt: 300', sums = 'count sum { edgeResponseBytes visits }', from = 'httpRequestsAdaptiveGroups';
    // The totals by hour are kept for a shorter time than those by day.
    const byDay = period === '7d' || period === '30d';
    const found = await gather<{ now: Sums[]; before: Sums[]; points: Point[]; pages: Pages[]; pagesBefore: { count: number }[]; people: { uniq: { uniques: number } }[] }>(zone.id, 'ZoneTrafficFigures', {
      now: `${from}(limit: 1, filter: { ${now} }) { ${sums} }`,
      before: compare && `${from}(limit: 1, filter: { ${before} }) { ${sums} }`,
      points: `${from}(limit: 1000, filter: { ${now} }, orderBy: [${range.field}_ASC]) { ${sums} dimensions { time: ${range.field} } }`,
      pages: `${from}(limit: 1000, filter: { ${now}, ${page} }, orderBy: [${range.field}_ASC]) { count dimensions { time: ${range.field} } }`,
      pagesBefore: compare && `${from}(limit: 1, filter: { ${before}, ${page} }) { count }`,
      people: !filters.length && period !== '1h' && (byDay ? 'httpRequests1dGroups(limit: 1, filter: { date_geq: $firstDay, date_leq: $lastDay }) { uniq { uniques } }' : 'httpRequests1hGroups(limit: 1, filter: { datetime_geq: $since, datetime_leq: $until }) { uniq { uniques } }'),
    }, { ...range, ...variables }, types);
    return { range, ...found };
  }, { keep: true });
  return (
    <Async query={query} bare needs={NEED} rows={8}>
      {({ range, now, before, points, pages, pagesBefore, people }) => {
        const all = now?.[0];
        if (!all?.count) return <NoTraffic filters={filters} onClear={() => setFilters([])} />;
        const names = pointNames(range), old = before?.[0], of = (f: (p: Point) => number) => course(range, points ?? [], (p) => p.dimensions.time, f, 'sum');
        const opened = (pages ?? []).reduce((n, p) => n + p.count, 0), visitors = people?.[0]?.uniq.uniques, compared = old ? `Compared with the ${range.label} before` : '';
        return (
          <div className="stack">
            <div className="zf-four"><Trends>
              <Trend title="Requests" icon={Globe} value={num(all.count)} delta={change(all.count, old?.count)} note={compared} bars points={names} lines={[{ name: 'Requests', values: of((p) => p.count) }]} />
              <Trend title="Data sent" icon={ArrowDownToLine} value={bytes(all.sum.edgeResponseBytes)} delta={change(all.sum.edgeResponseBytes, old?.sum.edgeResponseBytes)} note={`About ${bytes(all.sum.edgeResponseBytes / all.count)} per request`} bars format={bytes} points={names} lines={[{ name: 'Data', values: of((p) => p.sum.edgeResponseBytes) }]} />
              <Trend title="Page views" icon={FileText} value={num(opened)} delta={change(opened, pagesBefore?.[0]?.count)} note="Web pages that were opened" bars points={names} lines={[{ name: 'Page views', values: course(range, pages ?? [], (p) => p.dimensions.time, (p) => p.count, 'sum') }]} />
              <Trend title="Visits" icon={Eye} value={num(all.sum.visits)} delta={change(all.sum.visits, old?.sum.visits)} note={visitors ? `From ${num(visitors)} different IP addresses` : 'People who came from another site or directly'} bars points={names} lines={[{ name: 'Visits', values: of((p) => p.sum.visits) }]} />
            </Trends></div>
            <Rankings zone={zone} period={period} filters={filters} onPick={setFilters} measures={['requests', 'data', 'visits']} groups={[
              ['what', 'What was opened', [RANKS.path, RANKS.host, RANKS.content, RANKS.status]],
              ['who', 'Where it came from', [RANKS.country, RANKS.referrer, RANKS.ip, RANKS.network]],
              ['how', 'With what', [RANKS.browser, RANKS.system, RANKS.device, RANKS.agent]],
            ]} />
            <p className="small muted">{pointNote(range)} {SAMPLED}</p>
          </div>
        );
      }}
    </Async>
  );
}
