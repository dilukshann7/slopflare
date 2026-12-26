import { describe, expect, it, vi } from 'vitest';
import * as a from '../../src/renderer/src/lib/access-apps';
import { byLogin, crowdOf, freeBody, idle, seated, type Person } from '../../src/renderer/src/lib/access-figures';
import { logQuery, moreFacts, ofPerson, reasons } from '../../src/renderer/src/lib/access-log';
import { rangeOf } from '../../src/renderer/src/lib/ranges';
import type { Row } from '../../src/renderer/src/lib/resource';
import { dnsBlocked, todos } from '../../src/renderer/src/lib/zero-trust';
import { SEEDS } from '../mock/seeds.mjs';

vi.hoisted(() => vi.stubGlobal('window', {}));
const app = (more: Row = {}): a.App => ({ id: '1', name: 'Admin', type: 'self_hosted', domain: 'a.example.com', policies: [{ id: 'p2', precedence: 2, decision: 'allow' }, { id: 'p1', precedence: 1, decision: 'allow' }], ...more });
const all = { everyone: {} };

describe('a change of an application', () => {
  it('sends everything else back as it was, for every application of the mock', () => {
    for (const row of SEEDS['access/apps'] as unknown as a.App[]) {
      if (a.isClosed(row)) { expect(() => a.appBody(row, { name: 'x' })).toThrow('another service'); continue; }
      const body = a.appBody(row, { name: 'New name' });
      expect(body).toEqual({ ...Object.fromEntries(a.KEEP.filter((k) => row[k] !== undefined && row[k] !== null).map((k) => [k, row[k]])), name: 'New name' });
      expect(body).not.toHaveProperty('policies');
      expect(Object.keys(body).filter((k) => ['id', 'aud', 'created_at', 'updated_at'].includes(k))).toEqual([]);
    }
  });
  it('knows what is lost otherwise: any property that Cloudflare documents', () => {
    const full = app(Object.fromEntries(a.KEEP.filter((k) => !['name', 'type', 'domain'].includes(k)).map((k) => [k, { kept: k }])));
    delete full.scim_config;
    expect(Object.keys(a.appBody(full, {})).sort()).toEqual(a.KEEP.filter((k) => k !== 'scim_config').sort());
  });
  it('sends policies only when they were changed, and takes values away with null', () => {
    expect(a.appBody(app(), {})).toEqual({ name: 'Admin', type: 'self_hosted', domain: 'a.example.com' });
    expect(a.appBody(app(), { policies: a.links(['p2', 'p1']) }).policies).toEqual([{ id: 'p2', precedence: 1 }, { id: 'p1', precedence: 2 }]);
    expect(a.appBody(app({ logo_url: 'https://example.com/x.png' }), { logo_url: null })).not.toHaveProperty('logo_url');
    expect(() => a.appBody({ id: '1' } as a.App, {})).toThrow('what kind');
  });
  it('does not touch what it was given', () => {
    const row = app({ tags: ['a'], destinations: [{ type: 'public', uri: 'a.example.com' }] }), before = JSON.stringify(row), body = a.appBody(row, {});
    body.tags.push('b');
    expect(JSON.stringify(row)).toBe(before);
  });
  it('knows policies that belong to one application, and the order that counts', () => {
    expect([a.hasOwn(app()), a.hasOwn(app({ policies: [{ id: 'x', reusable: false }] })), a.hasOwn(app({ type: 'infrastructure', policies: [] }))]).toEqual([false, true, true]);
    expect(a.inOrder(app()).map((p) => p.id)).toEqual(['p1', 'p2']);
    expect(a.moved(['a', 'b', 'c'], 2, 0)).toEqual(['c', 'a', 'b']);
    expect(a.sameOrder(app(), app({ policies: [...app().policies!].reverse() }))).toBe(true);
    expect(a.countsInOrder([{ id: '1', decision: 'allow', precedence: 1 }, { id: '2', decision: 'bypass', precedence: 2 }])).toBe(false);
  });
});

