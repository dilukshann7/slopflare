/** Questions about the traffic of a domain: how far back they may go, how filters are asked for, and what happens to figures that a plan leaves out. */
import { CfError, graphql } from './api';
import type { Filter, FilterField, FilterOp } from './filters';
import type { RangeId } from './ranges';
import type { Condition, Groups } from './rules';

/* ---------- What the plan allows ---------- */

export interface Limits {
  enabled: boolean;
  /** Seconds that one question may cover, and how far back it may go. */
  maxDuration: number;
  notOlderThan: number;
  maxPageSize: number;
  /** Paths such as `sum_visits` or `dimensions_clientIP`. */
  availableFields?: string[] | null;
}
export const DATASETS = {
  requests: 'httpRequestsAdaptiveGroups', single: 'httpRequestsAdaptive', events: 'firewallEventsAdaptive', counted: 'firewallEventsAdaptiveByTimeGroups', grouped: 'firewallEventsAdaptiveGroups',
  daily: 'httpRequests1dGroups', workers: 'workersZoneInvocationsAdaptiveGroups', fetches: 'workersZoneSubrequestsAdaptiveGroups',
} as const;
export type Dataset = keyof typeof DATASETS;
export type Allowed = Partial<Record<Dataset, Limits | null>>;

export async function loadLimits(zone: string): Promise<Allowed> {
  const data = await graphql<{ viewer: { zones: { settings: Allowed }[] } }>(
    `query ZoneLimits($zone: string!) {
      viewer { zones(filter: { zoneTag: $zone }) { settings {
        ${Object.entries(DATASETS).map(([alias, name]) => `${alias}: ${name} { enabled maxDuration notOlderThan maxPageSize${['requests', 'single', 'events'].includes(alias) ? ' availableFields' : ''} }`).join('\n        ')}
      } } }
    }`,
    { zone },
  );
  return data.viewer.zones[0]?.settings ?? {};
}

const HOUR = 3600, DAY = 24 * HOUR;
/** The two longest ones only have totals by day, without filters. */
export type Period = RangeId | '90d' | '1y';
export const PERIODS: [Period, string, seconds: number][] = [['1h', '1 hour', HOUR], ['24h', '24 hours', DAY], ['3d', '3 days', 3 * DAY], ['7d', '7 days', 7 * DAY], ['30d', '30 days', 30 * DAY], ['90d', '90 days', 90 * DAY], ['1y', '1 year', 365 * DAY]];
export const isLong = (period: Period): period is '90d' | '1y' => period === '90d' || period === '1y';
const secondsOf = (period: Period) => PERIODS.find(([id]) => id === period)![2];
const fits = (limits: Limits, seconds: number) => limits.enabled && limits.maxDuration >= seconds && limits.notOlderThan >= seconds;

/** The periods that Cloudflare answers for a dataset. Its documentation promises 30 days on every plan, which counts until the limits are known. */
export function periodsFor(limits: Limits | null | undefined, daily?: Limits | null): Period[] {
  const short = PERIODS.filter(([id, , seconds]) => !isLong(id) && (!limits || fits(limits, seconds))).map(([id]) => id);
  const long = daily ? PERIODS.filter(([id, , seconds]) => isLong(id) && fits(daily, seconds) && daily.maxPageSize >= seconds / DAY).map(([id]) => id) : [];
  return [...(short.length ? short : ['24h' as const]), ...long];
}
/** The longest one that is offered and not longer than the chosen one. */
export const nearest = (wanted: Period, offered: Period[]): Period => (offered.includes(wanted) ? wanted : (offered.findLast((p) => secondsOf(p) <= secondsOf(wanted)) ?? offered[0]));
/** Whether the same time before can be asked for as well. */
export const canCompare = (limits: Limits | null | undefined, period: Period) => !!limits && limits.notOlderThan >= 2 * secondsOf(period);

/** Whether a plan has a field. Everything is taken as there while the list is missing or written in a way that this app does not know. */
export function hasField(limits: Limits | null | undefined, name: string): boolean {
  const list = limits?.availableFields, has = (field: string) => list!.some((f) => f === field || f.endsWith(`_${field}`));
  return !list?.length || !has('datetimeHour') || has(name);
}

