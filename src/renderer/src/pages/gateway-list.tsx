import { num, percent } from '../lib/format';
import { merge, METRICS, NOTHING, providerName, usd, type Sums } from '../lib/gateway';
import type { Row } from '../lib/resource';
import { change } from '../lib/worker';
import { BarList } from '../ui/chart';
import { Figures, RangePicker, Tile } from '../ui/figures';
import type { MoreColumn } from '../ui/resource';
import { FIGURES_NEED, SAMPLED, useGatewayRange, useListFigures } from './gateway-data';
import './gateway.css';

const tokens = METRICS.tokens.of;

/** Above the list: all gateways together. */
export function GatewayTotals() {
  const [range, setRange] = useGatewayRange();
  const query = useListFigures();
  return (
    <div className="stack tight">
      <div className="row wrap between gw-line"><h2>All gateways</h2><RangePicker value={range} onChange={setRange} /></div>
      <Figures query={query} what="requests, tokens and cost" needs={FIGURES_NEED}>
        {({ range: { label }, now: [now = NOTHING], before: [before] }) => {
          const than = (value: number, old: ((s: Sums) => number)) => { const delta = before && change(value, old(before)); return delta ? `${delta} against the ${label} before` : undefined; };
          return (
            <div className={`tiles ${query.isPlaceholderData ? 'stale' : ''}`}>
              <Tile label="Requests" value={num(now.count)} note={now.count ? than(now.count, (s) => s.count) : `None in the last ${label}`} />
              <Tile label="Tokens" value={num(tokens(now))} note={than(tokens(now), tokens)} />
              <Tile label="Cost" value={usd(now.sum.cost)} note={than(now.sum.cost, (s) => s.sum.cost)} />
              <Tile label="Errors" value={num(now.sum.erroredRequests)} note={now.count ? `${percent(now.sum.erroredRequests, now.count)} of all requests` : undefined} />
              <Tile label="From cache" value={percent(now.sum.cachedRequests, now.count)} note={now.count ? `${num(now.sum.cachedRequests)} requests` : undefined} />
            </div>
          );
        }}
      </Figures>
    </div>
  );
}

/** Below the list: which models and providers they used. */
export function GatewayModels() {
  const query = useListFigures();
  if (!query.data?.now[0]?.count) return null;
  const { models, range } = query.data;
  const bars = (nameOf: (m: (typeof models)[number]) => string, label: (name: string) => string) => merge(models, nameOf).map((m) => ({ id: m.name, label: label(m.name), value: m.count }));
  return (
    <div className="stack tight">
      <div className="gw-half">
        <BarList title={`Requests by model, last ${range.label}`} items={bars((m) => m.dimensions.model, (name) => name || 'Unknown model')} empty="" />
        <BarList title={`Requests by provider, last ${range.label}`} items={bars((m) => m.dimensions.provider, providerName)} empty="" />
      </div>
      <p className="small muted">{SAMPLED}</p>
    </div>
  );
}

/** One figure of one gateway. All of them read the same answer. A gateway that is not in it had no request. */
const cell = (read: (s: Sums) => string) => function Cell({ row }: { row: Row }) {
  const { data } = useListFigures();
  return <>{data ? read(data.gateways.find((g) => g.dimensions.gateway === row.id) ?? NOTHING) : '\u2013'}</>;
};
export const GATEWAY_COLUMNS: MoreColumn[] = [
  { label: 'Requests', cell: cell((s) => num(s.count)) },
  { label: 'Tokens', cell: cell((s) => num(tokens(s))) },
  { label: 'Cost', cell: cell((s) => usd(s.sum.cost)) },
  { label: 'Errors', cell: cell((s) => num(s.sum.erroredRequests)) },
];
