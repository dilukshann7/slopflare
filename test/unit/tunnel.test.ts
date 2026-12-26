import { describe, expect, it } from 'vitest';
import { parseEndpoints, search } from '../../src/renderer/src/lib/endpoints';
import { addRule, ascii, changeFallback, changeRule, covers, FALLBACK, formHostname, formProblem, hiddenBy, hiddenOptions, hostnameOf, hostnameProblem, isDeep, isLocal, moveUp, newSecret, orphan, planRecord, platform, readService, recordFor, removeRule, RuleGone, runCommand, same, serviceProblem, split, targetOf, toForm, toRule, writeService, zoneFor, type HostForm, type Rule, type TunnelConfig } from '../../src/renderer/src/lib/tunnel';

const target = targetOf('t1');
const zones = [{ id: 'z1', name: 'example.com' }, { id: 'z2', name: 'shop.example.com' }, { id: 'z3', name: 'example.org' }];

/** What Cloudflare may hold: known settings, unknown ones, and one of each on every level. */
const full = (): TunnelConfig => ({
  ingress: [
    { hostname: 'app.example.com', path: '^/api', service: 'http://localhost:9000', id: '7', originRequest: { connectTimeout: 10, access: { required: true, teamName: 'acme', audTag: ['a', 'b'] }, noTLSVerify: true, future: { deep: [1, null] } } },
    { hostname: 'app.example.com', service: 'https://localhost:8443', originRequest: {} },
    { hostname: '*.example.com', service: 'unix:///run/web.sock', note: 'unknown key' },
    { service: 'http_status:418', originRequest: { keepAliveTimeout: 5 } },
  ],
  originRequest: { httpHostHeader: 'internal', tcpKeepAlive: 30, unknownDefault: 'x' },
  'warp-routing': { enabled: true },
  somethingNew: { kept: [1, 2, { three: 3 }] },
});
const rest = ({ ingress: _, ...others }: TunnelConfig) => others;
const hosts = (c: TunnelConfig) => c.ingress!.map((r) => `${r.hostname ?? '-'}${r.path ?? ''}`);

describe('changing the configuration keeps everything else', () => {
  const rule: Rule = { hostname: 'new.example.org', service: 'http://localhost:1' };
  it('when a hostname is added', () => {
    const before = full(), after = addRule(before, rule);
    expect(rest(after)).toEqual(rest(before));
    expect(after.ingress).toHaveLength(5);
    expect(after.ingress!.filter((r) => r !== rule)).toEqual(before.ingress);
    expect(after.ingress!.at(-1)).toEqual(before.ingress!.at(-1));
    expect(before).toEqual(full());
  });
  it('when a hostname is changed', () => {
    const before = full(), old = before.ingress![0], next = { ...old, service: 'http://localhost:9001' };
    const after = changeRule(before, structuredClone(old), next);
    expect(after).toEqual({ ...before, ingress: [next, ...before.ingress!.slice(1)] });
    expect(before).toEqual(full());
  });
  it('when a hostname is removed', () => {
    const before = full();
    expect(removeRule(before, structuredClone(before.ingress![1]))).toEqual({ ...before, ingress: before.ingress!.toSpliced(1, 1) });
    expect(before).toEqual(full());
  });
  it('when the final rule is changed', () => {
    const before = full(), after = changeFallback(before, 'http_status:503', before.ingress!.at(-1)!.service);
    expect(after).toEqual({ ...before, ingress: [...before.ingress!.slice(0, 3), { service: 'http_status:503', originRequest: { keepAliveTimeout: 5 } }] });
  });
  it('when the form is saved without a change', () => {
    const config = full();
    for (const old of split(config).rules) {
      const form = toForm(old, config, zones);
      expect(toRule(form, formHostname(form, form, zones, old), form, old)).toEqual(old);
      expect(formProblem(form, old.hostname!, form, old)).toBeNull();
    }
  });
  it('when single fields of a rule are changed', () => {
    const config = full(), old = config.ingress![0], before = toForm(old, config, zones);
    const save = (patch: Partial<HostForm>) => { const form = { ...before, ...patch }; return toRule(form, formHostname(form, before, zones, old), before, old); };
    expect(save({ skipCheck: false })).toEqual({ ...old, originRequest: { ...old.originRequest, noTLSVerify: false } });
    expect(save({ hostHeader: ' web ' })).toEqual({ ...old, originRequest: { ...old.originRequest, httpHostHeader: 'web' } });
    expect(save({ type: 'https', address: 'localhost:9443/' })).toEqual({ ...old, service: 'https://localhost:9443' });
    expect(save({ sub: 'Other' })).toEqual({ ...old, hostname: 'other.example.com' });
    const { path: _, ...noPath } = old;
    expect(save({ path: ' ' })).toEqual(noPath);
    expect(old).toEqual(full().ingress![0]);
  });
});

