/** Load balancing: how healthy pools and servers are, where visitors go, and what a change does. */
import { listed } from './members';
import type { Row } from './resource';
import { readTime } from './server-checks';

export interface Origin {
  name?: string;
  address?: string;
  enabled?: boolean;
  weight?: number;
  port?: number;
  header?: { Host?: string[] } | null;
  virtual_network_id?: string | null;
  flatten_cname?: boolean;
  /** Written by Cloudflare. */
  disabled_at?: string | null;
}
export interface Pool {
  id: string;
  name: string;
  description?: string;
  enabled?: boolean;
  origins?: Origin[];
  minimum_origins?: number;
  monitor?: string | null;
  monitor_group?: string | null;
  check_regions?: string[] | null;
  origin_steering?: { policy?: string } | null;
  load_shedding?: { mode?: string; default_percent?: number; default_policy?: string; session_percent?: number; session_policy?: string; target_load?: number; scaling_factor?: number } | null;
  latitude?: number | null;
  longitude?: number | null;
  notification_email?: string;
  created_on?: string;
  modified_on?: string;
}
type Places = Record<string, string[]>;
export interface Affinity {
  drain_duration?: number;
  headers?: string[];
  require_all_headers?: boolean;
  samesite?: string;
  secure?: string;
  zero_downtime_failover?: string;
}
export interface BalancerRule {
  name?: string;
  condition?: string;
  disabled?: boolean;
  priority?: number;
  terminates?: boolean;
  fixed_response?: { status_code?: number; content_type?: string; message_body?: string; location?: string } | null;
  overrides?: Row | null;
}
export interface Balancer {
  id: string;
  name: string;
  description?: string;
  enabled?: boolean;
  proxied?: boolean;
  ttl?: number;
  default_pools?: string[];
  fallback_pool?: string;
  steering_policy?: string;
  region_pools?: Places | null;
  country_pools?: Places | null;
  pop_pools?: Places | null;
  pool_sets?: Row[] | null;
  random_steering?: { default_weight?: number; pool_weights?: Record<string, number> } | null;
  session_affinity?: string;
  session_affinity_ttl?: number;
  session_affinity_attributes?: Affinity | null;
  adaptive_routing?: { failover_across_pools?: boolean } | null;
  location_strategy?: { mode?: string; prefer_ecs?: string } | null;
  rules?: BalancerRule[] | null;
  created_on?: string;
  modified_on?: string;
}

/* ---------- Health ---------- */

export interface Seen {
  healthy: boolean;
  reason?: string;
  code?: number;
  /** Milliseconds. */
  time: number | null;
}
/** What was found from one part of the world. */
export interface Place {
  region: string;
  healthy: boolean;
  servers: { address: string; seen: Seen }[];
}

const seenOf = (r: Row): Seen => ({ healthy: r.healthy === true, reason: r.failure_reason, code: r.response_code, time: readTime(r.rtt) });
const placeOf = (region: string, r: Row): Place => ({ region, healthy: r.healthy === true, servers: ((r.origins as Row[] | undefined) ?? []).flatMap((o) => Object.entries(o).map(([address, seen]) => ({ address, seen: seenOf(seen as Row) }))) });
/** The published schema shows one result for the whole pool, but Cloudflare answers with one for each place that it checks from. Both can be read. */
export function readHealth(answer: { pop_health?: Row | null } | null | undefined): Place[] {
  const health = answer?.pop_health;
  if (!health || typeof health !== 'object') return [];
  if (Array.isArray(health.origins)) return [placeOf('', health)];
  return Object.entries(health).filter(([, r]) => r && typeof r === 'object').map(([region, r]) => placeOf(region, r as Row)).sort((a, b) => a.region.localeCompare(b.region));
}

export type State = 'healthy' | 'degraded' | 'down' | 'unknown' | 'unwatched' | 'off';
/** Status for the badge, and its word. */
export const STATES: Record<State, [status: string, label: string]> = {
  healthy: ['healthy', 'Healthy'], degraded: ['pending', 'Degraded'], down: ['critical', 'Down'], unknown: ['unknown', 'No result yet'], unwatched: ['unknown', 'Not checked'], off: ['off', 'Off'],
};

