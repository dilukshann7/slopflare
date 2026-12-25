import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createElement, type FunctionComponent } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { CloudflareClient } from '../../src/main/client';
import { SEEDS } from '../mock/seeds.mjs';
import { startMock, TOKEN } from '../mock/server.mjs';

vi.mock('../../src/renderer/src/lib/route', () => ({ useRoute: () => ['home'], go: () => {} }));
// Uploads on their way need a window.
vi.mock('../../src/renderer/src/pages/uploads', () => ({ UploadVideo: () => null, VideoUploads: () => null }));

/** Draws the pages of Stream, Images and Realtime without a window, with answers from the mock server. */
type Mock = Awaited<ReturnType<typeof startMock>>;
let mock: Mock;
let show: (page: string, tab?: string, child?: string, sub?: string) => Promise<string>;
let cached = '';

beforeAll(async () => {
  mock = await startMock();
  const account = mock.db.accounts[0], cloudflare = new CloudflareClient(() => TOKEN, mock.base);
  Object.assign(globalThis, { window: { slopflare: { request: (req: Parameters<CloudflareClient['request']>[0]) => cloudflare.request(req), onUpload: () => () => {}, onDownload: () => () => {}, data: { onMove: () => () => {} } } } });
  const { Section } = await import('../../src/renderer/src/pages/section');
  const { AccountContext } = await import('../../src/renderer/src/lib/account');
  show = async (page, tab, child, sub) => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, retryOnMount: false, staleTime: Infinity } } });
    const draw = () => renderToStaticMarkup(createElement(QueryClientProvider, { client }, createElement(AccountContext.Provider, { value: account as never }, createElement(Section as FunctionComponent<Record<string, unknown>>, { page, tab, child, sub }))));
    let html = draw();
    for (let round = 0; round < 6; round++) {
      const waiting = client.getQueryCache().getAll().filter((q) => q.state.status === 'pending' && q.options.queryFn && (q.options as { enabled?: boolean }).enabled !== false);
      if (!waiting.length) break;
      await Promise.all(waiting.map((q) => q.fetch().catch(() => {})));
      html = draw();
    }
    cached = JSON.stringify(client.getQueryCache().getAll().map((q) => [q.queryKey, q.state.data]));
    return html;
  };
});
afterAll(() => mock.close());
beforeEach(() => { mock.db.refuseMedia = undefined; });

const text = (html: string) => html.replace(/<(svg|style)\b.*?<\/\1>/gs, '').replace(/<[^>]+>/g, ' ').replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/\s+/g, ' ');
const ODD = /\bundefined\b|\bNaN\b|\[object Object\]|Invalid Date|No mock route/;
const idOf = (page: string, tab: string, n = 0) => { const row = (SEEDS as Record<string, { id?: string; uid?: string }[]>)[`${page}/${tab}`][n]; return row.uid ?? row.id!; };
const clean = async (...at: Parameters<typeof show>) => { const html = await show(...at); expect(html).not.toContain('role="alert"'); expect(text(html)).not.toMatch(ODD); return text(html); };

