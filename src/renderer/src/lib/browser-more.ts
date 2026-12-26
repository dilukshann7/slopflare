/** Browser Run: parts of a page, data with AI, whole websites, usage, and what browsers did before. */
import { runRequest, type RunForm } from './browser-run';
import { num } from './format';
import type { Row } from './resource';

/* ---------- Price ---------- */

/** From Cloudflare's page about the prices. */
export const PRICE = { free: 10 * 60_000, included: 10 * 3_600_000, hour: 0.09 };
export const minutes = (ms: number) => (ms < 60_000 ? `${num(ms / 1000)} s` : ms < 3_600_000 ? `${num(ms / 60_000)} min` : `${num(ms / 3_600_000)} h`);
/** What Workers Paid charges for the time of a month. Null within what is included. */
export const costOf = (ms: number) => (ms > PRICE.included ? ((ms - PRICE.included) / 3_600_000) * PRICE.hour : null);
export const dollars = (n: number) => (n > 0 && n < 0.01 ? 'less than $0.01' : `$${n.toFixed(2)}`);

/* ---------- Parts of a page and data ---------- */

export interface PartsForm extends Pick<RunForm, 'address' | 'size' | 'width' | 'height' | 'wait'> { selectors: string; question: string; shape: string }
type Asked = { url: string; risky: boolean; body: Row } | { problem: string };
/** Address, window and waiting time are checked as for a whole page. */
function visit(form: PartsForm): Asked {
  const asked = runRequest({ ...form, formats: ['content'], fullPage: false, paper: 'a4', landscape: false });
  if ('problem' in asked) return asked;
  const { formats: _formats, ...body } = asked.body;
  return { ...asked, body };
}
export const selectorsOf = (text: string) => [...new Set(text.split('\n').map((l) => l.trim()).filter(Boolean))];
export function scrapeRequest(form: PartsForm): Asked {
  const asked = visit(form), selectors = selectorsOf(form.selectors);
  if ('problem' in asked) return asked;
  if (!selectors.length) return { problem: 'Enter at least one CSS selector, such as h1.' };
  return { ...asked, body: { ...asked.body, elements: selectors.map((selector) => ({ selector })) } };
}

/** A JSON schema for the answer. Empty text means none. */
export function readShape(text: string): Row | null | string {
  if (!text.trim()) return null;
  try {
    const value = JSON.parse(text);
    return value && typeof value === 'object' && !Array.isArray(value) && (value.type || value.properties) ? value : 'The shape has to be a JSON schema, such as {"type": "object", "properties": {…}}.';
  } catch { return 'The shape of the answer is not valid JSON.'; }
}
export function dataRequest(form: PartsForm): Asked {
  const asked = visit(form), shape = readShape(form.shape);
  if ('problem' in asked) return asked;
  if (typeof shape === 'string') return { problem: shape };
  if (!form.question.trim() && !shape) return { problem: 'Say what you want to know about the page.' };
  return { ...asked, body: { ...asked.body, ...(form.question.trim() ? { prompt: form.question.trim() } : {}), ...(shape ? { response_format: { type: 'json_schema', json_schema: shape } } : {}) } };
}

export interface Found { selector: string; items: { text: string; link?: string; html: string }[] }
/** The schema describes one element for each selector, and the examples a list of them. */
export const readFound = (result: unknown): Found[] => (Array.isArray(result) ? (result as Row[]) : []).map((r) => ({
  selector: String(r.selector ?? ''),
  items: (Array.isArray(r.results) ? r.results : r.results ? [r.results] : []).map((e: Row) => { const of = (name: string) => (Array.isArray(e.attributes) ? e.attributes.find((a: Row) => a?.name === name)?.value : undefined); return { text: String(e.text ?? '').trim(), link: of('href') ?? of('src'), html: String(e.html ?? '') }; }),
}));

/* ---------- A whole website ---------- */

export type CrawlFormat = 'markdown' | 'html' | 'links';
export const CRAWL_FORMATS: [CrawlFormat, string][] = [['markdown', 'Text as Markdown'], ['html', 'HTML'], ['links', 'Links']];
export const PURPOSES: [string, string][] = [['search', 'For a search'], ['ai-input', 'As input for AI answers'], ['ai-train', 'To train AI models']];
export interface CrawlForm { address: string; limit: string; depth: string; formats: CrawlFormat[]; render: boolean; subdomains: boolean; only: string; not: string; purposes: string[] }
export const NEW_CRAWL: CrawlForm = { address: '', limit: '50', depth: '', formats: ['markdown'], render: false, subdomains: false, only: '', not: '', purposes: ['search', 'ai-input'] };
const MOST = 100_000;
const whole = (text: string, most: number) => /^\d+$/.test(text.trim()) && Number(text) >= 1 && Number(text) <= most;

