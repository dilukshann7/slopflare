import { beforeAll, describe, expect, it, vi } from 'vitest';
import { cipherText, CIPHER_SETS, setOf } from '../../src/renderer/src/lib/ciphers';
import { bucketProblem, withConnector, type Connector } from '../../src/renderer/src/lib/cloud-connector';
import { chosenElsewhere, mainRule, singleOf, wholeOf, withChoice } from '../../src/renderer/src/lib/ddos';
import { fitsWithout, guardOf, hostProblem, mtlsExpression } from '../../src/renderer/src/lib/mtls';
import { aboutStatus, customerText, delegationOf, hostnameState, ownershipOf, placeOf, proofsOf, recordFor, settable, sslBody, stepOf, type Proof } from '../../src/renderer/src/lib/proof';
import type { Rule } from '../../src/renderer/src/lib/rules';
import { appTotals, spectrumBody, spectrumEffect } from '../../src/renderer/src/lib/spectrum';
import { eventBody, eventForm, eventProblem, eventState, languages, limitsEffect, limitsProblem, readRoutes, roomState, showRoutes, type Room, type RoomEvent } from '../../src/renderer/src/lib/waiting-rooms';

describe('the proof for a certificate', () => {
  const txt: Proof = { kind: 'TXT', name: '_acme-challenge.example.com', value: 'abc_DEF' };
  it('is read from records that also have empty fields', () => {
    expect(proofsOf([{ txt_name: '_acme-challenge.example.com', txt_value: 'abc', http_url: '', status: 'pending' }, { http_url: 'http://example.com/.well-known/x', http_body: 'y' }, { cname: '_a.example.com', cname_target: 'b.dcv.example.net' }, { emails: ['admin@example.com', 'webmaster@example.com'] }, { status: 'pending' }]))
      .toEqual([{ kind: 'TXT', name: '_acme-challenge.example.com', value: 'abc', status: 'pending' }, { kind: 'file', name: 'http://example.com/.well-known/x', value: 'y', status: undefined }, { kind: 'CNAME', name: '_a.example.com', value: 'b.dcv.example.net', status: undefined }, { kind: 'email', name: 'Email', value: 'admin@example.com, webmaster@example.com', status: undefined }]);
    expect(proofsOf([{ txt_name: 'a', txt_value: 'b' }, { txt_name: 'a', txt_value: 'b' }])).toHaveLength(1);
    expect(proofsOf(null)).toEqual([]);
    expect(delegationOf([{ txt_name: 'a', txt_value: 'b', cname: 'c', cname_target: 'd' }])).toEqual([{ kind: 'CNAME', name: 'c', value: 'd', status: undefined }]);
  });
  it('is found in DNS, however the record is written', () => {
    expect(placeOf(txt, [])).toBe('missing');
    expect(placeOf(txt, [{ type: 'TXT', name: '_ACME-challenge.example.com', content: '"abc_DEF"' }])).toBe('there');
    expect(placeOf(txt, [{ type: 'TXT', name: txt.name, content: '"another"' }])).toBe('missing');
    expect(placeOf(txt, [{ type: 'CNAME', name: txt.name, content: 'b.example.net' }])).toBe('other');
    const cname: Proof = { kind: 'CNAME', name: '_a.example.com', value: 'b.example.net' };
    expect(placeOf(cname, [{ type: 'CNAME', name: '_a.example.com', content: 'b.example.net.' }])).toBe('there');
    expect(placeOf(cname, [{ type: 'TXT', name: '_a.example.com', content: 'x' }])).toBe('other');
  });
  it('becomes a record that is never proxied', () => {
    expect(recordFor(txt)).toEqual({ type: 'TXT', name: txt.name, content: '"abc_DEF"', ttl: 1 });
    expect(recordFor({ kind: 'CNAME', name: 'a', value: 'b' })).toEqual({ type: 'CNAME', name: 'a', content: 'b', ttl: 1, proxied: false });
  });
  it('is only asked for while it is missing', () => {
    expect(['active', 'backup_issued', 'pending_validation', 'initializing', 'pending_deployment', 'validation_timed_out', 'expired', undefined].map((s) => stepOf(s))).toEqual(['ready', 'ready', 'proof', 'soon', 'soon', 'stopped', 'gone', 'soon']);
    expect(aboutStatus('validation_timed_out')).toMatch(/gave up/);
  });
});

