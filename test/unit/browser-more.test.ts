import { describe, expect, it } from 'vitest';
import { closedBecause, costOf, crawlLines, crawlRequest, dataRequest, happened, inOne, isViewer, minutes, networkOf, NEW_CRAWL, outcomeOf, pastSessions, readFound, readShape, savedPages, scrapeRequest, tabsOf, type PartsForm, type SessionGroup } from '../../src/renderer/src/lib/browser-more';
import { NEW_RUN } from '../../src/renderer/src/lib/browser-run';
import { onlyTag, partIn, sameNames, tagsOf, toDelete, wordFor } from '../../src/renderer/src/lib/platforms';

const form: PartsForm = { ...NEW_RUN, address: 'example.com', selectors: 'h1\n\n h1 \n.price', question: ' What? ', shape: '' };
const body = (asked: ReturnType<typeof scrapeRequest>) => ('body' in asked ? asked.body : asked.problem);

describe('parts of a page', () => {
  it('are asked for once each, without formats that this action does not know', () => expect(body(scrapeRequest(form))).toEqual({ url: 'https://example.com/', viewport: { width: 1440, height: 900 }, gotoOptions: { waitUntil: 'load' }, elements: [{ selector: 'h1' }, { selector: '.price' }] }));
  it('need a selector, and an address that Cloudflare can reach', () => {
    expect(body(scrapeRequest({ ...form, selectors: ' ' }))).toMatch(/selector/);
    expect(body(scrapeRequest({ ...form, address: '192.168.1.1' }))).toMatch(/cannot reach/);
  });
  it('are read as one element or as a list', () => {
    const one = { text: ' Hi ', html: '<a>Hi</a>', attributes: [{ name: 'href', value: '/x' }] };
    expect(readFound([{ selector: 'a', results: [one] }, { selector: 'b', results: one }, { selector: 'c' }])).toEqual([{ selector: 'a', items: [{ text: 'Hi', link: '/x', html: '<a>Hi</a>' }] }, { selector: 'b', items: [{ text: 'Hi', link: '/x', html: '<a>Hi</a>' }] }, { selector: 'c', items: [] }]);
    expect(readFound(null)).toEqual([]);
  });
});

describe('data with a model', () => {
  it('has a question, a shape or both', () => {
    expect(body(dataRequest(form))).toMatchObject({ prompt: 'What?' });
    expect(body(dataRequest({ ...form, question: '', shape: '{"type":"object"}' }))).toMatchObject({ response_format: { type: 'json_schema', json_schema: { type: 'object' } } });
    expect(body(dataRequest({ ...form, question: '' }))).toMatch(/Say what/);
  });
  it.each([['', null], ['{', 'string'], ['[]', 'string'], ['{"a":1}', 'string'], ['{"properties":{}}', 'object']])('takes the shape %j', (text, is) => expect(is === null ? readShape(text) : typeof readShape(text)).toBe(is));
});

