import { Activity, ArrowDownToLine, Cpu, Send } from 'lucide-react';
import { useApi } from '../lib/api';
import { ms } from '../lib/data-metrics';
import { bytes, num, percent } from '../lib/format';
import { OUTCOMES } from '../lib/pages-settings';
import { course, pointNames, pointNote, rangeOf, top } from '../lib/ranges';
import { go } from '../lib/route';
import { change } from '../lib/worker';
import { spaced, statusName } from '../lib/zone-names';
import { canCompare, gather } from '../lib/zone-query';
import { BarList } from '../ui/chart';
import { Async, Button, Card, Empty } from '../ui/kit';
import { Trend, Trends } from '../ui/trend';
import type { FigureProps } from './zone-analytics';
import { NEED } from './zone-data';

interface Sums { requests: number; subrequests: number; totalCpuTime: number; responseBodySize: number }
type Answers = {
  before: { sum: Sums }[];
  points: { sum: Sums; dimensions: { status: string; time: string } }[];
  hosts: { sum: { subrequests: number }; dimensions: { host: string } }[];
  codes: { sum: { subrequests: number }; dimensions: { status: number } }[];
  asked: { sum: { subrequests: number }; dimensions: { time: string } }[];
};

/** What Workers did on the addresses of this domain, and what they asked servers for. */
export function ZoneWorkers({ zone, period, limits }: FigureProps) {
  const compare = canCompare(limits.workers, period);
  const query = useApi(['zone-workers', zone.id, period, compare], async () => {
    const range = rangeOf(period), now = 'datetime_geq: $since, datetime_leq: $until', sums = 'sum { requests subrequests totalCpuTime responseBodySize }', from = 'workersZoneInvocationsAdaptiveGroups', fetches = 'workersZoneSubrequestsAdaptiveGroups';
    const found = await gather<Answers>(zone.id, 'ZoneWorkers', {
      points: `${from}(limit: 2000, filter: { ${now} }, orderBy: [${range.field}_ASC]) { ${sums} dimensions { status time: ${range.field} } }`,
      before: compare && `${from}(limit: 1, filter: { datetime_geq: $before, datetime_lt: $since }) { ${sums} }`,
      asked: `${fetches}(limit: 1000, filter: { ${now} }, orderBy: [${range.field}_ASC]) { sum { subrequests } dimensions { time: ${range.field} } }`,
      hosts: `${fetches}(limit: 50, filter: { ${now} }, orderBy: [sum_subrequests_DESC]) { sum { subrequests } dimensions { host: hostname } }`,
      codes: `${fetches}(limit: 50, filter: { ${now} }, orderBy: [sum_subrequests_DESC]) { sum { subrequests } dimensions { status: httpResponseStatus } }`,
    }, { ...range });
    return { range, ...found };
  }, { keep: true });
  return (
    <Async query={query} bare needs={NEED} rows={8}>
      {({ range, points, before, asked, hosts, codes }) => {
        const groups = points ?? [], total = (f: (s: Sums) => number, list = groups) => list.reduce((n, g) => n + f(g.sum), 0), requests = total((s) => s.requests), old = before?.[0]?.sum;
        if (!requests) return <Card><Empty title="No Worker ran on this domain" action={<Button onClick={() => go('zones', zone.id, 'rules', 'routes')}>Open Worker routes</Button>}>A route sends requests of this domain to a Worker.</Empty></Card>;
        const names = pointNames(range), timeOf = (g: { dimensions: { time: string } }) => g.dimensions.time, of = (list: typeof groups, f: (s: Sums) => number) => course(range, list, timeOf, (g) => f(g.sum), 'sum');
        const good = groups.filter((g) => g.dimensions.status === 'success'), bad = groups.filter((g) => g.dimensions.status !== 'success'), failed = total((s) => s.requests, bad), cpu = total((s) => s.totalCpuTime) / 1000, fetched = (asked ?? []).reduce((n, g) => n + g.sum.subrequests, 0);
        const times = of(groups, (s) => s.totalCpuTime), runs = of(groups, (s) => s.requests);
        return (
          <div className="stack">
            <div className="zf-four"><Trends>
              <Trend title="Requests to Workers" icon={Activity} value={num(requests)} delta={change(requests, old?.requests)} note={failed ? `${percent(failed, requests)} did not succeed` : 'All of them succeeded'} bars points={names} lines={[{ name: 'Succeeded', values: of(good, (s) => s.requests) }, { name: 'Others', values: of(bad, (s) => s.requests), color: 'var(--bad)' }]} />
              <Trend title="Requests to servers" icon={Send} value={num(fetched)} note={`${num(fetched / requests)} for each request to a Worker`} bars points={names} lines={[{ name: 'Requests', values: course(range, asked ?? [], timeOf, (g) => g.sum.subrequests, 'sum') }]} />
              <Trend title="CPU time per request" icon={Cpu} value={ms(cpu / requests)} delta={old?.requests ? change(cpu / requests, old.totalCpuTime / 1000 / old.requests) : null} note="On average" points={names} format={ms} lines={[{ name: 'CPU time', values: times.map((t, i) => (runs[i] ? t / 1000 / runs[i] : null)) }]} />
              <Trend title="Data sent" icon={ArrowDownToLine} value={bytes(total((s) => s.responseBodySize))} delta={change(total((s) => s.responseBodySize), old?.responseBodySize)} note="Answers of Workers" bars points={names} format={bytes} lines={[{ name: 'Data', values: of(groups, (s) => s.responseBodySize) }]} />
            </Trends></div>
            <div className="bar-lists">
              <BarList title="How the runs ended" empty="Nothing was counted." items={top(groups, (g) => OUTCOMES[g.dimensions.status] ?? (spaced(g.dimensions.status) || 'Unknown'), (g) => g.sum.requests)} />
              <BarList title="Answers of the servers" empty="Workers asked no server." items={top(codes ?? [], (c) => statusName(c.dimensions.status), (c) => c.sum.subrequests)} />
            </div>
            <BarList title="Servers that Workers asked" empty="Workers asked no server." items={top(hosts ?? [], (h) => h.dimensions.host || 'Unknown', (h) => h.sum.subrequests)} />
            <p className="small muted">{pointNote(range)} Estimated from a sample. Cloudflare counts here for the whole domain. Each Worker has its own figures on <button type="button" className="link" onClick={() => go('workers')}>its page</button>.</p>
          </div>
        );
      }}
    </Async>
  );
}