describe('configuration', () => {
  it('starts one for a new tunnel', () => {
    const rule = { hostname: 'a.example.com', service: 'http://localhost:1' };
    for (const empty of [null, undefined, {}, { ingress: null }, { ingress: [] }]) expect(addRule(empty, rule)).toEqual({ ingress: [rule, FALLBACK] });
    expect(changeFallback(null, 'http_status:503', FALLBACK.service)).toEqual({ ingress: [{ service: 'http_status:503' }] });
    // Somebody else chose another answer after this one was shown.
    expect(() => changeFallback({ ingress: [{ service: 'http://localhost:9000' }] }, 'http_status:503', FALLBACK.service)).toThrow('nothing was saved');
  });
  it('adds a missing final rule, and leaves one when the last hostname goes', () => {
    const rule = { hostname: 'a.example.com', service: 'http://localhost:1' };
    expect(removeRule({ ingress: [rule] }, rule)).toEqual({ ingress: [FALLBACK] });
    expect(changeRule({ ingress: [rule] }, rule, { ...rule, service: 'http://localhost:2' }).ingress).toHaveLength(2);
  });
  it('treats * without a path as the final rule', () => {
    expect(split({ ingress: [{ hostname: '*', service: 'http://x' }] })).toEqual({ rules: [], last: { hostname: '*', service: 'http://x' } });
    expect(split({ ingress: [{ path: '/x', service: 'http://x' }] }).last).toBeUndefined();
  });
  it('puts a new hostname before a rule that would take its requests', () => {
    expect(hosts(addRule(full(), { hostname: 'blog.example.com', service: 's' }))).toEqual(['app.example.com^/api', 'app.example.com', 'blog.example.com', '*.example.com', '-']);
    expect(hosts(addRule(full(), { hostname: 'app.example.com', path: '/x', service: 's' }))).toEqual(['app.example.com^/api', 'app.example.com/x', 'app.example.com', '*.example.com', '-']);
    expect(hosts(addRule(full(), { hostname: '*.app.example.com', service: 's' }))).toEqual(['app.example.com^/api', 'app.example.com', '*.app.example.com', '*.example.com', '-']);
  });
  it('moves a renamed hostname only as far as needed', () => {
    const config = full(), [api, app, all] = config.ingress!;
    expect(hosts(changeRule(config, app, { ...app, hostname: 'web.example.org' }))).toEqual(['app.example.com^/api', 'web.example.org', '*.example.com', '-']);
    expect(hosts(changeRule(config, api, { ...api, hostname: '*.example.org', path: undefined }))).toEqual(['*.example.org', 'app.example.com', '*.example.com', '-']);
    const open = { ingress: [{ hostname: 'x.example.org', service: 's' }, app, all, FALLBACK] };
    expect(hosts(changeRule(open, open.ingress[0], { hostname: '*.example.com', path: '/y', service: 's' }))).toEqual(['*.example.com/y', 'app.example.com', '*.example.com', '-']);
  });
  it('finds and repairs a rule that never gets a request', () => {
    const a = { hostname: '*.example.com', service: 'a' }, b = { hostname: 'b.example.com', service: 'b' };
    const config = { ingress: [a, b, FALLBACK] };
    expect(hiddenBy(config.ingress, 1)).toBe(a);
    expect(hosts(moveUp(config, b))).toEqual(['b.example.com', '*.example.com', '-']);
    // Saving something else does not reorder.
    expect(hosts(changeRule(config, b, { ...b, service: 'c' }))).toEqual(['*.example.com', 'b.example.com', '-']);
    expect(hiddenBy(full().ingress!, 1)).toBeUndefined();
  });
  it('refuses the same hostname and path twice, but lets old twins be edited', () => {
    expect(() => addRule(full(), { hostname: 'APP.example.com', service: 's' })).toThrow('already published');
    const twins = { ingress: [{ hostname: 'a.example.com', service: '1' }, { hostname: 'a.example.com', service: '2' }, FALLBACK] };
    expect(changeRule(twins, twins.ingress[1], { ...twins.ingress[1], service: '3' }).ingress!.map((r) => r.service)).toEqual(['1', '3', 'http_status:404']);
    expect(moveUp(twins, twins.ingress[1])).toEqual(twins);
  });
  it('stops when the rule is not there any more', () => {
    const gone = { hostname: 'app.example.com', service: 'https://localhost:1' };
    expect(() => changeRule(full(), gone, gone)).toThrow(RuleGone);
    expect(() => removeRule(full(), gone)).toThrow(RuleGone);
  });
  it('matches hostnames like cloudflared', () => {
    const c = (a: string | undefined, b: string) => covers({ hostname: a, service: '' }, { hostname: b, service: '' });
    expect([c(undefined, 'a.b'), c('*', 'a.b'), c('*.b', 'a.b'), c('*.b', 'x.a.b'), c('*.b', '*.a.b')]).toEqual([true, true, true, true, true]);
    expect([c('*.b', 'b'), c('*.b', 'ab'), c('a.b', '*.b')]).toEqual([false, false, false]);
  });
  it('compares by value', () => {
    expect(same({ a: [1, { b: 2 }], c: null }, { c: null, a: [1, { b: 2 }] })).toBe(true);
    for (const [a, b] of [[{ a: 1 }, { a: 1, b: undefined }], [[1], { 0: 1 }], [null, {}], [[1, 2], [2, 1]]]) expect(same(a, b)).toBe(false);
  });
});

