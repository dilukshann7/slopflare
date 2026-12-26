export const dash = '\u2013';

const plain = new Intl.NumberFormat('en-US', { maximumFractionDigits: 1 });
const compact = new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 });

export function num(n: number | null | undefined): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return dash;
  return Math.abs(n) < 10_000 ? plain.format(n) : compact.format(n);
}
/** A number with its word. */
export const plural = (n: number, one: string, many = `${one}s`) => `${num(n)} ${n === 1 ? one : many}`;

export function bytes(n: number | null | undefined): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return dash;
  const units = ['B', 'kB', 'MB', 'GB', 'TB', 'PB'];
  let i = 0;
  while (Math.abs(n) >= 999.95 && i < units.length - 1) {
    n /= 1000;
    i++;
  }
  return `${i === 0 ? Math.round(n) : plain.format(n)} ${units[i]}`;
}

export function percent(part: number, whole: number): string {
  if (!whole) return dash;
  const p = (part / whole) * 100;
  return `${p > 0 && p < 0.1 ? '<0.1' : plain.format(p)}%`;
}

export function ago(iso: string | number | null | undefined, now = Date.now()): string {
  if (!iso) return dash;
  const t = typeof iso === 'number' ? iso : Date.parse(iso);
  if (Number.isNaN(t)) return dash;
  const s = Math.round((now - t) / 1000);
  const abs = Math.abs(s);
  const steps: [number, number, string][] = [
    [60, 1, 's'], [3600, 60, 'm'], [86_400, 3600, 'h'], [86_400 * 60, 86_400, 'd'], [86_400 * 730, 86_400 * 30.44, 'mo'], [Infinity, 86_400 * 365.25, 'y'],
  ];
  const [, div, unit] = steps.find(([limit]) => abs < limit)!;
  if (abs < 5) return 'now';
  const text = `${Math.floor(abs / div)}${unit}`;
  return s < 0 ? `in ${text}` : `${text} ago`;
}

export function dateTime(iso: string | number | null | undefined): string {
  if (!iso) return dash;
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? dash : d.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
}

export function ttl(seconds: number): string {
  if (seconds === 1) return 'Auto';
  if (seconds < 60) return `${seconds} s`;
  if (seconds < 3600) return `${Math.round(seconds / 60)} min`;
  if (seconds < 86_400) return `${plain.format(seconds / 3600)} hr`;
  return `${plain.format(seconds / 86_400)} d`;
}

/** Splits "a, b" or line-separated input into unique entries. */
export function lines(text: string): string[] {
  return [...new Set(text.split(/[\n,]/).map((s) => s.trim()).filter(Boolean))];
}

/** Rounds an axis maximum up so that it and its half are clean numbers, and whole ones for counts. */
export function niceMax(max: number): number {
  const pow = 10 ** Math.max(0, Math.floor(Math.log10(Math.max(max, 1))));
  return [1, 2, 4, 6, 8, 10].map((m) => m * pow).find((m) => m >= max && m % 2 === 0)!;
}

/** Axis labels: one style for the whole axis, compact as soon as it reaches 10,000. */
export function axisNum(n: number, max: number): string {
  return max >= 10_000 ? compact.format(n) : plain.format(n);
}

let regions: Intl.DisplayNames | undefined;
export function country(code: string): string {
  if (code === 'T1') return 'Tor network';
  if (!/^[A-Z]{2}$/.test(code) || code === 'XX') return 'Unknown';
  regions ??= new Intl.DisplayNames(['en'], { type: 'region' });
  return regions.of(code) ?? code;
}

/** Direction controls can make a name look like another one, so they are shown as their code. */
export const visible = (name: string) => name.replace(/[\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, (c) => `[U+${c.charCodeAt(0).toString(16).toUpperCase().padStart(4, '0')}]`);
