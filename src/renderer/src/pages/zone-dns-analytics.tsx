import { Plus, Radio, SearchX, Timer } from 'lucide-react';
import { useState } from 'react';
import { useApi } from '../lib/api';
import { codeName, dnsFields, DNS_FIELDS, micros, missingNames, perSecond, protocolName, withRest, type Missing } from '../lib/dns-figures';
import { PROXIABLE, shortName, TYPES } from '../lib/dns';
import { withFilter, type Filter } from '../lib/filters';
import { num, percent } from '../lib/format';
import { useKept } from '../lib/kept';
import { average, course, pointNames, pointNote, rangeOf, split, top, type RangeId } from '../lib/ranges';
import { go } from '../lib/route';
import type { Zone } from '../lib/types';
import { change } from '../lib/worker';
import { canCompare, filterText, gather } from '../lib/zone-query';
import { BarList } from '../ui/chart';
import { Filters } from '../ui/filters';
import { Async, Button, Card, Empty } from '../ui/kit';
import { Trend, Trends } from '../ui/trend';
import { NEED, PeriodPicker, shortOf, useFirst, usePeriod } from './zone-data';
import { useNewRecord } from './zone-dns';

/** Every plan answers for 30 days, and keeps 31: https://developers.cloudflare.com/dns/additional-options/analytics/#availability-and-limits */
const PERIODS: RangeId[] = ['1h', '24h', '3d', '7d', '30d'], KEPT = { enabled: true, maxDuration: 30 * 86_400, notOlderThan: 31 * 86_400, maxPageSize: 10_000 };
const FROM = 'dnsAnalyticsAdaptiveGroups';

type By = 'code' | 'type' | 'name' | 'colo';
const SPLITS: [By, string, name: (v: string) => string][] = [['code', 'Answer', codeName], ['type', 'Type', (v) => v || 'Unknown'], ['name', 'Name', (v) => v], ['colo', 'Data center', (v) => v || 'Unknown']];
interface Point { count: number; dimensions: { time: string; of: string } }
interface Course { count: number; avg: { processingTimeUs: number }; dimensions: { time: string } }
interface Sum { count: number; avg: { processingTimeUs: number }; sum: { countNotCachedAndNotStale: number } }
interface Ranked { count: number; dimensions: { of: string | number } }
type Lists = Record<'names' | 'types' | 'codes' | 'colos' | 'sources' | 'servers' | 'protocols' | 'versions', Ranked[]>;
const LISTS: [keyof Lists, field: keyof typeof DNS_FIELDS, title: string, name: (v: string) => string][] = [
  ['names', 'name', 'Names', (v) => v], ['types', 'type', 'Record types', (v) => v || 'Unknown'], ['codes', 'code', 'Answers', codeName], ['colos', 'colo', 'Data centers', (v) => v || 'Unknown'],
  ['sources', 'source', 'Asked by', (v) => v || 'Unknown'], ['servers', 'server', 'Addresses of the nameservers', (v) => v || 'Unknown'], ['protocols', 'protocol', 'Protocols', protocolName], ['versions', 'ip', 'IP versions', (v) => `IPv${v}`],
];

