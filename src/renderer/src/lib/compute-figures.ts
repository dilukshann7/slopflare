/** Figures of Queues, Durable Objects, Workflows and Containers: how they are written, and how much is free. */
import { ms } from './data-metrics';
import { dash, num } from './format';
import { eventsQuery, NOTHING, type Frame } from './observability';

const SECOND = 1000, MINUTE = 60 * SECOND, HOUR = 60 * MINUTE, DAY = 24 * HOUR;

const unitOf = (n: number): [size: number, unit: string] => (n < 2 * MINUTE ? [SECOND, 's'] : n < 2 * HOUR ? [MINUTE, 'min'] : n < 2 * DAY ? [HOUR, 'h'] : [DAY, 'days']);
/** A length of time that can be milliseconds or days. */
export function stretch(n: number | null | undefined): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return dash;
  if (n < SECOND) return ms(n);
  const [size, unit] = unitOf(n);
  return `${num(n / size)} ${unit}`;
}
/** Lengths of time for a chart, in the unit of the longest one, so that the scale has round numbers. */
export function scaled(values: (number | null)[]) {
  const most = Math.max(0, ...values.map((v) => v ?? 0)), size = most < SECOND ? 1 : unitOf(most)[0];
  return { values: values.map((v) => v && v / size), format: (n: number) => stretch(n * size) };
}

/** What Workers Free includes in a day, and what can be stored, from Cloudflare's pages about the prices. */
export const INCLUDED = {
  queues: { operations: 10_000 },
  objects: { requests: 100_000, duration: 13_000, rowsRead: 5e6, rowsWritten: 100_000, storage: 5e9 },
  workflows: { steps: 3000 },
} as const;

/** What Workers Paid includes in a month, for all containers together. */
export const CONTAINERS_PAID = { cpu: '375 vCPU minutes', memory: '25 GiB-hours' };
export const GIB_HOUR = 2 ** 30 * 3600;
/** Memory that was held for a time, from byte-seconds. */
export const gibHours = (byteSeconds: number | null | undefined) => (byteSeconds === null || byteSeconds === undefined ? dash : `${num(byteSeconds / GIB_HOUR)} GiB-hours`);

/**
 * A question for lines that containers wrote. Cloudflare does not say in which field of a line its container stands,
 * so its ID is looked for in all of them, and the words only in the message.
 */
export function containerQuery(frame: Frame, look: { words: string; errors: boolean; /** Of the container. Without it, all of them. */ id?: string }, offset?: string) {
  const { parameters, ...rest } = eventsQuery(frame, { ...NOTHING, errors: look.errors, filters: look.words ? [{ field: 'message', op: 'has', value: look.words }] : [] }, offset);
  return { ...rest, parameters: { ...parameters, datasets: ['containers'], ...(look.id && { needle: { value: look.id } }) } };
}

/** Time at the size of 128 MB, which is what Cloudflare bills for a Durable Object. */
export const gbSeconds = (n: number | null | undefined) => (n === null || n === undefined ? dash : `${num(n)} GB-s`);
