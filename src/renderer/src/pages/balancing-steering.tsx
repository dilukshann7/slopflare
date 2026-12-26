import { Pencil, Plus, Trash2, TriangleAlert } from 'lucide-react';
import { useState } from 'react';
import { balancerEffects, steeringName, steeringOf, STEERING, WEIGHTED, weightOf, withPlace, type Balancer, type PlaceKind } from '../lib/balancing';
import { useAction } from '../lib/api';
import { country } from '../lib/format';
import { regionName, REGIONS } from '../lib/server-checks';
import { ask, Button, Card, Empty, Field, IconButton } from '../ui/kit';
import { allCountries } from '../ui/rule-editor';
import { Choices } from '../ui/steps';
import { useSaveBalancer, type BalancerProps } from './balancing-balancer';
import { BALANCERS_NEED as NEEDS, PoolLink, PoolPicker, StateBadge } from './balancing-parts';
import { ChangeDialog } from './compute-forms';

type Open = { kind: 'method' } | { kind: 'pools' } | { kind: 'fallback' } | { kind: 'place'; of?: { kind: PlaceKind; code: string } };
const KINDS: [PlaceKind, string][] = [['country_pools', 'Country'], ['region_pools', 'Region'], ['pop_pools', 'Data center']];
const placeName = (kind: PlaceKind, code: string) => (kind === 'country_pools' ? country(code) : kind === 'region_pools' ? regionName(code) : code);

/** Which pools are used, in which order, and where. */
export function Steering(props: BalancerProps) {
  const { balancer: b, pools, stateOf, nameOf } = props, { save, refresh } = useSaveBalancer(props), [open, show] = useState<Open & { was: Balancer }>(), setOpen = (next: Open) => show({ ...next, was: b }), steering = steeringOf(b), main = b.default_pools ?? [], weighted = WEIGHTED.has(steering);
  const places = KINDS.flatMap(([kind, label]) => Object.entries(b[kind] ?? {}).map(([code, ids]) => ({ kind, label, code, ids })));
  const change = useAction(({ next, seen }: { next: Partial<Balancer>; seen: Balancer; done: string }) => save(next, seen), { success: (v) => v.done, refresh, needs: NEEDS });
  const drop = async ({ kind, code }: { kind: PlaceKind; code: string }) => {
    const next = { [kind]: withPlace(b[kind], code, []) }, name = placeName(kind, code);
    if (await ask({ title: `Remove the pools for ${name}?`, body: `Visitors from there get the pools of ${kind === 'country_pools' ? 'their region, or of ' : ''}the main list from then on.`, action: 'Remove' })) change.mutate({ next, seen: b, done: `${name} uses the other pools` });
  };
  const missing = steering === 'proximity' ? main.filter((id) => pools.some((p) => p.id === id && p.latitude == null)) : [], blind = steering === 'dynamic_latency' ? main.filter((id) => stateOf(id) === 'unwatched') : [], form = { ...props, balancer: open?.was ?? b, onClose: () => show(undefined) };
  const list = (ids: string[]) => ids.length ? <span className="row wrap" style={{ gap: '2px 12px' }}>{ids.map((id, i) => <span key={id} className="row" style={{ gap: 6 }}><span className="faint">{i + 1}</span><PoolLink id={id} name={nameOf(id)} /></span>)}</span> : <span className="faint">None</span>;
  return (
    <div className="stack">
      {(missing.length > 0 || blind.length > 0) && <div className="mv-warn"><TriangleAlert size={16} /><div>{missing.length ? `${missing.map(nameOf).join(', ')} ${missing.length === 1 ? 'has' : 'have'} no place on the map, so Cloudflare cannot tell how near ${missing.length === 1 ? 'it is' : 'they are'}. Set it in the settings of the pool.` : `${blind.map(nameOf).join(', ')} ${blind.length === 1 ? 'has' : 'have'} no monitor, so Cloudflare cannot measure how fast ${blind.length === 1 ? 'it is' : 'they are'}.`}</div></div>}
      {!!b.pool_sets?.length && <div className="note-box"><div>This load balancer has {b.pool_sets.length} {b.pool_sets.length === 1 ? 'pool set' : 'pool sets'}, which can only be changed with Cloudflare’s API. Cloudflare looks at them first. They stay as they are when you change something here.</div></div>}
      <Card>
        <div className="setting"><div className="grow"><h3>{steeringName(steering)}</h3><p>{STEERING.find(([id]) => id === steering)?.[2] ?? 'Cloudflare uses a way of steering that this app does not know yet.'}</p></div><Button onClick={() => setOpen({ kind: 'method' })}><Pencil size={14} /> Change steering</Button></div>
      </Card>
      <Card title={<><h2>{steering === 'geo' ? 'Pools for all other places' : 'Pools'}</h2>{main.length > 0 && <span className="count">{main.length}</span>}</>} actions={<Button onClick={() => setOpen({ kind: 'pools' })}><Pencil size={14} /> Change pools</Button>}>
        {!main.length ? <Empty title="No pools">Everybody gets the fallback pool.</Empty> : (
          <ul className="lb-pools">{main.map((id, i) => <li key={id}><span className="lb-place">{i + 1}</span><div><PoolLink id={id} name={nameOf(id)} /></div><span className="small muted">{weighted && `Weight ${weightOf(b, id)}`}</span><StateBadge state={stateOf(id)} /></li>)}</ul>
        )}
        <div className="setting"><div className="grow"><h3>When all pools are down</h3><p>{b.fallback_pool ? `${nameOf(b.fallback_pool)} gets everybody, whether it is healthy or not.` : 'Not set.'}</p></div><Button onClick={() => setOpen({ kind: 'fallback' })}><Pencil size={14} /> Change fallback pool</Button></div>
      </Card>
      {(steering === 'geo' || places.length > 0) && (
        <Card title={<><h2>Pools for parts of the world</h2>{places.length > 0 && <span className="count">{places.length}</span>}</>} actions={<Button onClick={() => setOpen({ kind: 'place' })}><Plus size={14} /> Add region or country</Button>}>
          {steering !== 'geo' && <p className="zf-lead">These are not used now. They count only with the steering “By region”. A pool in this list cannot be deleted.</p>}
          {!places.length ? <Empty title="No region has pools of its own">So everybody gets the pools above, in their order, as with the steering “In order”. Add a region to send its visitors elsewhere.</Empty> : (
            <>
              <div className="table-wrap">
                <table>
                  <thead><tr><th>Visitors from</th><th>Kind</th><th>Pools, in their order</th><th><span className="sr">Actions</span></th></tr></thead>
                  <tbody>{places.map((p) => <tr key={`${p.kind} ${p.code}`}><td>{placeName(p.kind, p.code)}</td><td>{p.label}</td><td>{list(p.ids)}</td><td className="end"><IconButton label={`Edit ${placeName(p.kind, p.code)}`} onClick={() => setOpen({ kind: 'place', of: p })}><Pencil size={15} /></IconButton><IconButton danger label={`Remove ${placeName(p.kind, p.code)}`} disabled={change.isPending} onClick={() => drop(p)}><Trash2 size={15} /></IconButton></td></tr>)}</tbody>
                </table>
              </div>
              <div className="table-foot"><span>Cloudflare looks for the data center first, then for the country, then for the region. All others get the main pools. If every pool of a place is down, its visitors get the fallback pool, not the pools of another place.</span></div>
            </>
          )}
        </Card>
      )}
      {open?.kind === 'method' && <MethodDialog {...form} />}
      {open?.kind === 'pools' && <PoolsDialog {...form} />}
      {open?.kind === 'fallback' && <FallbackDialog {...form} />}
      {open?.kind === 'place' && <PlaceDialog {...form} of={open.of} />}
    </div>
  );
}