describe('Stream', () => {
  it('lists videos and says that there are more', async () => {
    const words = await clean('stream', 'videos');
    expect(words).toContain('Welcome tour');
    expect(words).toMatch(/50 of 81 videos\. .*Load more/);
  });
  it('shows a video with its addresses', async () => {
    const words = await clean('stream', 'videos', idOf('stream', 'videos'));
    for (const part of ['1920 × 1080', '1:34', 'tour-team', 'Show it on your website', 'HLS, for your own player']) expect(words).toContain(part);
  });
  it('gives no plain address for a private video', async () => {
    const id = idOf('stream', 'videos', 1), words = await clean('stream', 'videos', id);
    expect(words).toContain('Link for this private video');
    expect(words).not.toContain(`${id}/watch`);
  });
  it('explains why a video failed', async () => {
    const html = await show('stream', 'videos', idOf('stream', 'videos', 3));
    expect(text(html)).toMatch(/not recognized as a valid video file\..*Export it again/);
  });
  it.each(['files', 'settings', 'metrics'])('shows the tab %s of a video', async (sub) => { await clean('stream', 'videos', idOf('stream', 'videos'), sub); });
  it('shows figures by video name', async () => {
    const words = await clean('stream', 'analytics');
    for (const part of ['Minutes delivered', 'Viewers', 'Waiting while playing', 'Welcome tour', 'Main stage', 'Sri Lanka', 'tour-team']) expect(words).toContain(part);
  });
  it('keeps no key of a live input, neither on the page nor in memory', async () => {
    const html = await show('stream', 'live', idOf('stream', 'live'));
    expect(text(html)).toMatch(/Live now.*Connect your encoder.*Hidden\. Everybody who has it can send/);
    expect(html + cached).not.toMatch(/made-up-(stream-key|passphrase|whip|play)/);
  });
  it.each([['health', 'Time between keyframes'], ['recordings', 'Main stage, 3 December'], ['outputs', 'rtmp://a.rtmp.youtube.example/live2'], ['settings', 'Make new keys']])('shows the tab %s of a live input', async (sub, part) => expect(await clean('stream', 'live', idOf('stream', 'live'), sub)).toContain(part));
  it('never keeps the secret of the webhook', async () => {
    expect(await clean('stream', 'settings')).toContain('https://hooks.example.com/stream');
    expect(cached).not.toContain('made-up-webhook-secret');
  });
  it('explains a missing permission', async () => {
    mock.db.refuseMedia = /\/stream/;
    expect(text(await show('stream', 'videos'))).toMatch(/Stream/);
    expect(await show('stream', 'videos', idOf('stream', 'videos'))).toContain('role="alert"');
  });
});

describe('Images', () => {
  it('lists pictures and offers more', async () => expect(await clean('images', 'images')).toMatch(/team-photo\.jpg.*60 of 41,280 pictures\. .*Load more/));
  it('shows a picture with its sizes and details', async () => {
    const words = await clean('images', 'images', idOf('images', 'images'));
    for (const part of ['photographer', 'Ann Example', '160 × 160', 'Any width']) expect(words).toContain(part);
  });
  it('opens a picture whose ID has slashes', async () => expect(await clean('images', 'images', 'brand/logo-mark')).toContain('acme/brand/logo-mark/w=800'));
  it('offers a signed link for a private picture, and keeps no key', async () => {
    expect(await clean('images', 'images', idOf('images', 'images', 3))).toMatch(/Link for this private picture.*needs a signature/);
    expect(cached).not.toContain('made-up-images-key');
  });
  it.each([['settings', 'Any size in the address'], ['analytics', 'shop.example.com'], ['transformations', 'Unique transformations this month']])('shows the part %s', async (tab, part) => { expect(await clean('images', tab)).toContain(part); expect(cached).not.toContain('made-up-images-key'); });
  it('says which websites a domain takes pictures from', async () => expect(await clean('images', 'transformations')).toMatch(/example\.com On example\.com, \*\.example\.com, images\.example\.net\/shop/));
});

describe('Realtime', () => {
  it('compares both lists with what is free', async () => { for (const tab of ['realtime', 'turn']) expect(await clean('realtime', tab)).toMatch(/Sent to people this month.*By apps.*By TURN/); });
  it.each([['realtime', 'By kind'], ['turn', 'Connections at the same time']])('shows the figures of %s', async (tab, part) => expect(await clean('realtime', tab, idOf('realtime', tab))).toContain(part));
  it('offers a new secret for an app, and not for a TURN key', async () => {
    expect(await clean('realtime', 'realtime', idOf('realtime', 'realtime'), 'settings')).toContain('Make new secret');
    expect(await clean('realtime', 'turn', idOf('realtime', 'turn'), 'settings')).not.toContain('Make new secret');
  });
  it('shows the free minutes of RealtimeKit', async () => expect(await clean('realtime', 'kit')).toMatch(/Audio and video.*10,000 min a month.*Online classroom/));
  it.each([['usage', 'Minutes in sessions'], ['sessions', '25 of 61 sessions'], ['meetings', 'Parents evening'], ['recordings', 'Ready'], ['settings', 'Attendance']])('shows the tab %s of an app', async (sub, part) => expect(await clean('realtime', 'kit', idOf('realtime', 'kit'), sub)).toContain(part));
  it('loads no names of people with the list of sessions', async () => { await show('realtime', 'kit', idOf('realtime', 'kit'), 'sessions'); expect(cached).not.toContain('Ann Example'); });
  it('says when an app was never used', async () => expect(await clean('realtime', 'kit', idOf('realtime', 'kit', 2), 'sessions')).toContain('No sessions yet'));
});
