import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { crawlerOf, CRAWLERS, findRule, forbids, matches, readBlocks, readsOf, RULE, rulesFor, saidTo, signalsOf, stepFor, violations, type Robots } from '../../src/renderer/src/lib/crawlers';
import type { Rule } from '../../src/renderer/src/lib/rules';
import { actionText, actionTone, cachedAs, cacheName, refusedBy, servedBy, sourceName, statusName, tlsName } from '../../src/renderer/src/lib/zone-names';
import { certificateOf, issuesOf, type Known } from '../../src/renderer/src/lib/zone-health';

type Query = typeof import('../../src/renderer/src/lib/zone-query');
type Events = typeof import('../../src/renderer/src/lib/zone-events');
type Answer = { ok: boolean; status: number; errors: { message: string }[]; result?: unknown };
let q: Query, events: Events;
const ask = vi.fn<(req: { body: { query: string; variables: Record<string, unknown> } }) => Promise<Answer>>();
beforeAll(async () => {
  (globalThis as { window?: unknown }).window = { slopflare: { request: ask } };
  [q, events] = await Promise.all([import('../../src/renderer/src/lib/zone-query'), import('../../src/renderer/src/lib/zone-events')]);
});
afterEach(() => { ask.mockReset(); q.forget(); });

const DAY = 86_400;
const limits = (days: number, back: number, more = {}) => ({ enabled: true, maxDuration: days * DAY, notOlderThan: back * DAY, maxPageSize: 10_000, ...more });

describe('periods', () => {
  it('are those that the plan answers', () => {
    expect(q.periodsFor(undefined)).toEqual(['1h', '24h', '3d', '7d', '30d']);
    expect(q.periodsFor(limits(3, 31))).toEqual(['1h', '24h', '3d']);
    expect(q.periodsFor(limits(30, 7))).toEqual(['1h', '24h', '3d', '7d']);
    expect(q.periodsFor({ ...limits(30, 31), enabled: false })).toEqual(['24h']);
    expect(q.periodsFor(limits(30, 31), limits(365, 365))).toEqual(['1h', '24h', '3d', '7d', '30d', '90d', '1y']);
    expect(q.periodsFor(limits(30, 31), limits(365, 365, { maxPageSize: 100 }))).not.toContain('1y');
  });
  it('fall back to a shorter one, and are compared only with what is still there', () => {
    expect([q.nearest('1y', ['24h', '7d']), q.nearest('1h', ['24h', '7d']), q.nearest('3d', ['1h', '3d'])]).toEqual(['7d', '24h', '3d']);
    expect([q.canCompare(limits(30, 31), '7d'), q.canCompare(limits(30, 31), '30d'), q.canCompare(undefined, '24h')]).toEqual([true, false, false]);
  });
  it('know which fields a plan has, and trust nothing that they cannot read', () => {
    const some = limits(30, 31, { availableFields: ['count', 'dimensions_datetimeHour', 'dimensions_clientIP'] });
    expect([q.hasField(some, 'clientIP'), q.hasField(some, 'clientRefererHost')]).toEqual([true, false]);
    for (const unknown of [undefined, limits(30, 31), limits(30, 31, { availableFields: [] }), limits(30, 31, { availableFields: ['something else'] })]) expect(q.hasField(unknown, 'clientRefererHost')).toBe(true);
  });
});

