import type { ApiError, ApiResponse } from '../../../shared/types';
import type { Row } from './resource.ts';

/* ---------- Asking for a scan ---------- */

export type Visibility = 'Unlisted' | 'Public';
export type Screen = 'desktop' | 'mobile' | 'tablet';
export const SCREENS: [Screen, string][] = [['desktop', 'Computer'], ['mobile', 'Phone'], ['tablet', 'Tablet']];

const PRIVATE_HOST = /^(localhost|.*\.(local|localhost|internal|lan|home\.arpa)|(0|10|127)(\.\d+){3}|(169\.254|192\.168|172\.(1[6-9]|2\d|3[01]))(\.\d+){2}|\[(::1?|f[cd].*|fe80.*)\])$/i;
const SECRET = /token|secret|passw|pwd|api_?key|access_?key|jwt|session|signature|^(key|code|sig|auth|otp|ticket)$|reset|invite|x-amz-/i;

/** Whether a host is only known inside a network or on one computer. */
export const isPrivateHost = (host: string) => !/[.:]/.test(host) || PRIVATE_HOST.test(host);
/** Whether an address looks like one with a key, or like a link that works once. */
export const looksSecret = (url: URL) => [...url.searchParams.keys()].some((k) => SECRET.test(k)) || SECRET.test(url.hash) || /\/(reset|invite|unsubscribe|verify|confirm)(?![a-z])/i.test(url.pathname);

/** The address to scan. `risky` says that it looks like a private one, which must not get into a report. */
export function scanTarget(text: string): { url: string; risky: boolean } | { problem: string } {
  const typed = text.trim();
  if (!typed) return { problem: 'Enter an address.' };
  const full = /^[a-z][a-z\d+.-]*:\/\//i.test(typed) ? typed : `https://${typed}`;
  if (/\s/.test(typed) || !URL.canParse(full)) return { problem: 'This is not a web address.' };
  const url = new URL(full);
  if (!/^https?:$/.test(url.protocol)) return { problem: 'Only addresses that start with https:// or http:// can be scanned.' };
  if (url.username || url.password) return { problem: 'This address contains a name or password. Take it out first, because it would be part of the report.' };
  if (isPrivateHost(url.hostname)) return { problem: 'Cloudflare can only scan addresses that are open to the internet.' };
  return { url: url.href, risky: looksSecret(url) };
}

