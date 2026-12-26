import { CircleAlert, Gauge, Route, TriangleAlert } from 'lucide-react';
import { graphql, useApi } from '../lib/api';
import { onFallback, poolsOf, servingPools, shares, steeringOf, STEERING, upText, WEIGHTED, weightOf, type Balancer } from '../lib/balancing';
import { compares, delta, deltaNote, ms } from '../lib/data-metrics';
import { country, num } from '../lib/format';
import { course, pct, pointNames, pointNote, rangeOf, share, split, top, type Range, type RangeId } from '../lib/ranges';
import { regionName } from '../lib/server-checks';
import type { Zone } from '../lib/types';
import { BarList } from '../ui/chart';
import { Async, Card, Empty } from '../ui/kit';
import { Trend, Trends } from '../ui/trend';
import { isRefused, NoFigures, PoolLink, StateBadge, useBalancer } from './balancing-parts';
import { Remarks } from './stores';

/* ---------- Now ---------- */

/** The pools in the order in which they are used, how they are, and who gets the visitors. */
export function BalancerNow({ balancer: b }: { balancer: Balancer }) {
  const { health, stateOf, nameOf, pools, query } = useBalancer(b, 60_000), steering = steeringOf(b), serving = servingPools(b, stateOf), used = poolsOf(b), known = used.every((id) => stateOf(id) !== undefined), on = b.enabled !== false && known && !!query.data;
  const places = (id: string) => [...Object.entries(b.region_pools ?? {}).filter(([, ids]) => ids.includes(id)).map(([code]) => regionName(code)), ...Object.entries(b.country_pools ?? {}).filter(([, ids]) => ids.includes(id)).map(([code]) => country(code))];
  const weights = shares(used.map((id) => ({ weight: weightOf(b, id) })), used.map((id) => stateOf(id) ?? 'unknown')), empty = on && onFallback(b, stateOf);
  const about = (id: string, at: number) => {
    if (on && serving.includes(id) && !empty) return steering === 'off' ? 'Gets all visitors now' : steering === 'geo' ? (places(id).length ? `For ${places(id).slice(0, 4).join(', ')}${places(id).length > 4 ? ` and ${places(id).length - 4} more` : ''}` : 'For all other places') : 'Gets a share of the visitors';
    if (steering === 'off' && on && stateOf(id) !== 'down' && stateOf(id) !== 'off') return at === 0 ? 'First choice' : 'Takes over when the pools above are down';
    return on && ['down', 'off'].includes(stateOf(id) ?? '') ? 'Gets nobody now' : steering === 'geo' && places(id).length ? `For ${places(id).slice(0, 4).join(', ')}` : '';
  };
  const line = (id: string, i: number, fallback?: boolean) => {
    const h = health.get(id)?.health, now = fallback ? empty : on && serving.includes(id) && !empty;
    return (
      <li key={`${id}${fallback ? ' fallback' : ''}`}>
        <span className="lb-place">{fallback ? '\u2013' : i + 1}</span>
        <div>{pools.some((p) => p.id === id) ? <PoolLink id={id} name={nameOf(id)} /> : <span>{nameOf(id)}</span>}<p className={now ? 'lb-now' : undefined}>{fallback ? (empty ? 'Gets all visitors now, because no other pool is usable' : 'Only if no other pool is usable') : about(id, i)}</p></div>
        {WEIGHTED.has(steering) && !fallback ? <span className="lb-share" title={`Weight ${weightOf(b, id)}`}><span><i style={{ width: `${(weights[i] ?? 0) * 100}%` }} /></span>{pct(weights[i] === null ? null : weights[i]! * 100)}</span> : <span className="small muted">{h && upText(h)}</span>}
        <StateBadge state={h?.state} title={h && upText(h)} />
      </li>
    );
  };
  return (
    <Card title="Where visitors go now">
      {empty && <div className="mv-warn mv-bad domain-note"><TriangleAlert size={16} /><div>No pool of this load balancer is usable. Everybody gets the fallback pool{stateOf(b.fallback_pool!) === 'down' || stateOf(b.fallback_pool!) === 'off' ? `, which is ${stateOf(b.fallback_pool!)} as well. Visitors see an error` : ''}.</div></div>}
      {b.enabled === false && <div className="mv-warn domain-note"><TriangleAlert size={16} /><div>This load balancer is off. Visitors get the DNS record with the same name, if there is one.</div></div>}
      <p className="zf-lead">{STEERING.find(([id]) => id === steering)?.[2] ?? steering}</p>
      <ul className="lb-pools">{used.map((id, i) => line(id, i))}{b.fallback_pool && line(b.fallback_pool, 0, true)}</ul>
    </Card>
  );
}

