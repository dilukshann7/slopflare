import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createElement, type FunctionComponent } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { CloudflareClient } from '../../src/main/client';
import { SEEDS } from '../mock/seeds.mjs';
import { startMock, TOKEN } from '../mock/server.mjs';

vi.mock('../../src/renderer/src/lib/route', () => ({ useRoute: () => ['home'], go: () => {} }));

/** Draws the pages about the account as a whole without a window, with answers from the mock server. */
type Mock = Awaited<ReturnType<typeof startMock>>;
type State = [key: readonly unknown[], value: unknown];
let mock: Mock, draw: (component: string, props?: object, kept?: State[]) => Promise<string>, account: { id: string };

beforeAll(async () => {
  mock = await startMock();
  account = mock.db.accounts[0];
  const cloudflare = new CloudflareClient(() => TOKEN, mock.base);
  Object.assign(globalThis, { window: { slopflare: { request: (req: Parameters<CloudflareClient['request']>[0]) => cloudflare.request(req), onUpload: () => () => {}, onDownload: () => () => {}, data: { onMove: () => () => {} } } }, localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} }, CSS: { escape: String } });
  const { Section } = await import('../../src/renderer/src/pages/section'), { AccountContext } = await import('../../src/renderer/src/lib/account'), { Home } = await import('../../src/renderer/src/pages/home'), { AuditLog } = await import('../../src/renderer/src/pages/audit'), { Logpush, LogsTab } = await import('../../src/renderer/src/pages/logpush');
  const pages: Record<string, FunctionComponent<never>> = { section: Section as FunctionComponent<never>, home: Home, audit: AuditLog as FunctionComponent<never>, logpush: Logpush as FunctionComponent<never>, logs: LogsTab as FunctionComponent<never> };
  draw = async (component, props = {}, kept = []) => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, retryOnMount: false, staleTime: Infinity } } });
    for (const [key, value] of kept) client.setQueryData(key, value);
    const once = () => renderToStaticMarkup(createElement(QueryClientProvider, { client }, createElement(AccountContext.Provider, { value: account as never }, createElement(pages[component] as FunctionComponent<object>, props))));
    let html = once();
    for (let round = 0; round < 8; round++) {
      const waiting = client.getQueryCache().getAll().filter((q) => q.state.status === 'pending' && typeof q.options.queryFn === 'function' && (q.options as { enabled?: boolean }).enabled !== false);
      if (!waiting.length) break;
      await Promise.all(waiting.map((q) => q.fetch().catch(() => {})));
      html = once();
    }
    return html;
  };
}, 60_000);
afterAll(() => mock.close());
beforeEach(() => { mock.db.web = mock.db.home = mock.db.audit = mock.db.logpush = mock.db.quiet = undefined; });

const text = (html: string) => html.replace(/<(svg|style)\b.*?<\/\1>/gs, '').replace(/<[^>]+>/g, ' ').replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/\s+/g, ' ');
const ODD = /\bundefined\b|\bNaN\b|\[object Object\]|Invalid Date|No mock route|…/;
const show = (page: string, tab?: string, child?: string, sub?: string, kept?: State[]) => draw('section', { page, tab, child, sub }, kept);
const clean = async (...at: Parameters<typeof show>) => { const html = await show(...at); expect(html).not.toContain('role="alert"'); expect(text(html)).not.toMatch(ODD); return text(html); };

const [COM, NET, HELP] = SEEDS['web-analytics/web-analytics'].map((s) => s.site_tag as string);
/** A figure as it stands on the page. */
const amount = (shown = '') => parseFloat(shown.replace(',', '')) * (shown.endsWith('K') ? 1000 : 1);
const view = (site: string, more = {}): State[] => [[['web-view', account.id], { site, range: '7d', filters: [], people: true, ...more }]];

