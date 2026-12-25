import { useQueryClient } from '@tanstack/react-query';
import { Activity, AlarmClock, ArrowUpRight, Braces, Clock, Code2, Copy, Cpu, ExternalLink, Globe, Info, Lock, Pencil, Plus, Radio, Share2, Table2, Trash2, TrendingUp, TriangleAlert, Zap, type LucideIcon } from 'lucide-react';
import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react';
import { useAccount, useZones } from '../lib/account';
import { bridge, call, CfError, copy, enc, get, getAll, graphql, useAction, useApi } from '../lib/api';
import { ago, dash, dateTime, num } from '../lib/format';
import { leave } from '../lib/leave';
import { go } from '../lib/route';
import { JURISDICTIONS } from '../lib/storage';
import type { Deployment } from '../lib/releases';
import type { Bucket, D1Database, KvNamespace, Queue, WorkerScript } from '../lib/types';
import {
  axisTop, bindingDetail, bindingLabel, BINDINGS, bindingTarget, bucketHours, change, changeBindings, changedElsewhere, fillHours, isSecret, isVariable, lostBindings, nameProblem, newWorker, PERIODS, periodStart, pointTo, STARTERS, targetId,
  type Binding, type Hour, type Period, type StarterId,
} from '../lib/worker';
import { BarList } from '../ui/chart';
import { ask, Async, Badge, Button, Card, Dialog, Empty, ErrorBox, Field, IconButton, Page, SearchBox, Segmented, StaleNote, Switch, Tabs } from '../ui/kit';
import { PinButton } from '../ui/pin';
import { toast } from '../ui/toast';
import { Builds, NoBuilds, useTriggers } from './worker-builds';
import { checkLive, WorkerEditor } from './worker-editor';
import { useKeepLogs, WorkerLogs } from './worker-logs';
import { Releases, useTraffic } from './worker-releases';
import './workers.css';

const NEEDS = 'Workers Scripts';

export function Workers({ name, tab }: { name?: string; tab?: string }) {
  return name ? <Worker key={name} name={name} tab={tab ?? 'metrics'} /> : <List />;
}

const useWorkers = () => {
  const account = useAccount();
  return useApi(['workers', account.id], () => get<WorkerScript[]>(`/accounts/${account.id}/workers/scripts`));
};

/** The account's name on workers.dev. Null if none was chosen yet. */
const useSubdomain = () => {
  const account = useAccount();
  return useApi(['workers-subdomain', account.id], () =>
    get<{ subdomain: string }>(`/accounts/${account.id}/workers/subdomain`).then(
      (r) => r.subdomain || null,
      (e: CfError) => {
        if (e.status === 404 || e.errors.some((x) => x.code === 10007)) return null;
        throw e;
      },
    ),
  );
};

const open = (host: string) => bridge.openExternal(`https://${host}`);

/* ---------- Charts ---------- */

interface Line {
  name: string;
  values: (number | null)[];
  color: string;
}

const PLOT = 132;
const TOP = 20;
const BOTTOM = 22;

/** A large figure with its course over time. Values can be read with the mouse, the arrow keys or as a table. */
function Trend({ title, icon: Icon, value, delta, note, points, lines, bars, format = num }: {
  title: string;
  icon: LucideIcon;
  value: ReactNode;
  delta?: string | null;
  note?: ReactNode;
  points: string[];
  lines: Line[];
  bars?: boolean;
  format?: (n: number) => string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(360);
  const [at, setAt] = useState<number | null>(null);
  const [table, setTable] = useState(false);
  useEffect(() => {
    if (!ref.current) return;
    const observer = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width));
    observer.observe(ref.current);
    return () => observer.disconnect();
  }, [table]);

  const count = points.length;
  const top = axisTop(Math.max(0, ...lines.flatMap((l) => l.values.map((v) => v ?? 0))));
  const slot = width / count;
  const x = (i: number) => (bars ? (i + 0.5) * slot : count < 2 ? width / 2 : 4 + (i / (count - 1)) * (width - 8));
  const y = (v: number) => TOP + PLOT - (v / top) * PLOT;
  const read = (v: number | null) => (v === null ? dash : format(v));
  const path = (values: (number | null)[]) => values.map((v, i) => (v === null ? '' : `${i === 0 || values[i - 1] === null ? 'M' : 'L'}${x(i).toFixed(1)},${y(v).toFixed(1)}${i === 0 || values[i - 1] === null ? 'h0' : ''}`)).join('');
  const clamp = (i: number) => Math.min(count - 1, Math.max(0, i));
  const move = (e: PointerEvent<SVGSVGElement>) => {
    const px = e.clientX - e.currentTarget.getBoundingClientRect().left;
    setAt(clamp(bars ? Math.floor(px / slot) : Math.round(((px - 4) / (width - 8)) * (count - 1))));
  };
  const key = (e: KeyboardEvent) => {
    const step = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    setAt((i) => clamp(i === null ? (step > 0 ? 0 : count - 1) : i + step));
  };

  return (
    <section className="card wk-trend">
      <header>
        <span className="chip-icon"><Icon size={14} /></span>
        <h2>{title}</h2>
        <IconButton label={table ? `Show ${title.toLowerCase()} as a chart` : `Show ${title.toLowerCase()} as a table`} onClick={() => setTable(!table)}>{table ? <TrendingUp size={15} /> : <Table2 size={15} />}</IconButton>
      </header>
      <div className="wk-figure"><b>{value}</b>{delta && <span className="delta">{delta}</span>}</div>
      <div className="wk-note">{note}</div>
      {table ? (
        <div className="table-wrap" style={{ height: PLOT + TOP + BOTTOM + (lines.length > 1 ? 29 : 2) }} tabIndex={0} aria-label={title}>
          <table>
            <thead><tr><th>Time</th>{lines.map((l) => <th key={l.name} className="num">{l.name}</th>)}</tr></thead>
            <tbody>{points.map((p, i) => <tr key={p}><td>{p}</td>{lines.map((l) => <td key={l.name} className="num">{read(l.values[i])}</td>)}</tr>)}</tbody>
          </table>
        </div>
      ) : (
        <div className="wk-plot">
          <div ref={ref}>
            <svg height={TOP + PLOT + BOTTOM} tabIndex={0} role="img" aria-label={`${title}. Use the arrow keys to read values.`} onPointerMove={move} onPointerLeave={() => setAt(null)} onKeyDown={key} onBlur={() => setAt(null)}>
              <text x={0} y={TOP - 7}>{format(top)}</text>
              <line x1={0} x2={width} y1={TOP} y2={TOP} stroke="var(--line)" />
              <line x1={0} x2={width} y1={TOP + PLOT + 0.5} y2={TOP + PLOT + 0.5} stroke="var(--line-strong)" />
              <text x={0} y={TOP + PLOT + 17}>{points[0]}</text>
              <text x={width} y={TOP + PLOT + 17} textAnchor="end">{points.at(-1)}</text>
              {at !== null && !bars && <line x1={x(at)} x2={x(at)} y1={TOP} y2={TOP + PLOT} stroke="var(--ink-3)" strokeDasharray="2 3" />}
              {bars
                ? lines[0].values.map((v, i) => {
                    const w = Math.max(1.5, Math.min(16, slot * 0.64));
                    const h = v ? Math.max(3, (v / top) * PLOT) : 2;
                    return <rect key={i} x={x(i) - w / 2} y={TOP + PLOT - h} width={w} height={h} rx={Math.min(w / 2, 5, h / 2)} fill={v ? lines[0].color : 'var(--line-strong)'} opacity={at === null || at === i ? 1 : 0.4} />;
                  })
                : lines.map((l) => <path key={l.name} d={path(l.values)} fill="none" stroke={l.color} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />)}
              {at !== null && !bars && lines.map((l) => l.values[at] !== null && <circle key={l.name} cx={x(at)} cy={y(l.values[at]!)} r={4.5} fill={l.color} stroke="var(--panel)" strokeWidth={2} />)}
            </svg>
          </div>
          {at !== null && (
            <div className="tip" role="status" style={x(at) > width / 2 ? { right: width - x(at) + 14 } : { left: x(at) + 14 }}>
              <time>{points[at]}</time>
              {lines.map((l) => <div key={l.name}><i style={{ background: l.color }} /><b>{read(l.values[at])}</b><span className="muted">{l.name}</span></div>)}
            </div>
          )}
          {lines.length > 1 && <div className="wk-key">{lines.map((l) => <span key={l.name}><i style={{ background: l.color }} />{l.name}</span>)}</div>}
        </div>
      )}
    </section>
  );
}