interface ServerHealth {
  state: State;
  /** Places that reach it, of all that tried. */
  up: number;
  of: number;
  reason?: string;
  code?: number;
  time: number | null;
}
const isOn = (o: Origin) => o.enabled !== false;
/** A server is healthy if most places reach it, as Cloudflare decides it. Results stand in the order of the servers if they do not name the address. */
export function serverHealth(pool: Pool, place: Place[], at: number): ServerHealth {
  const origin = pool.origins![at], on = pool.origins!.filter(isOn), index = on.indexOf(origin);
  if (!isOn(origin)) return { state: 'off', up: 0, of: 0, time: null };
  const found = place.flatMap(({ servers }) => servers.find((s) => s.address === origin.address)?.seen ?? (servers.length === on.length && !servers.some((s) => on.some((o) => o.address === s.address)) ? servers[index].seen : []));
  if (!found.length) return { state: pool.monitor || pool.monitor_group ? 'unknown' : 'unwatched', up: 0, of: 0, time: null };
  const up = found.filter((s) => s.healthy), bad = found.find((s) => !s.healthy), times = up.flatMap((s) => (s.time === null ? [] : [s.time]));
  const healthy = up.length * 2 > found.length;
  return { state: healthy ? 'healthy' : 'down', up: up.length, of: found.length, reason: bad?.reason, code: (healthy ? up[0] : bad)?.code, time: times.length ? times.reduce((a, b) => a + b, 0) / times.length : null };
}

export interface PoolHealth {
  state: State;
  /** Servers that are switched on, and how many of them are healthy. */
  on: number;
  up: number;
  need: number;
  servers: ServerHealth[];
}
export function poolHealth(pool: Pool, places: Place[]): PoolHealth {
  const servers = (pool.origins ?? []).map((_, i) => serverHealth(pool, places, i)), on = servers.filter((s) => s.state !== 'off'), up = on.filter((s) => s.state === 'healthy').length, need = pool.minimum_origins ?? 1;
  const of = (state: State): PoolHealth => ({ state, on: on.length, up, need, servers });
  if (pool.enabled === false) return of('off');
  if (on.length < Math.max(1, need)) return of('down');
  if (!pool.monitor && !pool.monitor_group) return of('unwatched');
  if (on.every((s) => s.state === 'unknown')) return of('unknown');
  return of(up < need ? 'down' : up < on.length ? 'degraded' : 'healthy');
}
/** "2 of 3 servers are up" */
export function upText({ state, on, up, need }: PoolHealth): string {
  const servers = `${on} ${on === 1 ? 'server' : 'servers'}`;
  if (state === 'off') return 'Gets no traffic';
  if (on < Math.max(1, need)) return on ? `${servers} on, needs ${need}` : 'No server is on';
  if (state === 'unwatched' || state === 'unknown') return servers;
  return `${up} of ${on} ${on === 1 ? 'server' : 'servers'} up${need > 1 ? `, needs ${need}` : ''}`;
}

/** The share of traffic that each server gets now, if they are chosen by weight. Those that are down or off get nothing. */
export function shares(origins: Origin[], states: State[]): (number | null)[] {
  const weights = origins.map((o, i) => (states[i] === 'down' || states[i] === 'off' ? 0 : (o.weight ?? 1))), sum = weights.reduce((a, b) => a + b, 0);
  return weights.map((w) => (sum ? w / sum : null));
}

/* ---------- Where visitors go ---------- */

export const STEERING: [id: string, name: string, about: string][] = [
  ['off', 'In order', 'Everybody goes to the first healthy pool. The next one takes over while it is down.'],
  ['random', 'By weight', 'Visitors are spread over all healthy pools. Each pool gets a share by its weight.'],
  ['geo', 'By region', 'You choose for each part of the world which pools are used there, and in which order.'],
  ['dynamic_latency', 'Fastest', 'The pool that answers the fastest from where the visitor is. Every pool needs a monitor.'],
  ['proximity', 'Nearest', 'The pool that is nearest to the visitor. Every pool needs its place on the map.'],
  ['least_outstanding_requests', 'Fewest open requests', 'The pool that is waiting for the fewest answers, by weight.'],
  ['least_connections', 'Fewest connections', 'The pool with the fewest open connections, by weight.'],
];
/** Steering in which weights count. */
export const WEIGHTED = new Set(['random', 'least_outstanding_requests', 'least_connections']);
const some = (places?: Places | null) => !!places && Object.keys(places).length > 0;
export const steeringOf = (b: Pick<Balancer, 'steering_policy' | 'region_pools' | 'country_pools' | 'pop_pools'>) => b.steering_policy || (some(b.region_pools) || some(b.country_pools) || some(b.pop_pools) ? 'geo' : 'off');
export const steeringName = (id: string) => STEERING.find(([s]) => s === id)?.[1] ?? id;
export const weightOf = (b: Balancer, pool: string) => b.random_steering?.pool_weights?.[pool] ?? b.random_steering?.default_weight ?? 1;

