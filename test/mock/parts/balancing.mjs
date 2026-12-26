// Load balancing, health checks and waiting rooms: health, figures, previews, planned events and changes.
// PATCH overwrites the given properties as a whole, as Cloudflare documents it, so a list that is sent incomplete really loses entries.
import { answer, chance, hours } from '../figures.mjs';
import { SEEDS } from '../seeds.mjs';

const HOUR = 3_600_000, DAY = 24 * HOUR;
/** Servers that do not answer. */
const DOWN = { '203.0.113.11': ['HTTP timeout occurred', 0], '192.0.2.31': ['Response code mismatch error', 502], '192.0.2.32': ['TCP connection failed', 0] };
const REGIONS = { WEU: 0.42, SEAS: 0.21, ENAM: 0.2, SAS: 0.12, OC: 0.05 };
/** Pools that got visitors: for each balancer its pools with their share and servers. */
const TRAFFIC = {
  'www.example.com': [['europe', 0.56, 'fra-1'], ['north-america', 0.44, 'iad-1']], 'api.example.com': [['north-america', 0.7, 'iad-1'], ['europe', 0.3, 'fra-1']],
  'shop.example.com': [['europe', 0.93, 'fra-1'], ['oregon', 0.05, 'pdx-1'], ['maintenance', 0.02, 'static-page']], 'app.example.com': [['europe', 0.74, 'fra-1'], ['north-america', 0.26, 'iad-1']],
};
const RTT = { europe: { WEU: 14, SEAS: 168, ENAM: 88, SAS: 122, OC: 262 }, 'north-america': { WEU: 91, SEAS: 214, ENAM: 11, SAS: 204, OC: 196 }, oregon: { WEU: 141, SEAS: 162, ENAM: 66, SAS: 219, OC: 138 } };

const listed = (db, path, id) => { if (!db.products.has(path)) db.products.set(path, structuredClone(SEEDS[id])); return db.products.get(path); };
const poolsOf = (db) => listed(db, 'load_balancers/pools', 'load-balancing/pools'), balancersOf = (db) => listed(db, 'load_balancers', 'balancing/balancers'), checksOf = (db) => listed(db, 'healthchecks', 'balancing/health'), roomsOf = (db) => listed(db, 'waiting_rooms', 'balancing/waiting');

const requests = () => hours().flatMap(({ t, busy }) => Object.entries(TRAFFIC).flatMap(([lbName, pools], b) => pools.flatMap(([selectedPoolName, share, selectedOriginName]) => Object.entries(REGIONS).map(([region, part]) => {
  const n = Math.round((9200 / (b + 1)) * busy * share * part * (0.8 + 0.4 * chance(`${lbName} ${t} ${selectedPoolName} ${region}`)));
  return { t, n, v: {}, d: { lbName, selectedPoolName, selectedOriginName, region, coloCode: { WEU: 'FRA', SEAS: 'SIN', ENAM: 'IAD', SAS: 'CMB', OC: 'SYD' }[region], selectedPoolHealthy: selectedPoolName === 'oregon' ? 0 : 1, errorType: selectedPoolName === 'maintenance' ? 'noHealthyOrigins' : '', selectedPoolAvgRttMs: RTT[selectedPoolName]?.[region] ?? 0, steeringPolicy: 'dynamic_latency' } };
})))).filter((f) => f.n > 0);

