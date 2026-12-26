import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Row } from '../../src/renderer/src/lib/resource';

const request = vi.fn();
vi.stubGlobal('window', { slopflare: { request } });
const { addressesOf, answers, configBody, configMoved, daysLeft, endpointsOf, gatewayTodos, loggedOf, loggingBody, officeProblem, placeBody, reviewBody, reviewOf, scoreOf } = await import('../../src/renderer/src/lib/zt-gateway');
const { detailOf, factsOf, keyOf, loadLog, logFields, logFilter, notByPolicy, personIn, resultOf, startFrom, subjectOf, together } = await import('../../src/renderer/src/lib/zt-logs');
const { loadDetails, loadExtra, loadHits, loadPolicy, wasBlocked } = await import('../../src/renderer/src/lib/zt-figures');
const { rangeOf } = await import('../../src/renderer/src/lib/ranges');
const { problems } = await import('../mock/graphql.mjs');
afterEach(() => request.mockReset());

describe('settings of Gateway', () => {
  const now = { block_page: { enabled: true, name: 'Acme', logo_path: '', read_only: false, source_account: null, version: 3 }, antivirus: { enabled_download_phase: true, notification_settings: { enabled: true, msg: null } }, tls_decrypt: null, max_ttl_secs: 60 };
  it('are sent as whole groups, without what Cloudflare fills in', () => {
    expect(configBody(now, { block_page: { header_text: 'No' } })).toEqual({ settings: { block_page: { enabled: true, name: 'Acme', logo_path: '', header_text: 'No' } } });
    expect(configBody(now, { antivirus: { fail_closed: true } })).toEqual({ settings: { antivirus: { enabled_download_phase: true, notification_settings: { enabled: true }, fail_closed: true } } });
    expect(configBody(now, { tls_decrypt: { enabled: true }, max_ttl_secs: null })).toEqual({ settings: { tls_decrypt: { enabled: true }, max_ttl_secs: null } });
  });
  it('are compared only where they change', () => {
    const later = { ...now, max_ttl_secs: 300, block_page: { ...now.block_page, version: 4 } };
    expect([configMoved(now, later, ['block_page']), configMoved(now, later, ['max_ttl_secs']), configMoved(now, { ...later, antivirus: { notification_settings: { enabled: true }, enabled_download_phase: true } }, ['antivirus'])]).toEqual([false, true, false]);
  });
  it('write all that is said about logs, also what does not change', () => {
    const logging = { redact_pii: true, settings_by_rule_type: { dns: { log_all: true, log_blocks: false }, http: { log_all: false, log_blocks: true } } };
    expect((['dns', 'http', 'l4'] as const).map((k) => loggedOf(logging, k))).toEqual(['all', 'blocks', 'none']);
    expect(loggingBody(logging, { kind: 'l4', logged: 'blocks' })).toEqual({ redact_pii: true, settings_by_rule_type: { dns: { log_all: true, log_blocks: false }, http: { log_all: false, log_blocks: true }, l4: { log_all: false, log_blocks: true } } });
    expect(loggingBody(logging, { hide: false }).redact_pii).toBe(false);
  });
});

describe('DNS locations', () => {
  const place = { id: 'a', name: 'Office', doh_subdomain: 'abc', ip: '2001:db8::1', ipv4_destination: '192.0.2.1', ipv4_destination_backup: null, client_default: true, ecs_support: true, created_at: 'x', networks: [{ network: '203.0.113.1/32', id: 'n' }], endpoints: { doh: { enabled: true, networks: null, require_token: false }, dot: { enabled: false, networks: [{ network: '192.0.2.0/24', id: 'm' }] }, ipv4: { enabled: true }, ipv6: { enabled: false } }, max_ttl: { mode: 'inherit' as const, ttl_secs: null } };
  it('say what to enter in a router', () => expect(addressesOf(place)).toEqual({ ipv4: ['192.0.2.1'], ipv6: ['2001:db8::1'], dot: ['abc.cloudflare-gateway.com'], doh: ['https://abc.cloudflare-gateway.com/dns-query'] }));
  it('are sent back as a whole, because PUT replaces them', () => {
    expect(placeBody(place, { name: 'New' })).toEqual({ client_default: true, ecs_support: true, endpoints: { doh: { enabled: true, networks: [], require_token: false }, dot: { enabled: false, networks: [{ network: '192.0.2.0/24' }] }, ipv4: { enabled: true }, ipv6: { enabled: false, networks: [] } }, max_ttl: { mode: 'inherit' }, name: 'New', networks: [{ network: '203.0.113.1/32' }] });
    expect(placeBody({ ...place, max_ttl: { mode: 'override', ttl_secs: 300 } }, { networks: [] })).toMatchObject({ networks: [], max_ttl: { mode: 'override', ttl_secs: 300 } });
    expect(place.networks[0]).toHaveProperty('id');
  });
  it('answer on all addresses until they say something else', () => { expect([answers(place, 'dot'), answers({ id: 'b', name: 'b' }, 'dot')]).toEqual([false, true]); expect(endpointsOf({ id: 'b', name: 'b', endpoints: null }).ipv6.enabled).toBe(true); });
  it('are known by public addresses only', () => {
    expect(['203.0.113.7', '203.0.113.0/24', '203.0.113.7/32'].map(officeProblem)).toEqual([null, null, null]);
    for (const [wrong, part] of [['192.168.1.1', 'inside a network'], ['172.20.0.1', 'inside a network'], ['203.0.0.0/16', 'too large'], ['2001:db8::1', 'not a public'], ['office', 'not a public'], ['203.0.113.300', 'not a public']]) expect(officeProblem(wrong), wrong).toContain(part);
  });
});

