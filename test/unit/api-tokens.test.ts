import { describe, expect, it } from 'vitest';
import { addressesOf, adviceFor, changesOf, chosenIn, differences, draftOf, EMPTY, endOf, grantsOf, limitsProblem, permissionsFor, permissionsProblem, rangeText, recognise, resourcesOf, risksOf, sameToken, startWith, switchedBody, TEMPLATES, toggleLevel, tokenBody, whereOf, whereText, type ApiToken, type Block, type Draft, type PermissionGroup, type Where } from '../../src/renderer/src/lib/api-tokens';
import { ACCOUNT_GROUPS, ACCOUNT_TOKENS, GROUPS, OWN_TOKENS } from '../mock/tokens.mjs';

const ACCOUNT = 'a'.repeat(32), ZONE = 'b'.repeat(32), OTHER = 'c'.repeat(32), NOW = Date.parse('2026-12-01T00:00:00Z');
const groups: PermissionGroup[] = GROUPS;
const id = (name: string, scope = 'com.cloudflare.api.account.zone') => groups.find((g) => g.name === name && g.scopes!.includes(scope))!.id;
const place = (kind: Where['kind'], zones: string[] = []): Where => ({ kind, zones });
const named = (z: string) => (z === ZONE ? 'example.com' : undefined);

describe('where permissions count', () => {
  it.each<[string, Where]>([['chosen domains', place('zones', [ZONE, OTHER])], ['all domains of the account', place('all-zones')], ['the account', place('account')], ['all domains of all accounts', place('every-zone')], ['all accounts', place('every-account')], ['a person', { kind: 'user', zones: [], user: 'ana' }]])('is written and read in the same way for %s', (_what, where) => expect(whereOf(resourcesOf(where, ACCOUNT), ACCOUNT)).toEqual(where));
  it.each<[string, Record<string, unknown>]>([
    ['another account', { [`com.cloudflare.api.account.${OTHER}`]: '*' }], ['a bucket', { 'com.cloudflare.edge.r2.bucket.x_default_media': '*' }], ['two kinds at once', { [`com.cloudflare.api.account.${ACCOUNT}`]: '*', [`com.cloudflare.api.account.zone.${ZONE}`]: '*' }],
    ['only some things in the account', { [`com.cloudflare.api.account.${ACCOUNT}`]: { 'com.cloudflare.api.account.worker.x': '*' } }], ['nothing', {}],
  ])('is not guessed for %s', (_what, resources) => expect(whereOf(resources, ACCOUNT)).toBeUndefined());
  it('is said in words', () => {
    expect(whereText(place('zones', [ZONE, OTHER]), 'user', named)).toBe('example.com and a domain whose name is not known');
    // An account token reaches one account, a personal one may reach more.
    expect(whereText(place('every-zone'), 'account', named)).toMatch(/this account/);
    expect(whereText(place('every-zone'), 'user', named)).toMatch(/all accounts/);
  });
});

describe('permissions', () => {
  it('are one line for each product, with its levels in order', () => {
    const dns = permissionsFor(groups, 'zones').find((p) => p.base === 'DNS')!;
    expect(dns.levels.map((l) => l.word)).toEqual(['Read', 'Edit']);
    expect(permissionsFor(groups, 'account').find((p) => p.base === 'AI Search')!.levels.map((l) => l.word)).toEqual(['Read', 'Run', 'Edit']);
    expect(permissionsFor(groups, 'zones').find((p) => p.base === 'Cache')!.levels.map((l) => l.word)).toEqual(['Purge']);
  });
  it('fit the place', () => {
    const names = (kind: Where['kind']) => permissionsFor(groups, kind).map((p) => p.base);
    expect(names('zones')).not.toContain('Billing');
    expect(names('account')).not.toContain('DNS');
    expect(names('user')).toEqual(['API Tokens', 'Memberships', 'User Details']);
  });
  it('say what this person may not give', () => expect(permissionsFor(groups, 'account').find((p) => p.base === 'Magic Transit')!.levels.every((l) => l.locked)).toBe(true));
  it('need only one of Read and Edit, and leave the others alone', () => {
    const search = permissionsFor(groups, 'account').find((p) => p.base === 'AI Search')!, [read, run, edit] = search.levels.map((l) => l.id);
    expect(toggleLevel(['x', read, run], search, edit)).toEqual(['x', run, edit]);
    expect(toggleLevel([edit], search, read)).toEqual([read]);
    expect(toggleLevel([edit, run], search, edit)).toEqual([run]);
  });
  it('that reach far are pointed out', () => {
    expect(risksOf(['Account API Tokens Write', 'DNS Write'])).toHaveLength(1);
    expect(risksOf(['Account API Tokens Edit', 'Billing Edit', 'Account Settings Edit'])).toHaveLength(3);
    expect(risksOf(['Billing Read', 'DNS Write'])).toEqual([]);
  });
});