describe('custom hostnames', () => {
  const ssl = { id: 's', status: 'active', method: 'http', type: 'dv', wildcard: false, bundle_method: 'ubiquitous', certificate_authority: 'google', issuer: 'x', settings: { min_tls_version: '1.2', ciphers: ['A'] }, validation_records: [{ txt_name: 'a' }] };
  it('keep all settings of their certificate when one of them changes', () => {
    expect(sslBody(ssl)).toEqual({ method: 'http', type: 'dv', wildcard: false, bundle_method: 'ubiquitous', settings: { min_tls_version: '1.2', ciphers: ['A'] } });
    expect(sslBody(ssl, { method: 'txt' })).toMatchObject({ method: 'txt', settings: { min_tls_version: '1.2', ciphers: ['A'] } });
    expect(sslBody({ method: 'txt', settings: {} })).toEqual({ method: 'txt', type: 'dv' });
  });
  it('are only changed elsewhere if something changed that somebody can set', () => {
    const plain = settable({ id: 'h', hostname: 'app.example.org', ssl });
    expect(settable({ id: 'h', hostname: 'app.example.org', ssl: { ...ssl, status: 'pending_deployment', issuer: 'y', validation_records: [] } })).toEqual(plain);
    expect(settable({ id: 'h', hostname: 'app.example.org', ssl: { ...ssl, settings: {} } })).not.toEqual(plain);
    expect(settable({ id: 'h', hostname: 'app.example.org' }).ssl).toBeUndefined();
  });
  it('name the authority only on Enterprise, because Cloudflare refuses it from others', () => {
    expect(sslBody(ssl, {}, true).certificate_authority).toBe('google');
    expect(sslBody(ssl)).not.toHaveProperty('certificate_authority');
  });
  it('can be proven in two ways', () => expect(ownershipOf({ id: 'h', hostname: 'app.example.org', ownership_verification: { type: 'txt', name: '_cf-custom-hostname.app.example.org', value: 'v' }, ownership_verification_http: { http_url: 'http://app.example.org/x', http_body: 'v' } }).map((p) => p.kind)).toEqual(['TXT', 'file']));
  it('have a state in words, also a new one', () => expect([hostnameState('pending'), hostnameState('moved'), hostnameState('something_new')].map(([, label]) => label)).toEqual(['Waiting for proof', 'Leads elsewhere', 'Something new']));
  it('come with a text for the customer', () => {
    const text = customerText({ hostname: 'app.example.org' }, 'customers.example.com', [{ kind: 'TXT', name: '_a.app.example.org', value: 'v' }]);
    expect(text).toBe('To connect app.example.org, please make these changes at your DNS provider.\n\n1. Add this TXT record:\n  Name:  _a.app.example.org\n  Value: v\n\n2. Then point the hostname to us with this CNAME record:\n  Name:  app.example.org\n  Value: customers.example.com');
  });
});

describe('ciphers', () => {
  it('are recognized as a set in any order, without those of TLS 1.3', () => {
    const [, , , modern] = CIPHER_SETS[0];
    expect(setOf([...modern].reverse())?.[0]).toBe('modern');
    expect(setOf([...modern, 'AEAD-AES128-GCM-SHA256'])?.[0]).toBe('modern');
    expect(setOf(modern.slice(1))).toBeUndefined();
    expect([cipherText([]), cipherText(modern), cipherText(['X', 'Y'])]).toEqual(['All that Cloudflare knows', 'Modern', '2 chosen ones']);
  });
});

