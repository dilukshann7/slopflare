import { useQueryClient } from '@tanstack/react-query';
import { Activity, Cable, Copy, ExternalLink, Eye, EyeOff, Globe, Info, LoaderCircle, Network, Pencil, Plus, Server, SlidersHorizontal, Trash2, Unplug } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useAccount, useZones } from '../lib/account';
import { bridge, call, CfError, copy, enc, explain, get, getAll, useAction, useApi } from '../lib/api';
import { patch } from '../lib/careful';
import { ago, dash, dateTime, num } from '../lib/format';
import { leave } from '../lib/leave';
import { changed, toAccess, toOriginForm, type Request } from '../lib/origin';
import { usePins } from '../lib/pins';
import type { RangeId } from '../lib/ranges';
import { go } from '../lib/route';
import { permissionName } from '../lib/token';
import { addRule, changeDefaults, changeFallback, changeRule, ConfigChanged, FALLBACK, formHostname, formProblem, hiddenBy, hiddenOptions, isAnyHost, isDeep, isLocal, isTls, isWeb, moveUp, newSecret, orphan, planRecord, platform, readService, recordFor, removeRule, RuleGone, runCommand, same, serviceProblem, SERVICES, split, targetOf, toForm, toRule, writeService, zoneFor, type Connector, type DnsEntry, type DnsPlan, type HostForm, type Rule, type ServiceType, type System, type TunnelConfig, type TunnelInfo } from '../lib/tunnel';
import type { Zone } from '../lib/types';
import { useWantedRow } from '../lib/wanted';
import { RangePicker, useRange } from '../ui/figures';
import { ask, Async, Badge, Button, Card, Dialog, Empty, ErrorBox, Field, FormError, IconButton, Page, SearchBox, Segmented, StaleNote, Switch, Tabs } from '../ui/kit';
import { RowPin } from '../ui/pin';
import { toast } from '../ui/toast';
import { Setting } from './media-parts';
import { TunnelLogs } from './tunnel-logs';
import { PrivateTrend, TunnelNetworks, useHasRoutes } from './tunnel-networks';
import { OriginDialog } from './tunnel-origin';
import { PublicTraffic } from './tunnel-traffic';
import './network.css';

const NEEDS = 'Cloudflare Tunnel';
const DOWNLOADS = 'https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/downloads/';
const unique = (items: (string | undefined)[]) => [...new Set(items.filter(Boolean) as string[])];
const places = (conns: { colo_name?: string }[] | null | undefined) => unique((conns ?? []).map((c) => c.colo_name)).join(', ') || dash;
const count = (n: number, one: string, many = `${one}s`) => `${num(n)} ${n === 1 ? one : many}`;

export function Tunnels({ id, tab }: { id?: string; tab?: string }) {
  return id ? <TunnelPage key={id} id={id} at={tab} /> : <TunnelList />;
}

/** Closes this dialog and says true, unless the user closed it while it was saving. Another one may be open by then. */
function useClose(onClose: () => void) {
  const open = useRef(true);
  useEffect(() => () => { open.current = false; }, []);
  return () => {
    if (open.current) onClose();
    return open.current;
  };
}

/* ---------- All tunnels ---------- */

function TunnelList() {
  const account = useAccount();
  const pins = usePins(account.id);
  const [text, setText] = useState('');
  const [naming, setNaming] = useState<{ tunnel?: TunnelInfo } | null>(null);
  const query = useApi(['tunnels', account.id], () => getAll<TunnelInfo>(`/accounts/${account.id}/cfd_tunnel`, { is_deleted: false }, 100), { poll: 30_000 });
  const { remove, dialog } = useRemoveTunnel();
  const create = <Button kind="primary" onClick={() => setNaming({})}><Plus size={15} /> Create tunnel</Button>;
  const all = query.data ?? [];
  const words = text.toLowerCase().trim();
  const shown = all.filter((t) => !words || `${t.name} ${t.id} ${t.status}`.toLowerCase().includes(words));
  return (
    <Page title="Tunnels" sub="Publish something that runs on your own computer, without opening ports.">
      <Card
        title={<><h2>Tunnels</h2>{all.length > 0 && <span className="count">{num(all.length)}</span>}</>}
        actions={all.length > 0 && <>{(all.length > 5 || text) && <SearchBox value={text} onChange={setText} placeholder="Filter tunnels" />}{create}</>}
      >
        <Async query={query} needs={NEEDS}>
          {() => !all.length ? <Empty title="No tunnels yet" action={create}>A tunnel connects a computer to Cloudflare from the inside, so your router stays closed.</Empty> : !shown.length ? <Empty title={`Nothing matches “${text}”`} action={<Button onClick={() => setText('')}>Clear filter</Button>} /> : (
            <div className="table-wrap">
              <table>
                <thead><tr><th>Name</th><th>Status</th><th>Data centers</th><th>Connected</th><th>Set up in</th><th><span className="sr">Actions</span></th></tr></thead>
                <tbody>{shown.map((t) => (
                  <tr key={t.id}>
                    <td><div className="cell"><button className="link" onClick={() => go('tunnels', t.id)}>{t.name}</button></div><div className="mono faint cell" title={t.id}>{t.id}</div></td>
                    <td><Badge status={t.status} /></td>
                    <td className="mono">{places(t.connections)}</td>
                    <td className="muted" title={dateTime(t.conns_active_at ?? t.conns_inactive_at)}>{t.status === 'down' && t.conns_inactive_at ? `Until ${ago(t.conns_inactive_at)}` : ago(t.conns_active_at)}</td>
                    <td className="muted">{isLocal(t) ? 'Configuration file' : 'Cloudflare'}</td>
                    <td className="end">
                      <RowPin pin={{ name: t.name, to: ['tunnels', t.id] }} pins={pins} />
                      <IconButton label={`Rename ${t.name}`} onClick={() => setNaming({ tunnel: t })}><Pencil size={15} /></IconButton>
                      <IconButton label={`Delete ${t.name}`} danger onClick={() => remove(t)}><Trash2 size={15} /></IconButton>
                    </td>
                  </tr>
                ))}</tbody>
              </table>
            </div>
          )}
        </Async>
      </Card>
      {naming && <NameDialog tunnel={naming.tunnel} onClose={() => setNaming(null)} />}
      {dialog}
    </Page>
  );
}

