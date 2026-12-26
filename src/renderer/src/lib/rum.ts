/** Web Analytics: what is asked for, and what the answers mean. Cloudflare names its datasets after real user monitoring (RUM). */
import { compares, measured } from './data-metrics';
import type { Filter, FilterField, FilterOp } from './filters';
import { country } from './format';
import { askAccount } from './questions';
import { rangeOf, type Range, type RangeId } from './ranges';
import { getPath, type Row } from './resource';
import { browserName, deviceName, plain, spaced, systemName } from './zone-names';
import { filterText } from './zone-query';

/* ---------- Sites ---------- */

/** What people call a site: its domain, or the hostname that they entered for it. */
export const siteName = (r: Row) => String(getPath(r, 'ruleset.zone_name') || getPath(r, 'rules.0.host') || r.site_tag);

/** How the visits of a site are measured. Cloudflare takes `lite`, but does not say it, so "auto" can mean both kinds. */
export type Way = 'auto' | 'lite' | 'manual' | 'off';
export const WAYS: [Way, string, string][] = [
  ['auto', 'Cloudflare adds the code', 'To every page that goes through Cloudflare. You have nothing to do.'],
  ['lite', 'Cloudflare adds it, but not for visitors from the EU', 'They do not get the code, so they are missing in the figures.'],
  ['manual', 'I add the code myself', 'Cloudflare counts only pages that contain it.'],
  ['off', 'Do not measure', 'Nothing is counted. The figures so far stay.'],
];
export const wayOf = (site: Row): Exclude<Way, 'lite'> => (!site.auto_install ? 'manual' : site.ruleset?.enabled === false ? 'off' : 'auto');
/** Why nothing may have been counted at these sites. */
export function whyNone(sites: Row[]): string {
  const measured = sites.filter((s) => wayOf(s) !== 'off'), manual = measured.filter((s) => wayOf(s) === 'manual').map(siteName);
  if (!measured.length) return `${sites.length === 1 ? 'This site is' : 'These sites are'} not measured. You can change that in the settings of the site.`;
  if (!manual.length) return 'Cloudflare adds the code by itself. Visits show up here a few minutes later.';
  if (sites.length === 1) return 'Visits are counted once the code of this site is on your pages. You find it in the settings of the site.';
  return `Cloudflare does not add the code to ${manual.length > 3 ? `${manual.length} of the sites` : manual.join(', ')} by itself. You find it in the settings of the site, and visits are counted once it is on the pages.`;
}
/** A domain in this account. The other sites only have a hostname, and their code is always added by hand. */
export const zoneOf = (site: Row): string | undefined => site.ruleset?.zone_tag || undefined;
/** Body for PUT …/rum/site_info/{site}. It names the domain too, because the update may replace the whole site. */
export const wayBody = (site: Row, way: Way): Row => ({ zone_tag: zoneOf(site), ...(way === 'manual' ? { auto_install: false } : { auto_install: true, enabled: way !== 'off', lite: way === 'lite' }) });

export function hostProblem(host: string): string | null {
  const name = host.trim();
  if (!name) return 'Enter the hostname of the website.';
  return /^(?!-)[\p{L}\p{N}-]+(\.[\p{L}\p{N}-]+)+$/u.test(name) ? null : 'Enter only the hostname, such as www.example.com, without https:// and without a path.';
}

/* ---------- What is asked for ---------- */

export interface View {
  /** Tag of a site. Empty for all of them. */
  site: string;
  range: RangeId;
  filters: Filter[];
  /** Only visits that do not look like a bot. */
  people: boolean;
}
export const FIRST_VIEW: View = { site: '', range: '7d', filters: [], people: true };
export const PERIODS: RangeId[] = ['24h', '3d', '7d', '30d'];

const text = (name: string) => ({ name, type: 'string' as const });
const KNOWN = { site: text('siteTag'), path: text('requestPath'), host: text('requestHost'), country: text('countryName'), referrer: text('refererHost'), from: text('refererPath'), device: text('deviceType'), browser: text('userAgentBrowser'), system: text('userAgentOS'), way: text('navigationType') };
export type Field = keyof typeof KNOWN;

export const SETS = { pages: 'rumPageloadEventsAdaptiveGroups', vitals: 'rumWebVitalsEventsAdaptiveGroups', load: 'rumPerformanceEventsAdaptiveGroups' } as const;

