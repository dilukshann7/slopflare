import { Database, Eye, Globe, type LucideIcon } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { graphql, useApi } from '../lib/api';
import { bytes, country, dash, num, percent } from '../lib/format';
import type { Zone } from '../lib/types';
import { BarList, LineChart } from '../ui/chart';
import { Async, Card, Empty, Segmented } from '../ui/kit';
import './zone.css';

interface Range {
  id: string;
  label: string;
  hourly: boolean;
  /** Hours or days. */
  slots: number;
  /** Kept on every plan. The others are offered if Cloudflare says that it has the data. */
  always?: boolean;
}

const RANGES: Range[] = [
  { id: '24h', label: 'Last 24 hours', hourly: true, slots: 24, always: true },
  { id: '3d', label: '3 days', hourly: true, slots: 72 },
  { id: '7d', label: 'Last 7 days', hourly: false, slots: 7, always: true },
  { id: '30d', label: 'Last 30 days', hourly: false, slots: 30, always: true },
  { id: '90d', label: '90 days', hourly: false, slots: 90 },
  { id: '1y', label: 'Year', hourly: false, slots: 365 },
];
const HOUR = 3_600_000;
const DAY = 24 * HOUR;

interface Limits {
  enabled: boolean;
  /** Seconds. */
  maxDuration: number;
  notOlderThan: number;
  maxPageSize: number;
}

const LIMITS = '{ enabled maxDuration notOlderThan maxPageSize }';

/** How far back the plan lets this domain read, straight from Cloudflare. */
async function loadLimits(zoneId: string) {
  const data = await graphql<{ viewer: { zones: { settings: { hourly: Limits; daily: Limits } }[] } }>(
    `query ZoneRetention($zone: string) {
      viewer { zones(filter: { zoneTag: $zone }) { settings { hourly: httpRequests1hGroups ${LIMITS} daily: httpRequests1dGroups ${LIMITS} } } }
    }`,
    { zone: zoneId },
  );
  return data.viewer.zones[0]?.settings ?? null;
}

const fits = (range: Range, limits?: { hourly: Limits; daily: Limits } | null) => {
  const set = range.hourly ? limits?.hourly : limits?.daily;
  if (!set) return !!range.always;
  const seconds = (range.slots * (range.hourly ? HOUR : DAY)) / 1000;
  return set.enabled && set.notOlderThan >= seconds && set.maxDuration >= seconds && set.maxPageSize >= range.slots;
};

interface Sum {
  requests: number;
  cachedRequests: number;
  encryptedRequests: number;
  bytes: number;
  cachedBytes: number;
  threats: number;
  pageViews: number;
  countryMap: { clientCountryName: string; requests: number }[];
  responseStatusMap: { edgeResponseStatus: number; requests: number }[];
  contentTypeMap: { edgeResponseContentTypeName: string; requests: number }[];
  browserMap: { uaBrowserFamily: string; pageViews: number }[];
}

interface Group {
  dimensions: { slot: string };
  uniq: { uniques: number };
  sum: Sum;
}

const NOTHING: Omit<Group, 'dimensions'> = { uniq: { uniques: 0 }, sum: { requests: 0, cachedRequests: 0, encryptedRequests: 0, bytes: 0, cachedBytes: 0, threats: 0, pageViews: 0, countryMap: [], responseStatusMap: [], contentTypeMap: [], browserMap: [] } };

const FIELDS = `
  uniq { uniques }
  sum {
    requests cachedRequests encryptedRequests bytes cachedBytes threats pageViews
    countryMap { clientCountryName requests }
    responseStatusMap { edgeResponseStatus requests }
    contentTypeMap { edgeResponseContentTypeName requests }
    browserMap { uaBrowserFamily pageViews }
  }`;

const iso = (time: number) => new Date(time).toISOString().replace(/\.\d+Z$/, 'Z');