type FormProps = BalancerProps & { onClose: () => void };

function MethodDialog({ onClose, ...props }: FormProps) {
  const { balancer: b } = props, { save, refresh, sure } = useSaveBalancer(props), now = steeringOf(b), [id, setId] = useState(now);
  return (
    <ChangeDialog wide title="How a pool is chosen" action="Save steering" success="Steering saved" needs={NEEDS} refresh={refresh} onClose={onClose} same={() => id === now} sure={() => sure({ steering_policy: id }, `Steer ${b.name} ${steeringName(id).toLowerCase()}?`, 'Save steering')} send={() => save({ steering_policy: id })}>
      <Choices label="For each visitor" value={id} onChange={setId} options={STEERING} />
      <p className="small muted">“In order” and “By weight” are part of every subscription. For the others, Cloudflare asks for the extra Traffic steering, or for the Enterprise plan.</p>
    </ChangeDialog>
  );
}

function PoolsDialog({ onClose, ...props }: FormProps) {
  const { balancer: b, pools, stateOf } = props, { save, refresh, sure } = useSaveBalancer(props), old = b.default_pools ?? [], [ids, setIds] = useState(old), weighted = WEIGHTED.has(steeringOf(b)), first = Object.fromEntries(old.map((id) => [id, String(weightOf(b, id))])), [weights, setWeights] = useState<Record<string, string>>(first);
  const text = (id: string) => (weights[id] ?? String(weightOf(b, id))).trim(), moved = JSON.stringify(ids) !== JSON.stringify(old), weighed = weighted && ids.some((id) => Number(text(id)) !== weightOf(b, id));
  const change = (): Partial<Balancer> => ({
    ...(moved && { default_pools: ids }),
    // Weights of pools that are used elsewhere, such as in a rule, stay.
    ...(weighed && { random_steering: { ...b.random_steering, pool_weights: { ...b.random_steering?.pool_weights, ...Object.fromEntries(ids.map((id) => [id, Number(text(id))])) } } }),
  });
  const problem = () => (weighted && ids.some((id) => !/^(0?\.\d+|0|1)(\.0+)?$/.test(text(id))) ? 'Weights are numbers from 0 to 1, such as 0.5.' : weighted && ids.length > 0 && ids.every((id) => !Number(text(id))) ? 'At least one pool needs a weight above 0.' : null);
  return (
    <ChangeDialog title="Pools" action="Save pools" success="Pools saved" needs={NEEDS} refresh={refresh} onClose={onClose} problem={problem} same={() => !moved && !weighed} sure={() => sure(change(), `Change where visitors of ${b.name} go?`, 'Save pools')} send={() => save(change())}>
      <PoolPicker label="In their order" value={ids} onChange={setIds} weights={weighted ? Object.fromEntries(ids.map((id) => [id, text(id)])) : undefined} onWeights={setWeights} stateOf={stateOf} pools={pools} hint={weighted ? 'The number is the weight. A pool with 0.5 gets half as many visitors as one with 1.' : 'The first healthy pool gets the visitors.'} />
      <Preview {...props} change={change()} />
    </ChangeDialog>
  );
}

