import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createElement, type FunctionComponent } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { CloudflareClient } from '../../src/main/client';
import type { Row } from '../../src/renderer/src/lib/resource';
import { startMock, TOKEN } from '../mock/server.mjs';

/** Draws the pages of Workers AI, AI Search and Vectorize without a window, with answers from the mock server. */
const at = vi.hoisted(() => ({ parts: ['home'] as string[] }));
vi.mock('../../src/renderer/src/lib/route', () => ({ useRoute: () => at.parts, go: () => {} }));

let mock: Awaited<ReturnType<typeof startMock>>, show: (route: string, account?: number) => Promise<string>, asked: string[] = [];

beforeAll(async () => {
  mock = await startMock();
  const cloudflare = new CloudflareClient(() => TOKEN, mock.base);
  (globalThis as Row).window = { slopflare: { request: (req: Parameters<CloudflareClient['request']>[0]) => cloudflare.request(req), onUpload: () => () => {} } };
  const { Section } = await import('../../src/renderer/src/pages/section');
  const { WorkersAi } = await import('../../src/renderer/src/pages/ai-home');
  const { AccountContext } = await import('../../src/renderer/src/lib/account');
  show = async (route, account = 0) => {
    at.parts = route.split('/').map(decodeURIComponent);
    const [page, tab, child, sub, more] = at.parts, from = mock.log.length;
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, retryOnMount: false, staleTime: Infinity } } });
    const body = page === 'ai' ? createElement(WorkersAi) : createElement(Section as FunctionComponent<Row>, { page, tab, child, sub, more });
    const draw = () => renderToStaticMarkup(createElement(QueryClientProvider, { client }, createElement(AccountContext.Provider, { value: mock.db.accounts[account] as never }, body)));
    let html = draw();
    for (let round = 0; round < 8; round++) {
      const waiting = client.getQueryCache().getAll().filter((q) => q.state.status === 'pending' && typeof q.options.queryFn === 'function' && (q.options as { enabled?: boolean }).enabled !== false);
      if (!waiting.length) { asked = mock.log.slice(from).map((r) => `${r.method} ${r.path}`); return html; }
      await Promise.all(waiting.map((q) => q.fetch().catch(() => {})));
      html = draw();
    }
    throw new Error('still asking');
  };
});
afterAll(() => mock.close());
afterEach(() => { mock.db.refuse = undefined; });

const text = (html: string) => html.replace(/<(svg|style)\b.*?<\/\1>/gs, '').replace(/<[^>]+>/g, ' ').replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/\s+/g, ' ');
const ODD = /\bundefined\b|\bNaN\b|\[object Object\]|Invalid Date|No mock route/;
const HELP = 'ai-search/ai-search/default/help-pages', SHOP = 'vectorize/vectorize/product-search';

describe('every page', () => {
  it.each([
    ['ai', 'On Cloudflare'], ['ai/usage', 'of 10K free neurons'], ['ai/others', 'Writer 5'], ['ai/anthropic%2Fwriter-5', 'Every run costs money'], ['ai/anthropic%2Fwriter-5/code', 'Worker needs a binding'], ['ai/%40cf%2Fmeta%2Fllama-3.3-70b-instruct-fp8-fast', 'Try it'], ['ai/%40cf%2Fmeta%2Fllama-3.3-70b-instruct-fp8-fast/code', 'Use it in an app'],
    ['ai-search', 'help-pages'], ['ai-search/ai-search', 'help-centre'], ['ai-search/ai-search/help-centre', 'help-pages'], [HELP, 'Searches'], [`${HELP}/try`, 'See what your visitors would find'], [`${HELP}/files`, 'how-to-return.md'], [`${HELP}/files/error`, 'The page answered with status 404'], [`${HELP}/runs`, 'After the new return policy'], [`${HELP}/public`, 'c1a2b3d4-5e6f-4a7b-8c9d-0e1f2a3b4c5d.search.ai.cloudflare.com/search'], [`${HELP}/settings`, 'Pick up changes by itself'],
    ['ai-search/ai-search/default/support-articles', 'could not be indexed'], ['ai-search/ai-search/default/support-articles/settings', 'SELECT id, title'], ['ai-search/ai-search/default/team-files', 'Everything is indexed'], ['ai-search/ai-search/default/team-files/runs', 'need no runs'], ['ai-search/ai-search/default/team-files/public', 'Only you can search here'], ['ai-search/ai-search/default/new-project', 'Nothing is indexed yet'], ['ai-search/ai-search/default/new-project/files', 'No files yet'],
    ['vectorize', 'product-search'], [SHOP, 'dimensions searched'], [`${SHOP}/try`, 'See what your app would find'], [`${SHOP}/vectors`, 'trail-shoe-1000'], [`${SHOP}/filters`, 'in_stock'], ['vectorize/vectorize/faces', 'Nothing to find yet'], ['vectorize/vectorize/faces/try', 'A stored vector'], ['vectorize/vectorize/support-articles/filters', 'No filters yet'],
  ])('%s', async (route, words) => {
    const html = await show(route), shown = text(html);
    expect(shown).toContain(words);
    expect(html).not.toContain('role="alert"');
    expect(shown).not.toMatch(ODD);
  });
  it.each(['ai/usage', 'ai/others', 'ai-search', 'vectorize'])('%s is calm in an account that never used it', async (route) => {
    const html = await show(route, 1);
    expect(html).not.toContain('role="alert"');
    expect(text(html)).not.toMatch(ODD);
  });
  it.each([['ai-search/ai-search/default/gone', 'This instance no longer exists'], ['vectorize/vectorize/gone', 'This index no longer exists']])('%s says that it is gone', async (route, words) => expect(text(await show(route))).toContain(words));
  it.each([[HELP, 'AI Search'], [`${HELP}/files`, 'AI Search'], [SHOP, 'Vectorize'], ['ai/others', 'Workers AI']])('%s names the permission that is missing', async (route, name) => {
    mock.db.refuse = /\/(ai-search\/.*|vectorize\/.*|ai\/models)$/;
    const shown = text(await show(route));
    expect(shown).toContain('permission');
    expect(shown).toContain(name);
  });
});

describe('what is private', () => {
  it('loads no text of a file, no question and no vector by itself', async () => {
    for (const route of [`${HELP}/files`, `${HELP}/public`, `${HELP}/runs`, `${SHOP}/vectors`, `${SHOP}/try`]) {
      await show(route);
      expect(asked.filter((r) => /chunks|logs|download|get_by_ids|query$/.test(r)), route).toEqual([]);
      expect(asked.filter((r) => /POST .*(\/run|search|completions)$/.test(r)), route).toEqual([]);
    }
    expect(mock.log.some((r) => String(r.body?.query).includes('AiSearchQuestions'))).toBe(false);
  });
});