describe('filters', () => {
  it('become variables, so that no text can change the question', () => {
    const { text, variables, types } = q.filterText(q.TRAFFIC, [{ field: 'path', op: 'has', value: '50%_"}' }, { field: 'status', op: 'over', value: '499' }, { field: 'source', op: 'is', value: 'firewallCustom' }, { field: 'nothing', op: 'is', value: 'x' }]);
    expect(text).toBe(', AND: [{ clientRequestPath_like: $f0 }, { edgeResponseStatus_gt: $f1 }, { securitySource_in: $f2 }]');
    expect(variables).toEqual({ f0: '%50\\%\\_"}%', f1: 499, f2: ['firewallCustom', 'firewall_custom', 'firewallcustom'] });
    expect(types).toEqual({ f0: 'string!', f1: 'uint16!', f2: '[string!]!' });
    expect(q.filterText(q.TRAFFIC, []).text).toBe('');
  });
  it.each([['managed_challenge', ['managed_challenge', 'managedChallenge', 'managedchallenge']], ['l7ddos', ['l7ddos']], ['block', ['block']]])('ask for "%s" in every spelling', (code, all) => expect(q.spellings(code)).toEqual(all));
  it('offer only what a dataset and a plan have, and name what a click has set', () => {
    const ids = (...args: Parameters<Query['fieldsFor']>) => q.fieldsFor(...args).map((f) => f.id);
    expect(ids(q.EVENTS, undefined, {})).toEqual(expect.arrayContaining(['ray', 'rule', 'ip']));
    expect(ids(q.EVENTS, undefined, {})).not.toContain('cache');
    expect(ids(q.TRAFFIC, limits(1, 1, { availableFields: ['dimensions_datetimeHour', 'dimensions_clientIP'] }), {})).toEqual(['ip']);
    expect(q.fieldsFor(q.TRAFFIC, undefined, {}, [{ field: 'attack', op: 'is', value: 'attack' }]).at(-1)).toMatchObject({ id: 'attack', label: 'Attack check' });
  });
  it.each([['9F1c2a3b4d5e6f70', '9f1c2a3b4d5e6f70'], [' 9f1c2a3b4d5e6f70-CMB ', '9f1c2a3b4d5e6f70'], ['9f1c', null], ['', null]])('read the Ray ID "%s"', (typed, id) => expect(q.rayOf(typed)).toBe(id));
  it('become a rule, and say what a rule cannot check', () => {
    const { groups, left } = q.ruleFrom([{ field: 'path', op: 'has', value: '/wp-' }, { field: 'query', op: 'is', value: '?a=1' }, { field: 'network', op: 'not', value: '64500' }, { field: 'referrer', op: 'is', value: 'example.org' }, { field: 'cache', op: 'is', value: 'miss' }, { field: 'status', op: 'over', value: '499' }]);
    expect(groups).toEqual([[{ field: 'http.request.uri.path', op: 'contains', values: ['/wp-'] }, { field: 'http.request.uri.query', op: 'eq', values: ['a=1'] }, { field: 'ip.src.asnum', op: 'ne', values: ['64500'] }, { field: 'http.referer', op: 'contains', values: ['example.org'] }]]);
    expect(left.map((f) => f.field)).toEqual(['cache', 'status']);
    expect(q.ruleFrom([{ field: 'cache', op: 'is', value: 'miss' }]).groups).toBeNull();
  });
});

describe('several questions in one', () => {
  const good = (zone: object): Answer => ({ ok: true, status: 200, errors: [], result: { data: { viewer: { zones: [zone] } } } }), bad = (message: string, status = 200): Answer => ({ ok: status === 200, status, errors: [{ message }], result: { data: null } });
  const parts = { a: 'one(filter: { x: $since })', b: 'two(filter: { y: $f0 })', c: false as const }, variables = { since: 'S', until: 'U', f0: 'F' }, types = { f0: 'string!' };
  const gather = () => q.gather<{ a: number[]; b: number[]; c: number[] }>('z', 'ZoneTest', parts, variables, types);
  it('declares exactly what it uses', async () => {
    ask.mockResolvedValue(good({ a: [1], b: [2] }));
    expect(await gather()).toEqual({ a: [1], b: [2], c: null });
    const { query, variables: sent } = ask.mock.lastCall![0].body;
    expect(query).toContain('query ZoneTest($zone: string!, $since: Time!, $f0: string!)');
    expect(sent).toEqual({ zone: 'z', since: 'S', f0: 'F' });
  });
  it('keeps the rest if the plan refuses one', async () => {
    ask.mockImplementation(async ({ body }) => (body.query.includes('two') ? bad("zone 'z' does not have access to the path") : good({ a: [1] })));
    expect(await gather()).toEqual({ a: [1], b: null, c: null });
    expect(ask.mock.calls.slice(1).map(([r]) => Object.keys(r.body.variables))).toEqual([['zone', 'since'], ['zone', 'f0']]);
    // The filter could be the reason, and the next one may work.
    await gather();
    expect(ask).toHaveBeenCalledTimes(6);
  });
  it.each(['rate limiter budget depleted, try again after 5 minutes', 'cannot request data older than 2678400s', 'not authorized for that zone'])('does not ask again after "%s"', async (message) => {
    ask.mockResolvedValue(bad(message));
    await expect(gather()).rejects.toThrow(message);
    expect(ask).toHaveBeenCalledOnce();
  });
  it('does not take a problem of the moment for a limit of the plan', async () => {
    ask.mockImplementation(async ({ body }) => (body.query.includes('one(') && body.query.includes('two(') ? bad('too many nodes') : body.query.includes('two') ? bad('bad gateway', 502) : good({ a: [1] })));
    await expect(gather()).rejects.toThrow('bad gateway');
  });
  it('says why if everything is refused', async () => {
    ask.mockResolvedValue(bad('unknown field "x"'));
    await expect(gather()).rejects.toThrow('unknown field "x"');
  });
});