/** Countries from which Cloudflare can open a page. */
export const FROM = 'AE AL AM AO AR AT AU AZ BB BD BE BF BG BH BN BO BR BT BW BY CA CH CI CL CM CO CR CY CZ DE DJ DK DO DZ EC EE EG ES ET FI FJ FR GB GE GH GR GT GY HK HN HR HU ID IE IL IN IQ IS IT JM JO JP KE KG KH KR KW KZ LA LB LK LT LU LV MD MG MK MN MO MT MU MV MX MY MZ NA NC NG NL NO NP NZ OM PA PE PF PH PK PL PR PS PT PY QA RE RO RS RU RW SA SE SG SI SK SN SR TH TN TR TT TW TZ UA UG US VN ZA ZM ZW'.split(' ');
/** How the page is opened, beyond the usual. Empty texts are not sent. */
export interface ScanOptions { country: string; agent: string; referer: string; headers: string }
export const USUAL: ScanOptions = { country: '', agent: '', referer: '', headers: '' };
/** One header per line, as "Name: value". */
export function readHeaders(text: string): { headers: Record<string, string> } | { problem: string } {
  const headers: Record<string, string> = {};
  for (const line of text.split('\n').map((l) => l.trim()).filter(Boolean)) {
    const [, name, value] = /^([\w!#$%&'*+.^`|~-]+)\s*:\s*(.+)$/.exec(line) ?? [];
    if (!name) return { problem: `Write each header as “Name: value”, not “${line.slice(0, 60)}”.` };
    headers[name] = value;
  }
  return { headers };
}
export function optionsBody({ country, agent, referer, headers }: ScanOptions): Row | { problem: string } {
  const read = readHeaders(headers), long = [agent, referer].some((t) => t.length > 4096);
  if ('problem' in read) return read;
  if (long) return { problem: 'The user agent and the referring page can have up to 4096 letters.' };
  if (referer.trim() && !URL.canParse(referer.trim())) return { problem: 'Enter the referring page as a full address, such as https://example.org/.' };
  return { ...(country && { country }), ...(agent.trim() && { customagent: agent.trim() }), ...(referer.trim() && { referer: referer.trim() }), ...(Object.keys(read.headers).length && { customHeaders: read.headers }) };
}

/* ---------- Finding scans ---------- */

const quoted = (text: string) => `"${text.replace(/[\\"]/g, '\\$&')}"`;

/** What developers.cloudflare.com/radar/investigate/url-scanner uses in its examples. */
const FIELD = /^(NOT )?(page\.\w+|task\.\w+|verdicts\.\w+|domain|path|hash|date):/;
/** The search in Cloudflare's own language. People who know it can type it. */
export function scanQuery({ mine, text, malicious }: { mine: boolean; text: string; malicious: boolean }): string {
  const typed = text.trim();
  const find = !typed ? '' : /^https?:\/\//i.test(typed) ? `task.url:${quoted(typed)}` : FIELD.test(typed) ? `(${typed})` : `page.domain:${quoted(typed.replace(/\/.*$/, '').toLowerCase())}`;
  return [mine ? 'apikey:me' : '', find, malicious ? 'verdicts.malicious:true' : ''].filter(Boolean).join(' AND ');
}

export interface FoundScan {
  id: string;
  url: string;
  time?: string;
  visibility?: string;
  malicious?: boolean;
  country?: string;
  requests?: number;
}

/** The most scans that one search asks for. Cloudflare does not say how many there are. */
export const MOST_SCANS = 100;
/** What to say below a list that may be cut. Cloudflare does not document an order, so only the times tell whether these are the newest. */
export function cutNote(scans: FoundScan[]): string | undefined {
  if (scans.length < MOST_SCANS) return undefined;
  const newest = scans.every((s, i) => !i || Date.parse(s.time ?? '') <= Date.parse(scans[i - 1].time ?? ''));
  return `Only ${newest ? 'the newest ' : ''}${MOST_SCANS} are shown. Search for a domain to find others.`;
}

export const readSearch = (answer: unknown): FoundScan[] =>
  list((answer as Row | undefined)?.results).flatMap((r) => {
    const id = r.task?.uuid ?? r._id;
    return id ? [{ id, url: r.task?.url ?? r.page?.url ?? '', time: r.task?.time, visibility: r.task?.visibility, malicious: r.verdicts?.malicious, country: r.page?.country, requests: r.stats?.requests }] : [];
  });

/* ---------- Answers ---------- */

/** The scanner answers without Cloudflare's usual envelope, so the text of an error is somewhere else. */
export function scanErrors(res: ApiResponse): ApiError[] {
  let body: Row | undefined;
  try {
    body = JSON.parse(res.text ?? '');
  } catch {
    // The usual envelope, or no JSON: its message is already known.
  }
  if (!body || typeof body !== 'object') return res.errors;
  const parts = [body.description || body.message, ...list(body.errors).flatMap((e) => (typeof e.message === 'string' ? [e.message] : [e.title, e.detail]))];
  const sentences = new Set(parts.flatMap((t) => (typeof t === 'string' && t.trim() ? [t.trim().replace(/[^.!?:]$/, '$&.')] : [])));
  return sentences.size ? [{ message: [...sentences].join(' ') }] : res.errors;
}

/** What a scan that is not finished says about itself: Cloudflare answers 404 until then. */
export function scanProgress(res: ApiResponse): string | undefined {
  if (res.status !== 404) return undefined;
  try {
    const status = JSON.parse(res.text ?? '')?.task?.status;
    return typeof status === 'string' && !/^(finished|failed)$/i.test(status) ? status : undefined;
  } catch {
    return undefined;
  }
}

/* ---------- The report ---------- */

export interface ScanRequest {
  url: string;
  method?: string;
  type?: string;
  status?: number;
  bytes?: number;
  country?: string;
}

export interface Scan {
  id: string;
  /** What was asked for, and where it led to. */
  url: string;
  finalUrl?: string;
  title?: string;
  time?: string;
  visibility?: string;
  /** False when the page did not open. */
  loaded: boolean;
  verdict: 'malicious' | 'clean' | 'none';
  reasons: string[];
  categories: string[];
  facts: { status?: string; ip?: string; network?: string; place?: string; server?: string; issuer?: string; certificateDays?: number; rank?: string; from?: string };
  screens: Screen[];
  report?: string;
  requests: ScanRequest[];
  domains: { name: string; requests?: number; bytes?: number; countries: string[]; ips: string[] }[];
  certificates: { name: string; issuer?: string; from?: number; to?: number }[];
  technologies: { name: string; kinds: string[] }[];
  /** Without their values, which can be somebody's sign-in. */
  cookies: { name: string; domain?: string; expires?: number; session: boolean; secure: boolean; httpOnly: boolean; bytes?: number }[];
  links: { url: string; text?: string }[];
  console: { level: string; text: string; url?: string }[];
  /** What scripts left behind for other scripts. */
  variables: { name: string; kind?: string }[];
  /** Milliseconds until something was to be seen. */
  firstPaint?: number;
}

function list(value: unknown): Row[] {
  return Array.isArray(value) ? value.filter((v) => v !== null && v !== undefined) : [];
}
const texts = (value: unknown): string[] => [...new Set(list(value).map((v) => (typeof v === 'string' ? v : v.name)).filter((v): v is string => typeof v === 'string' && !!v))];
const amount = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) ? value : undefined);
/** Certificates carry seconds. */
const moment = (value: unknown) => { const n = amount(value); return n === undefined || n <= 0 ? undefined : n < 1e11 ? n * 1000 : n; };

