import { describe, expect, it } from 'vitest';
import { announceWarning, canAnnounce, network, specialHostnames, web3 } from '../../src/renderer/src/data/network';
import { blockEntry, healthOf, hostBody, insideProblem, networkProblem, routeBody, routeQuestion, siteBody, tunnelBody, tunnelQuestion } from '../../src/renderer/src/lib/network';
import { createBody, dropPath, editBody, toForm, type Form, type Row } from '../../src/renderer/src/lib/resource';
import { SEEDS } from '../mock/seeds.mjs';

const def = (id: string) => network.find((r) => r.id === id)!;
const saved = (id: string, row: Row, change: Form) => def(id).edit!.prepare!(editBody(def(id).fields!, { ...toForm(def(id).fields!, row), ...change }, row, def(id).edit!), { row, picked: {} }) as Row;

describe('networks', () => {
  it('are accepted only with a size', () => {
    for (const good of ['203.0.113.0/24', '0.0.0.0/0', '2001:db8::/32', '::/0']) expect(networkProblem(good), good).toBeNull();
    for (const bad of ['', '203.0.113.0', '203.0.113.0/33', '300.0.113.0/24', '2001:db8::/129', 'office', '203.0.113.0/24/1', '203.0.113.0/']) expect(networkProblem(bad), bad).toContain('with its size');
  });
  it('inside a tunnel are small and private', () => {
    for (const good of ['10.213.0.8/31', '172.16.0.1/30', '192.168.1.0/31', '169.254.240.0/31']) expect(insideProblem(good), good).toBeNull();
    for (const bad of ['10.213.0.8', '10.213.0.8/24', '172.32.0.1/31', '203.0.113.1/31', '169.254.10.0/31', '10.1/31']) expect(insideProblem(bad), bad).toContain('private network');
  });
});

describe('tunnels', () => {
  const [row]: Row[] = SEEDS['network/gre'], [ipsec]: Row[] = SEEDS['network/ipsec'];
  it('refuse a name that Cloudflare does not take, but leave an old one alone', () => {
    expect(() => saved('gre', row, { name: 'a name' })).toThrow('no spaces');
    expect(() => saved('gre', row, { name: 'sixteen_letters_' })).toThrow('up to 15');
    expect(saved('gre', { ...row, name: 'a very old name with spaces' }, { description: 'x' }).name).toBe('a very old name with spaces');
    expect(tunnelBody(255)({ name: 'sixteen_letters_', interface_address: '10.0.0.0/31' }, {}).name).toBe('sixteen_letters_');
  });
  it('send the target of the check as text, and what was emptied', () => {
    const body = saved('gre', { ...row, health_check: { ...row.health_check, target: { saved: '203.0.113.9', effective: '203.0.113.9' } } }, { description: '', mtu: '' });
    expect(body.health_check.target).toBe('203.0.113.9');
    expect([body.description, body.mtu]).toEqual(['', 1476]);
  });
  it('check the new address of a router, but keep another target', () => {
    const target = (tunnel: Row) => saved('gre', tunnel, { customer_gre_endpoint: '203.0.113.99' }).health_check.target;
    expect(target(row)).toBe('203.0.113.99');
    expect(target({ ...row, health_check: { ...row.health_check, target: '203.0.113.5' } })).toBe('203.0.113.5');
    expect(saved('ipsec', ipsec, { customer_endpoint: '' })).toMatchObject({ customer_endpoint: '', health_check: { target: ipsec.customer_endpoint } });
  });
  it('never send a key that was not entered', () => {
    expect(saved('ipsec', ipsec, { description: 'x' })).not.toHaveProperty('psk');
    expect(saved('ipsec', ipsec, { psk: 'new' }).psk).toBe('new');
  });
  it('do not keep secrets of the answer', () => {
    const copy: Row = { psk: 'a', bgp: { customer_asn: 1, md5_key: 'b' } };
    for (const id of ['gre', 'ipsec']) for (const path of def(id).hide!) dropPath(copy, path);
    expect(def('ipsec').hide).toEqual(['psk', 'bgp.md5_key']);
    expect(copy).toEqual({ bgp: { customer_asn: 1 } });
  });
  it('with BGP are not changed here', () => expect([row, { ...row, bgp: { customer_asn: 1 } }].map((r) => def('gre').edit!.when!(r))).toEqual([true, false]));
  it('ask only before a change that can take a network offline', () => {
    expect(tunnelQuestion({ ...row, description: 'x', name: 'y' }, row)).toBeUndefined();
    expect(tunnelQuestion({ ...row, customer_gre_endpoint: '203.0.113.99' }, row)).toContain('offline');
    expect(tunnelQuestion({ ...ipsec, psk: 'x' }, ipsec)).toContain('old key');
    expect(tunnelQuestion({ ...row, health_check: { enabled: false } }, row)).toContain('does not notice');
    expect(tunnelQuestion(row)).toBeUndefined();
  });
});

