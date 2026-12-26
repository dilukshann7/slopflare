import { ExternalLink, Pencil, Plus, Trash2 } from 'lucide-react';
import { useMemo, useState } from 'react';
import { bridge, call, enc, getAll, useAction, useApi } from '../lib/api';
import { AFFINITY, affinityLimits, affinityProblem, balancerEffects, steeringOf, STATES, type Balancer, type Pool, type State } from '../lib/balancing';
import { fresh, patch } from '../lib/careful';
import { ago, dateTime, ttl } from '../lib/format';
import { leave } from '../lib/leave';
import type { RangeId } from '../lib/ranges';
import type { Row } from '../lib/resource';
import { go } from '../lib/route';
import { ascii } from '../lib/tunnel';
import type { DnsRecord, Zone } from '../lib/types';
import { RangePicker, useRange } from '../ui/figures';
import { ask, Async, Badge, Button, Card, Empty, Field, Page, Switch, Tabs } from '../ui/kit';
import { useResource } from '../ui/resource';
import { Choices } from '../ui/steps';
import { BALANCERS, BALANCERS_NEED as NEEDS, openBalancer, PoolPicker, useBalancer, usePools } from './balancing-parts';
import { HealthLog } from './balancing-log';
import { BalancerFigures, BalancerNow } from './balancing-metrics';
import { Rules } from './balancing-rules';
import { Steering } from './balancing-steering';
import { ChangeDialog } from './compute-forms';
import type { ZoneItemProps } from './zone-items';
import { Toggle } from './zone-ssl';

type Tab = 'metrics' | 'steering' | 'log' | 'rules' | 'settings';
const TABS: [Tab, string][] = [['metrics', 'Metrics'], ['steering', 'Pools and steering'], ['log', 'Log'], ['rules', 'Rules'], ['settings', 'Settings']];
const RANGES: RangeId[] = ['24h', '3d', '7d', '30d'];

export interface BalancerProps {
  zone: Zone;
  balancer: Balancer;
  pools: Pool[];
  stateOf: (id: string) => State | undefined;
  nameOf: (id: string) => string;
}
/** Changes some properties of a balancer, with a question that says what happens to visitors. */
export function useSaveBalancer({ zone, balancer, stateOf, nameOf }: Omit<BalancerProps, 'pools'>) {
  const { key } = useResource(BALANCERS, zone), path = `/zones/${zone.id}/load_balancers/${enc(balancer.id)}`;
  return {
    path, refresh: [key, ['pool-users']],
    /** `seen` is what the change was made from. A question may have stood in between, while the list was loaded again. */
    save: (change: Partial<Balancer>, seen = balancer) => patch(path, seen, change, 'load balancer'),
    sure: async (change: Partial<Balancer>, title: string, action: string, always?: string) => {
      const effects = balancer.enabled === false ? [] : balancerEffects(balancer, change, stateOf, nameOf), said = [...(always ? [always] : []), ...effects];
      return !said.length || ask({ title, body: said.map((s, i) => <p key={i} style={i ? { marginTop: 10 } : undefined}>{s}</p>), action, safe: !effects.some((e) => /fallback pool/.test(e)) });
    },
  };
}

