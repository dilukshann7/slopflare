import { describe, expect, it } from 'vitest';
import { SECTIONS } from '../../src/renderer/src/data/resources';
import { createBody, editBody, formProblem, toForm, visible, type Form, type Row } from '../../src/renderer/src/lib/resource';
import {
  answersOf, canUpload, certificates, CHECKS, connectionBody, devicesOf, entriesOf, fullInterval, hasClient, isIp, linesOf, loginBody, patternProblem, postureBody, predefinedBody, profileBody, profileCondition, rangeOf, SERVICES, testBody, timeOf, top,
} from '../../src/renderer/src/lib/zerotrust';
import { byHand } from '../../src/renderer/src/lib/token';
import { SEEDS } from '../mock/seeds.mjs';

const product = (page: string, id: string) => SECTIONS[page].find((r) => r.id === id)!;
const added = (page: string, id: string, form: Form, picked: Record<string, Row | undefined> = {}) => {
  const def = product(page, id), all = { ...toForm(def.fields!), ...form };
  expect(formProblem(def.fields!, all, 'create')).toBeNull();
  return def.create!.prepare!(createBody(def.fields!, all, def.create!.fixed), { picked }) as Row;
};
const saved = (page: string, id: string, row: Row, form: Form = {}, picked: Record<string, Row | undefined> = {}) => {
  const def = product(page, id), body = editBody(def.fields!, { ...toForm(def.fields!, row), ...form }, row, def.edit!);
  return (def.edit!.prepare ? def.edit!.prepare(body, { row, picked }) : body) as Row;
};
const seed = (id: string, name: string) => structuredClone((SEEDS as Record<string, Row[]>)[id].find((r) => r.name === name)!);
const labels = (page: string, id: string, row: Row | undefined, form: Form, mode: 'create' | 'edit') => { const def = product(page, id); return visible(def.fields!, { ...toForm(def.fields!, row), ...form }, mode).map((f) => f.label); };

