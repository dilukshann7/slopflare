/** Durable Objects: which object is meant, and what its database answers. */
import { num } from './format';

export interface Namespace { id: string; name?: string; class?: string; script?: string; use_sqlite?: boolean }

export type Place = 'none' | 'eu' | 'fedramp';
/** An object has an ID. One that was made from a name can also be found by that name, together with its place. */
export type ObjectRef = { id: string } | { name: string; place: Place };

const ID = /^[0-9a-f]{64}$/;
export const PLACES: [Place, string][] = [['none', 'Anywhere'], ['eu', 'European Union'], ['fedramp', 'FedRAMP']];

/** What a person entered. An ID already says where the object is. */
export function readRef(text: string, place: Place): ObjectRef {
  const plain = text.trim();
  return ID.test(plain.toLowerCase()) ? { id: plain.toLowerCase() } : { name: text, place };
}
/** How an object stands in the address of a page, and back. */
export const refText = (ref: ObjectRef) => ('id' in ref ? ref.id : `${ref.place}:${ref.name}`);
export function refFrom(text: string): ObjectRef {
  const [, place, name] = /^(none|eu|fedramp):([\s\S]*)$/.exec(text) ?? [];
  return name === undefined ? readRef(text, 'none') : { name, place: place as Place };
}
export const refName = (ref: ObjectRef) => ('id' in ref ? ref.id : ref.name);
/** How the API wants it, in a body or in a query. */
export const refTarget = (ref: ObjectRef): Record<string, string> => ('id' in ref ? { durable_object_id: ref.id } : { durable_object_name: ref.name, jurisdiction: ref.place });
/** The field of the figures that has it. */
export const refField = (ref?: ObjectRef) => (!ref ? undefined : 'id' in ref ? 'objectId' : 'name');

/* ---------- The database of an object ---------- */

type Value = string | number | null | number[];
export interface Result { columns: string[]; rows: Value[][]; meta: { rows_read: number; rows_written: number } }
export interface QueryAnswer { error?: string; results: Result[] }

/** Bytes come as a list of numbers. They are shown by their size and their beginning. */
export const shownValue = (value: Value) => (Array.isArray(value) ? `${num(value.length)} ${value.length === 1 ? 'byte' : 'bytes'}: ${value.slice(0, 16).map((b) => b.toString(16).padStart(2, '0')).join(' ')}${value.length > 16 ? ' …' : ''}` : value);

/** Tables and views with how they were made. One read, and the rows of the tables are not touched. */
export const TABLES = "SELECT name, type, sql FROM sqlite_master WHERE type IN ('table', 'view') AND substr(name, 1, 7) <> 'sqlite_' AND substr(name, 1, 4) <> '_cf_' ORDER BY name";

/** "128 rows read" and what was written, as a sentence. */
export function costText(results: Result[]) {
  const read = results.reduce((n, r) => n + r.meta.rows_read, 0), written = results.reduce((n, r) => n + r.meta.rows_written, 0);
  const rows = (n: number) => `${num(n)} ${n === 1 ? 'row' : 'rows'}`;
  return `${rows(read)} read${written ? `, ${rows(written)} written` : ''}`;
}

/* ---------- Export ---------- */

/** The time of an export has to be in the last 30 days. */
const DAYS_BACK = 30;
export function momentProblem(text: string, now = Date.now()): string | null {
  const t = Date.parse(text);
  return Number.isNaN(t) ? 'Choose a day and a time.' : t > now ? 'Choose a time in the past.' : t < now - DAYS_BACK * 86_400_000 ? `Cloudflare keeps the last ${DAYS_BACK} days. Choose a later time.` : null;
}
