import { describe, expect, it, vi } from 'vitest';
import { affinityLimits, affinityProblem, balancerEffects, balancerState, eventText, onFallback, placesNow, poolEffect, poolHealth, poolsOf, readHealth, readServers, ruleText, serverForm, serverHealth, serverOf, serverProblem, servingPools, shares, sortRules, steeringOf, toSend, upText, weekOf, withPlace, withRule, type Balancer, type Origin, type Pool, type State } from '../../src/renderer/src/lib/balancing';
import { differences } from '../../src/renderer/src/lib/careful';
import { checkProblem, goodText, healthBody, healthForm, monitorBody, monitorForm, newMonitor, readHeaders, readTime, reasonOf, regionName, requestText, seconds, showHeaders, type HealthCheck, type Monitor } from '../../src/renderer/src/lib/server-checks';

vi.hoisted(() => vi.stubGlobal('window', {}));

const origins: Origin[] = [{ name: 'a', address: '203.0.113.1', enabled: true, weight: 1 }, { name: 'b', address: '203.0.113.2', enabled: true, weight: 0.5 }, { name: 'c', address: '203.0.113.3', enabled: false, weight: 1 }];
const pool = (extra: Partial<Pool> = {}): Pool => ({ id: 'p', name: 'europe', enabled: true, monitor: 'm', minimum_origins: 1, origins, ...extra });
const seen = (healthy: boolean, more = {}) => ({ healthy, failure_reason: healthy ? 'No failures' : 'TCP connection failed', response_code: healthy ? 200 : 0, rtt: healthy ? '20ms' : '0s', ...more });
const from = (region: string, a: boolean, b: boolean) => ({ [region]: { healthy: a || b, origins: [{ '203.0.113.1': seen(a) }, { '203.0.113.2': seen(b) }] } });

describe('the health of a pool', () => {
  it('is read from one result for each place, and from one for all of them', () => {
    expect(readHealth({ pop_health: { ...from('WEU', true, false), ...from('ENAM', true, true) } }).map((p) => [p.region, p.servers.map((s) => s.seen.healthy)])).toEqual([['ENAM', [true, true]], ['WEU', [true, false]]]);
    expect(readHealth({ pop_health: { healthy: true, origins: [{ '203.0.113.1': seen(true) }] } })).toMatchObject([{ region: '', healthy: true, servers: [{ address: '203.0.113.1', seen: { code: 200, time: 20 } }] }]);
    for (const nothing of [null, undefined, {}, { pop_health: null }]) expect(readHealth(nothing)).toEqual([]);
  });
  it('counts a server as up if most places reach it', () => {
    const places = readHealth({ pop_health: { ...from('WEU', true, true), ...from('ENAM', true, false), ...from('OC', true, true) } });
    expect(serverHealth(pool(), places, 1)).toMatchObject({ state: 'healthy', up: 2, of: 3 });
    expect(serverHealth(pool(), readHealth({ pop_health: { ...from('WEU', true, true), ...from('ENAM', true, false) } }), 1)).toMatchObject({ state: 'down', reason: 'TCP connection failed' });
  });
  it('does not mix the time of failed checks into the time of an answer', () => {
    const places = readHealth({ pop_health: { ...from('WEU', true, true), ...from('ENAM', true, false), ...from('OC', true, true) } });
    expect(serverHealth(pool(), places, 1).time).toBe(20);
    expect(serverHealth(pool(), readHealth({ pop_health: from('WEU', true, false) }), 1).time).toBeNull();
  });
  it('uses the order of the servers if a result does not name the address', () => {
    const places = readHealth({ pop_health: { WEU: { healthy: true, origins: [{ 'one.example.com': seen(true) }, { 'two.example.com': seen(false) }] } } });
    expect([0, 1, 2].map((i) => serverHealth(pool(), places, i).state)).toEqual(['healthy', 'down', 'off']);
  });
  const both = readHealth({ pop_health: from('WEU', true, true) }), one = readHealth({ pop_health: from('WEU', true, false) });
  it.each([
    ['healthy', pool(), both, 'healthy', '2 of 2 servers up'], ['one of two is down', pool(), one, 'degraded', '1 of 2 servers up'], ['too few are up', pool({ minimum_origins: 2 }), one, 'down', '1 of 2 servers up, needs 2'], ['too few are on', pool({ minimum_origins: 3 }), both, 'down', '2 servers on, needs 3'],
    ['turned off', pool({ enabled: false }), both, 'off', 'Gets no traffic'], ['no monitor', pool({ monitor: null }), [], 'unwatched', '2 servers'], ['no result yet', pool(), [], 'unknown', '2 servers'], ['no servers', pool({ origins: [] }), [], 'down', 'No server is on'],
  ] as [string, Pool, typeof both, State, string][])('%s', (_, p, places, state, text) => { const health = poolHealth(p, places); expect([health.state, upText(health)]).toEqual([state, text]); });
  it('gives servers that are down no share', () => {
    expect(shares(origins, ['healthy', 'healthy', 'off'])).toEqual([2 / 3, 1 / 3, 0]);
    expect(shares(origins, ['down', 'healthy', 'off'])).toEqual([0, 1, 0]);
    expect(shares(origins, ['down', 'down', 'off'])).toEqual([null, null, null]);
  });
});