describe('names', () => {
  it.each([['managed_challenge', 'hit', 'stopped'], ['block', 'none', 'stopped'], ['log', 'miss', 'server'], ['unknown', 'revalidated', 'server'], ['', 'hit', 'cloudflare'], ['skip', 'none', 'cloudflare'], ['managed_challenge_bypassed', 'dynamic', 'server']])('says who answered %s with %s', (action, cache, who) => expect(servedBy(action, cache)).toBe(who));
  it('counts a confirmed copy as a request to the server, but as data from the cache', () => expect([cachedAs('revalidated', 'requests'), cachedAs('revalidated', 'data'), cachedAs('hit', 'requests'), cachedAs('', 'data')]).toEqual(['server', 'cache', 'cache', 'made']));
  it('reads codes, also those that are new', () => {
    expect([sourceName('rateLimit'), sourceName('newThing'), actionText('managedChallenge'), actionText('managed_challenge_interactive_solved'), actionTone('force_connection_close'), cacheName(''), statusName(0), statusName(522), statusName(299), tlsName('TLSv1'), tlsName('none')]).toEqual(['Rate limits', 'New thing', 'Managed challenge', 'Challenge passed', 'block', 'Made by Cloudflare', 'No answer', '522 Connection timed out', '299', 'TLS 1.0', 'Not encrypted']);
  });
  it('knows whom a stricter TLS version refuses', () => {
    const groups = [{ id: 'TLSv1.3', requests: 90 }, { id: 'TLSv1.2', requests: 5 }, { id: 'TLSv1', requests: 5 }, { id: 'none', requests: 900 }];
    expect([refusedBy('1.2', groups), refusedBy('1.3', groups), refusedBy('1.0', groups), refusedBy('1.2', [])]).toEqual([5, 10, 0, null]);
  });
});

describe('security events', () => {
  const event = (n: number, second = n) => ({ rayName: `r${n}`, ruleId: 'x', source: 's', action: 'block', matchIndex: 0, datetime: `2026-12-26T10:00:${String(59 - second).padStart(2, '0')}Z` }) as import('../../src/renderer/src/lib/zone-events').SecurityEvent;
  it('go on where the last page ended, and count nothing twice', () => {
    const first = [event(1), event(2), event(3)];
    expect(events.nextUntil(first, 3)).toBe(first[2].datetime);
    expect(events.nextUntil(first, 4)).toBeUndefined();
    expect(events.joined([first, [event(3), event(4)]]).map((e) => e.rayName)).toEqual(['r1', 'r2', 'r3', 'r4']);
    // Two equal events on one page are two events.
    expect(events.joined([[event(1), event(1)]])).toHaveLength(2);
  });
  it('do not stand still in a second with too many of them', () => expect(events.nextUntil([event(1, 9), event(2, 9)], 2)).toBe('2026-12-26T10:00:49Z'));
  it('name their rule', () => {
    expect(events.ruleOf({ ruleId: 'a', description: 'Theirs' }, { a: 'Mine' })).toBe('Mine');
    expect(events.ruleOf({ ruleId: 'b', description: ' Theirs ' }, { a: 'Mine' })).toBe('Theirs');
    expect(events.ruleOf({ ruleId: 'b', rulesetId: 'm' }, { m: 'Managed' })).toBe('Managed');
    expect([events.unnamed(''), events.unnamed('bot_fight_mode'), events.unnamed('a448aae292d7cbb43a5179a7e98a94d6')]).toEqual(['No rule', 'Bot fight mode', 'Rule a448aae2']);
  });
  it('are counted for the ruleset if a rule runs one', () => {
    expect(events.counted({ id: 'r', action: 'execute', action_parameters: { id: 'set' } })).toEqual({ field: 'rulesetId', id: 'set' });
    expect(events.matchFilter({ id: 'r', action: 'block' })).toEqual({ field: 'rule', op: 'is', value: 'r' });
  });
});