describe('templates', () => {
  it('name permissions that exist, and lose none silently', () => {
    for (const t of TEMPLATES) expect(startWith(t, groups, 'user', 'ana').missing, t.id).toEqual([]);
    const { missing } = startWith(TEMPLATES[0], groups.map((g) => ({ ...g, is_selectable: g.name !== 'DNS Write' })), 'account');
    expect(missing).toEqual(['DNS Edit']);
  });
  it('start without a domain, so that nobody opens all of them by accident', () => expect(startWith(TEMPLATES[0], groups, 'account').blocks).toEqual([{ key: 0, where: place('zones'), groups: [id('DNS Write')] }]));
  it('never give a permission of a person to a token of an account', () => {
    const { blocks } = startWith(TEMPLATES.find((t) => t.id === 'workers')!, groups, 'account');
    expect(blocks.map((b) => b.where.kind)).toEqual(['zones', 'account']);
    expect(startWith(TEMPLATES.find((t) => t.id === 'workers')!, groups, 'user', 'ana').blocks.at(-1)!.where).toEqual({ kind: 'user', zones: [], user: 'ana' });
  });
  it('that read everything change nothing', () => {
    const { blocks } = startWith(TEMPLATES.find((t) => t.reads)!, groups, 'account'), names = blocks.flatMap((b) => b.groups.map((g) => groups.find((x) => x.id === g)!.name));
    expect(names.length).toBeGreaterThan(20);
    expect(names.filter((n) => !n.endsWith(' Read'))).toEqual([]);
    // Nothing that may not be given.
    expect(names.some((n) => n.startsWith('Magic Transit'))).toBe(false);
  });
  it('can start with nothing', () => expect(startWith(TEMPLATES.at(-1)!, groups, 'account').blocks).toEqual([{ key: 0, where: place('zones'), groups: [] }]));
});

const block = (where: Where, ...ids: string[]): Block => ({ key: 0, where, groups: ids });
const draft = (change: Partial<Draft> = {}): Draft => ({ ...EMPTY, name: 'Test', blocks: [block(place('zones', [ZONE]), id('DNS Write'))], ending: 'never', ...change });

