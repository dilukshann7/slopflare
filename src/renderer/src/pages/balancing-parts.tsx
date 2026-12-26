import { useQueries } from '@tanstack/react-query';
import { ArrowDown, ArrowUp, X } from 'lucide-react';
import type { ReactNode } from 'react';
import { SECTIONS, ZONE } from '../data/resources';
import { useAccount } from '../lib/account';
import { enc, get } from '../lib/api';
import { balancerState, poolHealth, readHealth, STATES, upText, type Balancer, type Place, type Pool, type PoolHealth, type State } from '../lib/balancing';
import { turns } from '../lib/careful';
import { dash } from '../lib/format';
import type { Row } from '../lib/resource';
import { go } from '../lib/route';
import type { Zone } from '../lib/types';
import { Badge, Card, Empty, IconButton } from '../ui/kit';
import { useResource, type MoreColumn } from '../ui/resource';
import './balancing.css';

/** The permissions, as Cloudflare names them. Pools belong to the account, and balancers to a domain. */
export const POOLS_NEED = 'Load Balancing: Monitors and Pools', BALANCERS_NEED = 'Load Balancers';
export const [POOLS, MONITORS] = SECTIONS['load-balancing'], [BALANCERS] = ZONE.balancing;

export function usePools() {
  const { query, key } = useResource(POOLS), pools = (query.data?.rows ?? []) as Pool[];
  return { query, key, pools, nameOf: (id: string) => pools.find((p) => p.id === id)?.name ?? (query.data ? 'a pool that no longer exists' : dash) };
}

/* ---------- Health ---------- */

const inTurn = turns(4);
/** Without a monitor nobody looks, and a pool that is off is not tested. */
const isTested = (pool: Pool) => !!(pool.monitor || pool.monitor_group) && pool.enabled !== false;
export const healthKey = (account: string, pool: string) => ['pool-health', account, pool];
const question = (account: string, pool: Pool, poll?: number) => ({
  queryKey: healthKey(account, pool.id),
  queryFn: () => inTurn(() => get<Parameters<typeof readHealth>[0]>(`/accounts/${account}/load_balancers/pools/${enc(pool.id)}/health`).then((answer) => answer ?? {})),
  enabled: isTested(pool),
  refetchInterval: poll,
});
export interface Checked { health?: PoolHealth; places: Place[]; error?: Error | null }
/** How pools are now, each with a request of its own. Those that several parts of a page ask for are asked once. */
export function useHealth(pools: Pool[], poll?: number): Map<string, Checked> {
  const account = useAccount(), found = useQueries({ queries: pools.map((p) => question(account.id, p, poll)) });
  return new Map(pools.map((p, i) => {
    const { data, error } = found[i], places = readHealth(data);
    return [p.id, { places, error: data ? null : error, health: isTested(p) && !data && !error ? undefined : poolHealth(p, places) }];
  }));
}
export const stateIn = (health: Map<string, Checked>) => (id: string): State | undefined => health.get(id)?.health?.state;

export const StateBadge = ({ state, title }: { state?: State; title?: string }) => (state ? <span title={title}><Badge status={STATES[state][0]} label={STATES[state][1]} /></span> : <span className="faint">{dash}</span>);

/** Asked for the pools of the list only, because each of them is a request. */
const ASKED = 50;
function PoolCell({ row, show }: { row: Row; show: (health: PoolHealth) => ReactNode }) {
  const pool = row as Pool, at = usePools().pools.findIndex((p) => p.id === pool.id), checked = useHealth(at >= 0 && at < ASKED ? [pool] : []).get(pool.id);
  if (checked?.error) return <span className="faint" title={checked.error.message}>{dash}</span>;
  return checked?.health ? <>{show(checked.health)}</> : <span className="faint">{dash}</span>;
}
export const POOL_COLUMNS: MoreColumn[] = [
  { label: 'State', text: true, cell: ({ row }) => <PoolCell row={row} show={(h) => <StateBadge state={h.state} />} /> },
  { label: 'Servers', text: true, cell: ({ row }) => <PoolCell row={row} show={upText} /> },
];