export function BalancerPage({ zone, id, tab: at }: ZoneItemProps) {
  const { query } = useResource(BALANCERS, zone), b = query.data?.rows.find((r) => r.id === id) as Balancer | undefined, tab = TABS.find(([t]) => t === at)?.[0] ?? 'metrics';
  const { state, pools, stateOf, nameOf } = useBalancer(b ?? { id: '', name: '' }, 60_000), [range, setRange] = useRange('balancer');
  const list = () => go('zones', zone.id, 'balancing', BALANCERS.id), props = b && { zone, balancer: b, pools, stateOf, nameOf };
  return (
    <Page
      title={b?.name ?? (query.data ? id : undefined)} back={{ label: `Load balancers of ${zone.name}`, onClick: list }} part={TABS.find(([t]) => t === at)?.[1]}
      sub={b && <span className="row">{state && <Badge status={STATES[state][0]} label={STATES[state][1]} />}<span className="truncate">{b.proxied ? 'Proxied by Cloudflare' : 'DNS only'}{b.description && `. ${b.description}`}</span></span>}
      actions={b && (tab === 'metrics' ? <RangePicker value={range} onChange={setRange} options={RANGES} /> : <Button onClick={() => bridge.openExternal(`https://${b.name}`)}><ExternalLink size={14} /> Visit site</Button>)}
    >
      <Tabs tabs={TABS} value={tab} onChange={(t) => openBalancer(zone, id, t)} />
      <Async query={query} bare needs={NEEDS}>
        {() => !props ? <Card><Empty title="This load balancer no longer exists" action={<Button onClick={list}>Show all load balancers</Button>}>It may have been deleted since the list was loaded.</Empty></Card>
          : tab === 'steering' ? <Steering {...props} /> : tab === 'log' ? <HealthLog pools={[...new Set([...usedBy(props.balancer), ...(props.balancer.fallback_pool ? [props.balancer.fallback_pool] : [])])]} />
          : tab === 'rules' ? <Rules {...props} /> : tab === 'settings' ? <Settings {...props} />
          : <div className="stack"><BalancerNow balancer={props.balancer} /><BalancerFigures zone={zone} name={props.balancer.name} range={range} /></div>}
      </Async>
    </Page>
  );
}
const usedBy = (b: Balancer) => [...(b.default_pools ?? []), ...[b.region_pools, b.country_pools, b.pop_pools].flatMap((p) => Object.values(p ?? {}).flat())];

/* ---------- Settings ---------- */

type Part = 'name' | 'affinity' | 'proxy' | 'ttl' | 'place';
const SECURE: [string, string][] = [['Auto', 'As Always use HTTPS says'], ['Always', 'Always'], ['Never', 'Never']];
const SAMESITE: [string, string][] = [['Auto', 'Automatic'], ['Lax', 'Lax'], ['None', 'None'], ['Strict', 'Strict']];
/** What visitors get when a balancer does not answer for the name. */
const useOtherRecords = (zone: Zone, name: string) => useApi(['dns', zone.id, 'name', name], async () => (await getAll<DnsRecord>(`/zones/${zone.id}/dns_records`, { 'name.exact': ascii(name) }, 100)).filter((r) => ['A', 'AAAA', 'CNAME'].includes(r.type)));