describe('servers of a pool', () => {
  const form = (extra = {}) => ({ ...serverForm(), name: 'web-1', address: '203.0.113.9', ...extra });
  it('keep everything that the form does not show', () => {
    const old = { name: 'a', address: '203.0.113.1', enabled: false, weight: 0.5, port: 8443, header: { Host: ['app.example.com'] }, flatten_cname: true, disabled_at: '2026-01-01T00:00:00Z', virtual_network_id: 'n' } as Origin;
    expect(serverOf({ ...serverForm(old), weight: '0.7' }, old)).toEqual({ ...old, weight: 0.7 });
    expect(toSend([old])[0]).toEqual({ name: 'a', address: '203.0.113.1', enabled: false, weight: 0.5, port: 8443, header: { Host: ['app.example.com'] }, flatten_cname: true, virtual_network_id: 'n' });
  });
  it('lose their port and their header only on purpose', () => {
    const old: Origin = { name: 'a', address: '203.0.113.1', enabled: true, weight: 1, port: 8443, header: { Host: ['app.example.com'] } };
    expect(serverOf({ ...serverForm(old), port: '', host: '' }, old)).toMatchObject({ port: 0, header: {} });
    expect(serverOf(form())).toEqual({ enabled: true, name: 'web-1', address: '203.0.113.9', weight: 1 });
  });
  it.each([
    [{}, null], [{ name: '' }, /name/], [{ name: 'a' }, /called a/], [{ address: 'https://203.0.113.9' }, /without https/], [{ address: '203.0.113.1' }, /only once/], [{ address: '10.0.0.5' }, /private network/], [{ address: '10.0.0.5', network: 'n' }, null], [{ address: '172.32.0.1' }, null], [{ address: 'fd00::1' }, /private network/],
    [{ port: '70000' }, /65535/], [{ port: '8443' }, null], [{ weight: '1.5' }, /from 0 to 1/], [{ weight: '0' }, null], [{ weight: '.25' }, null], [{ weight: '' }, /from 0 to 1/], [{ host: 'https://app.example.com' }, /hostname/], [{ host: 'app.example.com:8080' }, null],
  ] as [object, RegExp | null][])('%j', (change, problem) => { const found = serverProblem(form(change), origins); if (problem) expect(found).toMatch(problem); else expect(found).toBeNull(); });
  it('are read from lines with an address, or with a name and an address', () => expect(readServers(' 203.0.113.1\n\nweb 2   web.example.com ')).toEqual([{ name: '203.0.113.1', address: '203.0.113.1', enabled: true }, { name: 'web 2', address: 'web.example.com', enabled: true }]));
  it('say when a pool stops working without them', () => {
    const off = (...names: string[]) => origins.map((o) => (names.includes(o.name!) ? { ...o, enabled: false } : o));
    expect(poolEffect(pool(), off('a'), ['healthy', 'healthy', 'off'])).toBeNull();
    expect(poolEffect(pool(), off('a'), ['healthy', 'down', 'off'])).toMatch(/do not pass their checks/);
    expect(poolEffect(pool(), off('a', 'b'), ['healthy', 'healthy', 'off'])).toMatch(/No server of the pool europe is left/);
    expect(poolEffect(pool({ minimum_origins: 2 }), off('a'), ['healthy', 'healthy', 'off'])).toMatch(/Only 1 server is left, and this pool needs 2/);
    expect(poolEffect(pool({ enabled: false }), [], [])).toBeNull();
  });
});

