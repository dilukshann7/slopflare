import { isPrivateHost, looksSecret } from './scan.ts';
import type { Row } from './resource.ts';

/* ---------- Asking for a page ---------- */

export type Format = 'screenshot' | 'pdf' | 'markdown' | 'content' | 'links';
export const FORMATS: [Format, string][] = [['screenshot', 'Picture'], ['pdf', 'PDF'], ['markdown', 'Text as Markdown'], ['content', 'HTML'], ['links', 'Links']];

export type Wait = 'load' | 'networkidle2' | 'domcontentloaded';
export const WAITS: [Wait, string][] = [['load', 'Page and pictures are loaded'], ['networkidle2', 'Almost nothing loads any more (slower)'], ['domcontentloaded', 'Text is there (fastest)']];

export type Size = 'computer' | 'tablet' | 'phone' | 'own';
const TOUCH = { isMobile: true, hasTouch: true, deviceScaleFactor: 2 };
const VIEWPORTS: Record<Exclude<Size, 'own'>, { width: number; height: number } & Partial<typeof TOUCH>> = {
  computer: { width: 1440, height: 900 },
  tablet: { width: 820, height: 1180, ...TOUCH },
  phone: { width: 390, height: 844, ...TOUCH },
};
export const SIZES: [Size, string][] = [['computer', 'Computer, 1440 × 900'], ['tablet', 'Tablet, 820 × 1180'], ['phone', 'Phone, 390 × 844'], ['own', 'Own size']];
/** Limits of this app. Cloudflare names none. */
const LEAST = 200, MOST = 4000;

export type Paper = 'a4' | 'letter';

export interface RunForm {
  address: string;
  formats: Format[];
  size: Size;
  width: string;
  height: string;
  wait: Wait;
  fullPage: boolean;
  paper: Paper;
  landscape: boolean;
}

export const NEW_RUN: RunForm = { address: '', formats: ['screenshot'], size: 'computer', width: '1440', height: '900', wait: 'load', fullPage: false, paper: 'a4', landscape: false };

export interface RunRequest {
  url: string;
  /** The address looks like a private one. */
  risky: boolean;
  body: Row;
}

/** What to send to the "snapshot" action, which visits a page once for all formats. */
export function runRequest(form: RunForm): RunRequest | { problem: string } {
  const typed = form.address.trim();
  if (!typed) return { problem: 'Enter an address.' };
  const full = /^[a-z][a-z\d+.-]*:\/\//i.test(typed) ? typed : `https://${typed}`;
  if (/\s/.test(typed) || !URL.canParse(full)) return { problem: 'This is not a web address.' };
  const url = new URL(full);
  if (!/^https?:$/.test(url.protocol)) return { problem: 'Enter an address that starts with https:// or http://.' };
  if (url.username || url.password) return { problem: 'This address contains a name or password. Take it out first.' };
  if (isPrivateHost(url.hostname)) return { problem: 'Cloudflare cannot reach this address, because it exists only in your network or on your computer.' };
  if (!form.formats.length) return { problem: 'Choose what you want to get.' };
  const own = { width: Number(form.width), height: Number(form.height) };
  if (form.size === 'own' && !Object.values(own).every((n) => Number.isInteger(n) && n >= LEAST && n <= MOST)) return { problem: `Width and height have to be whole numbers from ${LEAST} to ${MOST}.` };
  const [first, second] = form.formats;
  return {
    url: url.href,
    risky: looksSecret(url),
    body: {
      url: url.href,
      // Cloudflare wants at least two formats.
      formats: second ? form.formats : [first, first === 'content' ? 'links' : 'content'],
      viewport: form.size === 'own' ? own : VIEWPORTS[form.size],
      gotoOptions: { waitUntil: form.wait },
      ...(form.formats.includes('screenshot') && { screenshotOptions: { fullPage: form.fullPage } }),
      ...(form.formats.includes('pdf') && { pdfOptions: { format: form.paper, landscape: form.landscape, printBackground: true } }),
    },
  };
}

/* ---------- What comes back ---------- */

export interface PageRun {
  url: string;
  at: number;
  ms: number;
  /** What the server answered, and the page that Cloudflare arrived at if it was sent on. */
  status?: number;
  title?: string;
  arrived?: string;
  /** PNG and PDF in base64. */
  picture?: string;
  pdf?: string;
  markdown?: string;
  html?: string;
  links?: string[];
}

export function readRun(result: unknown, { url, formats, at, ms, meta }: { url: string; formats: Format[]; at: number; ms: number; meta?: unknown }): PageRun {
  const found = (result ?? {}) as Row;
  const { status, title, finalUrl } = (meta ?? {}) as Row;
  const text = (format: Format, value: unknown) => (formats.includes(format) && typeof value === 'string' ? value : undefined);
  return {
    url, at, ms,
    status: typeof status === 'number' ? status : undefined,
    title: (typeof title === 'string' && title.trim()) || undefined,
    arrived: typeof finalUrl === 'string' && URL.canParse(finalUrl) && new URL(finalUrl).href !== new URL(url).href ? finalUrl : undefined,
    picture: text('screenshot', found.screenshot) || undefined,
    pdf: text('pdf', found.pdf) || undefined,
    markdown: text('markdown', found.markdown),
    html: text('content', found.content),
    links: formats.includes('links') && Array.isArray(found.links) ? [...new Set(found.links.filter((l): l is string => typeof l === 'string'))] : undefined,
  };
}

/** Formats that were asked for and did not come. */
export const missing = (run: PageRun, formats: Format[]) => {
  const has: Record<Format, unknown> = { screenshot: run.picture, pdf: run.pdf, markdown: run.markdown, content: run.html, links: run.links };
  return FORMATS.filter(([id]) => formats.includes(id) && has[id] === undefined).map(([, label]) => label);
};

/** Size of what a base64 text stands for. */
export const base64Bytes = (text: string) => Math.floor((text.length * 3) / 4) - (text.endsWith('==') ? 2 : text.endsWith('=') ? 1 : 0);

/** A name for a file. Only the host is used, because the rest of an address can be private. */
export const fileName = (url: string, what: string) => `${new URL(url).hostname.replace(/[^\w.-]+/g, '-')}-${what}`;

/** What to do about a refusal, in words. */
export function advice(status: number, message: string): string | undefined {
  if (/time limit exceeded for today/i.test(message)) return 'The free browser time of today is used up. It starts again at midnight UTC.';
  if (status === 429) return 'Workers Free allows one page every 10 seconds. Wait a moment, then try again.';
  if (status === 422 || /timeout|timed out/i.test(message)) return 'The page did not open in time, or not at all. Check the address. If it is right, let Cloudflare wait only until the text is there.';
  return undefined;
}

/* ---------- Open browsers ---------- */

export interface BrowserSession {
  id: string;
  started?: number;
  /** A program is connected to it now. */
  used: boolean;
}

/** The answer also has addresses that open the browser without a login. They are left behind here. */
export const readSessions = (answer: unknown): BrowserSession[] =>
  (Array.isArray(answer) ? (answer as Row[]) : [])
    .filter((s) => typeof s?.sessionId === 'string' && !s.endTime)
    .map((s) => ({ id: s.sessionId, started: typeof s.startTime === 'number' ? s.startTime : undefined, used: !!s.connectionId && !s.connectionEndTime }))
    .sort((a, b) => (b.started ?? 0) - (a.started ?? 0));