describe('the Overview', () => {
  it('adds up the whole account, with countries, errors, cache and encryption', async () => {
    const html = await draw('home'), words = text(html);
    expect(html).not.toContain('role="alert"');
    expect(words).not.toMatch(ODD);
    for (const part of ['Requests by', 'Sri Lanka', '12 countries in all', 'Server errors', 'Not found or refused', '404 Not found', 'Cache and encryption', 'of the requests were encrypted', 'TLS 1.3', 'Up from', 'in the 7 days before', 'Quick access']) expect(words).toContain(part);
    expect(words).not.toContain('Traffic is added up for the first');
    expect(html).not.toContain('or visits another of your domains');
  });
  it('asks the domains one by one when the account cannot be asked', async () => {
    const amount = async () => /Requests Avg ([\d.]+)K/.exec(text(await draw('home')))?.[1], whole = await amount();
    mock.db.home = { deny: ['account'] };
    const html = await draw('home'), words = text(html);
    expect(await amount()).toBe(whole);
    expect(words).toContain('Sri Lanka');
    expect(html).toContain('or visits another of your domains');
    mock.db.home = { empty: true };
    expect(await amount()).toBe(whole);
  });
  it('names the permission when nothing may be read, and keeps the rest', async () => {
    mock.db.home = { deny: ['account', 'zones'] };
    const words = text(await draw('home'));
    expect(words).toContain('Add the permission Analytics');
    expect(words).toContain('example.com');
    expect(words).toContain('Requests to Workers');
  });
  it('says when Cloudflare no longer has the days before', async () => {
    mock.db.home = { keeps: 8 };
    const words = text(await draw('home'));
    expect(words).not.toContain('in the 7 days before');
    expect(words).toMatch(/From \w+ \d+ to/);
  });
});

describe('Web Analytics', () => {
  it('opens with the visits of all sites', async () => {
    const words = await clean('web-analytics');
    for (const part of ['All sites', 'help.partner-with-a-long-name.example.org', 'Visits', 'Page views', 'pages per visit', 'Page load time', 'Page views by site', 'Page views by page', 'Bots are left out', 'Compared with the 7 days before']) expect(words).toContain(part);
    expect(words).toMatch(/Show all 1\d/);
  });
  it('counts more with bots, and less with a filter', async () => {
    const visits = async (more: object) => amount(/Page views ([\d.,]+K?)/.exec(await clean('web-analytics', 'visits', undefined, undefined, view(COM, more)))?.[1]);
    const [people, all, home] = [await visits({}), await visits({ people: false }), await visits({ filters: [{ field: 'path', op: 'is', value: '/' }] })];
    expect(all).toBeGreaterThan(people);
    expect(home).toBeLessThan(people);
  });
  it('says what is missing for a site without visits', async () => {
    expect(await clean('web-analytics', 'visits', undefined, undefined, view(NET))).toContain('Visits are counted once the code of this site is on your pages');
    expect(await clean('web-analytics', 'visits', undefined, undefined, view(COM, { filters: [{ field: 'path', op: 'is', value: '/nothing' }] }))).toContain('No visit matches');
  });
  it('shows the vitals with their share of good visits, their parts and what to look at', async () => {
    const words = await clean('web-analytics', 'vitals', undefined, undefined, view(COM));
    for (const part of ['Main content shown after', 'Reaction to clicks after', 'Layout shift score', 'of page views were good', 'Good is up to 2.5 s', 'Waiting for the page', 'Finding the picture', 'article>figure>img'.replace(/>/g, '&gt;'), 'Poor']) expect(words).toContain(part);
  });
  it('shows the load time in its parts, and the slowest pages', async () => {
    const words = await clean('web-analytics', 'load');
    for (const part of ['Looking up the address', 'Waiting for the server', 'Building the page', 'Slowest pages', '/blog/how-we-moved', 'Load time by country', 'Australia']) expect(words).toContain(part);
    expect(words.indexOf('/blog/how-we-moved')).toBeLessThan(words.lastIndexOf('/pricing'));
  });
  it('loses only the lists when Cloudflare refuses them', async () => {
    mock.db.web = { rum: /WebLists/ };
    const words = await clean('web-analytics');
    expect(words).toContain('Page load time');
    expect(words).toContain('Could not load these lists.');
  });
  it('names the permission for the figures, and keeps the list of sites', async () => {
    mock.db.web = { rum: 'refused' };
    expect(text(await show('web-analytics'))).toContain('Add the permission Account Analytics Read');
    expect(await show('web-analytics', 'web-analytics')).toContain('<table>');
  });
  it('lists the sites with their visits', async () => {
    const words = await clean('web-analytics', 'web-analytics');
    for (const part of ['Visits, 7 days', 'Added by Cloudflare', 'Added by you', 'Open in Cloudflare', 'Add site']) expect(words).toContain(part);
    expect(words).toMatch(/[+\u2212-]\d+%/);
  });
  it('shows how one site is measured, its code and its rules', async () => {
    const own = await clean('web-analytics', 'web-analytics', COM), manual = await clean('web-analytics', 'web-analytics', NET), other = await clean('web-analytics', 'web-analytics', HELP);
    expect(own).toContain('does not say here whether visitors from the EU are left out');
    expect(own).toContain('Which pages are counted');
    expect(own).toContain('/admin/*');
    expect(own).not.toContain('Add this code to your pages');
    expect(manual).toContain('Add this code to your pages');
    expect(other).toContain('Hostname');
    expect(other).not.toContain('Which pages are counted');
    expect(text(await show('web-analytics', 'web-analytics', 'gone'))).toContain('This site is no longer measured');
  });
});