describe('where visitors go', () => {
  const states: Record<string, State> = { a: 'down', b: 'healthy', c: 'healthy', d: 'unwatched' }, stateOf = (id: string) => states[id], name = (id: string) => id.toUpperCase();
  const lb = (extra: Partial<Balancer> = {}): Balancer => ({ id: 'l', name: 'www.example.com', default_pools: ['a', 'b', 'c'], fallback_pool: 'd', steering_policy: 'off', ...extra });
  it('is the first healthy pool, or all of them, by the steering', () => {
    expect(servingPools(lb(), stateOf)).toEqual(['b']);
    expect(servingPools(lb({ steering_policy: 'dynamic_latency' }), stateOf)).toEqual(['b', 'c']);
    expect(servingPools(lb({ steering_policy: 'random', random_steering: { default_weight: 1, pool_weights: { b: 0 } } }), stateOf)).toEqual(['c']);
    expect(servingPools(lb({ default_pools: ['a'] }), stateOf)).toEqual(['d']);
    // A pool can be in the list and the fallback pool as well.
    expect([lb({ default_pools: ['a'] }), lb({ default_pools: ['a', 'd'] }), lb({ default_pools: [] })].map((b) => onFallback(b, stateOf))).toEqual([true, false, true]);
  });
  it('follows regions if they have pools, also without a name for the steering', () => {
    const b = lb({ steering_policy: '', default_pools: ['b'], region_pools: { WEU: ['c'] }, country_pools: { DE: ['a'] } });
    expect(steeringOf(b)).toBe('geo');
    expect(poolsOf(b)).toEqual(['b', 'c', 'a']);
    expect(poolsOf({ ...b, steering_policy: 'random' })).toEqual(['b']);
  });
  it('is one pool for each region, and the fallback pool where none is usable', () => {
    const b = lb({ steering_policy: 'geo', default_pools: ['a', 'b', 'c'], region_pools: { WEU: ['c', 'b'] }, country_pools: { DE: ['a'] } });
    expect(placesNow(b, stateOf)).toEqual([{ code: '', pool: 'b', fallback: false }, { kind: 'region_pools', code: 'WEU', pool: 'c', fallback: false }, { kind: 'country_pools', code: 'DE', pool: 'd', fallback: true }]);
    expect(servingPools(b, stateOf)).toEqual(['b', 'c', 'd']);
    expect(servingPools(lb({ steering_policy: 'geo' }), stateOf)).toEqual(['b']);
  });
  it('makes a balancer as healthy as its pools', () => {
    expect(balancerState(lb(), stateOf)).toBe('degraded');
    expect(balancerState(lb({ default_pools: ['b', 'c'] }), stateOf)).toBe('healthy');
    expect(balancerState(lb({ default_pools: ['a'] }), stateOf)).toBe('down');
    expect(balancerState(lb({ default_pools: ['d'] }), stateOf)).toBe('unwatched');
    expect(balancerState(lb({ enabled: false }), stateOf)).toBe('off');
    expect(balancerState(lb({ default_pools: ['b', 'x'] }), stateOf)).toBeUndefined();
  });
  it('is told before a change', () => {
    expect(balancerEffects(lb(), { default_pools: ['c', 'b'] }, stateOf, name)).toEqual(['Visitors go to C from now on, instead of B.']);
    expect(balancerEffects(lb(), { default_pools: ['b', 'a', 'c'] }, stateOf, name)).toEqual([]);
    const spread = lb({ steering_policy: 'random' }), weights = { random_steering: { default_weight: 1, pool_weights: { b: 0.25 } } };
    expect(balancerEffects(spread, weights, stateOf, name)).toEqual(['From now on, B gets 20% of the visitors, C gets 80% of the visitors.']);
    expect(balancerEffects({ ...spread, steering_policy: 'least_connections' }, weights, stateOf, name)).toEqual(['Cloudflare uses the new weights for B and C from now on.']);
    expect(balancerEffects({ ...spread, ...weights }, weights, stateOf, name)).toEqual([]);
    expect(balancerEffects(lb(), { default_pools: ['a'] }, stateOf, name)).toEqual(['This pool is down or off now, so everybody gets the fallback pool D.']);
    expect(balancerEffects(lb(), { default_pools: [] }, stateOf, name)).toEqual(['No pool is left, so everybody gets the fallback pool D.']);
    expect(balancerEffects(lb(), { steering_policy: 'geo' }, stateOf, name).at(-1)).toMatch(/No region has pools of its own yet/);
    expect(balancerEffects(lb({ steering_policy: 'geo', region_pools: { WEU: ['c'] } }), { steering_policy: 'random' }, stateOf, name).join(' ')).toMatch(/stay saved, but are not used/);
    expect(balancerEffects(lb({ default_pools: ['b', 'd'] }), { steering_policy: 'dynamic_latency' }, stateOf, name).at(-1)).toBe('Cloudflare cannot measure pools without a monitor.');
  });
  it('is not told if nothing moves', () => {
    for (const steering_policy of ['random', 'dynamic_latency', 'proximity', 'least_connections']) expect(balancerEffects(lb({ steering_policy }), { default_pools: ['c', 'b', 'a'] }, stateOf, name)).toEqual([]);
    // Without regions, the first pool still gets everybody.
    expect(balancerEffects(lb(), { steering_policy: 'geo' }, stateOf, name)).toEqual([expect.stringMatching(/^No region has pools of its own yet/)]);
    expect(balancerEffects(lb({ steering_policy: 'geo', region_pools: { WEU: ['c'] } }), { default_pools: ['b', 'c'] }, stateOf, name)).toEqual([]);
  });
  it('says with regions whom a change is about', () => {
    const b = lb({ steering_policy: 'geo', default_pools: ['b', 'c'], region_pools: { WEU: ['c'] }, country_pools: { DE: ['a'] } });
    expect(balancerEffects(b, { default_pools: ['c', 'b'] }, stateOf, name)).toEqual(['Visitors from all places without pools of their own go to C from now on, instead of B.']);
    expect(balancerEffects(b, { default_pools: ['a'] }, stateOf, name)).toEqual(['Visitors from all places without pools of their own get the fallback pool D from now on, instead of B.']);
    expect(balancerEffects(b, { fallback_pool: 'b' }, stateOf, name)).toEqual(['Visitors from places whose own pools are all down or off get the fallback pool B from now on.']);
    expect(balancerEffects(lb({ pool_sets: [{ name: 'all' }] }), { default_pools: ['c'] }, stateOf, name)).toEqual(['Visitors go to C from now on, instead of B.', 'For visitors that a pool set matches, nothing changes.']);
    expect(balancerEffects(lb({ pool_sets: [{ name: 'all', disabled: true }] }), { default_pools: ['c'] }, stateOf, name)).toHaveLength(1);
  });
  it('changes one place and keeps the others', () => {
    expect(withPlace({ WEU: ['a'], OC: ['b'] }, 'WEU', ['c', 'a'])).toEqual({ WEU: ['c', 'a'], OC: ['b'] });
    expect(withPlace({ WEU: ['a'], OC: ['b'] }, 'WEU', [])).toEqual({ OC: ['b'] });
    expect(withPlace(null, 'DE', ['a'])).toEqual({ DE: ['a'] });
  });
});

