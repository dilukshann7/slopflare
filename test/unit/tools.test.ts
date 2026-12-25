import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CloudflareClient } from '../../src/main/client';
import { country } from '../../src/renderer/src/lib/format';
import type { Row } from '../../src/renderer/src/lib/resource';
import { cutNote, MOST_SCANS, ownReport, readScan, readSearch, scanErrors, scanProgress, scanQuery, scanTarget } from '../../src/renderer/src/lib/scan';
import { allowance, changeSchedule, duration, failureText, gradeMetric, gradeScore, history, isRunning, METRICS, metricText, newest, pageAddress, pointNames, regionsFor, samePage, type SpeedTest } from '../../src/renderer/src/lib/speed';
import { canChange, countRules, EMPTY, onlyHits, outcome, readTrace, traceBody, zoneOf, type Step, type TraceForm, type TraceNode } from '../../src/renderer/src/lib/trace';
import { startMock, TOKEN } from '../mock/server.mjs';

describe('speed tests', () => {
  const at = Date.parse('2026-12-01T10:00:00Z');
  const test = (extra: Partial<SpeedTest> = {}): SpeedTest => ({ id: 'a', url: 'example.com', date: '2026-12-01T09:59:00Z', ...extra });

  it.each([
    ['example.com', 'example.com'], ['https://example.com/', 'example.com'], ['http://www.example.com/a b'.replace(' ', '%20'), 'www.example.com/a%20b'], ['EXAMPLE.com/Pricing?x=1#top', 'example.com/Pricing?x=1'], ['shop.example.com:8443/', 'shop.example.com:8443'],
  ])('writes %s as Cloudflare names pages', (typed, url) => expect(pageAddress(typed, 'example.com')).toEqual({ url }));
  it.each(['', '  ', 'badexample.com', 'example.com.evil.net', 'ftp://example.com', 'https://user:pw@example.com', 'two words', 'https://'])('refuses "%s"', (typed) => expect(pageAddress(typed, 'example.com')).toHaveProperty('problem'));

  it('offers only the regions of the plan', () => {
    const a = { label: 'Iowa, USA', value: 'us-central1' }, b = { label: 'Paris, France', value: 'europe-west9' };
    expect(regionsFor({ quota: { plan: 'free' }, regions: [a, b], regionsPerPlan: { free: [a], pro: [a, b] } })).toEqual([a]);
    expect(regionsFor({ regions: [a, b] })).toEqual([a, b]);
    expect(regionsFor({})).toEqual([]);
  });
  it('reads the allowance with and without the extra level', () => {
    expect(allowance({ quota: { plan: 'PRO', quotasPerPlan: { value: { pro: 50 } }, scheduleQuotasPerPlan: { pro: 5 } } })).toEqual({ tests: 50, schedules: 5 });
    expect(allowance({})).toEqual({ tests: undefined, schedules: undefined });
  });
  it('knows a running test, and gives up on one that never ends', () => {
    expect(isRunning(test({ desktopReport: { state: 'COMPLETE' }, mobileReport: { state: 'RUNNING' } }), at)).toBe(true);
    expect(isRunning(test(), at)).toBe(true);
    expect(isRunning(test({ desktopReport: { state: 'COMPLETE' }, mobileReport: { state: 'FAILED' } }), at)).toBe(false);
    expect(isRunning(test({ date: '2026-12-01T08:00:00Z', desktopReport: { state: 'RUNNING' } }), at)).toBe(false);
    expect(isRunning(undefined, at)).toBe(false);
  });
  it('finds the newest test in any order', () => expect(newest({ url: 'x', tests: [test({ id: 'old', date: '2026-01-01T00:00:00Z' }), test({ id: 'new' })] })?.id).toBe('new'));
  it('grades like Lighthouse, stricter for a computer', () => {
    expect([49, 50, 89, 90].map(gradeScore)).toEqual(['poor', 'fair', 'fair', 'good']);
    const lcp = METRICS.find((m) => m.id === 'lcp')!, tti = METRICS.find((m) => m.id === 'tti')!;
    expect([gradeMetric(lcp, 'desktop', 2000), gradeMetric(lcp, 'mobile', 2000), gradeMetric(lcp, 'mobile', 4001)]).toEqual(['fair', 'good', 'poor']);
    expect(gradeMetric(tti, 'desktop', 2000)).toBeUndefined();
  });
  it('writes values with their unit', () => {
    expect([duration(240.4), duration(1840), duration(12_300)]).toEqual(['240 ms', '1.8 s', '12 s']);
    expect([metricText('cls', 0), metricText('cls', 0.004), metricText('cls', 0.13), metricText('lcp', null)]).toEqual(['0.00', '0.004', '0.13', '–']);
  });
  it('explains failures that it does not know', () => expect([failureText({ error: { code: 'DNS_FAILURE' } }), failureText({ error: { code: 'NEW' } })]).toEqual(['The name of the page was not found in DNS.', 'The test could not be finished.']));
  it('draws only tests with both values, from old to new', () => {
    const both = (date: string, d: number, m: number) => test({ date, desktopReport: { lcp: d }, mobileReport: { lcp: m } });
    expect(history([both('2026-12-03T00:00:00Z', 3, 33), test(), both('2026-12-02T00:00:00Z', 0, 22)], 'lcp').map((p) => p.desktop)).toEqual([0, 3]);
  });
  it('names every point of the chart differently', () => {
    const names = pointNames(['2026-12-01T10:00:10Z', '2026-12-01T10:00:40Z', '2026-12-02T10:00:00Z']);
    expect(new Set(names).size).toBe(3);
    expect(pointNames(['2026-12-01T12:00:00Z', '2026-12-02T12:00:00Z'])).toEqual(['Dec 1', 'Dec 2']);
  });
  it('takes the start page with and without a slash as the same', () => expect([samePage('example.com/', 'example.com'), samePage('example.com/a', 'example.com')]).toEqual([true, false]));
  it('knows the pages of a domain with special characters in both forms', () => {
    for (const zone of ['münchen.de', 'xn--mnchen-3ya.de']) {
      expect(pageAddress('münchen.de', zone)).toEqual({ url: 'xn--mnchen-3ya.de' });
      expect(pageAddress('https://www.münchen.de/x', zone)).toEqual({ url: 'www.xn--mnchen-3ya.de/x' });
      expect(pageAddress('xn--mnchen-3ya.de', zone)).toEqual({ url: 'xn--mnchen-3ya.de' });
      expect(pageAddress('munchen.de', zone)).toEqual({ problem: `Only pages of ${zone} can be tested here.` });
    }
    expect([samePage('münchen.de/x', 'xn--mnchen-3ya.de/x'), samePage('münchen.de', 'munchen.de')]).toEqual([true, false]);
  });

  describe('changing a schedule', () => {
    /** Cloudflare's side: at most one schedule, and frequencies that it refuses. */
    const run = async (old: 'WEEKLY' | 'DAILY' | '', next: 'WEEKLY' | 'DAILY' | '', refused: string[]) => {
      let now: string = old, gone = false;
      const error = await changeSchedule(old, next, {
        stop: async () => { now = ''; },
        start: async (frequency) => { if (now || refused.includes(frequency)) throw new Error('Not on this plan'); now = frequency; },
        onGone: () => { gone = true; },
      }).then(() => undefined, (e: Error) => e.message);
      return { now, gone, error };
    };
    it('replaces, sets and stops it', async () => {
      expect(await run('WEEKLY', 'DAILY', [])).toEqual({ now: 'DAILY', gone: false, error: undefined });
      expect(await run('', 'DAILY', [])).toMatchObject({ now: 'DAILY', error: undefined });
      expect(await run('WEEKLY', '', [])).toMatchObject({ now: '', gone: false, error: undefined });
    });
    it('sets the old one again if the new one is refused', async () => {
      expect(await run('WEEKLY', 'DAILY', ['DAILY'])).toEqual({ now: 'WEEKLY', gone: false, error: 'The new schedule was refused, so the old one stays. Not on this plan' });
      expect(await run('', 'DAILY', ['DAILY'])).toEqual({ now: '', gone: false, error: 'Not on this plan' });
    });
    it('says when there is none left', async () => {
      expect(await run('WEEKLY', 'DAILY', ['DAILY', 'WEEKLY'])).toEqual({ now: '', gone: true, error: 'The old schedule was removed, but the new one could not be set. Not on this plan' });
    });
  });
});

