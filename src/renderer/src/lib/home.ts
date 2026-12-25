/** One day of traffic, or of several domains added up. */
export interface Day {
  requests: number;
  cached: number;
  bytes: number;
  threats: number;
  pageViews: number;
  /** Unique within one day and one domain. */
  visitors: number;
}

export interface Period {
  /** Full days in UTC, which is how Cloudflare stores daily traffic. */
  days: string[];
  /** As many days directly before them. */
  before: string[];
  /** Not over yet, so it is never counted or compared. */
  today: string;
}

const DAY = 86_400_000;
const NO_TRAFFIC: Day = { requests: 0, cached: 0, bytes: 0, threats: 0, pageViews: 0, visitors: 0 };

export const greeting = (hour: number) => (hour >= 5 && hour < 12 ? 'Good morning' : hour >= 12 && hour < 18 ? 'Good afternoon' : 'Good evening');

export function period(length: number, now = Date.now()): Period {
  const back = (n: number) => new Date(now - n * DAY).toISOString().slice(0, 10);
  const run = (last: number) => Array.from({ length }, (_, i) => back(last + length - 1 - i));
  return { days: run(1), before: run(1 + length), today: back(0) };
}

/** Change in percent, or null if there is nothing to compare with. */
export const change = (now: number, before: number | undefined) => (before ? ((now - before) / before) * 100 : null);

export function changeText(percent: number): string {
  const size = Math.abs(percent);
  if (size > 0 && size < 0.1) return '<0.1%';
  return size >= 1000 ? '>999%' : `${size.toLocaleString('en-US', { maximumFractionDigits: size < 100 ? 1 : 0 })}%`;
}

/** Round marks below a bar, and the value at its end, which leaves some room after `max`. */
export function ruler(max: number): { end: number; ticks: number[] } {
  const pow = 10 ** Math.max(0, Math.floor(Math.log10(Math.max(max, 1))) - 1);
  const step = [1, 2, 5, 10, 20, 50].map((m) => m * pow).find((s) => max / s <= 4.6)!;
  const end = (Math.floor(max / step + 0.08) + 1) * step;
  return { end, ticks: Array.from({ length: Math.round(end / step) }, (_, i) => i * step) };
}

/** Positions of the largest values: about a quarter of them, and never a zero. */
export function busiest(values: number[]): Set<number> {
  const order = values.map((_, i) => i).filter((i) => values[i] > 0).sort((a, b) => values[b] - values[a]);
  return new Set(order.slice(0, Math.max(1, Math.round(values.length / 4))));
}

export const chunk = <T,>(list: T[], size: number): T[][] => Array.from({ length: Math.ceil(list.length / size) }, (_, i) => list.slice(i * size, (i + 1) * size));

export const add = (days: Day[]): Day =>
  days.reduce((sum, d) => ({ requests: sum.requests + d.requests, cached: sum.cached + d.cached, bytes: sum.bytes + d.bytes, threats: sum.threats + d.threats, pageViews: sum.pageViews + d.pageViews, visitors: sum.visitors + d.visitors }), NO_TRAFFIC);

/** One entry per date, over all the given domains. Cloudflare leaves out days without traffic. */
export const byDate = (dates: string[], domains: Map<string, Day>[]): Day[] => dates.map((date) => add(domains.flatMap((d) => d.get(date) ?? [])));