describe('what needs attention', () => {
  const now = Date.parse('2026-12-26T10:00:00Z'), zone = { name: 'example.com', status: 'active', paused: false }, pack = (type: string, days: number, status = 'active', hosts = ['example.com']) => ({ type, status, hosts, certificates: [{ expires_on: new Date(now + days * DAY * 1000).toISOString() }, { expires_on: new Date(now + (days + 5) * DAY * 1000).toISOString() }] });
  const ids = (more: Partial<Known>) => issuesOf({ zone, ssl: 'strict', certificates: [pack('universal', 60)], ...more }, now).map((i) => i.id);
  it('is nothing for a healthy domain, and for one that is not set up yet', () => {
    expect(ids({ requests: 1e6, serverErrors: 0.004, insights: [{ value: 'low', count: 9 }, { value: 'critical', count: 0 }] })).toEqual([]);
    expect(ids({ zone: { ...zone, status: 'pending' }, ssl: 'off' })).toEqual([]);
  });
  it('puts what is broken first', () => expect(ids({ development: 'on', level: 'under_attack', zone: { ...zone, paused: true }, requests: 500, serverErrors: 0.2, ssl: 'flexible' })).toEqual(['paused', 'errors', 'ssl', 'attack', 'development']));
  it('does not call one failed request of three a problem', () => expect(ids({ requests: 3, serverErrors: 0.33 })).toEqual([]));
  it('watches the certificate that lasts longest', () => {
    expect(ids({ certificates: [pack('universal', 3), pack('advanced', 50)] })).toEqual([]);
    expect(ids({ certificates: [pack('universal', 3)] })).toEqual(['certificate']);
    expect(ids({ certificates: [pack('universal', 20)] })).toEqual([]);
    expect(ids({ certificates: [pack('sni_custom', 20)] })).toEqual(['certificate']);
    expect(ids({ certificates: [] })).toEqual(['certificate']);
    expect(ids({ certificates: [pack('advanced', 60, 'active', ['shop.example.com'])] })).toEqual([]);
    expect(ids({ certificates: undefined })).toEqual([]);
    expect(certificateOf([pack('universal', 60), pack('sni_custom', 90)], 'example.com')).toMatchObject({ byHand: true });
  });
});

