import { ascii } from './tunnel.ts';

/** Speed tests of Cloudflare's Observatory: Lighthouse runs a page once as a computer and once as a phone. */
export interface Region {
  label: string;
  value: string;
}

export interface Report {
  state?: 'RUNNING' | 'COMPLETE' | 'FAILED';
  performanceScore?: number;
  fcp?: number;
  lcp?: number;
  si?: number;
  tbt?: number;
  cls?: number;
  ttfb?: number;
  tti?: number;
  error?: { code?: string; detail?: string; finalDisplayedUrl?: string };
}

export type Frequency = 'DAILY' | 'WEEKLY';
export type Device = 'desktop' | 'mobile';

export interface SpeedTest {
  id: string;
  date: string;
  url: string;
  region?: Region;
  scheduleFrequency?: Frequency;
  desktopReport?: Report;
  mobileReport?: Report;
}

/** A page that was tested, once for every region. */
export interface TestedPage {
  url: string;
  region?: Region;
  scheduleFrequency?: Frequency;
  tests?: SpeedTest[];
}

type Plan = 'free' | 'pro' | 'business' | 'enterprise';
type PerPlan<T> = Partial<Record<Plan, T>>;
export interface Availability {
  quota?: {
    plan?: string;
    remainingTests?: number;
    remainingSchedules?: number;
    /** The schema puts the numbers one level deeper, in `value`. */
    quotasPerPlan?: PerPlan<number> & { value?: PerPlan<number> };
    scheduleQuotasPerPlan?: PerPlan<number> & { value?: PerPlan<number> };
  };
  regions?: Region[];
  regionsPerPlan?: PerPlan<Region[]>;
}

export const reportOf = (test: SpeedTest | undefined, device: Device) => (device === 'desktop' ? test?.desktopReport : test?.mobileReport);

const planOf = (quota: Availability['quota']) => quota?.plan?.toLowerCase() as Plan;
/** The regions that this plan may test from. */
export function regionsFor({ quota, regions = [], regionsPerPlan }: Availability): Region[] {
  const own = regionsPerPlan?.[planOf(quota)];
  return own?.length ? own : regions;
}

/** How many tests and schedules the plan has in all. */
export function allowance({ quota }: Availability): { tests?: number; schedules?: number } {
  const plan = planOf(quota);
  return { tests: quota?.quotasPerPlan?.value?.[plan] ?? quota?.quotasPerPlan?.[plan], schedules: quota?.scheduleQuotasPerPlan?.value?.[plan] ?? quota?.scheduleQuotasPerPlan?.[plan] };
}

const newestFirst = (a: SpeedTest, b: SpeedTest) => (Date.parse(b.date) || 0) - (Date.parse(a.date) || 0);
export const sortTests = (tests: SpeedTest[]) => [...tests].sort(newestFirst);
export const newest = (page: TestedPage): SpeedTest | undefined => sortTests(page.tests ?? [])[0];

/** A test takes about a minute. One that never ends must not be asked for again and again. */
const GIVE_UP = 15 * 60_000;
export function isRunning(test: SpeedTest | undefined, now = Date.now()): boolean {
  if (!test || now - Date.parse(test.date) > GIVE_UP) return false;
  const states = [test.desktopReport?.state, test.mobileReport?.state];
  return states.includes('RUNNING') || states.every((s) => s === undefined);
}

export type Grade = 'good' | 'fair' | 'poor';
export const GRADES: Record<Grade, { status: string; label: string }> = { good: { status: 'success', label: 'Good' }, fair: { status: 'pending', label: 'Could be better' }, poor: { status: 'failed', label: 'Poor' } };

/** Lighthouse's own ranges: 0 to 49, 50 to 89, 90 to 100. */
export const gradeScore = (score: number): Grade => (score >= 90 ? 'good' : score >= 50 ? 'fair' : 'poor');

export type MetricId = 'lcp' | 'fcp' | 'si' | 'tbt' | 'cls' | 'ttfb' | 'tti';
export interface Metric {
  id: MetricId;
  label: string;
  /** Name in Lighthouse, for people who look it up. */
  code: string;
  help: string;
  /** The highest good value and the highest acceptable one. Lighthouse expects more of a computer than of a phone. */
  limits: Partial<Record<Device, [number, number]>>;
}

/** Limits from developer.chrome.com/docs/lighthouse/performance, and from web.dev for CLS and TTFB. */
export const METRICS: Metric[] = [
  { id: 'lcp', label: 'Main content', code: 'LCP', help: 'Until the largest picture or text shows', limits: { desktop: [1200, 2400], mobile: [2500, 4000] } },
  { id: 'fcp', label: 'First content', code: 'FCP', help: 'Until anything shows', limits: { desktop: [900, 1600], mobile: [1800, 3000] } },
  { id: 'si', label: 'Page fills', code: 'Speed Index', help: 'How fast the visible part fills up', limits: { desktop: [1300, 2300], mobile: [3400, 5800] } },
  { id: 'tbt', label: 'Page is stuck', code: 'TBT', help: 'How long clicks had to wait for scripts', limits: { desktop: [150, 350], mobile: [200, 600] } },
  { id: 'cls', label: 'Layout jumps', code: 'CLS', help: 'How much things move while loading. 0 is best', limits: { desktop: [0.1, 0.25], mobile: [0.1, 0.25] } },
  { id: 'ttfb', label: 'First answer', code: 'TTFB', help: 'Until your site began to answer', limits: { desktop: [800, 1800], mobile: [800, 1800] } },
  { id: 'tti', label: 'Ready to use', code: 'TTI', help: 'Until the page reacts quickly', limits: { mobile: [3800, 7300] } },
];

