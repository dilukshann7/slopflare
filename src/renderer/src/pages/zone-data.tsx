import { ShieldPlus } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { MANAGED, PHASES } from '../data/phases';
import { useApi } from '../lib/api';
import { withFilter, type Filter } from '../lib/filters';
import { bytes, num } from '../lib/format';
import { useKept } from '../lib/kept';
import { rangeOf, top, type RangeId } from '../lib/ranges';
import { toExpression } from '../lib/rules';
import type { Zone } from '../lib/types';
import { actionText, attackName, botName, browserName, cacheName, CACHE_OPTIONS, contentName, deviceName, leakedName, networkName, placeName, sourceName, statusName, systemName } from '../lib/zone-names';
import { DATASETS, EVENTS, fieldsFor, filterText, gather, isLong, loadLimits, nearest, PERIODS, ruleFrom, TRAFFIC, type Limits, type Period } from '../lib/zone-query';
import { BarList } from '../ui/chart';
import { Figures } from '../ui/figures';
import { Filters } from '../ui/filters';
import { Button, Segmented } from '../ui/kit';
import { allCountries, NewRule } from '../ui/rule-editor';
import './zone-figures.css';

export const NEED = 'Analytics Read';
export const SAMPLED = 'Cloudflare works these figures out from a sample of the requests, so they are estimates.';

/** What the plan allows. Without an answer, the questions are asked as the documentation says that they work on every plan. */
export function useLimits(zone: Zone) {
  const query = useApi(['zone-limits', zone.id], () => loadLimits(zone.id));
  return { limits: query.data ?? {}, ready: !query.isLoading };
}
/** The chosen time is the same in all figures of all domains, until the app is closed. */
export function usePeriod(offered: Period[]): readonly [Period, (next: Period) => void] {
  const [wanted, change] = useKept<Period>(['zone-period'], '24h');
  return [nearest(wanted, offered), (next) => change(() => next)];
}
export const PeriodPicker = ({ value, offered, onChange }: { value: Period; offered: Period[]; onChange: (next: Period) => void }) => <Segmented label="Period" value={value} onChange={onChange} options={PERIODS.filter(([id]) => offered.includes(id)).map(([id, label]) => [id, label])} />;

/** Filters stay while other parts of the domain are open, and other pages can set them. */
export function useFilters(zone: Zone, of: 'traffic' | 'events' = 'traffic'): readonly [Filter[], (list: Filter[]) => void] {
  const [list, change] = useKept<Filter[]>(['zone-filters', of, zone.id], []);
  return [list, (next) => change(() => next)];
}

const ACTIONS: [string, string][] = ['block', 'managed_challenge', 'challenge', 'jschallenge', 'log', 'skip', 'allow'].map((id) => [id, actionText(id)]);
const SOURCES: [string, string][] = ['firewallCustom', 'rateLimit', 'firewallManaged', 'l7ddos', 'botFight', 'botManagement', 'uaBlock', 'securityLevel', 'bic', 'hot', 'zoneLockdown', 'apiShield'].map((id) => [id, sourceName(id)]);
/** A value that a click has set must be readable, also if it cannot be chosen. */
const withSet = (options: [string, string][], set: Filter[], field: string, name: (id: string) => string): [string, string][] => [...options, ...set.filter((f) => f.field === field && !options.some(([id]) => id === f.value)).map((f): [string, string] => [f.value, name(f.value)])];

export function FilterBar({ of = 'traffic', limits, value, onChange, names = {} }: { of?: 'traffic' | 'events'; limits: Limits | null | undefined; value: Filter[]; onChange: (list: Filter[]) => void; /** Rules by their ID. */ names?: Record<string, string> }) {
  const only = (field: string, name: (id: string) => string) => withSet([], value, field, name);
  const options: Record<string, [string, string][]> = {
    country: allCountries(), cache: withSet(CACHE_OPTIONS, value, 'cache', cacheName), action: withSet(ACTIONS, value, 'action', actionText), source: withSet(SOURCES, value, 'source', sourceName), device: ['desktop', 'mobile', 'tablet'].map((id) => [id, deviceName(id)]),
    attack: only('attack', attackName), leaked: only('leaked', leakedName), bot: only('bot', botName), botKind: only('botKind', String), ruleset: only('ruleset', (id) => MANAGED[id] ?? 'Unnamed ruleset'),
    ...(Object.keys(names).length ? { rule: withSet(Object.entries(names), value, 'rule', String) } : {}),
  };
  return <Filters fields={fieldsFor(of === 'events' ? EVENTS : TRAFFIC, limits, options, value)} value={value} onChange={onChange} />;
}