function Settings(props: BalancerProps) {
  const { zone, balancer: b } = props, { save, path, refresh } = useSaveBalancer(props), [open, setOpen] = useState<{ part: Part; was: Balancer }>(), records = useOtherRecords(zone, b.name).data;
  const without = records === undefined ? 'Visitors get the DNS record with the same name instead. Without one, the hostname stops answering.' : records.length ? `Visitors get the DNS record ${records[0].type} ${records[0].content} instead.` : 'DNS has no other record with this name, so visitors can no longer open it.';
  const change = useAction(({ next }: { next: Partial<Balancer>; done: string }) => save(next), { success: (v) => v.done, refresh, needs: NEEDS });
  const remove = useAction(async () => { await fresh(path, b, { default_pools: 0 }, 'load balancer'); return call({ method: 'DELETE', path }); }, { success: 'Load balancer deleted', refresh, needs: NEEDS, onDone: () => leave(['zones', zone.id, 'balancing', BALANCERS.id, b.id], 'zones', zone.id, 'balancing', BALANCERS.id) });
  const row = (title: string, text: string, part: Part, label: string) => <div className="setting"><div className="grow"><h3>{title}</h3><p className="break">{text}</p></div><Button onClick={() => setOpen({ part, was: b })}><Pencil size={14} /> {label}</Button></div>;
  // A form belongs to the load balancer as it was when it opened.
  const kind = b.session_affinity || 'none', across = !!b.adaptive_routing?.failover_across_pools, form = { ...props, balancer: open?.was ?? b, onClose: () => setOpen(undefined) };
  return (
    <div className="stack">
      <Card>
        <div className="setting">
          <div className="grow"><h3>Use this load balancer</h3><p>{b.enabled === false ? `Off. ${without.replace(' instead', '')}` : `It answers for ${b.name}, before any DNS record with the same name.`}</p></div>
          <Switch label="Use this load balancer" checked={b.enabled !== false} disabled={change.isPending} onChange={async (on) => { if (on || (await ask({ title: `Turn off the load balancer ${b.name}?`, body: without, action: 'Turn off load balancer', typeToConfirm: records && !records.length ? b.name : undefined }))) change.mutate({ next: { enabled: on }, done: on ? 'Load balancer turned on' : 'Load balancer turned off' }); }} />
        </div>
        {row('Proxy', b.proxied ? 'Traffic goes through Cloudflare. The addresses of your servers stay hidden, and caching and rules work.' : 'Only DNS. Visitors connect directly to a server, and can keep its address for a while after it went down.', 'proxy', b.proxied ? 'Turn off proxy' : 'Turn on proxy')}
        {!b.proxied && row('Time in the memory of DNS', `${ttl(b.ttl || 30)}. A shorter time moves visitors faster to another pool.`, 'ttl', 'Change time')}
        {row('Keep visitors on one server', kind === 'none' ? 'No. Each request can go to another server.' : `${AFFINITY.find(([id]) => id === kind)?.[1] ?? kind}, for ${ttl(b.session_affinity_ttl || affinityLimits(kind).usual)}${b.session_affinity_attributes?.headers?.length && kind === 'header' ? `: ${b.session_affinity_attributes.headers.join(', ')}` : ''}.${b.proxied ? '' : ' This works only while the load balancer is proxied.'}`, 'affinity', 'Change')}
        <div className="setting">
          <div className="grow"><h3>Try other pools at once</h3><p>If a server does not answer and its pool has no other healthy one, the request is sent once more to another pool, before the monitors notice.</p></div>
          <Switch label="Try other pools at once" checked={across} disabled={change.isPending} onChange={(on) => change.mutate({ next: { adaptive_routing: { ...b.adaptive_routing, failover_across_pools: on } }, done: on ? 'Requests try other pools' : 'Requests stay in their pool' })} />
        </div>
        {!b.proxied && row('Where a visitor is', b.location_strategy?.mode === 'resolver_ip' ? 'Where the DNS server of the visitor stands.' : 'Where the data center of Cloudflare stands that was asked.', 'place', 'Change')}
        {row('Hostname and note', [b.name, b.description].filter(Boolean).join('. '), 'name', 'Change')}
      </Card>
      <Card>
        <div className="setting"><div className="grow"><h3>Delete this load balancer</h3><p>{without} The pools stay.</p></div><Button kind="danger" busy={remove.isPending} onClick={async () => { if (await ask({ title: `Delete the load balancer ${b.name}?`, body: `${without} Its pools stay, but its order, regions, weights and rules are lost.`, action: 'Delete load balancer', typeToConfirm: b.name })) remove.mutate(); }}><Trash2 size={14} /> Delete load balancer</Button></div>
      </Card>
      <p className="small muted">{b.created_on && <>Created {ago(b.created_on)}</>}{b.modified_on && <>, changed <span title={dateTime(b.modified_on)}>{ago(b.modified_on)}</span></>}</p>
      {open?.part === 'name' && <NameDialog {...form} />}
      {open?.part === 'proxy' && <ProxyDialog {...form} />}
      {open?.part === 'ttl' && <TtlDialog {...form} />}
      {open?.part === 'affinity' && <AffinityDialog {...form} />}
      {open?.part === 'place' && <PlaceDialog {...form} />}
    </div>
  );
}

type FormProps = BalancerProps & { onClose: () => void };

function NameDialog({ onClose, ...props }: FormProps) {
  const { zone, balancer: b } = props, { save, refresh, sure } = useSaveBalancer(props), [name, setName] = useState(b.name), [note, setNote] = useState(b.description ?? ''), host = ascii(name);
  return (
    <ChangeDialog title="Hostname and note" action="Save" success="Load balancer saved" needs={NEEDS} refresh={refresh} onClose={onClose} problem={() => hostProblem(host, zone)} same={() => host === ascii(b.name) && note.trim() === (b.description ?? '')}
      sure={() => (host === ascii(b.name) ? Promise.resolve(true) : sure({}, `Move it to ${host}?`, 'Move load balancer', `From now on it answers for ${host}, and no longer for ${b.name}. Visitors of ${b.name} get the DNS record with that name, if there is one.`))}
      send={() => save({ ...(host !== ascii(b.name) && { name: host }), ...(note.trim() !== (b.description ?? '') && { description: note.trim() }) })}>
      <Field label="Hostname"><input className="mono" value={name} spellCheck={false} onChange={(e) => setName(e.target.value)} /></Field>
      <Field label="Note (optional)"><input value={note} onChange={(e) => setNote(e.target.value)} /></Field>
    </ChangeDialog>
  );
}
function hostProblem(host: string, zone: Zone) {
  const own = ascii(zone.name);
  return /^(\*\.)?([a-z0-9_]([a-z0-9_-]*[a-z0-9_])?\.)+[a-z0-9-]+$/.test(host) && (host === own || host.endsWith(`.${own}`)) ? null : `Enter a hostname of this domain, such as www.${own}.`;
}

