import { AlarmClock, Activity, ArrowUpRight, Braces, Cpu, Globe, Info, Lock, Pencil, Plus, Share2, Trash2, TriangleAlert, Zap, type LucideIcon } from 'lucide-react';
import { useState } from 'react';
import { useAccount } from '../lib/account';
import { call, enc, get, graphql, useAction, useApi } from '../lib/api';
import { canEdit, WORKER_KINDS } from '../lib/bindings';
import { ago, dash, dateTime, num, plural } from '../lib/format';
import { leave } from '../lib/leave';
import { pct, share } from '../lib/ranges';
import { go } from '../lib/route';
import type { Deployment } from '../lib/releases';
import type { WorkerScript } from '../lib/types';
import { bindingLabel, bindingTarget, bucketHours, change, fillHours, isSecret, isVariable, nameProblem, newWorker, PERIODS, periodStart, STARTERS, type Binding, type Hour, type Period, type StarterId } from '../lib/worker';
import { BarList } from '../ui/chart';
import { ask, Async, Badge, Button, Card, Dialog, Empty, Field, FormError, IconButton, Page, SearchBox, Segmented, StaleNote, Switch, Tabs } from '../ui/kit';
import { useRange } from '../ui/figures';
import { Trend } from '../ui/trend';
import { toast } from '../ui/toast';
import { AllWorkersSignIn } from './sign-in';
import { BindingDialog, nameHint, nameOk, REDEPLOYS, Target } from './worker-bindings';
import { WorkerBuilds } from './worker-build-settings';
import { useTriggers } from './worker-builds';
import { refreshAfterDeploy, useSettingsChange, type WorkerSettingsData } from './worker-change';
import { RecordingSetting } from './observability-recording';
import { CronCard } from './worker-cron';
import { NotListed, open, useAddress, useSubdomain, WorkerDomains } from './worker-domains';
import { checkLive, WorkerEditor } from './worker-editor';
import { EnvDialog } from './worker-env';
import { cpu, OverviewCards, useOverview, WorkerTable } from './worker-list';
import { useKeepLogs, WorkerLogs } from './worker-logs';
import { MoreMetrics, useDeployed } from './worker-metrics';
import { Previews } from './worker-previews';
import { Releases, useTraffic } from './worker-releases';
import { RuntimeCard } from './worker-runtime';
import './workers.css';
import './worker-settings.css';

/** Also used for Pages projects and for the Workers of customers. */
export { BindingDialog, Target };

const NEEDS = 'Workers Scripts';

export function Workers({ name, tab }: { name?: string; tab?: string }) {
  return name ? <Worker key={name} name={name} tab={tab ?? 'metrics'} /> : <List />;
}

const useWorkers = () => {
  const account = useAccount();
  return useApi(['workers', account.id], () => get<WorkerScript[]>(`/accounts/${account.id}/workers/scripts`));
};

/* ---------- Charts ---------- */

const clock = (t: number) => new Date(t).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
const day = (t: number) => new Date(t).toLocaleDateString(undefined, { month: 'short', day: 'numeric', timeZone: 'UTC' });
const weekday = (t: number) => new Date(t).toLocaleDateString(undefined, { weekday: 'short' });

/* ---------- The list ---------- */

/** The list and the pages of the Workers share what was chosen. */
const usePeriod = () => useRange('workers') as [Period, (period: Period) => void];

