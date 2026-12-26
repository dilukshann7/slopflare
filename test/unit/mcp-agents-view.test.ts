import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createElement, type FunctionComponent } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { CloudflareClient } from '../../src/main/client';
import { runId } from '../mock/parts/agents.mjs';
import { CRAWLS, PAST } from '../mock/parts/browser.mjs';
import { startMock, TOKEN } from '../mock/server.mjs';

vi.mock('../../src/renderer/src/lib/route', () => ({ useRoute: () => ['mcp'], go: () => {} }));

/** Draws the pages without a window, with answers from the mock server. */
type Mock = Awaited<ReturnType<typeof startMock>>;
let mock: Mock, cached = '', draw: (page: string, ...at: (string | undefined)[]) => Promise<string>;
beforeAll(async () => {
  mock = await startMock();
  const account = mock.db.accounts[0], cloudflare = new CloudflareClient(() => TOKEN, mock.base);
  Object.assign(globalThis, { window: { slopflare: { request: (req: Parameters<CloudflareClient['request']>[0]) => cloudflare.request(req), onUpload: () => () => {}, onDownload: () => () => {}, data: { onMove: () => () => {} } } } });
  const { Section } = await import('../../src/renderer/src/pages/section'), { Agents } = await import('../../src/renderer/src/pages/agents'), { BrowserRun } = await import('../../src/renderer/src/pages/browser-run'), { PlatformPage } = await import('../../src/renderer/src/pages/platforms'), { AccountContext } = await import('../../src/renderer/src/lib/account');
  const pages: Record<string, (at: (string | undefined)[]) => ReturnType<typeof createElement>> = {
    mcp: ([tab, child, sub]) => createElement(Section as FunctionComponent<object>, { page: 'mcp', tab, child, sub } as object), agents: ([tab, id, sub]) => createElement(Agents, { tab, id, sub }), browser: ([tab, id]) => createElement(BrowserRun, { tab, id }), platforms: ([namespace, worker, tab]) => createElement(PlatformPage, { namespace: namespace!, worker, tab }),
  };
  // Pages remember the moment at which they were opened, and here each drawing opens them again.
  const now = Date.now();
  vi.spyOn(Date, 'now').mockReturnValue(now);
  draw = async (page, ...at) => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, retryOnMount: false, staleTime: Infinity } } });
    const once = () => renderToStaticMarkup(createElement(QueryClientProvider, { client }, createElement(AccountContext.Provider, { value: account as never }, pages[page](at))));
    let html = once();
    for (let round = 0; round < 8; round++) {
      const waiting = client.getQueryCache().getAll().filter((q) => q.state.status === 'pending' && q.options.queryFn && ((q.options as { enabled?: boolean }).enabled !== false || q.queryKey[0] === 'resource'));
      if (!waiting.length) break;
      await Promise.all(waiting.map((q) => q.fetch().catch(() => {})));
      html = once();
    }
    cached = JSON.stringify(client.getQueryCache().getAll().map((q) => [q.queryKey, q.state.data]));
    return html;
  };
  await cloudflare.request({ path: `/accounts/${account.id}/access/apps` });
  await cloudflare.request({ path: `/accounts/${account.id}/browser-run/devtools/session` });
  await cloudflare.request({ path: `/accounts/${account.id}/observability/config` });
}, 60_000);
afterAll(() => mock.close());
beforeEach(() => { if (mock.db.mcp) mock.db.mcp.refuse = undefined; if (mock.db.agents) Object.assign(mock.db.agents, { refuse: undefined, quiet: false }); if (mock.db.browser) mock.db.browser.quiet = false; });

const text = (html: string) => html.replace(/<(svg|style)\b.*?<\/\1>/gs, '').replace(/<[^>]+>/g, ' ').replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/\s+/g, ' ');
const ODD = /\bundefined\b|\bNaN\b|\[object Object\]|Invalid Date|No mock route|Infinity/;
const clean = async (...at: Parameters<typeof draw>) => { const html = await draw(...at); expect(html).not.toContain('role="alert"'); expect(text(html)).not.toMatch(ODD); return text(html); };