describe('what is worth a look', () => {
  const policy = (extra: Row) => ({ id: 'p', name: 'P', action: 'block', enabled: true, filters: ['dns'], traffic: 'any(security_categories[*] in {117})', ...extra }) as never;
  const titles = (input: Parameters<typeof gatewayTodos>[0]) => gatewayTodos(input).map((t) => t.title);
  it('is nothing while all is well, or nothing is known', () => { expect(titles({})).toEqual([]); expect(titles({ policies: [policy({})], config: { tls_decrypt: { enabled: true } }, device: { gateway_proxy_enabled: true }, logging: { settings_by_rule_type: { dns: { log_all: true } } } })).toEqual([]); });
  it('begins with what cuts people off', () => {
    const list = gatewayTodos({ stopped: true, policies: [policy({ name: 'Everything', traffic: '' }), policy({ id: 'w', filters: ['http'], traffic: 'host == "a"' })], config: { tls_decrypt: { enabled: false } }, device: { gateway_proxy_enabled: false }, logging: {} });
    expect(list.map((t) => t.level)).toEqual(['bad', 'bad', 'warn', 'warn', 'warn']);
    expect(list.map((t) => t.title)).toEqual(['All devices are disconnected', 'Everything', 'A web policy sees almost nothing', 'Devices send only DNS lookups to Gateway', 'Nothing is written down']);
  });
  it('names a certificate that ends, and missing protection', () => {
    const certificate = (days: number) => ({ id: 'c', in_use: true, expires_on: new Date(Date.now() + days * 86_400_000 + 60_000).toISOString() });
    expect(titles({ config: { tls_decrypt: { enabled: true } }, certificates: [certificate(12)] })).toEqual(['The certificate for the inspection ends in 12 days']);
    expect(titles({ config: { tls_decrypt: { enabled: true } }, certificates: [certificate(-2)] })).toEqual(['The certificate for the inspection has ended']);
    expect(titles({ config: {}, certificates: [certificate(12)] })).toEqual([]);
    expect(titles({ policies: [] })).toEqual(['Nothing keeps people from dangerous websites']);
    expect(titles({ policies: [policy({ enabled: false })] })).toHaveLength(1);
    expect(daysLeft({ id: 'c' })).toBeNaN();
  });
});

describe('decisions about apps', () => {
  const now = { approved_apps: [1, 2], in_review_apps: [3], unapproved_apps: null };
  it('move an app from one list to another, and keep all others', () => {
    expect(reviewBody(now, 1, 'unapproved')).toEqual({ approved_apps: [2], in_review_apps: [3], unapproved_apps: [1] });
    expect(reviewBody(now, 3, 'unreviewed')).toEqual({ approved_apps: [1, 2], in_review_apps: [], unapproved_apps: [] });
    expect(reviewBody({}, 9, 'approved')).toEqual({ approved_apps: [9], in_review_apps: [], unapproved_apps: [] });
    expect([reviewOf(now, 1), reviewOf(now, 3), reviewOf(now, 9), reviewOf(undefined, 9)]).toEqual(['approved', 'in_review', 'unreviewed', 'unreviewed']);
  });
  it('have a score only where Cloudflare has one', () => expect([scoreOf(4.25), scoreOf(-1), scoreOf(undefined)]).toEqual(['4.3', '\u2013', '\u2013']));
});

