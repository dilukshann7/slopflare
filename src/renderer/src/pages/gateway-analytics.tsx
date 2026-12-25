import { Activity, Coins, DatabaseZap, Hash, TriangleAlert, type LucideIcon } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { useAccount } from '../lib/account';
import { graphql, useApi } from '../lib/api';
import { withFilter } from '../lib/filters';
import { num, percent } from '../lib/format';
import { FIGURE_FIELDS, figureFilter, merge, METRICS, NOTHING, providerName, took, type Metric, type Sums } from '../lib/gateway';
import { pointNames, pointNote, rangeOf, split } from '../lib/ranges';
import { go } from '../lib/route';
import { change } from '../lib/worker';
import { BarList } from '../ui/chart';
import { Filters } from '../ui/filters';
import { Async, Button, Card, Empty, Segmented } from '../ui/kit';
import { Trend } from '../ui/trend';
import { FIGURES_NEED, LogsOff, SAMPLED, SUMS, useGatewayFilters, type GatewayTabProps } from './gateway-data';
import { GatewayUsers } from './gateway-users';

const PARTS: ['overview' | 'users', string][] = [['overview', 'Overview'], ['users', 'User insights']];

export function GatewayAnalytics(props: GatewayTabProps) {
  const part = props.sub === 'users' ? 'users' : 'overview';
  const choose = <Segmented label="Show" value={part} onChange={(id) => go('ai-gateway', 'ai-gateway', props.gateway.id, 'analytics', ...(id === 'users' ? [id] : []))} options={PARTS} />;
  return part === 'users' ? <div className="stack">{choose}<GatewayUsers {...props} /></div> : <Explorer {...props}>{choose}</Explorer>;
}

/** By what the figures can be split. `field` is the filter that a click on a row sets. */
const SPLITS: Record<string, { label: string; dimension: string; field: string; name: (id: string) => string }> = {
  model: { label: 'Model', dimension: 'model', field: 'model', name: (id) => id || 'Unknown model' },
  provider: { label: 'Provider', dimension: 'provider', field: 'provider', name: providerName },
  status: { label: 'Status code', dimension: 'statusCode', field: 'status', name: (id) => (Number(id) ? id : 'No answer') },
  agent: { label: 'App (user agent)', dimension: 'userAgent', field: 'agent', name: (id) => id || 'Unknown app' },
};
const ICONS: Record<Metric, LucideIcon> = { requests: Activity, tokens: Hash, cost: Coins, errors: TriangleAlert, cached: DatabaseZap };
/** So many points can come back at once. */
const MOST = 10_000;

interface Group extends Sums { dimensions: { name: string | number } }
interface Explored {
  now: (Sums & { quantiles?: { durationMsP50: number; durationMsP95: number; durationMsP99: number } })[];
  before: Sums[];
  groups: (Group & { quantiles: { durationMsP50: number } })[];
  points: (Sums & { dimensions: { name: string | number; time: string } })[];
  errors: { count: number; dimensions: { statusCode: number } }[];
  labels: { count: number; dimensions: { metadataKey: string } }[];
}