describe('visitors who stay on one server', () => {
  it.each([
    ['none', 'x', [], '', null], ['cookie', '', [], '', null], ['cookie', '60', [], '', /1800 to 604800/], ['header', '60', ['X-User'], '', null], ['header', '', [], '', /at least one header/], ['header', '', ['X User'], '', /not the name of a header/], ['header', '', ['cookie:session,user'], '', null], ['ip_cookie', '7200', [], '1.5', /whole number/],
  ] as [string, string, string[], string, RegExp | null][])('%s, %j, %j, %j', (kind, ttl, headers, drain, problem) => { const found = affinityProblem(kind, ttl, headers, drain); if (problem) expect(found).toMatch(problem); else expect(found).toBeNull(); });
  it('have other limits with headers', () => expect(affinityLimits('header').to).toBe(3600));
});

describe('rules of a balancer', () => {
  const rules = [{ name: 'late', priority: 10 }, { name: 'early', priority: 0 }, { name: 'also early' }];
  it('stand in the order in which Cloudflare looks at them', () => expect(sortRules(rules).map(({ rule, at }) => [rule.name, at])).toEqual([['early', 1], ['also early', 2], ['late', 0]]));
  it('are sent together, with one of them changed', () => {
    expect(withRule(rules, 1, { name: 'new' }).map((r) => r.name)).toEqual(['late', 'new', 'also early']);
    expect(withRule(rules, 0, null).map((r) => r.name)).toEqual(['early', 'also early']);
    expect(withRule(rules, null, { name: 'new' })).toHaveLength(4);
  });
  it.each([
    [{ fixed_response: { status_code: 503 } }, 'Answers with status 503, without any server'], [{ fixed_response: { location: 'https://example.com/' } }, 'Sends the visitor to https://example.com/'], [{ overrides: { default_pools: ['a', 'b'], fallback_pool: 'c' } }, 'Uses A, then B, falls back to C'], [{ overrides: { session_affinity: 'cookie' } }, 'Changes 1 more setting'], [{}, 'Changes nothing'],
  ])('%j', (rule, text) => expect(ruleText(rule, (id) => id.toUpperCase())).toBe(text));
});