/** The conditions of a view for one time, as they stand in a question, and the variables that they need. */
export function conditions({ site, filters, people }: View) {
  const { text, variables, types } = filterText(KNOWN, filters);
  const rest = `${site ? ', siteTag: $site' : ''}${people ? ', bot: 0' : ''}${text}`;
  return { now: `datetime_geq: $since, datetime_leq: $until${rest}`, before: `datetime_geq: $before, datetime_lt: $since${rest}`, variables: { ...variables, site }, types: { ...types, site: 'string!' } };
}
type Asked<T> = (c: { now: string; before: string; range: Range; compare: boolean }) => { [K in keyof T]: string | false };
export async function askView<T extends Record<string, unknown[]>>(account: string, name: string, view: View, parts: Asked<T>): Promise<T & { range: Range }> {
  const range = rangeOf(view.range), { now, before, variables, types } = conditions(view);
  return { range, ...(await askAccount<T>(account, name, parts({ now, before, range, compare: compares(range) }), { ...range, ...variables }, types)) };
}

/* ---------- Names and filters ---------- */

const OPENED: Record<string, string> = { navigate: 'Link or address', navigatecache: 'Link, kept by the browser', navigateprefetchcache: 'Link, loaded ahead', prerender: 'Drawn ahead by the browser', reload: 'Reloaded', reloadcache: 'Reloaded, kept by the browser', backforward: 'Back or forward', backforwardcache: 'Back or forward, kept by the browser', restore: 'Tab opened again', softnavigation: 'Changed without loading', routingapis: 'Changed without loading' };
/** How a page was opened. The documentation has these names, and the figures may write them with dashes. */
export const openedName = (id: string) => OPENED[plain(id).replace(/[-\s]/g, '')] ?? (spaced(id) || 'Unknown');
export const nameOf = (field: Field, value: string, sites: Row[] = []): string => {
  if (field === 'site') { const site = sites.find((s) => s.site_tag === value); return site ? siteName(site) : value ? 'A site that is gone' : 'Unknown'; }
  if (field === 'country') return value ? country(value) : 'Unknown';
  if (field === 'referrer') return value || 'Direct or unknown';
  return { browser: browserName, system: systemName, device: deviceName, way: openedName, path: (v: string) => v || 'Unknown', host: (v: string) => v || 'Unknown', from: (v: string) => v || 'Unknown' }[field](value);
};

export interface Rank { id: Field; title: string; by: 'views' | 'visits' }
/** Visits begin on one page and come from somewhere. A page that was opened from another one is no visit. */
export const RANKS: [id: string, label: string, ranks: Rank[]][] = [
  ['what', 'What was opened', [{ id: 'path', title: 'Page views by page', by: 'views' }, { id: 'host', title: 'Page views by hostname', by: 'views' }, { id: 'way', title: 'How pages were opened', by: 'views' }]],
  ['from', 'Where visits came from', [{ id: 'country', title: 'Visits by country', by: 'visits' }, { id: 'referrer', title: 'Visits by referring site', by: 'visits' }, { id: 'from', title: 'Visits by referring page', by: 'visits' }]],
  ['with', 'With what', [{ id: 'browser', title: 'Visits by browser', by: 'visits' }, { id: 'system', title: 'Visits by system', by: 'visits' }, { id: 'device', title: 'Visits by device', by: 'visits' }]],
];
/** Cloudflare answers with so many entries of a list. The rest is found with a filter. */
export const MOST = 50;
export const rankText = ({ id, by }: Rank, now: string) => `${SETS.pages}(limit: ${MOST}, filter: { ${now} }, orderBy: [${by === 'views' ? 'count' : 'sum_visits'}_DESC]) { count sum { visits } dimensions { value: ${KNOWN[id].name} } }`;

const TEXT: FilterOp[] = ['is', 'not', 'has', 'without'];
/** What people can filter by. The site has a menu of its own. */
export function filterFields(countries: [string, string][]): FilterField[] {
  return [
    { id: 'path', label: 'Page', ops: TEXT, placeholder: '/blog', hint: 'The path of the page. Upper and lower case are different.' },
    { id: 'host', label: 'Hostname', ops: TEXT, placeholder: 'www.example.com' },
    { id: 'country', label: 'Country', options: countries },
    { id: 'referrer', label: 'Referring site', ops: TEXT, placeholder: 'www.example.org' },
    { id: 'from', label: 'Path of the referring page', ops: TEXT, placeholder: '/news' },
    { id: 'device', label: 'Device', options: ['desktop', 'mobile', 'tablet'].map((id) => [id, deviceName(id)]) },
    { id: 'browser', label: 'Browser', ops: TEXT, placeholder: 'Chrome' },
    { id: 'system', label: 'System', ops: TEXT, placeholder: 'Windows' },
    { id: 'way', label: 'How it was opened', placeholder: 'reload' },
  ];
}

