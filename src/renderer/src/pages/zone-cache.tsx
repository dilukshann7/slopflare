import { Archive, DatabaseZap, HardDriveDownload } from 'lucide-react';
import { useState } from 'react';
import { useApi } from '../lib/api';
import { withFilter } from '../lib/filters';
import { bytes, num, percent } from '../lib/format';
import { course, pointNames, pointNote, rangeOf, top } from '../lib/ranges';
import { go } from '../lib/route';
import { ascii } from '../lib/tunnel';
import type { Zone } from '../lib/types';
import { change } from '../lib/worker';
import { cacheAbout, cachedAs, cacheName, contentName, UNCACHED, type Cached } from '../lib/zone-names';
import { canCompare, filterText, gather, TRAFFIC } from '../lib/zone-query';
import { BarList } from '../ui/chart';
import { Tile } from '../ui/figures';
import { Async, Button, Card, Empty, Segmented } from '../ui/kit';
import { Trend, Trends } from '../ui/trend';
import type { FigureProps } from './zone-analytics';
import { NEED, SAMPLED, useDay, useFirst } from './zone-data';
import { NoTraffic } from './zone-traffic';

interface Group { count: number; sum: { edgeResponseBytes: number }; dimensions: { cache: string; time: string } }
interface Page { count: number; sum: { edgeResponseBytes: number }; dimensions: { path: string; host: string; cache: string } }
interface Kind { count: number; sum: { edgeResponseBytes: number }; dimensions: { type: string } }
type Of = 'requests' | 'data';
const LINES: [Cached, string][] = [['cache', 'From the cache'], ['server', 'From your server'], ['made', 'Made by Cloudflare']];
const COLORS: Record<Cached, string> = { cache: 'var(--series-1)', server: 'var(--series-2)', made: 'var(--rest-mark)' };
const VALUE: Record<Of, (g: { count: number; sum: { edgeResponseBytes: number } }) => number> = { requests: (g) => g.count, data: (g) => g.sum.edgeResponseBytes };

export function CacheFigures({ zone, period, filters, setFilters, limits }: FigureProps) {
  const compare = canCompare(limits.requests, period);
  const [of, setOf] = useState<Of>('requests');
  const query = useApi(['zone-cache', zone.id, period, filters, compare, of], async () => {
    const range = rangeOf(period), { text, variables, types } = filterText(TRAFFIC, filters), from = 'httpRequestsAdaptiveGroups', sums = 'count sum { edgeResponseBytes }';
    const now = `datetime_geq: $since, datetime_leq: $until, requestSource: "eyeball"${text}`, open = `${now}, cacheStatus_in: ${JSON.stringify(UNCACHED)}`, order = of === 'data' ? 'sum_edgeResponseBytes_DESC' : 'count_DESC';
    const found = await gather<{ points: Group[]; before: Group[]; pages: Page[]; kinds: Kind[] }>(zone.id, 'ZoneCache', {
      points: `${from}(limit: 2000, filter: { ${now} }, orderBy: [${range.field}_ASC]) { ${sums} dimensions { cache: cacheStatus time: ${range.field} } }`,
      before: compare && `${from}(limit: 50, filter: { datetime_geq: $before, datetime_lt: $since, requestSource: "eyeball"${text} }) { ${sums} dimensions { cache: cacheStatus } }`,
      pages: `${from}(limit: 50, filter: { ${open} }, orderBy: [${order}]) { ${sums} dimensions { path: clientRequestPath host: clientRequestHTTPHost cache: cacheStatus } }`,
      kinds: `${from}(limit: 50, filter: { ${open} }, orderBy: [${order}]) { ${sums} dimensions { type: edgeResponseContentTypeName } }`,
    }, { ...range, ...variables }, types);
    return { range, of, ...found };
  }, { keep: true });
  return (
    <div className="stack">
      <Async query={query} bare needs={NEED} rows={8}>
        {({ range, of: by, points, before, pages, kinds }) => {
          const groups = points ?? [], names = pointNames(range);
          const sum = (list: Group[], what: Of, kind?: Cached) => list.filter((g) => !kind || cachedAs(g.dimensions.cache, what) === kind).reduce((n, g) => n + VALUE[what](g), 0);
          const lines = (what: Of) => LINES.map(([kind, name]) => ({ name, color: COLORS[kind], values: course(range, groups.filter((g) => cachedAs(g.dimensions.cache, what) === kind), (g) => g.dimensions.time, VALUE[what], 'sum') }));
          const requests = sum(groups, 'requests'), data = sum(groups, 'data'), show = by === 'data' ? bytes : num;
          if (!requests) return <NoTraffic filters={filters} onClear={() => setFilters([])} />;
          const only = (field: string, value: string) => setFilters(withFilter(filters, { field, op: 'is', value }));
          return (
            <div className="stack">
              <Trends>
                <Trend title="Requests from the cache" icon={DatabaseZap} value={percent(sum(groups, 'requests', 'cache'), requests)} delta={before && change(sum(groups, 'requests', 'cache') / requests, sum(before, 'requests', 'cache') / (sum(before, 'requests') || 1))} note={`${num(sum(groups, 'requests', 'server'))} requests had to go to your server`} bars points={names} lines={lines('requests')} />
                <Trend title="Data from the cache" icon={HardDriveDownload} value={percent(sum(groups, 'data', 'cache'), data)} delta={before && change(sum(groups, 'data', 'cache') / data, sum(before, 'data', 'cache') / (sum(before, 'data') || 1))} note={`Your server sent ${bytes(sum(groups, 'data', 'server'))}`} bars format={bytes} points={names} lines={lines('data')} />
              </Trends>
              <div className="row wrap between">
                <h2 className="zf-title">What is not cached</h2>
                <Segmented label="Count by" value={of} onChange={setOf} options={[['requests', 'Requests'], ['data', 'Data']]} />
              </div>
              <Uncached zone={zone} pages={pages ?? []} onPick={(path) => only('path', path)} />
              <div className="bar-lists">
                <BarList title="By cache status" empty="Nothing was counted." format={show} items={top(groups, (g) => cacheName(g.dimensions.cache), VALUE[by], (g) => g.dimensions.cache)} onPick={({ id }) => { if (id) only('cache', id); }} />
                <BarList title="Not cached, by content type" empty="Nothing was counted." format={show} items={top(kinds ?? [], (g) => contentName(g.dimensions.type), VALUE[by], (g) => g.dimensions.type)} onPick={({ id }) => { if (id) only('content', id); }} />
              </div>
              <p className="small muted">{pointNote(range)} {SAMPLED} A copy that your server only confirmed counts as its request, but its data came from the cache.</p>
            </div>
          );
        }}
      </Async>
      <Reserve zone={zone} period={period} />
    </div>
  );
}

