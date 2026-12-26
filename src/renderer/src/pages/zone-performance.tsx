import { Server, Timer, TriangleAlert, Unplug } from 'lucide-react';
import { useApi } from '../lib/api';
import { withFilter } from '../lib/filters';
import { num } from '../lib/format';
import { took } from '../lib/gateway';
import { course, finest, pct, pointNames, pointNote, rangeOf, top } from '../lib/ranges';
import { ascii } from '../lib/tunnel';
import { change } from '../lib/worker';
import { placeName, statusName } from '../lib/zone-names';
import { canCompare, filterText, gather, TRAFFIC } from '../lib/zone-query';
import { BarList } from '../ui/chart';
import { Figures } from '../ui/figures';
import { Async, Card, Empty } from '../ui/kit';
import { Trend, Trends } from '../ui/trend';
import type { FigureProps } from './zone-analytics';
import { NEED, SAMPLED, useFirst } from './zone-data';
import { NoTraffic } from './zone-traffic';

interface Ratio { status4xx: number; status5xx: number }
interface Edge { edgeTimeToFirstByteMsP50: number; edgeTimeToFirstByteMsP95: number; edgeTimeToFirstByteMsP99: number }
interface Origin { originResponseDurationMsP50: number; originResponseDurationMsP95: number; originResponseDurationMsP99: number }
interface Time { time: string }
type Answers = {
  now: { count: number; ratio: Ratio }[];
  points: { count: number; ratio: Ratio; dimensions: Time }[];
  before: { ratio: Ratio }[];
  edge: { quantiles: Edge }[];
  edgeBefore: { quantiles: Edge }[];
  edgePoints: { quantiles: Edge; dimensions: Time }[];
  origin: { count: number; quantiles: Origin }[];
  originBefore: { quantiles: Origin }[];
  originPoints: { quantiles: Origin; dimensions: Time }[];
};
const EDGE = 'quantiles { edgeTimeToFirstByteMsP50 edgeTimeToFirstByteMsP95 edgeTimeToFirstByteMsP99 }', ORIGIN = 'quantiles { originResponseDurationMsP50 originResponseDurationMsP95 originResponseDurationMsP99 }';
const FROM = 'httpRequestsAdaptiveGroups';
/** Requests that never went to the server have no time there, and would make it look fast. */
const ASKED = 'originResponseStatus_gt: 0';