describe('client certificates', () => {
  const rule = (expression: string, more: Partial<Rule> = {}): Rule => ({ id: 'r', action: 'block', enabled: true, expression, ...more }) as Rule;
  it('are asked for by a rule that also stops revoked ones', () => expect(mtlsExpression(['api.example.com', 'b.example.com'])).toBe('(http.host in {"api.example.com" "b.example.com"} and (not cf.tls_client_auth.cert_verified or cf.tls_client_auth.cert_revoked))'));
  it('count as asked for only with a rule that blocks', () => {
    const both = mtlsExpression(['api.example.com', 'b.example.com']), of = (...rules: Rule[]) => ['api.example.com', 'b.example.com'].map((host) => guardOf(rules, host));
    expect(of(rule(mtlsExpression(['api.example.com'])))).toEqual(['blocked', 'open']);
    expect(of(rule('not cf.tls_client_auth.cert_verified'))).toEqual(['blocked', 'blocked']);
    expect(of(rule(both, { enabled: false }), rule(both, { action: 'log' }))).toEqual(['open', 'open']);
    expect(guardOf(undefined, 'api.example.com')).toBe('open');
  });
  const V = 'cf.tls_client_auth.cert_verified', api = 'api.example.com';
  it.each([
    [`(http.request.uri.path contains "/admin" and not ${V})`, null, null], [`(ip.src.country eq "CN" and not ${V})`, null, null], [`(starts_with(http.request.uri.path, "/a (b)") and !${V})`, null, null],
    [`(http.host ne "${api}" and not ${V})`, false, true], [`(not http.host in {"${api}"} and not ${V})`, false, true], [`http.host == "${api}" && !${V}`, true, false],
    [`(http.host eq "${api}" and not ${V}) or (http.host in {"b.example.com"} and ip.src in {192.0.2.1} and not ${V})`, true, null], [`(not ${V} or ip.src.country eq "CN")`, true, true],
    [`http.host in {"${api}"} and ${V}`, false, false], ['true', true, true], [`(http.host contains "api" and not ${V})`, null, null], [`${V} eq false`, null, null],
    [`(not http.host in $partners and not ${V})`, null, null], [`(http.host in $partners and not ${V})`, null, null],
  ] as [string, boolean | null, boolean | null][])('%s fits requests without one', (expression, first, second) => expect([api, 'b.example.com'].map((host) => fitsWithout(expression, host))).toEqual([first, second]));
  it('are not promised to be needed if a rule fits only some requests, or if one above it lets them past', () => {
    const block = rule(mtlsExpression([api])), skip = (expression: string, how: object) => rule(expression, { action: 'skip', action_parameters: how });
    expect(guardOf([rule(`http.request.uri.path contains "/admin" and not ${V}`)], api)).toBe('some');
    expect(guardOf([skip('ip.src in {192.0.2.1}', { ruleset: 'current' }), block], api)).toBe('passed');
    expect(guardOf([skip('true', { phase: 'current' }), block], api)).toBe('passed');
    expect([skip('http.host eq "b.example.com"', { ruleset: 'current' }), skip('true', { phases: ['http_ratelimit'] }), skip(V, { ruleset: 'current' })].map((r) => guardOf([r, block], api))).toEqual(['blocked', 'blocked', 'blocked']);
    expect(guardOf([block, skip('true', { ruleset: 'current' })], api)).toBe('blocked');
  });
  it('belong to hosts of the domain', () => {
    expect(hostProblem('API.example.com', 'example.com', [])).toBeNull();
    expect(hostProblem('notexample.com', 'example.com', [])).toMatch(/hostname of this domain/);
    expect(hostProblem('api.example.com', 'example.com', ['api.example.com'])).toMatch(/already/);
  });
});

