/** What a single DNS record needs besides its value: tags, another type, and records that hide each other. */
import { fullName, hasPriority, oneLine, PROXIABLE, shortName, toBody, type RecordForm } from './dns';
import { ascii } from './tunnel';
import type { DnsRecord, Zone } from './types';

export const isPaid = (zone: Pick<Zone, 'plan'>) => !/^free/i.test(zone.plan.name);
/** Characters in a comment, by plan. */
export const commentLimit = (zone: Pick<Zone, 'plan'>) => (isPaid(zone) ? 500 : 100);

/* ---------- Tags ---------- */

const TAGS = 20, NAME = 32, VALUE = 100;
/** Tags out of what somebody typed, one for each line. A value can contain a comma. */
export const readTags = (text: string) => [...new Set(text.split('\n').map((t) => t.trim()).filter(Boolean).map((t) => { const at = t.indexOf(':'); return at < 0 ? `${t}:` : `${t.slice(0, at).trim()}:${t.slice(at + 1).trim()}`; }))];
export const showTag = (tag: string) => tag.replace(/:$/, '');
export function tagsProblem(tags: string[]): string | null {
  for (const tag of tags) {
    const at = tag.indexOf(':'), name = tag.slice(0, at);
    if (!/^[\w-]+$/.test(name)) return `“${name || tag}” cannot be the name of a tag. Use letters, numbers, - and _.`;
    if (name.length > NAME) return `The name of a tag has at most ${NAME} characters: ${name}`;
    if (/^cf-/i.test(name)) return `Tags that begin with cf- belong to Cloudflare: ${name}`;
    if (tag.length - at - 1 > VALUE) return `The value of the tag ${name} has at most ${VALUE} characters.`;
  }
  return tags.length > TAGS ? `A record can have at most ${TAGS} tags.` : null;
}

/* ---------- Another type ---------- */

export interface TypeChange {
  post: Record<string, unknown>;
  /** Cloudflare does not keep both beside each other, so the old record goes and the new one comes in one request. */
  atOnce: boolean;
  /** Other records that are in the way. */
  clash: DnsRecord[];
}
/** Cloudflare cannot change the type of a record, so a new one takes its place. It keeps the comment, the tags and what else fits to its type. */
export function typeChange(record: DnsRecord, form: RecordForm, zone: string, all: DnsRecord[]): TypeChange {
  const post = toBody(form, zone), name = String(post.name).toLowerCase(), here = all.filter((r) => r.id !== record.id && r.name.toLowerCase() === name && PROXIABLE.has(r.type));
  if (!form.tags && record.tags?.length) post.tags = record.tags;
  const { flatten_cname: _flat, ...settings } = record.settings ?? {}, address = (type: string) => type === 'A' || type === 'AAAA';
  if (PROXIABLE.has(form.type) && Object.values(settings).some(Boolean)) post.settings = { ...settings, ...post.settings as object };
  if (record.private_routing && address(form.type)) post.private_routing = true;
  const alone = form.type === 'CNAME' || record.type === 'CNAME';
  return {
    post, clash: here.filter((r) => form.type === 'CNAME' ? true : r.type === 'CNAME' && address(form.type)),
    atOnce: record.name.toLowerCase() === name && PROXIABLE.has(record.type) && PROXIABLE.has(form.type) && alone,
  };
}
/** What stands in the form after another type was chosen. The name and everything that does not depend on the type stays. */
export const keepForm = (fresh: RecordForm, { type, name, comment, tags, ttl, proxied }: RecordForm): RecordForm => ({ ...fresh, name, comment, tags, ttl, proxied: PROXIABLE.has(fresh.type) && PROXIABLE.has(type) ? proxied : fresh.proxied });

/** Everything that somebody else could have changed since the record was loaded. */
export const sameRecord = (a: DnsRecord, b: DnsRecord) => { const all = (r: DnsRecord) => JSON.stringify([r.type, r.name, oneLine(r), hasPriority(r.type) ? r.priority : 0, r.ttl, !!r.proxied, r.comment ?? '', [...(r.tags ?? [])].sort(), Object.entries(r.settings ?? {}).filter(([, on]) => on).sort()]); return all(a) === all(b); };