export function Performance(props: FigureProps) {
  const { zone, period, filters, setFilters, limits } = props, compare = canCompare(limits.requests, period);
  const query = useApi(['zone-performance', zone.id, period, filters, compare], async () => {
    const range = rangeOf(period), { text, variables, types } = filterText(TRAFFIC, filters);
    const now = `datetime_geq: $since, datetime_leq: $until, requestSource: "eyeball"${text}`, before = `datetime_geq: $before, datetime_lt: $since, requestSource: "eyeball"${text}`;
    const course = `orderBy: [${range.field}_ASC]`, time = `dimensions { time: ${range.field} }`;
    const found = await gather<Answers>(zone.id, 'ZonePerformance', {
      now: `${FROM}(limit: 1, filter: { ${now} }) { count ratio { status4xx status5xx } }`,
      points: `${FROM}(limit: 1000, filter: { ${now} }, ${course}) { count ratio { status4xx status5xx } ${time} }`,
      before: compare && `${FROM}(limit: 1, filter: { ${before} }) { ratio { status4xx status5xx } }`,
      edge: `${FROM}(limit: 1, filter: { ${now} }) { ${EDGE} }`,
      edgeBefore: compare && `${FROM}(limit: 1, filter: { ${before} }) { ${EDGE} }`,
      edgePoints: `${FROM}(limit: 1000, filter: { ${now} }, ${course}) { ${EDGE} ${time} }`,
      origin: `${FROM}(limit: 1, filter: { ${now}, ${ASKED} }) { count ${ORIGIN} }`,
      originBefore: compare && `${FROM}(limit: 1, filter: { ${before}, ${ASKED} }) { ${ORIGIN} }`,
      originPoints: `${FROM}(limit: 1000, filter: { ${now}, ${ASKED} }, ${course}) { ${ORIGIN} ${time} }`,
    }, { ...range, ...variables }, types);
    return { range, ...found };
  }, { keep: true });
  return (
    <Async query={query} bare needs={NEED} rows={8}>
      {({ range, now, points, before, edge, edgeBefore, edgePoints, origin, originBefore, originPoints }) => {
        const all = now?.[0];
        if (!all?.count) return <NoTraffic filters={filters} onClear={() => setFilters([])} />;
        const names = pointNames(range), each = finest(range), hours = pointNames(each), timeOf = (g: { dimensions: Time }) => g.dimensions.time;
        // An hour with many requests counts more than a quiet one.
        const failing = (of: keyof Ratio) => { const failed = course(range, points ?? [], timeOf, (p) => p.ratio[of] * p.count, 'sum'), total = course(range, points ?? [], timeOf, (p) => p.count, 'sum'); return failed.map((n, i) => (total[i] ? (n / total[i]) * 100 : null)); };
        const quick = edge?.[0]?.quantiles, server = origin?.[0]?.count ? origin[0].quantiles : undefined;
        return (
          <div className="stack">
            <div className="zf-four"><Trends>
              {quick && <Trend title="Time until the first byte" icon={Timer} value={took(quick.edgeTimeToFirstByteMsP50)} delta={change(quick.edgeTimeToFirstByteMsP50, edgeBefore?.[0]?.quantiles.edgeTimeToFirstByteMsP50)} note={`Slowest 5%: ${took(quick.edgeTimeToFirstByteMsP95)}, slowest 1%: ${took(quick.edgeTimeToFirstByteMsP99)}`} points={hours} format={took}
                lines={[{ name: 'Median', values: course(each, edgePoints ?? [], timeOf, (p) => p.quantiles.edgeTimeToFirstByteMsP50, 'last') }, { name: 'Slowest 5%', values: course(each, edgePoints ?? [], timeOf, (p) => p.quantiles.edgeTimeToFirstByteMsP95, 'last') }]} />}
              {server && <Trend title="Time of your server" icon={Server} value={took(server.originResponseDurationMsP50)} delta={change(server.originResponseDurationMsP50, originBefore?.[0]?.quantiles.originResponseDurationMsP50)} note={`Slowest 5%: ${took(server.originResponseDurationMsP95)}, slowest 1%: ${took(server.originResponseDurationMsP99)}`} points={hours} format={took}
                lines={[{ name: 'Median', values: course(each, originPoints ?? [], timeOf, (p) => p.quantiles.originResponseDurationMsP50, 'last') }, { name: 'Slowest 5%', values: course(each, originPoints ?? [], timeOf, (p) => p.quantiles.originResponseDurationMsP95, 'last') }]} />}
              <Trend title="Server errors" icon={Unplug} value={pct(all.ratio.status5xx * 100)} delta={change(all.ratio.status5xx, before?.[0]?.ratio.status5xx)} note={`About ${num(Math.round(all.ratio.status5xx * all.count))} requests, codes from 500`} points={names} format={(n) => pct(n)} lines={[{ name: 'Server errors', values: failing('status5xx'), color: 'var(--bad)' }]} />
              <Trend title="Refused or not found" icon={TriangleAlert} value={pct(all.ratio.status4xx * 100)} delta={change(all.ratio.status4xx, before?.[0]?.ratio.status4xx)} note={`About ${num(Math.round(all.ratio.status4xx * all.count))} requests, codes 400 to 499`} points={names} format={(n) => pct(n)} lines={[{ name: 'Refused or not found', values: failing('status4xx') }]} />
            </Trends></div>
            {(!quick || !server) && <p className="ai-quiet">{!quick ? 'Cloudflare does not tell the response times on the plan of this domain.' : 'No request went to your server in this period, or Cloudflare does not tell its times on this plan.'}</p>}
            <Slow {...props} />
            <p className="small muted">{pointNote(range, true)} {SAMPLED} The large times are medians: half of the requests were faster. The time until the first byte is measured at Cloudflare, without the way to the visitor.</p>
          </div>
        );
      }}
    </Async>
  );
}

type Lists = {
  pages: { count: number; ratio: Ratio; quantiles: Edge & Origin; dimensions: { path: string; host: string } }[];
  codes: { count: number; dimensions: { status: number } }[];
  failing: { count: number; dimensions: { path: string } }[];
  countries: { count: number; quantiles: Edge; dimensions: { country: string } }[];
};
/** So many of the pages with the most requests are compared. Among all of them, single slow requests would come first. */
const BUSIEST = 100;

