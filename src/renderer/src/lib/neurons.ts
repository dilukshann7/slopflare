/** Workers AI is billed in neurons. Some of them are free every day in UTC, and more of them need Workers Paid. */
export const FREE_NEURONS = 10_000;
export const PRICE = 0.011 / 1000;
const DAY = 86_400_000;

export interface Use {
  count: number;
  sum: { totalNeurons: number; totalInputTokens: number; totalOutputTokens: number; totalInferenceTimeMs: number };
  dimensions: { date: string; modelId: string };
}
export interface Failed {
  count: number;
  dimensions: { date: string; modelId: string };
}

/** The last days in UTC, today at the end. */
export const lastDays = (n: number, now = Date.now()) => Array.from({ length: n }, (_, i) => new Date(now - (n - 1 - i) * DAY).toISOString().slice(0, 10));

export const neuronsOn = (rows: Use[], day: string) => rows.reduce((n, r) => (r.dimensions.date === day ? n + r.sum.totalNeurons : n), 0);

/** What went beyond the free part. Every day counts by itself, so a quiet day does not make up for a busy one. */
export function beyond(rows: Use[], days: string[]) {
  const over = days.map((day) => Math.max(0, neuronsOn(rows, day) - FREE_NEURONS)), neurons = over.reduce((n, v) => n + v, 0);
  return { neurons, days: over.filter((v) => v > 0).length, cost: neurons * PRICE };
}

export interface ModelUse {
  id: string;
  requests: number;
  failed: number;
  neurons: number;
  input: number;
  output: number;
  /** Of one request, in milliseconds. */
  time: number | null;
}
/** What each model used in these days, the most expensive one first. */
export function byModel(rows: Use[], failed: Failed[], days: string[]): ModelUse[] {
  const found = new Map<string, ModelUse & { ms: number }>();
  const of = (id: string) => found.get(id) ?? found.set(id, { id, requests: 0, failed: 0, neurons: 0, input: 0, output: 0, time: null, ms: 0 }).get(id)!;
  for (const { count, sum, dimensions } of rows) {
    if (!days.includes(dimensions.date)) continue;
    const m = of(dimensions.modelId);
    m.requests += count;
    m.neurons += sum.totalNeurons;
    m.input += sum.totalInputTokens;
    m.output += sum.totalOutputTokens;
    m.ms += sum.totalInferenceTimeMs;
  }
  for (const { count, dimensions } of failed) if (days.includes(dimensions.date)) of(dimensions.modelId).failed += count;
  return [...found.values()].map(({ ms, ...m }) => ({ ...m, time: m.requests ? ms / m.requests : null })).sort((a, b) => b.neurons - a.neurons || b.requests - a.requests);
}

/** How long until the free neurons start again, such as "5 h 12 min". */
export function untilReset(now = Date.now()) {
  const minutes = Math.max(1, Math.ceil((DAY - (now % DAY)) / 60_000)), hours = Math.floor(minutes / 60);
  return hours ? `${hours} h${minutes % 60 ? ` ${minutes % 60} min` : ''}` : `${minutes} min`;
}