describe('a new token', () => {
  it('gets exactly what was chosen', () => expect(tokenBody(draft({ ending: '30', allowed: '192.0.2.10\n198.51.100.0/24', blocked: '2001:db8::1' }), groups, ACCOUNT, undefined, NOW)).toEqual({
    name: 'Test', expires_on: '2026-12-31T00:00:00Z', condition: { request_ip: { in: ['192.0.2.10/32', '198.51.100.0/24'], not_in: ['2001:db8::1/128'] } },
    policies: [{ effect: 'allow', permission_groups: [{ id: id('DNS Write') }], resources: { [`com.cloudflare.api.account.zone.${ZONE}`]: '*' } }],
  }));
  it('does not get what was chosen for another place before', () => {
    const b = block(place('account'), id('DNS Write'), id('Billing Read', 'com.cloudflare.api.account'));
    expect(chosenIn(b, groups)).toEqual([id('Billing Read', 'com.cloudflare.api.account')]);
    expect(tokenBody(draft({ blocks: [b] }), groups, ACCOUNT).policies[0].permission_groups).toHaveLength(1);
    // A permission that no list names is not sent either.
    expect(chosenIn(block(place('account'), 'strange'), groups)).toEqual([]);
  });
  it('is checked before it is sent', () => {
    expect(permissionsProblem(draft(), groups)).toBeNull();
    expect(permissionsProblem(draft({ blocks: [block(place('zones'), id('DNS Write'))] }), groups)).toMatch(/domain/);
    expect(permissionsProblem(draft({ blocks: [block(place('zones', [ZONE]))] }), groups)).toMatch(/permission/);
    expect(permissionsProblem(draft({ blocks: [block(place('account'), id('DNS Write'))] }), groups)).toMatch(/permission/);
    expect(permissionsProblem(draft({ blocks: [] }), groups)).toMatch(/permission/);
  });
  it('ends when it should', () => {
    expect(endOf({ ending: 'never', date: '' })).toBeUndefined();
    expect(endOf({ ending: 'date', date: '2027-03-01' })).toBe('2027-03-01T00:00:00Z');
    expect(endOf({ ending: 'same', date: '' }, { expires_on: '2027-05-05T05:05:05Z' })).toBe('2027-05-05T05:05:05Z');
    expect(limitsProblem(draft({ ending: 'date' }), NOW)).toMatch(/Choose the day/);
    expect(limitsProblem(draft({ ending: 'date', date: '2026-12-01' }), NOW)).toMatch(/later/);
    expect(limitsProblem(draft({ ending: 'date', date: '2026-12-02' }), NOW)).toBeNull();
    expect(limitsProblem(draft({ ending: 'same' }), NOW, { expires_on: '2026-11-01T00:00:00Z' })).toMatch(/ended already/);
    expect(limitsProblem(draft({ ending: 'same' }), NOW, { expires_on: '2027-01-01T00:00:00Z' })).toBeNull();
  });
  it.each([['192.0.2.10', '192.0.2.10/32'], ['2001:db8::1', '2001:db8::1/128'], ['198.51.100.0/24', '198.51.100.0/24'], ['2001:db8::/48', '2001:db8::/48'], ['198.51.100.0/33', null], ['198.51.100', null], ['192.0.2.10.', null], ['example.com', null], ['192.0.2.1/8/8', null]])('takes the address %s as %s', (text, range) => expect(rangeText(text)).toBe(range));
  it('names the address that is wrong', () => expect(limitsProblem(draft({ allowed: '192.0.2.10, home' }))).toContain('“home”'));
});

const tokens: ApiToken[] = [...ACCOUNT_TOKENS, ...OWN_TOKENS];
const account = Object.keys(ACCOUNT_TOKENS[0].policies![1].resources!)[0].split('.').at(-1)!;

