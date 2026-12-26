// Browser Run beyond single pages: parts, data, crawls, tabs of open browsers, recordings and figures.
import { createHash } from 'node:crypto';
import { answer, chance, hours, roll } from '../figures.mjs';

const DAY = 86_400_000;
const uuid = (seed) => createHash('md5').update(`browser ${seed}`).digest('hex').replace(/^(.{8})(.{4}).(.{3}).(.{3})(.{12}).*$/, '$1-$2-4$3-8$4-$5');
export const CRAWLS = { done: uuid('crawl done'), other: uuid('crawl other') };
/** The first one was recorded, the others were not. */
export const PAST = Array.from({ length: 14 }, (_, i) => uuid(`session ${i}`));

const TOPICS = ['Getting started', 'Prices', 'Delivery and returns', 'How to change an order', 'Payment methods', 'Gift cards', 'Privacy', 'Contact'];
const page = (host, i) => ({ id: i, url: `https://${host}/${i ? `help/${TOPICS[i % TOPICS.length].toLowerCase().replaceAll(' ', '-')}${i >= TOPICS.length ? `-${i}` : ''}` : ''}`, title: `${TOPICS[i % TOPICS.length]}${i >= TOPICS.length ? ` ${i}` : ''}` });
function record(host, i, formats) {
  const { id, url, title } = page(host, i), base = { id, url };
  if (i === 5) return { ...base, status: 'disallowed', outcome: 'robots_disallowed' };
  if (i === 7) return { ...base, status: 'errored', outcome: 'page_error', metadata: { status: 503, url } };
  if (i % 11 === 10) return { ...base, status: 'skipped' };
  return { ...base, status: 'completed', outcome: 'success', metadata: { status: 200, title, url }, ...(formats.includes('markdown') ? { markdown: `# ${title}\n\nThis is a made-up page about ${title.toLowerCase()}.\n\n- First point\n- Second point\n` } : {}), ...(formats.includes('html') ? { html: `<!doctype html><title>${title}</title><h1>${title}</h1>` } : {}), ...(formats.includes('links') ? { links: [page(host, i + 1).url, page(host, i + 2).url] } : {}) };
}

/** A visit to a made-up shop, as rrweb writes it down. */
function recording(t) {
  const node = { type: 0, id: 1, childNodes: [{ type: 2, id: 2, tagName: 'html', attributes: {}, childNodes: [{ type: 2, id: 3, tagName: 'body', attributes: {}, childNodes: [{ type: 2, id: 4, tagName: 'input', attributes: { name: 'email' }, childNodes: [] }, { type: 2, id: 5, tagName: 'button', attributes: {}, childNodes: [{ type: 3, id: 6, textContent: 'Sign in' }] }, { type: 2, id: 7, tagName: 'a', attributes: {}, childNodes: [{ type: 3, id: 8, textContent: 'All orders' }] }] }] }] };
  const e = (at, type, data) => ({ type, data, timestamp: t + at }), meta = (at, href) => e(at, 4, { href, width: 1440, height: 900 });
  return [meta(0, 'https://shop.example.com/login'), e(20, 2, { node }), ...Array.from({ length: 9 }, (_, i) => e(900 + i * 80, 3, { source: 5, id: 4, text: '*'.repeat(i + 1) })), e(1900, 3, { source: 2, type: 2, id: 5 }), meta(2600, 'https://shop.example.com/account'), e(2620, 2, { node }), e(2700, 6, { plugin: 'rrweb/console@1', payload: { level: 'error', payload: ['"Could not load the list of orders"'], trace: [] } }), e(3400, 3, { source: 1, positions: [] }), e(4100, 3, { source: 2, type: 2, id: 7 })];
}
const entry = (t, at, method, url, status, mimeType, size, time) => ({ startedDateTime: new Date(t + at).toISOString(), time, request: { method, url, headers: [{ name: 'cookie', value: 'made-up=1' }] }, response: { status, statusText: '', content: { size, mimeType }, bodySize: size, _transferSize: size } });