describe('device tests', () => {
  it('writes intervals in the long form that Cloudflare wants', () => {
    expect(['30m', '1h', '0h30m0s', '90m', '45s', 'soon'].map(fullInterval)).toEqual(['0h30m0s', '1h0m0s', '0h30m0s', '1h30m0s', '0h0m45s', 'soon']);
    expect(fullInterval('')).toBe('');
  });
  it('tells IP addresses from names', () => {
    expect(['192.0.2.10', '2001:db8::1', '::1'].every(isIp)).toBe(true);
    expect(['192.0.2', '192.0.2.256', 'example.com', 'abc', '12:34', ''].some(isIp)).toBe(false);
  });
  it('refuses a target that does not fit the test', () => {
    expect(() => testBody({ data: { kind: 'http', host: 'wiki.example.com' } })).toThrow('whole address');
    expect(() => testBody({ data: { kind: 'traceroute', host: 'wiki.example.com' } })).toThrow('IP address');
  });
  it('builds a new test', () => {
    expect(added('device-tests', 'tests', { name: 'Wiki', 'data.host': 'https://wiki.example.com', target_policies: ['r1'] }))
      .toEqual({ name: 'Wiki', enabled: true, interval: '0h30m0s', data: { kind: 'http', host: 'https://wiki.example.com', method: 'GET' }, target_policies: [{ id: 'r1' }] });
    expect(added('device-tests', 'tests', { name: 'Router', 'data.kind': 'traceroute', 'data.host': '192.0.2.10' }).data).toEqual({ kind: 'traceroute', host: '192.0.2.10' });
  });
  it('sends the whole test back, and an empty list when all rules are taken off', () => {
    const row = seed('device-tests/tests', 'Company wiki');
    expect(saved('device-tests', 'tests', { ...row, interval: '30m' }, { name: 'Wiki' })).toEqual({ name: 'Wiki', description: row.description, enabled: true, interval: '0h30m0s', data: row.data, target_policies: row.target_policies });
    expect(saved('device-tests', 'tests', row, { target_policies: [] }).target_policies).toEqual([]);
    expect(saved('device-tests', 'tests', row, { description: '' }).description).toBe('');
  });
  it('reads the times of the answers', () => {
    expect(timeOf('2023-07-16 15:00:00+00')).toBe(Date.UTC(2023, 6, 16, 15));
    expect(timeOf('2023-07-16 15:00:00+05:30')).toBe(Date.UTC(2023, 6, 16, 9, 30));
    expect(timeOf('2023-07-16 15:00:00')).toBe(Date.UTC(2023, 6, 16, 15));
    expect(timeOf('2023-07-16T15:00:00Z')).toBe(Date.UTC(2023, 6, 16, 15));
  });
  it('asks for at most the time that is allowed', () => {
    const now = Date.UTC(2026, 0, 8), length = (p: 'hour' | 'day' | 'week') => { const r = rangeOf(p, now); return Date.parse(r.to) - Date.parse(r.from); };
    expect(length('hour')).toBe(3_600_000);
    expect(length('week')).toBeLessThan(7 * 86_400_000);
    expect([rangeOf('hour', now).interval, rangeOf('week', now).interval]).toEqual(['minute', 'hour']);
  });
  it('puts lines on the same times, in order and without double names', () => {
    const slot = (h: number, value: number) => ({ timestamp: `2026-01-01 0${h}:00:00+00`, value });
    const { labels: names, values } = linesOf([[slot(3, 30), slot(1, 10), slot(2, 20)], [slot(1, 1), slot(3, 3)]], 'day');
    expect(values).toEqual([[10, 30], [1, 3]]);
    expect(new Set(names).size).toBe(2);
    expect(linesOf([undefined], 'day')).toEqual({ labels: [], values: [[]] });
    expect(linesOf([null, [slot(1, 1)]], 'day').labels).toEqual([]);
  });
  it('adds up small groups and keeps the newest state of a device', () => {
    const counts = [3, 9, 1, 2].map((n) => ({ value: `v${n}`, uniqueDevicesTotal: n }));
    expect(top(counts, (v) => v, 2)).toEqual([{ label: 'v9', value: 9 }, { label: 'v3', value: 3 }, { label: '2 more', value: 3 }]);
    expect(top(null, String)).toEqual([]);
    expect(answersOf([{ status200: 5, status300: 0, status400: 1, status500: 0 }, { status200: 2, status300: 0, status400: 0, status500: 0 }]).map((a) => a.value)).toEqual([7, 1]);
    expect(devicesOf([{ deviceId: 'a', deviceName: 'Z', timestamp: '2026-01-01 01:00:00+00' }, { deviceId: 'a', deviceName: 'Z', timestamp: '2026-01-01 02:00:00+00', status: 'new' }, { deviceId: 'b', deviceName: 'A', timestamp: '2026-01-01 01:00:00+00' }]).map((d) => [d.deviceId, d.status])).toEqual([['b', undefined], ['a', 'new']]);
  });
});