async function load(zoneId: string, { hourly, slots }: Range): Promise<Group[]> {
  const size = hourly ? HOUR : DAY;
  const last = Math.floor(Date.now() / size) * size;
  const times = Array.from({ length: slots }, (_, i) => iso(last - (slots - 1 - i) * size).slice(0, hourly ? undefined : 10));
  const query = hourly
    ? `query ZoneTrafficHourly($zone: string, $since: Time) {
        viewer { zones(filter: { zoneTag: $zone }) {
          groups: httpRequests1hGroups(limit: ${slots}, orderBy: [datetime_ASC], filter: { datetime_geq: $since }) { dimensions { slot: datetime } ${FIELDS} }
        } }
      }`
    : `query ZoneTrafficDaily($zone: string, $since: Date) {
        viewer { zones(filter: { zoneTag: $zone }) {
          groups: httpRequests1dGroups(limit: ${slots}, orderBy: [date_ASC], filter: { date_geq: $since }) { dimensions { slot: date } ${FIELDS} }
        } }
      }`;
  const data = await graphql<{ viewer: { zones: { groups: Group[] }[] } }>(query, { zone: zoneId, since: times[0] });
  const groups = data.viewer.zones[0]?.groups ?? [];
  if (!groups.length) return [];
  // Cloudflare leaves out hours and days without any request.
  const found = new Map(groups.map((g) => [g.dimensions.slot, g]));
  return times.map((slot) => found.get(slot) ?? { dimensions: { slot }, ...NOTHING });
}

/** Adds up one of the per-group breakdowns and returns the largest entries. */
function top<T>(groups: Group[], pick: (sum: Sum) => T[], label: (t: T) => string, value: (t: T) => number, count = 8) {
  const totals = new Map<string, number>();
  for (const g of groups) for (const item of pick(g.sum)) totals.set(label(item), (totals.get(label(item)) ?? 0) + value(item));
  return [...totals].map(([l, v]) => ({ label: l, value: v })).sort((a, b) => b.value - a.value).slice(0, count);
}

const STATUS: Record<number, string> = {
  200: 'OK', 204: 'No content', 206: 'Partial', 301: 'Moved', 302: 'Found', 304: 'Not modified', 307: 'Redirect', 308: 'Redirect', 400: 'Bad request',
  401: 'Unauthorized', 403: 'Forbidden', 404: 'Not found', 429: 'Rate limited', 499: 'Client left', 500: 'Server error', 502: 'Bad gateway', 503: 'Unavailable',
  520: 'Unknown origin error', 521: 'Origin down', 522: 'Origin timeout', 523: 'Unreachable', 524: 'Timeout', 525: 'TLS failed', 526: 'Bad certificate',
};

const CONTENT: Record<string, string> = { js: 'JavaScript', html: 'HTML', css: 'CSS', json: 'JSON', xml: 'XML', png: 'PNG', jpeg: 'JPEG', gif: 'GIF', webp: 'WebP', svg: 'SVG', txt: 'Text', empty: 'No content' };

export function Analytics({ zone }: { zone: Zone }) {
  const [id, setId] = useState('24h');
  const limits = useApi(['analytics-limits', zone.id], () => loadLimits(zone.id));
  const ranges = RANGES.filter((r) => fits(r, limits.data));
  const range = ranges.find((r) => r.id === id) ?? ranges[0] ?? RANGES[0];
  const query = useApi(['analytics', zone.id, range.id], () => load(zone.id, range), { keep: true });
  return (
    <div className="stack">
      <div className="row wrap">
        <Segmented label="Time range" value={range.id} onChange={setId} options={ranges.map((r) => [r.id, r.label])} />
        <span className="muted small">{range.hourly ? 'Hourly, your local time' : 'Daily, UTC'}</span>
      </div>
      <Async query={query} bare needs="Analytics Read">
        {(groups) => (groups.length ? <Traffic groups={groups} hourly={groups[0].dimensions.slot.includes('T')} /> : <Card><Empty title="No traffic in this period">Cloudflare only counts requests to proxied DNS records.</Empty></Card>)}
      </Async>
    </div>
  );
}