export function DnsAnalytics({ zone }: { zone: Zone }) {
  const [chosen, setPeriod] = usePeriod(PERIODS), period = shortOf(chosen);
  const [filters, change_] = useKept<Filter[]>(['zone-filters', 'dns', zone.id], []), setFilters = (next: Filter[]) => change_(() => next);
  const [by, setBy] = useState<By>('code'), compare = canCompare(KEPT, period);
  const query = useApi(['dns-analytics', zone.id, period, filters, by, compare], async () => {
    const range = rangeOf(period), { text, variables, types } = filterText(DNS_FIELDS, filters), of = DNS_FIELDS[by].name, now = `datetime_geq: $since, datetime_leq: $until${text}`;
    const rank = (field: keyof typeof DNS_FIELDS) => `${FROM}(limit: 50, filter: { ${now} }, orderBy: [count_DESC]) { count dimensions { of: ${DNS_FIELDS[field].name} } }`;
    const found = await gather<{ points: Point[]; course: Course[]; now: Sum[]; before: Sum[]; missing: { count: number; dimensions: { name: string; type: string } }[] } & Lists>(zone.id, 'ZoneDnsQueries', {
      points: `${FROM}(limit: 5000, filter: { ${now} }, orderBy: [count_DESC]) { count dimensions { time: ${range.field} of: ${of} } }`,
      course: `${FROM}(limit: 1000, filter: { ${now} }, orderBy: [${range.field}_ASC]) { count avg { processingTimeUs } dimensions { time: ${range.field} } }`,
      now: `${FROM}(limit: 1, filter: { ${now} }) { count avg { processingTimeUs } sum { countNotCachedAndNotStale } }`,
      before: compare && `${FROM}(limit: 1, filter: { datetime_geq: $before, datetime_lt: $since${text} }) { count avg { processingTimeUs } sum { countNotCachedAndNotStale } }`,
      missing: `${FROM}(limit: 100, filter: { ${now}, responseCode: "NXDOMAIN" }, orderBy: [count_DESC]) { count dimensions { name: queryName type: queryType } }`,
      ...Object.fromEntries(LISTS.map(([id, field]) => [id, rank(field)])) as Record<keyof Lists, string>,
    }, { ...range, ...variables }, types);
    return { range, by, ...found };
  }, { keep: true });
  const only = (field: string, value: string) => setFilters(withFilter(filters, { field, op: 'is', value }));
  return (
    <div className="stack">
      <div className="row wrap">
        <PeriodPicker value={chosen} offered={PERIODS} onChange={setPeriod} />
        <Filters fields={dnsFields(filters)} value={filters} onChange={setFilters} />
      </div>
      <Async query={query} bare needs={NEED} rows={8}>
        {({ range, by: shown, points, course: times, now, before, missing, ...lists }) => {
          const count = now?.[0]?.count ?? 0, old = before?.[0], names = pointNames(range), nameOf = SPLITS.find(([id]) => id === shown)![2];
          if (!count) return <Card><Empty title={filters.length ? 'No query matches' : `Nobody asked in the last ${range.label}`} action={filters.length > 0 && <Button onClick={() => setFilters([])}>Clear filters</Button>}>{filters.length ? 'Change the filters, or choose a longer period.' : 'Cloudflare counts here how often others ask for the names of this domain. That begins as soon as its nameservers are in use.'}</Empty></Card>;
          const lost = missingNames(missing ?? []), nowhere = lost.reduce((n, m) => n + m.count, 0), time = now![0].avg.processingTimeUs, uncached = now![0].sum.countNotCachedAndNotStale;
          const slow = average(range, times ?? [], (g) => g.dimensions.time, (g) => g.avg.processingTimeUs, (g) => g.count), seconds = (Date.parse(range.until) - Date.parse(range.since)) / 1000;
          return (
            <div className="stack">
              <Trends>
                <Trend title="DNS queries" icon={Radio} value={num(count)} delta={change(count, old?.count)} note={`${perSecond(count, seconds)}${old?.count ? `. Compared with the ${range.label} before` : ''}`} bars points={names}
                  lines={withRest(split(range, points ?? [], (g) => g.dimensions.time, (g) => nameOf(String(g.dimensions.of)), (g) => g.count), course(range, times ?? [], (g) => g.dimensions.time, (g) => g.count, 'sum'))}
                  actions={<select aria-label="Split by" className="dns-split" value={by} onChange={(e) => setBy(e.target.value as By)}>{SPLITS.map(([id, label]) => <option key={id} value={id}>By {label.toLowerCase()}</option>)}</select>} />
                <Trend title="Time for an answer" icon={Timer} value={micros(time)} delta={old && change(time, old.avg.processingTimeUs)} note={`${percent(count - uncached, count)} of the answers were ready. The way to the visitor is not in this time`} format={micros} points={names} lines={[{ name: 'On average', values: slow }]} />
              </Trends>
              {lost.length > 0 && <MissingNames zone={zone} list={lost} share={percent(nowhere, count)} onPick={(name) => only('name', name)} />}
              <div className="bar-lists">
                {LISTS.filter(([id]) => lists[id]).map(([id, field, title, name]) => (
                  <BarList key={id} title={title} empty="Nothing was counted." items={top(lists[id]!, (g) => (field === 'name' ? shortName(String(g.dimensions.of), zone.name) : name(String(g.dimensions.of ?? ''))), (g) => g.count, (g) => String(g.dimensions.of ?? ''))} onPick={({ id: value }) => { if (value) only(field, value); }} />
                ))}
              </div>
              <p className="small muted">{pointNote(range)} Cloudflare works these figures out from a sample of the queries, so they are estimates. DNS servers of internet providers keep answers for a while, so there are far fewer queries than visits.</p>
            </div>
          );
        }}
      </Async>
    </div>
  );
}

/** Often a typing mistake, an old link or a record that was forgotten. */
function MissingNames({ zone, list, share, onPick }: { zone: Zone; list: Missing[]; share: string; onPick: (name: string) => void }) {
  const [shown, more] = useFirst(list, 5), [, setNew] = useNewRecord(zone);
  return (
    <Card title={<h2>Names that do not exist</h2>} actions={<span className="small muted">{share} of all queries</span>}>
      <p className="zf-lead">Somebody asks for these, but there is no record. If one of them should work, add it.</p>
      <div className="table-wrap">
        <table>
          <thead><tr><th>Name</th><th>Asked for</th><th className="num">Queries</th><th><span className="sr">Add</span></th></tr></thead>
          <tbody>
            {shown.map((m) => (
              <tr key={m.name}>
                <td className="mono"><div className="cell"><button type="button" className="link mono" title={`Show only: ${m.name}`} onClick={() => onPick(m.name)}>{shortName(m.name, zone.name)}</button></div></td>
                <td><div className="row wrap" style={{ gap: 5 }}>{m.types.slice(0, 4).map((t) => <span key={t} className="tag plain">{t}</span>)}</div></td>
                <td className="num">{num(m.count)}</td>
                <td className="end"><Button aria-label={`Add a record for ${m.name}`} onClick={() => { const type = m.types.find((t) => PROXIABLE.has(t)) ?? m.types.find((t) => TYPES.includes(t)); setNew(() => ({ name: shortName(m.name, zone.name), type })); go('zones', zone.id, 'dns', 'records'); }}><Plus size={13} /> Add record</Button></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {more && <div className="table-foot"><SearchX size={14} /><span className="grow">{num(list.length)} names{list.length >= 100 && ', the most asked ones'}</span>{more}</div>}
    </Card>
  );
}