/** Changes of health: hours ago, pool, server that changed, its state, reason, state of the pool, scope. */
const CHANGES = [
  [3, 'europe', 'fra-2', 'critical', 'httpTimeout', 'degraded', 'global'], [3.02, 'europe', 'fra-2', 'critical', 'httpTimeout', 'degraded', 'regional'], [20, 'oregon', 'pdx-2', 'critical', 'tcpFailure', 'critical', 'global'], [21.5, 'oregon', 'pdx-1', 'critical', 'codeMismatch', 'degraded', 'global'],
  [52, 'north-america', 'iad-1', 'healthy', 'noFailure', 'healthy', 'global'], [52.4, 'north-america', 'iad-1', 'critical', 'tlsHandshakeFailure', 'critical', 'global'], [120, 'europe', 'fra-2', 'healthy', 'noFailure', 'healthy', 'global'], [121, 'europe', 'fra-2', 'critical', 'httpTimeout', 'degraded', 'global'], [260, 'oregon', 'pdx-1', 'healthy', 'noFailure', 'healthy', 'global'],
];
const changes = (db) => CHANGES.map(([ago, poolName, changedOriginName, changedOriginHealth, failureReason, poolHealth, scope]) => {
  const pool = poolsOf(db).find((p) => p.name === poolName), origins = (pool?.origins ?? []).map((o) => { const mine = o.name === changedOriginName, health = mine ? changedOriginHealth : 'healthy'; return { originName: o.name, ip: o.address, fqdn: '', health, failureReason: mine ? failureReason : 'noFailure', responseCode: mine && failureReason === 'codeMismatch' ? 502 : health === 'healthy' ? 200 : 0, enabled: o.enabled === false ? 0 : 1 }; });
  return { t: Date.now() - ago * HOUR, n: 1, v: {}, d: { scope, region: scope === 'global' ? 'GLOBAL' : 'WEU', poolId: pool?.id ?? '', poolName, poolHealth, poolHealthChanged: poolHealth === 'degraded' ? 0 : 1, changedOriginName, changedOriginHealth, poolCriticalOriginCount: 1, poolMinimumHealthyOrigins: pool?.minimum_origins ?? 1, origins } };
});

/** One entry per check of each region and of all together, each for several checks. */
const checks = (db) => checksOf(db).filter((c) => !c.suspended && c.status !== 'unknown').flatMap((c, k) => hours().flatMap(({ t }, h) => ['GLOBAL', 'WNAM', 'WEU'].map((region, r) => {
  const bad = c.status === 'unhealthy' ? h < 6 || h % 47 === 0 : k === 0 && (h === 40 || h === 41), web = c.type !== 'TCP', base = 60 + r * 45 + 20 * chance(`${c.id} ${t} ${region}`), tcpConnMs = Math.round(base * 0.3), tlsHandshakeMs = web ? Math.round(base * 0.35) : 0, timeToFirstByteMs = web ? Math.round(base * 0.7) : 0;
  const reason = c.status === 'unhealthy' ? 'Response code mismatch error' : 'HTTP timeout occurred';
  return { t, n: 60, d: { healthCheckId: c.id, healthCheckName: c.name, region, scope: region === 'GLOBAL' ? 'global' : 'regional', healthStatus: bad ? 'unhealthy' : 'healthy', healthChanged: (c.status === 'unhealthy' ? [0, 5, 6].includes(h) : k === 0 && [39, 41].includes(h)) ? 1 : 0, failureReason: bad ? reason : 'No failures', originIp: c.address, originIP: c.address, fqdn: '', originResponseStatus: !web ? 0 : bad ? (c.status === 'unhealthy' ? 503 : 0) : 200, expectedResponseCodes: web ? '200' : '', rttMs: tcpConnMs + tlsHandshakeMs + timeToFirstByteMs, tcpConnMs, tlsHandshakeMs, timeToFirstByteMs }, v: { rttMs: tcpConnMs + tlsHandshakeMs + timeToFirstByteMs, tcpConnMs, tlsHandshakeMs, timeToFirstByteMs } };
})));

/** Visitors of the first and the third waiting room. A negative number says that there is no value. */
const visitors = (db) => roomsOf(db).filter((r) => !r.suspended).slice(0, 2).flatMap((room, k) => hours().map(({ t, busy }, h) => {
  const rush = k === 0 && [0, 1, 30, 31].includes(h % 168), active = Math.min(room.total_active_users, Math.round(room.total_active_users * busy * (rush ? 3 : 0.6))), queued = rush ? Math.round(room.total_active_users * 1.7) : 0;
  return { t, n: 60, d: { waitingRoomId: room.id }, v: { totalActiveUsers: active, totalQueuedUsers: queued, totalActiveUsersConfig: room.total_active_users, newUsersPerMinute: Math.round(room.new_users_per_minute * busy * (rush ? 1 : 0.4)), newUsersPerMinuteConfig: room.new_users_per_minute, totalTimeWaitedP50: rush ? 260 : -1, totalTimeWaitedP95: rush ? 840 : -1, timeOnOriginP50: 190 + 60 * busy } };
}));