/* ---------- Figures ---------- */

interface Group { count: number; dimensions: { time: string; pool: string; server: string; region: string; error: string; healthy: number; wait: number } }
type Answer = Record<'slots' | 'servers' | 'regions' | 'errors' | 'before', Group[]>;
/** Cloudflare does not say how it writes that nothing went wrong. */
const isError = (code: string) => !/^(no[_ ]?(error|failure)s?|none|ok|success)?$/i.test(code);
const words = (code: string) => code.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/_/g, ' ').toLowerCase().replace(/^./, (c) => c.toUpperCase());

/** `name` is the hostname of one balancer. Without it, all of the domain count. */
async function load(zone: string, name: string | undefined, id: RangeId) {
  const range = rangeOf(id), { since, until, before, field } = range, compare = compares(range), of = name ? ', lbName: $name' : '', now = `datetime_geq: $since, datetime_leq: $until${of}`, from = 'loadBalancingRequestsAdaptiveGroups';
  const data = await graphql<{ viewer: { zones: Answer[] } }>(`query LbTraffic($zone: string!, $since: Time!, $until: Time!${compare ? ', $before: Time!' : ''}${name ? ', $name: string!' : ''}) {
    viewer { zones(filter: { zoneTag: $zone }) {
      slots: ${from}(limit: 5000, filter: { ${now} }, orderBy: [${field}_ASC]) { count dimensions { time: ${field} pool: selectedPoolName healthy: selectedPoolHealthy } }
      servers: ${from}(limit: 100, filter: { ${now} }, orderBy: [count_DESC]) { count dimensions { pool: selectedPoolName server: selectedOriginName } }
      regions: ${from}(limit: 2000, filter: { ${now} }, orderBy: [count_DESC]) { count dimensions { region pool: selectedPoolName wait: selectedPoolAvgRttMs } }
      errors: ${from}(limit: 20, filter: { ${now} }, orderBy: [count_DESC]) { count dimensions { error: errorType } }
      ${compare ? `before: ${from}(limit: 1, filter: { datetime_geq: $before, datetime_lt: $since${of} }) { count }` : ''}
    } }
  }`, { zone, since, until, ...(compare && { before }), ...(name && { name }) });
  return { range, slots: [], servers: [], regions: [], errors: [], before: [], ...(data.viewer.zones[0] as Partial<Answer> | undefined) } as Answer & { range: Range };
}