function ProxyDialog({ onClose, ...props }: FormProps) {
  const { balancer: b } = props, { save, refresh } = useSaveBalancer(props);
  return (
    <ChangeDialog title={b.proxied ? 'Turn off the proxy?' : 'Turn on the proxy?'} action={b.proxied ? 'Turn off proxy' : 'Turn on proxy'} success={b.proxied ? 'Proxy turned off' : 'Proxy turned on'} needs={NEEDS} refresh={refresh} onClose={onClose} send={() => save({ proxied: !b.proxied })}>
      {b.proxied
        ? <p className="muted">Visitors then connect directly to your servers and can see their addresses. Caching, rules, the certificates of Cloudflare and keeping visitors on one server stop working for {b.name}. Your servers need certificates of their own.</p>
        : <p className="muted">Visitors then connect to Cloudflare, which asks your servers. Check first that a certificate of Cloudflare covers {b.name}, and that the encryption mode of the domain fits your servers. Otherwise visitors see an error.</p>}
    </ChangeDialog>
  );
}

function TtlDialog({ onClose, ...props }: FormProps) {
  const { balancer: b } = props, { save, refresh } = useSaveBalancer(props), [text, setText] = useState(String(b.ttl || 30));
  return (
    <ChangeDialog title="Time in the memory of DNS" action="Save time" success="Time saved" needs={NEEDS} refresh={refresh} onClose={onClose} problem={() => (/^\d+$/.test(text.trim()) && Number(text) >= 1 ? null : 'Enter a whole number of seconds.')} same={() => Number(text) === (b.ttl || 30)} send={() => save({ ttl: Number(text) })}>
      <Field label="Seconds" hint="DNS servers keep an address for this long. While they do, visitors can still go to a server that is down."><input inputMode="numeric" value={text} onChange={(e) => setText(e.target.value)} /></Field>
    </ChangeDialog>
  );
}

function PlaceDialog({ onClose, ...props }: FormProps) {
  const { balancer: b } = props, { save, refresh } = useSaveBalancer(props), old = { mode: b.location_strategy?.mode ?? 'pop', prefer_ecs: b.location_strategy?.prefer_ecs ?? 'proximity' }, [mode, setMode] = useState(old.mode), [ecs, setEcs] = useState(old.prefer_ecs);
  return (
    <ChangeDialog title="Where a visitor is" action="Save" success="Saved" needs={NEEDS} refresh={refresh} onClose={onClose} same={() => mode === old.mode && ecs === old.prefer_ecs} send={() => save({ location_strategy: { ...b.location_strategy, mode, prefer_ecs: ecs } })}>
      <p className="muted">Without the proxy, Cloudflare only sees the DNS server of a visitor. This matters for the steering by region and for the nearest pool.</p>
      <Field label="Take the place of"><select value={mode} onChange={(e) => setMode(e.target.value)}><option value="pop">The data center of Cloudflare that was asked</option><option value="resolver_ip">The DNS server of the visitor</option></select></Field>
      <Field label="Use the visitor’s own network, if the DNS server tells it"><select value={ecs} onChange={(e) => setEcs(e.target.value)}><option value="proximity">Only for the nearest pool</option><option value="geo">Only for regions</option><option value="always">Always</option><option value="never">Never</option></select></Field>
    </ChangeDialog>
  );
}

