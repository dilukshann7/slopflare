import { dash } from './format';

/** Time ranges for figures, and how the answers of Cloudflare's GraphQL API are put into them. */
export type RangeId = '1h' | '24h' | '3d' | '7d' | '30d';

const HOUR = 3_600_000, DAY = 24 * HOUR;
const KINDS: Record<RangeId, { label: string; span: number; step: number; /** Smallest unit that is asked for. */ unit: number; field: Field }> = {
  '1h': { label: '1 hour', span: HOUR, step: HOUR / 12, unit: HOUR / 12, field: 'datetimeFiveMinutes' },
  '24h': { label: '24 hours', span: DAY, step: HOUR, unit: HOUR, field: 'datetimeHour' },
  '3d': { label: '3 days', span: 3 * DAY, step: 3 * HOUR, unit: HOUR, field: 'datetimeHour' },
  '7d': { label: '7 days', span: 7 * DAY, step: 6 * HOUR, unit: HOUR, field: 'datetimeHour' },
  '30d': { label: '30 days', span: 30 * DAY, step: DAY, unit: DAY, field: 'date' },
};
type Field = 'datetimeFiveMinutes' | 'datetimeHour' | 'date';
export const rangeLabel = (id: RangeId) => KINDS[id].label;

export interface Range {
  id: RangeId;
  label: string;
  /** For filters: `datetime_geq` and `datetime_leq`. */
  since: string;
  until: string;
  /** For filters of datasets by day: `date_geq` and `date_leq`. */
  firstDay: string;
  lastDay: string;
  /** Start of the time before, for a comparison. It ends at `since`, and is as long as the time until now, so that a running hour is not compared with a full one. */
  before: string;
  /** Dimension to group by. A dataset without it needs `date` or a range of its own. */
  field: Field;
  /** Start of each point of a chart. */
  points: number[];
  step: number;
}

/** The last point is still running. The longest range has whole days in UTC, as Cloudflare counts them. */
export function rangeOf(id: RangeId, now = Date.now()): Range {
  const { label, span, step, unit, field } = KINDS[id];
  const start = Math.floor(now / unit) * unit + unit - span, end = now - (now % 1000);
  const iso = (t: number) => new Date(t).toISOString().replace('.000Z', 'Z');
  return { id, label, since: iso(start), until: iso(end), firstDay: iso(start).slice(0, 10), lastDay: iso(now).slice(0, 10), before: iso(start - (end - start)), field, step, points: Array.from({ length: span / step }, (_, i) => start + i * step) };
}

/**
 * With a point for each group that Cloudflare answers with. Medians, percentiles and averages of several hours
 * cannot be put together into one, so their charts are finer than those of figures that add up.
 */
export function finest(range: Range): Range {
  const { span, unit } = KINDS[range.id];
  return unit === range.step ? range : { ...range, step: unit, points: Array.from({ length: span / unit }, (_, i) => range.points[0] + i * unit) };
}

/** The points of a chart, and how long each of them is. */
type Slots = Pick<Range, 'points' | 'step'>;
/** What belongs to each point. Cloudflare leaves out times in which nothing happened: they are 0 for a sum, and null for everything that has no value then. */
export function course<G>(range: Slots, groups: G[], timeOf: (group: G) => string, valueOf: (group: G) => number | null | undefined, how: 'sum'): number[];
export function course<G>(range: Slots, groups: G[], timeOf: (group: G) => string, valueOf: (group: G) => number | null | undefined, how: 'max' | 'last'): (number | null)[];
export function course<G>({ points, step }: Slots, groups: G[], timeOf: (group: G) => string, valueOf: (group: G) => number | null | undefined, how: 'sum' | 'max' | 'last') {
  const found = points.map(() => [] as [t: number, value: number][]);
  for (const group of groups) {
    const text = timeOf(group), t = Date.parse(text.length === 10 ? `${text}T00:00:00Z` : text), value = valueOf(group);
    if (typeof value === 'number' && Number.isFinite(value)) found[Math.floor((t - points[0]) / step)]?.push([t, value]);
  }
  return found.map((values) => {
    if (how === 'sum') return values.reduce((n, [, v]) => n + v, 0);
    if (!values.length) return null;
    return how === 'max' ? Math.max(...values.map(([, v]) => v)) : values.reduce((a, b) => (b[0] >= a[0] ? b : a))[1];
  });
}