/** Every pool that the balancer can send somebody to, except the fallback pool. */
export function poolsOf(b: Balancer): string[] {
  const places = steeringOf(b) === 'geo' ? [b.region_pools, b.country_pools, b.pop_pools].flatMap((p) => Object.values(p ?? {}).flat()) : [];
  return [...new Set([...(b.default_pools ?? []), ...places])];
}
const usable = (state?: State) => state !== 'down' && state !== 'off';
/** Undefined while a pool's state is not known. */
export function balancerState(b: Balancer, stateOf: (pool: string) => State | undefined): State | undefined {
  if (b.enabled === false) return 'off';
  const states = poolsOf(b).map(stateOf);
  if (states.some((s) => s === undefined)) return undefined;
  if (!states.some((s) => usable(s))) return 'down';
  if (states.some((s) => !usable(s) || s === 'degraded')) return 'degraded';
  return states.every((s) => s === 'unwatched') ? 'unwatched' : states.every((s) => s === 'unwatched' || s === 'unknown') ? 'unknown' : 'healthy';
}
/** Whether everybody gets the fallback pool, because no other one can be used. */
export const onFallback = (b: Balancer, stateOf: (pool: string) => State | undefined) => !!b.fallback_pool && !poolsOf(b).some((id) => usable(stateOf(id)));
/** The pools of one place in the world. Cloudflare looks for the data center, then for the country, the region and the main list. */
export type PlaceKind = 'region_pools' | 'country_pools' | 'pop_pools';
export interface PlaceNow {
  /** Nothing for the main list, which counts for all other places. */
  kind?: PlaceKind;
  code: string;
  pool?: string;
  /** None of its own pools can be used. It gets the fallback pool then, and not the pools of another place. */
  fallback: boolean;
}
/** With the steering by region, the pool that each place gets now: the first one of its list that can be used. */
export function placesNow(b: Balancer, stateOf: (pool: string) => State | undefined): PlaceNow[] {
  const own = (['region_pools', 'country_pools', 'pop_pools'] as const).flatMap((kind) => Object.entries(b[kind] ?? {}).map(([code, ids]) => ({ kind, code, ids })));
  return [{ code: '', ids: b.default_pools ?? [] }, ...own].map(({ ids, ...place }) => {
    const first = ids.find((id) => usable(stateOf(id)));
    return { ...place, pool: first ?? b.fallback_pool, fallback: first === undefined };
  });
}
/** The pools that get visitors now. With `off`, only the first healthy one. Without a healthy pool, the fallback pool. */
export function servingPools(b: Balancer, stateOf: (pool: string) => State | undefined): string[] {
  const good = poolsOf(b).filter((id) => usable(stateOf(id)));
  if (!good.length) return b.fallback_pool ? [b.fallback_pool] : [];
  const steering = steeringOf(b);
  if (steering === 'off') return good.slice(0, 1);
  if (steering === 'geo') return [...new Set(placesNow(b, stateOf).flatMap((p) => p.pool ?? []))];
  return WEIGHTED.has(steering) ? good.filter((id) => weightOf(b, id) > 0) : good;
}
/** Pool sets that are on. Cloudflare looks at them before everything else, and only its API can change them. */
export const poolSets = (b: Balancer) => (b.pool_sets ?? []).filter((s) => s.disabled !== true);