describe('health of a tunnel', () => {
  it('is said in words, and never guessed', () => {
    expect([1, 0.999, 0.6, 0.001, 0].map((s) => healthOf(s, true)[1])).toEqual(['Healthy', 'Healthy', 'Problems in some places', 'Down', 'Down']);
    // Without checks, Cloudflare counts a tunnel as down.
    expect(healthOf(0, false)).toEqual(['unknown', 'Not checked']);
    expect(healthOf(undefined, true)).toEqual(['unknown', 'No results']);
  });
});

describe('static routes', () => {
  const [row] = SEEDS['network/static-routes'];
  it('need a network with its size', () => {
    expect(() => routeBody({ prefix: '203.0.113.0' }, {})).toThrow('with its size');
    expect(routeBody({ prefix: '10.1.1.1' }, { row: { prefix: '10.1.1.1' } })).toEqual({ prefix: '10.1.1.1' });
  });
  it('ask before traffic goes another way', () => {
    expect(routeQuestion({ prefix: '203.0.113.0/24', nexthop: '10.0.0.1' })).toContain('the traffic for 203.0.113.0/24 to 10.0.0.1');
    expect(routeQuestion({ prefix: '0.0.0.0/0', nexthop: '10.0.0.1' })).toContain('all traffic that no other route covers');
    expect(routeQuestion({ ...row, description: 'x' }, row)).toBeUndefined();
    expect(routeQuestion({ ...row, priority: 5 }, row)).toContain('offline');
  });
  it('say which network loses a route that leads to another one now', () => {
    const old = { prefix: '203.0.113.0/24', nexthop: '10.0.0.1', priority: 100 };
    expect(routeQuestion({ ...old, prefix: '198.51.100.0/24' }, old)).toMatch(/the traffic for 198\.51\.100\.0\/24 to .* Traffic for 203\.0\.113\.0\/24 no longer uses this route\. If there is no other one, that network is offline\.$/);
    for (const question of [routeQuestion({ ...old, priority: 5 }, old), routeQuestion(old)]) expect(question).not.toContain('no longer');
  });
  it('keep their regions', () => expect(saved('static-routes', SEEDS['network/static-routes'][2], { priority: '5' })).toMatchObject({ priority: 5, scope: { colo_regions: ['APAC', 'WEUR'] } }));
});

describe('sites', () => {
  it('send both numbers of a place as text, or none', () => {
    expect(siteBody({ name: 'a', location: { lat: 52.5, lon: -13 } }).location).toEqual({ lat: '52.5', lon: '-13' });
    for (const location of [{ lat: 1 }, { lat: 91, lon: 1 }, { lat: 1, lon: 181 }, { lat: '', lon: '' }, { lat: null, lon: 1 }]) expect(() => siteBody({ name: 'a', location })).toThrow('latitude');
    expect(siteBody({ name: 'a' })).toEqual({ name: 'a' });
  });
  it('say that a saved place cannot be emptied', () => {
    const row: Row = { id: 'x', name: 'Office', location: { lat: '52.52', lon: '13.40' } };
    expect(() => saved('sites', row, { 'location.lat': '', 'location.lon': '' })).toThrow('cannot be taken away here');
    expect(() => saved('sites', row, { 'location.lat': '' })).toThrow('latitude');
    expect(saved('sites', row, { name: 'Lab' })).toEqual({ name: 'Lab' });
  });
});