describe('the protection against floods', () => {
  const rules = [{ id: '1', action: 'execute', expression: 'http.host eq "x.example.com"', action_parameters: { id: 'set' } }, { id: '2', action: 'execute', expression: 'true', enabled: true, action_parameters: { id: 'set', overrides: { sensitivity_level: 'medium', rules: [{ id: 'a', action: 'block' }] } } }] as Rule[], main = mainRule(rules)!;
  it('is read from the rule for all requests', () => {
    expect(main.id).toBe('2');
    expect(wholeOf(main)).toEqual({ action: undefined, sensitivity_level: 'medium' });
    expect(singleOf('a', main)).toEqual({ id: 'a', action: 'block' });
    expect(singleOf('b', main)).toBeUndefined();
    expect(wholeOf({ ...main, enabled: false })).toEqual({});
  });
  it('changes for everything and keeps the choices for single rules', () => {
    expect(withChoice(main, 'set', { sensitivity_level: 'low', action: 'block' })).toEqual({ id: 'set', overrides: { sensitivity_level: 'low', action: 'block', rules: [{ id: 'a', action: 'block' }] } });
    expect(withChoice(main, 'set', { sensitivity_level: 'default' })).toEqual({ id: 'set', overrides: { rules: [{ id: 'a', action: 'block' }] } });
  });
  it('changes for one rule and keeps everything else, also what is not known here', () => {
    const params = { id: 'set', version: 'latest', overrides: { sensitivity_level: 'medium', categories: [{ category: 'botnets', action: 'block' }], rules: [{ id: 'a', action: 'block', enabled: true }, { id: 'b', sensitivity_level: 'low' }] } };
    expect(withChoice({ ...main, action_parameters: params }, 'set', { sensitivity_level: 'default' }, 'a')).toEqual({ id: 'set', version: 'latest', overrides: { categories: [{ category: 'botnets', action: 'block' }], sensitivity_level: 'medium', rules: [{ id: 'b', sensitivity_level: 'low' }, { id: 'a', enabled: true, sensitivity_level: 'default' }] } });
    expect(params.overrides.rules).toHaveLength(2);
  });
  it('needs no rule any more when nothing is left', () => {
    expect(withChoice({ ...main, action_parameters: { id: 'set', overrides: { rules: [{ id: 'a', action: 'block' }] } } }, 'set', {}, 'a')).toBeNull();
    expect(withChoice(undefined, 'set', { sensitivity_level: 'default' })).toBeNull();
    expect(withChoice(undefined, 'set', { action: 'block' })).toEqual({ id: 'set', overrides: { action: 'block' } });
  });
});

describe('a choice for the protection against floods', () => {
  const rule = (overrides: object, more: Partial<Rule> = {}) => ({ id: '2', action: 'execute', expression: 'true', enabled: true, action_parameters: { id: 'set', overrides }, ...more }) as Rule;
  it('does not bring back what a rule that is off contains', () => {
    const off = rule({ sensitivity_level: 'low', categories: [{ category: 'x', sensitivity_level: 'low' }], rules: [{ id: 'a', sensitivity_level: 'eoff', action: 'block' }] }, { enabled: false });
    expect(withChoice(off, 'set', { sensitivity_level: 'medium' })).toEqual({ id: 'set', overrides: { sensitivity_level: 'medium' } });
    expect(withChoice(off, 'set', { action: 'block' }, 'b')).toEqual({ id: 'set', overrides: { rules: [{ id: 'b', action: 'block' }] } });
  });
  it('is not saved over another one, but does not mind changes beside it', () => {
    const seen = rule({ sensitivity_level: 'medium' });
    expect(chosenElsewhere(seen, rule({ sensitivity_level: 'low' }))).toBe(true);
    expect(chosenElsewhere(seen, rule({ sensitivity_level: 'medium', rules: [{ id: 'a', action: 'block' }] }))).toBe(false);
    expect(chosenElsewhere(seen, rule({ sensitivity_level: 'medium', rules: [{ id: 'a', action: 'block' }] }), 'a')).toBe(true);
    expect([chosenElsewhere(undefined, undefined), chosenElsewhere(undefined, seen), chosenElsewhere(seen, { ...seen, enabled: false })]).toEqual([false, true, true]);
  });
});

