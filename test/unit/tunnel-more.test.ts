import { describe, expect, it, vi } from 'vitest';
import { groupsFor, inherited, ORIGIN, originProblem, accessProblem, changed, teamOf, toAccess, toOriginForm, toRequest, unknownKeys, withAccess } from '../../src/renderer/src/lib/origin';
import { lookFor, networkProblem, placeOf, routesOf } from '../../src/renderer/src/lib/routes';
import { SECTIONS } from '../../src/renderer/src/data/resources';
import { createBody } from '../../src/renderer/src/lib/resource';
import { codeName, endName, isTrouble, namesOf, portName } from '../../src/renderer/src/lib/tunnel-figures';
import { changeDefaults } from '../../src/renderer/src/lib/tunnel';
import { addEntries, helpFor, matches, MOST, toEntry, toFile } from '../../src/renderer/src/lib/tunnel-log';

vi.hoisted(() => vi.stubGlobal('window', {}));

describe('settings of a service behind a tunnel', () => {
  const old = { noTLSVerify: true, connectTimeout: 10, httpHostHeader: 'nas.lan', bastionMode: true, access: { required: true, teamName: 'acme', audTag: ['a'], environment: 'x' } };
  const form = toOriginForm(old), edit = (change: object) => toRequest({ ...form, ...change }, form, old);

  it('shows what is set, and nothing where nothing is', () => {
    expect(form).toMatchObject({ noTLSVerify: 'on', connectTimeout: '10', httpHostHeader: 'nas.lan', tlsTimeout: '', proxyType: '', http2Origin: '' });
    expect(Object.values(toOriginForm(undefined)).every((v) => v === '')).toBe(true);
    expect(toOriginForm({ noTLSVerify: false, proxyType: '' })).toMatchObject({ noTLSVerify: 'off', proxyType: 'regular' });
  });
  it('changes nothing if nothing was changed, also not the unknown', () => {
    expect(edit({})).toEqual(old);
    expect(changed(form, form, toAccess(old), toAccess(old))).toBe(false);
    expect(unknownKeys(old)).toEqual(['bastionMode']);
  });
  it('changes only what was entered, in the kind that Cloudflare expects', () => {
    expect(edit({ originServerName: ' nas.internal ', tlsTimeout: '20', noTLSVerify: 'off', keepAliveConnections: '0', proxyType: 'socks' })).toEqual({ ...old, originServerName: 'nas.internal', tlsTimeout: 20, noTLSVerify: false, keepAliveConnections: 0, proxyType: 'socks' });
    const { connectTimeout: _c, httpHostHeader: _h, ...rest } = old;
    expect(edit({ connectTimeout: '', httpHostHeader: '' })).toEqual(rest);
    expect(old.connectTimeout).toBe(10);
  });
  it('leaves values alone that it cannot show', () => {
    const odd = { connectTimeout: '30s', http2Origin: 'yes', proxyType: 'other' }, shown = toOriginForm(odd);
    expect([shown.connectTimeout, shown.http2Origin, shown.proxyType]).toEqual([null, null, null]);
    expect(toRequest({ ...shown, tcpKeepAlive: '5' }, shown, odd)).toEqual({ ...odd, tcpKeepAlive: 5 });
    expect(originProblem(shown, shown)).toBeNull();
  });
  it.each([
    [{ connectTimeout: '10s' }, 'whole seconds'], [{ tlsTimeout: '0' }, 'whole seconds'], [{ keepAliveConnections: '1.5' }, 'whole number'], [{ originServerName: 'https://nas.lan' }, 'only a hostname'], [{ originServerName: 'nas.lan:443' }, 'only a hostname'],
    [{ caPool: 'ca.pem' }, 'full path'], [{ httpHostHeader: 'a b' }, 'only a hostname'],
  ])('refuses %j', (change, text) => expect(originProblem({ ...form, ...change }, form)).toContain(text));
  it.each([{ connectTimeout: '86400' }, { caPool: 'C:\\certs\\ca.pem' }, { caPool: '/root/ca.crt' }, { originServerName: '*.example.com' }, { originServerName: 'localhost' }, { httpHostHeader: 'nas.lan:5001' }, { connectTimeout: '' }] as Record<string, string>[])('accepts %j', (change) => expect(originProblem({ ...form, ...change }, form)).toBeNull());
  it('does not complain about a value that was there before', () => {
    const before = toOriginForm({ caPool: 'relative.pem' });
    expect(originProblem({ ...before, tlsTimeout: '5' }, before)).toBeNull();
  });
  it('says what applies without a value', () => {
    const field = (key: string) => ORIGIN.find((f) => f.key === key)!;
    expect(inherited(field('connectTimeout'), undefined)).toBe('30 seconds');
    expect(inherited(field('connectTimeout'), { connectTimeout: 5 })).toBe('5 seconds');
    expect(inherited(field('noTLSVerify'), { noTLSVerify: true })).toBe('on');
    expect(inherited(field('proxyType'), undefined)).toBe('Regular');
  });
  it('offers only what the kind of service uses', () => {
    expect(groupsFor('https')).toEqual(['tls', 'http', 'connection']);
    expect(groupsFor('http')).toEqual(['http', 'connection']);
    expect(groupsFor('ssh')).toEqual(['connection']);
    expect(groupsFor('http_status')).toEqual([]);
  });

  it('turns the check of sign-ins on with the team and the applications', () => {
    const none = toAccess(undefined), on = { state: 'on' as const, tags: ['a', 'b'] };
    expect(none).toEqual({ state: '', tags: [] });
    expect(withAccess({ noTLSVerify: true }, on, none, 'acme')).toEqual({ noTLSVerify: true, access: { required: true, teamName: 'acme', audTag: ['a', 'b'] } });
    expect(accessProblem({ state: 'on', tags: [] }, none, 'acme', undefined)).toContain('Choose the application');
    expect(accessProblem(on, none, undefined, undefined)).toContain('team name');
    expect(accessProblem(on, none, 'acme', undefined)).toBeNull();
  });
  it('keeps the application when the check is turned off, and what it does not know', () => {
    const was = toAccess(old);
    expect(withAccess(old, was, was, 'other')).toBe(old);
    expect(withAccess(old, { ...was, state: 'off' }, was, 'other').access).toEqual({ required: false, teamName: 'acme', audTag: ['a'], environment: 'x' });
    expect(withAccess(old, { ...was, tags: ['b'] }, was, 'other').access).toEqual({ required: true, teamName: 'acme', audTag: ['b'], environment: 'x' });
    expect('access' in withAccess(old, { ...was, state: '' }, was, 'acme')).toBe(false);
  });
  it('changes the defaults of a tunnel and nothing else', () => {
    const config = { ingress: [{ hostname: 'a.example.com', service: 'http://x', note: 'kept' }, { service: 'http_status:503' }], originRequest: { connectTimeout: 5 }, 'warp-routing': { enabled: true } };
    expect(changeDefaults(config, { tlsTimeout: 7 })).toEqual({ ...config, originRequest: { tlsTimeout: 7 } });
    expect(changeDefaults(null, { tlsTimeout: 7 })).toEqual({ ingress: [{ service: 'http_status:404' }], originRequest: { tlsTimeout: 7 } });
  });
  it('takes the team out of its domain', () => expect([teamOf('acme.cloudflareaccess.com'), teamOf(undefined), teamOf('login.example.com')]).toEqual(['acme', undefined, 'login.example.com']));
});

