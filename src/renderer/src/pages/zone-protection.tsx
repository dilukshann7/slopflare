import { ShieldCheck } from 'lucide-react';
import { useApi } from '../lib/api';
import { withFilter } from '../lib/filters';
import { num, percent } from '../lib/format';
import { course, pointNames, pointNote, rangeOf, total } from '../lib/ranges';
import { change } from '../lib/worker';
import { attackName, botName, leakedName, servedBy, type Served } from '../lib/zone-names';
import { canCompare, filterText, gather, hasField, TRAFFIC } from '../lib/zone-query';
import { BarList } from '../ui/chart';
import { Tile } from '../ui/figures';
import { Async } from '../ui/kit';
import { Trend } from '../ui/trend';
import type { FigureProps } from './zone-analytics';
import { NEED, Rankings, RANKS, SAMPLED } from './zone-data';
import { SingleRequests } from './zone-requests';
import { NoTraffic } from './zone-traffic';

interface Group { count: number; dimensions: { action: string; cache: string; time: string } }
const SERVED: [Served, string, string][] = [['stopped', 'Stopped', 'Blocked, or asked to prove something'], ['cloudflare', 'Answered by Cloudflare', 'Cache, redirects and Workers'], ['server', 'Answered by your server', 'These requests got through']];
const COLORS: Record<Served, string> = { stopped: 'var(--bad)', cloudflare: 'var(--series-1)', server: 'var(--series-2)' };

/** Security for all requests, not only for those that a rule stopped. */
export function AllTraffic(props: FigureProps) {
  const { zone, period, filters, setFilters, limits } = props, compare = canCompare(limits.requests, period);
  const query = useApi(['zone-protection', zone.id, period, filters, compare], async () => {
    const range = rangeOf(period), { text, variables, types } = filterText(TRAFFIC, filters);
    const found = await gather<{ points: Group[]; before: Group[] }>(zone.id, 'ZoneProtection', {
      points: `httpRequestsAdaptiveGroups(limit: 5000, filter: { datetime_geq: $since, datetime_leq: $until, requestSource: "eyeball"${text} }, orderBy: [${range.field}_ASC]) { count dimensions { action: securityAction cache: cacheStatus time: ${range.field} } }`,
      before: compare && `httpRequestsAdaptiveGroups(limit: 1000, filter: { datetime_geq: $before, datetime_lt: $since, requestSource: "eyeball"${text} }, orderBy: [count_DESC]) { count dimensions { action: securityAction cache: cacheStatus } }`,
    }, { ...range, ...variables }, types);
    return { range, ...found };
  }, { keep: true });
  return (
    <Async query={query} bare needs={NEED} rows={8}>
      {({ range, points, before }) => {
        const kindOf = (g: Group) => servedBy(g.dimensions.action, g.dimensions.cache), sum = (list: Group[] | null, kind?: Served) => (list ?? []).filter((g) => !kind || kindOf(g) === kind).reduce((n, g) => n + g.count, 0);
        const lines = SERVED.map(([kind, name]) => ({ name, color: COLORS[kind], values: course(range, (points ?? []).filter((g) => kindOf(g) === kind), (g) => g.dimensions.time, (g) => g.count, 'sum') }));
        const all = sum(points);
        if (!all) return <NoTraffic filters={filters} onClear={() => setFilters([])} />;
        return (
          <div className="stack">
            <div className="tiles">
              {SERVED.map(([kind, name, about], i) => { const now = total(lines[i].values), delta = change(now, before ? sum(before, kind) : undefined); return <Tile key={kind} label={name} value={num(now)} note={<>{percent(now, all)} of all{delta && `, ${delta}`}. {about}.</>} />; })}
            </div>
            <Trend wide title="All requests" icon={ShieldCheck} value={num(all)} delta={change(all, before ? sum(before) : undefined)} note={before ? `Compared with the ${range.label} before` : ''} bars points={pointNames(range)} lines={lines} />
            <Checks {...props} />
            <Rankings zone={zone} period={period} filters={filters} onPick={setFilters} groups={[
              ['who', 'Who', [RANKS.ip, RANKS.network, RANKS.country, RANKS.agent]],
              ['what', 'What they asked for', [RANKS.path, RANKS.host, RANKS.method, RANKS.status]],
            ]} />
            <SingleRequests {...props} />
            <p className="small muted">{pointNote(range)} {SAMPLED}</p>
          </div>
        );
      }}
    </Async>
  );
}

const CHECKS = [
  { id: 'attack', title: 'Attack check', by: 'wafAttackScoreClass', name: attackName }, { id: 'bot', title: 'Bot check', by: 'botManagementDecision', name: botName },
  { id: 'botKind', title: 'Known good bots', by: 'verifiedBotCategory', name: (v: string) => v }, { id: 'leaked', title: 'Passwords that were entered', by: 'leakedCredentialCheckResult', name: leakedName },
] as const;
const NOTHING = new Set(['', 'unknown', 'none', 'other', 'not_computed']);

/** What Cloudflare thinks of the requests. Each check needs a plan or a setting, so only those with a result are shown. */
function Checks({ zone, period, filters, setFilters, limits }: FigureProps) {
  const known = CHECKS.filter((c) => hasField(limits.requests, c.by));
  const query = useApi(['zone-checks', zone.id, period, filters], async () => {
    const { text, variables, types } = filterText(TRAFFIC, filters);
    return gather<Record<string, { count: number; dimensions: { value: string } }[]>>(zone.id, 'ZoneChecks', Object.fromEntries(known.map((c) => [c.id, `httpRequestsAdaptiveGroups(limit: 30, filter: { datetime_geq: $since, datetime_leq: $until, requestSource: "eyeball"${text} }, orderBy: [count_DESC]) { count dimensions { value: ${c.by} } }`])), { ...rangeOf(period), ...variables }, types);
  }, { keep: true, enabled: known.length > 0 });
  const lists = known.map((c) => ({ ...c, items: (query.data?.[c.id] ?? []).filter((g) => !NOTHING.has(String(g.dimensions.value ?? '').toLowerCase())).map((g) => ({ id: g.dimensions.value, label: c.name(g.dimensions.value), value: g.count })) })).filter((c) => c.items.length);
  if (!lists.length) return query.isLoading ? null : <p className="ai-quiet">Cloudflare rates requests as attacks or bots only on some plans, and has no such result here.</p>;
  return <div className="bar-lists">{lists.map((c) => <BarList key={c.id} title={c.title} items={c.items} empty="" onPick={({ id }) => setFilters(withFilter(filters, { field: c.id, op: 'is', value: id }))} />)}</div>;
}