describe('Cloud Connector rules', () => {
  const one: Connector = { id: '1', description: 'One', enabled: true, expression: 'a', provider: 'aws_s3', parameters: { host: 'b.s3.amazonaws.com' } }, two: Connector = { ...one, id: '2', description: 'Two' };
  it('are sent all together', () => {
    expect(withConnector([one, two], one, { ...one, enabled: false })).toEqual([{ ...one, enabled: false }, two]);
    expect(withConnector([one, two], two, null)).toEqual([one]);
    expect(withConnector([one], null, two)).toEqual([one, two]);
  });
  it('are not overwritten if somebody else changed one meanwhile', () => expect(() => withConnector([{ ...one, expression: 'b' }, two], one, { ...one, enabled: false })).toThrow(/changed or deleted elsewhere/));
  it.each([['aws_s3', 'my.bucket.s3.eu-north-1.amazonaws.com', null], ['aws_s3', 'storage.googleapis.com', /no address of Amazon S3/], ['gcp_storage', 'storage.googleapis.com', null], ['azure_storage', 'me.blob.core.windows.net', null], ['cloudflare_r2', 'files.example.com', null], ['aws_s3', 'https://b.s3.amazonaws.com', /without https/]] as [string, string, RegExp | null][])('%s with %s', (provider, host, problem) => { const found = bucketProblem(provider, host); if (problem) expect(found).toMatch(problem); else expect(found).toBeNull(); });
});

describe('Spectrum', () => {
  it('counts connections and data for each app', () => {
    const totals = appTotals({ data: [{ dimensions: ['a', 'connect'], metrics: [10, 5, 7] }, { dimensions: ['a', 'disconnect'], metrics: [9, 100, 200] }, { dimensions: ['a', 'originError'], metrics: [2, 0, 0] }, { dimensions: ['b', 'progress'], metrics: [1, 1, 1] }] });
    expect(totals.get('a')).toEqual({ connections: 10, failed: 2, received: 105, sent: 207 });
    expect(totals.get('b')).toMatchObject({ connections: 0 });
    expect(appTotals({}).size).toBe(0);
  });
  it('sends an address or a hostname as the server, and never both', () => {
    expect(spectrumBody({ origin_direct: ['tcp://203.0.113.1:22'], origin_dns: { name: 'x' }, origin_port: 22 })).toEqual({ origin_direct: ['tcp://203.0.113.1:22'] });
    expect(spectrumBody({ origin_dns: { name: 'x' }, origin_port: '22' })).toEqual({ origin_dns: { name: 'x' }, origin_port: 22 });
    expect(spectrumBody({ origin_dns: { name: 'x' }, origin_port: '22-30' })).toMatchObject({ origin_port: '22-30' });
  });
  it('says what a change does to people who are connected', () => {
    const app = { protocol: 'tcp/22', dns: { type: 'CNAME', name: 'ssh.example.com' }, tls: 'off' };
    expect(spectrumEffect(app, app)).toBeUndefined();
    expect(spectrumEffect(app)).toBeUndefined();
    expect(spectrumEffect({ ...app, protocol: 'tcp/2222' }, app)).toBe('Clients that connect to tcp/22 can no longer connect. They have to use tcp/2222.');
  });
});

