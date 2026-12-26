import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createElement as h, type ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { CloudflareClient } from '../../src/main/client';
import { readRun } from '../../src/renderer/src/lib/browser-run';
import { startMock, TOKEN } from '../mock/server.mjs';

/** Draws the real pages without a window, with answers from the mock server. A change is kept here, so that a test can carry it out. */
type Change = { run: (vars?: unknown) => Promise<unknown>; options: { inline?: boolean; onDone?: () => void } };
const seen = vi.hoisted(() => ({ go: vi.fn(), changes: [] as unknown[] }));
vi.mock('../../src/renderer/src/lib/route', () => ({ useRoute: () => ['home'], go: seen.go }));
vi.mock('../../src/renderer/src/lib/api', async (load) => ({
  ...(await load<object>()),
  useAction: (run: Change['run'], options: Change['options']) => { seen.changes.push({ run, options }); return { isPending: false, error: null, mutate: () => {}, reset: () => {} }; },
}));

let mock: Awaited<ReturnType<typeof startMock>>, client: QueryClient, account: { id: string };
let pages: typeof import('../../src/renderer/src/pages/fine-tunes') & typeof import('../../src/renderer/src/pages/lookup') & typeof import('../../src/renderer/src/pages/browser-run') & typeof import('../../src/renderer/src/pages/url-scanner');
let draw: (page: ReactElement) => string;
beforeAll(async () => {
  mock = await startMock();
  account = mock.db.accounts[0];
  const cloudflare = new CloudflareClient(() => TOKEN, mock.base);
  vi.stubGlobal('window', { slopflare: { request: (req: Parameters<CloudflareClient['request']>[0]) => cloudflare.request(req) } });
  vi.stubGlobal('location', { hash: '#/fine-tunes' });
  pages = { ...(await import('../../src/renderer/src/pages/fine-tunes')), ...(await import('../../src/renderer/src/pages/lookup')), ...(await import('../../src/renderer/src/pages/browser-run')), ...(await import('../../src/renderer/src/pages/url-scanner')) };
  const { AccountContext } = await import('../../src/renderer/src/lib/account');
  draw = (page) => renderToStaticMarkup(h(QueryClientProvider, { client }, h(AccountContext.Provider, { value: account as never }, page)));
});
afterAll(() => mock.close());
beforeEach(() => {
  client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 30_000 } } });
  seen.go.mockClear();
  seen.changes.length = 0;
  mock.db.lookup = undefined;
});

describe('a fine-tuned model that the list does not have', () => {
  const GONE = 'no longer exists', LOADING = 'aria-label="Loading"';
  const key = () => ['fine-tunes', account.id], page = () => draw(h(pages.FineTunes, { id: 'new' }));

  it('is only called gone by a list that is new', () => {
    client.setQueryData(key(), []);
    expect(page()).toContain(GONE);
  });
  it('is waited for while the list is loaded again, as right after it was made', () => {
    client.setQueryData(key(), [], { updatedAt: Date.now() - 60_000 });
    const html = page();
    expect(html).toContain(LOADING);
    expect(html).not.toContain(GONE);
  });
  it('is not called gone when the list could not be loaded again', async () => {
    client.setQueryData(key(), []);
    await client.fetchQuery({ queryKey: key(), queryFn: () => Promise.reject(new Error('No connection')), staleTime: 0 }).catch(() => {});
    const html = page();
    expect(html).toContain('No connection');
    expect(html).not.toContain(GONE);
  });
});

describe('something new is opened by the window that made it, which may be closed by then', () => {
  it('a fine-tuned model', async () => {
    const onClose = vi.fn();
    client.setQueryData(['ai-models', account.id], []);
    draw(h(pages.Create, { existing: [], onClose }));
    const [{ run, options }] = seen.changes as Change[];
    // The form is empty here, which the mock would refuse.
    const { request } = window.slopflare;
    window.slopflare.request = (async () => ({ ok: true, status: 200, ms: 1, errors: [], result: { id: 'made-1' } })) as never;
    await run().finally(() => { window.slopflare.request = request; });
    expect(seen.go).not.toHaveBeenCalled();
    expect(options.inline).toBe(true);
    options.onDone!();
    expect(onClose).toHaveBeenCalledOnce();
    expect(seen.go).toHaveBeenCalledExactlyOnceWith('fine-tunes', 'made-1');
  });
  it('a scan', async () => {
    client.setQueryData(['url-scans', account.id, 'apikey:me'], []);
    draw(h(pages.UrlScanner, {}));
    const [{ run, options }] = seen.changes as Change[];
    await run('https://example.com/');
    expect(seen.go).not.toHaveBeenCalled();
    expect(options.inline).toBe(true);
    options.onDone!();
    expect(seen.go).toHaveBeenCalledExactlyOnceWith('url-scanner', expect.stringMatching(/^[\w-]{8,}$/));
  });
});

it('says why no further names came for an address', async () => {
  const page = () => draw(h(pages.Lookup, { item: '192.0.2.1' }));
  page();
  const asked = client.getQueryCache().getAll();
  await Promise.all(asked.map((q) => q.fetch()));
  expect(page()).toContain('50 names.');
  expect(page()).not.toContain('role="alert"');
  mock.db.lookup.intel = 'spent';
  // What the button does.
  await expect(asked.find((q) => q.queryKey.includes('dns'))!.fetch(undefined, { meta: { fetchMore: { direction: 'forward' } } })).rejects.toThrow();
  expect(page()).toMatch(/role="alert">You have used all requests of this month<\/p><div class="table-foot"><span>50 names\./);
});

describe('Browser Run', () => {
  const page = (kept: object) => { client.setQueryData(['browser-run', account.id], kept); return draw(h(pages.BrowserRun, { tab: 'page' })); };
  it('says what happens right below the address, because the options reach out of a small window', () => {
    for (const [kept, text] of [[{ busy: true }, 'Cloudflare is opening the page.'], [{ error: new Error('Refused') }, 'Refused']] as const) {
      const html = page(kept), at = html.indexOf(text);
      expect(at).toBeGreaterThan(html.indexOf('Open page</button>'));
      expect(at).toBeLessThan(html.indexOf('What you get'));
    }
  });
  it('keeps the result below the form', () => {
    const html = page({ run: readRun({ markdown: '# Shop' }, { url: 'https://example.com/', formats: ['markdown'], at: 1, ms: 2 }), without: [] });
    expect(html.indexOf('class="card pad row between run-head"')).toBeGreaterThan(html.indexOf('What you get'));
  });
});