describe('the logs', () => {
  const answer = (rows: Row[]) => request.mockResolvedValue({ ok: true, status: 200, ms: 1, errors: [], result: { data: { viewer: { accounts: [{ rows }] } } } });
  const asked = () => request.mock.calls.at(-1)![0].body as { query: string; variables: Row };
  it('are searched by Cloudflare, with every filter that is offered', async () => {
    answer([]);
    const options = { policies: [['p', 'P']], places: [['l', 'L']], countries: [['LK', 'Sri Lanka']] } as { policies: [string, string][]; places: [string, string][]; countries: [string, string][] };
    for (const kind of ['dns', 'http', 'l4'] as const) for (const field of logFields(kind, options)) for (const op of field.ops ?? (['is', 'not'] as const)) for (const value of field.options?.map(([v]) => v) ?? ['12']) {
      await loadLog('acc', kind, rangeOf('24h'), [{ field: field.id, op, value }, { field: 'policy', op: 'is', value: 'p' }]);
      const { query, variables } = asked();
      expect(problems(query, variables), `${kind} ${field.id} ${op}`).toEqual([]);
      expect(query).not.toContain(value === '12' ? '"12"' : `"${value}"`);
    }
  });
  it('go on after the last entry, also when many have the same time', async () => {
    answer([]);
    for (const [kind, key] of [['dns', 'queryId'], ['http', 'requestId'], ['l4', 'sessionId']] as const) {
      await loadLog('acc', kind, rangeOf('24h'), [{ field: 'policy', op: 'is', value: 'p' }], { datetime: '2026-12-20T00:00:00Z', [key]: 'last' });
      const { query, variables } = asked();
      expect(problems(query, variables)).toEqual([]);
      expect(query).toContain(`{ OR: [{ datetime_lt: $at }, { datetime: $at, ${key}_lt: $after }] }`);
      expect(variables).toMatchObject({ at: '2026-12-20T00:00:00Z', after: 'last' });
    }
  });
  it('say what a new policy cannot change', () => {
    expect(notByPolicy('dns', { resolverDecision: 'blockedAlwaysCategory', blocked: 1, policyId: '' })).toContain('None of your policies');
    expect(notByPolicy('dns', { resolverDecision: 'allowedOnNoLocation', blocked: 0 })).toContain('no location');
    expect(notByPolicy('http', { action: 'block', ruleId: 'r', blockedFileReason: 'avScan' })).toContain('a file in it');
    expect([notByPolicy('http', { action: 'block', ruleId: 'r', blockedFileReason: 'none' }), notByPolicy('dns', { resolverDecision: 'allowedOnNoPolicyMatch', blocked: 0 })]).toEqual([undefined, undefined]);
  });
  it('put values beside the question, not into it', () => {
    expect(logFilter('dns', [{ field: 'domain', op: 'has', value: '50%_x"' }, { field: 'result', op: 'is', value: 'blocked' }, { field: 'later', op: 'is', value: 'x' }])).toEqual({ text: ['{ queryName_like: $f0 }', '{ blocked: 1, overridden: 0 }'], types: ['$f0: string!'], values: { f0: '%50\\%\\_x"%' } });
    expect(logFilter('l4', [{ field: 'port', op: 'not', value: '22' }])).toEqual({ text: ['{ destinationPort_neq: $f0 }'], types: ['$f0: uint16!'], values: { f0: 22 } });
  });
  it('leave out filters that have nothing to choose, and the policy of its own page', () => {
    const none = { policies: [], places: [], countries: [] };
    expect(logFields('dns', none).map((f) => f.id)).not.toContain('place');
    expect(logFields('dns', { ...none, policies: [['p', 'P']] }, 'p').map((f) => f.id)).not.toContain('policy');
  });
  it('show an entry once, although pages overlap', () => {
    const a = { datetime: '1', queryId: 'a' }, b = { datetime: '1', queryId: 'b' };
    expect(together('dns', [[a, b], [b, { datetime: '0', queryId: 'b' }]])).toHaveLength(3);
    expect(keyOf('http', { datetime: '1', requestId: 'x' })).toBe('1 x');
  });
  it('say in words what happened', () => {
    expect(resultOf('dns', { resolverDecision: 'blockedByCategory', blocked: 1 })).toMatchObject({ status: 'blocked', label: 'Blocked', why: expect.stringContaining('kind that a policy blocks') });
    expect(resultOf('dns', { resolverDecision: 'later', blocked: 1 }).label).toBe('Blocked');
    expect(resultOf('http', { action: 'block', blockedFileReason: 'avScan', blockedFileName: 'a.zip' }).why).toBe('The file a.zip was found to hold a virus.');
    expect([resultOf('http', { action: 'off' }).label, resultOf('l4', { action: 'allow', blockedFileReason: 'none' }), resultOf('http', { action: 'forward' }).label]).toEqual(['Not inspected', { status: 'success', label: 'Allowed', why: undefined }, 'Hand to a Worker']);
    expect([personIn({ email: 'REDACTED' }), personIn({ email: 'non_identity@a.example' }), personIn({}), personIn({ email: 'a@example.com' })]).toEqual(['Hidden', 'Nobody signed in', 'Not known', 'a@example.com']);
    expect([subjectOf('l4', { destinationIp: '10.0.0.1', destinationPort: 22 }), detailOf('http', { httpMethod: 'GET', url: 'https://a.example/b?c=1' }), detailOf('l4', { transport: 'tcp', sni: 'a.example', destinationIp: '10.0.0.1', destinationPort: 443 })]).toEqual(['10.0.0.1:22', 'GET /b?c=1', 'TCP, 10.0.0.1:443']);
  });
  it('have facts without empty ones', () => {
    const same = (id: string) => `#${id}`, known = { category: same, app: same, place: same, profile: same, network: same };
    const facts = factsOf('dns', { queryName: 'a.example', queryCategoryIds: [1, 1, 2], resolvedIps: ['192.0.2.1'], responseCode: 3, sourceIp: 'REDACTED', sourceCountryCode: 'LK', location: 'l', customResolverAddress: '' }, known);
    expect(facts).toEqual([['What', [['Domain', 'a.example', true], ['Answer', '192.0.2.1', true], ['Response', 'The domain does not exist'], ['Kinds', '#1, #2']]], ['From', [['DNS location', '#l'], ['Public IP address', 'Hidden', true], ['Country', 'Sri Lanka']]]]);
    expect(factsOf('http', { url: 'https://a.example', untrustedCertificateAction: 'none' }, known)[0][1]).toEqual([['Address', 'https://a.example', true]]);
  });
  it('begin a policy about an entry', () => {
    expect(startFrom('dns', { queryName: 'a.example.' })).toEqual([{ field: 'domain', op: 'is', values: ['a.example'] }]);
    expect(startFrom('l4', { sni: '', destinationIp: '10.0.0.1', destinationPort: 22 })).toHaveLength(2);
  });
});