describe('MCP portals', () => {
  it('begin with how much they are used and which servers do not work', async () => {
    const words = await clean('mcp');
    expect(words).toMatch(/Tool calls, last 30 days [\d.,K]+ [\d.]+% failed/);
    for (const part of ['Data warehouse', 'The server reports an error', 'Somebody has to sign in once', '3 of 5 work.', 'Engineering', 'mcp.example.com', 'Calls, 30 days']) expect(words).toContain(part);
  });
  it('list servers with their state', async () => expect(await clean('mcp', 'servers')).toMatch(/Issue tracker .*Ready .*Data warehouse .*Error .*Shared calendar .*Waiting Needs a sign-in/));
  it('rank servers by their calls', async () => expect(await clean('mcp', 'calls')).toMatch(/Servers Issue tracker .*Product documentation .*Portals Engineering/));
  it('say what is missing', async () => {
    const words = await clean('mcp', 'portals', 'engineering');
    for (const part of ['What is missing', 'The address leads nowhere yet', 'Create DNS record', 'Data warehouse: error', 'https://mcp.example.com/mcp']) expect(words).toContain(part);
    expect(words).not.toContain('Nobody may use it yet');
    expect(await clean('mcp', 'portals', 'support')).toContain('Nobody may use it yet');
  });
  it('show each server with its tools', async () => {
    const words = await clean('mcp', 'portals', 'engineering', 'servers');
    expect(words).toContain('Issue tracker 6 of 8 tools');
    expect(await clean('mcp', 'portals', 'support', 'servers')).toMatch(/docs|search .*Only reads .*Offer new tools by themselves/);
  });
  it('say who may use them', async () => {
    expect(await clean('mcp', 'portals', 'engineering', 'people')).toContain('Everyone at example.com can open it after signing in.');
    expect(await clean('mcp', 'servers', 'calendar', 'people')).toMatch(/Nobody may use it yet .*Everyone at Acme .*Let them in/);
  });
  it.each([['portals', 'engineering', 'settings'], ['servers', 'tracker', undefined], ['servers', 'tracker', 'tools'], ['servers', 'design', 'settings'], ['servers', 'warehouse', 'settings'], ['servers', 'calendar', undefined]])('%s/%s/%s is complete', async (...at) => expect((await clean('mcp', ...at)).length).toBeGreaterThan(150));
  it('name the permission that is missing', async () => {
    mock.db.mcp.refuse = /ai-controls/;
    expect(text(await draw('mcp', 'servers'))).toContain('MCP Portals');
  });
  it('say calmly that one is gone', async () => expect(await clean('mcp', 'portals', 'nothing')).toContain('This portal no longer exists'));
});

describe('agents', () => {
  it('begin with runs, conversations and tokens', async () => {
    const words = await clean('agents');
    for (const part of ['Runs', 'Conversations', 'Tokens', 'support-assistant', 'llama-3.3-70b-instruct-fp8-fast', 'Tokens by model']) expect(words).toContain(part);
  });
  it('explain an empty page', async () => {
    mock.db.agents.quiet = true;
    expect(await clean('agents')).toContain('How to connect an agent');
    mock.db.agents.config[1].enabled = false;
    expect(await clean('agents')).toContain('Cloudflare does not record your agents');
    mock.db.agents.config[1].enabled = true;
  });
  it('list runs and conversations without anything that was said', async () => {
    const runs = await clean('agents', 'runs');
    expect(runs).toMatch(/support-assistant help-chat/);
    expect(runs).not.toContain('warehouse');
    expect(await clean('agents', 'conversations')).toMatch(/chat-[\da-f]{12}/);
  });
  it('show the steps of a run, and what was said only in its own tab', async () => {
    const steps = await clean('agents', 'runs', runId(0));
    for (const part of ['Step by step', 'find_shop', 'Agent', 'Model', 'Tool']) expect(steps).toContain(part);
    expect(steps).not.toContain('parcels until');
    const said = await clean('agents', 'runs', runId(0), 'said');
    expect(said).toContain('has not arrived yet');
    expect(said.split('Can I still change the address?')).toHaveLength(2);
    expect(said).toContain('never saved on this computer');
  });
  it('load what was said in a conversation only when somebody asks', async () => {
    const id = mock.db.agents.runs[0].summary.conversationIds[0], words = await clean('agents', 'conversations', id);
    expect(words).toContain('Show what was said');
    expect(cached).not.toContain('has not arrived yet');
  });
  it('explain a run without texts', async () => expect(await clean('agents', 'runs', runId(6), 'said')).toContain('No text was recorded'));
  it('say how they are recorded', async () => expect(await clean('agents', 'recording')).toMatch(/Record what agents do .*How many runs are kept .*Connect an agent/));
  it.each(['xyz', '0'.repeat(32)])('say that the run %s is gone', async (id) => expect(await clean('agents', 'runs', id)).toContain('This run is gone'));
});