/** Keeps only what the page shows. A report also contains the values of cookies, and can be many megabytes large. */
export function readScan(raw: Row): Scan {
  const { task = {}, page = {}, verdicts = {}, meta = {}, stats = {}, lists = {}, data = {}, scanner = {} } = raw;
  const processors: Row = meta.processors ?? {};
  const overall: Row = verdicts.overall ?? {};
  const rank = list(processors.radarRank?.data)[0];
  const requests = list(data.requests).map(({ request = {}, response = {} }): ScanRequest => {
    const url = request.request?.url ?? response.response?.url ?? '';
    return {
      url, method: request.request?.method, type: response.type ?? request.type, status: amount(response.response?.status) || undefined, bytes: amount(response.size ?? response.dataLength),
      country: response.geoip?.country || undefined,
    };
  }).filter((r) => r.url);
  const domainStats = list(stats.domainStats).map((d) => ({ name: String(d.domain), requests: amount(d.count), bytes: amount(d.size), countries: texts(d.countries), ips: texts(d.ips) }));
  const screens = SCREENS.map(([id]) => id).filter((id) => (task.options?.screenshotsResolutions ?? ['desktop']).includes(id));
  return {
    id: task.uuid ?? '', url: task.url ?? '', finalUrl: page.url || undefined, title: page.title || undefined, time: task.time, visibility: task.visibility,
    loaded: task.success !== false,
    verdict: overall.malicious === true ? 'malicious' : overall.malicious === false && task.success !== false ? 'clean' : 'none',
    reasons: [...new Set([...texts(processors.phishing_v2?.data), ...texts(processors.phishing?.data), ...texts(overall.categories), ...texts(overall.tags)])],
    categories: texts(processors.domainCategories?.data),
    facts: {
      status: page.status ? String(page.status) : undefined, ip: page.ip || undefined, network: [page.asnname, page.asn && `(${String(page.asn).replace(/^(?=\d)/, 'AS')})`].filter(Boolean).join(' ') || undefined,
      place: page.country || undefined, server: page.server || undefined, issuer: page.tlsIssuer || undefined, certificateDays: amount(page.tlsValidDays),
      rank: rank ? (rank.rank ? `Number ${Number(rank.rank).toLocaleString('en-US')}` : rank.bucket ? `Among the top ${Number(rank.bucket) ? Number(rank.bucket).toLocaleString('en-US') : rank.bucket}` : undefined) : undefined,
      from: scanner.country || undefined,
    },
    screens: screens.length ? screens : ['desktop'], report: ownReport(task.reportURL),
    requests,
    domains: domainStats.length ? domainStats.sort((a, b) => (b.requests ?? 0) - (a.requests ?? 0)) : texts(lists.domains).map((name) => ({ name, countries: [], ips: [] })),
    certificates: list(lists.certificates).map((c) => ({ name: String(c.subjectName ?? ''), issuer: c.issuer || undefined, from: moment(c.validFrom), to: moment(c.validTo) })).filter((c) => c.name),
    technologies: list(processors.wappa?.data).map((t) => ({ name: String(t.app ?? ''), kinds: texts(t.categories) })).filter((t) => t.name),
    cookies: list(data.cookies).map((c) => ({ name: String(c.name ?? ''), domain: c.domain || undefined, expires: c.session ? undefined : moment(c.expires), session: c.session === true || !(amount(c.expires)! > 0), secure: c.secure === true, httpOnly: c.httpOnly === true, bytes: amount(c.size) })).filter((c) => c.name),
    links: list(data.links).map((l) => ({ url: String(l.href ?? ''), text: typeof l.text === 'string' && l.text.trim() ? l.text.trim() : undefined })).filter((l) => l.url),
    console: list(data.console).map(({ message: m = {} }) => ({ level: String(m.level || 'log'), text: String(m.text ?? ''), url: m.url || undefined })).filter((m) => m.text),
    variables: list(data.globals).map((g) => ({ name: String(g.prop ?? ''), kind: g.type || undefined })).filter((g) => g.name),
    firstPaint: amount(list(data.performance).find((p) => p.name === 'first-contentful-paint')?.startTime),
  };
}

/** The report's page at Cloudflare. Anything else in this place is not opened. */
export function ownReport(url: unknown): string | undefined {
  if (typeof url !== 'string' || !URL.canParse(url)) return undefined;
  const { protocol, hostname } = new URL(url);
  return protocol === 'https:' && /(^|\.)cloudflare\.com$/.test(hostname) ? url : undefined;
}
