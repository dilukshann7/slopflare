import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createElement, isValidElement, type FunctionComponent, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { CloudflareClient } from '../../src/main/client';
import type { Filter } from '../../src/renderer/src/lib/filters';
import type { Row } from '../../src/renderer/src/lib/resource';
import { startMock, TOKEN } from '../mock/server.mjs';

/** Draws the figures of a domain without a window, with answers from the mock server, and uses their buttons and lists. */
const ui = vi.hoisted(() => {
  const controls: Record<string, never>[] = [];
  const watch = async (original: () => Promise<unknown>) => {
    const out = { ...(await original() as Record<string, (type: unknown, ...rest: never[]) => unknown>) };
    for (const name of ['jsx', 'jsxs', 'jsxDEV']) {
      const make = out[name];
      if (make) out[name] = (type, ...rest) => { if (type === 'button' || type === 'select') controls.push(rest[0]); return make(type, ...rest); };
    }
    return out;
  };
  return { ask: vi.fn(), go: vi.fn(), ok: vi.fn(), error: vi.fn(), controls, watch };
});
vi.mock('../../src/renderer/src/lib/route', () => ({ useRoute: () => ['zones'], go: ui.go }));
vi.mock('../../src/renderer/src/ui/toast', () => ({ toast: { ok: ui.ok, error: ui.error } }));
vi.mock('../../src/renderer/src/ui/kit', async (original) => ({ ...(await original<object>()), ask: ui.ask }));
vi.mock('react/jsx-runtime', ui.watch);
vi.mock('react/jsx-dev-runtime', ui.watch);

let mock: Awaited<ReturnType<typeof startMock>>;
let client: QueryClient;
let show: (part: string, zone?: number, filters?: Filter[], period?: string) => Promise<string>;
let forget: () => void;
const refused = vi.spyOn(console, 'error').mockImplementation(() => {});

beforeAll(async () => {
  mock = await startMock();
  const account = mock.db.accounts[0], cloudflare = new CloudflareClient(() => TOKEN, mock.base);
  Object.assign(globalThis, { localStorage: { getItem: () => null, setItem: () => {} }, window: { slopflare: { request: (req: Parameters<CloudflareClient['request']>[0]) => cloudflare.request(req) } } });
  // Alone and first: it is still being replaced while the pages below load side by side.
  await import('../../src/renderer/src/ui/kit');
  const [{ Analytics }, { Overview }, { Security }, { Caching }, { Ssl }, { AccountContext }, query] = await Promise.all([import('../../src/renderer/src/pages/zone-analytics'), import('../../src/renderer/src/pages/zone-overview'), import('../../src/renderer/src/pages/zone-security'), import('../../src/renderer/src/pages/zone-settings'), import('../../src/renderer/src/pages/zone-ssl'), import('../../src/renderer/src/lib/account'), import('../../src/renderer/src/lib/zone-query')]);
  forget = query.forget;
  const pages: Record<string, FunctionComponent<never>> = { analytics: Analytics as never, overview: Overview as never, security: Security as never, caching: Caching as never, ssl: Ssl as never };
  show = async (at, zone = 0, filters = [], period) => {
    const [page, part] = at.split('/'), id = mock.db.zones[zone].id;
    if (filters.length) client.setQueryData(['zone-filters', page === 'security' ? 'events' : 'traffic', id], filters);
    if (period) client.setQueryData(['zone-period'], period);
    const draw = () => { ui.controls.length = 0; return renderToStaticMarkup(createElement(QueryClientProvider, { client }, createElement(AccountContext.Provider, { value: account as never }, createElement(pages[page] as FunctionComponent<Record<string, unknown>>, { zone: mock.db.zones[zone], part, onPart: () => {}, onSettings: () => {} })))); };
    let html = draw();
    for (let round = 0; round < 8; round++) {
      const waiting = client.getQueryCache().getAll().filter((q) => q.state.status === 'pending' && typeof q.options.queryFn === 'function' && (q.options as { enabled?: boolean }).enabled !== false);
      if (!waiting.length) break;
      await Promise.all(waiting.map((q) => q.fetch().catch(() => {})));
      html = draw();
    }
    return html;
  };
});
afterAll(() => mock.close());
beforeEach(() => {
  vi.clearAllMocks();
  forget();
  client = new QueryClient({ defaultOptions: { queries: { retry: false, retryOnMount: false, staleTime: Infinity } } });
  mock.db.refuseTraffic = mock.db.events = undefined;
  ui.ask.mockResolvedValue(true);
  mock.log.length = 0;
});