describe('addresses', () => {
  const overrides = [{ path_pattern: '/webhook', behavior: 'bypass' }], b = { type: 'private', cidr: '10.0.0.0/8' };
  it('change without losing public paths or other addresses', () => {
    const row = app({ destinations: [b, { type: 'public', uri: 'a.example.com', overrides }], self_hosted_domains: ['a.example.com'] }), places = a.placesOf(row);
    const body = a.appBody(row, a.withPlaces(row, [places[0], a.toPlace({ kind: 'public', address: 'https://c.example.com/', port: '', protocol: '' }, places[1])]));
    expect(body).toMatchObject({ domain: 'c.example.com', destinations: [b, { type: 'public', uri: 'c.example.com', overrides }] });
    expect(body).not.toHaveProperty('self_hosted_domains');
  });
  it('keep the main address while it is still there', () => {
    const row = app({ destinations: [{ type: 'public', uri: 'z.example.com' }, { type: 'public', uri: 'a.example.com' }] });
    expect(a.withPlaces(row, row.destinations!)).toEqual({ destinations: row.destinations });
    expect(a.withPlaces(row, [row.destinations![0]])).toEqual({ destinations: [row.destinations![0]], domain: 'z.example.com' });
    expect(a.withPlaces(row, [b])).toEqual({ destinations: [b], domain: null });
    expect(() => a.withPlaces(row, [])).toThrow('at least one');
  });
  it('come from older fields too', () => {
    expect(a.placesOf(app({ self_hosted_domains: ['x.example.com', 'a.example.com'] })).map((p) => p.uri)).toEqual(['x.example.com', 'a.example.com']);
    expect(a.placesOf(app())).toEqual([{ type: 'public', uri: 'a.example.com' }]);
  });
  it('are checked', () => {
    for (const good of ['wiki.example.com', 'https://wiki.example.com/admin/', '*.example.com', 'app-*.example.com/a*/b', 'büro.example.com']) expect(a.addressProblem(good), good).toBeNull();
    for (const bad of ['', 'localhost', 'wiki.example.com:8080', 'wiki.example.com/?a=1', 'wiki.example.com/#x', 'a*b*c.example.com', 'wiki example.com', '10.0.4.0/24', '10.0.4.12']) expect(a.addressProblem(bad), bad).toBeTruthy();
    expect(a.addressProblem('ssh.example.com/x', { paths: false })).toBeTruthy();
    expect(['', '443', '8000-8099'].map(a.portProblem)).toEqual([null, null, null]);
    for (const bad of ['0', '70000', '90-80', '80, 443']) expect(a.portProblem(bad), bad).toBeTruthy();
  });
  it('in a private network are ranges or names', () => {
    const d = (address: string, port = '', protocol = ''): a.Draft => ({ kind: 'private', address, port, protocol });
    expect(a.toPlace(d('10.0.4.12', '443', 'tcp'))).toEqual({ type: 'private', cidr: '10.0.4.12/32', port_range: '443', l4_protocol: 'tcp' });
    expect(a.toPlace(d('wiki.internal.example.com'), { type: 'private', cidr: '10.0.0.0/8', vnet_id: 'v' })).toEqual({ type: 'private', hostname: 'wiki.internal.example.com', vnet_id: 'v' });
    expect(a.toDraft({ type: 'private', cidr: '10.0.4.0/24' })).toEqual(d('10.0.4.0/24'));
    // As a hostname, a mistyped address would be saved and protect nothing.
    for (const bad of ['10.0.4.0/99', '10.0.4.256', '10.0.4', '10.0.4.9:443', 'db:443', 'wiki.internal.example.com:443', 'fd00::1::2', 'https://wiki.example.com', '']) expect(a.placeProblem(d(bad), app()), bad).toBeTruthy();
    for (const good of ['10.0.4.12', '10.0.4.0/24', 'fd00::1', 'fd00::/8', 'wiki', 'wiki.internal.example.com']) expect(a.placeProblem(d(good), app()), good).toBeNull();
    expect(a.placeProblem(d('10.0.4.9:443'), app())).toMatch(/port/);
  });
});

describe('calls from other websites', () => {
  it('say who answers the browser', () => {
    expect([a.corsMode(app()), a.corsMode(app({ cors_headers: {} })), a.corsMode(app({ options_preflight_bypass: true })), a.corsMode(app({ cors_headers: { allowed_origins: ['https://example.com'] } }))]).toEqual(['block', 'block', 'pass', 'answer']);
  });
  it('come back as they were', () => {
    for (const cors of [{ allowed_origins: ['https://example.com'], allow_credentials: true }, { allow_all_origins: true, allowed_methods: ['GET'], max_age: 60 }, { allowed_origins: ['https://a.example.com'], allow_all_methods: true, allow_all_headers: true, max_age: -1 }]) { expect(a.corsProblem(a.toCors(cors))).toBeNull(); expect(a.corsBody(a.toCors(cors))).toEqual(cors); }
  });
  it('refuse what browsers would not do', () => {
    expect(a.corsProblem(a.toCors({ allow_all_origins: true, allow_credentials: true }))).toMatch(/cookies/);
    expect(a.corsProblem(a.toCors({}))).toMatch(/at least one/);
    expect(a.corsProblem(a.toCors({ allowed_origins: ['https://a.example.com/path'] }))).toMatch(/not the start/);
    expect(a.corsProblem({ ...a.toCors({ allow_all_origins: true }), age: '90000' })).toMatch(/86400/);
  });
});