const MINE = /\b(LbHealth|LbTraffic|LbDay|HealthMetrics|HealthLog|HealthDay|RoomMetrics)\(/;
export function graphql(query, variables, db) {
  if (!MINE.test(query)) return undefined;
  const kept = (db.balancing ??= {}), all = (name, make) => () => (kept[name] ??= make(db));
  if (query.includes('LbHealth(')) return answer(query, variables, { lbHealthEvents: () => changes(db) }, variables.account === db.accounts[0].id);
  return answer(query, variables, { loadBalancingRequestsAdaptiveGroups: all('requests', requests), healthCheckEventsAdaptiveGroups: () => checks(db), healthCheckEventsAdaptive: () => checks(db), waitingRoomAnalyticsAdaptiveGroups: () => visitors(db) }, variables.zone === db.zones[0].id, 'zones');
}

/** What Cloudflare finds when it tests a pool from one place. */
const tested = (pool) => ({ healthy: !(pool.origins ?? []).filter((o) => o.enabled !== false).every((o) => DOWN[o.address]), origins: (pool.origins ?? []).filter((o) => o.enabled !== false).map((o) => { const [reason, code] = DOWN[o.address] ?? ['No failures', 200]; return { [o.address]: { healthy: !DOWN[o.address], failure_reason: reason, response_code: code, rtt: DOWN[o.address] ? '0s' : `${(12 + 40 * chance(o.address)).toFixed(1)}ms` } }; }) });
const uses = (b, id) => [...(b.default_pools ?? []), b.fallback_pool, ...Object.values(b.region_pools ?? {}).flat(), ...Object.values(b.country_pools ?? {}).flat(), ...(b.rules ?? []).flatMap((r) => r.overrides?.default_pools ?? [])].includes(id);
const NAME = /^[\w-]+$/;

export default async function ({ is, A, Z, path, body, method, db, ok, fail, paged, send, hex, daysAgo }) {
  let m;
  const done = (value) => { void value; return true; }, now = () => ({ modified_on: daysAgo(0) });
  if (path === '/graphql' && MINE.test(body?.query ?? '')) {
    const zone = db.zones.find((z) => z.id === body.variables?.zone), no = (message) => done(send(200, { data: null, errors: [{ message, path: ['viewer'], extensions: { code: 'authz' } }] }));
    if (zone?.plan.name.startsWith('Free')) return no(`zone '${zone.id}' does not have access to the path. Refer to this page for more details about access controls: https://developers.cloudflare.com/analytics/graphql-api/errors/`);
    if (body.variables?.since && body.query.includes('LbHealth(') && Date.parse(body.variables.until) - Date.parse(body.variables.since) > 7 * DAY) return no('query time range is too large: at most 7 days');
    return false;
  }
  if (/\/load_balancers\//.test(path) || /\/(healthchecks|waiting_rooms|load_balancers)$/.test(path) || /\/(healthchecks|waiting_rooms)\//.test(path)) { poolsOf(db); balancersOf(db); checksOf(db); roomsOf(db); }

  /* Pools and monitors */
  if ((m = is(`GET ${A}/load_balancers/pools/(\\w+)/health`))) {
    const pool = poolsOf(db).find((p) => p.id === m[2]);
    if (!pool) return done(fail(404, 1001, 'object could not be found'));
    if (db.refuseHealth) return done(fail(403, 10_000, 'Authentication error'));
    return done(ok({ pool_id: pool.id, pop_health: !pool.monitor ? {} : Object.fromEntries((pool.check_regions ?? ['WNAM']).map((r) => { const found = tested(pool); if (r === 'ENAM') for (const o of found.origins) if (o['203.0.113.11']) o['203.0.113.11'] = { healthy: true, failure_reason: 'No failures', response_code: 200, rtt: '91.3ms' }; return [r, found]; })) }));
  }
  if ((m = is(`GET ${A}/load_balancers/pools/(\\w+)/references`))) return done(ok(balancersOf(db).filter((b) => uses(b, m[2])).map((b) => ({ reference_type: 'referrer', resource_id: b.id, resource_name: b.name, resource_type: 'load_balancer' }))));
  if ((m = is(`POST ${A}/load_balancers/pools/(\\w+)/preview`))) { (db.previews ??= new Map()).set('0123456789abcdef0123456789abcdef', { pool: m[2], asked: 0, path: body.path }); return done(ok({ preview_id: '0123456789abcdef0123456789abcdef', pools: { [m[2]]: 'pool' } })); }
  if ((m = is(`GET ${A}/load_balancers/preview/(\\w+)`))) {
    const p = db.previews?.get(m[2]), pool = poolsOf(db).find((x) => x.id === p?.pool);
    // The first answer comes before the result.
    if (!p || p.asked++ < 1) return done(ok({}));
    const { origins, healthy } = tested(pool);
    return done(ok({ [pool.id]: { healthy, origins } }));
  }
  if (is(`POST ${A}/load_balancers/pools`)) {
    if (!NAME.test(body.name ?? '') || !body.origins?.length) return done(fail(400, 1002, 'name and origins are required: validation failed'));
    const pool = { id: hex(`pool ${body.name}`), description: '', enabled: true, minimum_origins: 1, monitor: null, check_regions: null, created_on: daysAgo(0), ...now(), ...body };
    poolsOf(db).push(pool);
    return done(ok(pool));
  }
  if ((m = is(`(PATCH|DELETE) ${A}/load_balancers/(pools|monitors)/(\\w+)`))) {
    const list = m[3] === 'pools' ? poolsOf(db) : listed(db, 'load_balancers/monitors', 'load-balancing/monitors'), at = list.findIndex((x) => x.id === m[4]), user = m[3] === 'pools' ? balancersOf(db).find((b) => uses(b, m[4])) : poolsOf(db).find((p) => p.monitor === m[4]);
    if (at < 0) return done(fail(404, 1001, 'object could not be found'));
    if (method === 'DELETE') { if (user) return done(fail(412, 1005, `object is referenced by others: ${user.name}`)); list.splice(at, 1); return done(ok({ id: m[4] })); }
    if (body.origins?.some((o) => 'disabled_at' in o || Object.values(o).includes(null))) return done(fail(400, 1002, 'origins: validation failed'));
    if (body.origins && new Set(body.origins.map((o) => o.address)).size < body.origins.length) return done(fail(400, 1002, 'origins: addresses must be unique'));
    return done(ok(Object.assign(list[at], structuredClone(body), now())));
  }
  if (is(`POST ${A}/load_balancers/monitors`)) { const monitor = { id: hex(`monitor ${JSON.stringify(body)}`), created_on: daysAgo(0), ...now(), ...body }; listed(db, 'load_balancers/monitors', 'load-balancing/monitors').push(monitor); return done(ok(monitor)); }

  /* Balancers and health checks */
  for (const [path, list, needed] of [['load_balancers', balancersOf, ['name', 'default_pools', 'fallback_pool']], ['healthchecks', checksOf, ['name', 'address']]]) {
    if (is(`POST ${Z}/${path}`)) {
      const missing = needed.filter((k) => !body[k]?.length);
      if (missing.length) return done(fail(400, 1002, `${missing.join(', ')}: validation failed`));
      const item = { id: hex(`${path} ${body.name}`), ...(path === 'healthchecks' ? { status: 'unknown', suspended: false } : { enabled: true }), created_on: daysAgo(0), ...now(), ...body };
      list(db).push(item);
      return done(ok(item));
    }
    if ((m = is(`(PATCH|DELETE) ${Z}/${path}/(\\w+)`))) {
      const rows = list(db), at = rows.findIndex((x) => x.id === m[3]);
      if (at < 0) return done(fail(404, 1001, 'object could not be found'));
      if (method === 'DELETE') { rows.splice(at, 1); return done(ok({ id: m[3] })); }
      return done(ok(Object.assign(rows[at], structuredClone(body), now())));
    }
  }

  /* Waiting rooms */
  const events = (id) => ((db.roomEvents ??= new Map()).has(id) ? db.roomEvents.get(id) : db.roomEvents.set(id, id === roomsOf(db)[0].id ? [
    { id: hex('event 1'), name: 'friday_tickets', description: 'Concert in the old harbour', event_start_time: daysAgo(-3), event_end_time: daysAgo(-3.2), prequeue_start_time: daysAgo(-2.98), shuffle_at_event_start: true, queueing_method: 'random', total_active_users: 6000, new_users_per_minute: 1500, session_duration: null, disable_session_renewal: null, custom_page_html: null, suspended: false, ...now() },
    { id: hex('event 2'), name: 'autumn_sale', description: '', event_start_time: daysAgo(40), event_end_time: daysAgo(39.8), prequeue_start_time: null, shuffle_at_event_start: false, queueing_method: null, total_active_users: null, new_users_per_minute: null, session_duration: 3, disable_session_renewal: null, custom_page_html: null, suspended: false, ...now() },
  ] : []).get(id));
  if (is(`GET ${Z}/waiting_rooms/settings`)) return done(ok({ search_engine_crawler_bypass: db.crawlerBypass ?? false }));
  if (is(`PATCH ${Z}/waiting_rooms/settings`)) { db.crawlerBypass = body.search_engine_crawler_bypass; return done(ok(body)); }
  if (is(`POST ${Z}/waiting_rooms/preview`)) return done(ok({ preview_url: 'http://waitingrooms.dev/preview/35af8c12-made-up' }));
  if ((m = is(`GET ${Z}/waiting_rooms/(\\w+)/status`))) {
    const room = roomsOf(db).find((r) => r.id === m[2]), first = room === roomsOf(db)[0];
    if (!room) return done(fail(404, 1001, 'waiting room not found'));
    return done(ok({ status: room.suspended ? 'suspended' : first ? 'queueing' : 'not_queueing', event_id: '', estimated_queued_users: first ? 3400 : 0, estimated_total_active_users: Math.round(room.total_active_users * (first ? 1 : 0.31)), max_estimated_time_minutes: first ? 7 : 0 }));
  }
  if ((m = is(`(PATCH) ${Z}/waiting_rooms/(\\w+)`)) && m[3] !== 'settings') { const room = roomsOf(db).find((r) => r.id === m[3]); return done(room ? ok(Object.assign(room, structuredClone(body), now())) : fail(404, 1001, 'waiting room not found')); }
  if ((m = is(`GET ${Z}/waiting_rooms/(\\w+)/events`))) return done(paged(events(m[2])));
  if ((m = is(`POST ${Z}/waiting_rooms/(\\w+)/events`))) { const event = { id: hex(`event ${body.name}`), suspended: false, ...now(), ...body }; events(m[2]).push(event); return done(ok(event)); }
  if ((m = is(`(GET|PATCH|DELETE) ${Z}/waiting_rooms/(\\w+)/events/(\\w+)`))) {
    const list = events(m[3]), at = list.findIndex((e) => e.id === m[4]);
    if (at < 0) return done(fail(404, 1001, 'event not found'));
    if (method === 'DELETE') { list.splice(at, 1); return done(ok({ id: m[4] })); }
    return done(ok(method === 'GET' ? list[at] : Object.assign(list[at], body, now())));
  }
  const rules = (id) => ((db.roomRules ??= new Map()).get(id) ?? db.roomRules.set(id, id === roomsOf(db)[0].id ? [{ id: hex('room rule'), action: 'bypass_waiting_room', description: 'Our office and the ticket machines', enabled: true, expression: 'ip.src in {203.0.113.0/28}', last_updated: daysAgo(9), version: '1' }] : []).get(id));
  if ((m = is(`GET ${Z}/waiting_rooms/(\\w+)/rules`))) return done(ok(rules(m[2])));
  if ((m = is(`POST ${Z}/waiting_rooms/(\\w+)/rules`))) { rules(m[2]).push({ id: hex(`room rule ${body.expression}`), last_updated: daysAgo(0), version: '1', ...body }); return done(ok(rules(m[2]))); }
  if ((m = is(`(PATCH|DELETE) ${Z}/waiting_rooms/(\\w+)/rules/(\\w+)`))) {
    const list = rules(m[3]), at = list.findIndex((r) => r.id === m[4]);
    if (method === 'DELETE') list.splice(at, 1);
    else if (!body.action || !body.expression) return done(fail(400, 1002, 'action and expression are required'));
    else Object.assign(list[at], body, { last_updated: daysAgo(0) });
    return done(ok(list));
  }
  return false;
}