describe('the log of cloudflared', () => {
  const line = { time: '2026-12-01T10:00:00Z', level: 'error', event: 'http', message: 'Request failed', fields: { error: 'dial tcp 127.0.0.1:3000: connect: connection refused', dest: 'https://wiki.example.com', connIndex: 1, empty: '' } };
  it('puts the reason beside the message, and the rest into a list', () => {
    const e = toEntry(line, 7, 'Linux');
    expect(e).toMatchObject({ id: 7, time: Date.parse(line.time), kind: 'http', text: 'Request failed', problem: line.fields.error, from: 'Linux', fields: [['dest', 'https://wiki.example.com'], ['connIndex', '1']] });
    // A line without a level is one for finding mistakes.
    expect(toEntry({}, 1, undefined, 5)).toMatchObject({ time: 5, level: 'debug', kind: 'cloudflared', text: '', problem: undefined, fields: [] });
  });
  it('finds words in the message, the reason and the details', () => {
    const e = toEntry(line, 1);
    expect(['refused', 'WIKI failed', 'web', '', 'error'].map((t) => matches(e, t))).toEqual([true, true, true, true, true]);
    expect(matches(e, 'refused other')).toBe(false);
  });
  it('explains errors that many people meet, and only errors', () => {
    expect(helpFor(toEntry(line, 1))).toContain('the port is right');
    expect(helpFor(toEntry({ ...line, fields: { error: 'x509: certificate signed by unknown authority' } }, 1))).toContain('certificate');
    expect(helpFor(toEntry({ level: 'info', message: 'Loaded certificate' }, 1))).toBeUndefined();
  });
  it('keeps the newest entries, and writes them in the order of time', () => {
    const list = Array.from({ length: MOST }, (_, i) => toEntry({ message: String(i) }, i)), next = addEntries(list, [toEntry({ message: 'a' }, 1), toEntry({ message: 'b' }, 2)]);
    expect([next.length, next[0].text, next[1].text]).toEqual([MOST, 'b', 'a']);
    expect(toFile(next.slice(0, 2)).split('\n')).toEqual(['{"message":"a"}', '{"message":"b"}', '']);
    expect(JSON.parse(toFile([toEntry({ message: 'a' }, 1, 'Linux')]))).toEqual({ message: 'a', computer: 'Linux' });
  });
});