const partsOf = (b: Balancer, ids: string[]) => shares(ids.map((id) => ({ weight: weightOf(b, id) })), []);
/** What a change means for visitors, in sentences. Says nothing that does not follow from the settings and the health of the pools. */
export function balancerEffects(old: Balancer, change: Partial<Balancer>, stateOf: (pool: string) => State | undefined, nameOf: (pool: string) => string): string[] {
  const next = { ...old, ...change }, out: string[] = [], list = (ids: string[]) => listed(ids.map(nameOf));
  const steering = steeringOf(next), before = servingPools(old, stateOf), after = servingPools(next, stateOf), good = poolsOf(next).filter((id) => usable(stateOf(id)));
  const same = (a: string[], b: string[]) => [...a].sort().join() === [...b].sort().join(), byPlace = steering === 'geo' && steeringOf(old) === 'geo';
  if (!poolsOf(next).length) out.push(`No pool is left, so everybody gets the fallback pool ${next.fallback_pool ? nameOf(next.fallback_pool) : ''}.`.replace(' .', '.'));
  else if (!good.length) out.push(`${poolsOf(next).length === 1 ? 'This pool is' : 'All of these pools are'} down or off now, so everybody gets the fallback pool${next.fallback_pool ? ` ${nameOf(next.fallback_pool)}` : ''}.`);
  else if (byPlace) {
    const [from, to] = [old, next].map((b) => placesNow(b, stateOf)), was = from[0], main = to[0], others = to.slice(1).filter((p) => p.fallback && p.pool !== from.find((x) => x.kind === p.kind && x.code === p.code)?.pool);
    if (main.pool !== was.pool) out.push(`Visitors from all places without pools of their own ${main.fallback ? 'get the fallback pool' : 'go to'} ${main.pool ? nameOf(main.pool) : ''} from now on${was.pool ? `, instead of ${nameOf(was.pool)}` : ''}.`);
    if (others.length && next.fallback_pool) out.push(`Visitors from places whose own pools are all down or off get the fallback pool ${nameOf(next.fallback_pool)} from now on.`);
  } else if (!same(after, before)) out.push(after.length === 1 ? `Visitors go to ${list(after)} from now on${before.length ? `, instead of ${list(before)}` : ''}.` : `Visitors are spread over ${list(after)} from now on${before.length ? `, instead of ${list(before)}` : ''}.`);
  else if (WEIGHTED.has(steering) && steeringOf(old) === steering && partsOf(next, after).join() !== partsOf(old, after).join()) out.push(steering === 'random' ? `From now on, ${after.map((id, i) => `${nameOf(id)} gets ${Math.round(partsOf(next, after)[i]! * 100)}% of the visitors`).join(', ')}.` : `Cloudflare uses the new weights for ${list(after)} from now on.`);
  if (change.steering_policy !== undefined && steering === 'geo' && !some(next.region_pools) && !some(next.country_pools) && !some(next.pop_pools)) out.push('No region has pools of its own yet. Until you add some, visitors go to the pools of the main list in their order.');
  if (change.steering_policy !== undefined && steeringOf(old) === 'geo' && steering !== 'geo' && (some(next.region_pools) || some(next.country_pools))) out.push('The pools that you chose for regions stay saved, but are not used any more.');
  if (steering === 'dynamic_latency' && poolsOf(next).some((id) => stateOf(id) === 'unwatched')) out.push('Cloudflare cannot measure pools without a monitor.');
  if (out.length && poolSets(next).length) out.push('For visitors that a pool set matches, nothing changes.');
  return out;
}

export const withPlace = (places: Places | null | undefined, code: string, pools: string[]): Places => {
  const next = { ...places };
  if (pools.length) next[code] = pools; else delete next[code];
  return next;
};

/* ---------- Servers of a pool ---------- */

export interface ServerForm { name: string; address: string; port: string; weight: string; host: string; network: string }
export const serverForm = (o?: Origin): ServerForm => ({ name: o?.name ?? '', address: o?.address ?? '', port: o?.port ? String(o.port) : '', weight: String(o?.weight ?? 1), host: o?.header?.Host?.[0] ?? '', network: o?.virtual_network_id ?? '' });