describe('AI crawlers', () => {
  const by = (id: string) => CRAWLERS.find((c) => c.id === id)!;
  it('are known by their user agent', () => {
    expect(crawlerOf('Mozilla/5.0 (compatible; GPTBot/1.3; +https://openai.com/gptbot)')?.operator).toBe('OpenAI');
    expect(crawlerOf('Claude-SearchBot/1.0')?.name).toBe('Claude-SearchBot');
    expect(crawlerOf('mozilla (compatible; BingBot/2.0)')?.name).toBe('BingBot');
    expect(crawlerOf('Mozilla/5.0 Firefox/146.0')).toBeUndefined();
  });

  const robots: Robots = { status: 200, userAgents: { '*': { allow: ['/account/help'], disallow: ['/account/', '/*.pdf$', ''], contentSignals: { search: 'yes', 'ai-train': 'no' } }, gptbot: { allow: [], disallow: ['/'] }, ClaudeBot: { allow: [], disallow: [''] } } };
  it.each([['/a', '/a/b', true], ['/a', '/b/a', false], ['/*.pdf$', '/x/y.pdf', true], ['/*.pdf$', '/x/y.pdf?z', false], ['/a.b', '/aXb', false], ['*', '/x', true]])('read the pattern %s for %s', (pattern, path, yes) => expect(matches(pattern, path)).toBe(yes));
  it('follow their own part of robots.txt, or the one for everybody', () => {
    expect(rulesFor(robots, by('GPTBot'))?.disallow).toEqual(['/']);
    expect([saidTo(robots, by('GPTBot')), saidTo(robots, by('CCBot')), saidTo(robots, by('ClaudeBot')), saidTo(undefined, by('CCBot')), saidTo({ status: 404, userAgents: {} }, by('CCBot'))]).toEqual(['closed', 'partly', 'open', 'unknown', 'unknown']);
    const all = rulesFor(robots, by('CCBot'));
    expect([forbids(all, '/account/x'), forbids(all, '/account/help/1'), forbids(all, '/file.pdf'), forbids(all, '/'), forbids(rulesFor(robots, by('GPTBot')), '/robots.txt')]).toEqual(['/account/', null, '/*.pdf$', null, null]);
    expect([signalsOf(robots), signalsOf({ userAgents: {} })]).toEqual(['Yes to search, no to training', null]);
  });
  it('are one crawler, whatever version they send', () => {
    const group = (agent: string, count: number, path = '/a') => ({ count, dimensions: { agent, path, host: 'example.com' } });
    expect(readsOf([group('GPTBot/1.2', 3), group('GPTBot/1.3', 4), group('Firefox', 9), group('CCBot/2.0', 1)]).map((r) => [r.crawler.id, r.count])).toEqual([['GPTBot', 7], ['CCBot', 1]]);
  });
  it('are only accused if the file of that hostname is known', () => {
    const read = (id: string, path: string, host = 'example.com', count = 5) => ({ crawler: by(id), path, host, count });
    expect(violations([read('GPTBot', '/a'), read('CCBot', '/account/1', 'example.com', 9), read('ClaudeBot', '/account/1'), read('GPTBot', '/a', 'shop.example.com')], { 'example.com': robots }).map((v) => [v.crawler.id, v.line, v.count])).toEqual([['CCBot', '/account/', 9], ['GPTBot', '/', 5]]);
  });

  const rule = (expression: string, more = {}): Rule => ({ id: 'r', version: '3', description: RULE, action: 'block', enabled: true, expression, action_parameters: { response: { status_code: 402, content: 'Pay', content_type: 'text/plain' } }, last_updated: 'x', ...more });
  const GPT = '(http.user_agent contains "GPTBot")', CC = '(http.user_agent contains "CCBot")', PATH = '(http.user_agent contains "Bytespider" and not starts_with(http.request.uri.path, "/blog"))';
  it('are blocked in one rule, whose other parts stay as they are', () => {
    expect(stepFor(undefined, by('GPTBot'), 'block')).toEqual({ kind: 'add', rule: { action: 'block', description: RULE, enabled: true, expression: GPT } });
    expect(stepFor(rule(`${GPT} or ${PATH}`), by('CCBot'), 'block')).toEqual({ kind: 'change', id: 'r', rule: { action: 'block', description: RULE, enabled: true, expression: `${GPT} or ${PATH} or ${CC}`, action_parameters: { response: { status_code: 402, content: 'Pay', content_type: 'text/plain' } } } });
    expect(stepFor(rule(`${GPT} or ${CC}`), by('GPTBot'), 'allow')).toMatchObject({ kind: 'change', rule: { expression: CC } });
    expect(stepFor(rule(GPT), by('GPTBot'), 'allow')).toEqual({ kind: 'delete', id: 'r' });
    expect([stepFor(rule(GPT), by('GPTBot'), 'block'), stepFor(rule(GPT), by('CCBot'), 'allow')]).toEqual([{ kind: 'none' }, { kind: 'none' }]);
  });
  it('are left alone if somebody changed the rule by hand', () => {
    expect(readBlocks(rule(`${GPT} or ${PATH}`)).of(by('Bytespider'))).toBe('partly');
    expect(() => stepFor(rule(PATH), by('Bytespider'), 'allow')).toThrow('conditions of its own for Bytespider');
    expect(() => stepFor(rule('any(cf.bot_management.detection_ids[*] in {1})'), by('GPTBot'), 'block')).toThrow('cannot read');
    expect(() => stepFor(rule(GPT, { action: 'log' }), by('GPTBot'), 'allow')).toThrow('cannot read');
    expect(readBlocks(rule(GPT, { enabled: false }))).toMatchObject({ locked: 'off' });
    expect(findRule({ rules: [rule(GPT, { description: 'Mine' })] })).toBeUndefined();
  });
});
