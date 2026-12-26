import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createElement, type FunctionComponent } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { CloudflareClient } from '../../src/main/client';
import { SEEDS } from '../mock/seeds.mjs';
import { startMock, TOKEN } from '../mock/server.mjs';

vi.mock('../../src/renderer/src/lib/route', () => ({ useRoute: () => ['tunnels'], go: () => {} }));

/** Draws the pages for tunnels, Turnstile and the other security products without a window, with answers from the mock server. */
type Mock = Awaited<ReturnType<typeof startMock>>;
let mock: Mock, draw: (component: string, props?: object) => Promise<string>, account: { id: string };

beforeAll(async () => {
  mock = await startMock();
  account = mock.db.accounts[0];
  const cloudflare = new CloudflareClient(() => TOKEN, mock.base);
  Object.assign(globalThis, { window: { slopflare: { request: (req: Parameters<CloudflareClient['request']>[0]) => cloudflare.request(req), onUpload: () => () => {}, onDownload: () => () => {}, data: { onMove: () => () => {} }, tail: { onMessage: () => () => {} } } }, localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} }, CSS: { escape: String } });
  const { Section } = await import('../../src/renderer/src/pages/section'), { AccountContext } = await import('../../src/renderer/src/lib/account'), { Tunnels } = await import('../../src/renderer/src/pages/tunnels'), { Mesh } = await import('../../src/renderer/src/pages/mesh'), { UrlScanner } = await import('../../src/renderer/src/pages/url-scanner'), { EmailSecurity } = await import('../../src/renderer/src/pages/email-security');
  const pages: Record<string, FunctionComponent<never>> = { section: Section as FunctionComponent<never>, tunnels: Tunnels as FunctionComponent<never>, mesh: Mesh as FunctionComponent<never>, scanner: UrlScanner as FunctionComponent<never>, email: EmailSecurity as FunctionComponent<never> };
  draw = async (component, props = {}) => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, retryOnMount: false, staleTime: Infinity } } });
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
  // Tunnels are made when their list is read.
  await draw('tunnels');
}, 60_000);
afterAll(() => mock.close());
beforeEach(() => { mock.db.security = undefined; });

const text = (html: string) => html.replace(/<(svg|style)\b.*?<\/\1>/gs, '').replace(/<[^>]+>/g, ' ').replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/&gt;/g, '>').replace(/\s+/g, ' ');
const ODD = /\bundefined\b|\bNaN\b|\[object Object\]|Invalid Date|No mock route|\u2026/;
const clean = async (component: string, props?: object) => { const html = await draw(component, props); expect(html).not.toContain('role="alert"'); expect(text(html)).not.toMatch(ODD); return text(html); };
const has = (words: string, parts: string[]) => { for (const part of parts) expect(words).toContain(part); };

describe('a tunnel', () => {
  const tunnel = (n: number, tab?: string) => clean('tunnels', { id: mock.db.tunnels[n].id, tab });
  it('opens with its state and what goes through it', async () => {
    const words = await tunnel(0);
    has(words, ['Overview Live logs Public hostnames Private networks Settings', 'cloudflared 2026.11.0', 'Requests to public hostnames', 'Requests that failed', 'Why they failed', '502: The service could not be reached', 'wiki.example.com', 'Private connections', 'names below a wildcard that lead somewhere else', 'Run it on another computer']);
    expect(words).not.toContain('Nobody used them');
  });
  it('says what to do first with a tunnel that nothing uses', async () => {
    const id = mock.db.tunnels[2].id, words = await tunnel(2);
    expect(words).toContain('set up with a configuration file');
    expect(words).not.toContain('Private connections');
    const t = mock.db.tunnels[2], before = mock.db.network.configs[id];
    mock.db.network.configs[id] = { ingress: [{ service: 'http_status:404' }] };
    // Cloudflare may not know what the file on the computer publishes.
    expect(await tunnel(2)).not.toContain('Nothing uses this tunnel yet');
    t.config_src = 'cloudflare';
    has(await tunnel(2), ['Nothing uses this tunnel yet', 'Publish a hostname', 'Connect a private network']);
    t.config_src = 'local';
    mock.db.network.configs[id] = before;
  });
  it('shows its hostnames, networks and settings', async () => {
    has(await tunnel(0, 'hostnames'), ['No certificate check, Host header nas.lan, 2 more settings', 'Wildcard record', 'Everything else http_status:404']);
    has(await tunnel(0, 'networks'), ['Private networks', '10.0.0.0/16', 'Private hostnames', 'wiki.internal.example.com', 'Connections', 'to devices', 'people on 9 devices', 'HTTPS, TCP port 443', 'The service could not be reached']);
    has(await tunnel(0, 'settings'), ['home-server', 'How services are reached', 'Some of them are changed', 'Delete tunnel']);
    expect(await tunnel(2, 'settings')).toContain('set in the configuration file on the computer');
    expect(await tunnel(1, 'logs')).toContain('This tunnel is not connected');
    has(await tunnel(0, 'logs'), ['Connecting', 'All 2 computers', 'Linux, amd64']);
  });
  it('keeps the page when the figures are refused, and says what is missing', async () => {
    mock.db.security = { figures: 'refused' };
    const words = text(await draw('tunnels', { id: mock.db.tunnels[0].id }));
    has(words, ['add the permission “Analytics Read”', 'cloudflared 2026.11.0', 'Run it on another computer']);
    expect(text(await draw('tunnels', { id: mock.db.tunnels[0].id, tab: 'networks' }))).toContain('Add the permission Account Analytics Read');
  });
});