/** What the change does, while it is still being made. */
function Preview({ balancer, change, stateOf, nameOf }: BalancerProps & { change: Partial<Balancer> }) {
  const said = Object.keys(change).length && balancer.enabled !== false ? balancerEffects(balancer, change, stateOf, nameOf) : [];
  return said.length ? <p className="small muted" role="status">{said.join(' ')}</p> : null;
}

function FallbackDialog({ onClose, ...props }: FormProps) {
  const { balancer: b, pools, stateOf } = props, { save, refresh, sure } = useSaveBalancer(props), [id, setId] = useState(b.fallback_pool ?? ''), state = stateOf(id);
  return (
    <ChangeDialog title="Fallback pool" action="Save fallback pool" success="Fallback pool saved" needs={NEEDS} refresh={refresh} onClose={onClose} problem={() => (id ? null : 'Choose a pool.')} same={() => id === b.fallback_pool} sure={() => sure({ fallback_pool: id }, 'Use another fallback pool?', 'Save fallback pool')} send={() => save({ fallback_pool: id })}>
      <Field label="When all pools are down, send everybody to" hint="A pool with a simple page that says what is going on is a good choice. Cloudflare does not look at its health."><select value={id} onChange={(e) => setId(e.target.value)}>{!pools.some((p) => p.id === id) && <option value={id}>{id || 'Choose a pool'}</option>}{pools.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></Field>
      {(state === 'down' || state === 'off') && <p className="small muted">This pool is {state} at the moment.</p>}
    </ChangeDialog>
  );
}

function PlaceDialog({ of, onClose, ...props }: FormProps & { of?: { kind: PlaceKind; code: string } }) {
  const { balancer: b, pools, stateOf } = props, { save, refresh, sure } = useSaveBalancer(props), [place, setPlace] = useState(of ? `${of.kind}/${of.code}` : ''), [kind, code] = place.split('/') as [PlaceKind, string], [ids, setIds] = useState(of ? (b[of.kind]?.[of.code] ?? []) : []);
  const taken = (k: PlaceKind, c: string) => !of && !!b[k]?.[c], change = (): Partial<Balancer> => ({ [kind]: withPlace(b[kind], code, ids) }), name = place && placeName(kind, code);
  const said = () => `Visitors from ${name} go to ${ids.map((id) => pools.find((p) => p.id === id)?.name ?? id).join(', then ')} from now on.${ids.every((id) => ['down', 'off'].includes(stateOf(id) ?? '')) ? ' None of these pools is usable now, so they get the fallback pool.' : ''}`;
  return (
    <ChangeDialog title={of ? `Pools for ${name}` : 'Add region or country'} action="Save pools" success="Pools saved" needs={NEEDS} refresh={refresh} onClose={onClose} problem={() => (!place ? 'Choose a region or a country.' : ids.length ? null : 'Choose at least one pool.')} same={() => !!of && JSON.stringify(ids) === JSON.stringify(b[of.kind]?.[of.code] ?? [])} sure={() => (steeringOf(b) === 'geo' && b.enabled !== false ? sure({}, `Change the pools for ${name}?`, 'Save pools', said()) : Promise.resolve(true))} send={() => save(change())}>
      {!of && (
        <Field label="Visitors from">
          <select value={place} onChange={(e) => setPlace(e.target.value)}>
            <option value="">Choose one</option>
            <optgroup label="Regions">{REGIONS.filter(([c]) => !taken('region_pools', c)).map(([c, n]) => <option key={c} value={`region_pools/${c}`}>{n}</option>)}</optgroup>
            <optgroup label="Countries">{allCountries().filter(([c]) => /^[A-WYZ][A-Z]$/.test(c) && !taken('country_pools', c)).map(([c, n]) => <option key={c} value={`country_pools/${c}`}>{n}</option>)}</optgroup>
          </select>
        </Field>
      )}
      <PoolPicker label="Pools, in their order" hint="Add more than one, so that these visitors have somewhere to go when the first is down." value={ids} onChange={setIds} stateOf={stateOf} pools={pools} />
    </ChangeDialog>
  );
}