describe('posture checks', () => {
  it('names the system twice, as documented', () => {
    expect(added('devices', 'posture', { type: 'firewall', name: 'Firewall', match: 'mac' })).toEqual({ type: 'firewall', name: 'Firewall', schedule: '5m', match: [{ platform: 'mac' }], input: { operating_system: 'mac', enabled: true } });
    expect(added('devices', 'posture', { type: 'domain_joined', name: 'Domain', 'input.domain': 'corp.example.com' })).toMatchObject({ match: [{ platform: 'windows' }], input: { operating_system: 'windows', domain: 'corp.example.com' } });
  });
  it('wants a system that the check exists for', () => {
    expect(() => added('devices', 'posture', { type: 'firewall', name: 'a' })).toThrow('On is required');
    expect(() => added('devices', 'posture', { type: 'firewall', name: 'a', match: 'linux' })).toThrow('Choose the system');
  });
  it('requires all disks or the named ones', () => {
    expect(added('devices', 'posture', { type: 'disk_encryption', name: 'a', match: 'windows' }).input).toEqual({ requireAll: true });
    expect(added('devices', 'posture', { type: 'disk_encryption', name: 'a', match: 'windows', 'input.checkDisks': 'C\nD' }).input).toEqual({ checkDisks: ['C', 'D'] });
    const row = seed('devices/posture', 'Disk is encrypted');
    expect(saved('devices', 'posture', row, { 'input.checkDisks': 'C' }).input).toEqual({ checkDisks: ['C'] });
    expect(saved('devices', 'posture', { ...row, input: { checkDisks: ['C'] } }, { 'input.checkDisks': '' }).input).toEqual({ requireAll: true });
  });
  it('sends no system or input for the client checks', () => {
    expect(added('devices', 'posture', { type: 'gateway', name: 'Gateway' })).toEqual({ type: 'gateway', name: 'Gateway' });
    expect(added('devices', 'posture', { type: 'warp', name: 'Client', match: 'mac' })).toEqual({ type: 'warp', name: 'Client' });
  });
  it('shows the fields of the system', () => {
    expect(labels('devices', 'posture', undefined, { type: 'os_version', match: 'linux' }, 'create')).toEqual(expect.arrayContaining(['Distribution', 'Version of the distribution']));
    expect(labels('devices', 'posture', undefined, { type: 'os_version', match: 'windows' }, 'create')).toContain('Update build');
    const row = seed('devices/posture', 'Windows is up to date');
    expect(labels('devices', 'posture', row, {}, 'edit')).toEqual(['Name', 'The version is', 'Version', 'Update build', 'Runs every', 'A result counts for', 'Description']);
  });
  it('checks values', () => {
    const base = { type: 'os_version', name: 'a', match: 'mac' };
    expect(() => added('devices', 'posture', { ...base, 'input.version': '15.6' })).toThrow('three numbers');
    expect(added('devices', 'posture', { ...base, 'input.version': '15.6.1' }).input).toEqual({ operating_system: 'mac', operator: '>=', version: '15.6.1' });
    const app = { type: 'application', name: 'a', match: 'mac', 'input.path': '/usr/bin/agent' };
    expect(() => added('devices', 'posture', { ...app, 'input.sha256': 'abc' })).toThrow('64 characters');
    expect(() => added('devices', 'posture', { ...app, 'input.thumbprint': 'AA:BB' })).toThrow('without colons');
    expect(() => added('devices', 'posture', { type: 'custom_s2s', name: 'a', 'input.connection_id': 'c', 'input.score': '101' })).toThrow('0 to 100');
  });
  it('refuses the connection of another service', () => {
    const form = { type: 'intune', name: 'a', 'input.connection_id': 'c' };
    expect(() => added('devices', 'posture', form, { 'input.connection_id': { name: 'Falcon', type: 'crowdstrike_s2s' } })).toThrow('another service');
    expect(added('devices', 'posture', form, { 'input.connection_id': { name: 'Ours', type: 'intune' } })).toEqual({ type: 'intune', name: 'a', input: { connection_id: 'c', compliance_status: 'compliant' } });
  });
  it('keeps what the form does not show', () => {
    const row: Row = { ...seed('devices/posture', 'Firewall is on'), input: { operating_system: 'mac', enabled: false, later: 1 } };
    expect(saved('devices', 'posture', row, { name: 'New' })).toEqual({ name: 'New', type: 'firewall', description: '', schedule: '5m', expiration: '', match: row.match, input: row.input });
  });
  it('can edit only the kinds that it has fields for', () => {
    const { edit } = product('devices', 'posture');
    expect(Object.keys(CHECKS).every((type) => edit!.when!({ type }))).toBe(true);
    expect(edit!.when!({ type: 'client_certificate_v2' })).toBe(false);
    expect(postureBody({ type: 'tanium', input: { a: 1 } }, { picked: {} })).toEqual({ type: 'tanium', input: { a: 1 } });
  });
});

describe('connections to other services', () => {
  const row = { id: '1', name: 'Intune', type: 'intune', interval: '1h', config: { client_id: 'a', customer_id: 'b' } };
  it('leaves the access data alone when only the name or the time changes', () => {
    expect(saved('devices', 'connections', row, { name: 'New', interval: '10m' })).toEqual({ name: 'New', interval: '10m' });
  });
  it('asks for the secret again when the access data changes', () => {
    expect(() => saved('devices', 'connections', row, { 'config.client_id': 'c' })).toThrow('Enter the client secret again');
    expect(saved('devices', 'connections', row, { 'config.client_id': 'c', 'config.client_secret': 's' })).toEqual({ config: { client_id: 'c', customer_id: 'b', client_secret: 's' } });
    expect(() => connectionBody({ config: { api_url: 'https://a.example', client_secret: 's' } }, { row: { type: 'uptycs' }, picked: {} })).toThrow('client key');
    expect(() => connectionBody({ config: { api_url: 'https://a.example' } }, { row: { type: 'sentinelone_s2s' }, picked: {} })).toThrow('API token');
  });
  it('hides every secret', () => {
    const { hide } = product('devices', 'connections');
    for (const s of Object.values(SERVICES)) for (const [path, , secret] of s.needs) if (secret) expect(hide).toContain(`config.${path}`);
  });
  it('wants a safe address', () => {
    expect(() => added('devices', 'connections', { type: 'sentinelone_s2s', name: 'a', 'config.api_url': 'http://a.example', 'config.client_secret': 's' })).toThrow('https://');
  });
});