describe('a crawl', () => {
  const crawl = { ...NEW_CRAWL, address: 'https://example.com/docs' };
  it('asks only for what was chosen', () => expect(body(crawlRequest(crawl))).toEqual({ url: 'https://example.com/docs', limit: 50, formats: ['markdown'], render: false, crawlPurposes: ['search', 'ai-input'], options: { includeSubdomains: false } }));
  it('says which pages', () => expect(body(crawlRequest({ ...crawl, depth: '2', only: 'https://example.com/docs/**', not: '**/old/**', subdomains: true, render: true }))).toMatchObject({ depth: 2, render: true, options: { includeSubdomains: true, includePatterns: ['https://example.com/docs/**'], excludePatterns: ['**/old/**'] } }));
  it.each([[{ limit: '0' }], [{ limit: '100001' }], [{ limit: 'x' }], [{ depth: '-1' }], [{ formats: [] }], [{ purposes: [] }], [{ only: 'x'.repeat(501) }], [{ address: 'localhost' }]])('refuses %j', (change) => expect(typeof body(crawlRequest({ ...crawl, ...change } as never))).toBe('string'));
  it('is known by its first request, whoever started it', () => {
    const seen = (crawlJobId: string, targetUrl: string, datetimeHour: string) => ({ count: 1, dimensions: { crawlJobId, targetUrl, datetimeHour } });
    expect(crawlLines([seen('a', '', '2026-12-20T12:00:00Z'), seen('a', 'https://example.com/', '2026-12-20T10:00:00Z'), seen('', '', '2026-12-20T10:00:00Z')], [{ id: 'b', url: 'https://example.net/', at: Date.parse('2026-12-26') }]).map((l) => [l.id, l.url, new Date(l.at).getUTCHours()])).toEqual([['b', 'https://example.net/', 0], ['a', 'https://example.com/', 10]]);
  });
  it('can be put into one text', () => expect(inOne([{ url: 'https://a.example/', status: 'completed', markdown: '# A\n' }, { url: 'https://a.example/b', status: 'errored' }, { url: 'https://a.example/c', status: 'completed', markdown: 'C' }])).toBe('<!-- https://a.example/ -->\n\n# A\n\n---\n\n<!-- https://a.example/c -->\n\nC'));
  it('says how much of it is in the file', () => {
    const page = (markdown: string | null) => ({ url: 'https://a.example/', status: 'completed', markdown });
    expect(savedPages([page('A'), page(null), page('')], 'a.md')).toBe('1 page saved to a.md. For 2 more, Cloudflare gave no text');
    expect(savedPages([page('A'), page('B')], 'a.md')).toBe('2 pages saved to a.md');
  });
  it('says why a page is missing', () => expect(outcomeOf({ url: '', status: 'errored', outcome: 'page_error', metadata: { status: 403 } })).toBe('The page answered with an error (HTTP 403)'));
});

describe('browser time', () => {
  it('costs something only beyond what is included', () => { expect(costOf(10 * 3_600_000)).toBeNull(); expect(costOf(50 * 3_600_000)).toBeCloseTo(3.6); });
  it('is written in one unit', () => expect([4500, 90_000, 5_400_000].map(minutes)).toEqual(['4.5 s', '1.5 min', '1.5 h']));
});

describe('browsers from before', () => {
  const group = (id: string, reason: string, end = '2026-12-20T10:01:00Z', mode = 'disabled'): SessionGroup => ({ dimensions: { sessionId: id, scriptName: 'w', recordingMode: mode }, max: { finalBrowserCloseReason: reason, latestBrowserEndTime: end }, min: { earliestBrowserStartTime: '2026-12-20T10:00:00Z' } });
  it('are listed once, without those that are open', () => {
    const list = pastSessions([group('a', '-1', '1970-01-01T00:00:00Z'), group('a', '2', undefined, 'enabled'), group('b', '1'), group('', '1')], ['b']);
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ id: 'a', recorded: true, closed: { text: 'Nobody used it', bad: false }, ended: Date.parse('2026-12-20T10:01:00Z') });
  });
  it.each([['4', 'Browser crashed'], ['ChromiumCrashed', 'Browser crashed'], [1, 'Program was done'], ['0', 'Not known'], ['-1', undefined], ['', undefined], [undefined, undefined], ['SomethingNew', 'SomethingNew']])('closed because of %j: %s', (code, text) => expect(closedBecause(code)?.text).toBe(text));
});