describe('the audit log', () => {
  const log = async (tab?: string, more?: object) => { const html = await draw('audit', { tab }, more && [[['audit-view', account.id], { when: { days: 30 }, filters: [], ...more }]] as State[]); expect(html).not.toContain('role="alert"'); expect(text(html)).not.toMatch(ODD); return text(html); };
  it('shows how much was changed, and leaves out what was only read', async () => {
    const words = await log();
    for (const part of ['Changes', 'people and programs in', '% failed', 'Worked Failed', 'Kind of change is not Viewed', 'dev@example.com', 'Update DNS record', 'Load more']) expect(words).toContain(part);
    expect(words).not.toContain('View tunnel token');
    expect(await log(undefined, {})).toContain('View tunnel token');
  });
  it('lets Cloudflare filter the list and the figures', async () => {
    const words = await log(undefined, { filters: [{ field: 'person', op: 'is', value: 'ops@example.com' }, { field: 'result', op: 'is', value: 'failure' }] });
    expect(words).toContain('100% failed');
    expect(words).not.toContain('dev@example.com');
    expect(words).not.toContain('Success');
  });
  it('says why there are no figures for some filters', async () => expect(await log(undefined, { filters: [{ field: 'zone', op: 'is', value: 'example.com' }] })).toContain('Cloudflare cannot count by domain'));
  it('ranks people, products and reasons', async () => {
    const words = await log('figures', {});
    for (const part of ['Who', 'Backup job', 'Cloudflare system', 'cfd tunnel', 'Updated', 'API token', '403 Forbidden']) expect(words).toContain(part);
  });
  it('keeps the list when the figures are refused', async () => {
    mock.db.audit = { figures: 'refused' };
    const words = await log();
    expect(words).toContain('To see how much was changed, add the permission');
    expect(words).toContain('Update DNS record');
  });
});

describe('the search', () => {
  it('knows only lists that exist, and what their items are called', async () => {
    const { SEARCHED } = await import('../../src/renderer/src/pages/palette-items'), { SECTIONS } = await import('../../src/renderer/src/data/resources');
    expect(SEARCHED.filter(([page, id]) => !SECTIONS[page]?.some((d) => d.id === id))).toEqual([]);
    expect(new Set(SEARCHED.map(([, , group]) => group)).size).toBe(SEARCHED.length);
  });
  it('asks for a few lists at a time, and not again for what was refused', async () => {
    const { SEARCHED, useItems } = await import('../../src/renderer/src/pages/palette-items'), { AccountContext } = await import('../../src/renderer/src/lib/account');
    const client = new QueryClient(), seen: { items: { label: string; to: string[]; row?: { id: string } }[]; more: number; failed: string[] }[] = [];
    const Probe = ({ on }: { on: boolean }) => { seen.push(useItems(on)); return null; };
    const once = (on: boolean) => { renderToStaticMarkup(createElement(QueryClientProvider, { client }, createElement(AccountContext.Provider, { value: account as never }, createElement(Probe, { on })))); return client.getQueryCache().getAll().filter((q) => q.state.status === 'pending' && (q.options as { enabled?: boolean }).enabled); };
    expect(once(false)).toHaveLength(0);
    let rounds = 0;
    for (let waiting = once(true); waiting.length; waiting = once(true)) {
      expect(waiting.length).toBeLessThanOrEqual(4);
      if (++rounds > 30) throw new Error('still asking');
      await Promise.all(waiting.map((q) => q.fetch().catch(() => {})));
    }
    const { items, more } = seen.at(-1)!;
    expect([rounds, more]).toEqual([Math.ceil(SEARCHED.length / 4), 0]);
    expect(items.find((i) => i.label === 'Admin panel')?.to.slice(0, 2)).toEqual(['access', 'apps']);
    expect(items.find((i) => i.label === 'Team chat')).toMatchObject({ to: ['notifications', 'webhooks'], row: { list: 'webhooks' } });
    // Logpush is refused by the mock, and nobody needs to know.
    expect(seen.at(-1)!.failed).toEqual([]);
  });
});