const CUSTOM = PHASES.find((p) => p.phase === 'http_request_firewall_custom')!;
/** A security rule for the requests on screen. Filters that a rule cannot check are named, because the rule then matches more. */
export function RuleButton({ zone, filters }: { zone: Zone; filters: Filter[] }) {
  const [open, setOpen] = useState(false);
  const { groups, left } = ruleFrom(filters);
  if (!groups) return null;
  const names = left.map((f) => fieldsFor({ ...TRAFFIC, ...EVENTS }, null, {}, left).find((x) => x.id === f.field)?.label.toLowerCase() ?? f.field);
  return (
    <>
      <Button onClick={() => setOpen(true)}><ShieldPlus size={14} /> Make a security rule</Button>
      {open && <NewRule zone={zone} phase={CUSTOM} expression={toExpression(groups)} note={names.length ? `A security rule cannot check this, so it is left out: ${[...new Set(names)].join(', ')}. The rule matches more requests than you see here.` : undefined} onClose={() => setOpen(false)} />}
    </>
  );
}

/* ---------- Rankings ---------- */

export interface Rank {
  /** Name of the filter that a click sets. */
  id: string;
  title: string;
  /** What is counted together, and a text that belongs to it. */
  by: string;
  text?: string;
  name: (value: string, text?: string) => string;
}
export const RANKS = {
  path: { id: 'path', title: 'Paths', by: 'clientRequestPath', name: (v) => v || 'Unknown' },
  host: { id: 'host', title: 'Hostnames', by: 'clientRequestHTTPHost', name: (v) => v || 'Unknown' },
  content: { id: 'content', title: 'Content types', by: 'edgeResponseContentTypeName', name: contentName },
  status: { id: 'status', title: 'Status codes', by: 'edgeResponseStatus', name: statusName },
  country: { id: 'country', title: 'Countries', by: 'clientCountryName', name: placeName },
  network: { id: 'network', title: 'Networks', by: 'clientAsn', text: 'clientASNDescription', name: networkName },
  ip: { id: 'ip', title: 'IP addresses', by: 'clientIP', name: (v) => v || 'Unknown' },
  referrer: { id: 'referrer', title: 'Referring sites', by: 'clientRefererHost', name: (v) => v || 'None, or not sent' },
  browser: { id: 'browser', title: 'Browsers', by: 'userAgentBrowser', name: browserName },
  system: { id: 'system', title: 'Systems', by: 'userAgentOS', name: systemName },
  device: { id: 'device', title: 'Devices', by: 'clientDeviceType', name: deviceName },
  agent: { id: 'agent', title: 'User agents', by: 'userAgent', name: (v) => v || 'None sent' },
  method: { id: 'method', title: 'Methods', by: 'clientRequestHTTPMethodName', name: (v) => v || 'Unknown' },
} satisfies Record<string, Rank>;

export type Measure = 'requests' | 'data' | 'visits';
export const MEASURES: Record<Measure, { label: string; order: string; format: (n: number) => string; of: (g: Ranked) => number }> = {
  requests: { label: 'Requests', order: 'count', format: num, of: (g) => g.count },
  data: { label: 'Data', order: 'sum_edgeResponseBytes', format: bytes, of: (g) => g.sum?.edgeResponseBytes ?? 0 },
  visits: { label: 'Visits', order: 'sum_visits', format: num, of: (g) => g.sum?.visits ?? 0 },
};
interface Ranked { count: number; sum?: { edgeResponseBytes: number; visits: number }; dimensions: { value: string | number; text?: string } }
/** More than fit on a page. The rest is found with a filter. */
const MOST = 50;