/* ---------- Several questions in one ---------- */

const TYPES: Record<string, string> = { since: 'Time!', until: 'Time!', before: 'Time!', firstDay: 'Date!', lastDay: 'Date!' };
/** Only what a text really uses may be declared. */
const usedIn = (text: string, types: Record<string, string>) => Object.keys(types).filter((name) => new RegExp(`\\$${name}\\b`).test(text));

/** An answer that another way of asking cannot change. */
const final = (error: unknown) => !(error instanceof CfError) || error.denied || error.rejected || error.status === 0 || error.status >= 500 || /budget|try again|older than|time range/i.test(error.message);
/** Questions that a plan does not allow, so that they are asked only once. */
const refused = new Set<string>();

/**
 * Asks several things about a domain in one request. One field that the plan does not have fails all of it, so then
 * each part is asked by itself: what is refused comes back as null, and the rest still arrives.
 */
export async function gather<T extends Record<string, unknown[]>>(zone: string, name: string, parts: { [K in keyof T]: string | false | null | undefined }, variables: Record<string, unknown> = {}, types: Record<string, string> = {}): Promise<{ [K in keyof T]: T[K] | null }> {
  const known = { ...TYPES, ...types }, idOf = (part: string) => `${zone} ${name} ${part}`;
  const wanted = Object.entries(parts).filter((p): p is [string, string] => !!p[1] && !refused.has(idOf(p[0])));
  const ask = async (list: [string, string][]) => {
    const text = list.map(([alias, part]) => `${alias}: ${part}`).join('\n'), used = usedIn(text, known);
    const data = await graphql<{ viewer: { zones: Partial<T>[] } }>(`query ${name}($zone: string!${used.map((v) => `, $${v}: ${known[v]}`).join('')}) {\n viewer { zones(filter: { zoneTag: $zone }) {\n${text}\n} }\n}`, { zone, ...Object.fromEntries(used.map((v) => [v, variables[v]])) });
    return data.viewer.zones[0] ?? {};
  };
  const nothing = Object.fromEntries(Object.keys(parts).map((alias) => [alias, null])) as { [K in keyof T]: T[K] | null };
  if (!wanted.length) return nothing;
  try {
    return { ...nothing, ...(await ask(wanted)) };
  } catch (error) {
    if (final(error) || wanted.length === 1) throw error;
    const answers = await Promise.allSettled(wanted.map((part) => ask([part])));
    const lost = answers.flatMap((a) => (a.status === 'rejected' ? [a.reason] : []));
    // A problem of the moment must not look like a limit of the plan.
    const now = lost.find(final);
    if (now) throw now;
    if (lost.length === wanted.length) throw error;
    // Filters can be the reason too, and they change.
    if (!Object.keys(variables).some((v) => FILTER.test(v))) answers.forEach((a, i) => { if (a.status === 'rejected' && /does not have access|unknown|not (available|allowed|enabled)/i.test(String(a.reason?.message))) refused.add(idOf(wanted[i][0])); });
    return Object.assign(nothing, ...answers.flatMap((a) => (a.status === 'fulfilled' ? [a.value] : [])));
  }
}
/** For tests. */
export const forget = () => refused.clear();

/* ---------- Filters ---------- */