function Explorer({ gateway, range: id, children }: GatewayTabProps & { children: ReactNode }) {
  const account = useAccount();
  const [filters, setFilters] = useGatewayFilters(gateway.id);
  const [metric, setMetric] = useState<Metric>('requests');
  const [by, setBy] = useState('model');
  const label = by.startsWith('label:') ? by.slice(6) : undefined;
  const kind = SPLITS[by] ?? { label, dimension: `metadataValue(key: ${JSON.stringify(label)})`, field: 'labelValue', name: (value: string) => value || 'Without this label' };
  const query = useApi(['ai-gateway-explore', account.id, gateway.id, id, by, filters], async () => {
    const range = rangeOf(id), { declare, text, variables } = figureFilter(filters), filter = `gateway: $gateway, datetime_geq: $since, datetime_leq: $until${text}`;
    const data = await graphql<{ viewer: { accounts: Explored[] } }>(
      `query GatewayExplore($account: string!, $gateway: string!, $since: Time!, $until: Time!, $before: Time!${declare}) {
        viewer {
          accounts(filter: { accountTag: $account }) {
            now: aiGatewayRequestsAdaptiveGroups(limit: 1, filter: { ${filter} }) { ${SUMS} quantiles { durationMsP50 durationMsP95 durationMsP99 } }
            before: aiGatewayRequestsAdaptiveGroups(limit: 1, filter: { gateway: $gateway, datetime_geq: $before, datetime_lt: $since${text} }) { ${SUMS} }
            groups: aiGatewayRequestsAdaptiveGroups(limit: 1000, filter: { ${filter} }, orderBy: [count_DESC]) { ${SUMS} quantiles { durationMsP50 } dimensions { name: ${kind.dimension} } }
            points: aiGatewayRequestsAdaptiveGroups(limit: ${MOST}, filter: { ${filter} }, orderBy: [count_DESC]) { ${SUMS} dimensions { name: ${kind.dimension} time: ${range.field} } }
            errors: aiGatewayRequestsAdaptiveGroups(limit: 100, filter: { ${filter}, error: 1 }, orderBy: [count_DESC]) { count dimensions { statusCode } }
            labels: aiGatewayRequestsAdaptiveGroups(limit: 100, filter: { gateway: $gateway, datetime_geq: $since, datetime_leq: $until }, orderBy: [count_DESC]) { count dimensions { metadataKey } }
          }
        }
      }`,
      { account: account.id, gateway: gateway.id, since: range.since, until: range.until, before: range.before, ...variables },
    );
    return { range, ...data.viewer.accounts[0] };
  }, { keep: true });
  const { of, format, label: figure } = METRICS[metric];
  // The names of labels stay, so that the choice does not lose them while something else loads.
  const labels = [...new Set([...(query.data?.labels ?? []).map((l) => l.dimensions.metadataKey).filter(Boolean), ...(label ? [label] : [])])];
  const only = (value: string) => setFilters(withFilter(filters, { field: kind.field, op: 'is', value }));

  return (
    <div className="stack">
      <div className="row wrap">
        {children}
        <Filters fields={FIGURE_FIELDS} value={filters} onChange={setFilters} />
      </div>
      {!gateway.collect_logs && <LogsOff gateway={gateway} />}
      <div className="row wrap between gw-line">
        <Segmented label="Figure" value={metric} onChange={setMetric} options={(Object.keys(METRICS) as Metric[]).map((m): [Metric, string] => [m, METRICS[m].label])} />
        <label className="row small">Split by
          <select aria-label="Split by" value={by} onChange={(e) => setBy(e.target.value)}>
            {Object.entries(SPLITS).map(([key, s]) => <option key={key} value={key}>{s.label}</option>)}
            {labels.length > 0 && <optgroup label="Your labels">{labels.map((l) => <option key={l} value={`label:${l}`}>{l}</option>)}</optgroup>}
          </select>
        </label>
      </div>
      <Async query={query} bare needs={FIGURES_NEED} rows={9}>
        {({ range, now: [now = NOTHING as Explored['now'][number]], before: [before], groups, points, errors }) => {
          if (!now.count) return <Card><Empty title={filters.length ? 'No request matches' : 'No requests in this period'} action={filters.length > 0 && <Button onClick={() => setFilters([])}>Clear filters</Button>}>{filters.length ? 'Change the filters, or choose a longer period.' : 'Choose a longer period, or send a request through this gateway.'}</Empty></Card>;
          const value = of(now), old = before?.count ? of(before) : undefined, rows = merge(groups, (g) => String(g.dimensions.name)), times = new Map(groups.map((g) => [String(g.dimensions.name), g.quantiles.durationMsP50]));
          return (
            <div className="stack">
              <Trend wide title={`${figure} by ${kind.label === label ? `the label ${label}` : kind.label!.toLowerCase()}`} icon={ICONS[metric]} value={format(value)} delta={old === undefined ? null : change(value, old)} note={old === undefined ? '' : `Compared with the ${range.label} before`} bars points={pointNames(range)} format={format}
                lines={value ? split(range, points, (g) => g.dimensions.time, (g) => kind.name(String(g.dimensions.name)), of, 4) : [{ name: figure, values: range.points.map(() => 0) }]} />
              <Card title={<><h2>{kind.label === label ? `Label ${label}` : `By ${kind.label!.toLowerCase()}`}</h2><span className="count">{num(rows.length)}</span></>}>
                <div className="table-wrap">
                  <table className="gw-figures">
                    <thead><tr><th>{kind.label}</th><th className="num">Requests</th><th className="num">Tokens in</th><th className="num">Tokens out</th><th className="num">Cost</th><th className="num">Failed</th><th className="num">From cache</th><th className="num">Median time</th></tr></thead>
                    <tbody>
                      {rows.sort((a, b) => of(b) - of(a) || b.count - a.count).slice(0, 100).map((r) => (
                        <tr key={r.name}>
                          <td><div className="cell">{r.name && r.name !== '0' ? <button type="button" className="link" title={`Show only: ${kind.name(r.name)}`} onClick={() => only(r.name)}>{kind.name(r.name)}</button> : kind.name(r.name)}</div></td>
                          <td className="num">{num(r.count)}</td><td className="num">{num(r.sum.tokensIn)}</td><td className="num">{num(r.sum.tokensOut)}</td><td className="num">{METRICS.cost.format(r.sum.cost)}</td>
                          <td className="num">{percent(r.sum.erroredRequests, r.count)}</td><td className="num">{percent(r.sum.cachedRequests, r.count)}</td><td className="num">{took(times.get(r.name))}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                {rows.length > 100 && <div className="table-foot"><span>Showing the first 100 of {num(rows.length)}. Filters show the others.</span></div>}
              </Card>
              <div className="gw-half">
                <BarList title="Errors by status code" items={errors.map((e) => ({ id: String(e.dimensions.statusCode), label: SPLITS.status.name(String(e.dimensions.statusCode)), value: e.count }))} empty="No request failed in this period." onPick={({ id: code }) => { if (Number(code)) setFilters(withFilter(filters, { field: 'status', op: 'is', value: code! })); }} />
                <Card title="Time to answer" pad>
                  <dl className="kv-list gw-times">
                    <dt>Half of all requests</dt><dd>up to {took(now.quantiles?.durationMsP50)}</dd>
                    <dt>95 of 100</dt><dd>up to {took(now.quantiles?.durationMsP95)}</dd>
                    <dt>99 of 100</dt><dd>up to {took(now.quantiles?.durationMsP99)}</dd>
                  </dl>
                </Card>
              </div>
              <p className="small muted">{pointNote(range)} {SAMPLED}{points.length >= MOST && ' There were too many points for the chart, so small groups can be missing in it.'}</p>
            </div>
          );
        }}
      </Async>
    </div>
  );
}