function Uncached({ zone, pages, onPick }: { zone: Zone; pages: Page[]; onPick: (path: string) => void }) {
  const [shown, more] = useFirst(pages);
  return (
    <Card title="Addresses that your server had to answer" actions={<Button onClick={() => go('zones', zone.id, 'rules', 'cache')}>Open cache rules</Button>}>
      {!pages.length ? <Empty title="Nothing to show">Every request in this period was answered without your server.</Empty> : (
        <div className="table-wrap">
          <table>
            <thead><tr><th>Address</th><th>Why</th><th className="num">Requests</th><th className="num">Data</th></tr></thead>
            <tbody>
              {shown.map((p) => (
                <tr key={`${p.dimensions.host}${p.dimensions.path} ${p.dimensions.cache}`}>
                  <td><div className="cell main"><button type="button" className="link mono" title={`Show only: ${p.dimensions.host}${p.dimensions.path}`} onClick={() => onPick(p.dimensions.path)}>{p.dimensions.host !== ascii(zone.name) && p.dimensions.host}{p.dimensions.path}</button></div></td>
                  <td><span title={cacheAbout(p.dimensions.cache)}>{cacheName(p.dimensions.cache)}</span></td>
                  <td className="num">{num(p.count)}</td><td className="num">{bytes(p.sum.edgeResponseBytes)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {more && <div className="table-foot"><span>A cache rule can keep pages that are the same for everybody.</span>{more}</div>}
    </Card>
  );
}

/** Only for domains that use Cache Reserve. */
function Reserve({ zone, period }: Pick<FigureProps, 'zone' | 'period'>) {
  const query = useApi(['zone-cache-reserve', zone.id, period], async () => gather<{ stored: { max: { storedBytes: number; objectCount: number } }[]; operations: { sum: { requests: number }; dimensions: { kind: string } }[] }>(zone.id, 'ZoneCacheReserve', {
    stored: 'cacheReserveStorageAdaptiveGroups(limit: 1, filter: { datetime_geq: $since, datetime_leq: $until }, orderBy: [date_DESC]) { max { storedBytes objectCount } dimensions { date } }',
    operations: 'cacheReserveOperationsAdaptiveGroups(limit: 10, filter: { datetime_geq: $since, datetime_leq: $until }) { sum { requests } dimensions { kind: operationClass } }',
  }, { ...rangeOf(period) }), { keep: true });
  const stored = query.data?.stored?.[0]?.max, used = query.data?.operations ?? [];
  if (!stored?.storedBytes && !used.length) return null;
  const kinds = top(used, (o) => o.dimensions.kind.replace(/^class[\s_-]*/i, '').toUpperCase(), (o) => o.sum.requests);
  return (
    <div className="stack tight">
      <div className="row"><h2 className="zf-title">Cache Reserve</h2></div>
      <div className="tiles">
        <Tile label="Stored" value={bytes(stored?.storedBytes)} note={`${num(stored?.objectCount)} files`} />
        {kinds.map((k) => <Tile key={k.id} label={`Operations of class ${k.label || 'unknown'}`} value={num(k.value)} note={k.label === 'A' ? 'Mostly writes, billed' : k.label === 'B' ? 'Mostly reads, billed' : undefined} />)}
      </div>
    </div>
  );
}

/** One line above the settings of the cache, with the way to the figures. */
export function CacheLine({ zone }: { zone: Zone }) {
  const sum = useDay(zone).data?.now?.[0]?.sum;
  if (!sum?.requests) return null;
  return (
    <section className="card extra-line">
      <span className="row"><Archive size={15} /> <span>In the last 24 hours, <b>{percent(sum.cachedRequests, sum.requests)}</b> of the requests and <b>{percent(sum.cachedBytes, sum.bytes)}</b> of the data came from the cache.</span></span>
      <span className="end"><button type="button" className="link go" onClick={() => go('zones', zone.id, 'analytics', 'cache')}>See what is not cached</button></span>
    </section>
  );
}