function NameDialog({ tunnel: given, onClose }: { tunnel?: TunnelInfo; onClose: () => void }) {
  // As it was when the window opened, because it is loaded again meanwhile.
  const [tunnel] = useState(given);
  const close = useClose(onClose);
  const account = useAccount();
  const client = useQueryClient();
  const [name, setName] = useState(tunnel?.name ?? '');
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [busy, setBusy] = useState(false);
  const path = `/accounts/${account.id}/cfd_tunnel`;
  const submit = async () => {
    setError('');
    setAttempt((n) => n + 1);
    if (!name.trim()) return setError('Enter a name.');
    if (tunnel && name.trim() === tunnel.name) return onClose();
    setBusy(true);
    try {
      if (tunnel) await patch(`${path}/${enc(tunnel.id)}`, tunnel, { name: name.trim() }, 'tunnel');
      const made = tunnel ? undefined : (await call<TunnelInfo>({ method: 'POST', path, body: { name: name.trim(), config_src: 'cloudflare' } })).result!.id;
      toast.ok(tunnel ? 'Tunnel renamed' : 'Tunnel created');
      const here = close();
      void client.invalidateQueries({ queryKey: ['tunnels', account.id] });
      if (tunnel) void client.invalidateQueries({ queryKey: ['tunnel', tunnel.id] });
      if (made && here) go('tunnels', made);
    } catch (e) {
      setError(explain(e, NEEDS));
      setBusy(false);
    }
  };
  return (
    <Dialog title={tunnel ? `Rename ${tunnel.name}` : 'Create a tunnel'} stay={busy} onClose={() => { if (!busy) onClose(); }} onSubmit={submit} footer={<><Button disabled={busy} onClick={onClose}>Cancel</Button><Button type="submit" kind="primary" busy={busy}>{tunnel ? 'Rename' : 'Create tunnel'}</Button></>}>
      <Field label="Name" hint={tunnel ? 'Only the name changes. Everything that is published stays online.' : 'For example the computer that it runs on. The next page shows how to start it.'}>
        <input value={name} placeholder="home-server" spellCheck={false} autoComplete="off" onChange={(e) => setName(e.target.value)} />
      </Field>
      <FormError error={error} attempt={attempt} />
    </Dialog>
  );
}

/** Deletes a tunnel, or explains why Cloudflare would refuse. */
function useRemoveTunnel(onGone?: () => void) {
  const account = useAccount();
  const [blocked, setBlocked] = useState<{ tunnel: TunnelInfo; connectors: Connector[] } | null>(null);
  const item = (t: TunnelInfo) => `/accounts/${account.id}/cfd_tunnel/${enc(t.id)}`;
  const connected = async (t: TunnelInfo) => {
    const connectors = (await get<Connector[] | null>(`${item(t)}/connections`)) ?? [];
    if (connectors.length) setBlocked({ tunnel: t, connectors });
    return connectors.length > 0;
  };
  const run = useAction(async (t: TunnelInfo) => {
    try {
      await call({ method: 'DELETE', path: item(t) });
    } catch (error) {
      if (await connected(t).catch(() => false)) return;
      throw error;
    }
    toast.ok('Tunnel deleted');
    onGone?.();
  }, { refresh: [['tunnels', account.id]], needs: NEEDS });
  const remove = async (t: TunnelInfo) => {
    if (await connected(t).catch(() => false)) return;
    const yes = await ask({
      title: `Delete the tunnel ${t.name}?`,
      body: 'Everything that is published through this tunnel goes offline for good. DNS records that point to it stay, but lead nowhere.',
      action: 'Delete tunnel',
      typeToConfirm: t.name.length <= 40 ? t.name : 'delete',
    });
    if (yes) run.mutate(t);
  };
  const dialog = blocked && (
    <Dialog title={`${blocked.tunnel.name} is still connected`} onClose={() => setBlocked(null)} footer={<Button kind="primary" onClick={() => setBlocked(null)}>Close</Button>}>
      <p className="muted">Cloudflare does not delete a tunnel while cloudflared is connected to it. Stop it on these computers first, then delete the tunnel.</p>
      <div className="inset stack tight">{blocked.connectors.map((c) => <div key={c.id} className="row wrap between"><span>{platform(c.arch) || 'Computer'}</span><span className="mono faint">{unique((c.conns ?? []).map((x) => x.origin_ip)).join(', ')}</span></div>)}</div>
      <p className="muted small">A computer that was switched off can stay in this list for a few minutes. If it does, disconnect it under Connectors on the tunnel’s page.</p>
    </Dialog>
  );
  return { remove, dialog };
}

/* ---------- One tunnel ---------- */

interface Saved {
  config?: TunnelConfig | null;
  source?: string;
  /** Goes up with every change. */
  version?: number;
}

interface Records {
  list: DnsEntry[];
  /** Domains whose records could not be read, with the reason. */
  failed: Record<string, string>;
}

type Tab = 'overview' | 'logs' | 'hostnames' | 'networks' | 'settings';
const TABS: [Tab, string][] = [['overview', 'Overview'], ['logs', 'Live logs'], ['hostnames', 'Public hostnames'], ['networks', 'Private networks'], ['settings', 'Settings']];