describe('a token that is changed', () => {
  it.each(tokens.filter((t) => t.status !== 'expired').map((t) => [t.name, t] as const))('stays the same without a change: %s', (_name, t) => {
    const body = tokenBody(draftOf(t, groups, account), groups, account, t);
    expect(sameToken({ ...t, ...body } as ApiToken, t)).toBe(true);
    expect(differences(body, t)).toEqual([]);
    expect([body.status, body.expires_on, body.not_before]).toEqual([t.status, t.expires_on, t.not_before]);
    expect(body.policies.map((p) => p.id)).toEqual(t.policies!.map((p) => p.id));
  });
  it('keeps what this app does not understand, word for word', () => {
    const strange: ApiToken = { id: 't', name: 'x', status: 'active', policies: [
      { id: 'deny', effect: 'deny', permission_groups: [{ id: id('DNS Write') }], resources: { [`com.cloudflare.api.account.zone.${ZONE}`]: '*' } },
      { id: 'bucket', effect: 'allow', permission_groups: [{ id: id('Workers R2 Storage Bucket Item Read', 'com.cloudflare.edge.r2.bucket') }], resources: { 'com.cloudflare.edge.r2.bucket.x_default_media': '*' } },
      { id: 'gone', effect: 'allow', permission_groups: [{ id: 'a-group-that-is-not-listed-any-more' }], resources: { [`com.cloudflare.api.account.${account}`]: '*' } },
    ] };
    const d = draftOf(strange, groups, account);
    expect(d.blocks.every((b) => b.kept)).toBe(true);
    expect(permissionsProblem(d, groups)).toBeNull();
    expect(tokenBody(d, groups, account, strange).policies).toEqual(strange.policies);
  });
  it('keeps the name under which it has its addresses, and its other conditions', () => {
    const t: ApiToken = { id: 't', name: 'x', policies: [], condition: { 'request.ip': { in: ['192.0.2.1/32'] }, later: { a: 1 } } };
    expect(addressesOf(t).in).toEqual(['192.0.2.1/32']);
    expect(tokenBody({ ...draftOf(t, groups, account), allowed: '192.0.2.2' }, groups, account, t).condition).toEqual({ 'request.ip': { in: ['192.0.2.2/32'] }, later: { a: 1 } });
    expect(tokenBody({ ...draftOf(t, groups, account), allowed: '' }, groups, account, t).condition).toEqual({ later: { a: 1 } });
  });
  it('works again when it gets a later end, and stays off if it is off', () => {
    const old = tokens.find((t) => t.status === 'expired')!, off = tokens.find((t) => t.status === 'disabled')!;
    expect(tokenBody({ ...draftOf(old, groups, account), ending: '30' }, groups, account, old).status).toBe('active');
    expect(tokenBody({ ...draftOf(off, groups, account), ending: 'never' }, groups, account, off).status).toBe('disabled');
  });
  it('is turned on and off without losing anything', () => {
    const { status: _status, ...rest } = switchedBody(tokens[0], false);
    expect(rest).toEqual({ name: tokens[0].name, condition: tokens[0].condition, expires_on: tokens[0].expires_on, policies: tokens[0].policies!.map((p) => ({ ...p, permission_groups: p.permission_groups!.map((g) => ({ id: g.id })) })) });
  });
  it('notices what somebody else changed, but not that it was used', () => {
    const [t] = tokens;
    expect(sameToken(t, { ...structuredClone(t), last_used_on: '2027-01-01T00:00:00Z' })).toBe(true);
    for (const change of [{ name: 'y' }, { status: 'disabled' }, { expires_on: null }, { condition: {} }, { policies: t.policies!.slice(1) }]) expect(sameToken(t, { ...t, ...change })).toBe(false);
  });
});

describe('what Cloudflare saved', () => {
  const asked = tokenBody(draft({ ending: '30', allowed: '192.0.2.10' }), groups, ACCOUNT, undefined, NOW), saved = { id: 't', status: 'active', ...structuredClone(asked) } as ApiToken;
  it('is right if it is the same in another order', () => expect(differences(asked, { ...saved, policies: saved.policies!.map((p) => ({ ...p, id: 'new', permission_groups: [...p.permission_groups!].reverse() })) })).toEqual([]));
  it('is wrong if a limit is missing', () => {
    expect(differences(asked, { ...saved, condition: undefined })).toEqual(['the IP addresses from which it works']);
    expect(differences(asked, { ...saved, expires_on: undefined })).toEqual(['the day on which it ends']);
  });
  it('is wrong if it allows something else', () => {
    expect(differences(asked, { ...saved, policies: [{ ...saved.policies![0], resources: { 'com.cloudflare.api.account.zone.*': '*' } }] })).toEqual(['its permissions']);
    expect(differences(asked, { ...saved, policies: [...saved.policies!, saved.policies![0]] })).toEqual(['its permissions']);
  });
});