/* ---------- Records that others hide ---------- */

/** Nobody gets this record as an answer, because NS records hand its name to other nameservers. */
export const isHidden = (r: DnsRecord) => !!r.meta?.shadowed_by?.length && (!r.meta.is_glue || !!r.meta.dead_glue);
/** The name that is handed over. */
export function hiddenBy(r: DnsRecord, all: DnsRecord[]): string | undefined {
  const ns = all.filter((x) => r.meta?.shadowed_by?.includes(x.id)).map((x) => x.name);
  return ns.sort((a, b) => a.length - b.length)[0];
}
/** What a record that is being written would hide, or by what it would be hidden. */
export function shadowNote(form: Pick<RecordForm, 'type' | 'name' | 'content'>, zone: string, all: DnsRecord[], own?: string): string | null {
  const name = fullName(form.name, zone).toLowerCase(), apex = ascii(zone), others = all.filter((r) => r.id !== own);
  if (name === apex) return null;
  const above = others.filter((r) => r.type === 'NS' && r.name.toLowerCase() !== apex && (name === r.name.toLowerCase() ? form.type !== 'NS' && form.type !== 'DS' : name.endsWith(`.${r.name.toLowerCase()}`))).map((r) => r.name).sort((a, b) => a.length - b.length)[0];
  // The address of a nameserver is still needed.
  const glue = (form.type === 'A' || form.type === 'AAAA') && others.some((r) => r.type === 'NS' && r.content?.replace(/\.$/, '').toLowerCase() === name);
  if (above && !glue) return `NS records hand ${above} to other nameservers, so nobody gets this record as an answer. Add it there instead.`;
  if (form.type !== 'NS') return null;
  const below = others.filter((r) => !['NS', 'DS'].includes(r.type) || r.name.toLowerCase() !== name).filter((r) => { const n = r.name.toLowerCase(); return n === name || n.endsWith(`.${name}`); });
  const lost = below.filter((r) => !(['A', 'AAAA'].includes(r.type) && r.name.toLowerCase() === form.content.trim().replace(/\.$/, '').toLowerCase()));
  return lost.length ? `This hands ${name} and everything below it to other nameservers. ${lost.length === 1 ? `Your record ${lost[0].type} ${shortName(lost[0].name, zone)} is` : `${lost.length} of your records are`} then no longer used.` : null;
}

/* ---------- The list ---------- */

export type SortKey = 'type' | 'name' | 'content' | 'ttl' | 'proxied';
export interface Sort { key: SortKey; down: boolean }
/** From the domain itself down, then by letters: names are compared from their end. */
const nameKey = (name: string) => name.split('.').reverse().join('.');
export function sorted(list: DnsRecord[], sort: Sort | null): DnsRecord[] {
  if (!sort) return list;
  const value = (r: DnsRecord): string | number => (sort.key === 'name' ? nameKey(r.name) : sort.key === 'content' ? oneLine(r) : sort.key === 'ttl' ? r.ttl : sort.key === 'proxied' ? (r.proxied ? 0 : PROXIABLE.has(r.type) ? 1 : 2) : r.type);
  const compare = (a: string | number, b: string | number) => (typeof a === 'number' && typeof b === 'number' ? a - b : String(a).localeCompare(String(b), 'en', { numeric: true }));
  return list.map((r, i) => ({ r, i, v: value(r) })).sort((a, b) => (sort.down ? -1 : 1) * compare(a.v, b.v) || a.i - b.i).map(({ r }) => r);
}
/** A click on a column sorts by it, a second one turns it around, a third one brings back the order of Cloudflare. */
export const nextSort = (sort: Sort | null, key: SortKey): Sort | null => (sort?.key !== key ? { key, down: false } : sort.down ? null : { key, down: true });

/** Share of the records that a plan allows, from which one should know. */
export const NEARLY_FULL = 0.85;