describe('waiting rooms', () => {
  const room: Room = { id: 'r', name: 'sale', host: 'shop.example.com', total_active_users: 2000, new_users_per_minute: 500, session_duration: 5 };
  it.each([['200', '200', '5', null], ['199', '200', '5', /at least 200/], ['300', '199', '5', /at least 200/], ['300', '400', '5', /cannot be more/], ['300', '200', '31', /1 to 30/], ['3e2', '200', '5', /whole number/]] as [string, string, string, RegExp | null][])('limits %s, %s, %s', (total, perMinute, session, problem) => { const found = limitsProblem(total, perMinute, session); if (problem) expect(found).toMatch(problem); else expect(found).toBeNull(); });
  it('say what other limits do now', () => {
    expect(limitsEffect(room, 1000, 500, { status: 'queueing', estimated_total_active_users: 1900 })).toMatch(/About 1,900 visitors .* fewer than 1,000/);
    expect(limitsEffect(room, 1000, 500, { status: 'not_queueing', estimated_total_active_users: 10 })).toMatch(/wait earlier/);
    expect(limitsEffect(room, 5000, 500, { status: 'queueing' })).toMatch(/Check that your server can take them/);
    expect(limitsEffect(room, 5000, 500)).toBeNull();
  });
  it('have a state', () => {
    expect(roomState({ suspended: true, queue_all: true })[1]).toBe('Off');
    expect(roomState({ queue_all: true }, { status: 'queueing' })[1]).toBe('Nobody gets in');
    expect(roomState({}, { status: 'queueing' })[1]).toBe('Visitors wait');
    expect(roomState({})[1]).toBe('On');
  });
  it('can stand in front of more pages', () => {
    const routes = readRoutes('https://shop.example.com/tickets\n\nwww.example.com ');
    expect(routes).toEqual([{ host: 'shop.example.com', path: '/tickets' }, { host: 'www.example.com', path: '/' }]);
    expect(readRoutes(showRoutes(routes))).toEqual(routes);
  });
  it('speak every language of the published list', () => expect(languages()).toHaveLength(39));

  const now = Date.parse('2026-05-01T08:00'), form = { ...eventForm(), name: 'may_sale', start: '2026-05-02T10:00', end: '2026-05-02T12:00' }, planned = { id: 'e', name: 'other', event_start_time: new Date('2026-05-02T11:30').toISOString(), event_end_time: new Date('2026-05-02T13:00').toISOString() } as RoomEvent;
  it.each([
    [{}, [], null], [{ name: 'May sale' }, [], /only letters/], [{ start: '' }, [], /starts and ends/], [{ end: '2026-05-02T10:00' }, [], /one minute after/], [{ start: '2026-04-01T10:00', end: '2026-04-01T11:00' }, [], /over already/], [{ before: '2026-05-02T09:58' }, [], /five minutes/], [{ before: '2026-05-02T09:30' }, [], null],
    [{}, [planned], /overlaps with the event other/], [{ total: '5000' }, [], /both limits/], [{ total: '5000', perMinute: '1000' }, [], null], [{ total: '5000', perMinute: '6000' }, [], /cannot be more/],
  ] as [object, RoomEvent[], RegExp | null][])('an event with %j', (change, others, problem) => { const found = eventProblem({ ...form, ...change }, room, others, now); if (problem) expect(found).toMatch(problem); else expect(found).toBeNull(); });
  it('send an event in world time, and nothing where the room decides', () => {
    expect(eventBody({ ...form, before: '2026-05-02T09:30', shuffle: true, total: '5000', perMinute: '1000' })).toEqual({ name: 'may_sale', description: '', event_start_time: new Date('2026-05-02T10:00').toISOString(), event_end_time: new Date('2026-05-02T12:00').toISOString(), prequeue_start_time: new Date('2026-05-02T09:30').toISOString(), shuffle_at_event_start: true, queueing_method: null, total_active_users: 5000, new_users_per_minute: 1000, session_duration: null });
    expect(eventForm({ ...planned, total_active_users: 5000, new_users_per_minute: 1000 })).toMatchObject({ start: '2026-05-02T11:30', end: '2026-05-02T13:00', total: '5000', method: '' });
  });
  it('keep the seconds of times that the form did not change', () => {
    const old = { id: 'e', name: 'spring', event_start_time: '2026-05-02T10:00:30Z', event_end_time: '2026-05-02T12:00:59Z', prequeue_start_time: '2026-05-02T09:30:15Z' } as RoomEvent, f = eventForm(old);
    expect(eventBody({ ...f, name: 'may' }, old)).toMatchObject({ name: 'may', event_start_time: old.event_start_time, event_end_time: old.event_end_time, prequeue_start_time: old.prequeue_start_time });
    const later = eventForm({ ...old, event_end_time: '2026-05-02T13:00:00Z' }).end;
    expect(eventBody({ ...f, end: later, before: '' }, old)).toMatchObject({ event_start_time: old.event_start_time, event_end_time: '2026-05-02T13:00:00.000Z', prequeue_start_time: null });
  });
  it('know where an event is', () => {
    const at = (t: string) => eventState(planned, Date.parse(t))[1];
    expect([at('2026-05-02T10:00'), at('2026-05-02T12:00'), at('2026-05-02T14:00')]).toEqual(['Planned', 'Running', 'Over']);
    expect(eventState({ ...planned, prequeue_start_time: new Date('2026-05-02T10:00').toISOString() }, Date.parse('2026-05-02T10:30'))[1]).toBe('Lining up');
    expect(eventState({ ...planned, suspended: true }, Date.parse('2026-05-02T12:00'))[1]).toBe('Off');
  });
});