describe('a new application', () => {
  const draft = (more: Partial<a.NewApp>): a.NewApp => ({ ...a.NEW_APP, name: ' Wiki ', ...more });
  it.each([
    [{ kind: 'public', address: 'https://wiki.example.com/admin/', policies: ['p1', 'p2'] }, { type: 'self_hosted', name: 'Wiki', domain: 'wiki.example.com/admin', destinations: [{ type: 'public', uri: 'wiki.example.com/admin' }], app_launcher_visible: true, session_duration: '24h', policies: [{ id: 'p1', precedence: 1 }, { id: 'p2', precedence: 2 }] }],
    [{ kind: 'private', address: '10.0.4.12', port: '443' }, { type: 'self_hosted', name: 'Wiki', destinations: [{ type: 'private', cidr: '10.0.4.12/32', port_range: '443' }], allow_authenticate_via_warp: true, app_launcher_visible: true, session_duration: '24h' }],
    [{ kind: 'saml', entity: 'https://time.example.net', consumer: 'https://time.example.net/acs' }, { type: 'saas', name: 'Wiki', app_launcher_visible: true, saas_app: { auth_type: 'saml', sp_entity_id: 'https://time.example.net', consumer_service_url: 'https://time.example.net/acs', name_id_format: 'email' } }],
    [{ kind: 'oidc', redirects: 'https://time.example.net/cb' }, { type: 'saas', name: 'Wiki', app_launcher_visible: false, saas_app: { auth_type: 'oidc', redirect_uris: ['https://time.example.net/cb'], grant_types: ['authorization_code'], scopes: ['openid', 'email', 'profile', 'groups'] } }],
    [{ kind: 'browser', address: 'rdp.example.com', protocol: 'rdp', targets: ['windows-1'] }, { type: 'rdp', name: 'Wiki', domain: 'rdp.example.com', destinations: [{ type: 'public', uri: 'rdp.example.com' }], app_launcher_visible: true, session_duration: '24h', target_criteria: [{ port: 3389, protocol: 'RDP', include: { target_attributes: { hostname: ['windows-1'] } } }] }],
    [{ kind: 'bookmark', address: 'https://menu.example.com' }, { type: 'bookmark', name: 'Wiki', domain: 'https://menu.example.com', app_launcher_visible: true }],
  ] as [Partial<a.NewApp>, Row][])('is written as Cloudflare documents it: %j', (more, body) => {
    expect(a.newProblem(draft(more))).toBeNull();
    expect(a.newAppBody(draft(more))).toEqual(body);
  });
  it('for servers has a policy of its own', () => {
    const d = draft({ kind: 'infrastructure', targets: ['db'], users: 'ubuntu\nroot' });
    expect(a.newProblem(d)).toBeNull();
    expect(a.newAppBody(d, { include: [{ email: { email: 'ana@example.com' } }], exclude: [], require: [] })).toEqual({ type: 'infrastructure', name: 'Wiki', session_duration: '24h', target_criteria: [{ port: 22, protocol: 'SSH', include: { target_attributes: { hostname: ['db'] } } }], policies: [{ name: 'Allowed people', decision: 'allow', include: [{ email: { email: 'ana@example.com' } }], exclude: [], require: [], connection_rules: { ssh: { usernames: ['ubuntu', 'root'] } } }] });
  });
  it('is refused with a reason', () => {
    for (const bad of [{ name: ' ' }, { kind: 'public', address: '' }, { kind: 'saml', entity: 'x', consumer: 'http://x' }, { kind: 'oidc', redirects: 'x' }, { kind: 'infrastructure', targets: ['db'] }, { kind: 'browser', address: 'a.example.com/x' }, { kind: 'browser', address: 'a.example.com', protocol: 'rdp' }, { kind: 'bookmark', address: 'x' }] as Partial<a.NewApp>[]) expect(a.newProblem(draft(bad)), JSON.stringify(bad)).toBeTruthy();
  });
  it('tells the other service what it needs', () => {
    expect(a.saasValues(app({ saas_app: { auth_type: 'oidc', client_id: 'abc' } }), 'acme.cloudflareaccess.com').slice(0, 2)).toEqual([['Client ID', 'abc'], ['Configuration address', 'https://acme.cloudflareaccess.com/cdn-cgi/access/sso/oidc/abc/.well-known/openid-configuration']]);
    expect(a.saasValues(app({ saas_app: { auth_type: 'saml', sso_endpoint: 'https://x/sso', public_key: 'k' } })).map(([label]) => label)).toEqual(['Sign-in address (SSO endpoint)', 'Metadata for upload', 'Certificate']);
  });
});