const PRIVATE = /^(10\.|127\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.|169\.254\.|f[cd][\da-f]{2}:|fe80:)/i;
export const isPrivate = (address: string) => PRIVATE.test(address.trim());
/** Why Cloudflare would refuse this server beside the others of its pool, or null. */
export function serverProblem(f: ServerForm, others: Origin[]): string | null {
  const address = f.address.trim(), name = f.name.trim();
  if (!name) return 'Give the server a name.';
  if (others.some((o) => o.name === name)) return `Another server of this pool is called ${name}.`;
  if (!/^[\w.:-]+$/.test(address)) return 'Enter the IP address or the hostname of the server, without https:// and without a path.';
  if (others.some((o) => o.address?.toLowerCase() === address.toLowerCase())) return `Another server of this pool has the address ${address}. In one pool, every address can be used only once.`;
  if (isPrivate(address) && !f.network) return 'This is an address of a private network. Choose the virtual network that it belongs to.';
  if (f.port.trim() && !(/^\d+$/.test(f.port.trim()) && Number(f.port) >= 1 && Number(f.port) <= 65_535)) return 'Port must be a whole number from 1 to 65535, or empty.';
  if (!/^(0(\.\d+)?|1(\.0+)?|\.\d+)$/.test(f.weight.trim())) return 'Weight must be a number from 0 to 1, such as 0.5.';
  if (f.host.trim() && !/^[\w.-]+(:\d+)?$/.test(f.host.trim())) return 'The host header is a hostname, such as app.example.com.';
  return null;
}
/** A server after the form, with everything that the form does not show. */
export function serverOf(f: ServerForm, old?: Origin): Origin {
  const { Host: _, ...rest } = old?.header ?? {}, host = f.host.trim(), next: Origin = { enabled: true, ...old, name: f.name.trim(), address: f.address.trim(), weight: Number(f.weight), port: f.port.trim() ? Number(f.port) : 0 };
  if (host || old?.header) next.header = { ...rest, ...(host && { Host: [host] }) };
  if (f.network || old?.virtual_network_id) next.virtual_network_id = f.network;
  if (!next.port && !old?.port) delete next.port;
  return next;
}
/** Every server as Cloudflare takes it back: without what only Cloudflare writes, and without empty values. */
export const toSend = (origins: Origin[]): Origin[] => origins.map(({ disabled_at: _, ...o }) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== null && v !== '')) as Origin);

/** One line for each new server: an address, or a name and an address. */
export function readServers(text: string): Origin[] {
  return text.split('\n').map((line) => line.trim()).filter(Boolean).map((line) => {
    const words = line.split(/\s+/), address = words.at(-1)!;
    return { name: words.slice(0, -1).join(' ') || address, address, enabled: true };
  });
}

/** What happens to a pool with other servers. Null if it stays as useful as before. */
export function poolEffect(pool: Pool, next: Origin[], states: State[]): string | null {
  const need = pool.minimum_origins ?? 1, on = next.filter(isOn), stateOf = (o: Origin) => states[pool.origins?.findIndex((x) => x.address === o.address) ?? -1], up = on.filter((o) => stateOf(o) !== 'down').length;
  if (pool.enabled === false) return null;
  const then = 'Load balancers stop using it. They go on to their next pool, or to the fallback pool.';
  if (!on.length) return `No server of the pool ${pool.name} is left. ${then}`;
  if (on.length < need) return `Only ${on.length} ${on.length === 1 ? 'server is' : 'servers are'} left, and this pool needs ${need}, so it counts as down. ${then}`;
  if (up < need && states.some((s) => s === 'healthy')) return `The servers that are left do not pass their checks now, so the pool ${pool.name} counts as down. ${then}`;
  return null;
}

/* ---------- Load shedding, session affinity ---------- */

export const ORIGIN_STEERING: [id: string, name: string, about: string][] = [
  ['random', 'By weight', 'Each new visitor gets any healthy server. Its weight says how often.'], ['hash', 'By visitor', 'The same IP address always gets the same server.'],
  ['least_outstanding_requests', 'Fewest open requests', 'The server that is waiting for the fewest answers, by weight.'], ['least_connections', 'Fewest connections', 'The server with the fewest open connections, by weight.'],
];
export const AFFINITY: [id: string, name: string, about: string][] = [
  ['none', 'No', 'Each request can go to another server.'], ['cookie', 'With a cookie', 'A cookie remembers the server of each visitor.'], ['ip_cookie', 'With a cookie, and by IP address', 'The first server depends on the IP address, so that it is the same without the cookie.'], ['header', 'By HTTP headers', 'Requests with the same headers go to the same server. For apps without cookies.'],
];
/** Seconds that each kind may last, and what Cloudflare takes without a choice. */
export const affinityLimits = (kind: string): { from: number; to: number; usual: number } => (kind === 'header' ? { from: 30, to: 3600, usual: 1800 } : { from: 1800, to: 604_800, usual: 82_800 });

