import { Activity, ArrowDownUp, Boxes, ChevronDown, CloudDownload, Database, Globe, HardDrive, Layers, MousePointerClick, PanelsTopLeft, Workflow, Zap, type LucideIcon } from 'lucide-react';
import { useState } from 'react';
import { SECTIONS } from '../data/resources';
import { useAccount, useZones } from '../lib/account';
import { bridge, CfError, get, getAll, useApi } from '../lib/api';
import { bytes, dash, num, percent } from '../lib/format';
import { add, addBriefs, briefs, byDate, greeting, LENGTHS, period, type Length } from '../lib/home';
import { toCsv } from '../lib/resource';
import { go } from '../lib/route';
import type { Bucket, D1Database, KvNamespace, PagesProject, WorkerScript, Zone } from '../lib/types';
import { Sparkline } from '../ui/chart';
import { Async, Badge, Button, Card, Empty, ErrorBox, Page, Segmented, StaleNote } from '../ui/kit';
import { useResource } from '../ui/resource';
import { toast } from '../ui/toast';
import { UnpaidNote } from './billing-parts';
import { BandwidthCard, Frame, RequestsCard, span, Waiting, WorkersCard } from './home-cards';
import { LOADED, useTable, useTraffic, type Table } from './home-data';
import { MoreCards } from './home-more';
import { QuickCard } from './home-pins';
import './home.css';

const ROWS = 10;

const statusOf = (zone: Zone) => (zone.paused ? 'paused' : zone.status);
const planOf = (zone: Zone) => zone.plan.name.replace(/ (Website|Plan)$/, '');

export function Home() {
  const account = useAccount();
  const zones = useZones();
  const [length, setLength] = useState<Length>('7d');
  const [picked, setPicked] = useState('');
  const dates = period(length);

  const active = zones.data?.filter((z) => z.status === 'active') ?? [], ids = active.map((z) => z.id);
  const domain = active.find((z) => z.id === picked);
  const source = useTraffic(ids, domain?.id, dates), table = useTable(ids, dates);
  const { data } = source.now, old = source.before.data;
  // Totals of the account and of its single domains are counted differently.
  const comparable = data && old && !source.now.isPlaceholderData && old.parts.length > 0 && old.joint === data.joint && old.parts.length === data.parts.length;
  const traffic = data?.parts.length ? {
    dates: data.dates,
    joint: data.joint,
    days: byDate(data.dates.days, data.parts),
    today: byDate([data.dates.today], data.parts)[0],
    before: comparable ? byDate(data.dates.before, old.parts) : source.before.isPending || source.now.isPlaceholderData ? undefined : null,
  } : undefined;
  const sum = traffic && add(traffic.days);
  const error = zones.error ?? source.now.error ?? (data && !source.now.isPlaceholderData ? (data.problem ?? new CfError([{ message: 'Cloudflare returned no figures.' }], 200)) : undefined);

  const workers = useApi(['workers', account.id], () => get<WorkerScript[]>(`/accounts/${account.id}/workers/scripts`));

  return (
    <Page
      above={greeting(new Date().getHours())}
      title={account.name}
      sub={
        <div className="row home-pills">
          {!!zones.data?.length && <span className="stat-pill"><Globe size={13} /> Active domains <b>{active.length} of {zones.data.length}</b></span>}
          {!!sum?.requests && <span className="stat-pill"><Zap size={13} /> Cached <b>{percent(sum.cached, sum.requests)}</b></span>}
          {traffic && <span className="stat-pill"><Activity size={13} /> {traffic.dates.hourly ? 'This hour' : 'Today'} so far <b>{num(traffic.today.requests)}</b> requests</span>}
        </div>
      }
      actions={
        <>
          <select aria-label="Period" value={length} onChange={(e) => setLength(e.target.value as Length)}>
            {LENGTHS.map(([id, label]) => <option key={id} value={id}>{label}</option>)}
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
      <UnpaidNote short />
      <QuickCard />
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
      {traffic && !!sum?.requests && <div className={`home-cards home-more ${source.now.isPlaceholderData ? 'stale' : ''}`}><MoreCards {...traffic} /></div>}
      <p className="home-note">
        {dates.hourly ? `Figures cover the 24 full hours from ${span([dates.days[0], dates.today])}, in your local time. This hour is not over` : `Figures cover the ${dates.days.length} full days from ${span(dates.days)}, in UTC. Today is not over`}, so it is drawn lighter and not counted.
        {data && !data.joint && active.length > LOADED && ` Traffic is added up for the first ${LOADED} of ${active.length} active domains.`}
        {traffic && data?.problem && ` ${num(data.missing)} domains are missing, because Cloudflare answered: ${data.problem.message}`}
      </p>

      {(zones.data ? zones.data.length > 0 : !zones.error) && <DomainTable zones={zones} traffic={table} />}
      <Counts workers={workers} />
    </Page>
  );
}

/* ---------- Domains ---------- */

type Status<T> = { data: T | undefined; error: CfError | null; isPending: boolean; isPlaceholderData: boolean; refetch: () => unknown };

function DomainTable({ zones, traffic }: { zones: Status<Zone[]>; traffic: Status<Table> }) {
  const [status, setStatus] = useState('');
  const [plan, setPlan] = useState('');
  const [open, setOpen] = useState(false);
  const all = zones.data ?? [];
  const dates = traffic.data?.dates;

  const rows = all
    .filter((z) => (!status || statusOf(z) === status) && (!plan || planOf(z) === plan))
    .map((zone) => {
      const found = traffic.data?.domains.get(zone.id);
      const days = found && briefs(dates!.days, found);
      return { zone, days, sum: days && addBriefs(days) };
    })
    .sort((a, b) => (b.sum?.requests ?? -1) - (a.sum?.requests ?? -1) || a.zone.name.localeCompare(b.zone.name));
  const waiting = traffic.isPending && all.some((z) => z.status === 'active');
  const values = (of: (z: Zone) => string): [string, string][] => [['', 'All'], ...[...new Set(all.map(of))].sort().map((v): [string, string] => [v, v.charAt(0).toUpperCase() + v.slice(1).replace(/[-_]/g, ' ')])];
  const filters = Number(!!status) + Number(!!plan);

  const save = async () => {
    const { days } = dates ?? {};
    const text = toCsv([
      ['Domain', 'Status', 'Plan', 'From (UTC)', 'To (UTC)', 'Requests', 'Cached requests', 'Bandwidth in bytes', 'Server errors', 'Page views'],
      ...rows.map(({ zone, sum }) => [zone.name, statusOf(zone), planOf(zone), sum && days![0], sum && days!.at(-1), sum?.requests, sum?.cached, sum?.bytes, sum?.broken, sum?.pageViews]),
    ]);
    const res = await bridge.saveText(text, days ? `domains-${days[0].slice(0, 10)}-to-${days.at(-1)!.slice(0, 10)}.csv` : 'domains.csv');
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
                <thead><tr><th>Domain</th><th>Status</th><th>Plan</th><th>Requests</th><th>Bandwidth</th><th>Cached</th><th>Server errors</th><th>{dates?.hourly ? 'Requests per hour' : 'Requests per day'}</th></tr></thead>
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
                        {cell(sum && percent(sum.broken, sum.requests))}
                        <td>{days && <Sparkline values={days.map((d) => d.requests)} label={`Requests per ${dates!.hourly ? 'hour' : 'day'}, from ${num(days[0].requests)} to ${num(days.at(-1)!.requests)}`} />}</td>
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
                  {traffic.data?.whole === false && ` Traffic is loaded for the first ${LOADED} active domains by name.`}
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