describe('trace', () => {
  const form = (extra: Partial<TraceForm>): TraceForm => ({ ...EMPTY, url: 'example.com/login', ...extra });
  const body = (extra: Partial<TraceForm>) => (traceBody(form(extra)) as { body: Row }).body;

  it('does not reach the server unless asked', () => {
    expect(body({})).toEqual({ url: 'https://example.com/login', method: 'GET', skip_response: true });
    expect(body({ send: true }).skip_response).toBe(false);
  });
  it('sends what was filled in, and nothing else', () => {
    expect(body({ method: 'POST', country: 'DE', bot: '7', skipChallenge: true, body: 'a=1', headers: 'User-Agent: curl/8\nX-Time: 10:30', cookies: 'a=b=c' })).toEqual({
      url: 'https://example.com/login', method: 'POST', skip_response: true, headers: { 'User-Agent': 'curl/8', 'X-Time': '10:30' }, cookies: { a: 'b=c' }, context: { geoloc: { iso_code: 'DE' }, bot_score: 7, skip_challenge: true }, body: { plain_text: 'a=1' },
    });
    expect(body({ method: 'GET', body: 'left over' }).body).toBeUndefined();
  });
  it.each([{ url: '' }, { url: 'ftp://x.example' }, { url: 'a b' }, { headers: 'no colon' }, { headers: ': x' }, { headers: 'A: 1\na: 2' }, { headers: 'bad name: 1' }, { cookies: 'x' }, { bot: '0' }, { bot: '100' }, { bot: '4.5' }])('refuses %j', (extra) => expect(traceBody(form(extra))).toHaveProperty('problem'));
  it('finds the closest domain', () => {
    const zones = [{ name: 'example.com' }, { name: 'shop.example.com' }];
    expect(zoneOf('https://a.shop.example.com/x', zones)?.name).toBe('shop.example.com');
    expect(zoneOf('https://notexample.com', zones)).toBeUndefined();
    expect(zoneOf('nothing', zones)).toBeUndefined();
  });
  it('finds a domain with special characters, whichever way it is written', () => {
    for (const name of ['münchen.de', 'xn--mnchen-3ya.de']) for (const url of ['https://münchen.de/login', 'https://shop.xn--mnchen-3ya.de']) expect(zoneOf(url, [{ name: 'example.com' }, { name }])?.name).toBe(name);
    expect(zoneOf('https://a.shop.münchen.de', [{ name: 'xn--mnchen-3ya.de' }, { name: 'shop.münchen.de' }])?.name).toBe('shop.münchen.de');
    expect(zoneOf('https://munchen.de', [{ name: 'münchen.de' }])).toBeUndefined();
  });
  it('asks before methods that can change something', () => expect(['GET', 'HEAD', 'OPTIONS', 'POST', 'DELETE'].filter(canChange)).toEqual(['POST', 'DELETE']));

  const rule = (action: string, matched: boolean, extra: Step = {}): Step => ({ type: 'rule', step_name: 'a'.repeat(32), action, matched, expression: 'true', description: `${action} rule`, ...extra });
  const flat = (nodes: TraceNode[]): TraceNode[] => nodes.flatMap((n) => [n, ...flat(n.steps)]);
  it('leads to the rules of the domain, but not for rules of the account', () => {
    const custom = (...kinds: string[]) => readTrace([{ step_name: 'http_request_firewall_custom', type: 'phase', trace: kinds.map((kind) => ({ type: 'ruleset', kind, name: 'default', trace: [rule('block', true)] })) }])[0];
    expect(custom('root', 'zone')).toMatchObject({ title: 'Custom rules', matched: false, hit: true, target: { to: { zone: ['security', 'waf'] } } });
    expect(custom('root').target).toBeUndefined();
    expect(custom('root').steps[0]).toMatchObject({ title: 'Rules of the account', origin: undefined, target: undefined });
    expect(custom('root').steps[0].steps[0]).toMatchObject({ title: 'block rule', action: 'Block', target: undefined });
  });
  it('uses the action if the kind of rules is not named', () => {
    const [set] = readTrace([{ type: 'ruleset', kind: 'zone', name: 'default', step_name: 'b'.repeat(32), trace: [rule('set_cache_settings', true)] }]);
    expect(set.title).toBe('Rules of this domain');
    expect(set.steps[0].target).toMatchObject({ label: 'Cache rules', to: { zone: ['rules', 'cache'] } });
  });
  it('shows steps that it does not know', () => {
    expect(readTrace([{ step_name: 'new_magic_step', type: 'magic', matched: true }, {}, { type: 'rule', step_name: 'c'.repeat(32) }]).map((n) => n.title)).toEqual(['New magic step', 'Step', 'Rule without a name']);
    expect(readTrace(null)).toEqual([]);
  });
  it('keeps only branches with a match, and counts rules', () => {
    const nodes = readTrace([{ step_name: 'http_ratelimit', trace: [rule('block', false)] }, { step_name: 'http_config_settings', trace: [rule('set_config', true), rule('set_config', false)] }]);
    expect(flat(onlyHits(nodes)).map((n) => n.title)).toEqual(['Settings by URL', 'set_config rule']);
    expect(countRules(nodes)).toEqual({ matched: 1, all: 3 });
  });
  it('tells what ends the request', () => {
    const end = (...steps: Step[]) => outcome(readTrace(steps), false);
    expect(end(rule('skip', true), rule('block', true))).toEqual({ kind: 'blocked', by: 'block rule' });
    expect(end(rule('block', false), rule('log', true))).toEqual({ kind: 'through' });
    expect(end({ step_name: 'x', trace: [rule('redirect', true)] }, rule('block', true)).kind).toBe('redirected');
    expect(end(rule('managed_challenge', true)).kind).toBe('challenged');
    expect(outcome(readTrace([rule('managed_challenge', true), rule('block', true)]), true).kind).toBe('blocked');
  });
  it('does not say that a request gets through if the status code says otherwise', () => {
    const end = (status: number | undefined, ...steps: Step[]) => outcome(readTrace(steps), false, status).kind;
    const page: Step = { step_name: 'page_rules', type: 'page_rules', matched: true, trace: [{ type: 'page_rule', matched: true }] };
    expect([301, 401, 403, 429].map((status) => end(status, page))).toEqual(Array(4).fill('unexplained'));
    expect([undefined, 200, 201, 404, 500].map((status) => end(status, page))).toEqual(Array(5).fill('through'));
    expect([end(403, rule('block', true)), end(301, { trace: [rule('redirect', true)] })]).toEqual(['blocked', 'redirected']);
  });
  it('shows the cache key under the name that Cloudflare gives the step', () => {
    // From the changelog of 2025-11-07.
    const key = { zone_id: '023', scheme: 'https', host: 'example.com', uri: '/images/hero.jpg' }, key_string = '023::::https://example.com/images/hero.jpg:::::';
    expect(readTrace([{ step_name: 'request', type: 'cache', matched: true, public_name: 'Cache Parameters', cache: { key, key_string } }])[0]).toMatchObject({ title: 'Cache Parameters', matched: true, cacheKey: key_string, cache: JSON.stringify(key, null, 2) });
    expect(readTrace([{ step_name: 'request', type: 'cache', cache: { ttl: 60 } as Step['cache'] }])[0]).toMatchObject({ title: 'Request', cacheKey: undefined, cache: '{\n  "ttl": 60\n}' });
    expect(readTrace([rule('block', true, { public_name: 'Custom rule' }), rule('log', true, { description: '', public_name: 'Custom rule' })]).map((n) => n.title)).toEqual(['block rule', 'Custom rule']);
    expect(readTrace([{ step_name: 'request', type: 'cache', cache: null }, rule('block', true)]).map((n) => [n.cacheKey, n.cache])).toEqual([[undefined, undefined], [undefined, undefined]]);
  });
});

