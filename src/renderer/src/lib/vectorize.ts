import { num } from './format';
import type { Row } from './resource';

/** Vectorize stores long lists of numbers that stand for texts or pictures, and finds those that are close to each other. */

export type Metric = 'cosine' | 'euclidean' | 'dot-product';
export interface VectorIndex extends Row { name: string; description?: string; created_on?: string; modified_on?: string; config: { dimensions?: number; metric?: Metric; preset?: string } }
export interface IndexInfo { vectorCount?: number; dimensions?: number; processedUpToDatetime?: string | null }
export interface FilterField { propertyName: string; indexType: 'string' | 'number' | 'boolean' }
export interface Vector { id: string; values?: number[]; namespace?: string | null; metadata?: Row | null }
export interface Match extends Vector { score: number }

export const METRICS: Record<Metric, { label: string; about: string }> = {
  cosine: { label: 'Cosine', about: '1 means the same, and lower is less alike.' },
  euclidean: { label: 'Euclidean', about: '0 means the same, and higher is less alike.' },
  'dot-product': { label: 'Dot product', about: 'Higher is more alike.' },
};
export const metricName = (metric?: string) => METRICS[metric as Metric]?.label ?? metric ?? '';
export const summary = ({ config }: VectorIndex) => [config.dimensions && `${num(config.dimensions)} dimensions`, metricName(config.metric).toLowerCase()].filter(Boolean).join(', ');
/** Vectorize works through changes one after the other, so new vectors can take a while. */
export const seenUpTo = (info: IndexInfo) => (info.processedUpToDatetime && Date.parse(info.processedUpToDatetime) > 0 ? info.processedUpToDatetime : null);

/* ---------- Searching ---------- */

/** Models of Workers AI that turn text into numbers, by how many numbers they give. All take `text`. */
const MAKERS: Record<number, [string, string][]> = {
  384: [['@cf/baai/bge-small-en-v1.5', 'BGE Small, English']],
  768: [['@cf/baai/bge-base-en-v1.5', 'BGE Base, English']],
  1024: [['@cf/baai/bge-large-en-v1.5', 'BGE Large, English'], ['@cf/baai/bge-m3', 'BGE M3, many languages'], ['@cf/qwen/qwen3-embedding-0.6b', 'Qwen3 Embedding, many languages']],
};
export const makersFor = (dimensions?: number) => MAKERS[dimensions ?? 0] ?? [];
/** The numbers that a model gave for one text. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function numbersIn(result: any, dimensions?: number): number[] {
  const values = result?.data?.[0];
  if (!Array.isArray(values) || !values.length || values.some((v) => typeof v !== 'number')) throw new Error('The model gave no numbers for this text.');
  if (dimensions && values.length !== dimensions) throw new Error(`The model gives ${num(values.length)} numbers, but this index needs ${num(dimensions)}.`);
  return values;
}

export const MOST = 50;
export function filterOf(text: string): Row | undefined {
  if (!text.trim()) return undefined;
  let filter: unknown;
  try {
    filter = JSON.parse(text);
  } catch (e) {
    throw new Error(`The filter is not valid JSON. ${(e as Error).message}`);
  }
  if (!filter || typeof filter !== 'object' || Array.isArray(filter)) throw new Error('The filter has to be an object, such as {"category": "shoes"}.');
  const names = Object.keys(filter);
  if (!names.length) return undefined;
  if (new TextEncoder().encode(JSON.stringify(filter)).length >= 2048) throw new Error('The filter is too long. Cloudflare takes less than 2,048 bytes.');
  const wrong = names.find((n) => !n || /["|]|^\$/.test(n) || n.length > 512);
  if (wrong !== undefined) throw new Error(`“${wrong}” cannot be the name of a field in a filter.`);
  return filter as Row;
}
/** Fields in a filter that Vectorize has no index for. It finds nothing by them. */
export const notIndexed = (filter: Row | undefined, fields: FilterField[]) => Object.keys(filter ?? {}).filter((name) => !fields.some((f) => f.propertyName === name || f.propertyName.startsWith(`${name}.`)));
export const exampleFor = (field: FilterField) => JSON.stringify({ [field.propertyName]: field.indexType === 'number' ? { $gte: 10 } : field.indexType === 'boolean' ? true : 'shoes' });
export function countOf(text: string): number {
  const n = Number(text);
  if (!text.trim() || !Number.isInteger(n) || n < 1 || n > MOST) throw new Error(`The number of results has to be a whole number from 1 to ${MOST}.`);
  return n;
}

export const FILTER_TYPES: [FilterField['indexType'], string][] = [['string', 'Text'], ['number', 'Number'], ['boolean', 'Yes or no']];
export const MOST_FILTERS = 10;
export function filterNameProblem(name: string, fields: FilterField[]): string | null {
  if (!name) return 'Give the field a name.';
  if (/["|]|^\$|^\.|\.$|\.\./.test(name) || name.length > 512) return 'The name must not contain " or |, must not begin with $, and can have at most 512 characters.';
  return fields.some((f) => f.propertyName === name) ? `There is already a filter for ${name}.` : null;
}

/** What is known about a vector, in one line. */
export const inShort = (metadata?: Row | null) => Object.entries(metadata ?? {}).map(([k, v]) => `${k}: ${typeof v === 'object' ? JSON.stringify(v) : v}`).join(', ');

/** Vectorize refuses more IDs in one request. */
export const IDS_AT_ONCE = 100;
/** Sends IDs in parts, one after the other. If a part is refused, the error says how many were taken before. */
export async function inParts(ids: string[], send: (part: string[]) => Promise<unknown>): Promise<void> {
  for (let at = 0; at < ids.length; at += IDS_AT_ONCE) {
    try {
      await send(ids.slice(at, at + IDS_AT_ONCE));
    } catch (e) {
      throw at ? new Error(`Only the first ${num(at)} of ${num(ids.length)} vectors are being deleted. ${(e as Error).message}`, { cause: e }) : e;
    }
  }
}

/* ---------- Use of the account ---------- */

/** Dimensions in a month. The first is free on Workers Free, the second is included in Workers Paid. */
export const FREE_VECTORS = { searched: 30_000_000, stored: 5_000_000 };
export const PAID_VECTORS = { searched: 50_000_000, stored: 10_000_000 };
/** What Workers Paid would cost beyond what is included, in dollars. */
export const vectorCost = (searched: number, stored: number) => Math.max(0, searched - PAID_VECTORS.searched) * 1e-8 + Math.max(0, stored - PAID_VECTORS.stored) * 5e-10;

export interface StoredRow { max: { storedVectorDimensions: number; vectorCount: number }; dimensions: { indexName: string; date: string } }
/** The latest figure of each index. Rows come with the newest day first. */
export function latest(rows: StoredRow[]): Map<string, StoredRow['max']> {
  const found = new Map<string, StoredRow['max']>();
  for (const { dimensions, max } of [...rows].sort((a, b) => b.dimensions.date.localeCompare(a.dimensions.date))) if (!found.has(dimensions.indexName)) found.set(dimensions.indexName, max);
  return found;
}
/** What all indexes hold together. One that was deleted has figures for some days more, so only those in the list count, as soon as it is known. */
export const keptNow = (stored: ReturnType<typeof latest>, names?: string[]) => [...stored].reduce((n, [name, { storedVectorDimensions }]) => (!names || names.includes(name) ? n + storedVectorDimensions : n), 0);
