/** Web Analytics: time slots, rankings and Core Web Vitals. Cloudflare names its datasets after real user monitoring (RUM). */
export interface Period {
  id: string;
  label: string;
  hourly: boolean;
  slots: number;
}

export const PERIODS: Period[] = [
  { id: '24h', label: 'Last 24 hours', hourly: true, slots: 24 },
  { id: '7d', label: 'Last 7 days', hourly: false, slots: 7 },
  { id: '30d', label: 'Last 30 days', hourly: false, slots: 30 },
];

/** Every hour or UTC day of a period, written like Cloudflare writes them. The last one is still running. */
export function slotsOf({ hourly, slots }: Period, now = Date.now()): string[] {
  const size = hourly ? 3_600_000 : 86_400_000;
  const last = Math.floor(now / size) * size;
  return Array.from({ length: slots }, (_, i) => new Date(last - (slots - 1 - i) * size).toISOString().replace('.000', '').slice(0, hourly ? undefined : 10));
}
export const startOf = (slot: string) => (slot.includes('T') ? slot : `${slot}T00:00:00Z`);

export interface Group {
  count: number;
  sum?: { visits: number };
  dimensions?: { value: string | null };
}

/** Cloudflare leaves out hours and days without a visit. */
export function perSlot(slots: string[], groups: Group[]) {
  const found = new Map(groups.map((g) => [g.dimensions?.value, g]));
  return slots.map((slot) => ({ slot, views: found.get(slot)?.count ?? 0, visits: found.get(slot)?.sum?.visits ?? 0 }));
}

/** The largest entries. Values that get the same name are added up. */
export function ranked(groups: Group[], label: (value: string) => string, value: (g: Group) => number, most = 8) {
  const totals = new Map<string, number>();
  for (const g of groups) {
    const name = label(g.dimensions?.value ?? '');
    totals.set(name, (totals.get(name) ?? 0) + value(g));
  }
  return [...totals].map(([l, v]) => ({ label: l, value: v })).filter((i) => i.value > 0).sort((a, b) => b.value - a.value).slice(0, most);
}

export interface Vitals {
  largestContentfulPaintP75?: number | null;
  interactionToNextPaintP75?: number | null;
  cumulativeLayoutShiftP75?: number | null;
}

/** Cloudflare measures times in microseconds, and a negative value means that there is none. */
const ms = (value: number) => (value >= 1_000_000 ? `${(value / 1_000_000).toFixed(1)} s` : `${Math.round(value / 1000)} ms`);
/** The limits are those that Google publishes for Core Web Vitals. */
export const VITALS: { id: keyof Vitals; label: string; good: number; poor: number; show: (value: number) => string; limit: string }[] = [
  { id: 'largestContentfulPaintP75', label: 'Main content shown after', good: 2_500_000, poor: 4_000_000, show: ms, limit: '2.5 s' },
  { id: 'interactionToNextPaintP75', label: 'Reaction to clicks after', good: 200_000, poor: 500_000, show: ms, limit: '200 ms' },
  { id: 'cumulativeLayoutShiftP75', label: 'Layout shift score', good: 0.1, poor: 0.25, show: (v) => v.toFixed(2), limit: '0.1' },
];
export type Rating = 'good' | 'fair' | 'poor';
/** Null when nothing was measured. Only the layout shift can really be zero. */
export function rate(vital: (typeof VITALS)[number], value: number | null | undefined): Rating | null {
  if (typeof value !== 'number' || value < 0 || (value === 0 && vital.id !== 'cumulativeLayoutShiftP75')) return null;
  return value <= vital.good ? 'good' : value <= vital.poor ? 'fair' : 'poor';
}