describe('URL Scanner', () => {
  it.each([['example.com', 'https://example.com/'], [' http://example.com/a?b=1 ', 'http://example.com/a?b=1'], ['8.8.8.8', 'https://8.8.8.8/'], ['10.example.com', 'https://10.example.com/']])('scans %s', (typed, url) => expect(scanTarget(typed)).toEqual({ url, risky: false }));
  it.each(['', 'x y', 'localhost:3000', '192.168.1.1', '10.0.0.7', 'http://[::1]/', 'printer.local', 'https://user:pass@example.com', 'javascript:alert(1)', 'file:///c:/x'])('refuses "%s"', (typed) => expect(scanTarget(typed)).toHaveProperty('problem'));
  it.each(['https://example.com/?token=abc', 'https://example.com/reset-password/9f', 'https://example.com/x?code=1', 'https://example.com/#access_token=1', 'https://news.example.com/unsubscribe?u=4f1c&id=9a2', 'https://example.com/verify?u=abc', 'https://example.com/confirm', 'https://example.com/invite.php?u=1', 'https://example.com/?jwt=1', 'https://example.com/?access_key=1'])('warns about %s', (typed) => expect(scanTarget(typed)).toMatchObject({ risky: true }));
  it.each(['https://example.com/?page=2&author=x&design=1', 'https://example.com/verified', 'https://example.com/confirmation-of-payee'])('does not warn about %s', (typed) => expect(scanTarget(typed)).toMatchObject({ risky: false }));

  it.each([
    [{ mine: true, text: '', malicious: false }, 'apikey:me'],
    [{ mine: true, text: 'Example.com/path', malicious: true }, 'apikey:me AND page.domain:"example.com" AND verdicts.malicious:true'],
    [{ mine: false, text: 'https://example.com/a"b', malicious: false }, 'task.url:"https://example.com/a\\"b"'],
    [{ mine: false, text: 'page.asn:AS64500 OR hash:12', malicious: false }, '(page.asn:AS64500 OR hash:12)'],
    [{ mine: false, text: 'example.com:8443', malicious: false }, 'page.domain:"example.com:8443"'],
    [{ mine: false, text: ' ', malicious: false }, ''],
  ])('searches with %j', (search, q) => expect(scanQuery(search)).toBe(q));

  it('opens only reports at Cloudflare', () => {
    expect(ownReport('https://radar.cloudflare.com/scan/1')).toBeTruthy();
    for (const url of ['https://radar.cloudflare.com.evil.example/scan', 'https://evilcloudflare.com/', 'http://radar.cloudflare.com/', 'javascript:1', undefined]) expect(ownReport(url)).toBeUndefined();
  });
  it('says when a list of scans may be cut, and which ones it shows', () => {
    const scans = (n: number, time = (i: number) => new Date(Date.UTC(2026, 0, 1) - i * 1000).toISOString()) => Array.from({ length: n }, (_, i) => ({ id: String(i), url: '', time: time(i) }));
    expect(cutNote(scans(MOST_SCANS - 1))).toBeUndefined();
    expect(cutNote(scans(MOST_SCANS))).toBe('Only the newest 100 are shown. Search for a domain to find others.');
    for (const time of [(i: number) => new Date(i * 1000).toISOString(), () => undefined as never]) expect(cutNote(scans(MOST_SCANS, time))).toBe('Only 100 are shown. Search for a domain to find others.');
  });
  it('survives a report with almost nothing in it', () => {
    expect(readScan({})).toMatchObject({ verdict: 'none', loaded: true, requests: [], domains: [], certificates: [], technologies: [], screens: ['desktop'] });
    expect(readSearch(null)).toEqual([]);
  });
  it('reads seconds and milliseconds of certificates', () => {
    const list = readScan({ lists: { certificates: [{ subjectName: 'a', validFrom: 1_760_000_000, validTo: 1_760_000_000_000 }] } }).certificates;
    expect(list[0]).toMatchObject({ from: 1_760_000_000_000, to: 1_760_000_000_000 });
  });
});