export default async function ({ is, A, q, body, path, db, ok, fail, send }) {
  if (!path.includes('/browser-run/') || db.lookup?.browser === 'refused') return false;
  const s = (db.browser ??= { jobs: new Map([[CRAWLS.done, { host: 'help.example.com', total: 34, started: Date.now() - 2 * DAY, formats: ['markdown', 'links'], render: true }], [CRAWLS.other, { host: 'docs.example.net', total: 12, started: Date.now() - 5 * DAY, formats: ['html'], render: false, status: 'cancelled_due_to_limits' }]]), made: 0 });
  let m;
  if (is(`POST ${A}/browser-run/scrape`)) {
    if (!body?.url || !body.elements?.length || body.formats) return fail(400, 7001, 'elements: at least one is needed'), true;
    const meta = { status: 200, title: 'Made-up shop', finalUrl: body.url }, box = { height: 30, width: 400, top: 0, left: 0 };
    return send(200, { success: true, errors: [], meta, result: body.elements.map(({ selector }) => ({ selector, results: selector === '.missing' ? [] : selector.startsWith('a') ? [['Shoes', '/shoes'], ['Bags', '/bags']].map(([text, href]) => ({ text, html: text, attributes: [{ name: 'href', value: `https://shop.example.com${href}` }], ...box })) : ['Winter sale', 'New in the shop', 'Gifts for everybody'].map((text) => ({ text, html: `<b>${text}</b>`, attributes: [], ...box })) })) }), true;
  }
  if (is(`POST ${A}/browser-run/json`)) {
    if (!body?.url || (!body.prompt && !body.response_format)) return fail(400, 7001, 'prompt or response_format is needed'), true;
    return send(200, { success: true, errors: [], meta: { status: 200, title: 'Made-up shop' }, result: { products: [{ name: 'Rain jacket', price: 89, in_stock: true }, { name: 'Wool hat', price: 24.5, in_stock: false }] } }), true;
  }
  if (is(`POST ${A}/browser-run/crawl`)) {
    if (!body?.url || !(body.limit >= 1 && body.limit <= 100_000) || body.crawlPurposes?.includes('ai-train') && body.url.includes('docs.')) return fail(400, 7001, 'The robots.txt of this website does not allow the purpose ai-train.'), true;
    const id = uuid(`crawl new ${++s.made}`);
    s.jobs.set(id, { host: new URL(body.url).hostname, total: Math.min(body.limit, 26), started: Date.now(), formats: body.formats ?? ['html'], render: body.render !== false, live: true });
    return ok(id), true;
  }
  if ((m = is(`(GET|DELETE) ${A}/browser-run/crawl/([\\w-]+)`))) {
    const job = s.jobs.get(m[3]);
    if (!job) return fail(404, 7003, 'Crawl job not found'), true;
    if (m[1] === 'DELETE') { job.stopped = Date.now(); return ok({ job_id: m[3], message: 'Crawl job cancelled' }), true; }
    // About two pages in a second.
    const seen = job.live ? Math.min(job.total, Math.floor(((job.stopped ?? Date.now()) - job.started) / 450)) : job.total;
    const all = Array.from({ length: job.total }, (_, i) => (i < seen ? record(job.host, i, job.formats) : { id: i, url: page(job.host, i).url, status: job.stopped ? 'cancelled' : 'queued' })), want = q.get('status'), list = want ? all.filter((r) => r.status === want) : all;
    const at = Number(q.get('cursor') ?? 0), per = Number(q.get('limit') ?? 50), skipped = all.filter((r) => r.status === 'skipped').length;
    return ok({ id: m[3], status: job.status ?? (job.stopped ? 'cancelled_by_user' : seen < job.total ? 'running' : 'completed'), total: job.total - skipped, finished: seen - skipped, skipped, browserSecondsUsed: job.render ? seen * 2.7 : 0, robots: [{ origin: `https://${job.host}`, state: 'available', status: 200 }], records: list.slice(at, at + per), ...(at + per < list.length ? { cursor: String(at + per) } : {}) }), true;
  }
  if ((m = is(`GET ${A}/browser-run/devtools/browser/([\\w-]+)/json/list`))) {
    if (!db.lookup?.open?.some((x) => x.sessionId === m[2])) return fail(404, 6003, 'Session not found'), true;
    return send(200, [{ id: 'A1B2C3D4E5F6', type: 'page', title: 'Made-up shop', url: 'https://shop.example.com/checkout', devtoolsFrontendUrl: 'https://live.browser.run/ui/view?wss=made-up&jwt=made-up', webSocketDebuggerUrl: 'wss://live.browser.run/made-up?jwt=made-up' }, { id: 'F6E5D4C3B2A1', type: 'page', title: '', url: 'about:blank' }, { id: '99', type: 'service_worker', title: 'sw', url: 'https://shop.example.com/sw.js' }]), true;
  }
  if ((m = is(`POST ${A}/browser-run/devtools/browser/([\\w-]+)/live_view`))) {
    const { mode, expiresInMs, targetId, guardrails } = body ?? {};
    if (!['tab', 'full', 'devtools'].includes(mode) || !(expiresInMs >= 60_000 && expiresInMs <= 3_600_000) || !/^[a-fA-F0-9]+$/.test(targetId)) return fail(400, 6001, 'Invalid request'), true;
    return send(200, { id: targetId, options: { mode, ...(guardrails ? { guardrails } : {}) }, devtoolsFrontendUrl: `https://live.browser.run/ui/view?mode=${mode}&jwt=made-up-secret`, webSocketDebuggerUrl: 'wss://live.browser.run/made-up' }), true;
  }
  if ((m = is(`GET ${A}/browser-run/devtools/session/([\\w-]+)`))) {
    const open = db.lookup?.open?.find((x) => x.sessionId === m[2]), i = PAST.indexOf(m[2]);
    return send(200, open ?? (i < 0 ? null : { sessionId: m[2], startTime: startOf(i), endTime: startOf(i) + lengthOf(i), closeReason: 1, closeReasonText: 'NormalClosure' })), true;
  }
  if ((m = is(`GET ${A}/browser-run/recording/([\\w-]+)(/network)?`))) {
    if (m[2] !== PAST[0]) return fail(404, 7004, 'Recording not found'), true;
    const t = startOf(0);
    if (!m[3]) return ok({ sessionId: m[2], duration: 4380, events: { 'target-1': recording(t), 'target-2': [{ type: 4, data: { href: 'https://shop.example.com/terms', width: 1440, height: 900 }, timestamp: t }] } }), true;
    if (!q.get('target')) return fail(400, 7001, 'target is needed'), true;
    return send(200, { log: { version: '1.2', entries: q.get('target') === 'target-1' ? [entry(t, 0, 'GET', 'https://shop.example.com/login', 200, 'text/html; charset=utf-8', 14_200, 182), entry(t, 210, 'GET', 'https://shop.example.com/app.js', 200, 'text/javascript', 88_400, 96), entry(t, 1950, 'POST', 'https://shop.example.com/api/login', 200, 'application/json', 310, 240), entry(t, 2680, 'GET', 'https://shop.example.com/api/orders', 502, 'application/json', 120, 1010)] : [] } }), true;
  }
  return false;
}