function List() {
  const query = useWorkers();
  const [period, setPeriod] = usePeriod();
  const traffic = useOverview(period);
  const [text, setText] = useState('');
  const [tag, setTag] = useState('');
  const [dialog, setDialog] = useState<'create' | 'subdomain' | 'sign-in' | null>(null);
  const all = query.data ?? [];
  const words = text.trim().toLowerCase();
  const tags = [...new Set(all.flatMap((w) => w.tags ?? []))].sort();
  const list = all.filter((w) => w.id.toLowerCase().includes(words) && (!tag || w.tags?.includes(tag)));
  const createButton = <Button kind="primary" onClick={() => setDialog('create')}><Plus size={15} /> Create Worker</Button>;

  return (
    <Page title="Workers" actions={all.length > 0 && <><Button onClick={() => setDialog('sign-in')}><Lock size={14} /> Sign-in for all</Button><Segmented label="Period" value={period} onChange={setPeriod} options={(Object.keys(PERIODS) as Period[]).map((id) => [id, PERIODS[id].label])} /></>}>
      {all.length > 0 && <StaleNote query={traffic} bare />}
      {all.length > 0 && <OverviewCards query={traffic} period={period} onChoose={() => setDialog('subdomain')} />}
      <Card
        title={<><h2>All Workers</h2>{all.length > 0 && <span className="count">{num(all.length)}</span>}</>}
        actions={all.length > 0 && <>{tags.length > 0 && <select aria-label="Tag" value={tag} onChange={(e) => setTag(e.target.value)}><option value="">All tags</option>{tags.map((t) => <option key={t}>{t}</option>)}</select>}<SearchBox value={text} onChange={setText} placeholder="Filter Workers" />{createButton}</>}
      >
        <Async query={query} rows={6} needs={NEEDS}>
          {() => !all.length ? <Empty title="No Workers yet" action={createButton}>Workers run your code on Cloudflare’s network. Start with a small one here, or deploy a project with Wrangler.</Empty> : !list.length ? <Empty title={words ? `Nothing matches “${text.trim()}”` : `No Worker has the tag ${tag}`} /> : (
            <><WorkerTable list={list} figures={traffic.data?.scripts} /><div className="table-foot"><span>Figures of the last {PERIODS[traffic.data?.period ?? period].label}. They are estimates, and the latest minutes can still be missing.</span></div></>
          )}
        </Async>
      </Card>
      {dialog === 'create' && <CreateWorker onClose={() => setDialog(null)} />}
      {dialog === 'subdomain' && <ChooseSubdomain onClose={() => setDialog(null)} />}
      {dialog === 'sign-in' && <AllWorkersSignIn count={all.length} onClose={() => setDialog(null)} />}
    </Page>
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

type Tab = 'metrics' | 'logs' | 'code' | 'deployments' | 'builds' | 'domains' | 'settings';

const TABS: [Tab, string][] = [['metrics', 'Metrics'], ['logs', 'Logs'], ['code', 'Code'], ['deployments', 'Deployments'], ['builds', 'Builds'], ['domains', 'Domains'], ['settings', 'Settings']];

function Worker({ name, tab }: { name: string; tab: string }) {
  const account = useAccount();
  const path = `/accounts/${account.id}/workers/scripts/${enc(name)}`;
  const [period, setPeriod] = usePeriod();
  const { state, host } = useAddress(name);
  const workers = useWorkers(), script = workers.data?.find((w) => w.id === name);
  const current = TABS.find(([id]) => id === tab)?.[0] ?? 'metrics';
  return (
    <Page
      title={name}
      back={{ label: 'Workers', onClick: () => go('workers') }}
      part={current === 'metrics' ? undefined : TABS.find(([id]) => id === current)![1]}
      actions={
        <>
          {current === 'metrics' && <Segmented label="Period" value={period} onChange={setPeriod} options={(Object.keys(PERIODS) as Period[]).map((id) => [id, PERIODS[id].label])} />}
          {state.data?.enabled && host && <Button title={host} onClick={() => open(host)}>Open <ArrowUpRight size={14} /></Button>}
        </>
      }
    >
      <Tabs value={current} onChange={(t) => go('workers', name, t)} tabs={TABS} />
      {current === 'metrics' && <Metrics name={name} period={period} />}
      {current === 'logs' && <WorkerLogs name={name} />}
      {current === 'code' && <WorkerEditor path={path} name={name} script={script} />}
      {current === 'deployments' && <Deployments path={path} name={name} tag={script?.tag} />}
      {current === 'builds' && (script?.tag ? <WorkerBuilds name={name} tag={script.tag} refresh={[...refreshAfterDeploy(account.id, name), ['worker-code', account.id, name]]} /> : <NotListed title="Builds from Git" list={workers} />)}
      {current === 'domains' && <WorkerDomains path={path} name={name} script={script} list={workers} />}
      {current === 'settings' && <WorkerSettings path={path} name={name} script={script} />}
    </Page>
  );
}

interface Quantiles {
  cpuTimeP50: number;
  cpuTimeP99: number;
}
interface FullSum {
  requests: number;
  errors: number;
  subrequests: number;
}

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

function Metrics({ name: worker, period }: { name: string; period: Period }) {
  const account = useAccount();
  const marks = useDeployed(worker);
  const query = useApi(['worker-metrics', account.id, worker, period], () => loadMetrics(account.id, worker, period), { keep: true });
  return (
    <Async query={query} bare needs="Account Analytics Read" rows={8}>
      {({ period, slots, buckets, cpu: quantiles, outcomes, before }) => {
        const { label, bucket } = PERIODS[period];
        const total = (f: (h: Hour) => number) => buckets.reduce((n, h) => n + f(h), 0);
        const requests = total((h) => h.requests), errors = total((h) => h.errors), subrequests = total((h) => h.subrequests);
        const name = (t: number) => (period === '30d' ? day(t) : period === '24h' ? clock(t) : `${weekday(t)} ${clock(t)}`);
        const points = buckets.map((h) => name(h.t));
        const hour = (t: number) => (period === '30d' ? `${day(t)}, ${new Date(t).toISOString().slice(11, 16)}` : name(t));
        const hourly = slots.map((h) => hour(h.t)), deployed = marks(buckets.map((h) => h.t));
        const compared = before && `Compared with the ${label} before`;
        return (
          <div className="stack">
            <div className="trends">
              <Trend title="Requests" icon={Activity} value={num(requests)} delta={change(requests, before?.sum.requests)} note={compared || (requests ? '' : 'Nothing ran in this period')} bars points={points} lines={[{ name: 'Requests', values: buckets.map((h) => h.requests), color: 'var(--series-1)' }]} />
              <Trend title="Error rate" icon={TriangleAlert} value={pct(share(errors, requests))} delta={before && requests ? `${pct(share(before.sum.errors, before.sum.requests))} before` : null} note={`${num(errors)} of ${plural(requests, 'request')} failed`} format={pct} points={points} marks={deployed} lines={[{ name: 'Failed', values: buckets.map((h) => share(h.errors, h.requests)), color: 'var(--series-2)' }]} />
              <Trend title="CPU time" icon={Cpu} value={cpu(quantiles?.cpuTimeP50)} delta={quantiles && change(quantiles.cpuTimeP50, before?.quantiles.cpuTimeP50)} note={quantiles ? `Median. The slowest 1% took ${cpu(quantiles.cpuTimeP99)} or more` : ''} format={cpu} points={hourly} lines={[{ name: 'Median', values: slots.map((h) => h.p50 ?? null), color: 'var(--series-1)' }, { name: 'Slowest 1%', values: slots.map((h) => h.p99 ?? null), color: 'var(--series-2)' }]} />
            </div>
            <MoreMetrics
              name={worker} period={period} hourly={hour}
              subrequests={<Trend title="Subrequests" icon={Share2} value={num(subrequests)} delta={change(subrequests, before?.sum.subrequests)} note="Requests that the Worker itself made" bars points={points} lines={[{ name: 'Subrequests', values: buckets.map((h) => h.subrequests), color: 'var(--series-2)' }]} />}
              outcomes={<BarList title="How requests ended" empty="Nothing ran in this period." items={outcomes.map((o) => ({ label: STATUS[o.dimensions.status] ?? o.dimensions.status, value: o.sum.requests })).sort((a, b) => b.value - a.value)} />}
            />
            <p className="small muted">{bucket === 24 ? 'Each bar is one day in UTC.' : `Each bar is ${bucket === 1 ? 'one hour' : `${bucket} hours`}, in your local time.`} Times and memory are shown per hour.{deployed.length > 0 && ' A dotted line is a new version.'}{period === '30d' && ' Cloudflare keeps these figures for about a month, so there is nothing to compare 30 days with.'} The latest minutes can still be missing.</p>
          </div>
        );
      }}
    </Async>
  );
}

/* ---------- Deployments ---------- */

function Deployments({ path, name, tag }: { path: string; name: string; tag?: string }) {
  const account = useAccount();
  const triggers = useTriggers(tag);
  const query = useApi(['worker-deployments', account.id, name], async () => (await get<{ deployments: Deployment[] }>(`${path}/deployments`, { per_page: 50 })).deployments);
  const rollback = useTraffic(path, name);
  return (
    <div className="stack">
      {(query.data || !query.error) && <Releases path={path} name={name} deployments={query.data} />}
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
      {tag && <Previews tag={tag} git={!!triggers.data?.length} />}
    </div>
  );
}

/* ---------- Settings ---------- */

function WorkerSettings({ path, name, script }: { path: string; name: string; script?: WorkerScript }) {
  const account = useAccount();
  const settings = useApi(['worker-settings', account.id, name], () => get<WorkerSettingsData>(`${path}/settings`));
  const live = useApi(['worker-live', account.id, name], () => checkLive(path));
  const logs = useKeepLogs(name);
  const [dialog, setDialog] = useState<{ kind: 'variable' | 'binding'; old?: Binding } | { kind: 'secret'; name?: string } | { kind: 'env' } | null>(null);
  const close = () => setDialog(null);

  const removeSecret = useAction((secret: string) => call({ method: 'DELETE', path: `${path}/secrets/${enc(secret)}`, query: { url_encoded: true } }), { success: 'Secret deleted', refresh: refreshAfterDeploy(account.id, name), needs: NEEDS });
  const remove = useAction(() => call({ method: 'DELETE', path }), { success: `${name} deleted`, refresh: [['workers', account.id]], needs: NEEDS, onDone: () => leave(['workers', name], 'workers') });

  const change = useSettingsChange(path, name, { inline: true, onDone: close }), dropping = useSettingsChange(path, name);
  const keep = (save: Binding, old?: Binding) => change.mutate({ save: [save], old: old && [old], message: `${old ? 'Change' : 'Add'} ${save.name}`, done: `${save.name} saved` });

  /** A new form does not start with the problem of the last one. */
  const show = (next: typeof dialog) => {
    if (!change.isPending) change.reset();
    setDialog(next);
  };

  const bindings = settings.data?.bindings ?? [];
  const variables = bindings.filter(isVariable);
  const others = bindings.filter((b) => !isVariable(b));
  const locked = live.error ? `Slopflare could not check which version is live, so variables, bindings and the runtime are read-only for now. Cloudflare answered: ${live.error.message}`
    : live.data ? `${live.data} Changing variables, bindings or the runtime starts from the newest version and would put it live, so they are read-only for now. Deploy or roll back to change them.` : null;
  const editable = !!settings.data && live.data === null && !live.error;
  const drop = async (b: Binding, what: string) => {
    if (await ask({ title: `Delete ${b.name}?`, body: `Code that reads env.${b.name} may fail. ${what}`, action: b.type === 'plain_text' || b.type === 'json' ? 'Delete variable' : 'Delete binding' })) dropping.mutate({ remove: b.name, old: [b], message: `Delete ${b.name}`, done: `${b.name} deleted` });
  };

  return (
    <div className="stack">
      {locked && <div className="note-box"><Info size={15} /><div>{locked}</div></div>}

      <Card title="Variables and secrets" actions={<><Button disabled={!editable} onClick={() => show({ kind: 'env' })}>Paste .env</Button><Button disabled={!editable} onClick={() => show({ kind: 'variable' })}><Plus size={14} /> Add variable</Button><Button disabled={!settings.data} onClick={() => show({ kind: 'secret' })}><Lock size={13} /> Add secret</Button></>}>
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
                            {b.type === 'secret_text' && <Button aria-label={`Replace the value of ${b.name}`} onClick={() => show({ kind: 'secret', name: b.name })}>Replace value</Button>}{' '}
                            <IconButton label={`Delete ${b.name}`} danger disabled={removeSecret.isPending} onClick={async () => {
                              if (await ask({ title: `Delete ${b.name}?`, body: 'Cloudflare cannot show or restore the value afterwards. Code that reads this secret may fail.', action: 'Delete secret' })) removeSecret.mutate(b.name);
                            }}><Trash2 size={14} /></IconButton>
                          </>
                        ) : (
                          <>
                            <IconButton label={`Edit ${b.name}`} disabled={!editable} onClick={() => show({ kind: 'variable', old: b })}><Pencil size={14} /></IconButton>
                            <IconButton label={`Delete ${b.name}`} danger disabled={!editable || dropping.isPending} onClick={() => drop(b, 'This deploys the Worker again.')}><Trash2 size={14} /></IconButton>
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

      <Card title="Bindings" actions={<Button disabled={!editable} onClick={() => show({ kind: 'binding' })}><Plus size={14} /> Add binding</Button>}>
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
                        {canEdit(b) && <IconButton label={`Edit ${b.name}`} disabled={!editable} onClick={() => show({ kind: 'binding', old: b })}><Pencil size={14} /></IconButton>}
                        <IconButton label={`Delete ${b.name}`} danger disabled={!editable || dropping.isPending} onClick={() => drop(b, 'What it points to is not deleted. This deploys the Worker again.')}><Trash2 size={14} /></IconButton>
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
        <RuntimeCard path={path} name={name} settings={settings.data} failed={!!settings.error} editable={editable} />
        <div className="stack">
          <CronCard name={name} path={path} />
          <Card title="Logs">
            <div className="setting">
              <div className="grow"><h3>Keep logs</h3><p>Cloudflare stores what the Worker logs, so that you can search it under Logs for up to 7 days</p>{logs.query.error && <p className="wk-bad">{logs.query.error.message}</p>}</div>
              <Switch label="Keep logs" checked={logs.on} disabled={!logs.query.data || logs.change.isPending} onChange={(on) => logs.change.mutate(on)} />
            </div>
            <RecordingSetting name={name} fromWrangler={script?.last_deployed_from === 'wrangler'} />
          </Card>
        </div>
      </div>

      <Card>
        <div className="setting">
          <div><h3>Delete this Worker</h3><p>It stops running at once, and its versions, secrets and Durable Objects are deleted</p></div>
          <Button kind="danger" busy={remove.isPending} onClick={async () => {
            if (await ask({ title: `Delete ${name}?`, body: 'The Worker stops running at once. Its versions and secrets are deleted, and so is all data in Durable Objects that it defines. This cannot be undone.', action: 'Delete Worker', typeToConfirm: name })) remove.mutate();
          }}><Trash2 size={14} /> Delete Worker</Button>
        </div>
      </Card>

      {dialog?.kind === 'variable' && <VariableDialog old={dialog.old} taken={bindings.map((b) => b.name)} busy={change.isPending} error={change.error} attempt={change.submittedAt} onClose={close} onSave={(save) => keep(save, dialog.old)} />}
      {dialog?.kind === 'binding' && <BindingDialog old={dialog.old} self={name} kinds={WORKER_KINDS} taken={bindings.map((b) => b.name)} busy={change.isPending} error={change.error} attempt={change.submittedAt} onClose={close} onSave={(save) => keep(save, dialog.old)} />}
      {dialog?.kind === 'env' && <EnvDialog path={path} name={name} bindings={bindings} onClose={close} />}
      {dialog?.kind === 'secret' && <SecretDialog path={path} name={name} secret={dialog.name} taken={dialog.name ? [] : bindings.map((b) => b.name)} onClose={close} />}
    </div>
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
    if (!secret && (await get<WorkerSettingsData>(`${path}/settings`)).bindings?.some((b) => b.name === key)) throw new Error(`${key} already exists, so nothing was saved.`);
    await call({ method: 'PUT', path: `${path}/secrets`, body: { name: key, text: value, type: 'secret_text' } });
  }, { success: 'Secret saved', refresh: refresh ?? refreshAfterDeploy(account.id, name), needs: NEEDS, inline: true, onDone: onClose });
  const busy = save.isPending;
  return (
    <Dialog title={secret ? `Replace ${secret}` : 'Add secret'} stay={busy} onClose={() => { if (!busy) onClose(); }} onSubmit={() => ok && save.mutate()} footer={<><Button disabled={busy} onClick={onClose}>Cancel</Button><Button type="submit" kind="primary" busy={busy} disabled={!ok}>Save secret</Button></>}>
      {!secret && <Field label="Name" hint={nameHint(key, taken)}><input className="mono" value={key} placeholder="API_KEY" spellCheck={false} onChange={(e) => setKey(e.target.value.trim())} /></Field>}
      <Field label="Value" hint={`${REDEPLOYS} The value cannot be viewed afterwards.`}><textarea rows={3} value={text} spellCheck={false} onChange={(e) => setText(e.target.value)} /></Field>
      <FormError error={save.error} attempt={save.submittedAt} />
    </Dialog>
  );
}

interface EditProps {
  old?: Binding;
  taken: string[];
  busy: boolean;
  onClose: () => void;
  onSave: (binding: Binding) => void;
  error?: Error | null;
  attempt?: number;
}

export function VariableDialog({ old, taken, busy, onClose, onSave, error, attempt }: EditProps) {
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
      <FormError error={error} attempt={attempt} />
    </Dialog>
  );
}