describe('Browser Run', () => {
  it('begins with browser time and its price', async () => {
    const words = await clean('browser');
    for (const part of ['Browser time today', 'Workers Paid: 10 h a month', 'Cost this month', 'Requests to the API', 'pdf-invoices', 'Browser crashed']) expect(words).toContain(part);
  });
  it('explains an unused account', async () => { await draw('browser', 'crawl', CRAWLS.done); mock.db.browser.quiet = true; expect(await clean('browser')).toContain('No browser ran in this time'); });
  it('lists crawls of other programs', async () => expect(await clean('browser', 'crawl')).toMatch(/https:\/\/help\.example\.com\/ .*https:\/\/docs\.example\.net\//));
  it('shows the pages of a crawl', async () => {
    const words = await clean('browser', 'crawl', CRAWLS.done);
    expect(words).toMatch(/Pages done .*Getting started .*The website does not allow it in robots.txt .*HTTP 503/);
    expect(await clean('browser', 'crawl', CRAWLS.other)).toContain('reached a limit of your plan');
  });
  it('lists browsers, and keeps no address that controls one', async () => {
    const words = await clean('browser', 'browsers');
    expect(words).toMatch(/Open now .*In use .*Earlier .*pdf-invoices .*Recorded/);
    expect(cached).not.toContain('jwt');
    const id = mock.db.lookup.open[0].sessionId;
    expect(await clean('browser', 'browsers', id)).toMatch(/Tabs Made-up shop .*Watch .*Take over/);
    expect(cached).not.toContain('jwt');
  });
  it('loads a recording only when somebody asks', async () => { expect(await clean('browser', 'browsers', PAST[0])).toContain('Load recording'); expect(cached).not.toContain('shop.example.com/login'); });
  it.each(['page', 'crawl'])('has the form %s with the price before the click', async (tab) => expect(await clean('browser', tab)).toMatch(/Workers Free/));
});

describe('Workers for Platforms', () => {
  it('shows figures of a namespace and its most used Workers', async () => expect(await clean('platforms', 'production')).toMatch(/Requests [\d.,K]+ .*Most used Workers .*customer-1024-storefront .*Exception in the code/));
  it('offers to delete by tag', async () => { expect(await clean('platforms', 'production', '~workers')).toMatch(/Delete by tag .*customer-2001/); expect(await clean('platforms', 'production', '~settings')).toContain('Delete all Workers of a customer'); });
  it('shows figures, logs, settings and code of one Worker', async () => {
    expect(await clean('platforms', 'production', 'customer-2001')).toMatch(/CPU time .*Median/);
    expect(await clean('platforms', 'production', 'customer-2001', 'logs')).toContain('Keep logs');
    expect(await clean('platforms', 'production', 'customer-2001', 'settings')).toContain('Variables and secrets');
  });
  it('explains a namespace that nobody uses', async () => expect(await clean('platforms', 'first-try')).toContain('Nobody used these Workers'));
});