describe('the log of changes', () => {
  it('says what happened to the server and to the pool', () => {
    expect(eventText({ poolName: 'europe', poolHealth: 'degraded', poolHealthChanged: 1, changedOriginName: 'fra-2', changedOriginHealth: 'critical' })).toEqual({ title: 'fra-2 went down', pool: 'The pool europe still works, with fewer servers' });
    expect(eventText({ poolName: 'europe', poolHealth: 'critical', poolHealthChanged: 1, changedOriginName: '', changedOriginHealth: '' }).title).toBe('The pool europe is down');
  });
  it('shows one week after the other, without a gap', () => {
    const now = Date.parse('2026-03-20T12:00:00Z'), [first, second] = [weekOf(0, now), weekOf(1, now)];
    expect(first).toEqual({ since: '2026-03-13T12:01:00Z', until: '2026-03-20T12:00:00Z' });
    expect(second.until).toBe('2026-03-13T12:00:00Z');
  });
});

describe('how servers are tested', () => {
  const monitor: Monitor = { id: 'm', description: 'Home', type: 'https', method: 'GET', path: '/', expected_codes: '2xx', expected_body: '', header: { Host: ['app.example.com'] }, interval: 60, timeout: 5, retries: 2, consecutive_down: 0, consecutive_up: 0, port: 0, follow_redirects: false, allow_insecure: false, probe_zone: '' };
  it('comes out of the form as it went in', () => expect(monitorBody(monitorForm(monitor))).toMatchObject({ description: 'Home', type: 'https', method: 'GET', path: '/', expected_codes: '2xx', header: { Host: ['app.example.com'] }, interval: 60, retries: 2, port: null }));
  it('leaves out what a new monitor has anyway', () => {
    expect(Object.keys(newMonitor(monitorForm()))).toEqual(['description', 'type', 'interval', 'timeout', 'retries', 'method', 'path', 'expected_codes', 'header', 'follow_redirects', 'allow_insecure']);
    expect(newMonitor({ ...monitorForm(), type: 'tcp', port: '5432' })).toEqual({ description: '', type: 'tcp', port: 5432, interval: 60, timeout: 5, retries: 2 });
  });
  it('has a method that fits its type, also after the type was changed', () => {
    const tcp = monitorForm({ id: 't', type: 'tcp', method: 'connection_established', port: 5432 });
    expect(differences(monitorBody(tcp), monitorBody({ ...tcp, type: 'https', port: '' }))).toMatchObject({ type: 'https', method: 'GET' });
    expect(differences(monitorBody(monitorForm(monitor)), monitorBody({ ...monitorForm(monitor), type: 'tcp', port: '22' }))).toEqual({ type: 'tcp', port: 22, method: 'connection_established' });
    expect(differences(monitorBody(tcp), monitorBody({ ...tcp, port: '22' }))).toEqual({ port: 22 });
    expect(monitorForm({ id: 'h', method: 'HEAD' }).method).toBe('HEAD');
  });
  it('keeps what the form of a health check does not know', () => {
    const check = { id: 'h', name: 'web', address: 'origin.example.com', type: 'HTTPS', check_regions: ['WEU'], http_config: { method: 'HEAD', path: '/up', port: 443, expected_codes: ['200', '2xx'], extra: 1 } } as unknown as HealthCheck;
    expect(healthBody(healthForm(check), check)).toMatchObject({ name: 'web', type: 'HTTPS', check_regions: ['WEU'], http_config: { method: 'HEAD', path: '/up', port: 443, expected_codes: ['200', '2xx'], extra: 1 } });
    expect(healthBody({ ...healthForm(check), type: 'tcp', port: '22', regions: [] }, check)).toMatchObject({ type: 'TCP', check_regions: null, tcp_config: { method: 'connection_established', port: 22 } });
  });
  it.each([
    [{}, null], [{ path: 'health' }, /start with a slash/], [{ codes: '200, 3xx' }, null], [{ codes: '2000' }, /look like 200 or 2xx/], [{ type: 'tcp' }, /Port must/], [{ type: 'icmp_ping' }, null], [{ headers: 'Host app.example.com' }, /Name: value/], [{ headers: 'User-Agent: x' }, /User-Agent/], [{ interval: '0' }, /time between checks/], [{ timeout: 'x' }, /time to wait/],
  ] as [object, RegExp | null][])('a monitor with %j', (change, problem) => { const found = checkProblem({ ...monitorForm(), ...change }, 'monitor'); if (problem) expect(found).toMatch(problem); else expect(found).toBeNull(); });
  it('asks for more in a health check', () => {
    const f = { ...healthForm(), name: 'web', address: 'origin.example.com' };
    expect(checkProblem(f, 'health')).toBeNull();
    expect(checkProblem({ ...f, name: 'my web' }, 'health')).toMatch(/only letters/);
    expect(checkProblem({ ...f, name: 'my web' }, 'health', 'my web')).toBeNull();
    expect(checkProblem({ ...f, name: '' }, 'health')).toMatch(/only letters/);
    expect(checkProblem({ ...f, address: 'origin.example.com/x' }, 'health')).toMatch(/without a path/);
    expect(checkProblem({ ...f, codes: '' }, 'health')).toMatch(/at least one/);
  });
  it('reads headers with several values', () => {
    expect(readHeaders('Accept: a\nAccept: b\nX-Key:c')).toEqual({ Accept: ['a', 'b'], 'X-Key': ['c'] });
    expect(showHeaders({ Accept: ['a', 'b'] })).toBe('Accept: a\nAccept: b');
  });
  it('is said in words', () => {
    expect(requestText(monitorForm(monitor))).toBe('GET https://server/');
    expect(requestText({ ...monitorForm(monitor), port: '8443', path: '/up' }, '2001:db8::1')).toBe('GET https://[2001:db8::1]:8443/up');
    expect(requestText({ ...monitorForm(), type: 'tcp', port: '22' }, '203.0.113.1')).toBe('TCP connection to 203.0.113.1:22');
    expect(goodText({ ...monitorForm(monitor), codes: '200, 3xx', body: 'ok', timeout: '1' })).toBe('The answer comes within 1 second with status 200 or 3xx and contains “ok”.');
    expect([60, 3600, 300, 90].map(seconds)).toEqual(['minute', 'hour', '5 minutes', '90 seconds']);
    expect(['WEU', 'global', 'fra07'].map(regionName)).toEqual(['Western Europe', 'All regions together', 'fra07']);
  });
  it.each([
    ['httpTimeout', 'The answer took too long'], ['HTTP timeout occurred', 'The answer took too long'], ['tcpTimeout', 'The connection timed out'], ['tcpConnectionFailed', 'Could not connect'], ['responseCodeMismatch', 'Another status code'], ['tlsUntrustedCert', 'The certificate is not trusted'], ['Response code mismatch: expected 200, received 503', 'Response code mismatch: expected 200, received 503'], ['somethingNew', 'Something new'],
  ])('%s', (code, text) => expect(reasonOf(code)?.text).toBe(text));
  it('has no reason for a server that is fine', () => { for (const fine of ['No failures', 'no_failures', 'noFailures', '', null]) expect(reasonOf(fine)).toBeNull(); });
  it('reads times with their unit', () => expect(['201.5ms', '1.5s', '0s', undefined].map(readTime)).toEqual([201.5, 1500, 0, null]));
});