/** Names of the variables that hold the values of filters. */
const FILTER = /^f\d+$/;
interface Known { name: string; type: 'string' | 'uint8' | 'uint16' | 'uint32'; /** Cloudflare writes its codes in more than one way. */ codes?: boolean }
const text = (name: string): Known => ({ name, type: 'string' });
const code = (name: string): Known => ({ name, type: 'uint16' });
/** Both datasets call these the same. */
const SHARED = { host: text('clientRequestHTTPHost'), path: text('clientRequestPath'), query: text('clientRequestQuery'), method: text('clientRequestHTTPMethodName'), ip: text('clientIP'), network: text('clientAsn'), country: text('clientCountryName'), agent: text('userAgent'), referrer: text('clientRefererHost'), status: code('edgeResponseStatus') };
export const TRAFFIC: Record<string, Known> = {
  ...SHARED, cache: text('cacheStatus'), content: text('edgeResponseContentTypeName'), browser: text('userAgentBrowser'), system: text('userAgentOS'), device: text('clientDeviceType'), serverStatus: code('originResponseStatus'),
  action: { ...text('securityAction'), codes: true }, source: { ...text('securitySource'), codes: true }, protocol: text('clientRequestHTTPProtocol'), tls: text('clientSSLProtocol'), colo: text('coloCode'), attack: text('wafAttackScoreClass'), leaked: text('leakedCredentialCheckResult'), bot: text('botManagementDecision'), botKind: text('verifiedBotCategory'),
};
export const EVENTS: Record<string, Known> = { ...SHARED, action: { ...text('action'), codes: true }, source: { ...text('source'), codes: true }, rule: text('ruleId'), ruleset: text('rulesetId'), ray: text('rayName') };

/** The ways in which "managed_challenge" or "firewallCustom" can be written. */
export function spellings(value: string): string[] {
  const words = value.split(/_|(?<=[a-z\d])(?=[A-Z])/).map((w) => w.toLowerCase());
  return [...new Set([value, words.join('_'), words.map((w, i) => (i ? w.charAt(0).toUpperCase() + w.slice(1) : w)).join(''), words.join('')])];
}

const SUFFIX: Record<FilterOp, string> = { is: '', not: '_neq', has: '_like', without: '_notlike', over: '_gt', under: '_lt' };
/** Filters as a part of a question, with the variables for `gather`. The text goes behind other filters. */
export function filterText(known: Record<string, Known>, filters: Filter[]): { text: string; variables: Record<string, string | number | string[]>; types: Record<string, string> } {
  const variables: Record<string, string | number | string[]> = {}, types: Record<string, string> = {}, parts: string[] = [];
  filters.forEach(({ field, op, value }, i): unknown => {
    const by = known[field];
    if (!by) return;
    if (by.codes) {
      variables[`f${i}`] = spellings(value);
      types[`f${i}`] = '[string!]!';
      return parts.push(`{ ${by.name}${op === 'not' ? '_notin' : '_in'}: $f${i} }`);
    }
    variables[`f${i}`] = by.type !== 'string' ? Number(value) : op === 'has' || op === 'without' ? `%${value.replace(/[\\%_]/g, '\\$&')}%` : value;
    types[`f${i}`] = `${by.type}!`;
    parts.push(`{ ${by.name}${SUFFIX[op]}: $f${i} }`);
  });
  return { text: parts.length ? `, AND: [${parts.join(', ')}]` : '', variables, types };
}