describe('login methods', () => {
  const oidc = () => seed('access/login-methods', 'Suppliers');
  it('sends everything back without the secret, which Access then keeps', () => {
    const row = oidc();
    expect(saved('access', 'login-methods', row, { name: 'Partners' })).toEqual({ name: 'Partners', type: 'oidc', config: row.config, scim_config: row.scim_config });
  });
  it('asks for the secret where the stored one is not used', () => {
    const row = oidc();
    expect(() => saved('access', 'login-methods', row, { 'config.token_url': 'https://other.example.org/token' })).toThrow('token address');
    expect(() => saved('access', 'login-methods', row, { 'config.token_url': 'http://login.example.org/token' })).toThrow('token address');
    expect(() => saved('access', 'login-methods', row, { 'config.client_id': 'another' })).toThrow('own client secret');
    expect(saved('access', 'login-methods', row, { 'config.token_url': 'https://login.example.org/v2/token' }).config).toEqual({ ...row.config, token_url: 'https://login.example.org/v2/token' });
    expect(saved('access', 'login-methods', row, { 'config.client_id': 'another', 'config.client_secret': 's' }).config).toEqual({ ...row.config, client_id: 'another', client_secret: 's' });
    expect(() => loginBody({ type: 'okta', config: { okta_account: 'https://b.okta.com' } }, { row: { config: { okta_account: 'https://a.okta.com' } } })).toThrow('Okta address');
    expect(loginBody({ type: 'oidc', config: { public_client: true, token_url: 'https://b.example' } }, { row: { config: { token_url: 'https://a.example' } } }).config.token_url).toBe('https://b.example');
  });
  it('always says that a mistake locks people out', () => {
    expect(product('access', 'login-methods').edit!.confirm!({})).toContain('locked out');
    expect(product('access', 'login-methods').edit!.when!({ read_only: true })).toBe(false);
  });
  it('takes the certificates of a SAML service from one place', () => {
    const row = seed('access/login-methods', 'Partner directory with certificate rollover');
    expect(() => saved('access', 'login-methods', row, { 'config.metadata_url': 'https://sso.example.net/metadata.xml' })).toThrow('not both');
    expect(() => saved('access', 'login-methods', row, { 'config.idp_public_certs': '' })).toThrow('a certificate');
    expect(saved('access', 'login-methods', row, { 'config.metadata_url': 'https://sso.example.net/metadata.xml', 'config.idp_public_certs': '' }).config).toEqual({ issuer_url: row.config.issuer_url, sso_target_url: row.config.sso_target_url, attributes: ['department'], sign_request: true, metadata_url: 'https://sso.example.net/metadata.xml' });
    expect(() => added('access', 'login-methods', { type: 'saml', name: 'a', 'config.sso_target_url': 'https://a.example', 'config.issuer_url': 'https://a.example' })).toThrow('a certificate');
  });
  it('splits pasted certificates', () => {
    const one = '-----BEGIN CERTIFICATE-----\nAA\n-----END CERTIFICATE-----';
    expect(certificates(`${one}\n\n${one}`)).toEqual([one, one]);
    expect(certificates(' AA== ')).toEqual(['AA==']);
  });
  it('knows which methods have a client', () => {
    expect(['google', 'oidc', 'okta', 'linkedin'].every(hasClient)).toBe(true);
    expect(['onetimepin', 'saml', 'cloudflare', 'passkeys'].some(hasClient)).toBe(false);
    expect(added('access', 'login-methods', { name: 'PIN' })).toEqual({ type: 'onetimepin', name: 'PIN', config: {} });
  });
});