export function affinityProblem(kind: string, ttl: string, headers: string[], drain: string): string | null {
  if (kind === 'none') return null;
  const { from, to } = affinityLimits(kind);
  if (ttl.trim() && !(/^\d+$/.test(ttl.trim()) && Number(ttl) >= from && Number(ttl) <= to)) return `The time must be a whole number of seconds from ${from} to ${to}.`;
  if (kind === 'header' && !headers.length) return 'Enter at least one header.';
  const wrong = headers.find((h) => !/^[\w-]{1,100}$/.test(h) && !/^cookie:[\w,-]+$/i.test(h));
  if (kind === 'header' && wrong) return `“${wrong}” is not the name of a header.`;
  return drain.trim() && !/^\d+$/.test(drain.trim()) ? 'The time to finish must be a whole number of seconds.' : null;
}

/* ---------- Rules ---------- */

/** What a rule does, in a sentence. */
export function ruleText(rule: BalancerRule, nameOf: (pool: string) => string): string {
  if (rule.fixed_response) return rule.fixed_response.location ? `Sends the visitor to ${rule.fixed_response.location}` : `Answers with status ${rule.fixed_response.status_code ?? 200}, without any server`;
  const o = rule.overrides ?? {}, pools = (o.default_pools ?? o.pools) as string[] | undefined, more = Object.keys(o).filter((k) => !['default_pools', 'pools', 'fallback_pool'].includes(k)).length;
  const parts = [pools?.length && `Uses ${pools.map(nameOf).join(', then ')}`, o.fallback_pool && `falls back to ${nameOf(o.fallback_pool)}`, more && `changes ${more} more ${more === 1 ? 'setting' : 'settings'}`].filter(Boolean).join(', ');
  return parts ? parts.replace(/^./, (c) => c.toUpperCase()) : 'Changes nothing';
}
/** In the order in which Cloudflare looks at them. */
export const sortRules = (rules: BalancerRule[]) => rules.map((rule, at) => ({ rule, at })).sort((a, b) => (a.rule.priority ?? 0) - (b.rule.priority ?? 0) || a.at - b.at);
/** Only these keep the balancer's list whole, because Cloudflare replaces all rules at once. */
export function withRule(rules: BalancerRule[], at: number | null, next: BalancerRule | null): BalancerRule[] {
  if (at === null) return next ? [...rules, next] : rules;
  return rules.flatMap((r, i) => (i !== at ? [r] : next ? [next] : []));
}

/* ---------- Changes of health ---------- */

export interface HealthEvent {
  datetime: string;
  scope: string;
  region: string;
  poolId: string;
  poolName: string;
  poolHealth: string;
  poolHealthChanged: number;
  changedOriginName: string;
  changedOriginHealth: string;
  poolCriticalOriginCount: number;
  poolMinimumHealthyOrigins: number;
  origins: { originName: string; ip: string; fqdn: string; health: string; failureReason: string; responseCode: number; enabled: number }[];
}
export const eventState = (health: string): State => (health === 'critical' ? 'down' : health === 'healthy' || health === 'degraded' ? health : 'unknown');
/** "fra-1 went down", and what that meant for the pool. */
export function eventText(e: Pick<HealthEvent, 'poolName' | 'poolHealth' | 'poolHealthChanged' | 'changedOriginName' | 'changedOriginHealth'>): { title: string; pool: string } {
  const verb = (health: string) => (health === 'healthy' ? 'is healthy again' : health === 'critical' ? 'went down' : 'has no known state');
  const pool = e.poolHealth === 'critical' ? 'is down' : e.poolHealth === 'degraded' ? 'still works, with fewer servers' : e.poolHealth === 'healthy' ? 'is healthy' : 'has no known state';
  return e.changedOriginName ? { title: `${e.changedOriginName} ${verb(e.changedOriginHealth)}`, pool: `The pool ${e.poolName} ${pool}` } : { title: `The pool ${e.poolName} ${pool}`, pool: '' };
}

/** Seven days at a time, up to 90 days back, which is what Cloudflare allows. */
export const LOG_WEEKS = 12;
export function weekOf(back: number, now = Date.now()) {
  const WEEK = 7 * 86_400_000, iso = (t: number) => new Date(t).toISOString().replace(/\.\d+Z$/, 'Z'), until = now - back * WEEK;
  return { since: iso(until - WEEK + 60_000), until: iso(until) };
}