describe('service', () => {
  it.each(['http://localhost:8080', 'https://[2001:db8::1]:443', 'ssh://localhost', 'rdp://10.0.0.4:3389', 'tcp://db:5432', 'smb://files:445', 'unix:/run/app.sock', 'unix+tls:/run/app.sock', 'http_status:404', 'bastion', 'hello_world'])('reads and writes %s', (service) => {
    const { type, address } = readService(service);
    expect(writeService(type, address)).toBe(service);
    expect(serviceProblem(type, address)).toBeNull();
  });
  it('explains what is wrong', () => {
    const cases: [Parameters<typeof serviceProblem>[0], string, string][] = [
      ['http', '', 'Enter the address'], ['http', 'localhost:8080/app', 'after the port'], ['http', 'localhost:99999', 'computer and a port'], ['http', 'my server', 'spaces'],
      ['http', '2001:db8::1', 'square brackets'], ['http', 'me:pw@host', 'user name'], ['tcp', 'localhost', 'Add the port'], ['unix', 'app.sock', 'full path'], ['http_status', '99', 'status code'], ['http_status', '4040', 'status code'],
    ];
    for (const [type, address, part] of cases) expect(serviceProblem(type, address)).toContain(part);
    expect(serviceProblem('tcp', 'localhost:80')).toBeNull();
    expect(serviceProblem('http', 'localhost:8080/')).toBeNull();
  });
});

