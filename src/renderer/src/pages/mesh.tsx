import { ArrowUpRight, Copy, Eye, EyeOff, LoaderCircle, Pencil, Plus, Trash2, TriangleAlert } from 'lucide-react';
import { useRef, useState } from 'react';
import { useAccount } from '../lib/account';
import { bridge, call, CfError, copy, enc, explain, get, getAll, useAction, useApi } from '../lib/api';
import { patch } from '../lib/careful';
import { ago, dash, dateTime, num } from '../lib/format';
import { leave } from '../lib/leave';
import { connectCommand, FORWARD, INSTALL, LINUXES, nodeProblem, readToken, ROLE, STATE, type Linux, type MeshHost, type MeshNode } from '../lib/mesh';
import { usePins } from '../lib/pins';
import { go } from '../lib/route';
import { permissionName } from '../lib/token';
import { platform } from '../lib/tunnel';
import { ask, Async, Badge, Button, Card, Dialog, Empty, ErrorBox, Field, FormError, IconButton, Page, SearchBox, Segmented, Switch, Tabs } from '../ui/kit';
import { RowPin } from '../ui/pin';
import { toast } from '../ui/toast';
import { Setting } from './media-parts';
import { MeshNames, MeshSettings, TakeOver } from './mesh-more';
import { OwnRoutes } from './tunnel-networks';
import './network.css';
import './trust.css';

const NEEDS = 'Cloudflare One Connectors';
const DOCS = 'https://developers.cloudflare.com/mesh/get-started/';
const unique = (items: (string | undefined)[]) => [...new Set(items.filter(Boolean) as string[])];
const useNodes = () => {
  const account = useAccount();
  return useApi(['mesh', account.id], () => getAll<MeshNode>(`/accounts/${account.id}/warp_connector`, { is_deleted: false }, 100), { poll: 30_000 });
};

export function Mesh({ id, tab }: { id?: string; tab?: string }) {
  return id ? <NodePage key={id} id={id} at={tab} /> : <NodeList />;
}

/* ---------- All nodes ---------- */

function NodeList() {
  const query = useNodes();
  const pins = usePins(useAccount().id);
  const [text, setText] = useState('');
  const [naming, setNaming] = useState<{ node?: MeshNode } | null>(null);
  const remove = useRemoveNode();
  const all = query.data ?? [];
  const words = text.toLowerCase().trim();
  const shown = all.filter((n) => !words || `${n.name} ${n.id} ${STATE[n.status]}`.toLowerCase().includes(words));
  const create = <Button kind="primary" onClick={() => setNaming({})}><Plus size={15} /> Create node</Button>;
  return (
    <Page title="Mesh nodes" sub="Connect a Linux server, and the network behind it, to the devices of your people." actions={<Button onClick={() => bridge.openExternal('https://dash.cloudflare.com/?to=/:account/mesh')}><ArrowUpRight size={14} /> Open in Cloudflare</Button>}>
      <Card title={<><h2>Nodes</h2>{all.length > 0 && <span className="count">{num(all.length)}</span>}</>} actions={all.length > 0 && <>{(all.length > 5 || text) && <SearchBox value={text} onChange={setText} placeholder="Filter nodes" />}{create}</>}>
        <Async query={query} needs={NEEDS}>
          {() => !all.length ? <Empty title="No nodes yet" action={create}>A node runs the Cloudflare One Client on a server. Your devices then reach the server by its private address, and it can reach them. Before, this was called WARP Connector.</Empty> : !shown.length ? <Empty title={`Nothing matches “${text}”`} action={<Button onClick={() => setText('')}>Clear filter</Button>} /> : (
            <div className="table-wrap">
              <table>
                <thead><tr><th>Name</th><th>Status</th><th>Connected</th><th>Created</th><th><span className="sr">Actions</span></th></tr></thead>
                <tbody>{shown.map((n) => (
                  <tr key={n.id}>
                    <td><div className="cell"><button className="link" onClick={() => go('mesh', n.id)}>{n.name}</button></div><div className="mono faint cell" title={n.id}>{n.id}</div></td>
                    <td><Badge status={n.status} /></td>
                    <td className="muted" title={dateTime(n.conns_active_at ?? n.conns_inactive_at ?? undefined)}>{since(n)}</td>
                    <td className="muted">{ago(n.created_at)}</td>
                    <td className="end">
                      <RowPin pin={{ name: n.name, to: ['mesh', n.id] }} pins={pins} />
                      <IconButton label={`Rename ${n.name}`} onClick={() => setNaming({ node: n })}><Pencil size={15} /></IconButton>
                      <IconButton label={`Delete ${n.name}`} danger onClick={() => remove.start(n)}><Trash2 size={15} /></IconButton>
                    </td>
                  </tr>
                ))}</tbody>
              </table>
            </div>
          )}
        </Async>
      </Card>
      {naming && <NameDialog node={naming.node} others={all.filter((n) => n.id !== naming.node?.id)} onClose={() => setNaming(null)} />}
    </Page>
  );
}

