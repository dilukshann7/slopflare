import { Activity, ArrowDownUp, Boxes, ChevronDown, CloudDownload, Database, Globe, HardDrive, Layers, MousePointerClick, PanelsTopLeft, Workflow, Zap, type LucideIcon } from 'lucide-react';
import { useState } from 'react';
import { SECTIONS } from '../data/resources';
import { useAccount, useZones } from '../lib/account';
import { bridge, CfError, get, getAll, graphql, useApi } from '../lib/api';
import { bytes, dash, num, percent } from '../lib/format';
import { add, byDate, chunk, greeting, period, type Day, type Period } from '../lib/home';
import { toCsv } from '../lib/resource';
import { go } from '../lib/route';
import type { Bucket, D1Database, KvNamespace, PagesProject, WorkerScript, Zone } from '../lib/types';
import { Sparkline } from '../ui/chart';
import { Async, Badge, Button, Card, Empty, ErrorBox, Page, Segmented, StaleNote } from '../ui/kit';
import { useResource } from '../ui/resource';
import { toast } from '../ui/toast';
import { BandwidthCard, dayLabel, Frame, RequestsCard, Waiting, WorkersCard } from './home-cards';
import './home.css';

/** Cloudflare allows ten domains per analytics query. */
const PER_QUERY = 10;
const LOADED = 50;
const ROWS = 10;
const LENGTHS = [7, 30];

const statusOf = (zone: Zone) => (zone.paused ? 'paused' : zone.status);
const planOf = (zone: Zone) => zone.plan.name.replace(/ (Website|Plan)$/, '');

interface Loaded {
  dates: Period;
  /** Traffic per day for every domain that Cloudflare answered for. */
  domains: Map<string, Map<string, Day>>;
  /** Why some domains are missing. */
  problem?: CfError;
}

async function load(ids: string[], dates: Period, from: string, to: string): Promise<Loaded> {
  type Answer = { viewer: { zones: { zoneTag: string; days: { dimensions: { date: string }; uniq: { uniques: number }; sum: { requests: number; cachedRequests: number; bytes: number; threats: number; pageViews: number } }[] }[] } };
  const answers = await Promise.allSettled(
    chunk(ids, PER_QUERY).map((zones) =>
      graphql<Answer>(
        `query HomeTraffic($zones: [String!], $from: Date, $to: Date) {
          viewer {
            zones(filter: { zoneTag_in: $zones }) {
              zoneTag
              days: httpRequests1dGroups(limit: 31, orderBy: [date_ASC], filter: { date_geq: $from, date_leq: $to }) {
                dimensions { date }
                uniq { uniques }
                sum { requests cachedRequests bytes threats pageViews }
              }
            }
          }
        }`,
        { zones, from, to },
      ),
    ),
  );
  const failed = answers.find((a) => a.status === 'rejected');
  const problem: CfError | undefined = failed?.reason;
  if (answers.every((a) => a.status === 'rejected')) throw problem;
  const zones = answers.flatMap((a) => (a.status === 'fulfilled' ? a.value.viewer.zones : []));
  return {
    dates,
    domains: new Map(zones.map((z) => [z.zoneTag, new Map(z.days.map((d) => [d.dimensions.date, { requests: d.sum.requests, cached: d.sum.cachedRequests, bytes: d.sum.bytes, threats: d.sum.threats, pageViews: d.sum.pageViews, visitors: d.uniq.uniques }]))])),
    problem,
  };
}

/** The period with today, and the one before it. They are loaded apart, because Cloudflare may refuse the older days. */
function useTraffic(ids: string[], dates: Period) {
  const enabled = ids.length > 0;
  const now = useApi(['home-traffic', ids, dates.days[0], dates.today], () => load(ids, dates, dates.days[0], dates.today), { enabled, keep: true });
  const before = useApi(['home-traffic', ids, dates.before[0], dates.before.at(-1)], () => load(ids, dates, dates.before[0], dates.before.at(-1)!), { enabled });
  return { now, before };
}