function TunnelPage({ id, at }: { id: string; at?: string }) {
  const account = useAccount(), tab = TABS.find(([t]) => t === at)?.[0] ?? 'overview', open = (t: Tab) => go('tunnels', id, t);
  const [range, setRange] = useRange('tunnel');
  const path = `/accounts/${account.id}/cfd_tunnel/${enc(id)}`;
  const tunnel = useApi(['tunnel', id], () => get<TunnelInfo>(path), { poll: 15_000 });
  const connectors = useApi(['tunnel', id, 'connections'], async () => (await get<Connector[] | null>(`${path}/connections`)) ?? [], { poll: 15_000 });
  const saved = useApi(['tunnel', id, 'config'], () => get<Saved>(`${path}/configurations`));
  const zones = useZones();
  const { rules } = split(saved.data?.config);
  const needed = unique(rules.map((r) => (r.hostname ? zoneFor(r.hostname, zones.data ?? [])?.id : undefined))).sort();
  const records = useApi(['tunnel', id, 'dns', needed], async () => {
    const answers = await Promise.allSettled(needed.map((zone) => getAll<DnsEntry>(`/zones/${zone}/dns_records`, { type: 'CNAME', 'content.exact': targetOf(id) }, 100)));
    const out: Records = { list: [], failed: {} };
    answers.forEach((a, i) => { if (a.status === 'fulfilled') out.list.push(...a.value); else out.failed[needed[i]] = a.reason.denied ? 'Your API token cannot read the DNS records of this domain.' : a.reason.message; });
    return out;
  }, { enabled: !!saved.data && !!zones.data, keep: true });

  const back = { label: 'Tunnels', onClick: () => go('tunnels') };
  const t = tunnel.data;
  if (!t) return <Page title={tunnel.error ? 'Tunnel' : '\u00a0'} back={back}>{tunnel.error ? <ErrorBox error={tunnel.error} retry={() => tunnel.refetch()} bare needs={NEEDS} /> : <Card><Async query={tunnel}>{() => null}</Async></Card>}</Page>;

  const local = isLocal(t);
  const live = connectors.data ?? [];
  const conns = live.flatMap((c) => c.conns ?? []);
  const idle = connectors.data ? !live.length : t.status === 'inactive' || t.status === 'down';
  const dnsNote = () => {
    if (!rules.length) return 'Nothing is published';
    if (zones.error || Object.keys(records.data?.failed ?? {}).length) return 'Not every DNS record is readable';
    if (!records.data) return 'Checking the DNS records';
    return without ? `${num(without)} without a DNS record` : 'DNS records checked';
  };
  const without = records.data && rules.filter((r) => { const zone = r.hostname && zoneFor(r.hostname, zones.data ?? []); return zone && !records.data!.failed[zone.id] && !recordFor(r.hostname!, records.data!.list, targetOf(id)); }).length;
  const run = !local && <RunCard tunnel={t} waiting={idle} />;
  return (
    <Page
      back={back}
      title={t.name}
      sub={<span className="net-sub"><Badge status={t.status} /><span className="mono">{t.id}</span><button className="net-copy" aria-label="Copy tunnel ID" title="Copy tunnel ID" onClick={() => copy(t.id, 'Tunnel ID copied')}><Copy size={13} /></button></span>}
      part={TABS.find(([name]) => name === at)?.[1]}
      actions={tab === 'overview' && <RangePicker value={range} onChange={setRange} />}
    >
      <Tabs value={tab} onChange={open} tabs={TABS} />
      <StaleNote query={tunnel.error ? tunnel : connectors} bare />
      {tab === 'overview' && <div className="tiles">
        <Tile icon={<Activity size={14} />} label="Status" value={cap(t.status)} note={t.conns_active_at ? `Connected ${ago(t.conns_active_at)}` : t.status === 'inactive' ? 'Never connected' : `Disconnected ${ago(t.conns_inactive_at)}`} />
        <Tile icon={<Server size={14} />} label="Connectors" value={connectors.data ? num(live.length) : dash} note={live.length ? `cloudflared ${unique(live.map((c) => c.version)).join(', ')}` : connectors.data ? 'None connected' : connectors.error ? 'Not readable' : 'Loading'} />
        <Tile icon={<Cable size={14} />} label="Connections" value={connectors.data ? num(conns.length) : dash} note={conns.length ? `Through ${places(conns)}` : connectors.data ? 'To no data center' : connectors.error ? 'Not readable' : 'Loading'} />
        <Tile icon={<Globe size={14} />} label="Public hostnames" value={saved.data ? num(rules.length) : dash} note={saved.data ? dnsNote() : saved.error ? 'Not readable' : 'Loading'} />
      </div>}
      {local && (tab === 'overview' || tab === 'hostnames') && <div className="note-box"><Info size={16} /><div>This tunnel is set up with a configuration file on the computer that runs it. Change its hostnames in that file: here they are read-only.{idle && <> To start it there, run <code>cloudflared tunnel run {/\s/.test(t.name) ? t.id : t.name}</code></>}</div></div>}
      {tab === 'overview' && (
        <>
          {idle && run}
          <Traffic id={id} range={range} locked={local} rules={saved.data && rules} zones={zones.isPending ? undefined : zones.data ?? []} open={open} />
          {live.length > 0 && <Connectors tunnel={t} list={live} />}
          {connectors.error && !connectors.data && <Card title="Connectors"><ErrorBox error={connectors.error} retry={() => connectors.refetch()} needs={NEEDS} /></Card>}
          {!idle && run}
        </>
      )}
      {/* The connection to the log ends when another tab is opened. */}
      {tab === 'logs' && (connectors.error && !connectors.data ? <Card title="Live logs"><ErrorBox error={connectors.error} retry={() => connectors.refetch()} needs={NEEDS} /></Card> : <TunnelLogs tunnel={t} connectors={connectors.data} />)}
      {tab === 'hostnames' && <Hostnames tunnel={t} saved={saved} zones={zones.isPending ? undefined : zones.data ?? []} records={records.data} locked={local} />}
      {tab === 'networks' && <TunnelNetworks id={id} />}
      {tab === 'settings' && <TunnelSettings tunnel={t} saved={saved} locked={local} />}
    </Page>
  );
}

/** What goes through the tunnel, or what to do first if nothing can. */
function Traffic({ id, range, locked, rules, zones, open }: { id: string; range: RangeId; /** Its hostnames are in a file on the computer, and Cloudflare may not know them. */ locked: boolean; /** Undefined while they load. */ rules?: Rule[]; zones?: Zone[]; open: (tab: Tab) => void }) {
  const networks = useHasRoutes(id);
  if (!locked && rules && !rules.length && networks === false) {
    return (
      <Card>
        <Empty title="Nothing uses this tunnel yet" action={<div className="row wrap" style={{ justifyContent: 'center' }}><Button kind="primary" onClick={() => open('hostnames')}><Globe size={14} /> Publish a hostname</Button><Button onClick={() => open('networks')}><Network size={14} /> Connect a private network</Button></div>}>
          Give a program on this computer an address on the internet, or let the devices of your people reach the network behind it.
        </Empty>
      </Card>
    );
  }
  return <PublicTraffic id={id} range={range} rules={rules ?? []} zones={zones ?? []}>{networks && <PrivateTrend id={id} range={range} />}</PublicTraffic>;
}

