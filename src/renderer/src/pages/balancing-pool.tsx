import { Pencil, Plus, Trash2, TriangleAlert } from 'lucide-react';
import { useState } from 'react';
import { useAccount, useZones } from '../lib/account';
import { call, enc, get, useAction, useApi } from '../lib/api';
import { isPrivate, ORIGIN_STEERING, poolEffect, readServers, serverForm, serverOf, serverProblem, shares, STATES, toSend, upText, type Origin, type Pool, type PoolHealth, type ServerForm } from '../lib/balancing';
import { fresh, patch, useOpened } from '../lib/careful';
import { ms } from '../lib/data-metrics';
import { ago, dash, dateTime, num } from '../lib/format';
import { leave } from '../lib/leave';
import { listed } from '../lib/members';
import { pct } from '../lib/ranges';
import { go } from '../lib/route';
import { monitorName, reasonOf, regionName, REGIONS } from '../lib/server-checks';
import { zoneFor } from '../lib/tunnel';
import { ask, Async, Badge, Button, Card, Empty, Field, IconButton, Page, Switch, Tabs } from '../ui/kit';
import { Choices } from '../ui/steps';
import { healthKey, openBalancer, openPool, POOLS, POOLS_NEED as NEEDS, StateBadge, useHealth, usePools, type Checked } from './balancing-parts';
import { HealthLog } from './balancing-log';
import { openMonitor, useMonitors } from './balancing-monitor';
import { ChangeDialog } from './compute-forms';
import type { ItemProps } from './registry';
import { Regions } from './server-check-form';

type Tab = 'servers' | 'log' | 'settings';
const TABS: [Tab, string][] = [['servers', 'Servers'], ['log', 'Log'], ['settings', 'Settings']];

/** Load balancers that use a pool, of all domains of the account. */
interface Reference { reference_type?: string; resource_id: string; resource_name: string; resource_type: string }
const useUsers = (id: string) => {
  const account = useAccount();
  return useApi(['pool-users', account.id, id], async () => ((await get<Reference[] | null>(`/accounts/${account.id}/load_balancers/pools/${enc(id)}/references`)) ?? []).filter((r) => r.resource_type === 'load_balancer'));
};

export function PoolPage({ id, tab: at }: ItemProps) {
  const { query, pools } = usePools(), pool = pools.find((p) => p.id === id), checked = useHealth(pool ? [pool] : [], 60_000).get(id), tab = TABS.find(([t]) => t === at)?.[0] ?? 'servers';
  const [adding, setAdding] = useState(false), health = checked?.health;
  return (
    <Page
      title={pool?.name ?? (query.data ? id : undefined)} back={{ label: 'Pools', onClick: () => go('load-balancing', POOLS.id) }} part={TABS.find(([t]) => t === at)?.[1]}
      sub={health && <span className="row"><Badge status={STATES[health.state][0]} label={STATES[health.state][1]} /><span className="truncate">{upText(health)}{pool?.description && `. ${pool.description}`}</span></span>}
      actions={pool && tab === 'servers' && <Button kind="primary" onClick={() => setAdding(true)}><Plus size={15} /> Add server</Button>}
    >
      <Tabs tabs={TABS} value={tab} onChange={(t) => openPool(id, t)} />
      <Async query={query} bare needs={NEEDS}>
        {() => !pool ? <Card><Empty title="This pool no longer exists" action={<Button onClick={() => go('load-balancing', POOLS.id)}>Show all pools</Button>}>It may have been deleted since the list was loaded.</Empty></Card>
          : tab === 'log' ? <HealthLog pools={[id]} /> : tab === 'settings' ? <Settings pool={pool} health={health} /> : <Servers pool={pool} checked={checked} />}
      </Async>
      {adding && pool && <ServerDialog pool={pool} health={health} onClose={() => setAdding(false)} />}
    </Page>
  );
}

/** Changes the servers of a pool. The list is always sent as a whole, so `seen` has to be the pool that the change was made from. */
function useServers(pool: Pool) {
  const account = useAccount(), { key } = usePools(), path = `/accounts/${account.id}/load_balancers/pools/${enc(pool.id)}`;
  return { path, refresh: [key, healthKey(account.id, pool.id)], save: (origins: Origin[], seen: Pool) => patch(path, seen, { origins: toSend(origins) }, 'pool') };
}

/* ---------- Servers ---------- */