/* ---------- Visits ---------- */

export interface Sums { count: number; sum: { visits: number } }
export interface Visited extends Record<string, unknown[]> {
  now: Sums[];
  before: Sums[];
  points: (Sums & { dimensions: { time: string } })[];
  speed: { quantiles: { pageLoadTimeP50: number }; dimensions: { time: string } }[];
  median: { quantiles: { pageLoadTimeP50: number } }[];
}
export const loadVisits = (account: string, view: View) => askView<Visited>(account, 'WebVisits', view, ({ now, before, range, compare }) => ({
  now: `${SETS.pages}(limit: 1, filter: { ${now} }) { count sum { visits } }`,
  before: compare && `${SETS.pages}(limit: 1, filter: { ${before} }) { count sum { visits } }`,
  points: `${SETS.pages}(limit: 1000, filter: { ${now} }, orderBy: [${range.field}_ASC]) { count sum { visits } dimensions { time: ${range.field} } }`,
  median: `${SETS.load}(limit: 1, filter: { ${now} }) { quantiles { pageLoadTimeP50 } }`,
  speed: `${SETS.load}(limit: 1000, filter: { ${now} }, orderBy: [${range.field}_ASC]) { quantiles { pageLoadTimeP50 } dimensions { time: ${range.field} } }`,
}));

/* ---------- Core Web Vitals ---------- */

/** Cloudflare measures in microseconds, and a negative value means that there is none. */
export const milli = (value: number | null | undefined) => { const n = measured(value); return n === null ? null : n / 1000; };
/** Milliseconds as people say them. */
export const pace = (ms: number) => (ms >= 1000 ? `${(ms / 1000).toFixed(1)} s` : `${Math.round(ms)} ms`);

export type VitalId = 'lcp' | 'inp' | 'cls';
export interface Vital {
  id: VitalId;
  label: string;
  /** What Google calls it. */
  term: string;
  about: string;
  /** As Cloudflare names it, without the share of visitors behind it. */
  field: string;
  /** Up to this it is good, and above the second one it is poor. The limits are those that Google publishes. */
  good: number;
  poor: number;
  limit: string;
  show: (value: number) => string;
  parts: [field: string, label: string, about: string][];
}
export const VITALS: Vital[] = [
  { id: 'lcp', label: 'Main content shown after', term: 'Largest Contentful Paint (LCP)', about: 'The time until the largest picture or text of a page is on the screen.', field: 'largestContentfulPaint', good: 2_500_000, poor: 4_000_000, limit: '2.5 s', show: (v) => pace(v / 1000),
    parts: [['timeToFirstByte', 'Waiting for the page', 'Until the first byte of the page arrives. A slow server or no cache makes this long.'], ['lcpResourceLoadDelay', 'Finding the picture', 'Until the browser starts to load it. It is faster when the picture stands in the page itself.'], ['lcpResourceLoadTime', 'Loading the picture', 'Smaller files make this short.'], ['lcpElementRenderDelay', 'Drawing it', 'Often scripts and styles that have to run first.']] },
  { id: 'inp', label: 'Reaction to clicks after', term: 'Interaction to Next Paint (INP)', about: 'The time until the page reacts to a click, a tap or a key.', field: 'interactionToNextPaint', good: 200_000, poor: 500_000, limit: '200 ms', show: (v) => pace(v / 1000),
    parts: [['inpInputDelay', 'Waiting for its turn', 'Something else keeps the browser busy.'], ['inpProcessingDuration', 'Running your code', 'The time that your own scripts take.'], ['inpPresentationDelay', 'Drawing the result', 'Large pages take longer.']] },
  { id: 'cls', label: 'Layout shift score', term: 'Cumulative Layout Shift (CLS)', about: 'How much parts of the page jump while it loads. Only some browsers measure it.', field: 'cumulativeLayoutShift', good: 0.1, poor: 0.25, limit: '0.1', show: (v) => v.toFixed(2), parts: [] },
];
export type Rating = 'good' | 'fair' | 'poor';
export const RATINGS: Record<Rating, [status: string, label: string]> = { good: ['active', 'Good'], fair: ['pending', 'Could be better'], poor: ['critical', 'Poor'] };
/** Null when nothing was measured. Only the layout shift can really be zero. */
export function rate({ id, good, poor }: Pick<Vital, 'id' | 'good' | 'poor'>, value: number | null | undefined): Rating | null {
  if (typeof value !== 'number' || value < 0 || (value === 0 && id !== 'cls')) return null;
  return value <= good ? 'good' : value <= poor ? 'fair' : 'poor';
}