function AffinityDialog({ onClose, ...props }: FormProps) {
  const { balancer: b } = props, { save, refresh } = useSaveBalancer(props), a = b.session_affinity_attributes ?? {};
  const start = { kind: b.session_affinity || 'none', ttl: b.session_affinity_ttl ? String(b.session_affinity_ttl) : '', headers: (a.headers ?? []).join('\n'), all: !!a.require_all_headers, failover: a.zero_downtime_failover ?? 'none', drain: a.drain_duration ? String(a.drain_duration) : '', secure: a.secure ?? 'Auto', samesite: a.samesite ?? 'Auto' };
  const [f, setForm] = useState(start), set = (c: Partial<typeof start>) => setForm((x) => ({ ...x, ...c })), headers = f.headers.split('\n').map((h) => h.trim()).filter(Boolean), limits = affinityLimits(f.kind), cookie = f.kind === 'cookie' || f.kind === 'ip_cookie';
  const body = (): Partial<Balancer> => f.kind === 'none' ? { session_affinity: 'none' } : {
    session_affinity: f.kind, session_affinity_ttl: Number(f.ttl) || limits.usual,
    session_affinity_attributes: { ...a, headers: f.kind === 'header' ? headers : (a.headers ?? []), require_all_headers: f.kind === 'header' ? f.all : !!a.require_all_headers, zero_downtime_failover: f.kind === 'header' && f.failover === 'sticky' ? 'temporary' : f.failover, ...(f.drain.trim() || a.drain_duration ? { drain_duration: Number(f.drain) || 0 } : {}), ...(cookie && { secure: f.secure, samesite: f.samesite }) },
  };
  const sure = async () => start.kind === 'none' || f.kind === start.kind || ask({ title: f.kind === 'none' ? 'Stop keeping visitors on one server?' : 'Change how visitors are kept?', body: 'Visitors who are on the site now can get to another server. What is stored only on their old server, such as a cart or a sign-in, is lost for them.', action: 'Save' });
  return (
    <ChangeDialog wide title="Keep visitors on one server" action="Save" success="Saved" needs={NEEDS} refresh={refresh} onClose={onClose} problem={() => affinityProblem(f.kind, f.ttl, headers, f.drain)} same={() => JSON.stringify(f) === JSON.stringify(start)} sure={sure} send={() => save(body())}>
      <Choices label="How a visitor is recognized" value={f.kind} onChange={(kind) => set({ kind, ttl: '' })} options={AFFINITY} />
      {f.kind !== 'none' && (
        <>
          {f.kind === 'header' && <><Field label="Headers" hint="One per line. One header on Pro and Business, up to 5 on Enterprise."><textarea rows={2} value={f.headers} spellCheck={false} placeholder="X-Session-Id" onChange={(e) => set({ headers: e.target.value })} /></Field><Toggle label="All of these headers have to be there" checked={f.all} onChange={(all) => set({ all })} /></>}
          <div className="mv-pair">
            <Field label="Keep for, in seconds" hint={`From ${limits.from.toLocaleString('en-US')} to ${limits.to.toLocaleString('en-US')}. Empty means ${ttl(limits.usual)}.`}><input inputMode="numeric" value={f.ttl} onChange={(e) => set({ ttl: e.target.value })} /></Field>
            <Field label="Time to finish on a server that is taken out, in seconds" hint="Visitors stay there for this long after you switch a server off. Empty means not at all."><input inputMode="numeric" value={f.drain} onChange={(e) => set({ drain: e.target.value })} /></Field>
          </div>
          <Field label="If their server does not answer" hint="Does not work together with Argo and Tiered Cache."><select value={f.failover} onChange={(e) => set({ failover: e.target.value })}><option value="none">Show the error</option><option value="temporary">Use another server until it is back</option>{f.kind !== 'header' && <option value="sticky">Move them to another server for good</option>}</select></Field>
          {cookie && <div className="mv-pair"><Field label="Send the cookie only over HTTPS"><select value={f.secure} onChange={(e) => set({ secure: e.target.value })}>{SECURE.map(([id, name]) => <option key={id} value={id}>{name}</option>)}</select></Field><Field label="SameSite of the cookie"><select value={f.samesite} onChange={(e) => set({ samesite: e.target.value })}>{SAMESITE.map(([id, name]) => <option key={id} value={id}>{name}</option>)}</select></Field></div>}
        </>
      )}
    </ChangeDialog>
  );
}