function TunnelSettings({ tunnel: t, saved, locked }: { tunnel: TunnelInfo; saved: ReturnType<typeof useApi<Saved>>; locked: boolean }) {
  /** What the window for the services shows, and the number of the configuration that it comes from. */
  const [open, setOpen] = useState<'name' | { own?: Request; seen?: number } | null>(null), { change } = useConfig(t);
  const { remove, dialog } = useRemoveTunnel(() => leave(['tunnels', t.id], 'tunnels'));
  const own = saved.data?.config?.originRequest, some = own && changed(toOriginForm(own), toOriginForm(undefined), toAccess(own), toAccess(undefined));
  return (
    <>
      <Card>
        <Setting title="Name" action={<Button onClick={() => setOpen('name')}><Pencil size={14} /> Rename</Button>}>{t.name}</Setting>
        <Setting title="How services are reached" action={!locked && <Button disabled={!saved.data} onClick={() => setOpen({ own, seen: saved.data?.version })}><SlidersHorizontal size={14} /> Change settings</Button>}>
          {locked ? 'Certificates, times and the check of sign-ins are set in the configuration file on the computer.' : `Certificates, times and the check of sign-ins, for all public hostnames that have no settings of their own.${saved.data ? (some ? ' Some of them are changed.' : ' Everything is as usual.') : ''}`}
        </Setting>
      </Card>
      <Card>
        <Setting title="Delete this tunnel" action={<Button kind="danger" onClick={() => remove(t)}><Trash2 size={14} /> Delete tunnel</Button>}>Everything that is published through it goes offline. Cloudflare allows this only while no computer is connected.</Setting>
      </Card>
      <p className="small muted">Created {ago(t.created_at)}.{saved.data?.version !== undefined && ` Its configuration has the version ${num(saved.data.version)}.`}</p>
      {open === 'name' && <NameDialog tunnel={t} onClose={() => setOpen(null)} />}
      {open && open !== 'name' && <OriginDialog title="How services are reached" own={open.own} needs={NEEDS} refresh={[['tunnel', t.id]]} onClose={() => setOpen(null)} save={(next) => change((c) => changeDefaults(c, next), open.seen)} />}
      {dialog}
    </>
  );
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

function Tile({ icon, label, value, note }: { icon: ReactNode; label: string; value: string; note: string }) {
  return (
    <div className="card tile">
      <div className="label"><span className="chip-icon">{icon}</span>{label}</div>
      <div className="value truncate">{value}</div>
      <div className="note truncate" title={note}>{note}</div>
    </div>
  );
}

function Connectors({ tunnel, list }: { tunnel: TunnelInfo; list: Connector[] }) {
  const account = useAccount();
  const drop = useAction((c: Connector) => call({ method: 'DELETE', path: `/accounts/${account.id}/cfd_tunnel/${enc(tunnel.id)}/connections`, query: { client_id: c.conns?.[0]?.client_id ?? c.id } }), { success: 'Connector disconnected', refresh: [['tunnel', tunnel.id], ['tunnels', account.id]], needs: NEEDS });
  return (
    <Card title={<><h2>Connectors</h2><span className="count">{num(list.length)}</span></>}>
      <div className="table-wrap">
        <table>
          <thead><tr><th>Runs on</th><th>Version</th><th>Address</th><th>Data centers</th><th>Connected</th><th><span className="sr">Actions</span></th></tr></thead>
          <tbody>{list.map((c) => {
            const conns = c.conns ?? [], name = platform(c.arch) || 'Computer';
            return (
              <tr key={c.id}>
                <td><div>{name}</div><div className="mono faint cell" title={c.id}>{c.id}</div></td>
                <td className="mono">{c.version ?? conns[0]?.client_version ?? dash}</td>
                <td><div className="mono cell">{unique(conns.map((x) => x.origin_ip)).join(', ') || dash}</div></td>
                <td><div className="mono">{places(conns)}</div><div className="small faint">{count(conns.length, 'connection')}{conns.some((x) => x.is_pending_reconnect) && `, ${num(conns.filter((x) => x.is_pending_reconnect).length)} lost`}</div></td>
                <td className="muted" title={dateTime(c.run_at)}>{ago(c.run_at)}</td>
                <td className="end"><IconButton label={`Disconnect ${name}`} danger onClick={async () => { if (await ask({ title: 'Disconnect this connector?', body: 'Requests that it is handling right now are cut off. If cloudflared is still running there, it connects again by itself.', action: 'Disconnect' })) drop.mutate(c); }}><Unplug size={15} /></IconButton></td>
              </tr>
            );
          })}</tbody>
        </table>
      </div>
    </Card>
  );
}

/* ---------- Running it ---------- */

const SYSTEMS: [System, string][] = [['windows', 'Windows'], ['macos', 'macOS'], ['linux', 'Linux'], ['docker', 'Docker']];
const MASK = '•'.repeat(24);

/** The token is only fetched when it is shown or copied, and only this card remembers it while it is shown. */
function RunCard({ tunnel, waiting }: { tunnel: TunnelInfo; waiting: boolean }) {
  const account = useAccount();
  const [system, setSystem] = useState<System>('windows');
  const [token, setToken] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [replacing, setReplacing] = useState(false);
  const withToken = async (use: (token: string) => unknown) => {
    setBusy(true);
    try {
      await use(token ?? (await get<string>(`/accounts/${account.id}/cfd_tunnel/${enc(tunnel.id)}/token`)));
    } catch (e) {
      toast.error(e instanceof CfError && e.denied ? `Your API token cannot read the token of this tunnel. It needs the permission ${permissionName(NEEDS, 'Edit')}.` : explain(e));
    }
    setBusy(false);
  };
  return (
    <Card title={waiting ? 'Start this tunnel' : 'Run it on another computer'} actions={<Segmented label="Operating system" options={SYSTEMS} value={system} onChange={setSystem} />} pad>
      <ol className="net-steps">
        {system !== 'docker' && (
          <li>
            {system === 'macos' ? <>Install cloudflared with Homebrew: <code>brew install cloudflared</code></> : <>Install cloudflared on the computer. <button className="link go" onClick={() => bridge.openExternal(DOWNLOADS)}>Open the downloads</button></>}
          </li>
        )}
        <li>
          {system === 'windows' ? 'Open Command Prompt as administrator, and run this command:' : 'Open a terminal, and run this command:'}
          <div className="net-command">
            <code className={token ? '' : 'masked'}>{runCommand(system, token ?? MASK)}</code>
            <span className="row">
              <Button busy={busy && !token} onClick={() => (token ? setToken(null) : withToken(setToken))}>{token ? <><EyeOff size={14} /> Hide</> : <>{!busy && <Eye size={14} />} Show</>}</Button>
              <Button kind="primary" disabled={busy} onClick={() => withToken((value) => copy(runCommand(system, value), 'Command copied, with the token in it', true))}><Copy size={14} /> Copy command</Button>
            </span>
          </div>
        </li>
      </ol>
      <div className="row between wrap net-foot">
        {waiting ? <span className="row small muted"><LoaderCircle size={14} className="spin" /> Waiting for the connection. This page updates by itself.</span> : <span className="small muted">A second computer keeps the tunnel online when the first one is off.</span>}
        <span className="small muted">Anyone who has the token can run this tunnel. <button className="link go" onClick={() => setReplacing(true)}>Replace token</button></span>
      </div>
      {replacing && <TokenDialog tunnel={tunnel} connected={!waiting} onClose={() => setReplacing(false)} onDone={() => setToken(null)} />}
    </Card>
  );
}

function TokenDialog({ tunnel, connected, onClose, onDone }: { tunnel: TunnelInfo; connected: boolean; onClose: () => void; onDone: () => void }) {
  const account = useAccount();
  const close = useClose(onClose);
  const [cut, setCut] = useState(false);
  const path = `/accounts/${account.id}/cfd_tunnel/${enc(tunnel.id)}`;
  // The answers contain the new token, so nothing of them is returned: mutations keep their result for a while.
  const replace = useAction(async () => {
    await call({ method: 'PATCH', path, body: { name: tunnel.name, tunnel_secret: newSecret() } });
    onDone();
    if (cut) await call({ method: 'DELETE', path: `${path}/connections` }).catch((e) => { throw new Error(`The token was replaced, but the computers are still connected. ${(e as Error).message}`); });
  }, { success: 'Token replaced', refresh: [['tunnel', tunnel.id], ['tunnels', account.id]], onDone: close, needs: NEEDS, inline: true });
  return (
    <Dialog title="Replace the token?" stay={replace.isPending} onClose={() => { if (!replace.isPending) onClose(); }} onSubmit={() => replace.mutate()} footer={<><Button disabled={replace.isPending} onClick={onClose}>Cancel</Button><Button type="submit" kind="danger" className="solid" busy={replace.isPending}>Replace token</Button></>}>
      <p className="muted">The current token stops working for new connections. Computers that are connected stay online until they restart, then they need the command with the new token.</p>
      {connected && <label className="check"><input type="checkbox" checked={cut} onChange={(e) => setCut(e.target.checked)} /> Also disconnect every computer now, because somebody else may have the token</label>}
      <FormError error={replace.error} attempt={replace.submittedAt} />
    </Dialog>
  );
}

/* ---------- Public hostnames ---------- */

type Editing = { kind: 'host'; rule?: Rule } | { kind: 'origin'; rule: Rule; /** The configuration that is on screen. */ seen?: number; defaults?: Request } | { kind: 'fallback'; rule: Rule } | { kind: 'remove'; rule: Rule };
const HOSTS = 'tunnel-hostnames', address = (r: Rule) => (isAnyHost(r) ? 'Every hostname' : r.hostname!);

/** Changes the newest configuration rather than the one on screen, so that edits made elsewhere in the meantime survive. */
function useConfig(tunnel: TunnelInfo) {
  const account = useAccount();
  const client = useQueryClient();
  const path = `/accounts/${account.id}/cfd_tunnel/${enc(tunnel.id)}/configurations`;
  return {
    refresh: () => client.invalidateQueries({ queryKey: ['tunnel', tunnel.id] }),
    /** With `seen`, only the configuration of this number is replaced: settings that belong together must not be mixed with others. */
    change: async (edit: (config: TunnelConfig | null | undefined) => TunnelConfig, seen?: number) => {
      const now = await get<Saved>(path);
      if (seen !== undefined && now.version !== undefined && now.version !== seen) throw new ConfigChanged();
      await call({ method: 'PUT', path, body: { config: edit(now.config) } });
    },
  };
}

const findRecords = (zone: Zone, hostname: string) => getAll<DnsEntry>(`/zones/${zone.id}/dns_records`, { 'name.exact': hostname }, 100);

async function applyRecord(zone: Zone, hostname: string, plan: DnsPlan, target: string) {
  const path = `/zones/${zone.id}/dns_records`;
  const record = { type: 'CNAME', name: hostname, content: target, proxied: true, ttl: 1 };
  if (plan.kind === 'create') await call({ method: 'POST', path, body: record });
  if (plan.kind === 'proxy') await call({ method: 'PATCH', path: `${path}/${plan.id}`, body: { proxied: true } });
  // One request, so that the hostname never ends up without any record.
  if (plan.kind === 'ask') await call({ method: 'POST', path: `${path}/batch`, body: { deletes: plan.records.map((r) => ({ id: r.id })), posts: [record] } });
}

const RecordList = ({ records }: { records: DnsEntry[] }) => (
  <div className="inset stack tight">{records.map((r) => <div key={r.id} className="row"><span className="tag">{r.type}</span><span className="mono break grow">{r.content}</span></div>)}</div>
);

function Hostnames({ tunnel, saved, zones, records, locked }: { tunnel: TunnelInfo; saved: ReturnType<typeof useApi<Saved>>; /** Undefined while they load. */ zones?: Zone[]; records?: Records; locked: boolean }) {
  const { change, refresh } = useConfig(tunnel);
  const client = useQueryClient();
  const [editing, setEditing] = useState<Editing | null>(null);
  const target = targetOf(tunnel.id);
  const { rules, last } = split(saved.data?.config);
  // Rules have no ID. A tunnel has only one for a hostname with the same path.
  const pins = usePins(useAccount().id), idOf = (r: Rule) => `${address(r)}${r.path ? ` ${r.path}` : ''}`;
  useWantedRow(HOSTS, { rows: saved.data && rules, loading: saved.isFetching, idOf, noun: 'hostname' }, (rule) => { if (!locked) setEditing({ kind: 'host', rule }); });
  const reorder = useAction((rule: Rule) => change((c) => moveUp(c, rule)), { success: 'Hostname moved up', refresh: [['tunnel', tunnel.id]], needs: NEEDS });
  const fix = useAction(async ({ zone, hostname }: { zone: Zone; hostname: string }) => {
    const plan = planRecord(hostname, await findRecords(zone, hostname), target);
    if (plan.kind === 'ask' && !(await ask({ title: `Replace the DNS record of ${hostname}?`, body: <div className="stack tight"><p>It leads somewhere else now. After this, visitors reach the tunnel instead.</p><RecordList records={plan.records} /></div>, action: 'Replace record' }))) return;
    await applyRecord(zone, hostname, plan, target);
    toast.ok(plan.kind === 'ask' ? 'DNS record replaced' : plan.kind === 'proxy' ? 'Proxy turned on' : 'DNS record created');
    void client.invalidateQueries({ queryKey: ['dns', zone.id] });
  }, { refresh: [['tunnel', tunnel.id]], needs: 'DNS' });
  const add = !locked && <Button kind="primary" onClick={() => setEditing({ kind: 'host' })}><Plus size={15} /> Add hostname</Button>;

  const dns = (rule: Rule) => {
    const zone = rule.hostname && !isAnyHost(rule) ? zoneFor(rule.hostname, zones ?? []) : undefined;
    if (!zone) return <span className="faint" title={isAnyHost(rule) || !zones ? undefined : 'Your token cannot see this domain'}>{dash}</span>;
    if (!records) return <span className="faint">{dash}</span>;
    if (records.failed[zone.id]) return <span className="faint" title={records.failed[zone.id]}>Not readable</span>;
    const record = recordFor(rule.hostname!, records.list, target);
    if (record && record.proxied !== false) return record.name.toLowerCase() === rule.hostname!.toLowerCase() ? <Badge status="ready" /> : <span title={`Through the record ${record.name}`}><Badge status="ready" label="Wildcard record" /></span>;
    return <div className="stack net-fix"><Badge status="missing" label={record ? 'Proxy is off' : 'Missing'} /><button className="link go small" disabled={fix.isPending} onClick={() => fix.mutate({ zone, hostname: rule.hostname! })}>{record ? 'Turn on' : 'Create record'}</button></div>;
  };

  return (
    <Card title={<><h2>Public hostnames</h2>{rules.length > 0 && <span className="count">{num(rules.length)}</span>}</>} actions={rules.length > 0 && add}>
      <Async query={saved} needs={NEEDS}>
        {() => !rules.length ? <Empty title="Nothing is published yet" action={add}>{locked ? 'The configuration file of this tunnel lists no hostname.' : 'Give a program on your computer an address on the internet, for example app.example.com for localhost:8080.'}</Empty> : (
          <div className="table-wrap">
            <table>
              <thead><tr><th>Hostname</th><th>Goes to</th><th>DNS record</th>{!locked && <th><span className="sr">Actions</span></th>}</tr></thead>
              <tbody>
                {rules.map((r, i) => {
                  const hider = hiddenBy(rules, i), type = readService(r.service).type, more = hiddenOptions(r);
                  const notes = [r.originRequest?.noTLSVerify === true && 'No certificate check', r.originRequest?.httpHostHeader && `Host header ${String(r.originRequest.httpHostHeader)}`, more.length > 0 && count(more.length, 'more setting')].filter(Boolean);
                  return (
                    <tr key={i}>
                      <td>
                        <div className="cell">{locked ? address(r) : <button className="link" onClick={() => setEditing({ kind: 'host', rule: r })}>{address(r)}</button>}</div>
                        {r.path && <div className="mono faint cell" title={r.path}>{r.path}</div>}
                        {hider && <div className="small net-warn">Gets no requests, because {address(hider)} comes first. {!locked && !same(hider.hostname, r.hostname) && <button className="link go" disabled={reorder.isPending} onClick={() => reorder.mutate(r)}>Move up</button>}</div>}
                      </td>
                      <td><div className="mono cell" title={r.service}>{r.service}</div>{notes.length > 0 && <div className="small faint">{notes.join(', ')}</div>}</td>
                      <td>{dns(r)}</td>
                      {!locked && (
                        <td className="end">
                          <RowPin pin={{ name: idOf(r), to: ['tunnels', tunnel.id, 'hostnames'], note: `Public hostname of ${tunnel.name}`, row: { list: HOSTS, id: idOf(r) } }} pins={pins} />
                          {isWeb(type) && !address(r).includes('*') && !isAnyHost(r) && <IconButton label={`Open ${r.hostname}`} onClick={() => bridge.openExternal(`https://${r.hostname}`)}><ExternalLink size={15} /></IconButton>}
                          {type !== 'http_status' && <IconButton label={`Settings of ${address(r)}`} title="How it is reached: certificate, times, sign-ins" onClick={() => setEditing({ kind: 'origin', rule: r, seen: saved.data?.version, defaults: saved.data?.config?.originRequest })}><SlidersHorizontal size={15} /></IconButton>}
                          <IconButton label={`Edit ${address(r)}`} onClick={() => setEditing({ kind: 'host', rule: r })}><Pencil size={15} /></IconButton>
                          <IconButton label={`Remove ${address(r)}`} danger onClick={() => setEditing({ kind: 'remove', rule: r })}><Trash2 size={15} /></IconButton>
                        </td>
                      )}
                    </tr>
                  );
                })}
                <tr>
                  <td className="muted">Everything else</td>
                  <td className="mono">{(last ?? FALLBACK).service}</td>
                  <td className="faint">{dash}</td>
                  {!locked && <td className="end"><IconButton label="Edit everything else" onClick={() => setEditing({ kind: 'fallback', rule: last ?? FALLBACK })}><Pencil size={15} /></IconButton></td>}
                </tr>
              </tbody>
            </table>
          </div>
        )}
      </Async>
      {editing?.kind === 'host' && zones && <HostDialog tunnel={tunnel} config={saved.data?.config} rule={editing.rule} zones={zones} records={records?.list ?? []} onClose={() => setEditing(null)} />}
      {editing?.kind === 'origin' && (
        <OriginDialog
          title={`Settings of ${address(editing.rule)}`} type={readService(editing.rule.service).type} own={editing.rule.originRequest} tunnel={editing.defaults} needs={NEEDS} refresh={[['tunnel', tunnel.id]]} onClose={() => setEditing(null)}
          save={(originRequest) => change((c) => changeRule(c, editing.rule, { ...editing.rule, originRequest }), editing.seen)}
        />
      )}
      {editing?.kind === 'fallback' && <FallbackDialog rule={editing.rule} change={change} onClose={() => setEditing(null)} onSaved={refresh} />}
      {editing?.kind === 'remove' && zones && <RemoveDialog tunnel={tunnel} config={saved.data?.config} rule={editing.rule} zones={zones} records={records?.list ?? []} onClose={() => setEditing(null)} />}
    </Card>
  );
}

function ServiceFields({ type, address: value, onChange }: { type: ServiceType; address: string; onChange: (service: { type: ServiceType; address: string }) => void }) {
  const known = SERVICES.find(([id]) => id === type);
  return (
    <div className="net-service">
      <Field label="Service">
        <select value={type} onChange={(e) => onChange({ type: e.target.value as ServiceType, address: value })}>
          {SERVICES.map(([id, label]) => <option key={id} value={id}>{label}</option>)}
          {!known && <option value="other">Other</option>}
        </select>
      </Field>
      <Field label={type === 'http_status' ? 'Status code' : 'Address'}>
        <input
          className="mono"
          value={value}
          placeholder={known?.[2]}
          spellCheck={false}
          autoComplete="off"
          onChange={(e) => {
            // A pasted URL also says which kind of service it is.
            const text = e.target.value, pasted = /^(https?|ssh|rdp|tcp|smb|unix(\+tls)?):\/|^http_status:\d/i.test(text.trim()) ? readService(text.trim()) : null;
            onChange(pasted && pasted.type !== 'other' ? pasted : { type, address: text });
          }}
        />
      </Field>
    </div>
  );
}

function HostDialog({ tunnel, config, rule, zones, records, onClose }: { tunnel: TunnelInfo; config?: TunnelConfig | null; rule?: Rule; zones: Zone[]; records: DnsEntry[]; onClose: () => void }) {
  const { change, refresh } = useConfig(tunnel);
  const client = useQueryClient();
  const close = useClose(onClose);
  const [before] = useState(() => toForm(rule, config, zones));
  const [form, setForm] = useState<HostForm>(before);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [busy, setBusy] = useState(false);
  const [dropOld, setDropOld] = useState(true);
  /** What stands in the way of creating the DNS record. */
  const [clash, setClash] = useState<{ records: DnsEntry[]; reason?: string } | null>(null);
  const set = (patch: Partial<HostForm>) => setForm((f) => ({ ...f, ...patch }));

  const target = targetOf(tunnel.id);
  const zone = zones.find((z) => z.id === form.zoneId);
  const hostname = formHostname(form, before, zones, rule);
  const anyHost = !!rule && isAnyHost(rule);
  const moved = hostname !== (rule?.hostname ?? '');
  const old = rule && moved ? orphan(config, rule, records, target) : undefined;
  const oldZone = rule?.hostname ? zoneFor(rule.hostname, zones) : undefined;
  const kept = hiddenOptions(rule);
  const verb = rule ? 'saved' : 'added';

  const submit = async (choice?: 'replace' | 'skip') => {
    setError('');
    setAttempt((n) => n + 1);
    const problem = formProblem(form, hostname, before, rule);
    if (problem) return setError(problem);
    setBusy(true);
    try {
      let plan: DnsPlan = { kind: 'keep' };
      if (moved && zone && choice !== 'skip') {
        let found: DnsEntry[];
        try {
          found = await findRecords(zone, hostname);
        } catch (e) {
          return setClash({ records: [], reason: explain(e, 'DNS Read') });
        }
        plan = planRecord(hostname, found, target);
        // Only replace the records that were shown.
        if (plan.kind === 'ask' && !(choice === 'replace' && same(plan.records.map((r) => r.id), clash?.records.map((r) => r.id)))) return setClash({ records: plan.records });
      }
      const next = toRule(form, hostname, before, rule);
      await change((c) => (rule ? changeRule(c, rule, next) : addRule(c, next)));
      try {
        if (zone) await applyRecord(zone, hostname, plan, target);
        if (old && oldZone && dropOld) await call({ method: 'DELETE', path: `/zones/${oldZone.id}/dns_records/${old.id}` });
        toast.ok(`Hostname ${verb}`);
      } catch (e) {
        toast.error(`The hostname was ${verb}, but its DNS record was not. ${explain(e, 'DNS')}`);
      }
      void refresh();
      for (const z of [zone, oldZone]) if (z) void client.invalidateQueries({ queryKey: ['dns', z.id] });
      close();
    } catch (e) {
      setClash(null);
      setError(explain(e, NEEDS));
      if (e instanceof RuleGone) void refresh();
    } finally {
      setBusy(false);
    }
  };

  if (clash) {
    return (
      <Dialog
        title={clash.reason ? 'The DNS records could not be read' : `${hostname} is already in use`}
        // Back to the form, which still has everything that was entered.
        stay={busy} onClose={() => { if (!busy) setClash(null); }}
        footer={
          <>
            <Button className="left" disabled={busy} onClick={() => setClash(null)}>Back</Button>
            <Button disabled={busy} onClick={() => submit('skip')}>{rule ? 'Save' : 'Add'} without DNS record</Button>
            {!clash.reason && <Button kind="danger" className="solid" busy={busy} onClick={() => submit('replace')}>Replace record</Button>}
          </>
        }
      >
        {clash.reason ? <p className="muted break">{clash.reason}</p> : <><p className="muted">This DNS record leads the hostname somewhere else:</p><RecordList records={clash.records} /></>}
        <p className="muted">{clash.reason ? 'Without a DNS record nobody can open the hostname. You can create it later in the list of hostnames.' : 'If you replace it, visitors reach the tunnel instead, and what it leads to now is no longer reachable under this name.'}</p>
      </Dialog>
    );
  }
  return (
    <Dialog title={rule ? `Edit ${address(rule)}` : 'Add a public hostname'} stay={busy} onClose={() => { if (!busy) onClose(); }} onSubmit={() => submit()} footer={<><Button disabled={busy} onClick={onClose}>Cancel</Button><Button type="submit" kind="primary" busy={busy}>{rule ? 'Save' : 'Add hostname'}</Button></>}>
      {!anyHost && (
        <>
          <div className="net-host">
            <Field label={zone ? 'Subdomain' : 'Hostname'}><input value={form.sub} placeholder={zone ? 'Empty for the domain itself' : 'app.example.com'} spellCheck={false} autoComplete="off" onChange={(e) => set({ sub: e.target.value })} /></Field>
            <Field label="Domain">
              <select value={form.zoneId} onChange={(e) => set({ zoneId: e.target.value })}>
                {zones.map((z) => <option key={z.id} value={z.id}>{z.name}</option>)}
                <option value="">Another domain</option>
              </select>
            </Field>
          </div>
          {zone ? (
            <p className="small muted net-preview">Visitors open <b className="break">{hostname}</b>{zone.status !== 'active' && `. ${zone.name} is not active on Cloudflare yet, so this works later.`}{isDeep(hostname, zone.name) && '. The free certificate covers only one level below the domain, so browsers will show a warning unless you add an advanced certificate.'}</p>
          ) : <p className="small muted net-preview">Its DNS record cannot be created here. In the account that has the domain, point the hostname to <span className="mono break">{target}</span>.</p>}
        </>
      )}
      <Field label="Path (optional)" hint="A pattern that the path has to match, for example ^/api. Empty means every path."><input className="mono" value={form.path} spellCheck={false} autoComplete="off" onChange={(e) => set({ path: e.target.value })} /></Field>
      <ServiceFields type={form.type} address={form.address} onChange={set} />
      {isWeb(form.type) && (
        <details className="net-more" open={before.skipCheck || !!before.hostHeader || undefined}>
          <summary>More options</summary>
          <div className="stack">
            {isTls(form.type) && (
              <div className="row between">
                <div><div>Skip certificate check</div><div className="small muted">For a service with a certificate that it signed itself.</div></div>
                <Switch label="Skip certificate check" checked={form.skipCheck} onChange={(skipCheck) => set({ skipCheck })} />
              </div>
            )}
            <Field label="Host header (optional)" hint="Sent to the service instead of the public hostname."><input className="mono" value={form.hostHeader} placeholder={String(config?.originRequest?.httpHostHeader ?? '')} spellCheck={false} autoComplete="off" onChange={(e) => set({ hostHeader: e.target.value })} /></Field>
            {kept.length > 0 && <p className="small muted break">This hostname has {count(kept.length, 'more setting')}, which {kept.length === 1 ? 'stays' : 'stay'} as {kept.length === 1 ? 'it is' : 'they are'}. Change {kept.length === 1 ? 'it' : 'them'} with the button for its settings in the list.</p>}
          </div>
        </details>
      )}
      {old && <label className="check"><input type="checkbox" checked={dropOld} onChange={(e) => setDropOld(e.target.checked)} /> <span className="break">Delete the DNS record of {rule!.hostname}</span></label>}
      {!rule && <p className="small muted">Anyone on the internet can open this address. To limit who can, add an application under Access.</p>}
      <FormError error={error} attempt={attempt} />
    </Dialog>
  );
}

function FallbackDialog({ rule, change, onClose, onSaved }: { rule: Rule; change: ReturnType<typeof useConfig>['change']; onClose: () => void; onSaved: () => unknown }) {
  const close = useClose(onClose);
  const [before] = useState(() => readService(rule.service));
  const [form, setForm] = useState(before);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    setError('');
    setAttempt((n) => n + 1);
    const problem = same(form, before) ? null : serviceProblem(form.type, form.address);
    if (problem) return setError(problem);
    setBusy(true);
    try {
      if (!same(form, before)) await change((c) => changeFallback(c, writeService(form.type, form.address), rule.service));
      toast.ok('Changes saved');
      void onSaved();
      close();
    } catch (e) {
      setError(explain(e, NEEDS));
      setBusy(false);
      if (e instanceof ConfigChanged) void onSaved();
    }
  };
  return (
    <Dialog title="Everything else" stay={busy} onClose={() => { if (!busy) onClose(); }} onSubmit={submit} footer={<><Button disabled={busy} onClick={onClose}>Cancel</Button><Button type="submit" kind="primary" busy={busy}>Save</Button></>}>
      <p className="muted">Answers requests that match no hostname in the list. Status code 404 means “not found”.</p>
      <ServiceFields {...form} onChange={setForm} />
      <FormError error={error} attempt={attempt} />
    </Dialog>
  );
}