describe('a recording', () => {
  const node = { type: 0, id: 1, childNodes: [{ type: 2, id: 2, tagName: 'button', attributes: {}, childNodes: [{ type: 3, id: 3, textContent: ' Sign  in ' }] }, { type: 2, id: 4, tagName: 'input', attributes: { name: 'email' }, childNodes: [] }] };
  it('is told in words', () => expect(happened([
    { type: 4, timestamp: 100, data: { href: 'https://example.com/', width: 800, height: 600 } }, { type: 2, timestamp: 101, data: { node } }, { type: 3, timestamp: 200, data: { source: 5, id: 4 } }, { type: 3, timestamp: 210, data: { source: 5, id: 4 } }, { type: 3, timestamp: 300, data: { source: 2, type: 2, id: 2 } }, { type: 3, timestamp: 310, data: { source: 2, type: 0, id: 2 } },
    { type: 4, timestamp: 320, data: { href: 'https://example.com/' } }, { type: 6, timestamp: 400, data: { plugin: 'rrweb/console@1', payload: { level: 'error', payload: ['"Oh"', '5'] } } }, { type: 3, timestamp: 500, data: { source: 2, type: 2, id: 99 } },
  ]).map((h) => [h.at, h.kind, h.text])).toEqual([[0, 'page', 'https://example.com/'], [100, 'input', 'Filled in field email'], [200, 'click', 'Clicked button Sign in'], [300, 'log', 'Oh 5'], [400, 'click', 'Clicked somewhere']]));
  it('of nothing is empty', () => expect(happened([])).toEqual([]));
  it('lists requests without their headers', () => {
    const lines = networkOf({ log: { entries: [{ startedDateTime: '2026-12-20T10:00:00.000Z', time: 12, request: { method: 'GET', url: 'https://example.com/', headers: [{ name: 'cookie', value: 'secret' }] }, response: { status: 200, content: { mimeType: 'text/html; charset=utf-8', size: 10 }, bodySize: -1 } }, { startedDateTime: '2026-12-20T10:00:01.000Z', time: -1, request: {}, response: { status: 0 } }] } });
    expect(lines).toEqual([{ at: 0, method: 'GET', url: 'https://example.com/', status: 200, type: 'text/html', size: 10, ms: 12 }, { at: 1000, method: 'GET', url: '', status: undefined, type: undefined, size: undefined, ms: undefined }]);
    expect(networkOf(undefined)).toEqual([]);
  });
});

describe('open browsers', () => {
  it('keep no address that controls them', () => expect(JSON.stringify(tabsOf([{ id: 'A', type: 'page', title: 'T', url: 'https://example.com', devtoolsFrontendUrl: 'https://live.browser.run/?jwt=secret' }, { id: 'B', type: 'worker', url: '' }]))).toBe('[{"id":"A","title":"T","url":"https://example.com"}]'));
  it.each([['https://live.browser.run/ui/view?jwt=x', true], ['http://live.browser.run/', false], ['https://live.browser.run.example.com/', false], ['javascript:alert(1)', false], [undefined, false]])('are watched at %s: %s', (url, ok) => expect(isViewer(url)).toBe(ok));
});

describe('deleting the Workers of a customer', () => {
  const row = (id: string, ...tags: string[]) => ({ script: { id, tags } });
  it('never asks without a tag, or for more than one', () => { for (const tag of ['', ' ', 'a,b', 'a&b']) expect(() => onlyTag(tag)).toThrow(); expect(onlyTag('customer:12')).toBe('customer:12:yes'); });
  it('stops if Cloudflare names a Worker without the tag', () => {
    expect(toDelete([row('b', 'x'), row('a', 'x', 'y')], 'x')).toEqual(['a', 'b']);
    expect(() => toDelete([row('b', 'x'), row('a', 'y')], 'x')).toThrow(/a, which does not have this tag/);
    expect(() => toDelete([{ script: {} }], 'x')).toThrow(/without a name/);
  });
  it('notices every change of the list', () => { expect(sameNames(['a', 'b'], ['a', 'b'])).toBe(true); expect(sameNames(['a'], ['a', 'b'])).toBe(false); expect(sameNames(['a', 'c'], ['a', 'b'])).toBe(false); });
  it('offers the tags that exist, the most common first', () => expect(tagsOf([row('a', 'x', 'x'), row('b', 'y', 'x'), { script: { id: 'c', tags: null } }])).toEqual([{ tag: 'x', count: 2 }, { tag: 'y', count: 1 }]));
  it('has a word to type that somebody can type', () => expect([wordFor('customer-1'), wordFor('x'.repeat(41))]).toEqual(['customer-1', 'delete']));
  it('tells a tab of a namespace from a Worker', () => expect([partIn('~settings'), partIn('settings'), partIn(undefined)]).toEqual(['settings', undefined, undefined]));
});