const text = (html: string) => html.replace(/<(svg|style)\b.*?<\/\1>/gs, '').replace(/<option[^>]*>.*?<\/option>/gs, '').replace(/<[^>]+>/g, ' ').replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/\s+/g, ' ');
const ODD = /\bundefined\b|\bNaN\b|\[object Object\]|Invalid Date|No mock route/;
const clean = async (...at: Parameters<typeof show>) => { const html = await show(...at); expect(html).not.toContain('role="alert"'); expect(text(html)).not.toMatch(ODD); expect(refused.mock.calls).toEqual([]); return text(html); };
const words = (node: ReactNode): string => (Array.isArray(node) ? node.map(words).join('') : isValidElement<Row>(node) ? words(node.props.children) : typeof node === 'string' || typeof node === 'number' ? String(node) : '');
const control = (name: string | RegExp) => ui.controls.findLast((c: Row) => { const own = (c['aria-label'] ?? words(c.children)).trim(); return typeof name === 'string' ? own === name : name.test(own); }) as Row | undefined;
const asked = () => mock.log.filter((r) => r.path === '/graphql').map((r) => ({ name: /query (\w+)/.exec((r.body as Row).query)![1], ...(r.body as { query: string; variables: Row }) }));
const writes = () => mock.log.filter((r) => r.method !== 'GET' && !/graphql|robots\/bulk/.test(r.path));

describe('the overview of a domain', () => {
  it('says how it is doing, what needs attention, and how it is set up', async () => {
    const page = await clean('overview');
    for (const part of ['Needs attention', '1 serious security insight', 'Last 24 hours', 'Requests', 'came from the cache', 'Visitors', 'Security events', 'Setup', 'ada.ns.example.net', 'Under attack mode', 'Purge everything', 'Most requested', '/assets/app.9f31c2.js', 'Sri Lanka']) expect(page).toContain(part);
  });
  it('is calm for a domain without traffic, and asks nothing about its setup', async () => {
    const page = await clean('overview', 3);
    expect(page).toContain('No traffic in the last 24 hours');
    expect(page).not.toMatch(/Needs attention|Nothing needs/);
  });
  it('names a missing permission once and shows the rest', async () => {
    mock.db.refuseTraffic = true;
    const page = text(await show('overview'));
    expect(page.match(/Add the permission/g)).toHaveLength(1);
    expect(page).toContain('Setup');
  });
});