/** Lists of what was counted most, a few at a time. A click on a bar filters the page. */
export function Rankings({ zone, of = 'traffic', period, filters, onPick, groups, measures = ['requests'], extra = '', children }: {
  zone: Zone;
  of?: 'traffic' | 'grouped';
  period: RangeId;
  filters: Filter[];
  onPick: (filters: Filter[]) => void;
  groups: [id: string, label: string, ranks: Rank[]][];
  measures?: Measure[];
  /** Another filter, as it stands in a question. */
  extra?: string;
  children?: ReactNode;
}) {
  const [shown, setShown] = useState(groups[0][0]);
  const [measure, setMeasure] = useState<Measure>(measures[0]);
  const [, , ranks] = groups.find(([id]) => id === shown) ?? groups[0], { order, format } = MEASURES[measure];
  const traffic = of === 'traffic';
  const query = useApi(['zone-ranks', of, zone.id, period, filters, ranks.map((r) => r.id), measure, extra], async () => {
    const range = rangeOf(period), { text, variables, types } = filterText(traffic ? TRAFFIC : EVENTS, filters);
    const filter = `datetime_geq: $since, datetime_leq: $until${traffic ? ', requestSource: "eyeball"' : ''}${extra}${text}`;
    const found = await gather<Record<string, Ranked[]>>(zone.id, traffic ? 'ZoneRanks' : 'ZoneEventRanks', Object.fromEntries(ranks.map((r) => [r.id, `${DATASETS[traffic ? 'requests' : 'grouped']}(limit: ${MOST}, filter: { ${filter} }, orderBy: [${order}_DESC]) { count ${traffic ? 'sum { edgeResponseBytes visits } ' : ''}dimensions { value: ${r.by}${r.text ? ` text: ${r.text}` : ''} } }`])), { ...range, ...variables }, types);
    return { ranks, measure, found };
  }, { keep: true });
  return (
    <div className="stack">
      <div className="row wrap between">
        <Segmented label="Lists" value={shown} onChange={setShown} options={groups.map(([id, label]) => [id, label])} />
        {children}
        {measures.length > 1 && <Segmented label="Count by" value={measure} onChange={setMeasure} options={measures.map((m) => [m, MEASURES[m].label])} />}
      </div>
      <Figures query={query} what="these lists">
        {(data) => {
          const lost = data.ranks.filter((r) => !data.found[r.id]);
          return (
            <div className={`stack ${query.isPlaceholderData ? 'stale' : ''}`}>
              <div className="bar-lists">
                {data.ranks.filter((r) => data.found[r.id]).map((r) => (
                  <BarList key={r.id} title={r.title} empty="Nothing was counted." format={format} items={top(data.found[r.id]!, (g) => r.name(String(g.dimensions.value ?? ''), g.dimensions.text), MEASURES[data.measure].of, (g) => String(g.dimensions.value ?? ''))} onPick={({ id }) => { if (id && id !== '0') onPick(withFilter(filters, { field: r.id, op: 'is', value: id })); }} />
                ))}
              </div>
              {lost.length > 0 && <p className="ai-quiet">Cloudflare does not tell this on the plan of this domain: {lost.map((r) => r.title).join(', ')}.</p>}
            </div>
          );
        }}
      </Figures>
    </div>
  );
}

/* ---------- Long tables ---------- */

/** The first rows of a table, and the button for the rest. */
export function useFirst<T>(list: T[], first = 10): [shown: T[], more: ReactNode] {
  const [all, setAll] = useState(false);
  return [all ? list : list.slice(0, first), list.length > first && <Button onClick={() => setAll(!all)}>{all ? 'Show fewer' : `Show ${list.length - first} more`}</Button>];
}

/* ---------- The last day ---------- */

export interface DaySums { requests: number; cachedRequests: number; bytes: number; cachedBytes: number }
export interface DayFigures {
  now: { sum: DaySums; ratio: { status5xx: number; encryptedRequests: number } }[];
  before: { sum: DaySums }[];
  points: { sum: DaySums; dimensions: { time: string } }[];
  /** Different IP addresses. */
  people: { uniq: { uniques: number } }[];
  hours: { uniq: { uniques: number }; dimensions: { time: string } }[];
  events: { count: number; dimensions: { time: string } }[];
  eventsBefore: { count: number }[];
}
/** What the overview of a domain and short lines elsewhere show. */
export const useDay = (zone: Zone) => useApi(['zone-day', zone.id], async () => {
  const range = rangeOf('24h'), sums = 'sum { requests cachedRequests bytes cachedBytes }', now = 'datetime_geq: $since, datetime_leq: $until', before = 'datetime_geq: $before, datetime_lt: $since';
  const found = await gather<{ [K in keyof DayFigures]: DayFigures[K] }>(zone.id, 'ZoneDay', {
    now: `httpRequestsOverviewAdaptiveGroups(limit: 1, filter: { ${now} }) { ${sums} ratio { status5xx encryptedRequests } }`,
    before: `httpRequestsOverviewAdaptiveGroups(limit: 1, filter: { ${before} }) { ${sums} }`,
    points: `httpRequestsOverviewAdaptiveGroups(limit: 30, filter: { ${now} }, orderBy: [datetimeHour_ASC]) { ${sums} dimensions { time: datetimeHour } }`,
    people: `httpRequests1hGroups(limit: 1, filter: { ${now} }) { uniq { uniques } }`,
    hours: `httpRequests1hGroups(limit: 30, filter: { ${now} }, orderBy: [datetime_ASC]) { uniq { uniques } dimensions { time: datetime } }`,
    events: `firewallEventsAdaptiveByTimeGroups(limit: 30, filter: { ${now} }, orderBy: [datetimeHour_ASC]) { count dimensions { time: datetimeHour } }`,
    eventsBefore: `firewallEventsAdaptiveByTimeGroups(limit: 1, filter: { ${before} }) { count }`,
  }, { ...range });
  return { range, ...found };
}, { keep: true });

/** The period for parts that have no totals by day. */
export const shortOf = (period: Period): RangeId => (isLong(period) ? '30d' : period);