describe('hostname', () => {
  it('belongs to the domain with the longest match', () => {
    expect(zoneFor('a.shop.example.com', zones)?.id).toBe('z2');
    expect(zoneFor('shop.example.com', zones)?.id).toBe('z2');
    expect(zoneFor('a.b.EXAMPLE.com', zones)?.id).toBe('z1');
    expect(zoneFor('notexample.com', zones)).toBeUndefined();
  });
  it('is matched to a domain with other letters, which Cloudflare names differently than its hostnames', () => {
    const own = [{ id: 'z3', name: 'münchen.de' }], rule = { hostname: 'app.xn--mnchen-3ya.de', service: 'http://localhost:80' };
    expect([zoneFor(rule.hostname, own)?.id, zoneFor('münchen.de', own)?.id]).toEqual(['z3', 'z3']);
    expect(toForm(rule, null, own)).toMatchObject({ sub: 'app', zoneId: 'z3' });
    expect(toForm({ ...rule, hostname: 'xn--mnchen-3ya.de' }, null, own)).toMatchObject({ sub: '', zoneId: 'z3' });
    for (const [sub, full] of [['', 'xn--mnchen-3ya.de'], ['app', rule.hostname], ['app.münchen.de', rule.hostname]]) expect([hostnameOf(sub, 'münchen.de'), hostnameProblem(full)]).toEqual([full, null]);
    expect([rule.hostname, 'a.app.xn--mnchen-3ya.de'].map((h) => isDeep(h, 'münchen.de'))).toEqual([false, true]);
  });
  it.each([['app', 'app.example.com'], ['', 'example.com'], ['@', 'example.com'], ['App.example.com.', 'app.example.com'], ['a.b', 'a.b.example.com'], ['*', '*.example.com'], ['bücher', 'xn--bcher-kva.example.com']])('expands "%s"', (sub, name) => expect(hostnameOf(sub, 'example.com')).toBe(name));
  it('is checked', () => {
    for (const ok of ['app.example.com', '*.example.com', '_x.example.com', 'xn--bcher-kva.de']) expect(hostnameProblem(ok)).toBeNull();
    for (const bad of ['', 'localhost', 'a.*.example.com', 'a*.example.com', '-a.example.com', 'a b.example.com', 'a..example.com', `${'x'.repeat(64)}.example.com`]) expect(hostnameProblem(bad)).toBeTruthy();
    expect(ascii('Example.COM.')).toBe('example.com');
    // A part of it would be another name.
    for (const none of ['ü/a', 'jörg@example.com', 'https://münchen.de', 'ü#a', 'ü?a', 'ü a']) expect(ascii(none)).toBe(none);
  });
  it('knows names that the free certificate does not cover', () => {
    expect(['example.com', 'a.example.com', '*.example.com', 'a.b.example.com', '*.a.example.com'].map((h) => isDeep(h, 'example.com'))).toEqual([false, false, false, true, true]);
  });
});

describe('form', () => {
  it('starts empty in the first domain', () => expect(toForm(undefined, null, zones)).toEqual({ sub: '', zoneId: 'z1', path: '', type: 'http', address: '', skipCheck: false, hostHeader: '' }));
  it('writes only what was entered', () => {
    const before = toForm(undefined, null, zones), form = { ...before, sub: 'app', address: 'localhost:80' };
    expect(toRule(form, formHostname(form, before, zones), before)).toEqual({ hostname: 'app.example.com', service: 'http://localhost:80' });
  });
  it('shows a setting that comes from the whole tunnel, and can override it', () => {
    const config = { originRequest: { noTLSVerify: true } }, old = { hostname: 'a.example.com', service: 'https://x' };
    const before = toForm(old, config, zones);
    expect(before.skipCheck).toBe(true);
    expect(toRule({ ...before, skipCheck: false }, old.hostname, before, old).originRequest).toEqual({ noTLSVerify: false });
  });
  it('keeps the whole hostname when its domain is unknown', () => {
    const old = { hostname: 'app.elsewhere.net', service: 'http://x' }, form = toForm(old, null, zones);
    expect(form).toMatchObject({ sub: 'app.elsewhere.net', zoneId: '' });
    expect(formHostname({ ...form, sub: 'web.elsewhere.net' }, form, zones, old)).toBe('web.elsewhere.net');
  });
  it('never gives a rule for every hostname a hostname', () => {
    const old = { path: '/health', service: 'http_status:200' }, form = toForm(old, null, zones);
    const next = { ...form, address: '204' };
    expect(formProblem(next, formHostname(next, form, zones, old), form, old)).toBeNull();
    expect(toRule(next, formHostname(next, form, zones, old), form, old)).toEqual({ path: '/health', service: 'http_status:204' });
  });
  it('names the settings it does not show', () => expect(hiddenOptions(full().ingress![0])).toEqual(['connectTimeout', 'access', 'future']));
});