const share = (part: number, whole: number) => (whole ? (part / whole) * 100 : null);
const pct = (n: number | null) => (n === null ? dash : `${new Intl.NumberFormat('en-US', { maximumFractionDigits: n < 1 ? 2 : 1 }).format(n)}%`);
/** Cloudflare reports CPU time in microseconds. */
const cpu = (us: number | null | undefined) => (us === null || us === undefined ? dash : `${new Intl.NumberFormat('en-US', { maximumFractionDigits: us < 1000 ? 2 : 1 }).format(us / 1000)} ms`);

const clock = (t: number) => new Date(t).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
const day = (t: number) => new Date(t).toLocaleDateString(undefined, { month: 'short', day: 'numeric', timeZone: 'UTC' });
const weekday = (t: number) => new Date(t).toLocaleDateString(undefined, { weekday: 'short' });

/* ---------- The list ---------- */

interface Overview {
  hours: Hour[];
  scripts: Map<string, { requests: number; errors: number }>;
}

type Sum = { requests: number; errors: number };

function List() {
  const account = useAccount();
  const query = useWorkers();
  const subdomain = useSubdomain();
  const traffic = useApi(['workers-overview', account.id], async (): Promise<Overview> => {
    const start = periodStart('24h');
    const data = await graphql<{ viewer: { accounts: { hours: { dimensions: { datetimeHour: string }; sum: Sum }[]; scripts: { dimensions: { scriptName: string }; sum: Sum }[] }[] } }>(
      `query WorkersOverview($account: string, $since: string, $until: string) {
        viewer { accounts(filter: { accountTag: $account }) {
          hours: workersInvocationsAdaptive(limit: 100, orderBy: [datetimeHour_ASC], filter: { datetime_geq: $since, datetime_leq: $until }) { dimensions { datetimeHour } sum { requests errors } }
          scripts: workersInvocationsAdaptive(limit: 1000, filter: { datetime_geq: $since, datetime_leq: $until }) { dimensions { scriptName } sum { requests errors } }
        } }
      }`,
      { account: account.id, since: new Date(start).toISOString(), until: new Date().toISOString() },
    );
    const result = data.viewer.accounts[0];
    return {
      hours: fillHours((result?.hours ?? []).map((h) => ({ t: Date.parse(h.dimensions.datetimeHour), subrequests: 0, ...h.sum })), start, 24),
      scripts: new Map((result?.scripts ?? []).map((s) => [s.dimensions.scriptName, s.sum])),
    };
  });
  const [text, setText] = useState('');
  const [dialog, setDialog] = useState<'create' | 'subdomain' | null>(null);
  const all = query.data ?? [];
  const words = text.trim().toLowerCase();
  const list = all.filter((w) => w.id.toLowerCase().includes(words)).sort((a, b) => b.modified_on.localeCompare(a.modified_on));
  const createButton = <Button kind="primary" onClick={() => setDialog('create')}><Plus size={15} /> Create Worker</Button>;

  return (
    <Page title="Workers">
      {all.length > 0 && <StaleNote query={traffic} bare />}
      {all.length > 0 && (
        <div className="wk-cards">
          {traffic.data ? <TrafficCards hours={traffic.data.hours} /> : (
            <section className="card wk-trend" style={{ gridColumn: 'span 2' }}>
              <header><span className="chip-icon"><Activity size={14} /></span><h2>Requests, last 24 hours</h2></header>
              <Async query={traffic} bare needs="Account Analytics Read" rows={6}>{() => null}</Async>
            </section>
          )}
          <section className="card wk-trend">
            <header><span className="chip-icon"><Globe size={14} /></span><h2>Your address on workers.dev</h2>{subdomain.data && <IconButton label="Copy address" onClick={() => copy(`${subdomain.data}.workers.dev`)}><Copy size={14} /></IconButton>}</header>
            {subdomain.data ? (
              <>
                <div className="wk-figure"><b className="break">{subdomain.data}<small>.workers.dev</small></b></div>
                <div className="wk-note break">Each Worker can have its own, such as {all[0].id}.{subdomain.data}.workers.dev</div>
              </>
            ) : subdomain.data === null ? (
              <>
                <div className="wk-figure"><b>Not chosen</b></div>
                <div className="wk-note">Pick a name once, and every Worker can have a public address below it.</div>
                <div style={{ marginTop: 12 }}><Button onClick={() => setDialog('subdomain')}>Choose a name</Button></div>
              </>
            ) : <div className="wk-note" style={{ marginTop: 10 }}>{subdomain.error ? subdomain.error.message : ''}</div>}
            <dl className="wk-stats inset">
              <div><dt>Workers</dt><dd>{num(all.length)}</dd></div>
              <div><dt>On a schedule</dt><dd>{num(all.filter((w) => w.handlers?.includes('scheduled')).length)}</dd></div>
              <div><dt>Changed this week</dt><dd>{num(all.filter((w) => Date.now() - Date.parse(w.modified_on) < 7 * 86_400_000).length)}</dd></div>
            </dl>
          </section>
        </div>
      )}
      <Card
        title={<><h2>All Workers</h2>{all.length > 0 && <span className="count">{num(all.length)}</span>}</>}
        actions={all.length > 0 && <><SearchBox value={text} onChange={setText} placeholder="Filter Workers" />{createButton}</>}
      >
        <Async query={query} rows={6} needs={NEEDS}>
          {() => !all.length ? <Empty title="No Workers yet" action={createButton}>Workers run your code on Cloudflare’s network. Start with a small one here, or deploy a project with Wrangler.</Empty> : !list.length ? <Empty title={`Nothing matches “${text.trim()}”`} /> : (
            <div className="table-wrap">
              <table>
                <thead><tr><th>Name</th><th>Runs on</th><th className="num">Requests, 24 h</th><th className="num">Errors, 24 h</th><th>Last change</th><th>Deployed from</th><th><span className="sr">Actions</span></th></tr></thead>
                <tbody>
                  {list.map((w) => {
                    const sum = traffic.data?.scripts.get(w.id);
                    return (
                      <tr key={w.id}>
                        <td><div className="cell"><button className="link wk-name" title={w.id} onClick={() => go('workers', w.id)}>{w.id}</button></div></td>
                        <td><div className="row wrap" style={{ gap: 5 }}>{w.handlers?.map((h) => <span key={h} className="tag plain">{h}</span>)}{w.has_assets && <span className="tag plain">assets</span>}{!w.handlers?.length && !w.has_assets && <span className="faint">{dash}</span>}</div></td>
                        <td className="num">{num(sum?.requests)}</td>
                        <td className="num">{num(sum?.errors)}</td>
                        <td className="muted" title={dateTime(w.modified_on)}>{ago(w.modified_on)}</td>
                        <td className="muted">{w.last_deployed_from ?? dash}</td>
                        <td className="end">
                          <IconButton label={`Logs of ${w.id}`} onClick={() => go('workers', w.id, 'logs')}><Radio size={15} /></IconButton>
                          <IconButton label={`Code of ${w.id}`} onClick={() => go('workers', w.id, 'code')}><Code2 size={15} /></IconButton>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </Async>
      </Card>
      {dialog === 'create' && <CreateWorker onClose={() => setDialog(null)} />}
      {dialog === 'subdomain' && <ChooseSubdomain onClose={() => setDialog(null)} />}
    </Page>
  );
}

function TrafficCards({ hours }: { hours: Hour[] }) {
  const requests = hours.reduce((n, h) => n + h.requests, 0);
  const errors = hours.reduce((n, h) => n + h.errors, 0);
  const points = hours.map((h) => clock(h.t));
  return (
    <>
      <Trend title="Requests, last 24 hours" icon={Activity} value={num(requests)} note="All Workers together" bars points={points} lines={[{ name: 'Requests', values: hours.map((h) => h.requests), color: 'var(--series-1)' }]} />
      <Trend title="Error rate, last 24 hours" icon={TriangleAlert} value={pct(share(errors, requests))} note={`${num(errors)} requests failed`} format={pct} points={points} lines={[{ name: 'Failed', values: hours.map((h) => share(h.errors, h.requests)), color: 'var(--series-2)' }]} />
    </>
  );
}

function ChooseSubdomain({ onClose }: { onClose: () => void }) {
  const account = useAccount();
  const [name, setName] = useState('');
  const problem = nameProblem(name);
  const save = useAction(() => call({ method: 'PUT', path: `/accounts/${account.id}/workers/subdomain`, body: { subdomain: name } }), { success: 'Name saved', refresh: [['workers-subdomain', account.id]], needs: NEEDS, onDone: onClose });
  return (
    <Dialog title="Choose a name on workers.dev" stay={save.isPending} onClose={() => { if (!save.isPending) onClose(); }} onSubmit={() => !problem && save.mutate()} footer={<><Button disabled={save.isPending} onClick={onClose}>Cancel</Button><Button type="submit" kind="primary" busy={save.isPending} disabled={!!problem}>Save name</Button></>}>
      <Field label="Name" hint={name && problem ? <span className="wk-bad">{problem}</span> : `Your Workers are then reachable below ${name || 'name'}.workers.dev`}><input className="mono" value={name} spellCheck={false} onChange={(e) => setName(e.target.value.trim().toLowerCase())} /></Field>
    </Dialog>
  );
}

const STARTER_ICONS: Record<StarterId, LucideIcon> = { hello: Zap, api: Braces, cron: AlarmClock };

function CreateWorker({ onClose }: { onClose: () => void }) {
  const account = useAccount();
  const known = useWorkers();
  const subdomain = useSubdomain();
  const [name, setName] = useState('');
  const [starter, setStarter] = useState<StarterId>('hello');
  const [made, setMade] = useState(false);
  const { code, web, ...rest } = STARTERS[starter];
  const path = `/accounts/${account.id}/workers/scripts/${enc(name)}`;
  const problem = nameProblem(name, known.data?.map((w) => w.id));
  const done = () => {
    onClose();
    leave(['workers'], 'workers', name);
  };

  const create = useAction(async () => {
    // An upload replaces a Worker of the same name, so the list has to be current.
    const taken = await get<WorkerScript[]>(`/accounts/${account.id}/workers/scripts`);
    const clash = nameProblem(name, taken.map((w) => w.id));
    if (clash) throw new Error(clash);
    await call({ method: 'PUT', path, ...newWorker(code) });
    if ('cron' in rest) await call({ method: 'PUT', path: `${path}/schedules`, body: [{ cron: rest.cron }] }).catch((e: Error) => toast.error(`The Worker was created, but not its schedule. ${e.message}`));
    const address = web && subdomain.data ? await get<{ enabled: boolean }>(`${path}/subdomain`).catch(() => null) : null;
    if (address && !address.enabled) setMade(true);
    else done();
  }, { success: `${name} created`, refresh: [['workers', account.id]], needs: NEEDS });
  const publish = useAction(() => call({ method: 'POST', path: `${path}/subdomain`, body: { enabled: true } }), { success: 'Address turned on', refresh: [['worker-subdomain', account.id, name]], needs: NEEDS, onDone: done });
  const busy = create.isPending;

  if (made) {
    return (
      <Dialog key="address" title="Turn on a public address?" stay={publish.isPending} onClose={() => { if (!publish.isPending) done(); }} onSubmit={() => publish.mutate()} footer={<><Button disabled={publish.isPending} onClick={done}>Not now</Button><Button type="submit" kind="primary" busy={publish.isPending}>Turn on address</Button></>}>
        <p className="muted">{name} is deployed, but nobody can reach it yet. With an address on workers.dev, anyone who knows it can open the Worker.</p>
        <div className="inset row"><Globe size={15} className="faint" /><span className="mono break grow">{name}.{subdomain.data}.workers.dev</span></div>
      </Dialog>
    );
  }
  return (
    <Dialog wide title="Create a Worker" stay={busy} onClose={() => { if (!busy) onClose(); }} onSubmit={() => !problem && create.mutate()} footer={<><Button disabled={busy} onClick={onClose}>Cancel</Button><Button type="submit" kind="primary" busy={busy} disabled={!!problem}>Create Worker</Button></>}>
      <Field label="Name" hint={name && problem ? <span className="wk-bad">{problem}</span> : 'Lowercase letters, numbers and dashes. It cannot be changed later.'}><input className="mono" value={name} placeholder="my-worker" spellCheck={false} onChange={(e) => setName(e.target.value.trim().toLowerCase())} /></Field>
      <fieldset className="wk-starters">
        <legend>Start with</legend>
        {(Object.keys(STARTERS) as StarterId[]).map((id) => {
          const Icon = STARTER_ICONS[id];
          return <label key={id}><input type="radio" name="starter" checked={starter === id} onChange={() => setStarter(id)} /><Icon size={17} /><b>{STARTERS[id].label}</b>{STARTERS[id].about}</label>;
        })}
      </fieldset>
      <pre className="wk-code" tabIndex={0} aria-label="Code of the new Worker">{code}</pre>
    </Dialog>
  );
}

/* ---------- One Worker ---------- */

type Tab = 'metrics' | 'logs' | 'code' | 'deployments' | 'settings';

function useAddress(name: string) {
  const account = useAccount();
  const state = useApi(['worker-subdomain', account.id, name], () => get<{ enabled: boolean; previews_enabled: boolean }>(`/accounts/${account.id}/workers/scripts/${enc(name)}/subdomain`));
  const subdomain = useSubdomain();
  return { state, host: subdomain.data ? `${name}.${subdomain.data}.workers.dev` : undefined };
}

function Worker({ name, tab }: { name: string; tab: string }) {
  const account = useAccount();
  const path = `/accounts/${account.id}/workers/scripts/${enc(name)}`;
  const [period, setPeriod] = useState<Period>('24h');
  const { state, host } = useAddress(name);
  const script = useWorkers().data?.find((w) => w.id === name);
  const current = (['logs', 'code', 'deployments', 'settings'].includes(tab) ? tab : 'metrics') as Tab;
  return (
    <Page
      title={name}
      back={{ label: 'Workers', onClick: () => go('workers') }}
      actions={
        <>
          <PinButton name={name} to={['workers', name]} />
          {current === 'metrics' && <Segmented label="Period" value={period} onChange={setPeriod} options={(Object.keys(PERIODS) as Period[]).map((id) => [id, PERIODS[id].label])} />}
          {state.data?.enabled && host && <Button title={host} onClick={() => open(host)}>Open <ArrowUpRight size={14} /></Button>}
        </>
      }
    >
      <Tabs value={current} onChange={(t) => go('workers', name, t)} tabs={[['metrics', 'Metrics'], ['logs', 'Logs'], ['code', 'Code'], ['deployments', 'Deployments'], ['settings', 'Settings']]} />
      {current === 'metrics' && <Metrics name={name} period={period} />}
      {current === 'logs' && <WorkerLogs name={name} />}
      {current === 'code' && <WorkerEditor path={path} name={name} script={script} />}
      {current === 'deployments' && <Deployments path={path} name={name} tag={script?.tag} />}
      {current === 'settings' && <WorkerSettings path={path} name={name} script={script} />}
    </Page>
  );
}

interface Quantiles {
  cpuTimeP50: number;
  cpuTimeP99: number;
}
type FullSum = Sum & { subrequests: number };

const STATUS: Record<string, string> = { success: 'Success', clientDisconnected: 'Client left', scriptThrewException: 'Exception in the code', exceededResources: 'Over a limit', internalError: 'Cloudflare error' };

async function loadMetrics(accountId: string, name: string, period: Period) {
  const { hours, bucket } = PERIODS[period];
  const start = periodStart(period);
  // The comparison would reach further back than Cloudflare keeps figures.
  const compare = period !== '30d';
  const filter = 'scriptName: $name, datetime_geq: $since, datetime_leq: $until';
  const data = await graphql<{ viewer: { accounts: {
    hours: { dimensions: { datetimeHour: string }; sum: FullSum; quantiles: Quantiles }[];
    total: { quantiles: Quantiles }[];
    outcomes: { dimensions: { status: string }; sum: { requests: number } }[];
    before?: { sum: FullSum; quantiles: Quantiles }[];
  }[] } }>(
    `query WorkerMetrics($account: string, $name: string, $since: string, $until: string${compare ? ', $before: string' : ''}) {
      viewer { accounts(filter: { accountTag: $account }) {
        hours: workersInvocationsAdaptive(limit: 1000, orderBy: [datetimeHour_ASC], filter: { ${filter} }) { dimensions { datetimeHour } sum { requests errors subrequests } quantiles { cpuTimeP50 cpuTimeP99 } }
        total: workersInvocationsAdaptive(limit: 1, filter: { ${filter} }) { quantiles { cpuTimeP50 cpuTimeP99 } }
        outcomes: workersInvocationsAdaptive(limit: 20, filter: { ${filter} }) { dimensions { status } sum { requests } }
        ${compare ? 'before: workersInvocationsAdaptive(limit: 1, filter: { scriptName: $name, datetime_geq: $before, datetime_lt: $since }) { sum { requests errors subrequests } quantiles { cpuTimeP50 cpuTimeP99 } }' : ''}
      } }
    }`,
    { account: accountId, name, since: new Date(start).toISOString(), until: new Date().toISOString(), ...(compare ? { before: new Date(start - hours * 3_600_000).toISOString() } : {}) },
  );
  const result = data.viewer.accounts[0];
  const rows = (result?.hours ?? []).map((h) => ({ t: Date.parse(h.dimensions.datetimeHour), ...h.sum, p50: h.quantiles.cpuTimeP50, p99: h.quantiles.cpuTimeP99 }));
  const slots = fillHours(rows, start, hours);
  return { period, slots, buckets: bucketHours(slots, bucket), cpu: result?.total[0]?.quantiles, outcomes: result?.outcomes ?? [], before: result?.before?.[0] };
}

function Metrics({ name, period }: { name: string; period: Period }) {
  const account = useAccount();
  const query = useApi(['worker-metrics', account.id, name, period], () => loadMetrics(account.id, name, period), { keep: true });
  return (
    <Async query={query} bare needs="Account Analytics Read" rows={8}>
      {({ period, slots, buckets, cpu: quantiles, outcomes, before }) => {
        const { label, bucket } = PERIODS[period];
        const total = (f: (h: Hour) => number) => buckets.reduce((n, h) => n + f(h), 0);
        const requests = total((h) => h.requests), errors = total((h) => h.errors), subrequests = total((h) => h.subrequests);
        const name = (t: number) => (period === '30d' ? day(t) : period === '24h' ? clock(t) : `${weekday(t)} ${clock(t)}`);
        const points = buckets.map((h) => name(h.t));
        const hourly = slots.map((h) => (period === '30d' ? `${day(h.t)}, ${new Date(h.t).toISOString().slice(11, 16)}` : name(h.t)));
        const compared = before && `Compared with the ${label} before`;
        return (
          <div className="stack">
            <div className="wk-cards">
              <Trend title="Requests" icon={Activity} value={num(requests)} delta={change(requests, before?.sum.requests)} note={compared || (requests ? '' : 'Nothing ran in this period')} bars points={points} lines={[{ name: 'Requests', values: buckets.map((h) => h.requests), color: 'var(--series-1)' }]} />
              <Trend title="Error rate" icon={TriangleAlert} value={pct(share(errors, requests))} delta={before && requests ? `${pct(share(before.sum.errors, before.sum.requests))} before` : null} note={`${num(errors)} of ${num(requests)} requests failed`} format={pct} points={points} lines={[{ name: 'Failed', values: buckets.map((h) => share(h.errors, h.requests)), color: 'var(--series-2)' }]} />
              <Trend title="CPU time" icon={Cpu} value={cpu(quantiles?.cpuTimeP50)} delta={quantiles && change(quantiles.cpuTimeP50, before?.quantiles.cpuTimeP50)} note={quantiles ? `Median. The slowest 1% took ${cpu(quantiles.cpuTimeP99)} or more` : ''} format={cpu} points={hourly} lines={[{ name: 'Median', values: slots.map((h) => h.p50 ?? null), color: 'var(--series-1)' }, { name: 'Slowest 1%', values: slots.map((h) => h.p99 ?? null), color: 'var(--series-2)' }]} />
            </div>
            <div className="wk-half even">
              <Trend title="Subrequests" icon={Share2} value={num(subrequests)} delta={change(subrequests, before?.sum.subrequests)} note="Requests that the Worker itself made" bars points={points} lines={[{ name: 'Subrequests', values: buckets.map((h) => h.subrequests), color: 'var(--series-2)' }]} />
              <BarList title="How requests ended" empty="Nothing ran in this period." items={outcomes.map((o) => ({ label: STATUS[o.dimensions.status] ?? o.dimensions.status, value: o.sum.requests })).sort((a, b) => b.value - a.value)} />
            </div>
            <p className="small muted">{bucket === 24 ? 'Each bar is one day in UTC.' : `Each bar is ${bucket === 1 ? 'one hour' : `${bucket} hours`}, in your local time.`} CPU time is shown per hour. The latest minutes can still be missing.</p>
          </div>
        );
      }}
    </Async>
  );
}

/* ---------- Deployments ---------- */

const refreshAfterDeploy = (accountId: string, name: string) => [['worker-deployments', accountId, name], ['worker-versions', accountId, name], ['worker-live', accountId, name], ['worker-settings', accountId, name], ['workers', accountId]];

function Deployments({ path, name, tag }: { path: string; name: string; tag?: string }) {
  const account = useAccount();
  const triggers = useTriggers(tag);
  const afterDeploy = [...refreshAfterDeploy(account.id, name), ['worker-code', account.id, name]];
  const query = useApi(['worker-deployments', account.id, name], async () => (await get<{ deployments: Deployment[] }>(`${path}/deployments`, { per_page: 50 })).deployments);
  const rollback = useTraffic(path, name);
  return (
    <div className="stack">
      {(query.data || !query.error) && <Releases path={path} name={name} deployments={query.data} />}
      {!!triggers.data?.length && <Builds tag={tag!} triggers={triggers.data} refresh={afterDeploy} />}
      <Card title={<><h2>Deployments</h2>{query.data && query.data.length > 0 && <span className="count">{query.data.length === 50 ? 'Latest 50' : num(query.data.length)}</span>}</>}>
        <Async query={query} needs={NEEDS}>
          {(list) => !list.length ? <Empty title="No deployments recorded">Every change to the code or the settings appears here once it is live.</Empty> : (
            <div className="table-wrap">
              <table>
                <thead><tr><th>Version</th><th>Message</th><th>Deployed from</th><th>By</th><th>Deployed</th><th><span className="sr">Actions</span></th></tr></thead>
                <tbody>
                  {list.map((d, i) => (
                    <tr key={d.id}>
                      <td className="mono">{d.versions.map((v) => <div key={v.version_id} title={v.version_id}>{v.version_id.slice(0, 8)}{v.percentage < 100 && <span className="faint"> {v.percentage}%</span>}</div>)}</td>
                      <td><div className="cell" title={d.annotations?.['workers/message']}>{d.annotations?.['workers/message'] ?? <span className="faint">{dash}</span>}</div></td>
                      <td className="muted">{d.source}</td>
                      <td className="muted"><div className="cell" title={d.author_email}>{d.author_email ?? dash}</div></td>
                      <td className="muted" title={dateTime(d.created_on)}>{ago(d.created_on)}</td>
                      <td className="end">{i === 0 ? <Badge status="active" label="Live" /> : <Button disabled={rollback.isPending} onClick={async () => {
                        if (await ask({ title: 'Roll back to this deployment?', body: `The code and settings from ${dateTime(d.created_on)} replace what is live now. Data in KV, D1 and R2 does not change.`, action: 'Roll back' })) rollback.mutate({ versions: d.versions, seen: list[0].id, message: `Rollback to deployment ${d.id.slice(0, 8)}`, done: 'Earlier version is live again' });
                      }}>Roll back</Button>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Async>
      </Card>
      {!triggers.data && triggers.error && <NoBuilds error={triggers.error} />}
    </div>
  );
}

/* ---------- Settings ---------- */

interface Placement {
  mode?: string;
  region?: string;
  hostname?: string;
  host?: string;
  target?: { region?: string; hostname?: string; host?: string }[];
}

interface Settings {
  bindings?: Binding[];
  compatibility_date?: string;
  compatibility_flags?: string[];
  placement?: Placement;
}

interface WorkerDomain {
  id: string;
  hostname: string;
  zone_name?: string;
}

interface Change {
  save?: Binding;
  remove?: string;
  /** The binding that is changed or deleted, as it was on screen. */
  old?: Binding;
  placement?: Placement;
  message: string;
  done: string;
}

const near = (p?: Placement) => p?.region ?? p?.hostname ?? p?.host ?? p?.target?.map((t) => t.region ?? t.hostname ?? t.host)[0];

function WorkerSettings({ path, name, script }: { path: string; name: string; script?: WorkerScript & { routes?: { id: string; pattern: string }[] | null } }) {
  const account = useAccount();
  const client = useQueryClient();
  const base = `/accounts/${account.id}/workers`;
  const keys = { settings: ['worker-settings', account.id, name], crons: ['worker-crons', account.id, name], domains: ['worker-domains', account.id, name] };
  const settings = useApi(keys.settings, () => get<Settings>(`${path}/settings`));
  const live = useApi(['worker-live', account.id, name], () => checkLive(path));
  const logs = useKeepLogs(name);
  const { state: sub, host } = useAddress(name);
  const domains = useApi(keys.domains, () => get<WorkerDomain[]>(`${base}/domains`, { service: name }));
  const [dialog, setDialog] = useState<{ kind: 'variable' | 'binding'; old?: Binding } | { kind: 'secret'; name?: string } | { kind: 'cron' | 'domain' } | null>(null);
  const close = () => setDialog(null);

  const toggle = useAction(async (next: { enabled?: boolean; previews_enabled?: boolean }) => {
    // Both are sent every time, so the one that stays has to be the current one.
    const now = await get<{ enabled: boolean; previews_enabled: boolean }>(`${path}/subdomain`);
    await call({ method: 'POST', path: `${path}/subdomain`, body: { enabled: now.enabled, previews_enabled: now.previews_enabled, ...next } });
  }, { success: 'Address updated', refresh: [['worker-subdomain', account.id, name]], needs: NEEDS });
  const detach = useAction((d: WorkerDomain) => call({ method: 'DELETE', path: `${base}/domains/${enc(d.id)}` }), { success: 'Domain removed', refresh: [keys.domains], needs: NEEDS });
  const loadCrons = async () => (await get<{ schedules: { cron: string }[] }>(`${path}/schedules`)).schedules;
  const crons = useApi(keys.crons, loadCrons);
  const setCrons = useAction(async (edit: (list: string[]) => string[]) => {
    // The whole list is replaced, so the change is made to the one that Cloudflare has now.
    const next = new Set(edit((await loadCrons()).map((c) => c.cron)));
    await call({ method: 'PUT', path: `${path}/schedules`, body: [...next].map((cron) => ({ cron })) });
  }, { success: 'Schedule updated', refresh: [keys.crons], needs: NEEDS, onDone: () => setDialog((now) => (now?.kind === 'cron' ? null : now)) });
  const removeSecret = useAction((secret: string) => call({ method: 'DELETE', path: `${path}/secrets/${enc(secret)}`, query: { url_encoded: true } }), { success: 'Secret deleted', refresh: refreshAfterDeploy(account.id, name), needs: NEEDS });
  const remove = useAction(() => call({ method: 'DELETE', path }), { success: `${name} deleted`, refresh: [['workers', account.id]], needs: NEEDS, onDone: () => leave(['workers', name], 'workers') });

  const apply = useAction(async ({ save, remove, old, placement, message }: Change) => {
    // The change is based on what Cloudflare has now, not on what this page loaded earlier.
    const [now, unsafe] = await Promise.all([get<Settings>(`${path}/settings`), checkLive(path)]);
    if (unsafe) throw new Error(`${unsafe} Deploy or roll back first, then change settings.`);
    const target = save?.name ?? remove;
    const problem = target ? changedElsewhere(target, old, now.bindings?.find((b) => b.name === target)) : near(now.placement) ? 'The placement was changed elsewhere in the meantime, so nothing was saved.' : null;
    if (problem) throw new Error(problem);
    const bindings = changeBindings(now.bindings ?? [], { save, remove });
    const res = await call<Settings>({ method: 'PATCH', path: `${path}/settings`, form: { settings: JSON.stringify({ bindings, ...(placement ? { placement } : {}), annotations: { 'workers/message': message } }) } });
    const after = res.result?.bindings ? res.result : await get<Settings>(`${path}/settings`);
    const lost = lostBindings(bindings, after.bindings ?? []);
    if (lost.length) {
      for (const queryKey of refreshAfterDeploy(account.id, name)) void client.invalidateQueries({ queryKey });
      throw new Error(`Cloudflare saved this but dropped ${lost.join(', ')}. Roll back under Deployments to get ${lost.length === 1 ? 'it' : 'them'} back.`);
    }
    if (placement && (after.placement?.mode === 'smart') !== (placement.mode === 'smart')) throw new Error('Cloudflare did not change the placement. Try it in the Cloudflare dashboard.');
  }, { success: (c) => c.done, refresh: refreshAfterDeploy(account.id, name), needs: NEEDS, onDone: (c) => setDialog((now) => (c.save && (now?.kind === 'variable' || now?.kind === 'binding') ? null : now)) });

  const bindings = settings.data?.bindings ?? [];
  const variables = bindings.filter(isVariable);
  const others = bindings.filter((b) => !isVariable(b));
  const locked = live.error ? `Slopflare could not check which version is live, so variables, bindings and placement are read-only for now. Cloudflare answered: ${live.error.message}`
    : live.data ? `${live.data} Changing variables, bindings or placement starts from the newest version and would put it live, so they are read-only for now. Deploy or roll back to change them.` : null;
  const editable = !!settings.data && live.data === null && !live.error;
  const drop = async (b: Binding, what: string) => {
    if (await ask({ title: `Delete ${b.name}?`, body: `Code that reads env.${b.name} may fail. ${what}`, action: b.type === 'plain_text' || b.type === 'json' ? 'Delete variable' : 'Delete binding' })) apply.mutate({ remove: b.name, old: b, message: `Delete ${b.name}`, done: `${b.name} deleted` });
  };
  const placed = settings.data?.placement;
  const custom = near(placed);

  return (
    <div className="stack">
      <Card title="Addresses" actions={<Button onClick={() => setDialog({ kind: 'domain' })}><Plus size={14} /> Add custom domain</Button>}>
        <div className="setting">
          <div className="grow">
            <h3>workers.dev</h3>
            {host ? (sub.data?.enabled ? <button className="link go small break" onClick={() => open(host)}>{host} <ExternalLink size={11} /></button> : <p className="break">{host}</p>) : <p>Public address on Cloudflare’s shared domain</p>}
            {sub.error && <p className="wk-bad">{sub.error.message}</p>}
          </div>
          <Switch label="workers.dev address" checked={sub.data?.enabled ?? false} disabled={!sub.data || toggle.isPending} onChange={async (enabled) => {
            if (await ask(enabled
              ? { title: 'Turn on this address?', body: `Everyone on the internet can open ${host ?? 'the workers.dev address'}. It runs the same code with the same data as your own domains, but rules of your domains, such as firewall rules, do not protect it.`, action: 'Make public', safe: true }
              : { title: 'Turn off this address?', body: `${host ?? 'The workers.dev address'} stops answering at once. Custom domains and routes keep working.${script?.last_deployed_from === 'wrangler' ? ' The next deploy with Wrangler can turn it on again, unless the project says workers_dev = false.' : ''}`, action: 'Turn off address' })) toggle.mutate({ enabled });
          }} />
        </div>
        <div className="setting">
          <div className="grow"><h3>Preview addresses</h3><p>Every version gets its own public address, for testing before it goes live. Workers with Durable Objects have none</p></div>
          <Switch label="Preview addresses" checked={sub.data?.previews_enabled ?? false} disabled={!sub.data || toggle.isPending} onChange={async (previews_enabled) => {
            if (await ask(previews_enabled
              ? { title: 'Turn on preview addresses?', body: 'Everyone who has the address of a version can open it, also of versions that are not live. A version works with the live data and secrets of this Worker, so what somebody changes there is changed for all. Cloudflare Access can limit who gets in.', action: 'Make public', safe: true }
              : { title: 'Turn off preview addresses?', body: 'All addresses of single versions stop answering at once.', action: 'Turn off previews' })) toggle.mutate({ previews_enabled });
          }} />
        </div>
        {domains.error && <ErrorBox error={domains.error} retry={() => domains.refetch()} needs={NEEDS} />}
        {domains.data?.map((d) => (
          <div key={d.id} className="setting">
            <div className="grow"><button className="link break" onClick={() => open(d.hostname)}>{d.hostname} <ExternalLink size={12} /></button><p>Custom domain</p></div>
            <IconButton label={`Remove ${d.hostname}`} danger disabled={detach.isPending} onClick={async () => {
              if (await ask({ title: `Remove ${d.hostname}?`, body: `${d.hostname} stops answering at once. The Worker stays, and so does the certificate that Cloudflare made for this domain.`, action: 'Remove domain' })) detach.mutate(d);
            }}><Trash2 size={14} /></IconButton>
          </div>
        ))}
        {script?.routes?.map((r) => <div key={r.id} className="setting"><div className="grow"><span className="mono break">{r.pattern}</span><p>Route. Change it in the rules of its domain</p></div></div>)}
      </Card>

      {locked && <div className="note-box"><Info size={15} /><div>{locked}</div></div>}

      <Card title="Variables and secrets" actions={<><Button disabled={!editable} onClick={() => setDialog({ kind: 'variable' })}><Plus size={14} /> Add variable</Button><Button disabled={!settings.data} onClick={() => setDialog({ kind: 'secret' })}><Lock size={13} /> Add secret</Button></>}>
        <Async query={settings} rows={3} needs={NEEDS}>
          {() => !variables.length ? <Empty title="No variables or secrets">Values that your code reads from env. A secret is encrypted, and nobody can view it after saving.</Empty> : (
            <div className="table-wrap">
              <table>
                <thead><tr><th>Name</th><th>Type</th><th>Value</th><th><span className="sr">Actions</span></th></tr></thead>
                <tbody>
                  {variables.map((b) => (
                    <tr key={b.name}>
                      <td className="mono"><div className="cell" title={b.name}>{b.name}</div></td>
                      <td className="muted">{b.type === 'json' ? 'JSON' : isSecret(b) ? 'Secret' : 'Text'}</td>
                      <td>{isSecret(b) ? <span className="faint">Hidden</span> : <div className="cell mono wk-value" title={bindingTarget(b)}>{bindingTarget(b)}</div>}</td>
                      <td className="end">
                        {isSecret(b) ? (
                          <>
                            {b.type === 'secret_text' && <Button aria-label={`Replace the value of ${b.name}`} onClick={() => setDialog({ kind: 'secret', name: b.name })}>Replace value</Button>}{' '}
                            <IconButton label={`Delete ${b.name}`} danger disabled={removeSecret.isPending} onClick={async () => {
                              if (await ask({ title: `Delete ${b.name}?`, body: 'Cloudflare cannot show or restore the value afterwards. Code that reads this secret may fail.', action: 'Delete secret' })) removeSecret.mutate(b.name);
                            }}><Trash2 size={14} /></IconButton>
                          </>
                        ) : (
                          <>
                            <IconButton label={`Edit ${b.name}`} disabled={!editable} onClick={() => setDialog({ kind: 'variable', old: b })}><Pencil size={14} /></IconButton>
                            <IconButton label={`Delete ${b.name}`} danger disabled={!editable || apply.isPending} onClick={() => drop(b, 'This deploys the Worker again.')}><Trash2 size={14} /></IconButton>
                          </>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Async>
      </Card>

      <Card title="Bindings" actions={<Button disabled={!editable} onClick={() => setDialog({ kind: 'binding' })}><Plus size={14} /> Add binding</Button>}>
        <Async query={settings} rows={3} needs={NEEDS}>
          {() => !others.length ? <Empty title="No bindings">A binding gives your code access to something else in this account, such as a KV namespace or a bucket.</Empty> : (
            <div className="table-wrap">
              <table>
                <thead><tr><th>Name</th><th>Type</th><th>Points to</th><th><span className="sr">Actions</span></th></tr></thead>
                <tbody>
                  {others.map((b) => (
                    <tr key={b.name}>
                      <td className="mono"><div className="cell" title={b.name}>{b.name}</div></td>
                      <td className="muted">{bindingLabel(b.type)}</td>
                      <td><Target binding={b} /></td>
                      <td className="end">
                        {BINDINGS[b.type]?.key && <IconButton label={`Edit ${b.name}`} disabled={!editable} onClick={() => setDialog({ kind: 'binding', old: b })}><Pencil size={14} /></IconButton>}
                        <IconButton label={`Delete ${b.name}`} danger disabled={!editable || apply.isPending} onClick={() => drop(b, 'What it points to is not deleted. This deploys the Worker again.')}><Trash2 size={14} /></IconButton>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Async>
        {script?.last_deployed_from === 'wrangler' && bindings.length > 0 && <div className="table-foot"><span>This Worker comes from Wrangler. The next deploy from its project replaces variables and bindings that were changed here.</span></div>}
      </Card>

      <div className="wk-half">
        <Card title="Cron triggers" actions={<Button disabled={!crons.data || setCrons.isPending} onClick={() => setDialog({ kind: 'cron' })}><Plus size={14} /> Add trigger</Button>}>
          <Async query={crons} rows={2} needs={NEEDS}>
            {(list) => !list.length ? <Empty title="Not scheduled">Cron triggers run the Worker at set times, in UTC.</Empty> : list.map((c) => (
              <div key={c.cron} className="setting"><span className="row"><Clock size={14} className="faint" /><span className="mono">{c.cron}</span></span><IconButton label={`Delete ${c.cron}`} danger disabled={setCrons.isPending} onClick={async () => {
                if (await ask({ title: 'Delete this trigger?', body: <span className="mono">{c.cron}</span>, action: 'Delete trigger' })) setCrons.mutate((now) => now.filter((cron) => cron !== c.cron));
              }}><Trash2 size={14} /></IconButton></div>
            ))}
          </Async>
        </Card>
        <Card title="Logs and runtime">
          <div className="setting">
            <div className="grow"><h3>Keep logs</h3><p>Cloudflare stores what the Worker logs, so that you can search it under Logs for up to 7 days</p>{logs.query.error && <p className="wk-bad">{logs.query.error.message}</p>}</div>
            <Switch label="Keep logs" checked={logs.on} disabled={!logs.query.data || logs.change.isPending} onChange={(on) => logs.change.mutate(on)} />
          </div>
          <div className="setting">
            <div className="grow"><h3>Placement</h3><p>{custom ? `Runs near ${custom}. This was set outside Slopflare` : 'Smart placement runs the Worker close to the services it calls most'}</p></div>
            {!custom && <select aria-label="Placement" value={placed?.mode === 'smart' ? 'smart' : 'default'} disabled={!editable || apply.isPending} onChange={(e) => apply.mutate(e.target.value === 'smart' ? { placement: { mode: 'smart' }, message: 'Turn on smart placement', done: 'Smart placement turned on' } : { placement: {}, message: 'Turn off smart placement', done: 'Smart placement turned off' })}>
              <option value="default">Near the visitor</option>
              <option value="smart">Smart</option>
            </select>}
          </div>
          <div className="setting"><h3>Compatibility date</h3><span className="mono">{settings.data?.compatibility_date || dash}</span></div>
          {!!settings.data?.compatibility_flags?.length && <div className="setting"><h3>Compatibility flags</h3><span className="mono break">{settings.data.compatibility_flags.join(', ')}</span></div>}
        </Card>
      </div>

      <Card>
        <div className="setting">
          <div><h3>Delete this Worker</h3><p>It stops running at once, and its versions, secrets and Durable Objects are deleted</p></div>
          <Button kind="danger" busy={remove.isPending} onClick={async () => {
            if (await ask({ title: `Delete ${name}?`, body: 'The Worker stops running at once. Its versions and secrets are deleted, and so is all data in Durable Objects that it defines. This cannot be undone.', action: 'Delete Worker', typeToConfirm: name })) remove.mutate();
          }}><Trash2 size={14} /> Delete Worker</Button>
        </div>
      </Card>

      {dialog?.kind === 'variable' && <VariableDialog old={dialog.old} taken={bindings.map((b) => b.name)} busy={apply.isPending} onClose={close} onSave={(save) => apply.mutate({ save, old: dialog.old, message: `${dialog.old ? 'Change' : 'Add'} ${save.name}`, done: `${save.name} saved` })} />}
      {dialog?.kind === 'binding' && <BindingDialog old={dialog.old} taken={bindings.map((b) => b.name)} busy={apply.isPending} onClose={close} onSave={(save) => apply.mutate({ save, old: dialog.old, message: `${dialog.old ? 'Change' : 'Add'} ${save.name}`, done: `${save.name} saved` })} />}
      {dialog?.kind === 'secret' && <SecretDialog path={path} name={name} secret={dialog.name} taken={dialog.name ? [] : bindings.map((b) => b.name)} onClose={close} />}
      {dialog?.kind === 'cron' && <CronDialog busy={setCrons.isPending} onClose={close} onSave={(cron) => setCrons.mutate((now) => [...now, cron])} />}
      {dialog?.kind === 'domain' && <DomainDialog name={name} refresh={keys.domains} onClose={close} />}
    </div>
  );
}

const VARIABLE = /^[A-Za-z_$][\w$]*$/;
const nameHint = (name: string, taken: string[]) => (!name ? 'Your code reads it as env.NAME' : !VARIABLE.test(name) ? 'Use letters, numbers and underscores, and do not start with a number.' : taken.includes(name) ? `${name} already exists.` : `Your code reads it as env.${name}`);
const nameOk = (name: string, taken: string[]) => VARIABLE.test(name) && !taken.includes(name);
const REDEPLOYS = 'Saving deploys the Worker again.';

function CronDialog({ busy, onClose, onSave }: { busy: boolean; onClose: () => void; onSave: (cron: string) => void }) {
  const [cron, setCron] = useState('');
  const parts = cron.trim().split(/\s+/);
  return (
    <Dialog title="Add cron trigger" stay={busy} onClose={() => { if (!busy) onClose(); }} onSubmit={() => parts.length === 5 && onSave(parts.join(' '))} footer={<><Button disabled={busy} onClick={onClose}>Cancel</Button><Button type="submit" kind="primary" busy={busy} disabled={parts.length !== 5}>Add trigger</Button></>}>
      <Field label="Cron expression" hint="Minute, hour, day of month, month and weekday, in UTC. For example, */30 * * * * runs every 30 minutes."><input className="mono" value={cron} placeholder="*/30 * * * *" spellCheck={false} onChange={(e) => setCron(e.target.value)} /></Field>
    </Dialog>
  );
}

export function SecretDialog({ path, name, secret, taken, refresh, onClose }: { path: string; name: string; secret?: string; taken: string[]; /** For a Worker that is not in the usual list. */ refresh?: string[][]; onClose: () => void }) {
  const account = useAccount();
  const [key, setKey] = useState(secret ?? '');
  const [text, setText] = useState('');
  // A line break that was copied along would be invisible here, and break every request that uses the secret.
  const value = text.trimEnd();
  const ok = nameOk(key, taken) && !!value;
  const save = useAction(async () => {
    // Cloudflare replaces a secret of the same name, and its old value cannot be read back.
    if (!secret && (await get<Settings>(`${path}/settings`)).bindings?.some((b) => b.name === key)) throw new Error(`${key} already exists, so nothing was saved.`);
    await call({ method: 'PUT', path: `${path}/secrets`, body: { name: key, text: value, type: 'secret_text' } });
  }, { success: 'Secret saved', refresh: refresh ?? refreshAfterDeploy(account.id, name), needs: NEEDS, onDone: onClose });
  const busy = save.isPending;
  return (
    <Dialog title={secret ? `Replace ${secret}` : 'Add secret'} stay={busy} onClose={() => { if (!busy) onClose(); }} onSubmit={() => ok && save.mutate()} footer={<><Button disabled={busy} onClick={onClose}>Cancel</Button><Button type="submit" kind="primary" busy={busy} disabled={!ok}>Save secret</Button></>}>
      {!secret && <Field label="Name" hint={nameHint(key, taken)}><input className="mono" value={key} placeholder="API_KEY" spellCheck={false} onChange={(e) => setKey(e.target.value.trim())} /></Field>}
      <Field label="Value" hint={`${REDEPLOYS} The value cannot be viewed afterwards.`}><textarea rows={3} value={text} spellCheck={false} onChange={(e) => setText(e.target.value)} /></Field>
    </Dialog>
  );
}

interface EditProps {
  old?: Binding;
  taken: string[];
  busy: boolean;
  onClose: () => void;
  onSave: (binding: Binding) => void;
}

export function VariableDialog({ old, taken, busy, onClose, onSave }: EditProps) {
  const [key, setKey] = useState(old?.name ?? '');
  const [type, setType] = useState<'plain_text' | 'json'>(old?.type === 'json' ? 'json' : 'plain_text');
  const [text, setText] = useState(old ? (old.type === 'json' ? JSON.stringify(old.json, null, 2) : String(old.text ?? '')) : '');
  let json: unknown;
  let problem = '';
  if (type === 'json') {
    try {
      json = JSON.parse(text);
    } catch (e) {
      problem = `This is not valid JSON. ${(e as Error).message}`;
    }
  }
  const ok = (old || nameOk(key, taken)) && !problem;
  return (
    <Dialog title={old ? `Edit ${old.name}` : 'Add variable'} stay={busy} onClose={() => { if (!busy) onClose(); }} onSubmit={() => ok && onSave(type === 'json' ? { type, name: key, json } : { type, name: key, text })} footer={<><Button disabled={busy} onClick={onClose}>Cancel</Button><Button type="submit" kind="primary" busy={busy} disabled={!ok}>Save variable</Button></>}>
      {!old && <Field label="Name" hint={nameHint(key, taken)}><input className="mono" value={key} placeholder="ENVIRONMENT" spellCheck={false} onChange={(e) => setKey(e.target.value.trim())} /></Field>}
      <Segmented label="Type" value={type} onChange={setType} options={[['plain_text', 'Text'], ['json', 'JSON']]} />
      <Field label="Value" hint={text && problem ? <span className="wk-bad">{problem}</span> : `${REDEPLOYS} Everyone with access to this account can read it. Use a secret for passwords and keys.`}><textarea rows={5} value={text} spellCheck={false} onChange={(e) => setText(e.target.value)} /></Field>
    </Dialog>
  );
}

/** Loads what a binding can point to, as value and label. The value is what `targetId` makes of the binding. */
const CHOICES: Record<string, (base: string) => Promise<[string, string][]>> = {
  kv_namespace: async (base) => (await getAll<KvNamespace>(`${base}/storage/kv/namespaces`, {}, 100)).map((n) => [n.id, n.title]),
  r2_bucket: async (base) => {
    const list = async (jurisdiction?: string) => (await call<{ buckets: Bucket[] }>({ path: `${base}/r2/buckets`, query: { per_page: 1000 }, jurisdiction })).result!.buckets;
    // Buckets in a jurisdiction are in lists of their own, and most accounts cannot open all of those.
    const [usual, ...others] = await Promise.all([list(), ...Object.keys(JURISDICTIONS).map((id) => list(id).then((all) => all.map((b): [string, string] => [`${b.name}/${id}`, `${b.name}, ${JURISDICTIONS[id]}`]), () => []))]);
    return [...usual.map((b): [string, string] => [b.name, b.name]), ...others.flat()];
  },
  d1: async (base) => (await getAll<D1Database>(`${base}/d1/database`, {}, 1000)).map((d) => [d.uuid, d.name]),
  queue: async (base) => (await getAll<Queue>(`${base}/queues`, {}, 100)).map((q) => [q.queue_name, q.queue_name]),
  service: async (base) => (await get<WorkerScript[]>(`${base}/workers/scripts`)).map((w) => [w.id, w.id]),
  hyperdrive: async (base) => (await getAll<{ id: string; name: string }>(`${base}/hyperdrive/configs`, {}, 100)).map((h) => [h.id, h.name]),
  vectorize: async (base) => (await get<{ name: string }[]>(`${base}/vectorize/v2/indexes`)).map((v) => [v.name, v.name]),
};

/** The name of what a binding points to. Cloudflare only stores an ID for some types. */
export function Target({ binding }: { binding: Binding }) {
  const account = useAccount();
  const { type } = binding;
  const target = bindingTarget(binding);
  const choices = useApi(['worker-choices', account.id, type], () => CHOICES[type](`/accounts/${account.id}`), { enabled: ['kv_namespace', 'd1', 'hyperdrive'].includes(type) });
  const label = choices.data?.find(([id]) => id === target)?.[1];
  const detail = bindingDetail(binding);
  return <div className="cell wk-value" title={[target, detail].filter(Boolean).join(', ')}><span className={label ? '' : 'mono'}>{label ?? (target || <span className="faint">{dash}</span>)}</span>{detail && <span className="muted">, {detail}</span>}</div>;
}

export function BindingDialog({ old, taken, busy, onClose, onSave, kinds = Object.keys(BINDINGS), note = REDEPLOYS }: EditProps & { kinds?: string[]; /** When the change takes effect. */ note?: string }) {
  const account = useAccount();
  const [type, setType] = useState(old?.type ?? 'kv_namespace');
  const [key, setKey] = useState(old?.name ?? '');
  const [target, setTarget] = useState(old ? targetId(old) : '');
  const { label, key: property } = BINDINGS[type];
  const choices = useApi(['worker-choices', account.id, type], () => CHOICES[type](`/accounts/${account.id}`), { enabled: !!CHOICES[type] });
  const ok = (old || nameOk(key, taken)) && (!property || !!target) && (!old || target !== targetId(old));
  return (
    <Dialog title={old ? `Edit ${old.name}` : 'Add binding'} stay={busy} onClose={() => { if (!busy) onClose(); }} onSubmit={() => ok && onSave(pointTo(old, type, key, target))} footer={<><Button disabled={busy} onClick={onClose}>Cancel</Button><Button type="submit" kind="primary" busy={busy} disabled={!ok}>Save binding</Button></>}>
      {!old && (
        <>
          <Field label="Name" hint={nameHint(key, taken)}><input className="mono" value={key} placeholder="MY_BINDING" spellCheck={false} onChange={(e) => setKey(e.target.value.trim())} /></Field>
          <Field label="Type"><select value={type} onChange={(e) => { setType(e.target.value); setTarget(''); }}>{kinds.map((id) => <option key={id} value={id}>{BINDINGS[id].label}</option>)}</select></Field>
        </>
      )}
      {property && (CHOICES[type] && !choices.error ? (
        <Field label={label} hint={choices.data && !choices.data.length ? 'There is nothing to choose yet. Create one first.' : note}>
          <select value={target} disabled={!choices.data} onChange={(e) => setTarget(e.target.value)}>
            {!choices.data?.some(([id]) => id === target) && <option value={target}>{!choices.data ? 'Loading' : target || 'Choose one'}</option>}
            {choices.data?.map(([id, text]) => <option key={id} value={id}>{text}</option>)}
          </select>
        </Field>
      ) : (
        <Field label={label} hint={choices.error ? `Could not load the choices: ${choices.error.message}` : note}><input className="mono" value={target} spellCheck={false} onChange={(e) => setTarget(e.target.value.trim())} /></Field>
      ))}
      {!property && <p className="muted small">{note}</p>}
      {type === 'service' && old && bindingDetail(old) && <p className="muted small">It keeps using the {bindingDetail(old)}, which the chosen Worker needs to have too.</p>}
    </Dialog>
  );
}

function DomainDialog({ name, refresh, onClose }: { name: string; refresh: string[]; onClose: () => void }) {
  const account = useAccount();
  const zones = useZones();
  const active = zones.data?.filter((z) => z.status === 'active') ?? [];
  const [zoneId, setZoneId] = useState('');
  const [label, setLabel] = useState('');
  const zone = active.find((z) => z.id === zoneId) ?? active[0];
  const hostname = zone && (label ? `${label}.${zone.name}` : zone.name);
  const ok = !!zone && (!label || /^([a-z0-9]([a-z0-9-]*[a-z0-9])?)(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*$/.test(label));
  const add = useAction(() => call({ method: 'PUT', path: `/accounts/${account.id}/workers/domains`, body: { hostname, service: name, zone_id: zone!.id, zone_name: zone!.name, enabled: true, previews_enabled: false } }), { success: `${hostname} added`, refresh: [refresh], needs: NEEDS, onDone: onClose });
  return (
    <Dialog title="Add custom domain" stay={add.isPending} onClose={() => { if (!add.isPending) onClose(); }} onSubmit={() => ok && add.mutate()} footer={<><Button disabled={add.isPending} onClick={onClose}>Cancel</Button><Button type="submit" kind="primary" busy={add.isPending} disabled={!ok}>Add domain</Button></>}>
      {zones.data && !active.length ? <p className="muted">This account has no active domain yet. Add one under Domains first.</p> : zones.error ? <ErrorBox error={zones.error} bare needs="Zone" /> : (
        <>
          <div className="cols">
            <Field label="Subdomain" hint="Leave empty for the domain itself"><input className="mono" value={label} placeholder="api" spellCheck={false} onChange={(e) => setLabel(e.target.value.trim().toLowerCase())} /></Field>
            <Field label="Domain"><select value={zone?.id ?? ''} disabled={!active.length} onChange={(e) => setZoneId(e.target.value)}>{active.map((z) => <option key={z.id} value={z.id}>{z.name}</option>)}</select></Field>
          </div>
          {hostname && <p className="muted small">All traffic to <b className="break">{hostname}</b> goes to this Worker. Cloudflare creates the DNS record and the certificate, and refuses if the name is already in use.</p>}
        </>
      )}
    </Dialog>
  );
}