describe('a token in words', () => {
  it('says what it gives, takes away, and what is not clear', () => {
    const list = grantsOf([
      { effect: 'allow', permission_groups: [{ id: id('DNS Write'), name: 'DNS Write' }, { id: id('Page Shield Read') }], resources: { [`com.cloudflare.api.account.zone.${ZONE}`]: '*' } },
      { effect: 'deny', permission_groups: [{ id: '1', name: 'Zone Read' }], resources: { 'com.cloudflare.edge.r2.bucket.x': '*' } },
    ], 'account', ACCOUNT, named, groups);
    expect(list).toEqual([{ text: 'example.com', names: ['Client-side security Read', 'DNS Edit'], zones: { [ZONE]: 'example.com' } }, { text: 'Something else in Cloudflare: com.cloudflare.edge.r2.bucket.x', names: ['Zone Read'], denies: true, unclear: true }]);
  });
  it('says what a change gives and takes', () => {
    const a = [{ text: 'example.com', names: ['DNS Read', 'Zone Read'] }], b = [{ text: 'example.com', names: ['DNS Edit', 'Zone Read'] }, { text: 'This account', names: ['Billing Read'] }];
    expect(changesOf(a, b)).toEqual({ gained: ['DNS Edit: example.com', 'Billing Read: this account'], lost: ['DNS Read: example.com'] });
  });
  it('names every domain, and sees when one of many is exchanged', () => {
    const zone = (n: number) => String(n).padStart(32, '0'), name = (z: string) => (Number(z) < 90 ? `site${Number(z)}.example` : undefined);
    const grants = (...sites: number[]) => grantsOf([{ effect: 'allow', permission_groups: [{ id: id('DNS Write'), name: 'DNS Write' }, { id: '1', name: 'Zone Read' }], resources: Object.fromEntries(sites.map((n) => [`com.cloudflare.api.account.zone.${zone(n)}`, '*'])) }], 'account', ACCOUNT, name, groups);
    expect(grants(0, 1, 2, 3, 4, 5)[0].text).toBe('site0.example, site1.example, site2.example, site3.example, site4.example and site5.example');
    expect(changesOf(grants(0, 1, 2, 3, 4, 5), grants(0, 1, 2, 3, 4, 9))).toEqual({ gained: ['DNS Edit: site9.example', 'Zone Read: site9.example'], lost: ['DNS Edit: site5.example', 'Zone Read: site5.example'] });
    expect(changesOf(grants(0, 1), grants(0, 1, 2, 3))).toEqual({ gained: ['DNS Edit: site2.example and site3.example', 'Zone Read: site2.example and site3.example'], lost: [] });
    // Two domains without a known name are not the same one.
    expect(changesOf(grants(0, 98), grants(0, 99)).gained[0]).toContain(zone(99));
    expect(changesOf(grants(0, 98), grants(98, 0))).toEqual({ gained: [], lost: [] });
  });
  it('is recognised by its ends', () => {
    expect(recognise({ id: '', name: '', token_prefix: 'cfat', token_suffix: 'a1b2' })).toBe('cfat_\u2026a1b2');
    expect(recognise({ id: '', name: '' })).toBeUndefined();
  });
  it('gets advice only if there is something to say', () => {
    const t = (more: Partial<ApiToken>): ApiToken => ({ id: 't', name: 't', status: 'active', issued_on: '2026-01-01T00:00:00Z', last_used_on: '2026-11-30T00:00:00Z', expires_on: '2027-02-01T00:00:00Z', policies: [{ effect: 'allow', permission_groups: [{ id: '1', name: 'DNS Write' }] }], ...more });
    expect(adviceFor(t({}), NOW)).toBeNull();
    expect(adviceFor(t({ last_used_on: '2026-02-01T00:00:00Z' }), NOW)).toMatch(/last used 9mo ago/);
    expect(adviceFor(t({ last_used_on: null }), NOW)).toMatch(/never used/);
    expect(adviceFor(t({ expires_on: null }), NOW)).toMatch(/never ends/);
    expect(adviceFor(t({ expires_on: null, condition: { request_ip: { in: ['192.0.2.1/32'] } } }), NOW)).toBeNull();
    expect(adviceFor(t({ expires_on: null, policies: [{ effect: 'allow', permission_groups: [{ id: '1', name: 'DNS Read' }] }] }), NOW)).toBeNull();
    expect(adviceFor(t({ status: 'disabled', last_used_on: null }), NOW)).toBeNull();
  });
});

it('offers a token of an account nothing that belongs to a person', () => expect(ACCOUNT_GROUPS.some((g) => g.scopes!.includes('com.cloudflare.api.user'))).toBe(false));