type Numbers = Record<string, number>;
export interface Measured { count: number; sum: Numbers; quantiles: Numbers }
export interface Speeds extends Record<string, unknown[]> {
  all: Measured[];
  before: { quantiles: Numbers }[];
  points: { sum: Numbers; quantiles: Numbers; dimensions: { time: string } }[];
}
const counts = (id: VitalId) => `${id}Good ${id}NeedsImprovement ${id}Poor`;
const ALL_COUNTS = VITALS.map((v) => counts(v.id)).join(' '), P75 = VITALS.map((v) => `${v.field}P75`).join(' ');
export const loadSpeeds = (account: string, view: View) => askView<Speeds>(account, 'WebVitals', view, ({ now, before, range, compare }) => ({
  all: `${SETS.vitals}(limit: 1, filter: { ${now} }) { count sum { ${ALL_COUNTS} } quantiles { ${P75} ${VITALS.flatMap((v) => v.parts).map(([f]) => `${f}P75`).join(' ')} } }`,
  before: compare && `${SETS.vitals}(limit: 1, filter: { ${before} }) { quantiles { ${P75} } }`,
  points: `${SETS.vitals}(limit: 1000, filter: { ${now} }, orderBy: [${range.field}_ASC]) { sum { ${ALL_COUNTS} } quantiles { ${P75} } dimensions { time: ${range.field} } }`,
}));

/** How many page views were good, could be better, and were poor. */
export const sharesOf = (sum: Numbers | undefined, id: VitalId): [good: number, fair: number, poor: number] => [sum?.[`${id}Good`] ?? 0, sum?.[`${id}NeedsImprovement`] ?? 0, sum?.[`${id}Poor`] ?? 0];

export interface Culprit { count: number; sum: Numbers; quantiles: Numbers; dimensions: { element: string; path: string; file?: string } }
/** The parts of pages that were poor most often. Elements without a name help nobody. */
export const loadCulprits = async (account: string, view: View, { id, field }: Vital) => {
  const { found } = await askView<{ found: Culprit[] }>(account, 'WebCulprits', view, ({ now }) => ({
    found: `${SETS.vitals}(limit: 10, filter: { ${now}, ${field}Element_neq: "" }, orderBy: [sum_${id}Poor_DESC, count_DESC]) { count sum { ${counts(id)} } quantiles { ${field}P50 ${field}P75 ${field}P90 ${field}P99 } dimensions { element: ${field}Element path: ${field}Path${id === 'lcp' ? ' file: largestContentfulPaintObjectPath' : ''} } }`,
  }));
  return found;
};

/* ---------- Load time ---------- */

/** What belongs to a page load, in its order. They do not add up to the whole time, because there are gaps between them. */
export const STEPS: [field: string, label: string][] = [['dnsTime', 'Looking up the address'], ['connectionTime', 'Connecting'], ['requestTime', 'Waiting for the server'], ['responseTime', 'Downloading the page'], ['pageRenderTime', 'Building the page, with scripts and pictures'], ['loadEventTime', 'Scripts that run at the end']];
export interface Loads extends Record<string, unknown[]> {
  all: { count: number; avg: Numbers; quantiles: Numbers }[];
  before: { quantiles: Numbers }[];
  points: { quantiles: Numbers; dimensions: { time: string } }[];
  pages: { count: number; quantiles: Numbers; dimensions: { value: string } }[];
  places: { count: number; quantiles: Numbers; dimensions: { value: string } }[];
}
const HALF = 'pageLoadTimeP50 pageLoadTimeP75';
export const loadLoads = (account: string, view: View) => askView<Loads>(account, 'WebLoads', view, ({ now, before, range, compare }) => ({
  all: `${SETS.load}(limit: 1, filter: { ${now} }) { count avg { ${STEPS.map(([f]) => f).join(' ')} } quantiles { ${HALF} firstContentfulPaintP75 requestTimeP50 requestTimeP75 } }`,
  before: compare && `${SETS.load}(limit: 1, filter: { ${before} }) { quantiles { pageLoadTimeP50 } }`,
  points: `${SETS.load}(limit: 1000, filter: { ${now} }, orderBy: [${range.field}_ASC]) { quantiles { ${HALF} firstContentfulPaintP75 requestTimeP75 } dimensions { time: ${range.field} } }`,
  pages: `${SETS.load}(limit: ${MOST}, filter: { ${now} }, orderBy: [count_DESC]) { count quantiles { ${HALF} } dimensions { value: requestPath } }`,
  places: `${SETS.load}(limit: 20, filter: { ${now} }, orderBy: [count_DESC]) { count quantiles { pageLoadTimeP50 } dimensions { value: countryName } }`,
}));