describe('notifications', () => {
  const idOf = (name: string) => (mock.db.products.get('alerting/v3/policies') ?? SEEDS['notifications/alerts']).find((r: { name: string }) => r.name === name).id as string;
  it('list where they go, and which ones are muted', async () => {
    const words = await clean('notifications');
    for (const part of ['ops@example.com, security@example.com and 1 more', 'On-call pager', 'Muted until', 'Pool health alert', 'Add notification']) expect(words).toContain(part);
  });
  it('have a page with their filters in words, their recipients and what was sent', async () => {
    const words = await clean('notifications', 'alerts', idOf('Origin is unreachable'));
    for (const part of ['The health of a pool or server changes', 'End mute', 'Pools europe', 'When it becomes Unhealthy', 'On-call pager Webhook, last delivered', 'Failed', 'Sent lately 2', 'Server eu-1 answered with 503.', 'Pool europe is healthy again.', 'Delete this notification']) expect(words).toContain(part);
    expect(words).not.toContain('Certificate renewed');
    expect(await clean('notifications', 'alerts', idOf('Weekly summary of everything that changed on any of our production domains'))).not.toContain('Muted until');
    expect(text(await show('notifications', 'alerts', 'gone'))).toContain('This notification no longer exists');
  });
  it('show what was sent as plain text', async () => {
    const words = await clean('notifications', 'history');
    for (const part of ['Certificate renewed The certificate for example.net & *.example.net was renewed.', 'All notifications', 'Universal SSL alert']) expect(words).toContain(part);
    expect(words).not.toContain('margin');
  });
});

describe('registered domains', () => {
  it('have a page with their state and the people behind them', async () => {
    const one = await clean('registrar', 'registrar', 'example.com'), two = await clean('registrar', 'registrar', 'example.net');
    for (const part of ['until it expires on', 'Transfer lock', 'Hidden', 'For everything', 'Lena Example', 'Sri Lanka', '+1.2025550178']) expect(one).toContain(part);
    expect(two).toContain('and it is not renewed by itself');
    for (const part of ['Owner', 'Technical questions', 'Omar Example']) expect(two).toContain(part);
    expect(await clean('registrar', 'registrar', 'lapsed.example')).toContain('It can still be restored in Cloudflare');
    expect(text(await show('registrar', 'registrar', 'gone.example'))).toContain('This domain is not registered here');
  });
  it('only lead to the dashboard for a move', async () => expect(await clean('registrar')).toContain('This cannot be taken back, so it is done in the dashboard'));
});

describe('Logpush', () => {
  const see = async (component: string, props: object) => { const html = await draw(component, props); expect(html).not.toContain('role="alert"'); expect(text(html)).not.toMatch(ODD); return text(html); };
  beforeEach(() => { mock.db.logpush = true; });
  it('shows what was sent this month, and whether the last files arrived', async () => {
    const words = await see('logpush', {});
    for (const part of ['Sent to R2 and Pipelines 31.4 GB', 'Every plan: 25 GB a month', 'costs about $0.19', 'Last 24 hours', 'Some retried']) expect(words).toContain(part);
    mock.db.quiet = true;
    expect(await see('logpush', {})).not.toContain('Sent to other places');
  });
  it('opens a job with its health, and has the settings behind it', async () => {
    const words = await see('logpush', { id: '101' }), settings = await see('logpush', { id: '101', tab: 'settings' });
    for (const part of ['Log lines sent', 'Nothing was lost', 'Files that arrived 100%', 'after compression', 'What went wrong']) expect(words).toContain(part);
    expect(words).not.toContain('Delete this job');
    expect(settings).toContain('Delete this job');
    mock.db.quiet = true;
    expect(await see('logpush', { id: '101' })).toContain('Nothing was sent in this time');
  });
  it('says what is lost and why', async () => {
    const words = await see('logs', { zone: mock.db.zones[0], part: '202', onPart: () => {} });
    for (const part of ['lines are lost for good', '403 Not allowed', 'Given up', 'The key of the destination no longer works']) expect(words).toContain(part);
    expect(await see('logs', { zone: mock.db.zones[0], onPart: () => {} })).toMatch(/0% arrived|Nothing sent/);
  });
});

describe('Network Flow', () => {
  it('shows the traffic above the rules', async () => {
    const words = await clean('network', 'flow');
    for (const part of ['Traffic', 'Packets', 'Where it goes', '203.0.113.10', '443 TCP', 'Routers', 'Add rule']) expect(words).toContain(part);
    mock.db.quiet = true;
    expect(await clean('network', 'flow')).toContain('No router sent any data in this time');
  });
});