describe('traffic of a tunnel', () => {
  const zones = [{ id: 'z1', name: 'example.com' }, { id: 'z2', name: 'shop.example.com' }, { id: 'z3', name: 'münchen.example' }];
  it('sorts hostnames by domain, and leaves out what no domain counts', () => {
    const rule = (hostname?: string, service = 'http://x') => ({ hostname, service });
    expect(namesOf([rule('a.example.com'), rule('A.example.com'), rule('*.example.com'), rule('x.shop.example.com'), rule('xn--mnchen-3ya.example'), rule('b.example.org'), rule(), rule('*')], zones)).toEqual([
      { zone: zones[0], exact: ['a.example.com'], below: ['example.com'] }, { zone: zones[1], exact: ['x.shop.example.com'], below: [] }, { zone: zones[2], exact: ['xn--mnchen-3ya.example'], below: [] },
    ]);
  });
  it('names codes, ports and ends', () => {
    expect([codeName(502), codeName(530), codeName(599)]).toEqual(['502: The service could not be reached', '530: The tunnel was not connected', '599']);
    expect([portName('22', 'tcp'), portName('9100', 'TCP'), portName('0', 'icmp'), portName('', '')]).toEqual(['SSH, TCP port 22', 'TCP port 9100', 'ICMP', 'Not known']);
    expect([endName('CLIENT_CLOSED'), endName('clientClosed'), endName('SOMETHING_NEW'), endName('')]).toEqual(['Closed by the device', 'Closed by the device', 'Something new', 'Still open, or not TCP']);
    expect(['ORIGIN_UNREACHABLE', 'originTlsError', 'TOO_MANY_NEW_SESSIONS_FOR_USER', 'CLIENT_CLOSED', 'ORIGIN_CLOSED', 'CLIENT_IDLE_TIMEOUT', 'UNKNOWN', ''].map(isTrouble)).toEqual([true, true, true, false, false, false, false, false]);
  });
});

describe('private routes', () => {
  it('understands what somebody looks for', () => {
    expect([lookFor('10.0.0.5'), lookFor(' https://10.0.0.5:8443/x '), lookFor('10.0.0.5:22'), lookFor('2001:db8::1'), lookFor('Wiki.Internal.example.com/')]).toEqual([{ ip: '10.0.0.5' }, { ip: '10.0.0.5' }, { ip: '10.0.0.5' }, { ip: '2001:db8::1' }, { host: 'wiki.internal.example.com' }]);
    for (const text of ['', '10.0.0.0/8', 'server', '*.example.com', '10.0.0']) expect(lookFor(text)).toHaveProperty('problem');
  });
  it('checks a network, and says how it is written', () => {
    expect(['10.0.0.0/16', '10.0.0.5/32', '2001:db8:10::/48', '2001:DB8:0010::/48'].map(networkProblem)).toEqual([null, null, null, null]);
    expect(networkProblem('10.0.0.5/16')).toBe('This range begins at another address. Enter 10.0.0.0/16.');
    expect(networkProblem('10.0.0.5')).toContain('10.0.0.5/32');
    expect(networkProblem('0.0.0.0/0')).toContain('whole internet');
    expect(networkProblem('home')).toContain('10.0.0.0/16');
  });
  it('makes a list for one tunnel, which adds to this tunnel only', () => {
    const [networks, names] = ['routes', 'hostname-routes'].map((id) => routesOf(SECTIONS.networks.find((r) => r.id === id)!, 'T1', { add: 'Add' }));
    expect(networks.query).toEqual({ is_deleted: false, tunnel_id: 'T1' });
    expect([...networks.fields!, ...networks.columns].some((f) => /tunnel/i.test(f.path) || f.label === 'Tunnel')).toBe(false);
    const send = (def: typeof networks, form: object) => def.create!.prepare!(createBody(def.fields!, form as never, def.create!.fixed), { picked: {} });
    expect(send(networks, { network: ' 10.0.0.0/8 ', virtual_network_id: '', comment: 'x' })).toEqual({ tunnel_id: 'T1', network: '10.0.0.0/8', comment: 'x' });
    expect(() => send(networks, { network: '10.0.0.1/8' })).toThrow('Enter 10.0.0.0/8');
    expect(send(names, { hostname: 'wiki.internal.example.com', match_type: 'suffix' })).toEqual({ tunnel_id: 'T1', hostname: 'wiki.internal.example.com', match_type: 'suffix' });
    expect(() => send(names, { hostname: 'wiki' })).toThrow('full hostname');
    expect(networks.edit!.prepare!({ comment: 'x' }, { picked: {} })).toEqual({ comment: 'x' });
  });
  it('knows where the page of a tunnel is', () => expect([placeOf({ tunnel_id: 'a' }), placeOf({ tunnel_id: 'a', tun_type: 'warp_connector' }), placeOf({ tunnel_id: 'a', tun_type: 'gre' }), placeOf({})]).toEqual([['tunnels', 'a', 'networks'], ['mesh', 'a', 'networks'], undefined, undefined]));
});