describe('analytics', () => {
  it.each([
    ['traffic', ['Page views', 'From', 'different IP addresses', 'What was opened', 'Paths', 'Hostnames', 'api.example.com']], ['security', ['Stopped', 'Answered by Cloudflare', 'Answered by your server', 'Attack check', 'Likely an attack', 'Password is known as stolen', 'Show single requests']],
    ['cache', ['Requests from the cache', 'What is not cached', 'Not set up for the cache', '/api/cart', 'Your server forbids it', 'Cache Reserve', '48.2 GB', 'Operations of class A']], ['performance', ['Time until the first byte', 'Time of your server', 'Server errors', 'Slowest pages', '522 Connection timed out', 'Median time by country']],
    ['workers', ['Requests to Workers', 'did not succeed', 'Exception in the code', 'payments.example.net', '503 Unavailable']], ['visitors', ['Measure real visitors', 'Page views', 'Main content shown after']],
  ])('shows the part %s', async (part, parts) => { const page = await clean(`analytics/${part}`); for (const one of parts) expect(page).toContain(one); });
  it.each(['traffic', 'security', 'cache', 'performance', 'workers', 'visitors'])('shows the part %s on the free plan too', async (part) => { await clean(`analytics/${part}`, 1); });
  it('asks Cloudflare for the filters, not only the page', async () => {
    const page = await clean('analytics/traffic', 0, [{ field: 'path', op: 'has', value: '/api/' }, { field: 'action', op: 'not', value: 'managed_challenge' }]);
    expect(page).toContain('Path contains /api/');
    expect(page).not.toMatch(/\/pricing|different IP addresses/);
    for (const { name, query, variables } of asked().filter((q) => q.name !== 'ZoneLimits')) {
      expect(query, name).toContain('{ clientRequestPath_like: $f0 }, { securityAction_notin: $f1 }');
      expect(variables).toMatchObject({ f0: '%/api/%', f1: ['managed_challenge', 'managedChallenge', 'managedchallenge'] });
    }
  });
  it('offers only periods that the plan has', async () => {
    await show('analytics/traffic');
    expect([control('90 days'), control('1 year')].every(Boolean)).toBe(true);
    client.clear();
    await show('analytics/traffic', 1);
    expect(control('30 days')).toBeTruthy();
    expect(control('90 days')).toBeUndefined();
  });
  it('compares only with a time that Cloudflare still has', async () => {
    await clean('analytics/traffic', 0, [], '7d');
    expect(asked().find((q) => q.name === 'ZoneTrafficFigures')!.query).toContain('$before');
    mock.log.length = 0;
    client.clear();
    await clean('analytics/traffic', 0, [], '30d');
    expect(asked().find((q) => q.name === 'ZoneTrafficFigures')!.query).not.toContain('$before');
  });
  it('has totals by day for a year', async () => expect(await clean('analytics/traffic', 0, [], '1y')).toMatch(/Visitors on the busiest day.*cannot be filtered/));
  it('leaves out what the free plan does not have, and asks for it only once', async () => {
    const page = await clean('analytics/traffic', 1);
    expect(page).toContain('Paths');
    // The third list is hidden behind a button, so the refused field is tried here.
    const { gather } = await import('../../src/renderer/src/lib/zone-query'), zone = mock.db.zones[1].id;
    const list = (by: string) => `httpRequestsAdaptiveGroups(limit: 5, filter: { datetime_geq: $since }) { count dimensions { value: ${by} } }`, since = new Date(Date.now() - 3_600_000).toISOString();
    mock.log.length = 0;
    const once = () => gather<{ country: unknown[]; referrer: unknown[] }>(zone, 'ZoneRanks', { country: list('clientCountryName'), referrer: list('clientRefererHost') }, { since });
    expect(await once()).toMatchObject({ country: [expect.anything(), expect.anything(), expect.anything(), expect.anything(), expect.anything()], referrer: null });
    expect(asked()).toHaveLength(3);
    await once();
    expect(asked()).toHaveLength(4);
    expect(asked()[3].query).not.toContain('clientRefererHost');
  });
  it('says what no filter matches', async () => expect(await clean('analytics/cache', 0, [{ field: 'path', op: 'is', value: '/nothing' }])).toMatch(/No request matches.*Clear filters/));
  it('loads single requests only when somebody asks for them', async () => { await clean('analytics/security'); expect(asked().map((q) => q.name)).not.toContain('ZoneSingleRequests'); });
});

describe('security events', () => {
  it.each([[0, 'Rules'], [1, 'Counted from the latest 100 events']])('shows course, reasons and single events of domain %s', async (zone, part) => {
    const page = await clean('security/events', zone, [], '7d');
    for (const one of ['Blocked', 'Challenged', part, 'Found by', 'Block scanners', 'Latest events', 'Export CSV', 'Load more']) expect(page).toContain(one);
  });
  it('finds a Ray ID and says what it means when there is no event', async () => expect(await clean('security/events', 0, [{ field: 'ray', op: 'is', value: '0000000000000000' }], '30d')).toMatch(/No event with this Ray ID.*in the last 30 days/));
  it('is calm without events', async () => { mock.db.events = 'none'; expect(await clean('security/events')).toContain('No events in the last 24 hours'); });
});

describe('matches of rules', () => {
  it.each([[0, 'RuleMatches'], [1, 'RuleMatchesOneByOne']])('are counted on every plan (domain %s)', async (zone, question) => {
    mock.db.rules?.set(`${mock.db.zones[1].id} http_request_firewall_custom`, { ...mock.db.rules.get(`${mock.db.zones[0].id} http_request_firewall_custom`) });
    const page = await clean('security/waf', zone);
    expect(asked().map((q) => q.name)).toContain(question);
    expect(control(/^Show the [\d,.K]+ events of Block scanners$/)).toBeTruthy();
    expect(page).toContain('Matches, 24 h');
    control(/events of Block scanners$/)!.onClick();
    expect(ui.go).toHaveBeenCalledWith('zones', mock.db.zones[zone].id, 'security', 'events');
    expect((client.getQueryData(['zone-filters', 'events', mock.db.zones[zone].id]) as Filter[])[0]).toMatchObject({ field: 'rule', op: 'is' });
  });
});

