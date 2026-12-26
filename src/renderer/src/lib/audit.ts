/** The audit log: how it is searched, what its figures ask for, and how two changes of the same item differ. */
import type { Filter, FilterField } from './filters';
import { askAccount } from './questions';
import { course, top } from './ranges';

export interface AuditEntry {
  id: string;
  action: { description?: string; result?: string; time: string; type?: string };
  actor?: { email?: string; type?: string; id?: string; context?: string; token_id?: string; token_name?: string; ip_address?: string };
  resource?: { product?: string; type?: string; id?: string; scope?: unknown; request?: unknown; response?: unknown };
  raw?: { cf_ray_id?: string; method?: string; status_code?: number; uri?: string; user_agent?: string };
  zone?: { id?: string; name?: string };
}

export const ACTORS: Record<string, string> = { account: 'Account token', cloudflare_admin: 'Cloudflare staff', delegated_service: 'Cloudflare service', system: 'Cloudflare system', user: 'User' };
export const CONTEXTS: Record<string, string> = { api: 'API', api_key: 'Global API key', api_token: 'API token', dash: 'Dashboard', oauth: 'Connected app', origin_ca_key: 'Origin CA key' };
export const KINDS: Record<string, string> = { create: 'Created', update: 'Updated', delete: 'Deleted', view: 'Viewed' };
const SCOPES: Record<string, string> = { accounts: 'The account', zones: 'A domain', user: 'A user', memberships: 'A membership' };
export const words = (s?: string) => (s ?? '').replace(/_/g, ' ');

export const personOf = (e: AuditEntry) => e.actor?.email || e.actor?.token_name || ACTORS[e.actor?.type ?? ''] || 'Unknown';
/** What was changed, from the most to the least specific. */
export const subject = (e: AuditEntry) => [e.zone?.name, words(e.resource?.product), words(e.resource?.type)].filter(Boolean);
export const signedIn = (e: AuditEntry) => [CONTEXTS[e.actor?.context ?? ''], e.actor?.email && e.actor.token_name].filter(Boolean).join(': ');
export const titleOf = (e: AuditEntry) => words(e.action.description || e.action.type) || 'Unknown change';

/* ---------- Time ---------- */

/** A number of days up to now, or two dates. They mean days of local time, or those of UTC, which the bars of the figures stand for. */
export type When = { days: number } | { from: string; to: string; utc?: true };
export const PRESETS: [string, string][] = [['1', '24 hours'], ['7', '7 days'], ['30', '30 days'], ['90', '90 days'], ['own', 'Dates']];
const HOUR = 3_600_000, DAY = 24 * HOUR;
/** Cloudflare keeps the log for 18 months. */
const KEPT = 548;