const statesOf = (health?: PoolHealth) => health?.servers.map((s) => s.state) ?? [];
function Servers({ pool, checked }: { pool: Pool; checked?: Checked }) {
  const origins = pool.origins ?? [], health = checked?.health, states = statesOf(health), { save, refresh } = useServers(pool), [editing, setEditing] = useState<{ pool: Pool; at: number }>();
  const policy = pool.origin_steering?.policy ?? 'random', parts = shares(origins, origins.map((o, i) => states[i] ?? (o.enabled === false ? 'off' : 'unknown')));
  const change = useAction(({ next, seen }: { next: Origin[]; seen: Pool; done: string }) => save(next, seen), { success: (v) => v.done, refresh, needs: NEEDS });
  const nameOf = (o: Origin) => o.name || o.address || 'this server';
  const toggle = async (i: number, on: boolean) => {
    const o = origins[i], next = origins.map((x, n) => (n === i ? { ...x, enabled: on } : x)), effect = on ? null : poolEffect(pool, next, states);
    const yes = on || (await ask({ title: `Take ${nameOf(o)} out?`, body: <><p>It gets no new visitors from this pool, and is not tested. Visitors who are kept on one server can still finish there, if the load balancer gives them time for it.</p>{effect && <p style={{ marginTop: 10 }}>{effect}</p>}</>, action: 'Take server out' }));
    if (yes) change.mutate({ next, seen: pool, done: `${nameOf(o)} is ${on ? 'back in the pool' : 'out of the pool'}` });
  };
  const remove = async (i: number) => {
    const o = origins[i], next = origins.filter((_, n) => n !== i), effect = poolEffect(pool, next, states);
    if (await ask({ title: `Remove ${nameOf(o)} from the pool?`, body: <><p>It gets no more visitors from this pool. To take it out only for a while, switch it off instead.</p>{effect && <p style={{ marginTop: 10 }}>{effect}</p>}</>, action: 'Remove server' })) change.mutate({ next, seen: pool, done: `${nameOf(o)} removed` });
  };
  return (
    <div className="stack">
      <Trouble pool={pool} checked={checked} />
      <Card title={<><h2>Servers</h2>{origins.length > 0 && <span className="count">{origins.length}</span>}</>}>
        {!origins.length ? <Empty title="No servers yet">Add at least one server. Without one, load balancers skip this pool.</Empty> : (
          <div className="table-wrap">
            <table>
              <thead><tr><th>Server</th><th>State</th><th>Answer</th><th className="num">Time</th><th className="num">{policy === 'random' ? 'Share' : 'Weight'}</th><th>On</th><th><span className="sr">Actions</span></th></tr></thead>
              <tbody>
                {origins.map((o, i) => {
                  const h = health?.servers[i], reason = h?.state === 'down' ? reasonOf(h.reason) : null;
                  return (
                    <tr key={`${o.address} ${o.name}`}>
                      <td><div className="cell">{nameOf(o)}</div><div className="small faint mono cell" title={o.address}>{o.address}{o.port ? `:${o.port}` : ''}</div>{o.header?.Host?.[0] && <div className="small muted cell">As {o.header.Host[0]}</div>}</td>
                      <td><StateBadge state={h?.state} />{reason && <div className="small muted">{reason.text}</div>}{h && h.of > 1 && h.up !== h.of && <div className="small muted">{h.up} of {h.of} places reach it</div>}</td>
                      <td>{h?.code ? h.code : <span className="faint">{dash}</span>}</td>
                      <td className="num">{h && h.time !== null ? ms(Math.round(h.time)) : <span className="faint">{dash}</span>}</td>
                      <td className="num">{policy === 'random' ? <span className="lb-share" title={`Weight ${o.weight ?? 1}`}><span><i style={{ width: `${(parts[i] ?? 0) * 100}%` }} /></span>{pct(parts[i] === null ? null : parts[i]! * 100)}</span> : (o.weight ?? 1)}</td>
                      <td><Switch label={`On: ${nameOf(o)}`} checked={o.enabled !== false} disabled={change.isPending} onChange={(on) => toggle(i, on)} /></td>
                      <td className="end"><IconButton label={`Edit ${nameOf(o)}`} disabled={change.isPending} onClick={() => setEditing({ pool, at: i })}><Pencil size={15} /></IconButton><IconButton danger label={`Remove ${nameOf(o)}`} disabled={change.isPending} onClick={() => remove(i)}><Trash2 size={15} /></IconButton></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        {origins.length > 0 && <div className="table-foot"><span>{policy === 'random' ? 'The share follows from the weights of the servers that are up now.' : `How a server is chosen: ${(ORIGIN_STEERING.find(([p]) => p === policy)?.[1] ?? policy).toLowerCase()}. So nobody can say before which share it gets.`}</span></div>}
      </Card>
      <Places checked={checked} />
      <Users id={pool.id} />
      {editing && <ServerDialog {...editing} health={health} onClose={() => setEditing(undefined)} />}
    </div>
  );
}

/** What is wrong now, and what to do about it. */
function Trouble({ pool, checked }: { pool: Pool; checked?: Checked }) {
  const health = checked?.health;
  if (checked?.error) return <p className="ai-quiet">Could not load how the servers are. {checked.error.message}</p>;
  if (!health) return null;
  const down = (pool.origins ?? []).flatMap((o, i) => (health.servers[i].state === 'down' ? [{ o, reason: reasonOf(health.servers[i].reason) }] : []));
  if (health.state === 'unwatched') return <div className="mv-warn"><TriangleAlert size={16} /><div className="grow">Nobody tests these servers, because the pool has no monitor. Visitors are sent here also while the servers are down.</div><Button onClick={() => openPool(pool.id, 'settings')}>Choose a monitor</Button></div>;
  if (health.state === 'off') return <div className="mv-warn"><TriangleAlert size={16} /><div className="grow">This pool is off, so load balancers skip it and its servers are not tested.</div><Button onClick={() => openPool(pool.id, 'settings')}>Open settings</Button></div>;
  if (!down.length && health.state !== 'down') return null;
  return (
    <div className={health.state === 'down' ? 'mv-warn mv-bad' : 'mv-warn'} role="status">
      <TriangleAlert size={16} />
      <div>
        <strong>{health.state === 'down' ? `This pool is down: ${upText(health)}` : `This pool still works: ${upText(health)}`}</strong>
        {down.map(({ o, reason }) => <p key={o.address}>{o.name || o.address}: {reason ? `${reason.text}. ${reason.help}` : 'Cloudflare does not say why it failed.'}</p>)}
        {health.state === 'down' && <p>Load balancers send visitors to their next pool, or to the fallback pool.</p>}
      </div>
    </div>
  );
}

const FIRST = 10;
function Places({ checked }: { checked?: Checked }) {
  const [all, setAll] = useState(false), places = checked?.places ?? [];
  if (places.length < 2) return null;
  const sorted = [...places].sort((a, b) => Number(a.healthy) - Number(b.healthy)), shown = all ? sorted : sorted.slice(0, FIRST);
  return (
    <Card title={<><h2>Seen from</h2><span className="count">{places.length} places</span></>}>
      <div className="table-wrap">
        <table>
          <thead><tr><th>Place</th><th>Pool</th><th>Servers that failed there</th><th className="num">Fastest answer</th></tr></thead>
          <tbody>
            {shown.map((p) => {
              const bad = p.servers.filter((s) => !s.seen.healthy), times = p.servers.flatMap((s) => (s.seen.healthy && s.seen.time !== null ? [s.seen.time] : []));
              return <tr key={p.region}><td>{regionName(p.region)}</td><td><Badge status={p.healthy ? 'healthy' : 'critical'} label={p.healthy ? 'Healthy' : 'Down'} /></td><td>{bad.length ? bad.map((s) => <div key={s.address} className="cell" title={s.address}>{s.address}{reasonOf(s.seen.reason) && <span className="muted">, {reasonOf(s.seen.reason)!.text.toLowerCase()}</span>}</div>) : <span className="faint">None</span>}</td><td className="num">{times.length ? ms(Math.round(Math.min(...times))) : dash}</td></tr>;
            })}
          </tbody>
        </table>
      </div>
      {places.length > FIRST && <div className="table-foot"><span>Places where something fails come first.</span><Button onClick={() => setAll(!all)}>{all ? 'Show fewer' : `Show all ${places.length}`}</Button></div>}
    </Card>
  );
}

function Users({ id }: { id: string }) {
  const query = useUsers(id), zones = useZones().data ?? [];
  return (
    <Card title="Load balancers that use this pool">
      <Async query={query} rows={2} needs={NEEDS}>
        {(list) => !list.length ? <p className="muted" style={{ padding: '0 20px 18px' }}>None. Add this pool to a load balancer in the tab “Load balancing” of a domain, so that visitors get here.</p> : (
          <ul className="mv-lines">{list.map((r) => { const zone = zoneFor(r.resource_name, zones); return <li key={r.resource_id}><span className="what">{zone ? <button type="button" className="link" onClick={() => openBalancer(zone, r.resource_id)}>{r.resource_name}</button> : r.resource_name}</span></li>; })}</ul>
        )}
      </Async>
    </Card>
  );
}

function useNetworks(wanted: boolean) {
  const account = useAccount();
  return useApi(['virtual-networks', account.id], () => get<{ id: string; name: string }[]>(`/accounts/${account.id}/teamnet/virtual_networks`, { is_deleted: false }), { enabled: wanted });
}

function ServerDialog({ pool: now, health, at, onClose }: { pool: Pool; health?: PoolHealth; at?: number; onClose: () => void }) {
  // A server is known only by its place in the list, so the form belongs to the list that it was opened from.
  const pool = useOpened(now), origins = pool.origins ?? [], old = at === undefined ? undefined : origins[at], others = origins.filter((_, i) => i !== at), { save, refresh } = useServers(pool), [start] = useState(() => serverForm(old)), [f, setForm] = useState<ServerForm>(start);
  const set = (change: Partial<ServerForm>) => setForm((x) => ({ ...x, ...change })), inside = isPrivate(f.address) || !!f.network, networks = useNetworks(inside).data ?? [];
  const next = () => (at === undefined ? [...origins, serverOf(f)] : origins.map((o, i) => (i === at ? serverOf(f, o) : o)));
  const weights = [...others.filter((o) => o.enabled !== false).map((o) => o.weight ?? 1), Number(f.weight) || 0], part = weights.at(-1)! / (weights.reduce((a, b) => a + b, 0) || 1);
  const sure = async () => {
    const moved = !!old && (old.address !== f.address.trim() || String(old.port || '') !== f.port.trim() || (old.header?.Host?.[0] ?? '') !== f.host.trim()), live = pool.enabled !== false && old?.enabled !== false;
    if (!live || (!moved && old)) return true;
    return ask({ title: old ? `Send visitors to ${f.address.trim()}?` : `Add ${f.name.trim() || f.address.trim()} to ${pool.name}?`, body: `${old ? 'Visitors of this server get to the new address within seconds.' : 'It gets a share of the visitors within seconds.'}${pool.monitor || pool.monitor_group ? ' Until the first check has passed, the server counts as down.' : ' This pool has no monitor, so nobody notices if the server does not answer.'}`, action: old ? 'Save server' : 'Add server', safe: true });
  };
  return (
    <ChangeDialog title={old ? `Edit ${old.name || old.address}` : 'Add server'} action={old ? 'Save server' : 'Add server'} success={old ? 'Server saved' : 'Server added'} needs={NEEDS} refresh={refresh} onClose={onClose} problem={() => serverProblem(f, others)} same={() => !!old && JSON.stringify(f) === JSON.stringify(start)} sure={sure} send={() => save(next(), pool)}>
      <div className="mv-pair">
        <Field label="Name"><input value={f.name} spellCheck={false} placeholder="web-1" onChange={(e) => set({ name: e.target.value })} /></Field>
        <Field label="Address" hint="An IP address, or a hostname that Cloudflare does not proxy."><input className="mono" value={f.address} spellCheck={false} placeholder="203.0.113.10" onChange={(e) => set({ address: e.target.value })} /></Field>
        <Field label="Weight" hint={`From 0 to 1. ${(pool.origin_steering?.policy ?? 'random') === 'random' ? `With this, it gets ${pct(part * 100)} of the pool’s visitors while all servers are up.` : 'A server with 0 gets no visitors.'}`}><input inputMode="decimal" value={f.weight} onChange={(e) => set({ weight: e.target.value })} /></Field>
        <Field label="Port (optional)" hint="Empty uses the port that the visitor asked for."><input inputMode="numeric" value={f.port} onChange={(e) => set({ port: e.target.value })} /></Field>
      </div>
      <Field label="Host header (optional)" hint="For servers that know several sites. A subdomain of one of your domains, or a name that leads to this address."><input className="mono" value={f.host} spellCheck={false} placeholder="app.example.com" onChange={(e) => set({ host: e.target.value })} /></Field>
      {inside && <Field label="Virtual network" hint="Needed for an address of a private network, which Cloudflare reaches through a tunnel."><select value={f.network} onChange={(e) => set({ network: e.target.value })}><option value="">Choose one</option>{f.network && !networks.some((n) => n.id === f.network) && <option>{f.network}</option>}{networks.map((n) => <option key={n.id} value={n.id}>{n.name}</option>)}</select></Field>}
      {at === undefined && health?.state === 'down' && <p className="small muted">The pool is down now. It works again as soon as it has {num(health.need)} healthy {health.need === 1 ? 'server' : 'servers'}.</p>}
    </ChangeDialog>
  );
}

/* ---------- Settings ---------- */

type Part = 'name' | 'need' | 'monitor' | 'steering' | 'shedding' | 'place' | 'email';
function Settings({ pool, health }: { pool: Pool; health?: PoolHealth }) {
  const account = useAccount(), { key } = usePools(), { monitors } = useMonitors(), users = useUsers(pool.id).data ?? [], [open, setOpen] = useState<{ part: Part; was: Pool }>(), path = `/accounts/${account.id}/load_balancers/pools/${enc(pool.id)}`;
  const refresh = [key, healthKey(account.id, pool.id)], names = listed(users.map((u) => u.resource_name)), shed = pool.load_shedding, monitor = monitors.find((m) => m.id === pool.monitor);
  const toggle = useAction((enabled: boolean) => patch(path, pool, { enabled }, 'pool'), { success: (on) => (on ? 'Pool turned on' : 'Pool turned off'), refresh, needs: NEEDS });
  const remove = useAction(async () => {
    await fresh(path, pool, { origins: 0 }, 'pool');
    return call({ method: 'DELETE', path });
  }, { success: 'Pool deleted', refresh: [key], needs: NEEDS, onDone: () => leave(['load-balancing', POOLS.id, pool.id], 'load-balancing', POOLS.id) });
  const row = (title: string, text: string, part: Part, label?: string) => <div className="setting"><div className="grow"><h3>{title}</h3><p className="break">{text}</p></div>{label && <Button onClick={() => setOpen({ part, was: pool })}><Pencil size={14} /> {label}</Button>}</div>;
  // A form belongs to the pool as it was when it opened.
  const was = open?.was ?? pool, form = { pool: was, save: (change: Partial<Pool>) => patch(path, was, change, 'pool'), refresh, onClose: () => setOpen(undefined) };
  return (
    <div className="stack">
      <Card>
        <div className="setting">
          <div className="grow"><h3>Use this pool</h3><p>{pool.enabled === false ? 'Off. Load balancers skip it, and its servers are not tested.' : 'Load balancers can send visitors here.'}</p></div>
          <Switch label="Use this pool" checked={pool.enabled !== false} disabled={toggle.isPending} onChange={async (on) => { if (on || (await ask({ title: `Turn off the pool ${pool.name}?`, body: `${names ? `${names} ${users.length === 1 ? 'uses' : 'use'} it. ` : ''}Load balancers stop sending visitors here, and use their next pool or the fallback pool. If this is the only pool of a load balancer, visitors can no longer open the site.`, action: 'Turn off pool' }))) toggle.mutate(on); }} />
        </div>
        {row('Health monitor', pool.monitor_group ? 'A group of monitors. It can only be changed in Cloudflare.' : pool.monitor ? `${monitor ? monitorName(monitor) : 'A monitor'}, from ${pool.check_regions?.length ? listed(pool.check_regions.map(regionName)) : 'every data center of Cloudflare'}.` : 'None, so nobody notices when a server is down.', 'monitor', pool.monitor_group ? undefined : 'Change monitor')}
        {row('Healthy servers needed', `${num(pool.minimum_origins ?? 1)}. With fewer, the pool counts as down and gets no visitors.`, 'need', 'Change number')}
        {row('How a server is chosen', ORIGIN_STEERING.find(([id]) => id === (pool.origin_steering?.policy || 'random'))?.[2] ?? pool.origin_steering!.policy!, 'steering', 'Change')}
        {row('Send some visitors elsewhere', shed?.mode === 'dynamic' ? `Automatically, when the servers report a load above ${num(shed.target_load)}.` : shed?.default_percent || shed?.session_percent ? `${num(shed.default_percent ?? 0)}% of new visitors, and ${num(shed.session_percent ?? 0)}% of those who are already kept on a server.` : 'No. You can use it to take some load off a pool before it is too much.', 'shedding', 'Change')}
        {row('Place on the map', pool.latitude != null && pool.longitude != null ? `${pool.latitude}, ${pool.longitude}` : 'Not set. Only load balancers that choose the nearest pool need it.', 'place', 'Change place')}
        {row('Name and note', [pool.name, pool.description].filter(Boolean).join('. '), 'name', 'Change')}
      </Card>
      <Card>
        <div className="setting"><div className="grow"><h3>Tell me when something goes down</h3><p>Cloudflare can send a mail, or call an address of yours, when a pool or a server changes its state.</p></div><Button onClick={() => go('notifications', 'alerts')}>Open notifications</Button></div>
        {pool.notification_email && row('Mail from the pool itself', `${pool.notification_email}. This is the old way, which Cloudflare replaced by notifications.`, 'email', 'Change')}
      </Card>
      <Card>
        <div className="setting">
          <div className="grow"><h3>Delete this pool</h3><p>{users.length ? `${names} ${users.length === 1 ? 'uses' : 'use'} it. Cloudflare keeps a pool while a load balancer uses it, also for a region or as the fallback pool.` : 'The servers themselves stay as they are.'}</p></div>
          <Button kind="danger" busy={remove.isPending} disabled={users.length > 0} onClick={async () => { if (await ask({ title: `Delete the pool ${pool.name}?`, body: 'Its servers and settings are deleted here. This cannot be undone.', action: 'Delete pool', typeToConfirm: pool.name.length <= 40 ? pool.name : 'delete' })) remove.mutate(); }}><Trash2 size={14} /> Delete pool</Button>
        </div>
      </Card>
      <p className="small muted">{pool.created_on && <>Created {ago(pool.created_on)}</>}{pool.modified_on && <>, changed <span title={dateTime(pool.modified_on)}>{ago(pool.modified_on)}</span></>}</p>
      {open?.part === 'name' && <NameDialog {...form} />}
      {open?.part === 'need' && <NeedDialog {...form} health={health} />}
      {open?.part === 'monitor' && <MonitorChoice {...form} />}
      {open?.part === 'steering' && <SteeringDialog {...form} />}
      {open?.part === 'shedding' && <SheddingDialog {...form} />}
      {open?.part === 'place' && <PlaceDialog {...form} />}
      {open?.part === 'email' && <EmailDialog {...form} />}
    </div>
  );
}

interface FormProps { pool: Pool; save: (change: Partial<Pool>) => Promise<unknown>; refresh: unknown[][]; onClose: () => void }
const NAME = /^[\w-]+$/;

function NameDialog({ pool, save, ...form }: FormProps) {
  const [name, setName] = useState(pool.name), [note, setNote] = useState(pool.description ?? '');
  return (
    <ChangeDialog {...form} title="Name and note" action="Save" success="Pool saved" needs={NEEDS} problem={() => (NAME.test(name.trim()) ? null : 'Use only letters, numbers, hyphens and underscores in the name.')} same={() => name.trim() === pool.name && note.trim() === (pool.description ?? '')} send={() => save({ name: name.trim(), description: note.trim() })}>
      <Field label="Name"><input value={name} spellCheck={false} onChange={(e) => setName(e.target.value)} /></Field>
      <Field label="Note (optional)"><input value={note} onChange={(e) => setNote(e.target.value)} /></Field>
    </ChangeDialog>
  );
}

function NeedDialog({ pool, save, health, ...form }: FormProps & { health?: PoolHealth }) {
  const [text, setText] = useState(String(pool.minimum_origins ?? 1)), need = Number(text), on = (pool.origins ?? []).filter((o) => o.enabled !== false).length;
  const sure = async () => !health || health.state === 'off' || (need <= on && (need <= health.up || !['healthy', 'degraded'].includes(health.state))) || ask({ title: `Need ${need} healthy servers?`, body: `Only ${need > on ? `${on} of its servers are on` : `${health.up} are healthy now`}, so the pool counts as down right after this. Load balancers then use their next pool, or the fallback pool.`, action: 'Save number' });
  return (
    <ChangeDialog {...form} title="Healthy servers needed" action="Save number" success="Number saved" needs={NEEDS} problem={() => (/^\d+$/.test(text.trim()) && need >= 1 ? null : 'Enter a whole number, at least 1.')} same={() => need === (pool.minimum_origins ?? 1)} sure={sure} send={() => save({ minimum_origins: need })}>
      <Field label="At least this many have to be healthy" hint={`The pool has ${on} ${on === 1 ? 'server' : 'servers'} that ${on === 1 ? 'is' : 'are'} on. A higher number protects the last servers from more visitors than they can take.`}><input inputMode="numeric" value={text} onChange={(e) => setText(e.target.value)} /></Field>
    </ChangeDialog>
  );
}

function MonitorChoice({ pool, save, ...form }: FormProps) {
  const { monitors, missing } = useMonitors(), [id, setId] = useState(pool.monitor ?? ''), [regions, setRegions] = useState(pool.check_regions ?? []);
  const same = id === (pool.monitor ?? '') && JSON.stringify(regions) === JSON.stringify(pool.check_regions ?? []), chosen = monitors.find((m) => m.id === id);
  const sure = () => (id ? id === pool.monitor || pool.enabled === false ? Promise.resolve(true) : ask({ title: 'Test this pool with another monitor?', body: 'Until the first checks have passed, its servers count as down, and load balancers use another pool for a moment. A server that does not pass gets no more visitors.', action: 'Save monitor' }) : ask({ title: 'Stop testing this pool?', body: 'Visitors are then sent to its servers also while they are down.', action: 'Stop testing' }));
  return (
    <ChangeDialog {...form} title="Health monitor" action="Save monitor" success="Monitor saved" needs={NEEDS} same={() => same} sure={sure} send={() => save({ ...(id !== (pool.monitor ?? '') && { monitor: id }), ...(JSON.stringify(regions) !== JSON.stringify(pool.check_regions ?? []) && { check_regions: regions.length ? regions : null }) })}>
      <Field label="Monitor" hint={missing ?? (monitors.length ? undefined : 'There is no monitor yet. Add one under Monitors first.')}><select value={id} onChange={(e) => setId(e.target.value)}><option value="">None</option>{id && !chosen && <option value={id}>{id}</option>}{monitors.map((m) => <option key={m.id} value={m.id}>{monitorName(m)}</option>)}</select></Field>
      {chosen && <p className="small"><button type="button" className="link go" onClick={() => { form.onClose(); openMonitor(chosen.id); }}>Open {monitorName(chosen)}</button></p>}
      {id && <Regions value={regions} onChange={setRegions} options={REGIONS} none="Without a choice, every data center tests your servers, which needs the Enterprise plan." />}
    </ChangeDialog>
  );
}

function SteeringDialog({ pool, save, ...form }: FormProps) {
  const now = pool.origin_steering?.policy || 'random', [policy, setPolicy] = useState(now);
  return (
    <ChangeDialog {...form} title="How a server is chosen" action="Save" success="Saved" needs={NEEDS} same={() => policy === now} send={() => save({ origin_steering: { ...pool.origin_steering, policy } })}>
      <Choices label="For each new visitor of this pool" value={policy} onChange={setPolicy} options={ORIGIN_STEERING} />
      <p className="small muted">Visitors that a load balancer keeps on one server stay there.</p>
    </ChangeDialog>
  );
}

function SheddingDialog({ pool, save, ...form }: FormProps) {
  const old = pool.load_shedding, dynamic = old?.mode === 'dynamic', [fresh, setFresh] = useState(String(old?.default_percent ?? 0)), [kept, setKept] = useState(String(old?.session_percent ?? 0)), [policy, setPolicy] = useState(old?.default_policy ?? 'random');
  const right = (t: string) => t.trim() !== '' && Number(t) >= 0 && Number(t) <= 100;
  const sure = async () => (Number(fresh) < 100 && Number(kept) < 50) || ask({ title: 'Send that many visitors elsewhere?', body: `${fresh}% of new visitors and ${kept}% of those who are kept on a server go to other pools. Check that those can take them.`, action: 'Save' });
  return (
    <ChangeDialog {...form} title="Send some visitors elsewhere" action="Save" success="Saved" needs={NEEDS} problem={() => (right(fresh) && right(kept) ? null : 'Enter numbers from 0 to 100.')} same={() => !dynamic && Number(fresh) === (old?.default_percent ?? 0) && Number(kept) === (old?.session_percent ?? 0) && policy === (old?.default_policy ?? 'random')} sure={sure}
      send={() => save({ load_shedding: { default_percent: Number(fresh), default_policy: policy, session_percent: Number(kept), session_policy: 'hash' } })}>
      {dynamic && <div className="note-box"><span>This pool sheds visitors by the load that its servers report. Saving here replaces that with fixed numbers.</span></div>}
      <div className="mv-pair">
        <Field label="Percent of new visitors"><input inputMode="decimal" value={fresh} onChange={(e) => setFresh(e.target.value)} /></Field>
        <Field label="Percent of visitors kept on a server" hint="They can lose what is stored only on that server, such as a cart."><input inputMode="decimal" value={kept} onChange={(e) => setKept(e.target.value)} /></Field>
      </div>
      <Field label="Which new visitors"><select value={policy} onChange={(e) => setPolicy(e.target.value)}><option value="random">Any requests</option><option value="hash">Always the same IP addresses</option></select></Field>
      <p className="small muted">They go to the next pool of the load balancer. If there is none, nothing changes for them.</p>
    </ChangeDialog>
  );
}

function PlaceDialog({ pool, save, ...form }: FormProps) {
  const [lat, setLat] = useState(String(pool.latitude ?? '')), [long, setLong] = useState(String(pool.longitude ?? '')), within = (t: string, most: number) => /^-?\d+(\.\d+)?$/.test(t.trim()) && Math.abs(Number(t)) <= most;
  return (
    <ChangeDialog {...form} title="Place on the map" action="Save place" success="Place saved" needs={NEEDS} problem={() => (within(lat, 90) && within(long, 180) ? null : 'Enter both numbers: the latitude from -90 to 90, and the longitude from -180 to 180.')} same={() => lat.trim() === String(pool.latitude ?? '') && long.trim() === String(pool.longitude ?? '')} send={() => save({ latitude: Number(lat), longitude: Number(long) })}>
      <p className="muted">Where the servers stand. Load balancers with the steering “Nearest” compare it with the place of the visitor, so every pool of such a load balancer needs one.</p>
      <div className="mv-pair">
        <Field label="Latitude"><input inputMode="decimal" value={lat} placeholder="50.11" onChange={(e) => setLat(e.target.value)} /></Field>
        <Field label="Longitude"><input inputMode="decimal" value={long} placeholder="8.68" onChange={(e) => setLong(e.target.value)} /></Field>
      </div>
    </ChangeDialog>
  );
}

function EmailDialog({ pool, save, ...form }: FormProps) {
  const [text, setText] = useState(pool.notification_email ?? '');
  return (
    <ChangeDialog {...form} title="Mail from the pool itself" action="Save addresses" success="Addresses saved" needs={NEEDS} same={() => text.trim() === pool.notification_email} send={() => save({ notification_email: text.trim() })}>
      <Field label="Email addresses (optional)" hint="Separate several with commas. Empty turns these mails off. New ones are better set up under Notifications."><input value={text} spellCheck={false} onChange={(e) => setText(e.target.value)} /></Field>
    </ChangeDialog>
  );
}

/* ---------- A new pool ---------- */

export function AddPool() {
  const [open, setOpen] = useState(false);
  return <><Button kind="primary" onClick={() => setOpen(true)}><Plus size={15} /> Add pool</Button>{open && <PoolDialog onClose={() => setOpen(false)} />}</>;
}

function PoolDialog({ onClose }: { onClose: () => void }) {
  const account = useAccount(), { key, pools } = usePools(), { monitors, missing } = useMonitors(), [name, setName] = useState(''), [text, setText] = useState(''), [monitor, setMonitor] = useState(''), [need, setNeed] = useState('1'), [region, setRegion] = useState('');
  const servers = readServers(text);
  const problem = () => {
    if (!NAME.test(name.trim())) return 'Use only letters, numbers, hyphens and underscores in the name.';
    if (pools.some((p) => p.name === name.trim())) return `There is a pool called ${name.trim()} already.`;
    if (!servers.length) return 'Enter at least one server.';
    for (const [i, s] of servers.entries()) { const wrong = serverProblem(serverForm(s), servers.slice(0, i)); if (wrong) return isPrivate(s.address!) ? `${s.address} is an address of a private network. Add this server on the page of the pool, where you can choose its virtual network.` : wrong; }
    if (monitor && !region) return 'Choose from where the servers are tested.';
    return /^\d+$/.test(need.trim()) && Number(need) >= 1 && Number(need) <= servers.length ? null : `Healthy servers needed must be a number from 1 to ${servers.length}.`;
  };
  return (
    <ChangeDialog title="Add pool" action="Add pool" success="Pool added" needs={NEEDS} refresh={[key]} onClose={onClose} problem={problem}
      send={async () => {
        const { result } = await call<Pool>({ method: 'POST', path: `/accounts/${account.id}/load_balancers/pools`, body: { name: name.trim(), origins: servers, minimum_origins: Number(need), ...(monitor && { monitor, check_regions: region === 'all' ? null : [region] }) } });
        if (result?.id) openPool(result.id);
      }}>
      <p className="muted">No visitor gets to a new pool before you add it to a load balancer.</p>
      <Field label="Name" hint="Letters, numbers, hyphens and underscores."><input value={name} spellCheck={false} placeholder="europe" onChange={(e) => setName(e.target.value)} /></Field>
      <Field label="Servers" hint="One per line: an address, or a name and an address. Weights and ports can be set afterwards."><textarea rows={3} value={text} spellCheck={false} placeholder={'fra-1 203.0.113.10\nfra-2 203.0.113.11'} onChange={(e) => setText(e.target.value)} /></Field>
      <div className="mv-pair">
        <Field label="Health monitor" hint={missing ?? (monitor ? undefined : 'Without one, visitors are sent to servers that are down.')}><select value={monitor} onChange={(e) => setMonitor(e.target.value)}><option value="">None</option>{monitors.map((m) => <option key={m.id} value={m.id}>{monitorName(m)}</option>)}</select></Field>
        {monitor && <Field label="Test from"><select value={region} onChange={(e) => setRegion(e.target.value)}><option value="">Choose one</option>{REGIONS.map(([id, n]) => <option key={id} value={id}>{n}</option>)}<option value="all">All data centers, Enterprise only</option></select></Field>}
        <Field label="Healthy servers needed"><input inputMode="numeric" value={need} onChange={(e) => setNeed(e.target.value)} /></Field>
      </div>
    </ChangeDialog>
  );
}
