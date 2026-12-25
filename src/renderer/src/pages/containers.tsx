import { ArrowUpRight, Info, Pencil, Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { SECTIONS } from '../data/resources';
import { useAccount } from '../lib/account';
import { bridge, call, enc, explain, get, getAll, useAction, useApi } from '../lib/api';
import { CONTAINER_HEALTH, containerPatch, hasLogShare, INSTANCE_STATE, logsPatch, mebibytes, REGISTRIES, registryProblem, registrySecret, roomOf, runningIn, SECRET_NAME, sizeText, stopText, type RegistryKind } from '../lib/compute';
import { ago, bytes, dateTime, num } from '../lib/format';
import { leave } from '../lib/leave';
import type { Row } from '../lib/resource';
import { go } from '../lib/route';
import { Figures, RangePicker, Tile, useRange } from '../ui/figures';
import { ask, Async, Badge, Button, Card, CopyButton, Dialog, Empty, Field, FormError, Page, Segmented, Switch, Tabs } from '../ui/kit';
import { useResource } from '../ui/resource';
import { DetailsDialog } from './compute-forms';
import { OpenInCloudflare, usePolling } from './compute-parts';
import { ContainerLogs } from './container-logs';
import { ContainerMetrics } from './container-metrics';
import type { ItemProps } from './registry';

const NEEDS = 'Workers Containers';
const containers = SECTIONS.containers[0];
const DOCS = 'https://developers.cloudflare.com/containers/';
const short = (image?: string) => image?.split('/').slice(-1)[0] ?? '';
const plural = (n: number, noun: string) => `${num(n)} ${noun}${n === 1 ? '' : 's'}`;

/* ---------- Above the list ---------- */

interface Usage {
  usage: { instances: number; vcpus: number; memory_mib: number; disk_mb: number };
  maximum: { vcpus: number; memory_mib: number; disk_mb: number };
  /** Percentages. One is left out when its limit is zero. */
  utilization: { vcpus?: number; memory_mib?: number; disk_mb?: number };
}

export function ContainerUsage() {
  const account = useAccount();
  const query = useApi(['container-usage', account.id], () => get<Usage>(`/accounts/${account.id}/containers/usage`));
  const share = (percent?: number) => (percent === undefined ? '' : `, ${num(percent)}%`);
  return (
    <>
      <div className="note-box"><Info size={16} /><div>New containers are made with Wrangler, which builds the image and uploads it. Here you can see how they do, change their limits and delete them. <button className="link go" onClick={() => bridge.openExternal(DOCS)}>How to make one <ArrowUpRight size={12} /></button></div></div>
      <Figures query={query} what="how much your containers use" needs={NEEDS}>
        {({ usage, maximum, utilization }) => (
          <div className="tiles">
            <Tile label="Instances now" value={num(usage.instances)} note="In all containers" />
            <Tile label="vCPU in use" value={num(usage.vcpus)} note={`of ${num(maximum.vcpus)} in your account${share(utilization.vcpus)}`} />
            <Tile label="Memory in use" value={mebibytes(usage.memory_mib)} note={`of ${mebibytes(maximum.memory_mib)}${share(utilization.memory_mib)}`} />
            <Tile label="Disk in use" value={bytes(usage.disk_mb * 1e6)} note={`of ${bytes(maximum.disk_mb * 1e6)}${share(utilization.disk_mb)}`} />
          </div>
        )}
      </Figures>
    </>
  );
}

/* ---------- One container ---------- */

const EVENTS: Record<string, string> = { ImagePullError: 'The image could not be loaded', VMFailedToStart: 'The instance could not start', VMFailed: 'The instance failed', RuntimeStartFailed: 'The program could not start', NetworkingIPAssignmentFailed: 'The network could not be set up' };

type Tab = 'metrics' | 'instances' | 'logs' | 'versions' | 'settings';
const TABS: [Tab, string][] = [['metrics', 'Metrics'], ['instances', 'Instances'], ['logs', 'Logs'], ['versions', 'Versions'], ['settings', 'Settings']];

export function ContainerPage({ id, tab: at, sub }: ItemProps) {
  const account = useAccount();
  const [range, setRange] = useRange('containers');
  const { query, key, reload } = useResource(containers);
  const [dialog, setDialog] = useState<'limits' | 'details' | null>(null);
  const open = (...to: string[]) => go('containers', containers.id, id, ...to);
  const row = query.data?.rows.find((r) => r.id === id);
  const path = `/accounts/${account.id}/containers/applications/${enc(id)}`;
  const own = row?.scheduling_policy === 'durable_object';
  usePolling(`container/${id}`, !!row && (!!row.active_rollout_id || row.health?.summary === 'pending'), 10_000, query.refetch);

  const load = async () => {
    const now = (await reload()).rows.find((r) => r.id === id);
    if (!now) throw new Error('This container no longer exists. It may have been deleted elsewhere.');
    return now;
  };
  const logs = useAction(async (enabled: boolean) => {
    const now = await load();
    if (!enabled && hasLogShare(now) && !hasLogShare(row)) throw new Error('This container was changed elsewhere. Look at it again, and then try once more.');
    await call({ method: 'PATCH', path, body: logsPatch(now, enabled) });
  }, { success: 'Saved', refresh: [key], needs: NEEDS });
  const keepLogs = async (on: boolean) => {
    if (on || !hasLogShare(row) || (await ask({ title: `Stop keeping logs of ${row!.name}?`, body: 'Only a share of its instances writes logs now. This setting is lost when you turn logs off. If you turn them on again later, all instances write logs, which can cost more, until you set the share again with Wrangler.', action: 'Turn off logs' }))) logs.mutate(on);
  };
  const remove = useAction(() => call({ method: 'DELETE', path }), { success: 'Container deleted', refresh: [key], needs: NEEDS, onDone: () => leave(['containers', containers.id, id], 'containers') });
  const running = runningIn(row ?? {});
  const logsOn = row?.observability?.logs?.enabled ?? row?.configuration?.observability?.logs?.enabled ?? false;
  const errors: Row[] = row?.health?.errors ?? [];
  // The Worker decides which version its own containers run.
  const tabs = own ? TABS.filter(([t]) => t !== 'versions') : TABS, tab = tabs.find(([t]) => t === at)?.[0] ?? 'metrics', space = object(row);

  if (sub && row) return <InstancePage key={sub} id={sub} row={row} path={path} />;
  return (
    <Page title={row?.name ?? '\u00a0'} back={{ label: containers.title, onClick: () => go('containers') }} part={TABS.find(([t]) => t === at)?.[1]} sub={row?.configuration?.image && <span className="break">{row.configuration.image}</span>} actions={<>{tab === 'metrics' && <RangePicker value={range} onChange={setRange} />}{tab === 'settings' && row && <Button onClick={() => setDialog('details')}><Info size={14} /> Details</Button>}<OpenInCloudflare path="workers/containers" /></>}>
      <Tabs value={tab} onChange={(t) => open(t)} tabs={tabs} />
      <Async query={query} bare needs={NEEDS}>
        {() => !row ? <Card><Empty title="This container no longer exists">It may have been deleted since the list was loaded.</Empty></Card> : tab === 'instances' ? <Instances path={path} onOpen={(instance) => open('instances', instance)} />
          : tab === 'logs' ? <ContainerLogs id={id} name={row.name} on={logsOn} keep={<Button kind="primary" busy={logs.isPending} onClick={() => keepLogs(true)}>Keep logs</Button>} />
          : tab === 'versions' ? <Versions path={path} rollout={row.active_rollout_id} />
          : tab === 'metrics' ? (
          <div className="stack">
            <div className="tiles">
              <Tile label="Health" value={CONTAINER_HEALTH[row.health?.summary] ?? 'Not known'} note={HEALTH_NOTE[row.health?.summary]} />
              <Tile label="Running" value={num(running)} note={own ? 'Your Worker starts and stops them' : row.max_instances === undefined ? undefined : `of at most ${num(row.max_instances)}`} />
              <Tile label="Size of an instance" value={row.configuration?.instance_type ?? 'Own size'} note={sizeText(row.configuration)} />
              <Tile label="Version" value={row.version ?? '–'} note={row.active_rollout_id ? 'A new version is being rolled out' : `Changed ${ago(row.updated_at)}`} />
            </div>
            {errors.length > 0 && (
              <Card title={<><h2>Recent problems</h2><span className="count">{num(errors.length)}</span></>}>
                <ul className="cx-problems">
                  {errors.slice(0, 10).map(({ instance_id, event }, i) => (
                    <li key={event?.id ?? i}><b>{EVENTS[event?.name] ?? String(event?.name ?? 'Problem').replace(/([a-z])([A-Z])/g, '$1 $2')}</b> <span className="small faint" title={dateTime(event?.time)}>{ago(event?.time)}</span><p className="break">{event?.message}</p><p className="small faint mono break">{instance_id}</p></li>
                  ))}
                </ul>
              </Card>
            )}
            <ContainerMetrics id={id} range={range} room={roomOf(row.configuration)} size={sizeText(row.configuration)} onInstance={(instance) => open('instances', instance)} />
          </div>
        ) : (
          <div className="stack">
            <Card title="Settings" actions={!own && <Button onClick={() => setDialog('limits')}><Pencil size={14} /> Edit limits</Button>}>
              {!own && <div className="setting"><div className="grow"><h3>Instances at most</h3><p>Cloudflare starts no more than this at the same time</p></div><b>{num(row.max_instances)}</b></div>}
              {!own && <div className="setting"><div className="grow"><h3>Time for a clean end</h3><p>How long a busy instance may go on when a new version is rolled out</p></div><b>{row.rollout_active_grace_period ? plural(row.rollout_active_grace_period, 'second') : 'None'}</b></div>}
              <div className="setting"><div className="grow"><h3>Keep logs</h3><p>Cloudflare stores what the container writes to its output</p></div><Switch label="Keep logs" checked={logsOn} disabled={logs.isPending} onChange={keepLogs} /></div>
              <div className="setting"><div className="grow"><h3>Image, size and variables</h3><p>These are part of a version. Change them in your project and deploy it with Wrangler</p></div></div>
              {space && <div className="setting"><div className="grow"><h3>Durable Object</h3><p>Each instance belongs to one object of a class, which starts it and talks to it</p></div><Button onClick={() => go('durable-objects', 'durable-objects', space)}>Show the class</Button></div>}
              <div className="setting"><div className="grow"><h3>Delete this container</h3><p>All of its instances stop. The image and the Worker stay</p></div><Button kind="danger" busy={remove.isPending} onClick={async () => {
                if (await ask({ title: `Delete ${row.name}?`, body: `${running ? `${plural(running, 'running instance')} stop${running === 1 ? 's' : ''}, and ` : ''}Workers that call this container fail. The image and the Worker stay. This cannot be undone.`.replace(/^./, (c) => c.toUpperCase()), action: 'Delete container', typeToConfirm: row.name.length <= 40 ? row.name : 'delete' })) remove.mutate();
              }}><Trash2 size={14} /> Delete container</Button></div>
            </Card>
          </div>
        )}
      </Async>
      {dialog === 'limits' && row && <LimitsDialog row={row} running={running} path={path} load={load} refresh={key} onClose={() => setDialog(null)} />}
      {dialog === 'details' && row && <DetailsDialog title={row.name} value={row} note="The values of environment variables are left out, because they are often passwords." onClose={() => setDialog(null)} />}
    </Page>
  );
}

const HEALTH_NOTE: Record<string, string> = { healthy: 'The instances that were checked run well', degraded: 'Some of the checked instances have problems', unhealthy: 'The checked instances have problems', pending: 'No instance of this version has run yet' };

/** The class whose objects start the instances. */
const object = (row?: Row) => row?.durable_objects?.namespace_id as string | undefined;

/** One instance: what it does now, and what it used. */
function InstancePage({ id, row, path }: { id: string; row: Row; path: string }) {
  const [range, setRange] = useRange('containers'), space = object(row);
  const query = useApi(['container-instance', path, id], () => get<Row>(`${path}/instances/${enc(id)}`)), now = query.data, size = now?.configuration;
  return (
    <Page
      above="Instance" title={now?.name || <span className="cx-id">{id}</span>} name={now?.name || id} back={{ label: row.name, onClick: () => go('containers', containers.id, row.id, 'instances') }}
      sub={<span className="row" style={{ gap: 2 }}><span className="mono cell" title={id}>{id}</span> <CopyButton text={id} label="Copy ID" /></span>}
      actions={<><RangePicker value={range} onChange={setRange} />{space && <Button onClick={() => go('durable-objects', 'durable-objects', space, 'metrics', id)}>Show its object</Button>}</>}
    >
      <Figures query={query} what="what this instance does now" needs={NEEDS}>
        {(now) => (
          <div className="tiles">
            <Tile label="State" value={INSTANCE_STATE[now.status?.state] ?? now.status?.state ?? '–'} note={now.status?.updated_at && `Since ${ago(now.status.updated_at)}`} />
            <Tile label="Place" value={now.location?.name ?? '–'} note={now.location?.region} />
            <Tile label="Started" value={ago(now.started_at)} note={now.started_at ? dateTime(now.started_at) : 'It does not run now'} />
            <Tile label="Last stop" value={ago(now.last_termination?.stopped_at)} note={now.last_termination ? stopText(now.last_termination) : 'It never stopped, or that was long ago'} />
          </div>
        )}
      </Figures>
      <ContainerMetrics id={row.id} instance={id} range={range} room={size ? { memory: size.memory * 2 ** 20, disk: size.disk * 1e6 } : roomOf(row.configuration)} size={sizeText(row.configuration)} />
    </Page>
  );
}

function LimitsDialog({ row: given, running, path, load, refresh, onClose }: { row: Row; running: number; path: string; load: () => Promise<Row>; refresh: unknown[]; onClose: () => void }) {
  // As it was when this opened. The page loads it again meanwhile, and the entered values belong to the old limits.
  const [row] = useState(given);
  const [max, setMax] = useState(String(row.max_instances ?? ''));
  const [grace, setGrace] = useState(String(row.rollout_active_grace_period ?? 0));
  const [problem, setProblem] = useState({ text: '', attempt: 0 });
  const fail = (text: string) => setProblem((old) => ({ text, attempt: old.attempt + 1 }));
  const save = useAction(async (body: Row) => {
    const now = await load();
    if (Object.keys(body).some((name) => now[name] !== row[name])) throw new Error('These limits were changed elsewhere after you opened this window. Close it and open it again.');
    await call({ method: 'PATCH', path, body });
  }, { success: 'Changes saved', refresh: [refresh], needs: NEEDS, inline: true, onDone: onClose });
  const submit = async () => {
    let body: Row;
    try {
      body = containerPatch(row, { max, grace });
    } catch (e) {
      return fail((e as Error).message);
    }
    if (!Object.keys(body).length) return onClose();
    setProblem((old) => ({ ...old, text: '' }));
    const { max_instances } = body;
    if (max_instances !== undefined && max_instances < running && !(await ask({ title: `Allow only ${plural(max_instances, 'instance')}?`, body: `${plural(running, 'instance')} run${running === 1 ? 's' : ''} now, so Cloudflare may stop some of them. Requests may fail while no instance is free.`, action: 'Save limits' }))) return;
    save.mutate(body, { onError: (e) => fail(e.message) });
  };
  return (
    <Dialog title="Edit limits" stay={save.isPending} onClose={() => { if (!save.isPending) onClose(); }} onSubmit={submit} footer={<><Button disabled={save.isPending} onClick={onClose}>Cancel</Button><Button type="submit" kind="primary" busy={save.isPending}>Save limits</Button></>}>
      <Field label="Instances at most" hint="You pay for the time that instances run, so a higher limit can cost more."><input inputMode="numeric" value={max} onChange={(e) => setMax(e.target.value)} /></Field>
      <Field label="Time for a clean end, in seconds" hint="With 0, a busy instance is stopped as soon as a new version replaces it. At most 604,800, which is one week."><input inputMode="numeric" value={grace} onChange={(e) => setGrace(e.target.value)} /></Field>
      <FormError error={problem.text} attempt={problem.attempt} />
    </Dialog>
  );
}

const PER_PAGE = 100;

function Instances({ path, onOpen }: { path: string; onOpen: (id: string) => void }) {
  const [state, setState] = useState<'active' | 'not-active'>('active');
  const [pages, setPages] = useState(1);
  const query = useApi(['container-instances', path, state, pages], async () => {
    const rows: Row[] = [];
    let token: string | undefined;
    for (let page = 0; page < pages; page++) {
      const res = await call<Row[]>({ path: `${path}/instances-v2`, query: { state, per_page: PER_PAGE, page_token: token } });
      rows.push(...(res.result ?? []));
      token = (res.resultInfo as { next_page_token?: string } | undefined)?.next_page_token || undefined;
      if (!token) break;
    }
    return { rows, more: !!token };
  }, { keep: true });
  return (
    <Card title={<><h2>Instances</h2>{!!query.data?.rows.length && <span className="count">{num(query.data.rows.length)}{query.data.more && '+'}</span>}</>} actions={<Segmented label="Which instances" value={state} onChange={(s) => { setState(s); setPages(1); }} options={[['active', 'Running'], ['not-active', 'Stopped']]} />}>
      <Async query={query} needs={NEEDS}>
        {({ rows, more }) => !rows.length ? <Empty title={state === 'active' ? 'Nothing is running' : 'No stopped instances'}>{state === 'active' ? 'A Worker starts an instance when it needs one.' : 'Instances that stopped or failed are listed here for a while.'}</Empty> : (
          <>
            <div className="table-wrap">
              <table>
                <thead><tr><th>Instance</th><th>State</th><th>Place</th><th>Started</th><th>Resources</th><th>Last stop</th></tr></thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.id}>
                      <td className="mono"><div className="cell" title={r.name ? `${r.name}\n${r.id}` : r.id}><button type="button" className="link" onClick={() => onOpen(r.id)}>{r.name || r.id}</button></div><div className="small faint cell" title={r.image}>{short(r.image)}</div></td>
                      <td title={dateTime(r.status?.updated_at)}><Badge status={r.status?.state === 'provisioning' ? 'pending' : r.status?.state === 'stopped' ? 'inactive' : r.status?.state ?? 'unknown'} label={INSTANCE_STATE[r.status?.state] ?? r.status?.state} /></td>
                      <td>{r.location ? <>{r.location.name} <span className="faint">{r.location.region}</span></> : <span className="faint">–</span>}</td>
                      <td title={dateTime(r.started_at)}>{ago(r.started_at)}</td>
                      <td>{r.configuration ? <><div>{r.configuration.vcpu} vCPU</div><div className="small faint">{mebibytes(r.configuration.memory)}, {bytes(r.configuration.disk * 1e6)}</div></> : <span className="faint">–</span>}</td>
                      <td>{r.last_termination ? <div title={dateTime(r.last_termination.stopped_at)}>{ago(r.last_termination.stopped_at)}<div className="small faint">{stopText(r.last_termination)}</div></div> : <span className="faint">–</span>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {more && <div className="table-foot"><span>There are more instances.</span><Button busy={query.isFetching} onClick={() => setPages(pages + 1)}>Show more</Button></div>}
          </>
        )}
      </Async>
    </Card>
  );
}

interface Version {
  version: number;
  percentage: number;
  configuration?: Row;
}

function Versions({ path, rollout }: { path: string; rollout?: string }) {
  const [all, setAll] = useState(false);
  const query = useApi(['container-versions', path], async () => {
    const list = (await get<Version[] | null>(`${path}/versions`)) ?? [];
    // Their values are often passwords, and nothing here shows them.
    return list.map(({ configuration, ...v }) => ({ ...v, image: configuration?.image as string | undefined, size: configuration?.instance_type as string | undefined, detail: sizeText(configuration) })).sort((a, b) => b.version - a.version);
  });
  usePolling(`versions/${path}`, !!rollout, 10_000, query.refetch);
  return (
    <Card title={<><h2>Versions</h2>{rollout && <Badge status="pending" label="Rolling out" />}</>}>
      <Async query={query} needs={NEEDS}>
        {(list) => !list.length ? <Empty title="No versions">Every deploy with Wrangler that changes the container makes a version.</Empty> : (
          <>
            <div className="table-wrap">
              <table>
                <thead><tr><th>Version</th><th>Image</th><th>Size</th><th className="num">Share of the instances</th></tr></thead>
                <tbody>
                  {list.slice(0, all ? undefined : 5).map((v) => (
                    <tr key={v.version}>
                      <td>{v.version}</td>
                      <td className="mono"><div className="cell main" title={v.image}>{v.image ?? '–'}</div></td>
                      <td title={v.detail}>{v.size ?? '–'}</td>
                      <td className="num">{v.percentage}%</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {list.length > 5 && !all && <div className="table-foot"><span>Showing the newest 5 of {num(list.length)}.</span><Button onClick={() => setAll(true)}>Show all</Button></div>}
          </>
        )}
      </Async>
    </Card>
  );
}

/* ---------- Image registries ---------- */

interface Secret {
  id: string;
  name: string;
  store_id: string;
  /** Null when the secret takes the ones of its store. */
  scopes: string[] | null;
  status: string;
}

export function AddRegistry() {
  const [open, setOpen] = useState(false);
  return <><Button kind="primary" onClick={() => setOpen(true)}><Plus size={15} /> Add registry</Button>{open && <RegistryDialog onClose={() => setOpen(false)} />}</>;
}

const NEW = 'new';

function RegistryDialog({ onClose }: { onClose: () => void }) {
  const account = useAccount();
  const base = `/accounts/${account.id}`;
  const [kind, setKind] = useState<RegistryKind>('DockerHub');
  const [host, setHost] = useState('');
  const [user, setUser] = useState('');
  const [picked, setPicked] = useState(NEW);
  const [store, setStore] = useState('');
  const [name, setName] = useState('');
  const [value, setValue] = useState('');
  const [problem, setProblem] = useState({ text: '', attempt: 0 });
  const fail = (text: string) => setProblem((old) => ({ text, attempt: old.attempt + 1 }));
  const words = REGISTRIES[kind], domain = words.domain || host;

  const loadSecrets = async () => {
    const stores = await getAll<{ id: string; name: string }>(`${base}/secrets_store/stores`, {}, 100);
    const secrets = (await Promise.all(stores.map((s) => getAll<Secret>(`${base}/secrets_store/stores/${enc(s.id)}/secrets`, {}, 100).then((all) => all.map((x) => ({ ...x, store_id: s.id, store: s.name })))))).flat();
    return { stores, secrets };
  };
  const choices = useApi(['registry-secrets', account.id], loadSecrets);
  const usable = choices.data?.secrets.filter((s) => s.status !== 'deleted' && (s.scopes === null || s.scopes.includes('containers'))) ?? [];
  const storeId = store || choices.data?.stores[0]?.id || '';

  const save = useAction(async () => {
    const list = await get<{ domain: string }[] | null>(`${base}/containers/registries`);
    if (list?.some((r) => r.domain === domain)) throw new Error(`${domain} is already in the list. Remove it first to use other credentials.`);
    let secret = usable.find((s) => s.id === picked);
    if (!secret) {
      const secrets = `${base}/secrets_store/stores/${enc(storeId)}/secrets`;
      // The Secrets Store has a permission of its own.
      const refused = (e: unknown): never => { throw new Error(explain(e, 'Secrets Store'), { cause: e }); };
      const now = await getAll<Secret>(secrets, {}, 100).catch(refused);
      if (now.some((s) => s.name === name)) throw new Error(`The Secrets Store already has a secret called ${name}. Choose another name, or choose that secret above.`);
      await call({ method: 'POST', path: secrets, body: [{ name, value: registrySecret(kind, value, user), scopes: ['containers'], comment: `For images from ${domain}` }] }).catch(refused);
      secret = { id: '', name, store_id: storeId, scopes: ['containers'], status: 'active', store: '' };
    }
    const auth = { public_credential: user, private_credential: { store_id: secret.store_id, secret_name: secret.name } };
    try {
      await call({ method: 'POST', path: `${base}/containers/registries`, body: { domain, kind, auth } });
    } catch (e) {
      if (picked === NEW) {
        // The next attempt uses the saved secret.
        const saved = (await choices.refetch()).data?.secrets.find((s) => s.name === name && s.store_id === storeId);
        if (saved) setPicked(saved.id);
      }
      throw e;
    }
  }, { success: 'Registry added', refresh: [['resource', `${base}/containers/registries`], ['resource', `${base}/secrets_store/stores/${enc(storeId)}/secrets`]], needs: NEEDS, inline: true, onDone: onClose });

  const submit = () => {
    const missing = registryProblem(kind, domain, user) ?? (picked !== NEW ? null : !storeId ? 'You have no Secrets Store yet. Create one under Storage first.' : !SECRET_NAME.test(name) ? 'The name of the secret can have letters, numbers, dashes and underscores.' : !value.trim() ? `${words.secret} is required.` : null);
    if (missing) return fail(missing);
    try {
      if (picked === NEW) registrySecret(kind, value, user);
    } catch (e) {
      return fail((e as Error).message);
    }
    save.mutate(undefined, { onError: (e) => fail(e.message) });
  };

  return (
    <Dialog title="Add registry" stay={save.isPending} onClose={() => { if (!save.isPending) onClose(); }} onSubmit={submit} footer={<><Button disabled={save.isPending} onClick={onClose}>Cancel</Button><Button type="submit" kind="primary" busy={save.isPending} disabled={!choices.data}>Add registry</Button></>}>
      <p className="muted">Containers can then load private images from it. Public images of Docker Hub need no setup.</p>
      <Field label="Provider"><select value={kind} onChange={(e) => { setKind(e.target.value as RegistryKind); setHost(''); }}>{Object.entries(REGISTRIES).map(([id, r]) => <option key={id} value={id}>{r.label}</option>)}</select></Field>
      {!words.domain && <Field label="Address" hint="Without https:// and without the name of an image"><input className="mono" value={host} placeholder={kind === 'ECR' ? '123456789012.dkr.ecr.us-east-1.amazonaws.com' : 'europe-docker.pkg.dev'} spellCheck={false} onChange={(e) => setHost(e.target.value.trim())} /></Field>}
      <Field label={words.user}><input value={user} autoComplete="off" spellCheck={false} onChange={(e) => setUser(e.target.value.trim())} /></Field>
      {choices.error ? <FormError error={`The Secrets Store could not be loaded, and the password has to be saved there. ${explain(choices.error, 'Secrets Store')}`} /> : (
        <>
          <Field label={words.secret} hint={picked === NEW ? undefined : 'Only secrets that containers may use are listed.'}>
            <select value={picked} disabled={!choices.data} onChange={(e) => setPicked(e.target.value)}>
              <option value={NEW}>{choices.data ? 'Save a new secret' : 'Loading'}</option>
              {usable.map((s) => <option key={s.id} value={s.id}>{s.name}{choices.data!.stores.length > 1 ? `, in ${s.store}` : ''}</option>)}
            </select>
          </Field>
          {picked === NEW && (
            <>
              {(choices.data?.stores.length ?? 0) > 1 && <Field label="Save it in"><select value={storeId} onChange={(e) => setStore(e.target.value)}>{choices.data!.stores.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></Field>}
              <Field label="Name of the secret"><input className="mono" value={name} placeholder="REGISTRY_PASSWORD" spellCheck={false} onChange={(e) => setName(e.target.value.trim())} /></Field>
              <Field label="Value" hint={`${words.hint} It is encrypted in your Secrets Store and cannot be viewed afterwards.`}>{kind === 'GAR' ? <textarea rows={4} className="mono" value={value} spellCheck={false} onChange={(e) => setValue(e.target.value)} /> : <input type="password" autoComplete="off" value={value} onChange={(e) => setValue(e.target.value)} />}</Field>
            </>
          )}
        </>
      )}
      <FormError error={problem.text} attempt={problem.attempt} />
    </Dialog>
  );
}