const since = (n: MeshNode) => (n.conns_active_at ? ago(n.conns_active_at) : n.status === 'inactive' || !n.conns_inactive_at ? 'Never' : `Until ${ago(n.conns_inactive_at)}`);

function NameDialog({ node: given, others, onClose }: { node?: MeshNode; others: MeshNode[]; onClose: () => void }) {
  const account = useAccount();
  // As it was when the window opened, because it is loaded again meanwhile.
  const [node] = useState(given);
  const [name, setName] = useState(node?.name ?? '');
  const [ha, setHa] = useState(false);
  const made = useRef<string>(undefined);
  const [problem, setProblem] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const path = `/accounts/${account.id}/warp_connector`;
  const save = useAction(async () => {
    if (node) await patch(`${path}/${enc(node.id)}`, node, { name: name.trim() }, 'node');
    else {
      made.current = (await call<MeshNode>({ method: 'POST', path, body: { name: name.trim(), ...(ha ? { ha } : {}) } })).result?.id;
    }
  }, { success: node ? 'Node renamed' : 'Node created', refresh: [['mesh', account.id], ['mesh-node', account.id]], needs: NEEDS, inline: true, onDone: () => { onClose(); if (made.current) go('mesh', made.current); } });
  const submit = () => {
    const wrong = nodeProblem(name, others);
    setAttempt((n) => n + 1);
    setProblem(wrong);
    if (wrong) return;
    if (node && name.trim() === node.name) return onClose();
    save.mutate();
  };
  return (
    <Dialog title={node ? `Rename ${node.name}` : 'Create a Mesh node'} stay={save.isPending} onClose={() => { if (!save.isPending) onClose(); }} onSubmit={submit} footer={<><Button disabled={save.isPending} onClick={onClose}>Cancel</Button><Button type="submit" kind="primary" busy={save.isPending}>{node ? 'Rename' : 'Create node'}</Button></>}>
      <Field label="Name" hint={node ? 'Only the name changes. The node stays connected.' : 'For example the server that it runs on. The next page shows how to start it.'}><input value={name} placeholder="office-server" spellCheck={false} autoComplete="off" onChange={(e) => setName(e.target.value)} /></Field>
      {!node && <div className="row between"><div><div>Run it on several servers</div><div className="small muted">If the first server fails, another one takes over. All of them use the same command.</div></div><Switch label="Run it on several servers" checked={ha} onChange={setHa} /></div>}
      <FormError error={problem ?? save.error} attempt={attempt} />
    </Dialog>
  );
}

function useRemoveNode(onGone?: () => void) {
  const account = useAccount();
  const run = useAction(async (n: MeshNode) => {
    await call({ method: 'DELETE', path: `/accounts/${account.id}/warp_connector/${enc(n.id)}` });
    onGone?.();
  }, { success: 'Node deleted', refresh: [['mesh', account.id]], needs: NEEDS });
  const start = async (n: MeshNode) => {
    const live = n.status === 'healthy' || n.status === 'degraded';
    const yes = await ask({
      title: `Delete the node ${n.name}?`,
      body: `${live ? 'It is connected right now. ' : ''}Your devices no longer reach this server and the networks behind it, and it no longer reaches them. The software on the server stays until you remove it there.`,
      action: 'Delete node',
      typeToConfirm: n.name.length <= 40 ? n.name : 'delete',
    });
    if (yes) run.mutate(n);
  };
  return { start, busy: run.isPending };
}