describe('data loss prevention', () => {
  const own = () => seed('dlp/profiles', 'Customer data');
  it('explains patterns without an end', () => {
    expect(patternProblem('')).toBe('Enter a pattern.');
    expect(patternProblem('KD-[0-9]+')).toContain('{1,20}');
    expect(patternProblem('a.*b')).toContain('* and +');
    expect(['KD-[0-9]{6}', 'a\\+b', 'a\\*b', '[*+]{1,3}', '\\\\{2}'].map(patternProblem)).toEqual([null, null, null, null, null]);
    expect(patternProblem('\\\\+')).toContain('* and +');
  });
  it('builds a new profile with words', () => {
    expect(added('dlp', 'profiles', { name: 'Projects', entries: 'Blue\nGreen' })).toEqual({ name: 'Projects', allowed_match_count: 0, confidence_threshold: 'low', entries: [{ enabled: true, name: 'Projects: words', words: ['Blue', 'Green'] }] });
    expect(added('dlp', 'profiles', { name: 'Projects' })).not.toHaveProperty('entries');
    expect(() => added('dlp', 'profiles', { name: 'Projects', allowed_match_count: '1.5' })).toThrow('whole number');
    expect(() => added('dlp', 'profiles', { name: 'Projects', allowed_match_count: '1001' })).toThrow('1,000');
  });
  it('keeps every setting of a profile and never touches its own entries', () => {
    const row = own(), body = saved('dlp', 'profiles', row, { name: 'New' });
    expect(body).toEqual({
      name: 'New', description: row.description, allowed_match_count: 3, confidence_threshold: 'medium', ocr_enabled: true, ai_context_enabled: false, context_awareness: row.context_awareness, data_classes: row.data_classes, data_tags: [], sensitivity_levels: [],
      shared_entries: row.shared_entries.map((e: Row) => ({ entry_id: e.id, enabled: e.enabled })),
    });
    expect(saved('dlp', 'profiles', row, { description: '' }).description).toBe('');
    expect(profileBody({ shared_entries: [{ entry_id: 'x', enabled: false }] }).shared_entries).toEqual([{ entry_id: 'x', enabled: false }]);
  });
  it('asks before more matches are allowed', () => {
    const ask = product('dlp', 'profiles').edit!.confirm!;
    expect(ask({ allowed_match_count: 5 }, { allowed_match_count: 3 })).toContain('up to 5 matches');
    expect(ask({ allowed_match_count: 1 }, {})).toContain('up to 1 match pass');
    expect([ask({ allowed_match_count: 3 }, { allowed_match_count: 3 }), ask({ allowed_match_count: 0 }, { allowed_match_count: 3 }), ask({ name: 'a' }, {})]).toEqual([undefined, undefined, undefined]);
  });
  it('lists borrowed entries once', () => {
    expect(entriesOf({ entries: [{ id: 'a' }, { id: 'b' }], shared_entries: [{ id: 'b' }] }).map((e) => [e.id, e.shared])).toEqual([['a', false], ['b', true]]);
    expect(entriesOf({})).toEqual([]);
  });
  it('names all entries that stay on in a profile of Cloudflare', () => {
    const row = seed('dlp/profiles', 'Financial Information'), on = row.entries.filter((e: Row) => e.enabled).map((e: Row) => e.id);
    expect(on.length).toBeGreaterThan(0);
    expect(predefinedBody(row, { allowed_match_count: 0 })).toEqual({ enabled_entries: on, allowed_match_count: 0, confidence_threshold: 'high', ocr_enabled: false, ai_context_enabled: false });
  });
  it('writes the condition as documented', () => expect(profileCondition('a0cabf16')).toBe('any(dlp.profiles[*] in {"a0cabf16"})'));
  it('creates only readable word lists, and uploads only to them', () => {
    expect(added('dlp', 'datasets', { name: 'Numbers' })).toEqual({ name: 'Numbers', secret: false, case_sensitive: false });
    expect(canUpload({ secret: false, columns: [] })).toBe(true);
    expect([{ secret: true }, {}, { secret: false, columns: [1, 2] }].some(canUpload)).toBe(false);
    const secret = seed('dlp/datasets', 'Staff records');
    expect(labels('dlp', 'datasets', secret, {}, 'edit')).toEqual(['Name', 'Description']);
    expect(saved('dlp', 'datasets', secret, { name: 'Staff' })).toEqual({ name: 'Staff', case_sensitive: true });
  });
});

it('asks for the permission of Digital Experience Monitoring by hand', () => {
  expect(byHand('edit').find((p) => p.name === 'Cloudflare DEX')).toMatchObject({ scope: 'Account', access: 'Edit' });
  expect(byHand('read').find((p) => p.name === 'Cloudflare DEX')).toMatchObject({ access: 'Read' });
});