const START = Date.now();
const startOf = (i) => START - 3 * 3_600_000 - i * 1.7 * DAY, lengthOf = (i) => 9000 + Math.round(roll(`length ${i}`) * 140_000);
const facts = {
  browserRenderingBrowserTimeUsageAdaptiveGroups: () => hours().flatMap(({ t, busy }) => { const n = Math.round(5 * busy * (0.5 + chance(`time ${t}`))); return n ? [{ t, n, d: {}, v: { totalSessionDurationMs: n * (4000 + 9000 * chance(`each ${t}`)) } }] : []; }),
  browserRenderingApiAdaptiveGroups: () => [
    ...hours().flatMap(({ t, busy }) => [['snapshot', 3], ['markdown', 2], ['crawl', 1], ['pdf', 0.6]].flatMap(([endpoint, size]) => { const n = Math.round(size * busy * (0.4 + 1.2 * chance(`${endpoint} ${t}`))); return n ? [{ t, n, d: { endpoint, crawlJobId: '', targetUrl: '' }, v: {} }] : []; })),
    ...[[CRAWLS.done, 'https://help.example.com/', 2], [CRAWLS.other, 'https://docs.example.net/', 5]].flatMap(([crawlJobId, targetUrl, days]) => [{ t: Date.now() - days * DAY, n: 1, d: { endpoint: 'crawl', crawlJobId, targetUrl }, v: {} }, { t: Date.now() - days * DAY + 3_700_000, n: 4, d: { endpoint: 'crawl', crawlJobId, targetUrl: '' }, v: {} }]),
  ],
  browserRenderingBindingSessionsAdaptiveGroups: () => hours().flatMap(({ t, busy }) => (busy > 0.4 ? [{ t, n: 1, d: {}, v: { maxConcurrentSessions: 1 + Math.round(4 * chance(`once ${t}`)) } }] : [])),
  browserRenderingEventsAdaptiveGroups: () => hours().flatMap(({ t, busy }) => { const n = Math.round(4 * busy * chance(`events ${t}`)); return n ? [{ t, n, d: { scriptName: ['pdf-invoices', 'price-watch', ''][Math.floor(chance(`who ${t}`) * 3)], browserCloseReason: ['NormalClosure', 'BrowserIdle', 'NormalClosure', 'ChromiumCrashed', '-1'][Math.floor(chance(`why ${t}`) * 5)] }, v: { sessionIdCount: n } }] : []; }),
};
export function graphql(query, variables, db) {
  const mine = variables.account === db.accounts[0].id;
  if (/query BrowserSessions\b/.test(query)) {
    const sessions = PAST.map((sessionId, i) => ({ max: { finalBrowserCloseReason: ['1', 'BrowserIdle', '4'][i % 3], latestBrowserEndTime: new Date(startOf(i) + lengthOf(i)).toISOString() }, min: { earliestBrowserStartTime: new Date(startOf(i)).toISOString() }, dimensions: { sessionId, scriptName: ['pdf-invoices', 'price-watch', ''][i % 3], recordingMode: i ? 'disabled' : 'enabled' } }));
    return { viewer: { accounts: [{ sessions: mine ? sessions : [] }] } };
  }
  return /query Browser(Use|Crawls)\b/.test(query) ? answer(query, variables, facts, mine && !db.browser?.quiet) : undefined;
}
