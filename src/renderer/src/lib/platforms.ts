/** Workers for Platforms: the Workers of customers, their figures, and deleting them by tag. */
import type { Row } from './resource';

/** Stands in the address where the name of a Worker would be. No Worker can begin with it. */
export const PART = '~';
export const partIn = (text?: string) => (text?.startsWith(PART) ? text.slice(PART.length) : undefined);

export interface CustomerScript extends Row { script?: { id?: string; tags?: string[] | null }; modified_on?: string }
export const nameOfScript = (row: CustomerScript) => row.script?.id ?? '';
/** All tags with how many Workers have them, the most common first. */
export function tagsOf(rows: CustomerScript[]): { tag: string; count: number }[] {
  const found = new Map<string, number>();
  for (const row of rows) for (const tag of new Set(row.script?.tags ?? [])) found.set(tag, (found.get(tag) ?? 0) + 1);
  return [...found].map(([tag, count]) => ({ tag, count })).sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag));
}

/** Only Workers with this tag. Cloudflare's own form: "tag:yes". */
export function onlyTag(tag: string): string {
  // Without a tag, or with a comma in it, the question would be another one, and so would the Workers that are deleted.
  if (!tag.trim() || /[,&]/.test(tag)) throw new Error('This tag cannot be used to delete Workers.');
  return `${tag}:yes`;
}
/** The names that Cloudflare would delete. Throws if one of them does not have the tag, because then the question was understood in another way. */
export function toDelete(rows: CustomerScript[], tag: string): string[] {
  const odd = rows.find((r) => !nameOfScript(r) || !r.script?.tags?.includes(tag));
  if (odd) throw new Error(`Cloudflare also names ${nameOfScript(odd) || 'a Worker without a name'}, which does not have this tag. Nothing was deleted. Delete the Workers one by one instead.`);
  return rows.map(nameOfScript).sort();
}
export const sameNames = (a: string[], b: string[]) => a.length === b.length && a.every((name, i) => name === b[i]);
/** What is typed to delete them: the tag, unless nobody would want to type it. */
export const wordFor = (tag: string) => (tag.length <= 40 ? tag : 'delete');