describe('AI crawlers', () => {
  const ruleset = () => mock.db.rules.get(`${mock.db.zones[0].id} http_request_firewall_custom`).rules as Row[];
  it('shows who comes, what they read, and what robots.txt says', async () => {
    const page = await clean('security/ai-crawlers');
    for (const part of ['Requests of AI crawlers', 'GPTBot', 'OpenAI', 'Bytespider', 'Not allowed', 'Partly allowed', 'against it', 'Against robots.txt', 'Disallow: /account/', 'ChatGPT', 'Yes to search, no to training', 'Show 12 more']) expect(page).toContain(part);
  });
  it('works on the free plan, without the visitors that the AI sent', async () => { const page = await clean('security/ai-crawlers', 1); expect(page).toContain('only counted on paid plans'); expect(page).not.toContain('from an answer of an AI'); });
  it('does not guess who is blocked if it may not look', async () => {
    mock.db.refuseRules = true;
    try { const page = text(await show('security/ai-crawlers')); expect(page).toContain('add the permission “Zone WAF Edit”'); expect(control('Access of GPTBot')).toBeUndefined(); } finally { mock.db.refuseRules = false; }
  });
  it('blocks one with the rule that Cloudflare uses, and takes the rule away with the last one', async () => {
    await clean('security/ai-crawlers');
    const choose = async (name: string, value: string) => { control(`Access of ${name}`)!.onChange({ target: { value } }); await vi.waitFor(() => expect(ui.ok).toHaveBeenCalled()); ui.ok.mockClear(); client.removeQueries({ queryKey: ['rules'] }); await show('security/ai-crawlers'); };
    await choose('GPTBot', 'block');
    expect(ui.ask.mock.lastCall![0]).toMatchObject({ title: 'Block GPTBot?', action: 'Block GPTBot' });
    expect(ruleset().at(-1)).toMatchObject({ description: 'AI Crawl Control', action: 'block', enabled: true, expression: '(http.user_agent contains "GPTBot")' });
    expect(control('Access of GPTBot')!.value).toBe('block');
    await choose('Googlebot', 'block');
    expect(JSON.stringify(ui.ask.mock.lastCall![0].body.props)).toContain('disappear from the results of Google');
    expect(ruleset().at(-1)!.expression).toBe('(http.user_agent contains "GPTBot") or (http.user_agent contains "Googlebot")');
    await choose('GPTBot', 'allow');
    expect(ruleset().at(-1)!.expression).toBe('(http.user_agent contains "Googlebot")');
    await choose('Googlebot', 'allow');
    expect(ruleset().some((r) => r.description === 'AI Crawl Control')).toBe(false);
    expect(writes().map((r) => r.method)).toEqual(['POST', 'PATCH', 'PATCH', 'DELETE']);
  });
  it('blocks nobody without a yes', async () => {
    ui.ask.mockResolvedValue(false);
    await show('security/ai-crawlers');
    await control('Access of GPTBot')!.onChange({ target: { value: 'block' } });
    expect(writes()).toEqual([]);
  });
  it('does not touch a rule that it cannot read', async () => {
    ruleset().push({ id: 'own', version: '1', description: 'AI Crawl Control', action: 'block', enabled: true, expression: 'any(cf.bot_management.detection_ids[*] in {123815556})' });
    expect(await clean('security/ai-crawlers')).toContain('was changed in a way that this page cannot read');
    expect(control('Access of GPTBot')!.disabled).toBe(true);
    ruleset().pop();
  });
});

describe('figures beside settings', () => {
  it('tells how much came from the cache', async () => expect(await clean('caching')).toMatch(/In the last 24 hours, [\d.]+% of the requests/));
  it('shows TLS versions, and whom a stricter minimum refuses', async () => {
    mock.db.settings.min_tls_version = '1.0';
    expect(await clean('ssl/encryption')).toMatch(/With TLS 1\.2, [\d.]+% of the encrypted requests of the last 7 days would have been refused\..*How visitors connected, last 7 days.*TLS 1\.3.*TLS 1\.2.*TLS 1\.0.*Not encrypted/);
  });
  it('stops measuring real visitors only after a question', async () => {
    await show('analytics/visitors');
    control('Measure real visitors')!.onClick({});
    await vi.waitFor(() => expect(writes()).toHaveLength(1));
    expect(ui.ask).toHaveBeenCalledOnce();
    expect(writes()[0]).toMatchObject({ method: 'PATCH', body: { value: 'off' } });
  });
});