describe('announcing networks', () => {
  const ready: Row = { cidr: '203.0.113.0/24', auto_advertise_withdraw: false, bgp_signal_opts: { enabled: false }, on_demand: { on_demand_enabled: true, on_demand_locked: false, advertised: false } };
  const on_demand = (more: Row) => ({ ...ready, on_demand: { ...ready.on_demand, ...more } });
  it('is possible only if nothing else controls it', () => {
    expect(canAnnounce(ready)).toBe(true);
    for (const row of [on_demand({ on_demand_enabled: false }), on_demand({ on_demand_locked: true }), on_demand({ advertised: null }), { ...ready, on_demand: undefined }, { ...ready, bgp_signal_opts: { enabled: true } }, { ...ready, auto_advertise_withdraw: true }]) expect(canAnnounce(row)).toBe(false);
  });
  it('asks both ways, for the typed name, and sends nothing else', () => {
    const child = def('prefixes').child!({ id: 'p' });
    expect([true, false].map((on) => announceWarning(ready, on).includes('offline'))).toEqual([true, true]);
    expect(child.toggle!.typed).toBe(true);
    expect(child.edit!.prepare!({ on_demand: { ...ready.on_demand, advertised: true } }, { picked: {} })).toEqual({ on_demand: { advertised: true } });
  });
});

describe('hostnames', () => {
  it('are checked before they are sent, and written as Cloudflare does', () => {
    expect(hostBody({ name: ' App.Example.com. ', target: 'ipfs' }, 'name')).toEqual({ name: 'app.example.com', target: 'ipfs' });
    expect(hostBody({ name: 'münchen.example.com' }, 'name').name).toBe('xn--mnchen-3ya.example.com');
    for (const name of ['not a host', 'https://app.example.com/', 'localhost', 'app.example.com:443']) expect(() => hostBody({ name }, 'name'), name).toThrow('hostname');
    expect(hostBody({ description: 'x' }, 'name')).toEqual({ description: 'x' });
  });
  it('of a server are neither an address nor a wildcard', () => {
    expect(hostBody({ host: 'keys.example.com' }, 'host', true)).toEqual({ host: 'keys.example.com' });
    for (const host of ['203.0.113.5', '*.example.com', '2001:db8::1', 'ns1.example.1']) expect(() => hostBody({ host }, 'host', true), host).toThrow('hostname');
  });
  it('of new special hostnames are too', () => {
    const [regional] = specialHostnames, made = (def: typeof regional, body: Row) => def.create!.prepare!(body, { picked: {} });
    expect(made(regional, { hostname: '*.example.com', region_key: 'eu' })).toEqual({ hostname: '*.example.com', region_key: 'eu' });
    expect(() => made(regional, { hostname: 'not a host' })).toThrow('hostname');
    expect(() => made(web3, { name: 'not a host' })).toThrow('hostname');
  });
});

describe('Web3 gateways', () => {
  it('say what kind of content is blocked', () => {
    expect(blockEntry({ content: '/ipns/bad.example.net' }, {}).type).toBe('content_path');
    expect(blockEntry({ content: 'QmPZ9gcCEpqKTo6aq61g2nXGUhM4iCL3ewB6LDXZCtioEB' }, {}).type).toBe('cid');
    for (const content of ['/other', '/ipfs/', '/ipfsx/a']) expect(() => blockEntry({ content }, {})).toThrow('/ipfs/');
  });
  it('send a DNSLink only for one website', () => {
    const form = { ...toForm(web3.fields!), name: 'a.example.com', dnslink: '/ipns/x.example.com' };
    expect(createBody(web3.fields!, { ...form, target: 'ethereum' })).toEqual({ name: 'a.example.com', target: 'ethereum' });
    expect(createBody(web3.fields!, { ...form, target: 'ipfs' })).toMatchObject({ dnslink: '/ipns/x.example.com' });
  });
});