export const isoDay = (t: number, utc?: true) => { if (utc) return new Date(t).toISOString().slice(0, 10); const d = new Date(t), two = (n: number) => String(n).padStart(2, '0'); return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`; };
/** The first moment of a day. */
const startOf = (date: string, utc?: true) => Date.parse(`${date}T00:00:00${utc ? 'Z' : ''}`);
export function whenProblem(when: When, now = Date.now()): string | null {
  if ('days' in when) return null;
  if (!when.from || !when.to) return 'Choose both dates.';
  if (when.from > when.to) return 'The first date has to be before the second one.';
  if (when.from > isoDay(now, when.utc)) return 'This is in the future.';
  return startOf(when.from, when.utc) < now - KEPT * DAY ? 'Cloudflare keeps the log for 18 months.' : null;
}
/** The last day counts as a whole. */
export function bounds(when: When, now = Date.now()): { since: string; before: string } {
  const iso = (t: number) => new Date(t).toISOString();
  if ('days' in when) return { since: iso(now - when.days * DAY), before: iso(now) };
  const end = new Date(startOf(when.to, when.utc));
  // A day of local time can have 23 or 25 hours.
  if (when.utc) end.setUTCDate(end.getUTCDate() + 1);
  else end.setDate(end.getDate() + 1);
  return { since: iso(startOf(when.from, when.utc)), before: iso(Math.min(end.getTime(), now)) };
}

/* ---------- Filters ---------- */

/** Names in the list, and in the figures where they have one. */
const NAMES: Record<string, { list: string; figures?: string; number?: true }> = {
  action: { list: 'action_type', figures: 'actionType' }, result: { list: 'action_result', figures: 'actionResult' }, person: { list: 'actor_email', figures: 'actorEmail' }, token: { list: 'actor_token_name', figures: 'actorTokenName' },
  actor: { list: 'actor_type', figures: 'actorType' }, way: { list: 'actor_context', figures: 'actorContext' }, ip: { list: 'actor_ip_address' }, product: { list: 'resource_product', figures: 'resourceProduct' }, type: { list: 'resource_type', figures: 'resourceType' },
  item: { list: 'resource_id', figures: 'resourceId' }, scope: { list: 'resource_scope', figures: 'resourceScope' }, zone: { list: 'zone_name' }, area: { list: 'product_category' },
  method: { list: 'raw_method', figures: 'rawMethod' }, status: { list: 'raw_status_code', figures: 'rawStatusCode', number: true }, ray: { list: 'raw_cf_ray_id' },
};
/** Reading is logged too. Like Cloudflare's dashboard, it is left out until somebody takes this filter away. */
export const FIRST_FILTERS: Filter[] = [{ field: 'action', op: 'not', value: 'view' }];
/** An area stands for a number of products. Cloudflare adds a product that is named beside it, so both together would show more instead of less. */
const SAME: Record<string, string> = { area: 'product' };
const thing = ({ field, op }: Filter) => (op === 'is' && SAME[field]) || field;
/** Nothing can be two things at once, so a second "is" replaces the first. Several values can be left out. */
export const settle = (list: Filter[]) => list.filter((f, i) => !list.slice(i + 1).some((x) => thing(x) === thing(f) && x.op === f.op && (f.op === 'is' || x.value === f.value)));

export function listQuery(filters: Filter[]): Record<string, string[]> {
  const query: Record<string, string[]> = {};
  for (const { field, op, value } of filters) if (NAMES[field]) (query[`${NAMES[field].list}${op === 'not' ? '.not' : ''}`] ??= []).push(value);
  return query;
}
/** Filters that the figures cannot take. They would count too much. */
export const unknownToFigures = (filters: Filter[]) => filters.filter((f) => !NAMES[f.field]?.figures);

const options = (names: Record<string, string>) => Object.entries(names);
export function auditFields({ products, areas, zones, suggest }: { products: [string, string][]; areas: [string, string][]; zones: [string, string][]; /** Values of a field that were seen lately. */ suggest: (field: 'person' | 'token' | 'type') => () => Promise<string[]> }): FilterField[] {
  return [
    { id: 'person', label: 'Person', placeholder: 'name@example.com', suggest: suggest('person') },
    { id: 'action', label: 'Kind of change', options: options(KINDS) },
    { id: 'result', label: 'Result', options: [['success', 'Worked'], ['failure', 'Failed']] },
    ...(products.length ? [{ id: 'product', label: 'Product', options: products }] : [{ id: 'product', label: 'Product', placeholder: 'dns', hint: 'As it stands in the log' }]),
    ...(areas.length ? [{ id: 'area', label: 'Area', options: areas, ops: ['is' as const], hint: 'Takes the place of a filter for one product.' }] : []),
    { id: 'type', label: 'Type of item', placeholder: 'record', suggest: suggest('type') },
    { id: 'item', label: 'Item ID', placeholder: 'ID of the item' },
    ...(zones.length ? [{ id: 'zone', label: 'Domain', options: zones }] : [{ id: 'zone', label: 'Domain', placeholder: 'example.com' }]),
    { id: 'way', label: 'Signed in with', options: options(CONTEXTS) },
    { id: 'token', label: 'Name of the API token', placeholder: 'Deploy from CI', suggest: suggest('token') },
    { id: 'actor', label: 'Who it was', options: options(ACTORS) },
    { id: 'ip', label: 'IP address', placeholder: '203.0.113.7', check: (v) => !/^[\da-f.:]+$/i.test(v) && 'Enter one IP address, without a range.' },
    { id: 'scope', label: 'What it belongs to', options: options(SCOPES) },
    { id: 'method', label: 'HTTP method', options: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].map((m) => [m, m]) },
    { id: 'status', label: 'HTTP status', placeholder: '403', check: (v) => !/^[1-5]\d\d$/.test(v) && 'Enter a status code from 100 to 599.' },
    { id: 'ray', label: 'Ray ID', ops: ['is'], placeholder: '9f1c2a3b4d5e6f70', check: (v) => !/^[\da-f]{16}$/i.test(v) && 'A Ray ID has 16 letters and numbers.' },
  ];
}

/* ---------- Figures ---------- */

type By<D> = { count: number; dimensions: D };
export type AuditFigures = {
  all: { count: number; uniq: { actors: number; products: number } }[];
  points: By<{ time: string; actionResult: string }>[];
  people: By<{ actorEmail: string; actorTokenName: string; actorType: string }>[];
  products: By<{ resourceProduct: string }>[];
  kinds: By<{ actionType: string }>[];
  types: By<{ resourceType: string }>[];
  ways: By<{ actorContext: string }>[];
  failed: By<{ rawStatusCode: number }>[];
};
const SET = 'auditLogsGroups';

/** Points for a chart: hours for up to two days, days for up to three months, and weeks for more. */
export function pointsOf(since: string, before: string): { points: number[]; step: number; field: 'datetimeHour' | 'date'; unit: 'hour' | 'day' | 'week' } {
  const from = Date.parse(since), to = Date.parse(before), long = to - from, unit = long <= 2 * DAY ? 'hour' : long <= 92 * DAY ? 'day' : 'week';
  const base = unit === 'hour' ? HOUR : DAY, step = unit === 'week' ? 7 * DAY : base, start = Math.floor(from / base) * base;
  return { unit, step, field: unit === 'hour' ? 'datetimeHour' : 'date', points: Array.from({ length: Math.max(1, Math.ceil((to - start) / step)) }, (_, i) => start + i * step) };
}
export type Points = ReturnType<typeof pointsOf>;
/** The time that a bar stands for. */
export const timeOf = ({ points, step }: Points, i: number): When => ({ from: isoDay(points[i], true), to: isoDay(points[i] + step - DAY, true), utc: true });
export const namesOf = ({ points, unit }: Points) => points.map((t) => (unit === 'hour' ? new Date(t).toLocaleString(undefined, { weekday: 'short', hour: '2-digit', minute: '2-digit' }) : `${unit === 'week' ? 'From ' : ''}${new Date(t).toLocaleDateString(undefined, { month: 'short', day: 'numeric', timeZone: 'UTC' })}`));

export async function loadAudit(account: string, when: When, filters: Filter[]): Promise<AuditFigures & { slots: Points }> {
  const { since, before } = bounds(when), slots = pointsOf(since, before), variables: Record<string, unknown> = { since, until: before }, types: Record<string, string> = {};
  const parts = filters.flatMap(({ field, op, value }, i) => {
    const known = NAMES[field];
    if (!known?.figures) return [];
    variables[`f${i}`] = known.number ? Number(value) : value;
    types[`f${i}`] = known.number ? 'uint16!' : 'string!';
    return [`{ ${known.figures}${op === 'not' ? '_neq' : ''}: $f${i} }`];
  });
  const now = `datetime_geq: $since, datetime_leq: $until${parts.length ? `, AND: [${parts.join(', ')}]` : ''}`;
  const list = (dimensions: string, more = '') => `${SET}(limit: 50, filter: { ${now}${more} }, orderBy: [count_DESC]) { count dimensions { ${dimensions} } }`;
  const found = await askAccount<AuditFigures>(account, 'AuditFigures', {
    all: `${SET}(limit: 1, filter: { ${now} }) { count uniq { actors products } }`,
    points: `${SET}(limit: 2000, filter: { ${now} }, orderBy: [${slots.field}_ASC]) { count dimensions { time: ${slots.field} actionResult } }`,
    people: list('actorEmail actorTokenName actorType'), products: list('resourceProduct'), kinds: list('actionType'), types: list('resourceType'), ways: list('actorContext'), failed: list('rawStatusCode', ', actionResult: "failure"'),
  }, variables, types);
  return { ...found, slots };
}
/** Values that were seen in the last 90 days, the most common first. */
export async function loadSeen(account: string, field: 'person' | 'token' | 'type'): Promise<string[]> {
  const name = NAMES[field].figures!, { since, before } = bounds({ days: 90 });
  const { seen } = await askAccount<{ seen: By<{ value: string }>[] }>(account, 'AuditSeen', { seen: `${SET}(limit: 100, filter: { datetime_geq: $since, datetime_leq: $until, ${name}_neq: "" }, orderBy: [count_DESC]) { count dimensions { value: ${name} } }` }, { since, until: before });
  return seen.map((s) => s.dimensions.value).filter(Boolean);
}

export const courseOf = ({ slots, points }: Pick<AuditFigures, 'points'> & { slots: Points }, failed: boolean) => course(slots, points.filter((p) => (p.dimensions.actionResult === 'failure') === failed), (p) => p.dimensions.time, (p) => p.count, 'sum');
export const failures = (points: AuditFigures['points']) => points.reduce((n, p) => (p.dimensions.actionResult === 'failure' ? n + p.count : n), 0);
/** People by their address, programs by the name of their token, and everybody else by what they are. The ID says which filter finds them. */
export const crowd = (people: AuditFigures['people']) => top(people, ({ dimensions: d }) => d.actorEmail || d.actorTokenName || ACTORS[d.actorType] || 'Unknown', (p) => p.count, ({ dimensions: d }) => (d.actorEmail ? `person ${d.actorEmail}` : d.actorTokenName ? `token ${d.actorTokenName}` : d.actorType ? `actor ${d.actorType}` : ''));

/* ---------- The history of one item ---------- */

export type Known = 'exact' | 'approximate' | 'unavailable';
const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const filled = (v: unknown) => (isObject(v) ? Object.keys(v).length > 0 : Array.isArray(v) ? v.length > 0 : false);

/** Every single value with the way to it. A list of plain values stays together. */
export function flat(value: unknown, path = ''): Map<string, string> {
  const out = new Map<string, string>();
  if (isObject(value) || (Array.isArray(value) && value.some((v) => v && typeof v === 'object'))) {
    for (const [k, v] of Object.entries(value)) for (const [p, text] of flat(v, path ? `${path}.${k}` : k)) out.set(p, text);
  } else if (value !== undefined) out.set(path, Array.isArray(value) ? value.map(String).join(', ') : value === null ? 'null' : String(value));
  return out;
}
/** The item as it was after a change. Answers have all of it, and requests only what was sent. */
function contentOf(e: AuditEntry, part: 'response' | 'request'): unknown {
  const body = e.resource?.[part];
  return isObject(body) && 'result' in body && ('success' in body || 'errors' in body) ? body.result : body;
}
export interface Difference { field: string; before?: string; after?: string }
/** What differs between two changes of one item. Null if Cloudflare did not keep the same part of both. */
export function differences(a: AuditEntry, b: AuditEntry): Difference[] | null {
  const [older, newer] = Date.parse(a.action.time) <= Date.parse(b.action.time) ? [a, b] : [b, a];
  for (const part of ['response', 'request'] as const) {
    const [x, y] = [contentOf(older, part), contentOf(newer, part)];
    if (!filled(x) || !filled(y)) continue;
    const before = flat(x), after = flat(y);
    return [...new Set([...before.keys(), ...after.keys()])].filter((k) => before.get(k) !== after.get(k)).map((field) => ({ field, before: before.get(field), after: after.get(field) }));
  }
  return null;
}