/* ---------- One node ---------- */

type Tab = 'overview' | 'networks' | 'settings';
const TABS: [Tab, string][] = [['overview', 'Overview'], ['networks', 'Private networks'], ['settings', 'Settings']];

function NodePage({ id, at }: { id: string; at?: string }) {
  const account = useAccount(), tab = TABS.find(([t]) => t === at)?.[0] ?? 'overview';
  const path = `/accounts/${account.id}/warp_connector/${enc(id)}`;
  const node = useApi(['mesh-node', account.id, id], () => get<MeshNode>(path), { poll: 15_000 });
  const hosts = useApi(['mesh-node', account.id, id, 'hosts'], async () => (await get<MeshHost[] | null>(`${path}/connections`)) ?? [], { poll: 15_000 });
  const back = { label: 'Mesh nodes', onClick: () => go('mesh') };
  const n = node.data;
  if (!n) return <Page title={node.error ? 'Mesh node' : '\u00a0'} back={back}>{node.error ? <ErrorBox error={node.error} retry={() => node.refetch()} bare needs={NEEDS} /> : <Card><Async query={node}>{() => null}</Async></Card>}</Page>;
  const idle = hosts.data ? !hosts.data.length : n.status === 'inactive' || n.status === 'down';
  const run = <RunCard node={n} waiting={idle} />;
  return (
    <Page
      back={back}
      title={n.name}
      sub={<span className="net-sub"><Badge status={n.status} /><span className="mono">{n.id}</span><button className="net-copy" aria-label="Copy node ID" title="Copy node ID" onClick={() => copy(n.id, 'Node ID copied')}><Copy size={13} /></button></span>}
      part={TABS.find(([t]) => t === at)?.[1]}
    >
      <Tabs value={tab} onChange={(t) => go('mesh', id, t)} tabs={TABS} />
      {tab === 'networks' && <OwnRoutes id={id} node />}
      {tab === 'settings' && <NodeSettings node={n} />}
      {tab === 'overview' && idle && run}
      {tab === 'overview' && <Card title={<><h2>Servers that run it</h2>{!!hosts.data?.length && <span className="count">{num(hosts.data.length)}</span>}</>}>
        <Async query={hosts} rows={2} needs={NEEDS}>
          {(list) => !list.length ? <p className="net-quiet">{STATE[n.status] === STATE.inactive ? 'No server has connected yet.' : `No server is connected. The last one left ${ago(n.conns_inactive_at ?? undefined)}.`}</p> : (
            <div className="table-wrap">
              <table>
                <thead><tr><th>Server</th><th>Role</th><th>Version</th><th>Address</th><th>Data centers</th><th>Running since</th>{list.some((h) => h.ha_status === 'passive') && <th><span className="sr">Actions</span></th>}</tr></thead>
                <tbody>{list.map((h) => (
                  <tr key={h.id}>
                    <td><div>{platform(h.arch) || 'Linux'}</div><div className="mono faint cell" title={h.id}>{h.id}</div></td>
                    <td>{h.ha_status ? (ROLE[h.ha_status] ?? h.ha_status) : dash}</td>
                    <td className="mono">{h.version ?? h.conns?.[0]?.client_version ?? dash}</td>
                    <td><div className="mono cell">{unique((h.conns ?? []).map((c) => c.origin_ip)).join(', ') || dash}</div></td>
                    <td className="mono">{unique((h.conns ?? []).map((c) => c.colo_name)).join(', ') || dash}</td>
                    <td className="muted" title={dateTime(h.run_at)}>{ago(h.run_at)}</td>
                    {list.some((x) => x.ha_status === 'passive') && <td className="end">{h.ha_status === 'passive' && <TakeOver id={id} host={h} name={`${platform(h.arch) || 'Linux'} (${h.id.slice(0, 8)})`} />}</td>}
                  </tr>
                ))}</tbody>
              </table>
            </div>
          )}
        </Async>
      </Card>}
      {tab === 'overview' && !idle && run}
    </Page>
  );
}