export function crawlRequest(form: CrawlForm): Asked {
  const asked = runRequest({ address: form.address, formats: ['content'], size: 'computer', width: '', height: '', wait: 'load', fullPage: false, paper: 'a4', landscape: false });
  if ('problem' in asked) return asked;
  const only = selectorsOf(form.only), not = selectorsOf(form.not);
  if (!whole(form.limit, MOST)) return { problem: `Enter how many pages it may visit, from 1 to ${num(MOST)}.` };
  if (form.depth.trim() && !whole(form.depth, MOST)) return { problem: 'The depth has to be a whole number from 1 on.' };
  if (!form.formats.length) return { problem: 'Choose what you want to get.' };
  if (!form.purposes.length) return { problem: 'Say what you need the pages for.' };
  if (only.length > 100 || not.length > 100) return { problem: 'You can enter up to 100 patterns.' };
  if ([...only, ...not].some((p) => p.length > 500)) return { problem: 'A pattern can have up to 500 characters.' };
  return {
    url: asked.url, risky: asked.risky,
    body: {
      url: asked.url, limit: Number(form.limit), ...(form.depth.trim() ? { depth: Number(form.depth) } : {}), formats: form.formats, render: form.render, crawlPurposes: form.purposes,
      options: { includeSubdomains: form.subdomains, ...(only.length ? { includePatterns: only } : {}), ...(not.length ? { excludePatterns: not } : {}) },
    },
  };
}

export interface CrawlRecord { id?: number; url: string; status: string; outcome?: string; markdown?: string | null; html?: string | null; links?: string[] | null; metadata?: { status?: number; title?: string; url?: string } }
export interface CrawlJob { id: string; status: string; total: number; finished: number; skipped: number; browserSecondsUsed: number; records: CrawlRecord[]; cursor?: string | number; robots?: { origin: string; state: string; status?: number }[] }
export const CRAWL_STATES: Record<string, [badge: string, label: string]> = {
  running: ['pending', 'Running'], completed: ['complete', 'Finished'], errored: ['failed', 'Failed'], cancelled_by_user: ['idle', 'Stopped by you'], cancelled_due_to_timeout: ['failed', 'Stopped after 7 days'], cancelled_due_to_limits: ['failed', 'Stopped at a limit'],
};
export const crawlState = (status: string): [string, string] => CRAWL_STATES[status] ?? ['idle', status.replaceAll('_', ' ').replace(/^./, (c) => c.toUpperCase())];
export const PAGE_STATES: [string, string][] = [['completed', 'Done'], ['queued', 'Waiting'], ['errored', 'Failed'], ['disallowed', 'Not allowed'], ['skipped', 'Left out'], ['cancelled', 'Stopped']];
const OUTCOMES: Record<string, string> = {
  success: 'Done', robots_disallowed: 'The website does not allow it in robots.txt', crawl_purpose_disallowed: 'The website does not allow this purpose', content_use_disallowed: 'The website does not allow this use', connection_error: 'The server did not answer', timeout: 'It took too long',
  browser_unavailable: 'No browser was free', format_generation_error: 'The text could not be made', unsupported_content_type: 'Not a web page', unclassified_error: 'Failed for an unknown reason', page_error: 'The page answered with an error', too_large: 'The page is too large',
};
/** Why a page is missing, in words. */
export const outcomeOf = ({ outcome, status, metadata }: CrawlRecord) => { const text = OUTCOMES[outcome ?? ''] ?? PAGE_STATES.find(([id]) => id === status)?.[1] ?? status; return metadata?.status && metadata.status >= 400 ? `${text} (HTTP ${metadata.status})` : text; };
export const textOf = (r: CrawlRecord): { format: CrawlFormat; text: string }[] => [
  ...(typeof r.markdown === 'string' ? [{ format: 'markdown' as const, text: r.markdown }] : []), ...(typeof r.html === 'string' ? [{ format: 'html' as const, text: r.html }] : []), ...(Array.isArray(r.links) ? [{ format: 'links' as const, text: r.links.join('\n') }] : []),
];
const hasText = (r: CrawlRecord) => !!textOf(r)[0]?.text;
/** What the file has, and what it lacks. Cloudflare leaves out texts that it cannot read or that are too large for an answer. */
export function savedPages(records: CrawlRecord[], path: string): string {
  const got = records.filter(hasText).length, lost = records.length - got;
  return `${got.toLocaleString('en-US')} page${got === 1 ? '' : 's'} saved to ${path}${lost ? `. For ${lost.toLocaleString('en-US')} more, Cloudflare gave no text` : ''}`;
}
/** All pages in one text, each one below its address. */
export const inOne = (records: CrawlRecord[]) => records.flatMap((r) => { const found = textOf(r)[0]; return found?.text ? [`<!-- ${r.url} -->\n\n${found.text.trim()}`] : []; }).join('\n\n---\n\n');