describe('private networks and Mesh nodes', () => {
  it('looks for the way to an address, and has the two switches', async () => {
    has(await clean('section', { page: 'networks' }), ['Which tunnel leads there?', 'In the default network', '10.0.0.0/16', 'old-laptop']);
    has(await clean('section', { page: 'networks', tab: 'settings' }), ['Ping and traceroute', 'Devices reach only what is behind tunnels']);
  });
  it('shows the servers, networks and settings of a node', async () => {
    await draw('mesh');
    const node = (n: number, tab?: string) => clean('mesh', { id: mock.db.mesh.nodes[n].id, tab });
    has(await node(0), ['Handles the traffic', 'Ready to take over', 'Take over', 'Run it on another server']);
    has(await node(0, 'networks'), ['Networks behind it', '10.20.0.0/16', 'Private hostnames']);
    has(await node(0, 'settings'), ['office-server', 'Addresses of your own network move', 'Hide the addresses of devices', 'office-gateway-behind-the-reception', 'Delete node']);
    has(await node(1, 'settings'), ['The node runs on one server', 'No names yet']);
  });
});

describe('Turnstile', () => {
  const widget = (n: number, tab?: string) => clean('section', { page: 'turnstile', tab: 'turnstile', child: SEEDS['turnstile/turnstile'][n].sitekey, sub: tab });
  it('counts all widgets, and each one in the list', async () => {
    const words = await clean('section', { page: 'turnstile' });
    has(words, ['All widgets 24 hours 3 days 7 days Shown', 'Solved 8', 'Checked by your server', 'Sign-up form', 'Managed', 'Without a click']);
    // The Free plan keeps seven days, so there is nothing older to compare with.
    expect(words).not.toContain('30 days');
    expect(words).not.toContain('Compared with');
    expect(words).toMatch(/localhost 12h ago 0 \u2013/);
  });
  it('compares and offers more where the plan keeps more', async () => {
    mock.db.security = { keeps: 31 * 86_400 };
    has(await clean('section', { page: 'turnstile' }), ['30 days', 'Compared with the 7 days before']);
  });
  it('shows where one widget was, and keeps addresses for a click', async () => {
    const words = await widget(0);
    has(words, ['Solved without a click', 'Not solved', 'Countries Sri Lanka', 'Hostnames example.com', 'Actions sign-up', 'Used twice', 'Show addresses']);
    expect(words).not.toContain('203.0.113.24');
    expect(words).not.toContain('did not check a single answer');
  });
  it('warns when the server checks nothing, and helps with a widget that nobody saw', async () => {
    expect(await widget(1)).toContain('Your server did not check a single answer');
    has(await widget(3), ['This widget was not shown in this period', 'See the code for your site']);
    expect(text(await draw('section', { page: 'turnstile', tab: 'turnstile', child: 'gone' }))).toContain('This widget no longer exists');
  });
  it('gives the code and the settings, but no secret', async () => {
    has(await widget(0, 'code'), [`data-sitekey="${SEEDS['turnstile/turnstile'][0].sitekey}"`, 'Check the answer on your server', 'cf-turnstile-response', 'Copy secret key']);
    has(await widget(1, 'settings'), ['JavaScript and managed challenges', 'Hostnames example.com, www.example.com', 'Replace']);
    has(await widget(2, 'settings'), ['Enterprise options', 'heavy puzzles for known bots']);
    expect(mock.log.some((r) => /challenges\/widgets\/./.test(r.path))).toBe(false);
  });
  it('names the permission when figures are refused, and keeps the list', async () => {
    mock.db.security = { figures: 'refused' };
    has(text(await draw('section', { page: 'turnstile' })), ['add the permission “Account Analytics Read”', 'Sign-up form']);
  });
});

describe('insights and lists', () => {
  it('counts the insights of the account by severity and problem', async () => {
    const words = await clean('section', { page: 'insights' });
    has(words, ['Mistakes in the setup of your domains', 'left in 24 hours for the whole account', 'All 6 Critical 2 Moderate 2 Low 2', 'All problems', 'Dangling A record (1)', 'old-portal.example.net', 'All domains']);
    mock.db.security = { insights: 'none' };
    expect(await clean('section', { page: 'insights' })).toContain('It found none that is open');
  });
  it('shows a list with what it holds, and whether something uses it', async () => {
    const list = (n: number) => clean('section', { page: 'firewall', tab: 'lists', child: SEEDS['firewall/lists'][n].id });
    has(await list(0), ['Entries 6', '203.0.113.0/28', 'Head office']);
    has(await list(1), ['Entries 21', 'AS64496']);
    has(await list(2), ['Entries 640', 'Visitors are redirected', 'keeps the query string', 'Showing 200 of 640']);
    has(await list(5), ['http.host in $partner_hostnames', 'No hostnames yet']);
    expect(text(await draw('section', { page: 'firewall', tab: 'lists', child: 'gone' }))).toContain('This list no longer exists');
  });
});

describe('scans and mail', () => {
  it('has more of a report, without the values of cookies', async () => {
    await draw('scanner');
    const html = await draw('scanner', { id: mock.db.scans[0].uuid });
    has(text(html), ['Cookies 2', 'Links 3', 'Console 2', 'Page source', 'First to be seen after 0.4 seconds']);
    expect(html).not.toContain('must-not-be-kept');
  });
  it('shows mail by month, the protected domains and what was reported', async () => {
    has(await clean('email'), ['Attacks', 'Unwanted mail', 'in twelve months', 'SPF allows everybody, No DMARC record', 'Read in the mailboxes, looked at afterwards', 'Not ready yet']);
    has(await clean('email', { tab: 'reported' }), ['Reported messages 26', 'Somebody who got it, sent on by ana@example.com', 'The verdict stays']);
    const words = await clean('email', { tab: 'messages' });
    expect(words).toContain('Also clean mail');
    expect(words).not.toContain('Minutes of Monday');
  });
});