describe('DNS records', () => {
  const cname = (id: string, name: string, extra = {}) => ({ id, type: 'CNAME', name, content: target, proxied: true, ...extra });
  it('plans what a hostname needs', () => {
    expect(planRecord('a.example.com', [{ id: '1', type: 'TXT', name: 'a.example.com' }, { id: '2', type: 'A', name: 'b.example.com' }], target)).toEqual({ kind: 'create' });
    expect(planRecord('a.example.com', [cname('1', 'A.example.com')], target)).toEqual({ kind: 'keep' });
    expect(planRecord('a.example.com', [cname('1', 'a.example.com', { proxied: false })], target)).toEqual({ kind: 'proxy', id: '1' });
    const taken = [{ id: '1', type: 'A', name: 'a.example.com', content: '192.0.2.1' }, { id: '2', type: 'AAAA', name: 'a.example.com' }];
    expect(planRecord('a.example.com', [...taken, { id: '3', type: 'MX', name: 'a.example.com' }], target)).toEqual({ kind: 'ask', records: taken });
    expect(planRecord('a.example.com', [cname('1', 'a.example.com', { content: targetOf('t2') })], target)).toMatchObject({ kind: 'ask' });
  });
  it('finds the record that leads to the tunnel', () => {
    const all = cname('w', '*.example.com'), own = cname('a', 'a.example.com');
    expect(recordFor('a.example.com', [all, own], target)).toBe(own);
    expect(recordFor('b.example.com', [all, own], target)).toBe(all);
    expect(recordFor('example.com', [all, own], target)).toBeUndefined();
    expect(recordFor('c.example.com', [cname('c', 'c.example.com', { content: 'elsewhere.net' })], target)).toBeUndefined();
  });
  it('offers to delete a record only if nothing else needs it', () => {
    const config = full(), [api, , all] = config.ingress!;
    const records = [cname('1', 'app.example.com'), cname('2', '*.example.com')];
    expect(orphan(config, api, records, target)).toBeUndefined();
    expect(orphan({ ingress: [api, FALLBACK] }, api, records, target)?.id).toBe('1');
    expect(orphan(config, all, records, target)?.id).toBe('2');
    expect(orphan({ ingress: [{ hostname: 'x.example.com', service: 's' }, all, FALLBACK] }, all, records, target)).toBeUndefined();
    expect(orphan({ ingress: [api, FALLBACK] }, api, [{ ...records[0], content: 'elsewhere.net' }], target)).toBeUndefined();
  });
});

describe('running a tunnel', () => {
  it('has a command for every system', () => {
    expect(runCommand('windows', 'T')).toBe('cloudflared.exe service install T');
    expect(runCommand('linux', 'T')).toBe('sudo cloudflared service install T');
    expect(runCommand('docker', 'T')).toBe('docker run cloudflare/cloudflared:latest tunnel --no-autoupdate run --token T');
  });
  it('names systems', () => expect(['linux_amd64', 'windows_amd64', 'darwin_arm64', 'plan9', undefined].map(platform)).toEqual(['Linux, amd64', 'Windows, amd64', 'macOS, arm64', 'plan9', '']));
  it('makes secrets of 32 bytes', () => {
    expect(atob(newSecret())).toHaveLength(32);
    expect(newSecret()).not.toBe(newSecret());
  });
  it('knows who manages a tunnel', () => {
    const t = { id: '', name: '', status: '', created_at: '' };
    expect([isLocal({ ...t, config_src: 'local' }), isLocal({ ...t, config_src: 'cloudflare', remote_config: false }), isLocal({ ...t, remote_config: false }), isLocal(t)]).toEqual([true, false, true, false]);
  });
});

describe('endpoint search', () => {
  const all = parseEndpoints([['GET', '/dns/scan', 'Scan results', 'DNS'], ['GET', '/dns', 'List DNS records', 'DNS'], ['POST', '/dns', 'Create DNS record', 'DNS']]);
  it('puts matches in the name first', () => expect(search(all, 'dns', 9).items.map((e) => e.summary)).toEqual(['List DNS records', 'Create DNS record', 'Scan results']));
  it('counts everything that one method has', () => expect(search(all, '', 1, 'GET')).toMatchObject({ items: [{ path: '/dns/scan' }], total: 2 }));
});