export function gradeMetric({ limits }: Metric, device: Device, value: number): Grade | undefined {
  const [good, fair] = limits[device] ?? [];
  return good === undefined || fair === undefined ? undefined : value <= good ? 'good' : value <= fair ? 'fair' : 'poor';
}

/** Lighthouse measures in milliseconds. */
export const duration = (ms: number) => (ms < 1000 ? `${Math.round(ms)} ms` : `${(ms / 1000).toFixed(ms < 9950 ? 1 : 0)} s`);
export const metricText = (id: MetricId, value: number | null | undefined): string => (typeof value !== 'number' ? '\u2013' : id === 'cls' ? value.toFixed(value && value < 0.01 ? 3 : 2) : duration(value));
export const scoreText = (report: Report | undefined): string => (typeof report?.performanceScore === 'number' ? String(Math.round(report.performanceScore)) : '\u2013');

const FAILURES: Record<string, string> = {
  NOT_REACHABLE: 'The page could not be reached.', DNS_FAILURE: 'The name of the page was not found in DNS.', NOT_HTML: 'The address does not lead to a web page.', LIGHTHOUSE_TIMEOUT: 'The page took too long to load.',
};
export const failureText = (report: Report) => FAILURES[report.error?.code ?? ''] ?? 'The test could not be finished.';

/** The finished tests from old to new, for a chart. Only those with both values, so that the two lines have the same points. */
export function history(tests: SpeedTest[], metric: MetricId | 'performanceScore'): { date: string; desktop: number; mobile: number }[] {
  return sortTests(tests).reverse().flatMap((t) => {
    const desktop = t.desktopReport?.[metric], mobile = t.mobileReport?.[metric];
    return typeof desktop === 'number' && typeof mobile === 'number' ? [{ date: t.date, desktop, mobile }] : [];
  });
}

/** The address as Cloudflare names pages: without https://. It has to belong to the domain. */
export function pageAddress(text: string, zone: string): { url: string } | { problem: string } {
  const typed = text.trim();
  if (!typed) return { problem: 'Enter the address of a page.' };
  const full = /^[a-z][a-z\d+.-]*:\/\//i.test(typed) ? typed : `https://${typed}`;
  if (!URL.canParse(full) || /\s/.test(typed)) return { problem: 'This is not a web address.' };
  const { protocol, hostname, host, pathname, search, username } = new URL(full);
  if (protocol !== 'https:' && protocol !== 'http:') return { problem: 'Enter an address that starts with https://.' };
  if (username) return { problem: 'Leave out the name and password.' };
  if (hostname !== ascii(zone) && !hostname.endsWith(`.${ascii(zone)}`)) return { problem: `Only pages of ${zone} can be tested here.` };
  return { url: `${host}${pathname === '/' && !search ? '' : pathname}${search}` };
}

/** Cloudflare may list the start page with or without the slash at the end, and a name such as münchen.de in both forms. */
export function samePage(...pages: [string, string]): boolean {
  const [a, b] = pages.map((page) => (URL.canParse(`https://${page}`) ? new URL(`https://${page}`).href : page).replace(/\/$/, ''));
  return a === b;
}

/**
 * Cloudflare has no request to change a schedule, only to delete one and to create one. If it refuses the new one, the old one is set again.
 * Tells `onGone` if that fails too, because then the page has no schedule at all.
 */
export async function changeSchedule(old: Frequency | '', next: Frequency | '', { stop, start, onGone }: { stop: () => Promise<unknown>; start: (frequency: Frequency) => Promise<unknown>; onGone: () => void }): Promise<void> {
  if (old) await stop();
  if (!next) return;
  try {
    await start(next);
  } catch (error) {
    if (!old) throw error;
    const back = await start(old).then(() => true, () => false);
    if (!back) onGone();
    // No longer Cloudflare's own error: the token was allowed to delete, so no permission is missing, whatever the status is.
    throw new Error(`${back ? 'The new schedule was refused, so the old one stays.' : 'The old schedule was removed, but the new one could not be set.'} ${(error as Error).message}`, { cause: error });
  }
}

/** Names for the points of the chart, which have to differ: the day, or the time as well if a day has several tests. */
export function pointNames(dates: string[]): string[] {
  const day = dates.map((d) => new Date(d).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }));
  if (new Set(day).size === day.length) return day;
  const seen = new Map<string, number>();
  return dates.map((d) => {
    const name = new Date(d).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }), n = (seen.get(name) ?? 0) + 1;
    seen.set(name, n);
    return n > 1 ? `${name} (${n})` : name;
  });
}