describe('figures', () => {
  it('are asked for as Cloudflare names them', async () => {
    request.mockResolvedValue({ ok: true, status: 200, ms: 1, errors: [], result: { data: { viewer: { accounts: [] } } } });
    for (const kind of ['dns', 'http', 'l4'] as const) for (const id of ['24h', '30d'] as const) {
      const range = rangeOf(id);
      await loadDetails('acc', range, kind);
      await loadPolicy('acc', range, kind, 'p');
      await loadExtra('acc', range, kind);
    }
    for (const [{ body }] of request.mock.calls) expect(problems(body.query, body.variables)).toEqual([]);
    expect(request.mock.calls).toHaveLength(16);
  });
  it('count policies of the resolver too, and compare a period with one that was counted in the same way', async () => {
    const data = (rows: Row) => request.mockResolvedValue({ ok: true, status: 200, ms: 1, errors: [], result: { data: { viewer: { accounts: [rows] } } } }), body = () => request.mock.calls.at(-1)![0].body as { query: string; variables: Row };
    data({ dns: [{ count: 2, dimensions: { id: 'a' } }], resolver: [{ count: 5, dimensions: { id: 'r' } }], web: [], network: [] });
    expect(await loadHits('acc', rangeOf('7d'))).toEqual({ a: 2, r: 5 });
    expect(problems(body().query, body().variables)).toEqual([]);
    expect(body().query).toContain('id: resolverPolicyId');
    data({});
    await loadDetails('acc', rangeOf('7d'), 'dns');
    const shape = (name: string) => new RegExp(`\\b${name}: (\\w+)\\(limit: 50, filter: \\{[^}]*\\}[^)]*\\) (\\{.*\\})`).exec(body().query)?.slice(1);
    expect(shape('now')).toEqual(shape('before'));
    // The kind of a domain is only a reason where a kind was blocked.
    expect(body().query).toMatch(/gatewayResolverByCategoryAdaptiveGroups\([^)]*resolverDecision_in: \[3, 6\]/);
  });
  it('know what was blocked', () => expect([{ resolverDecision: 3 }, { resolverDecision: 10 }, { action: 'block' }, { action: 'allow' }, { action: '' }].map(wasBlocked)).toEqual([true, false, true, false, false]));
});