function NodeSettings({ node: n }: { node: MeshNode }) {
  const nodes = useNodes(), [renaming, setRenaming] = useState(false), remove = useRemoveNode(() => leave(['mesh', n.id], 'mesh'));
  return (
    <>
      <MeshSettings id={n.id}><Setting title="Name in Cloudflare" action={<Button onClick={() => setRenaming(true)}><Pencil size={14} /> Rename</Button>}>{n.name}</Setting></MeshSettings>
      <MeshNames id={n.id} />
      <Card><Setting title="Delete this node" action={<Button kind="danger" busy={remove.busy} onClick={() => remove.start(n)}><Trash2 size={14} /> Delete node</Button>}>Your devices no longer reach this server and the networks behind it. The software on the server stays until you remove it there.</Setting></Card>
      <p className="small muted">Created {ago(n.created_at)}.</p>
      {renaming && <NameDialog node={n} others={(nodes.data ?? []).filter((x) => x.id !== n.id)} onClose={() => setRenaming(false)} />}
    </>
  );
}

const MASK = '•'.repeat(24);

/** The token is fetched only when it is shown or copied, and only this card remembers it while it is shown. */
function RunCard({ node, waiting }: { node: MeshNode; waiting: boolean }) {
  const account = useAccount();
  const [system, setSystem] = useState<Linux>('debian');
  const [token, setToken] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const withToken = async (use: (token: string) => unknown) => {
    setBusy(true);
    try {
      await use(token ?? readToken(await get<unknown>(`/accounts/${account.id}/warp_connector/${enc(node.id)}/token`)));
    } catch (e) {
      toast.error(e instanceof CfError && e.denied ? `Your API token cannot read the token of this node. It needs the permission ${permissionName(NEEDS, 'Edit')}.` : explain(e));
    }
    setBusy(false);
  };
  const line = (command: string, what: string) => <div className="net-command"><code>{command}</code><span className="row"><Button aria-label={`Copy ${what}`} onClick={() => copy(command, 'Command copied')}><Copy size={14} /> Copy</Button></span></div>;
  return (
    <Card title={waiting ? 'Start this node' : 'Run it on another server'} actions={<Segmented label="Kind of Linux" options={LINUXES} value={system} onChange={setSystem} />} pad>
      <ol className="net-steps">
        <li>
          First, your account needs a device profile for Mesh nodes that uses MASQUE and Include mode with 100.96.0.0/12. <button className="link go" onClick={() => bridge.openExternal(DOCS)}>Read what to set</button>
          <div className="trust-warn trust-under"><TriangleAlert size={16} /><div>Without one, all traffic of this server can go through Cloudflare, and you can lose your connection to it.</div></div>
        </li>
        <li>Install the software on a Linux server.{system === 'fedora' && ' Red Hat 9 and later need EPEL first.'}{line(INSTALL[system], 'the command to install')}</li>
        <li>Only if other computers should be reachable through this server, allow it to pass their traffic on.{line(FORWARD, 'the command to pass traffic on')}</li>
        <li>
          Connect the server.
          <div className="net-command">
            <code className={token ? '' : 'masked'}>{connectCommand(token ?? MASK)}</code>
            <span className="row">
              <Button busy={busy && !token} onClick={() => (token ? setToken(null) : withToken(setToken))}>{token ? <><EyeOff size={14} /> Hide</> : <>{!busy && <Eye size={14} />} Show</>}</Button>
              <Button kind="primary" disabled={busy} onClick={() => withToken((value) => copy(connectCommand(value), 'Command copied, with the token in it', true))}><Copy size={14} /> Copy command</Button>
            </span>
          </div>
        </li>
      </ol>
      <div className="row between wrap net-foot">
        {waiting ? <span className="row small muted"><LoaderCircle size={14} className="spin" /> Waiting for the connection. This page updates by itself.</span> : <span className="small muted">Several servers work only if the node was made for that.</span>}
        <span className="small muted">Anyone who has the token can join your network as this node. If it got out, delete the node and create a new one.</span>
      </div>
    </Card>
  );
}