export function Home() {
  const account = useAccount();
  const zones = useZones();
  const [length, setLength] = useState(LENGTHS[0]);
  const [picked, setPicked] = useState('');
  const dates = period(length);

  const active = zones.data?.filter((z) => z.status === 'active') ?? [];
  const domain = active.find((z) => z.id === picked);
  const ids = active.slice(0, LOADED).map((z) => z.id);
  const all = useTraffic(ids, dates);
  // A domain beyond the first ones is only loaded when it is chosen.
  const single = useTraffic(domain && !ids.includes(domain.id) ? [domain.id] : [], dates);
  const source = domain && !ids.includes(domain.id) ? single : all;
  const { data } = source.now;

  const shown = data ? (domain ? [domain.id] : ids).filter((id) => data.domains.has(id)) : [];
  const listed = data && shown.map((id) => data.domains.get(id)!);
  const old = source.before.data;
  const comparable = old && !source.now.isPlaceholderData && shown.every((id) => old.domains.has(id));
  const traffic = listed?.length ? {
    dates: data!.dates,
    days: byDate(data!.dates.days, listed),
    today: byDate([data!.dates.today], listed)[0],
    before: comparable ? byDate(data!.dates.before, shown.map((id) => old.domains.get(id)!)) : source.before.isPending || source.now.isPlaceholderData ? undefined : null,
  } : undefined;
  const sum = traffic && add(traffic.days);
  const error = zones.error ?? source.now.error ?? (data && !source.now.isPlaceholderData ? (data.problem ?? new CfError([{ message: 'Cloudflare returned no figures.' }], 200)) : undefined);

  const workers = useApi(['workers', account.id], () => get<WorkerScript[]>(`/accounts/${account.id}/workers/scripts`));

  return (
    <Page
      title={<span className="home-hello">{greeting(new Date().getHours())} <b title={account.name}>{account.name}</b></span>}
      sub={
        <div className="row wrap home-pills">
          {!!zones.data?.length && <span className="stat-pill"><Globe size={13} /> Active domains <b>{active.length} of {zones.data.length}</b></span>}
          {!!sum?.requests && <span className="stat-pill"><Zap size={13} /> Cached <b>{percent(sum.cached, sum.requests)}</b></span>}
          {traffic && <span className="stat-pill"><Activity size={13} /> Today so far <b>{num(traffic.today.requests)}</b> requests</span>}
        </div>
      }
      actions={
        <>
          <select aria-label="Period" value={length} onChange={(e) => setLength(Number(e.target.value))}>
            {LENGTHS.map((n) => <option key={n} value={n}>{`Last ${n} days`}</option>)}
          </select>
          {active.length > 1 && (
            <select aria-label="Domain" value={domain?.id ?? ''} onChange={(e) => setPicked(e.target.value)}>
              <option value="">All domains</option>
              {active.map((z) => <option key={z.id} value={z.id} label={z.name} />)}
            </select>
          )}
        </>
      }
    >
      <StaleNote query={source.now} bare />
      <div className={`home-cards ${source.now.isPlaceholderData ? 'waiting' : ''}`}>
        {traffic ? (
          <>
            <RequestsCard {...traffic} />
            <BandwidthCard {...traffic} />
          </>
        ) : error ? (
          <Frame wide icon={Globe} name="Traffic"><ErrorBox bare error={error} needs={zones.error ? 'Zone' : 'Analytics'} retry={() => (zones.error ? zones : source.now).refetch()} /></Frame>
        ) : zones.data && !active.length ? (
          <Frame wide icon={Globe} name="Traffic">
            {zones.data.length ? (
              <Empty title="No active domain yet" action={<Button kind="primary" onClick={() => go('zones')}>See domains</Button>}>Traffic appears here once a domain uses the nameservers that Cloudflare gave it.</Empty>
            ) : (
              <Empty title="No domains yet" action={<Button kind="primary" onClick={() => go('zones')}>Go to Domains</Button>}>Domains you add to this account appear here with their traffic.</Empty>
            )}
          </Frame>
        ) : (
          <>
            <Frame icon={MousePointerClick} name="Requests"><Waiting /></Frame>
            <Frame icon={ArrowDownUp} name="Bandwidth"><Waiting /></Frame>
          </>
        )}
        <WorkersCard dates={dates} workers={workers} domain={domain?.name} />
      </div>
      <p className="home-note">
        Figures cover the {length} full days from {dayLabel(dates.days[0])} to {dayLabel(dates.days.at(-1)!)}, in UTC. Today is not over, so it is drawn lighter and not counted.
        {!domain && active.length > LOADED && ` Traffic is added up for the first ${LOADED} of ${active.length} active domains.`}
        {traffic && data?.problem && ` ${num(ids.length - shown.length)} domains are missing, because Cloudflare answered: ${data.problem.message}`}
      </p>

      {(zones.data ? zones.data.length > 0 : !zones.error) && <DomainTable zones={zones} traffic={all.now} />}
      <Counts workers={workers} />
    </Page>
  );
}