/** A balancer is as healthy as the pools that it can use. */
export function useBalancer(b: Balancer, poll?: number) {
  const { pools, nameOf, query } = usePools(), used = new Set([...(b.default_pools ?? []), b.fallback_pool, ...[b.region_pools, b.country_pools, b.pop_pools].flatMap((p) => Object.values(p ?? {}).flat())]);
  const health = useHealth(pools.filter((p) => used.has(p.id)), poll), stateOf = stateIn(health);
  return { pools, nameOf, health, stateOf, query, state: query.data ? balancerState(b, stateOf) : undefined };
}
export const BALANCER_STATE: MoreColumn = { label: 'State', text: true, cell: ({ row }) => <StateBadge state={useBalancer(row as Balancer).state} /> };

/* ---------- Links and forms ---------- */

export const openPool = (id: string, ...tab: string[]) => go('load-balancing', POOLS.id, id, ...tab);
export const PoolLink = ({ id, name }: { id: string; name: string }) => <button type="button" className="link break" onClick={() => openPool(id)}>{name}</button>;
export const openBalancer = (zone: Pick<Zone, 'id'>, id: string, ...tab: string[]) => go('zones', zone.id, 'balancing', BALANCERS.id, id, ...tab);

/** Pools in their order, with a weight if it counts. */
export function PoolPicker({ label, hint, value, onChange, weights, onWeights, stateOf, pools }: { label: string; hint?: ReactNode; value: string[]; onChange: (ids: string[]) => void; weights?: Record<string, string>; onWeights?: (weights: Record<string, string>) => void; stateOf?: (id: string) => State | undefined; pools: Pool[] }) {
  const { query } = usePools(), rest = pools.filter((p) => !value.includes(p.id)), nameOf = (id: string) => pools.find((p) => p.id === id)?.name ?? id;
  const move = (at: number, by: number) => onChange(value.map((id, i) => (i === at ? value[at + by] : i === at + by ? value[at] : id)));
  return (
    <div className="field" role="group" aria-label={label}>
      <span>{label}</span>
      <div className="lb-picker">
        {value.map((id, i) => (
          <div key={id}>
            <span className="lb-place">{i + 1}</span>
            <span className="grow break">{nameOf(id)}</span>
            {stateOf?.(id) && <StateBadge state={stateOf(id)} />}
            {weights && <input aria-label={`Weight of ${nameOf(id)}`} inputMode="decimal" value={weights[id] ?? '1'} onChange={(e) => onWeights!({ ...weights, [id]: e.target.value })} />}
            <IconButton label={`Move ${nameOf(id)} up`} disabled={i === 0} onClick={() => move(i, -1)}><ArrowUp size={14} /></IconButton>
            <IconButton label={`Move ${nameOf(id)} down`} disabled={i === value.length - 1} onClick={() => move(i, 1)}><ArrowDown size={14} /></IconButton>
            <IconButton label={`Take out ${nameOf(id)}`} onClick={() => onChange(value.filter((x) => x !== id))}><X size={14} /></IconButton>
          </div>
        ))}
        {rest.length > 0 && (
          <select aria-label={`Add a pool to: ${label}`} value="" onChange={(e) => e.target.value && onChange([...value, e.target.value])}>
            <option value="">{value.length ? 'Add another pool' : 'Choose a pool'}</option>
            {rest.map((p) => <option key={p.id} value={p.id}>{p.name}{p.enabled === false ? ' (off)' : ''}</option>)}
          </select>
        )}
        {!pools.length && <span className="hint">{query.data ? 'There is no pool yet.' : query.error ? `Could not load the choices: ${query.error.message}` : 'Loading the pools.'}</span>}
      </div>
      {hint && <span className="hint">{hint}</span>}
    </div>
  );
}

/** What Cloudflare says when a domain's plan has no figures. It is no mistake, so it reads like none. */
export const isRefused = (error: Error | null | undefined) => !!error && /does not have access|not authorized|not available|not entitled/i.test(error.message);
export const NoFigures = ({ what }: { what: string }) => <Card><Empty title="No figures for this plan">Cloudflare counts {what} only on the Pro plan and higher. If the domain has such a plan, add the permission “Analytics Read” to your API token.</Empty></Card>;