/* ---------- A new one ---------- */

export function AddBalancer({ zone }: { zone: Zone }) {
  const [open, setOpen] = useState(false);
  return <><Button kind="primary" onClick={() => setOpen(true)}><Plus size={15} /> Add load balancer</Button>{open && <BalancerDialog zone={zone} onClose={() => setOpen(false)} />}</>;
}

function BalancerDialog({ zone, onClose }: { zone: Zone; onClose: () => void }) {
  const { key, query } = useResource(BALANCERS, zone), { pools, query: list } = usePools(), [name, setName] = useState(''), [ids, setIds] = useState<string[]>([]), [fallback, setFallback] = useState(''), [proxied, setProxied] = useState(true), host = ascii(name.includes('.') || !name.trim() ? name : `${name.trim()}.${zone.name}`);
  const draft = useMemo<Balancer>(() => ({ id: '', name: host, default_pools: ids, fallback_pool: fallback || ids.at(-1) }), [host, ids, fallback]), { stateOf } = useBalancer(draft), taken = query.data?.rows.some((r) => ascii(r.name) === host);
  const make = async () => {
    const { result } = await call<Row>({ method: 'POST', path: `/zones/${zone.id}/load_balancers`, body: { name: host, default_pools: ids, fallback_pool: draft.fallback_pool, steering_policy: steeringOf(draft), proxied, ...(!proxied && { ttl: 30 }) } });
    if (result?.id) openBalancer(zone, result.id);
  };
  const sure = async () => {
    const records = await getAll<DnsRecord>(`/zones/${zone.id}/dns_records`, { 'name.exact': host }, 100).then((all) => all.filter((r) => ['A', 'AAAA', 'CNAME'].includes(r.type)), () => undefined), bad = ids.every((id) => ['down', 'off'].includes(stateOf(id) ?? ''));
    return ask({ title: `Send visitors of ${host} to these pools?`, body: <><p>{!records ? 'The app could not look into your DNS. If there is a record with this name, the load balancer takes its place, and its visitors go to these pools.' : records.length ? `It takes the place of the DNS record ${records.map((r) => `${r.type} ${r.content}`).join(', ')}, which stays but is not used any more.` : 'The hostname works a moment after this.'}</p>{bad && <p style={{ marginTop: 10 }}>None of the pools is healthy now, so visitors get the fallback pool.</p>}<p style={{ marginTop: 10 }}>Load balancing is a paid extra. Cloudflare bills the servers in your pools and the requests above the free amount.</p></>, action: 'Add load balancer', safe: !bad });
  };
  return (
    <ChangeDialog title="Add load balancer" action="Add load balancer" success="Load balancer added" needs={NEEDS} refresh={[key, ['pool-users']]} onClose={onClose} problem={() => hostProblem(host, zone) ?? (taken ? `There is a load balancer for ${host} already.` : ids.length ? null : 'Choose at least one pool.')} sure={sure} send={make}>
      {list.data && !pools.length ? (
        <div className="note-box"><div>Create a pool with your servers first. <button type="button" className="link go" onClick={() => { onClose(); go('load-balancing', 'pools'); }}>Open pools</button></div></div>
      ) : (
        <>
          <Field label="Hostname" hint={host && host !== name.trim() ? `Answers for ${host}.` : 'The name that visitors open.'}><input className="mono" value={name} spellCheck={false} placeholder={`www.${zone.name}`} onChange={(e) => setName(e.target.value)} /></Field>
          <PoolPicker label="Pools, in their order" hint="Visitors go to the first healthy pool. You can spread them in other ways afterwards." value={ids} onChange={setIds} stateOf={stateOf} pools={pools} />
          <Field label="When all of them are down" hint="This pool then gets everybody, whether it is healthy or not."><select value={fallback} onChange={(e) => setFallback(e.target.value)}><option value="">{ids.length ? `The last one, ${pools.find((p) => p.id === ids.at(-1))?.name}` : 'The last one'}</option>{pools.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></Field>
          <Toggle label="Proxy through Cloudflare" hint="Hides the addresses of your servers, and moves visitors at once when a pool goes down." checked={proxied} onChange={setProxied} />
        </>
      )}
    </ChangeDialog>
  );
}