function Traffic({ groups, hourly }: { groups: Group[]; hourly: boolean }) {
  const unit = hourly ? 'hour' : 'day';
  const labels = groups.map(({ dimensions: { slot } }) => hourly
    ? new Date(slot).toLocaleString(undefined, { weekday: groups.length > 24 ? 'short' : undefined, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
    : new Date(`${slot}T00:00:00Z`).toLocaleDateString(undefined, { month: 'short', day: 'numeric', timeZone: 'UTC' }));
  const series = (f: (g: Group) => number) => groups.map(f);
  const total = (f: (sum: Sum) => number) => groups.reduce((n, g) => n + f(g.sum), 0);
  const requests = total((s) => s.requests);
  const cached = total((s) => s.cachedRequests);
  const data = total((s) => s.bytes);
  const cachedData = total((s) => s.cachedBytes);
  const visitors = series((g) => g.uniq.uniques);
  const peak = visitors.indexOf(Math.max(...visitors));
  return (
    <div className="stack">
      <div className="figures">
        <Figure icon={Globe} label="Requests" value={num(requests)} pill={`${percent(cached, requests)} cached`} note={<><b>{num(cached)}</b> did not reach your server</>}>
          <Share part={cached} whole={requests} />
          <Facts items={[['From cache', num(cached)], ['Not cached', num(requests - cached)], [`Average ${unit}`, num(Math.round(requests / groups.length))]]} />
        </Figure>
        <Figure icon={Database} label="Data served" value={bytes(data)} pill={`${percent(cachedData, data)} cached`} note={<><b>{bytes(cachedData)}</b> did not come from your server</>}>
          <Share part={cachedData} whole={data} />
          <Facts items={[['From cache', bytes(cachedData)], ['Not cached', bytes(data - cachedData)], ['Average request', requests ? bytes(data / requests) : dash]]} />
        </Figure>
        {/* Unique counts of separate periods overlap, so they are never added up. */}
        <Figure icon={Eye} label={hourly ? 'Visitors in the busiest hour' : 'Visitors on the busiest day'} value={num(visitors[peak])} pill={labels[peak]} note={<><b>{num(visitors.at(-1))}</b> so far {hourly ? 'this hour' : 'today'}</>}>
          <div className="inset">
            <Facts items={[['Page views', num(total((s) => s.pageViews))], ['Threats', num(total((s) => s.threats))], ['Over HTTPS', percent(total((s) => s.encryptedRequests), requests)]]} />
          </div>
        </Figure>
      </div>
      <LineChart title="Requests" labels={labels} series={[{ name: 'All', values: series((g) => g.sum.requests) }, { name: 'Cached', values: series((g) => g.sum.cachedRequests) }]} height={230} />
      <div className="grid two">
        <LineChart title="Data served" labels={labels} format={bytes} series={[{ name: 'Data', values: series((g) => g.sum.bytes) }]} />
        <LineChart title={`Unique visitors per ${unit}`} labels={labels} series={[{ name: 'Visitors', values: visitors }]} />
      </div>
      <div className="bar-lists">
        <BarList title="Requests by country" empty="No location data." items={top(groups, (s) => s.countryMap, (c) => country(c.clientCountryName), (c) => c.requests)} />
        <BarList title="Requests by status code" empty="No status data." items={top(groups, (s) => s.responseStatusMap, (s) => `${s.edgeResponseStatus} ${STATUS[s.edgeResponseStatus] ?? ''}`.trim(), (s) => s.requests)} />
        <BarList title="Requests by content type" empty="No content data." items={top(groups, (s) => s.contentTypeMap, (c) => CONTENT[c.edgeResponseContentTypeName] ?? (c.edgeResponseContentTypeName || 'Unknown'), (c) => c.requests)} />
        <BarList title="Page views by browser" empty="No browser data." items={top(groups, (s) => s.browserMap, (b) => b.uaBrowserFamily.replace(/([a-z])([A-Z])/g, '$1 $2') || 'Unknown', (b) => b.pageViews)} />
      </div>
    </div>
  );
}

function Figure({ icon: Icon, label, value, pill, note, children }: { icon: LucideIcon; label: string; value: string; pill: string; note: ReactNode; children: ReactNode }) {
  return (
    <section className="card figure">
      <h2><span className="chip-icon"><Icon size={14} /></span>{label}</h2>
      <div className="row wrap"><span className="big">{value}</span><span className="delta">{pill}</span></div>
      <p className="muted small">{note}</p>
      <div className="rest">{children}</div>
    </section>
  );
}

/** How much of a total came from the cache. Its values are printed below it. */
function Share({ part, whole }: { part: number; whole: number }) {
  const width = whole ? (part / whole) * 100 : 0;
  return (
    <div className="share" role="img" aria-label={`${percent(part, whole)} from cache`}>
      <div className="track"><i style={{ width: `${width}%` }} /><s /></div>
      <div className="scale" aria-hidden="true">{[0, 25, 50, 75, 100].map((n) => <span key={n}>{n}%</span>)}</div>
    </div>
  );
}

const Facts = ({ items }: { items: [string, string][] }) => <dl className="facts">{items.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>;