export interface CrawlSeen { count: number; dimensions: { crawlJobId: string; targetUrl: string; datetimeHour: string } }
export interface CrawlLine { id: string; url?: string; at: number }
/** Crawls that other programs started are known only from the figures. Each request for a job is one entry there. */
export function crawlLines(seen: CrawlSeen[], own: CrawlLine[]): CrawlLine[] {
  const found = new Map<string, CrawlLine>();
  for (const { dimensions: d } of seen) {
    if (!d.crawlJobId) continue;
    const at = Date.parse(d.datetimeHour), old = found.get(d.crawlJobId);
    found.set(d.crawlJobId, { id: d.crawlJobId, url: old?.url || d.targetUrl || undefined, at: Math.min(old?.at ?? at, at) });
  }
  for (const line of own) found.set(line.id, line);
  return [...found.values()].sort((a, b) => b.at - a.at);
}

/* ---------- Browsers from before ---------- */

const CLOSED: [string, string, bad: boolean][] = [['Unknown', 'Not known', false], ['NormalClosure', 'Program was done', false], ['BrowserIdle', 'Nobody used it', false], ['ClientClosedEarly', 'Program left early', false], ['ChromiumCrashed', 'Browser crashed', true], ['ClientAbnormalClosure', 'Connection broke', true], ['ServerAbnormalClosure', 'Connection broke at Cloudflare', true], ['ClientError', 'Error in the program', true], ['ServerError', 'Error at Cloudflare', true], ['WorkerError', 'Error in the Worker', true], ['ClientNeverConnected', 'Program never came', true], ['BrowserSessionEvicted', 'Ended for maintenance', false], ['UsedBrowserTimeLimitExceeded', 'Browser time was used up', true]];
/** The figures have a number or its name, and the session a text of its own. */
export function closedBecause(code: unknown): { text: string; bad: boolean } | null {
  const id = String(code ?? '').replace(/\s/g, '');
  if (!id || id === '-1' || id === 'N/A') return null;
  const found = CLOSED[Number(id)] ?? CLOSED.find(([name]) => name.toLowerCase() === id.toLowerCase());
  return found ? { text: found[1], bad: found[2] } : { text: String(code), bad: false };
}
export interface SessionGroup { dimensions: { sessionId: string; scriptName: string; recordingMode: string }; max: { finalBrowserCloseReason: string; latestBrowserEndTime: string }; min: { earliestBrowserStartTime: string } }
export interface PastSession { id: string; worker?: string; recorded: boolean; started?: number; ended?: number; closed: ReturnType<typeof closedBecause> }
/** Cloudflare writes 1970 for a time that it does not know. */
const moment = (iso: string | undefined) => { const t = Date.parse(iso ?? ''); return t > 1e12 ? t : undefined; };
export const pastSessions = (groups: SessionGroup[], open: string[]): PastSession[] => {
  const found = new Map<string, PastSession>();
  for (const { dimensions: d, max, min } of groups) {
    if (!d.sessionId || open.includes(d.sessionId)) continue;
    const old = found.get(d.sessionId), started = moment(min.earliestBrowserStartTime), ended = moment(max.latestBrowserEndTime);
    found.set(d.sessionId, { id: d.sessionId, worker: old?.worker || d.scriptName || undefined, recorded: old?.recorded || d.recordingMode === 'enabled', started: Math.min(old?.started ?? Infinity, started ?? Infinity) || undefined, ended: Math.max(old?.ended ?? 0, ended ?? 0) || undefined, closed: old?.closed ?? closedBecause(max.finalBrowserCloseReason) });
  }
  return [...found.values()].map((s) => ({ ...s, started: s.started === Infinity ? undefined : s.started })).sort((a, b) => (b.started ?? 0) - (a.started ?? 0));
};

/* ---------- Recordings ---------- */