it('marks applications in the list that need a look', () => {
  const p = (decision: string, include: Row[] = [all]) => ({ type: 'self_hosted', policies: [{ decision, include }] });
  expect([p('allow'), p('bypass'), p('allow', [{ email: { email: 'a@example.com' } }]), { type: 'self_hosted', policies: [] }, { type: 'bookmark', policies: [] }].map(a.opensTo)).toEqual(['Anybody can sign in', 'Open without sign-in', undefined, 'Nobody can open it', undefined]);
});

describe('seats', () => {
  const now = Date.parse('2026-12-20T00:00:00Z'), person = (id: string, more: Row): Person => ({ id, seat_uid: `s-${id}`, ...more });
  const people = [person('a', { access_seat: true, last_successful_login: '2026-12-19T00:00:00Z' }), person('b', { gateway_seat: true, last_successful_login: '2026-06-01T00:00:00Z' }), person('c', { access_seat: true, gateway_seat: true, last_successful_login: null, created_at: '2026-01-01T00:00:00Z' }), person('d', { access_seat: false, gateway_seat: false })];
  it('count once for Access and Gateway, and find who did not come for long', () => {
    expect(seated(people).map((p) => p.id)).toEqual(['a', 'b', 'c']);
    expect(idle(seated(people), 30, now).map((p) => p.id)).toEqual(['c', 'b']);
    expect(idle(seated(people), 200, now).map((p) => p.id)).toEqual(['c', 'b']);
    expect(idle([person('new', { last_successful_login: null, created_at: '2026-12-18T00:00:00Z' })], 30, now)).toEqual([]);
  });
  it('are not called unused while the person has a device, because Gateway counts without a sign-in', () => {
    const laptop = person('e', { gateway_seat: true, active_device_count: 1, last_successful_login: '2026-06-01T00:00:00Z' });
    expect(idle([laptop, people[1]], 30, now).map((p) => p.id)).toEqual(['b']);
    expect(byLogin([laptop, people[2]]).map((p) => p.id)).toEqual(['c', 'e']);
    expect(todos({ names: {}, people: [laptop] }, now)).toEqual([]);
  });
  it('are only free when both are off', () => expect(freeBody([people[1]])).toEqual([{ seat_uid: 's-b', access_seat: false, gateway_seat: false }]));
});

it('counts every application of a policy, also those that were not listed', () => {
  expect(a.usedBy({ apps: [{ id: '1', name: 'A' }], cross_account: [{ account_tag: 'x', app_count: 2 }] }, 130)).toMatchObject({ here: 130, elsewhere: 2 });
  expect(a.usedBy({})).toEqual({ apps: [], here: 0, elsewhere: 0 });
});

it('counts different people, once for each point and once in all', () => {
  const range = rangeOf('24h', Date.parse('2026-12-20T12:30:00Z')), slot = (i: number) => new Date(range.points[i]).toISOString(), g = (i: number, userUuid: string) => ({ count: 3, dimensions: { slot: slot(i), userUuid } });
  const found = crowdOf(range, [g(0, 'a'), g(0, 'b'), g(1, 'a'), g(2, '')])!;
  expect([found.all, ...found.course.slice(0, 3)]).toEqual([2, 2, 1, 0]);
  expect(crowdOf(range, Array(10_000).fill(g(0, 'a')))).toBeNull();
});