function RemoveDialog({ tunnel, config, rule, zones, records, onClose }: { tunnel: TunnelInfo; config?: TunnelConfig | null; rule: Rule; zones: Zone[]; records: DnsEntry[]; onClose: () => void }) {
  const { change, refresh } = useConfig(tunnel);
  const client = useQueryClient();
  const close = useClose(onClose);
  const [drop, setDrop] = useState(true);
  const record = orphan(config, rule, records, targetOf(tunnel.id));
  const zone = record && zoneFor(record.name, zones);
  const remove = useAction(async () => {
    await change((c) => removeRule(c, rule)).catch((e) => { if (e instanceof RuleGone) { void refresh(); close(); } throw e; });
    if (record && zone && drop) {
      await call({ method: 'DELETE', path: `/zones/${zone.id}/dns_records/${record.id}` }).catch((e) => toast.error(`The hostname was removed, but its DNS record was not. ${explain(e, 'DNS')}`));
      void client.invalidateQueries({ queryKey: ['dns', zone.id] });
    }
  }, { success: 'Hostname removed', refresh: [['tunnel', tunnel.id]], onDone: close, needs: NEEDS });
  return (
    <Dialog title={`Remove ${address(rule)}?`} stay={remove.isPending} onClose={() => { if (!remove.isPending) onClose(); }} onSubmit={() => remove.mutate()} footer={<><Button disabled={remove.isPending} onClick={onClose}>Cancel</Button><Button type="submit" kind="danger" className="solid" busy={remove.isPending}>Remove hostname</Button></>}>
      <p className="muted break">Requests{rule.path ? <> with the path <span className="mono">{rule.path}</span></> : ''} no longer reach <span className="mono">{rule.service}</span>. The service itself keeps running.</p>
      {record && zone && <label className="check"><input type="checkbox" checked={drop} onChange={(e) => setDrop(e.target.checked)} /> <span className="break">Also delete the DNS record {record.name}</span></label>}
    </Dialog>
  );
}