const TEXT: FilterOp[] = ['is', 'not', 'has', 'without'];
const CODE = (value: string) => !/^[1-5]\d\d$/.test(value) && 'Enter a status code from 100 to 599.';
const ADDRESS = (value: string) => !/^[\da-f.:]+$/i.test(value) && 'Enter one IP address, without a range.';
const NUMBER = (value: string) => !/^\d+$/.test(value) && 'Enter the number without AS, such as 64500.';
/** What people can filter by. `extra` has the choices that need names from elsewhere. */
const FIELDS: FilterField[] = [
  { id: 'path', label: 'Path', ops: TEXT, placeholder: '/blog', hint: 'Upper and lower case are different.' },
  { id: 'host', label: 'Hostname', ops: TEXT, placeholder: 'www.example.com' },
  { id: 'query', label: 'Query string', ops: TEXT, placeholder: '?page=2' },
  { id: 'method', label: 'Method', options: ['GET', 'POST', 'HEAD', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'].map((m) => [m, m]) },
  { id: 'status', label: 'Status code', ops: ['is', 'not', 'over', 'under'], placeholder: '404', check: CODE },
  { id: 'country', label: 'Country' },
  { id: 'ip', label: 'IP address', placeholder: '203.0.113.7', check: ADDRESS },
  { id: 'network', label: 'Network (AS number)', placeholder: '64500', check: NUMBER },
  { id: 'agent', label: 'User agent', ops: TEXT, placeholder: 'curl/' },
  { id: 'referrer', label: 'Referrer', ops: TEXT, placeholder: 'www.example.org' },
  { id: 'cache', label: 'Cache' },
  { id: 'content', label: 'Content type', placeholder: 'html' },
  { id: 'serverStatus', label: 'Status code of your server', ops: ['is', 'not', 'over', 'under'], placeholder: '500', check: CODE },
  { id: 'action', label: 'Security action' },
  { id: 'source', label: 'Security feature' },
  { id: 'device', label: 'Device' },
  { id: 'browser', label: 'Browser', placeholder: 'Chrome' },
  { id: 'system', label: 'System', placeholder: 'Windows' },
  { id: 'protocol', label: 'HTTP version', options: ['HTTP/1.0', 'HTTP/1.1', 'HTTP/2', 'HTTP/3'].map((p) => [p, p]) },
  { id: 'tls', label: 'TLS version', options: [['TLSv1.3', 'TLS 1.3'], ['TLSv1.2', 'TLS 1.2'], ['TLSv1.1', 'TLS 1.1'], ['TLSv1', 'TLS 1.0'], ['none', 'Not encrypted']] },
  { id: 'colo', label: 'Data center', placeholder: 'CMB', check: (v) => !/^[A-Z]{3}$/.test(v) && 'Enter the three letters of the data center, such as CMB.' },
  { id: 'rule', label: 'Rule ID', placeholder: 'ID of a rule' },
  { id: 'ray', label: 'Ray ID', ops: ['is'], placeholder: '9f1c2a3b4d5e6f70', check: (v) => !rayOf(v) && 'A Ray ID has 16 letters and numbers.' },
];
/** Filters that are only set by a click still need a name. */
const CLICKED: Record<string, string> = { attack: 'Attack check', leaked: 'Password check', bot: 'Bot check', botKind: 'Kind of good bot', ruleset: 'Ruleset' };

export function fieldsFor(known: Record<string, Known>, limits: Limits | null | undefined, options: Record<string, [string, string][]>, set: Filter[] = []): FilterField[] {
  const offered = FIELDS.filter((f) => known[f.id] && hasField(limits, known[f.id].name)).map((f) => (options[f.id] ? { ...f, options: options[f.id] } : f));
  const clicked = set.filter((f) => CLICKED[f.field] && known[f.field]).map((f): FilterField => ({ id: f.field, label: CLICKED[f.field], options: options[f.field], placeholder: 'A value' }));
  return [...offered, ...clicked.filter((c, i) => clicked.findIndex((x) => x.id === c.id) === i)];
}

/** The ID out of what an error page or a header shows, such as "9f1c2a3b4d5e6f70-CMB". */
export const rayOf = (value: string): string | null => /^\s*([\da-f]{16})(?:-[a-z]{3})?\s*$/i.exec(value)?.[1].toLowerCase() ?? null;

/* ---------- From filters to a rule ---------- */

const RULE: Record<string, string> = { path: 'http.request.uri.path', host: 'http.host', query: 'http.request.uri.query', method: 'http.request.method', country: 'ip.src.country', ip: 'ip.src', network: 'ip.src.asnum', agent: 'http.user_agent', referrer: 'http.referer' };
/** Conditions of a security rule that match the filtered requests, and the filters that such a rule cannot check. */
export function ruleFrom(filters: Filter[]): { groups: Groups | null; left: Filter[] } {
  const conditions: Condition[] = [], left: Filter[] = [];
  for (const filter of filters) {
    const { field, op, value } = filter, id = RULE[field];
    // A rule sees the whole address of the referrer, and the figures only its host.
    const how = field === 'referrer' ? { is: 'contains', not: '!contains', has: 'contains', without: '!contains' } : { is: 'eq', not: 'ne', has: 'contains', without: '!contains' };
    const to = how[op as keyof typeof how] as Condition['op'] | undefined;
    if (!id || !to) left.push(filter);
    // Rules know the query string without its question mark.
    else conditions.push({ field: id, op: to, values: [field === 'query' ? value.replace(/^\?/, '') : value] });
  }
  return { groups: conditions.length ? [conditions] : null, left };
}