interface Recorded { type?: number; timestamp?: number; data?: Row }
export interface Happened { at: number; kind: 'page' | 'click' | 'input' | 'log' | 'other'; text: string; about?: string }
/** What each element of the recorded page is called, by its number. */
function elements(node: Row | undefined, into: Map<number, string>): string {
  if (!node) return '';
  if (node.type === 3) return String(node.textContent ?? '');
  const inside = (node.childNodes ?? []).map((n: Row) => elements(n, into)).join(' ').replace(/\s+/g, ' ').trim(), { tagName, attributes: a = {}, id } = node;
  if (typeof id === 'number' && tagName) into.set(id, [({ a: 'link', button: 'button', input: 'field', select: 'choice', textarea: 'field' } as Record<string, string>)[tagName] ?? `<${tagName}>`, a['aria-label'] || (tagName === 'input' ? a.name || a.placeholder : inside.slice(0, 60))].filter(Boolean).join(' '));
  return tagName === 'script' || tagName === 'style' ? '' : inside;
}
const CLICKS: Record<number, string> = { 2: 'Clicked', 3: 'Right-clicked', 4: 'Double-clicked' };
/** The steps of a recording in words. rrweb writes one entry for every change of a page, and most of them say nothing to a person. */
export function happened(events: Recorded[]): Happened[] {
  const start = events[0]?.timestamp ?? 0, names = new Map<number, string>(), list: Happened[] = [];
  const add = (e: Recorded, kind: Happened['kind'], text: string, about?: string) => list.push({ at: (e.timestamp ?? start) - start, kind, text, about });
  let field: unknown;
  for (const e of events) {
    const d = e.data ?? {};
    if (e.type === 4) add(e, 'page', String(d.href ?? 'A page'), d.width ? `${d.width} × ${d.height}` : undefined);
    if (e.type === 2) elements(d.node, names);
    if (e.type === 6 && /console/.test(String(d.plugin))) add(e, 'log', (Array.isArray(d.payload?.payload) ? d.payload.payload : []).map((p: unknown) => String(p).replace(/^"|"$/g, '')).join(' ').slice(0, 300) || 'Empty line', String(d.payload?.level ?? 'log'));
    if (e.type !== 3) continue;
    if (d.source === 0) for (const { node } of d.adds ?? []) elements(node, names);
    if (d.source === 2 && CLICKS[d.type]) { add(e, 'click', `${CLICKS[d.type]} ${names.get(d.id) ?? 'somewhere'}`); field = undefined; }
    // One entry for each letter, but only one line for the field. Its text is hidden in the recording.
    if (d.source === 5 && field !== d.id) { add(e, 'input', `Filled in ${names.get(d.id) ?? 'a field'}`); field = d.id; }
  }
  // The same page is written down again for each part of the recording.
  return list.filter((h, i) => h.kind !== 'page' || list.slice(0, i).findLast((x) => x.kind === 'page')?.text !== h.text);
}

export interface NetworkLine { at: number; method: string; url: string; status?: number; type?: string; size?: number; ms?: number }
/** From an HTTP archive (HAR 1.2). Headers, cookies and texts stay out. */
export function networkOf(har: unknown): NetworkLine[] {
  const entries: Row[] = (har as Row)?.log?.entries ?? [], times = entries.map((e) => Date.parse(e.startedDateTime)).filter(Number.isFinite), start = Math.min(...times);
  const size = (r: Row = {}) => [r._transferSize, r.bodySize, r.content?.size].find((n) => typeof n === 'number' && n >= 0);
  return entries.map((e) => ({ at: Math.max(0, Date.parse(e.startedDateTime) - start) || 0, method: String(e.request?.method ?? 'GET'), url: String(e.request?.url ?? ''), status: e.response?.status || undefined, type: String(e.response?.content?.mimeType ?? '').split(';')[0] || undefined, size: size(e.response), ms: typeof e.time === 'number' && e.time >= 0 ? e.time : undefined }));
}

/* ---------- Open browsers ---------- */

export interface BrowserTab { id: string; title: string; url: string }
/** The answer also has addresses that control each tab. They are left behind here. */
export const tabsOf = (answer: unknown): BrowserTab[] => (Array.isArray(answer) ? (answer as Row[]) : []).filter((t) => t?.type === 'page' && t.id).map((t) => ({ id: String(t.id), title: String(t.title || ''), url: String(t.url || '') }));
/** Only addresses of Cloudflare's viewer are opened. */
export const isViewer = (url: unknown): url is string => typeof url === 'string' && URL.canParse(url) && new URL(url).protocol === 'https:' && new URL(url).hostname === 'live.browser.run';