function Slowest({ name, pages, onPick }: { name: string; pages: Lists['pages']; onPick: (path: string) => void }) {
  const [shown, more] = useFirst([...pages].sort((a, b) => b.quantiles.edgeTimeToFirstByteMsP95 - a.quantiles.edgeTimeToFirstByteMsP95));
  return (
    <Card title="Slowest pages">
      {!pages.length ? <Empty title="Nothing to show" /> : (
        <div className="table-wrap">
          <table>
            <thead><tr><th>Address</th><th className="num">Requests</th><th className="num">Median</th><th className="num">Slowest 5%</th><th className="num">Your server</th><th className="num">Failed</th></tr></thead>
            <tbody>
              {shown.map((p) => (
                <tr key={`${p.dimensions.host}${p.dimensions.path}`}>
                  <td><div className="cell main"><button type="button" className="link mono" title={`Show only: ${p.dimensions.path}`} onClick={() => onPick(p.dimensions.path)}>{p.dimensions.host !== name && p.dimensions.host}{p.dimensions.path}</button></div></td>
                  <td className="num">{num(p.count)}</td><td className="num">{took(p.quantiles.edgeTimeToFirstByteMsP50)}</td><td className="num">{took(p.quantiles.edgeTimeToFirstByteMsP95)}</td>
                  <td className="num">{p.quantiles.originResponseDurationMsP50 ? took(p.quantiles.originResponseDurationMsP50) : <span className="faint">Cached</span>}</td><td className="num">{pct(p.ratio.status5xx * 100)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <div className="table-foot"><span>Of the {BUSIEST} addresses with the most requests. “Failed” counts server errors.</span>{more}</div>
    </Card>
  );
}

/** Which pages are slow, and which fail. */
function Slow({ zone, period, filters, setFilters }: FigureProps) {
  const query = useApi(['zone-slow', zone.id, period, filters], async () => {
    const { text, variables, types } = filterText(TRAFFIC, filters), now = `datetime_geq: $since, datetime_leq: $until, requestSource: "eyeball"${text}`, failed = `${now}, edgeResponseStatus_geq: 500`;
    return gather<Lists>(zone.id, 'ZoneSlow', {
      pages: `${FROM}(limit: ${BUSIEST}, filter: { ${now} }, orderBy: [count_DESC]) { count ratio { status4xx status5xx } quantiles { edgeTimeToFirstByteMsP50 edgeTimeToFirstByteMsP95 originResponseDurationMsP50 } dimensions { path: clientRequestPath host: clientRequestHTTPHost } }`,
      codes: `${FROM}(limit: 30, filter: { ${failed} }, orderBy: [count_DESC]) { count dimensions { status: edgeResponseStatus } }`,
      failing: `${FROM}(limit: 50, filter: { ${failed} }, orderBy: [count_DESC]) { count dimensions { path: clientRequestPath } }`,
      countries: `${FROM}(limit: 20, filter: { ${now} }, orderBy: [count_DESC]) { count quantiles { edgeTimeToFirstByteMsP50 } dimensions { country: clientCountryName } }`,
    }, { ...rangeOf(period), ...variables }, types);
  }, { keep: true });
  const only = (field: string, value: string) => setFilters(withFilter(filters, { field, op: 'is', value }));
  return (
    <Figures query={query} what="slow pages and errors">
      {({ pages, codes, failing, countries }) => (
        <div className="stack">
          {pages && <Slowest name={ascii(zone.name)} pages={pages} onPick={(path) => only('path', path)} />}
          <div className="bar-lists">
            {codes && <BarList title="Server errors by code" empty="No request failed in this period." items={codes.map((c) => ({ id: String(c.dimensions.status), label: statusName(c.dimensions.status), value: c.count }))} onPick={({ id }) => only('status', id)} />}
            {failing && <BarList title="Server errors by path" empty="No request failed in this period." items={top(failing, (f) => f.dimensions.path || 'Unknown', (f) => f.count)} onPick={({ id }) => only('path', id)} />}
          </div>
          {countries && <BarList title="Median time by country" empty="Nothing was counted." format={took} items={top(countries, (c) => placeName(c.dimensions.country), (c) => c.quantiles.edgeTimeToFirstByteMsP50, (c) => c.dimensions.country)} onPick={({ id }) => { if (id) only('country', id); }} />}
        </div>
      )}
    </Figures>
  );
}