/* ---------- Domains ---------- */

type Status<T> = { data: T | undefined; error: CfError | null; isPending: boolean; isPlaceholderData: boolean; refetch: () => unknown };

function DomainTable({ zones, traffic }: { zones: Status<Zone[]>; traffic: Status<Loaded> }) {
  const [status, setStatus] = useState('');
  const [plan, setPlan] = useState('');
  const [open, setOpen] = useState(false);
  const all = zones.data ?? [];
  const dates = traffic.data?.dates;

  const rows = all
    .filter((z) => (!status || statusOf(z) === status) && (!plan || planOf(z) === plan))
    .map((zone) => {
      const found = traffic.data?.domains.get(zone.id);
      const days = found && byDate(dates!.days, [found]);
      return { zone, days, sum: days && add(days) };
    })
    .sort((a, b) => (b.sum?.requests ?? -1) - (a.sum?.requests ?? -1) || a.zone.name.localeCompare(b.zone.name));
  const waiting = traffic.isPending && all.some((z) => z.status === 'active');
  const values = (of: (z: Zone) => string): [string, string][] => [['', 'All'], ...[...new Set(all.map(of))].sort().map((v): [string, string] => [v, v.charAt(0).toUpperCase() + v.slice(1).replace(/[-_]/g, ' ')])];
  const filters = Number(!!status) + Number(!!plan);

  const save = async () => {
    const { days } = dates ?? {};
    const text = toCsv([
      ['Domain', 'Status', 'Plan', 'First day (UTC)', 'Last day (UTC)', 'Requests', 'Cached requests', 'Bandwidth in bytes', 'Threats blocked', 'Page views', 'Daily unique visitors'],
      ...rows.map(({ zone, sum }) => [zone.name, statusOf(zone), planOf(zone), sum && days![0], sum && days!.at(-1), sum?.requests, sum?.cached, sum?.bytes, sum?.threats, sum?.pageViews, sum && Math.round(sum.visitors / days!.length)]),
    ]);
    const res = await bridge.saveText(text, days ? `domains-${days[0]}-to-${days.at(-1)}.csv` : 'domains.csv');
    if (res?.ok) toast.ok(`Exported to ${res.path}`);
    else if (res) toast.error(res.error ?? 'The file could not be saved');
  };

  return (
    <Card
      title={<><h2 className="home-title">Domains</h2><span className="count">{rows.length < all.length ? `${num(rows.length)} of ${num(all.length)}` : num(zones.data?.length)}</span></>}
      actions={
        <>
          <Button className="home-filter" popoverTarget="home-filter" disabled={!all.length}>Filter{filters > 0 && <b>{filters}</b>} <ChevronDown size={14} /></Button>
          <div id="home-filter" popover="auto" role="group" aria-label="Filter domains">
            <h3>Status</h3>
            <Segmented label="Status" value={status} onChange={setStatus} options={values(statusOf)} />
            <h3>Plan</h3>
            <Segmented label="Plan" value={plan} onChange={setPlan} options={values(planOf)} />
          </div>
          <Button kind="primary" disabled={!rows.length || waiting || traffic.isPlaceholderData} onClick={save}><CloudDownload size={15} /> Export CSV</Button>
        </>
      }
    >
      <Async query={zones} rows={4} needs="Zone">
        {() => !rows.length ? (
          <Empty title="No domain matches" action={<Button onClick={() => { setStatus(''); setPlan(''); }}>Clear filter</Button>}>No domain has this status and plan.</Empty>
        ) : (
          <>
            <div className="table-wrap">
              <table className={`home-table ${traffic.isPlaceholderData ? 'stale' : ''}`}>
                <thead><tr><th>Domain</th><th>Status</th><th>Plan</th><th>Requests</th><th>Bandwidth</th><th>Cached</th><th>Threats</th><th>Requests per day</th></tr></thead>
                <tbody>
                  {(open ? rows : rows.slice(0, ROWS)).map(({ zone, days, sum }) => {
                    const cell = (text?: string) => <td>{text ?? (waiting && zone.status === 'active' ? <i className="home-wait" /> : <span className="faint">{dash}</span>)}</td>;
                    return (
                      <tr key={zone.id} onClick={() => go('zones', zone.id)}>
                        <td><button className="link cell">{zone.name}</button></td>
                        <td><Badge status={statusOf(zone)} /></td>
                        <td>{planOf(zone)}</td>
                        {cell(sum && num(sum.requests))}
                        {cell(sum && bytes(sum.bytes))}
                        {cell(sum && percent(sum.cached, sum.requests))}
                        {cell(sum && num(sum.threats))}
                        <td>{days && <Sparkline values={days.map((d) => d.requests)} label={`Requests per day, from ${num(days[0].requests)} to ${num(days.at(-1)!.requests)}`} />}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            {rows.length > ROWS && (
              <div className="table-foot">
                <span>
                  {open ? num(rows.length) : `${ROWS} of ${num(rows.length)}`} domains, busiest first.
                  {all.filter((z) => z.status === 'active').length > LOADED && ` Traffic is loaded for the first ${LOADED} active domains by name.`}
                </span>
                <Button onClick={() => setOpen(!open)}>{open ? 'Show fewer' : `Show all ${num(rows.length)}`}</Button>
              </div>
            )}
          </>
        )}
      </Async>
    </Card>
  );
}

/* ---------- Everything else in the account ---------- */

function Counts({ workers }: { workers: { data?: unknown[]; error: CfError | null } }) {
  const account = useAccount();
  const base = `/accounts/${account.id}`;
  const projects = useApi(['pages', account.id], () => getAll<PagesProject>(`${base}/pages/projects`, {}, 10));
  const buckets = useApi(['r2', account.id, 'default'], async () => (await get<{ buckets: Bucket[] }>(`${base}/r2/buckets`, { per_page: 1000 })).buckets);
  const kv = useApi(['kv', account.id], () => getAll<KvNamespace>(`${base}/storage/kv/namespaces`, {}, 100));
  const d1 = useApi(['d1', account.id], () => getAll<D1Database>(`${base}/d1/database`, {}, 1000));
  const queues = useResource(SECTIONS.queues[0]).query;
  const items: [label: string, icon: LucideIcon, to: string, query: { error: CfError | null }, count?: number][] = [
    ['Workers', Workflow, 'workers', workers, workers.data?.length],
    ['Pages projects', PanelsTopLeft, 'pages', projects, projects.data?.length],
    ['R2 buckets', HardDrive, 'r2', buckets, buckets.data?.length],
    ['KV namespaces', Boxes, 'kv', kv, kv.data?.length],
    ['D1 databases', Database, 'd1', d1, d1.data?.length],
    ['Queues', Layers, 'queues', queues, queues.data?.rows.length],
  ];
  return (
    <nav className="home-counts" aria-label="Products in this account">
      {items.map(([label, Icon, to, { error }, count]) => (
        <button key={to} title={error?.message} onClick={() => go(to)}>
          <Icon size={15} aria-hidden />
          <span className="grow"><span>{label}</span>{error && count === undefined && <small>{error.withoutR2 ? 'Not turned on' : error.denied ? 'Token has no access' : 'Could not load'}</small>}{error && count !== undefined && <small>Could not refresh</small>}</span>
          <b>{count !== undefined ? num(count) : error ? dash : '\u00a0'}</b>
        </button>
      ))}
    </nav>
  );
}