describe('answers of the mock server', () => {
  let mock: Awaited<ReturnType<typeof startMock>>, client: CloudflareClient, base: string;
  beforeAll(async () => {
    mock = await startMock();
    client = new CloudflareClient(() => TOKEN, mock.base);
    base = `/accounts/${mock.db.accounts[0].id}/urlscanner/v2`;
  });
  afterAll(() => mock.close());

  it('explains refusals of the scanner, which have no envelope', async () => {
    const res = await client.request({ method: 'POST', path: `${base}/scan`, body: { url: 'https://news.example.org/', visibility: 'Unlisted' } });
    expect([res.ok, res.status]).toEqual([false, 409]);
    expect(scanErrors(res)).toEqual([{ message: 'Scan request denied: hostname was recently scanned. Scan prevented. This hostname was scanned a few minutes ago.' }]);
  });
  it('keeps the message of an ordinary refusal', async () => {
    mock.db.tools = { scanner: 'refused' };
    const res = await client.request({ path: `${base}/search` });
    mock.db.tools = undefined;
    expect(scanErrors(res)).toEqual([{ code: 10_000, message: 'Authentication error' }]);
  });
  it('waits for a scan, reads it, and drops cookies', async () => {
    const made = (await client.request<Row>({ method: 'POST', path: `${base}/scan`, body: { url: 'https://example.com/', visibility: 'Unlisted' } })).result!;
    const first = await client.request({ path: `${base}/result/${made.uuid}` });
    expect(scanProgress(first)).toBe('InProgress');
    for (let i = 0; i < 2; i++) await client.request({ path: `${base}/result/${made.uuid}` });
    const scan = readScan((await client.request<Row>({ path: `${base}/result/${made.uuid}` })).result!);
    expect(scan).toMatchObject({ id: made.uuid, visibility: 'unlisted', verdict: 'clean', facts: { status: '200', network: 'EXAMPLE-NET (AS64500)' } });
    expect(scan.requests.length).toBe(16);
    expect(JSON.stringify(scan)).not.toContain('must-not-be-kept');
    expect(scanProgress(await client.request({ path: `${base}/result/unknown` }))).toBeUndefined();
    expect(country(scan.facts.place!)).toBe('Germany');
  });
});