export function BalancerFigures({ zone, name, range: id }: { zone: Zone; name: string; range: RangeId }) {
  const query = useApi(['lb-traffic', zone.id, name, id], () => load(zone.id, name, id), { keep: true });
  if (!query.data && isRefused(query.error)) return <NoFigures what="where a load balancer sends visitors" />;
  return (
    <Async query={query} bare needs="Analytics Read" rows={8}>
      {({ range, slots, servers, regions, errors, before }) => {
        const sum = (list: Group[]) => list.reduce((n, g) => n + g.count, 0), all = sum(slots);
        if (!all) return <Card><Empty title="No requests in this period">Nobody asked this load balancer for a server, or it has just been made. The figures come a few minutes late.</Empty></Card>;
        const points = pointNames(range), timeOf = (g: Group) => g.dimensions.time, bad = slots.filter((g) => Number(g.dimensions.healthy) === 0), wrong = errors.filter((g) => isError(g.dimensions.error)), timed = regions.filter((g) => Number(g.dimensions.wait) > 0);
        const wait = (list: Group[]) => (sum(list) ? list.reduce((n, g) => n + g.count * Number(g.dimensions.wait), 0) / sum(list) : null), places = [...new Set(timed.map((g) => g.dimensions.region))], several = servers.some((g) => g.dimensions.pool !== servers[0].dimensions.pool);
        return (
          <div className="stack">
            <Trends>
              <Trend title="Requests by pool" icon={Route} value={num(all)} delta={delta(range, all, before[0]?.count)} note={deltaNote(range) ?? 'Requests that were not answered from the cache'} bars points={points} lines={split(range, slots, timeOf, (g) => g.dimensions.pool || 'No pool', (g) => g.count)} />
              <Trend title="Sent to a pool that was down" icon={CircleAlert} value={num(sum(bad))} note={sum(bad) ? `${pct(share(sum(bad), all))} of all requests. This is mostly the fallback pool` : 'Every pool that was used was healthy'} bars points={points} lines={[{ name: 'Requests', values: course(range, bad, timeOf, (g) => g.count, 'sum'), color: 'var(--series-3)' }]} />
            </Trends>
            <div className="bar-lists">
              <BarList title="Requests by server" empty="Cloudflare counted no server." items={top(servers, (g) => (g.dimensions.server ? `${g.dimensions.server}${several ? `, ${g.dimensions.pool}` : ''}` : 'No server'), (g) => g.count)} />
              <BarList title="Requests by region" empty="Cloudflare counted no region." items={top(regions, (g) => regionName(g.dimensions.region) || 'Unknown', (g) => g.count)} />
            </div>
            {places.length > 0 && (
              <Card title={<><span className="chip-icon"><Gauge size={14} /></span><h2>Time to each pool, by region</h2></>}>
                <div className="table-wrap">
                  <table>
                    <thead><tr><th>Region</th>{top(timed, (g) => g.dimensions.pool, (g) => g.count).map((p) => <th key={p.id} className="num">{p.label}</th>)}</tr></thead>
                    <tbody>{places.map((r) => <tr key={r}><td>{regionName(r)}</td>{top(timed, (g) => g.dimensions.pool, (g) => g.count).map((p) => { const here = wait(timed.filter((g) => g.dimensions.region === r && g.dimensions.pool === p.id)); return <td key={p.id} className="num">{here === null ? <span className="faint">{'\u2013'}</span> : ms(Math.round(here))}</td>; })}</tr>)}</tbody>
                  </table>
                </div>
                <div className="table-foot"><span>Measured by the monitors, not by the requests of visitors. Only pools that were chosen are in the list.</span></div>
              </Card>
            )}
            {wrong.length > 0 && <BarList title="Problems while choosing a server" empty="" items={top(wrong, (g) => words(g.dimensions.error), (g) => g.count)} />}
            <Remarks>{pointNote(range)} The figures are estimates from samples. They count requests that were not answered from the cache.</Remarks>
          </div>
        );
      }}
    </Async>
  );
}

/** Requests of all balancers of a domain in a day, for their list. */
export const useDayRequests = (zone: Zone) => useApi(['lb-day', zone.id], async () => {
  const { since, until } = rangeOf('24h');
  const data = await graphql<{ viewer: { zones: { names: { count: number; dimensions: { name: string } }[] }[] } }>(`query LbDay($zone: string!, $since: Time!, $until: Time!) {
    viewer { zones(filter: { zoneTag: $zone }) { names: loadBalancingRequestsAdaptiveGroups(limit: 200, filter: { datetime_geq: $since, datetime_leq: $until }, orderBy: [count_DESC]) { count dimensions { name: lbName } } } }
  }`, { zone: zone.id, since, until });
  return Object.fromEntries((data.viewer.zones[0]?.names ?? []).map((g) => [g.dimensions.name, g.count]));
});