describe('the log', () => {
  it('asks Cloudflare to search', () => {
    expect(logQuery({ filters: [{ field: 'app', op: 'is', value: 'x' }, { field: 'result', op: 'is', value: 'false' }, { field: 'country', op: 'not', value: 'DE' }, { field: 'kind', op: 'is', value: 'person' }], words: 'ana', since: 's', until: 'u' }, 2)).toEqual({ direction: 'desc', since: 's', until: 'u', page: 2, per_page: 100, email: 'ana', emailOp: 'contains', app_uid: 'x', allowed: 'false', country_code: 'DE', country_codeOp: 'neq', non_identity: false });
  });
  it('asks for one person by the whole address, and shows nobody else', () => {
    expect(logQuery({ filters: [], words: '', person: 'anna@example.com', since: 's' }, 1)).toMatchObject({ email: 'anna@example.com', emailOp: 'eq' });
    const rows = [{ user_email: 'Anna@example.com' }, { user_email: 'joanna@example.com' }, {}] as Parameters<typeof ofPerson>[0];
    expect(ofPerson(rows, 'anna@example.com')).toEqual([rows[0]]);
    expect(ofPerson(rows)).toEqual(rows);
  });
  it('shows what else Cloudflare says, and why somebody was refused', () => {
    expect(moreFacts({ ray_id: 'r', app_type: 'ssh', purpose_justification_response: 'Ticket 12', empty: '', isolation_required: true })).toEqual([['Kind of application', 'SSH in the browser'], ['Reason that was given', 'Ticket 12'], ['Isolated browser', 'Yes']]);
    const why = Object.fromEntries(reasons({ isSuccessfulLogin: 0, approvingPolicyId: '', hasWarpEnabled: 1, hasGatewayEnabled: 0, hasExistingJWT: 0, mtlsStatus: 'NONE', mtlsCommonName: '', country: 'BR', deviceId: '', serviceTokenId: '' }, () => undefined));
    expect(why).toMatchObject({ 'Decided by': 'No policy matched, or one blocked it', 'Cloudflare client on the device': 'On, but not part of your organization', 'Client certificate': 'None was shown', Country: 'Brazil' });
  });
});

describe('what is worth a look', () => {
  const now = Date.parse('2026-12-20T00:00:00Z');
  it('names the worst first and leaves out what is fine', () => {
    const list = todos({ names: {}, apps: [app({ name: 'Closed', policies: [] }), app({ name: 'Fine', policies: [{ decision: 'allow', include: [{ email: { email: 'a@example.com' } }] }] }), app({ name: 'Open', policies: [{ decision: 'bypass', include: [all] }] }), app({ name: 'Link', type: 'bookmark', policies: [] })], tokens: [{ name: 'Soon', expires_at: '2026-12-30T00:00:00Z' }, { name: 'Later', expires_at: '2027-12-30T00:00:00Z' }, { name: 'Off', enabled: false, expires_at: '2026-12-30T00:00:00Z' }, { name: 'Leaked', enabled: false, leak_reported_at: '2026-12-01T00:00:00Z' }], people: [{ id: 'a', access_seat: true, last_successful_login: '2026-01-01T00:00:00Z' }] }, now);
    expect(list.map((t) => `${t.level} ${t.title}`)).toEqual(['bad Open is public', 'bad The secret of Leaked was found in public', 'warn Nobody can open Closed', 'warn The service token Soon ends in 10d', 'warn One person with a seat has not signed in for 90 days']);
  });
  it('says which applications it could not check, and never that all is fine', () => {
    const [one, two] = ['A', 'B'].map((name) => app({ id: name, name, policies: [{ decision: 'bypass', include: [{ group: { id: 'g' } }] }] }));
    expect(todos({ names: { groups: null }, apps: [one] }, now)).toMatchObject([{ level: 'warn', title: 'It is not known who can open A', to: ['access', 'apps', 'A', 'policies'] }]);
    expect(todos({ names: { groups: [] }, apps: [one, two] }, now)).toMatchObject([{ title: 'It is not known who can open 2 applications', to: ['access', 'apps'] }]);
    expect(todos({ names: {}, apps: null }, now)).toMatchObject([{ title: 'Your applications could not be checked' }]);
  });
  it('says nothing about lists that were not loaded', () => expect(todos({ names: {} }, now)).toEqual([]));
  it('knows which DNS decisions keep something out', () => expect([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10].filter((resolverDecision) => dnsBlocked({ count: 1, dimensions: { slot: '', resolverDecision } }))).toEqual([2, 3, 6, 9]));
});