describe('careful changes', () => {
  const request = vi.fn();
  let careful: typeof import('../../src/renderer/src/lib/careful'), motion: typeof import('../../src/renderer/src/lib/motion');
  beforeAll(async () => {
    vi.stubGlobal('window', { slopflare: { request }, addEventListener: () => {}, location: { hash: '' }, matchMedia: () => ({ matches: false, addEventListener: () => {} }) });
    vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {} });
    vi.stubGlobal('document', { documentElement: { dataset: {} }, addEventListener: () => {} });
    [careful, motion] = await Promise.all([import('../../src/renderer/src/lib/careful'), import('../../src/renderer/src/lib/motion')]);
  });
  const answers = (now: object) => { request.mockReset(); request.mockImplementation(async (r: { method?: string }) => ({ ok: true, status: 200, result: r.method === 'PATCH' ? {} : now })); return request; };
  const seen = { id: 'p', origins: [{ address: '203.0.113.1' }], name: 'a' };
  it('read again first, and send only what changes', async () => {
    const calls = answers({ ...seen, name: 'renamed elsewhere' });
    await careful.patch('/pools/p', seen, { origins: [] }, 'pool');
    expect(calls.mock.calls.map(([r]) => [r.method ?? 'GET', r.path, r.body])).toEqual([['GET', '/pools/p', undefined], ['PATCH', '/pools/p', { origins: [] }]]);
  });
  it('stop if somebody else changed the same thing meanwhile', async () => {
    const calls = answers({ ...seen, origins: [] });
    await expect(careful.patch('/pools/p', seen, { origins: [{ address: '203.0.113.2' }] }, 'pool')).rejects.toThrow(/pool was changed elsewhere/);
    expect(calls).toHaveBeenCalledTimes(1);
  });
  it('know what differs', () => expect(careful.differences({ a: 1, b: [1], c: 2 }, { a: 1, b: [2], d: 3 })).toEqual({ b: [2], d: 3 }));
  it('let only some requests run at once, also after one failed', async () => {
    const run = careful.turns(2), open: (() => void)[] = [];
    let most = 0, now = 0;
    const jobs = [0, 1, 2, 3, 4].map((i) => run(async () => { now++; most = Math.max(most, now); await new Promise<void>((done) => open.push(done)); now--; if (i === 1) throw new Error('no'); return i; }).catch(() => 'failed'));
    for (let i = 0; i < 20; i++) { await new Promise((r) => setTimeout(r)); open.shift()?.(); }
    expect(await Promise.all(jobs)).toEqual([0, 'failed', 2, 3, 4]);
    expect(most).toBe(2);
  });
  it('stay on the page of one item while its tabs change', () => {
    const page = ['zones', 'z', 'balancing', 'balancers', 'b'];
    expect(motion.viewOf([...page, 'settings'])).toBe(motion.viewOf(page));
    expect(motion.viewOf(page)).not.toBe(motion.viewOf(page.slice(0, 4)));
    expect(motion.wayOf(page.slice(0, 4), page)).toBe('in');
    expect(motion.wayOf(page, page.slice(0, 4))).toBe('out');
    expect(motion.viewOf(['zones', 'z', 'dns', 'records', 'r'])).toBe(motion.viewOf(['zones', 'z', 'dns']));
  });
});
