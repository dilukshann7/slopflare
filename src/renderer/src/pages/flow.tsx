import { ArrowDownUp, Boxes } from 'lucide-react';
import { useState } from 'react';
import { useAccount } from '../lib/account';
import { useApi } from '../lib/api';
import { ANALYTICS, bits, compares, delta, deltaNote, speeds } from '../lib/data-metrics';
import { bytes, num } from '../lib/format';
import { askAccount } from '../lib/questions';
import { course, pointNames, pointNote, rangeOf, top, total, type RangeId } from '../lib/ranges';
import { BarList } from '../ui/chart';
import { Figures, RangePicker, useRange } from '../ui/figures';
import { Card, Empty, Segmented } from '../ui/kit';
import { Trend, Trends } from '../ui/trend';
import { Remarks } from './stores';

interface Sum { sum: { bits: number; packets: number } }
type By<D> = Sum & { dimensions: D };
type Flow = {
  before: Sum[];
  points: By<{ time: string }>[];
  sources: By<{ value: string }>[];
  targets: By<{ value: string }>[];
  ports: By<{ value: number; protocol: string }>[];
  protocols: By<{ value: string }>[];
  routers: By<{ value: string }>[];
};
const SET = 'mnmFlowDataAdaptiveGroups', SUMS = 'sum { bits packets }';
const load = async (account: string, id: RangeId) => {
  const range = rangeOf(id), now = 'datetime_geq: $since, datetime_leq: $until', list = (dimensions: string) => `${SET}(limit: 50, filter: { ${now} }, orderBy: [sum_bits_DESC]) { ${SUMS} dimensions { ${dimensions} } }`;
  return { range, ...(await askAccount<Flow>(account, 'NetworkFlow', {
    before: compares(range) && `${SET}(limit: 1, filter: { datetime_geq: $before, datetime_lt: $since }) { ${SUMS} }`,
    points: `${SET}(limit: 1000, filter: { ${now} }, orderBy: [${range.field}_ASC]) { ${SUMS} dimensions { time: ${range.field} } }`,
    sources: list('value: sourceAddress'), targets: list('value: destinationAddress'), ports: list('value: destinationPort protocol: protocolString'), protocols: list('value: protocolString'), routers: list('value: routerAddress'),
  }, range)) };
};
const pace = (n: number) => `${num(n)} a second`;

/** What the routers of the account saw, above the rules that watch it. */
export function FlowTraffic() {
  const account = useAccount(), [at, setAt] = useRange('flow'), [by, setBy] = useState<'bits' | 'packets'>('bits');
  const query = useApi(['network-flow', account.id, at], () => load(account.id, at), { keep: true });
  return (
    <Figures query={query} what="the traffic of your networks" needs={ANALYTICS}>
      {({ range, before: [old], points, sources, targets, ports, protocols, routers }) => {
        const names = pointNames(range), of = (what: 'bits' | 'packets') => course(range, points, (p) => p.dimensions.time, (p) => p.sum[what], 'sum'), amount = of('bits'), packets = of('packets'), all = total(amount);
        const tools = <RangePicker value={at} onChange={setAt} />;
        if (!all) return <div className="stack">{tools}<Card><Empty title="No router sent any data in this time">Network Flow is free. Set your routers up in the Cloudflare dashboard, so that they send NetFlow or sFlow data. Their traffic then shows up here.</Empty></Card></div>;
        const rank = <D,>(list: By<D>[], name: (d: D) => string) => top(list, (g) => name(g.dimensions), (g) => (by === 'bits' ? g.sum.bits / 8 : g.sum.packets)), format = by === 'bits' ? bytes : num;
        // The amounts are bits, and a speed is worked out from bytes.
        const fast = speeds(range, amount.map((n) => n / 8)), many = speeds(range, packets.map((n) => n / 8));
        return (
          <div className={`stack ${query.isPlaceholderData ? 'stale' : ''}`}>
            {tools}
            <Trends>
              <Trend title="Traffic" icon={ArrowDownUp} value={bytes(all / 8)} delta={delta(range, all, old?.sum.bits)} note={`Up to ${bits(Math.max(...fast))}. ${deltaNote(range) ?? ''}`} format={bits} points={names} lines={[{ name: 'Speed', values: fast }]} />
              <Trend title="Packets" icon={Boxes} value={num(total(packets))} delta={delta(range, total(packets), old?.sum.packets)} note={`Up to ${pace(Math.max(...many))}`} format={num} points={names} lines={[{ name: 'Packets a second', values: many, color: 'var(--series-2)' }]} />
            </Trends>
            <Segmented label="Count by" value={by} onChange={setBy} options={[['bits', 'Data'], ['packets', 'Packets']]} />
            <div className="bar-lists">
              <BarList title="Where it goes" items={rank(targets, (d) => d.value || 'Unknown')} format={format} empty="Nothing was counted." />
              <BarList title="Where it comes from" items={rank(sources, (d) => d.value || 'Unknown')} format={format} empty="Nothing was counted." />
              <BarList title="Ports" items={rank(ports, (d) => (d.value ? `${d.value} ${d.protocol}` : d.protocol || 'Unknown'))} format={format} empty="Nothing was counted." />
              <BarList title="Protocols" items={rank(protocols, (d) => d.value || 'Unknown')} format={format} empty="Nothing was counted." />
              {routers.length > 1 && <BarList title="Routers" items={rank(routers, (d) => d.value || 'Unknown')} format={format} empty="Nothing was counted." />}
            </div>
            <Remarks>{pointNote(range)} Routers report only a sample of their packets, and Cloudflare works the whole traffic out from it.</Remarks>
          </div>
        );
      }}
    </Figures>
  );
}