/** The average at each point, where a group counts as much as there is in it. */
export function average<G>(range: Slots, groups: G[], timeOf: (group: G) => string, valueOf: (group: G) => number | null | undefined, weightOf: (group: G) => number): (number | null)[] {
  const known = groups.filter((g) => Number.isFinite(valueOf(g) ?? NaN)), sums = course(range, known, timeOf, (g) => valueOf(g)! * weightOf(g), 'sum'), weights = course(range, known, timeOf, weightOf, 'sum');
  return sums.map((n, i) => (weights[i] ? n / weights[i] : null));
}

/** What stands below the points of a chart. Days are those of UTC, everything shorter is local time. */
export function pointNames({ id, points }: Range): string[] {
  const clock = (t: number) => new Date(t).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
  if (id === '30d') return points.map((t) => new Date(t).toLocaleDateString(undefined, { month: 'short', day: 'numeric', timeZone: 'UTC' }));
  return points.map((t) => (id === '1h' || id === '24h' ? clock(t) : `${new Date(t).toLocaleDateString(undefined, { weekday: 'short' })} ${clock(t)}`));
}
/** What one point stands for, as a note below the charts. `finer`: some of them are made with `finest`. */
export const pointNote = ({ id, step }: Range, finer = false) => (id === '30d' ? 'Each point is one day in UTC.' : `Each point is ${step === HOUR / 12 ? '5 minutes' : step === HOUR ? 'one hour' : `${step / HOUR} hours${finer ? ', or one hour for medians and averages' : ''}`}, in your local time.`) + ' The latest minutes can still be missing.';

/** One course for each of the largest groups, and one for all others together. */
export function split<G>(range: Range, groups: G[], timeOf: (group: G) => string, nameOf: (group: G) => string, valueOf: (group: G) => number, most = 4): { name: string; values: number[] }[] {
  const totals = new Map<string, number>();
  for (const g of groups) totals.set(nameOf(g), (totals.get(nameOf(g)) ?? 0) + valueOf(g));
  const names = [...totals].filter(([, n]) => n > 0).sort((a, b) => b[1] - a[1]).map(([name]) => name);
  const own = names.length > most ? names.slice(0, most - 1) : names;
  const lines = own.map((name) => ({ name, values: course(range, groups.filter((g) => nameOf(g) === name), timeOf, valueOf, 'sum') }));
  return names.length > most ? [...lines, { name: 'All others', values: course(range, groups.filter((g) => !own.includes(nameOf(g))), timeOf, valueOf, 'sum') }] : lines;
}

/** The largest entries. Those with the same name are added up. */
export function top<G>(groups: G[], nameOf: (group: G) => string, valueOf: (group: G) => number, idOf = nameOf): { id: string; label: string; value: number }[] {
  const found = new Map<string, { id: string; label: string; value: number }>();
  for (const g of groups) {
    const label = nameOf(g), old = found.get(label);
    if (old) old.value += valueOf(g);
    else found.set(label, { id: idOf(g), label, value: valueOf(g) });
  }
  return [...found.values()].filter((i) => i.value > 0).sort((a, b) => b.value - a.value);
}

/** A share in percent. Null if there is nothing that it could be a share of. */
export const share = (part: number, whole: number) => (whole ? (part / whole) * 100 : null);
export const pct = (n: number | null) => (n === null ? dash : `${new Intl.NumberFormat('en-US', { maximumFractionDigits: n < 1 ? 2 : 1 }).format(n)}%`);
export const total = (values: (number | null)[]) => values.reduce<number>((n, v) => n + (v ?? 0), 0);
