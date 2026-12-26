/** Figures of Gateway: what is asked for, and what the answers mean. */
import { compares, figures } from './data-metrics';
import type { Range } from './ranges';

export type FigureKind = 'dns' | 'http' | 'l4';
type By<D> = { count: number; dimensions: D };
type Decided = { resolverDecision?: number; action?: string };
export interface Details {
  /** All of the period, and of the one before, in the same way, so that they can be compared. */
  now: By<Decided>[];
  before: By<Decided>[];
  blocked: By<Record<string, string | number>>[];
  policies: By<{ id: string; name?: string } & Decided>[];
  places: By<{ country: string }>[];
  people?: By<{ email: string }>[];
  kinds?: By<{ kind: string | number }>[];
}

const DNS = 'gatewayResolverQueriesAdaptiveGroups', WEB = 'gatewayL7RequestsAdaptiveGroups', NETWORK = 'gatewayL4SessionsAdaptiveGroups';
/** By name, by category, one of the categories that are always blocked, or by a rule. */
export const BLOCKED = [2, 3, 6, 9];
/** Those that were blocked for their kind. The others have kinds too, but these are not the reason. */
const BY_KIND = [3, 6];
export const wasBlocked = (d: Decided) => (d.action === undefined ? BLOCKED.includes(Number(d.resolverDecision)) : /^block/i.test(d.action));

/** What stands out in one kind of traffic. A policy asks only about itself. */
export async function loadDetails(account: string, range: Range, kind: FigureKind): Promise<Details & { range: Range; kind: FigureKind }> {
  const { since, until, before } = range, compare = compares(range), now = 'datetime_geq: $since, datetime_leq: $until';
  const set = { dns: DNS, http: WEB, l4: NETWORK }[kind], stopped = kind === 'dns' ? `resolverDecision_in: [${BLOCKED.join(', ')}]` : 'action: "block"', way = kind === 'dns' ? 'resolverDecision' : 'action';
  const list = (limit: number, dimensions: string, only = '') => `${set}(limit: ${limit}, filter: { ${now}${only && `, ${only}`} }, orderBy: [count_DESC]) { count dimensions { ${dimensions} } }`;
  const data = await figures<Details>(account, `query GatewayDetails($account: string!, $since: Time!, $until: Time!${compare ? ', $before: Time!' : ''}) {
    viewer { accounts(filter: { accountTag: $account }) {
      ${compare ? `before: ${set}(limit: 50, filter: { datetime_geq: $before, datetime_lt: $since }) { count dimensions { ${way} } }` : ''}
      now: ${list(50, way)}
      blocked: ${list(25, { dns: 'name: queryName', http: 'name: httpHost', l4: 'name: destinationIp port: destinationPort' }[kind], stopped)}
      policies: ${list(50, kind === 'dns' ? `id: policyId name: policyName ${way}` : `id: ruleId ${way}`, kind === 'dns' ? 'policyId_neq: ""' : 'ruleId_neq: ""')}
      places: ${list(50, kind === 'l4' ? 'country: dstIpCountry' : 'country: srcIpCountry')}
      ${kind === 'dns' ? `kinds: gatewayResolverByCategoryAdaptiveGroups(limit: 50, filter: { ${now}, resolverDecision_in: [${BY_KIND.join(', ')}] }, orderBy: [count_DESC]) { count dimensions { kind: categoryId } }` : `people: ${list(25, 'email', stopped)}`}
      ${kind === 'l4' ? `kinds: ${list(25, 'kind: detectedProtocol')}` : ''}
    } }
  }`, { since, until, ...(compare && { before }) });
  return { range, kind, now: [], before: [], blocked: [], policies: [], places: [], ...data };
}

export interface Extra { people?: { sum: { queries: number }; dimensions: { email: string } }[]; hosts?: { sum: { bodyBytesRcvd: number; bodyBytesSent: number }; dimensions: { httpHost: string } }[]; files?: { sum: { filesScanned: number; avBlockedFiles: number; isolatedRequests: number } }[] }
/** Newer figures, asked for apart: who was blocked at DNS, and how much data went where. */
export async function loadExtra(account: string, range: Range, kind: FigureKind): Promise<Extra & { range: Range }> {
  if (kind === 'l4') return { range };
  const now = 'datetime_geq: $since, datetime_leq: $until', days = range.id === '30d' ? 'cf1GatewayDns1dGroups' : 'cf1GatewayDns1hGroups';
  const data = await figures<Extra>(account, `query GatewayExtra($account: string!, $since: Time!, $until: Time!) {
    viewer { accounts(filter: { accountTag: $account }) {
      ${kind === 'dns' ? `people: ${days}(limit: 25, filter: { ${now}, resolverDecision_in: ["blockedRule", "blockedByQueryName", "blockedByCategory"] }, orderBy: [sum_queries_DESC]) { sum { queries } dimensions { email } }`
    : `hosts: cf1GatewayHttpRawGroups(limit: 25, filter: { ${now} }, orderBy: [sum_bodyBytesRcvd_DESC]) { sum { bodyBytesRcvd bodyBytesSent } dimensions { httpHost } }
      files: cf1GatewayHttpRawGroups(limit: 1, filter: { ${now} }) { sum { filesScanned avBlockedFiles isolatedRequests } }`}
    } }
  }`, { since: range.since, until: range.until });
  return { range, ...data };
}

/** How often each policy fitted, by its ID. For the list of policies. */
export async function loadHits(account: string, range: Range): Promise<Record<string, number>> {
  const now = 'datetime_geq: $since, datetime_leq: $until', one = (alias: string, set: string, id: string) => `${alias}: ${set}(limit: 1000, filter: { ${now}, ${id}_neq: "" }, orderBy: [count_DESC]) { count dimensions { id: ${id} } }`;
  const data = await figures<Record<'dns' | 'resolver' | 'web' | 'network', By<{ id: string }>[]>>(account, `query GatewayHits($account: string!, $since: Time!, $until: Time!) {
    viewer { accounts(filter: { accountTag: $account }) { ${one('dns', DNS, 'policyId')} ${one('resolver', DNS, 'resolverPolicyId')} ${one('web', WEB, 'ruleId')} ${one('network', NETWORK, 'ruleId')} } }
  }`, { since: range.since, until: range.until });
  const hits: Record<string, number> = {};
  for (const g of [...(data?.dns ?? []), ...(data?.resolver ?? []), ...(data?.web ?? []), ...(data?.network ?? [])]) hits[g.dimensions.id] = (hits[g.dimensions.id] ?? 0) + g.count;
  return hits;
}

/** One policy: how often it fitted over time, and for what. */
export async function loadPolicy(account: string, range: Range, kind: FigureKind, id: string) {
  const set = { dns: DNS, http: WEB, l4: NETWORK }[kind], now = `datetime_geq: $since, datetime_leq: $until, ${kind === 'dns' ? 'policyId' : 'ruleId'}: $id`;
  const data = await figures<{ slots: By<{ slot: string }>[]; names: By<{ name: string }>[]; people?: By<{ email: string }>[] }>(account, `query GatewayPolicy($account: string!, $id: string!, $since: Time!, $until: Time!) {
    viewer { accounts(filter: { accountTag: $account }) {
      slots: ${set}(limit: 2000, filter: { ${now} }) { count dimensions { slot: ${range.field} } }
      names: ${set}(limit: 25, filter: { ${now} }, orderBy: [count_DESC]) { count dimensions { name: ${{ dns: 'queryName', http: 'httpHost', l4: 'destinationIp' }[kind]} } }
      ${kind === 'dns' ? '' : `people: ${set}(limit: 25, filter: { ${now} }, orderBy: [count_DESC]) { count dimensions { email } }`}
    } }
  }`, { id, since: range.since, until: range.until });
  return { range, slots: data?.slots ?? [], names: data?.names ?? [], people: data?.people };
}

/** Lookups from one location over time. */
export async function loadPlace(account: string, range: Range, id: string) {
  const data = await figures<{ slots: By<{ slot: string } & Decided>[] }>(account, `query GatewayPlace($account: string!, $id: string!, $since: Time!, $until: Time!) {
    viewer { accounts(filter: { accountTag: $account }) { slots: ${DNS}(limit: 5000, filter: { datetime_geq: $since, datetime_leq: $until, locationId: $id }) { count dimensions { slot: ${range.field} resolverDecision } } } }
  }`, { id, since: range.since, until: range.until });
  return { range, slots: data?.slots ?? [] };
}

interface AppUse { sum: { requests: number; bodyBytesSent: number; bodyBytesRcvd: number }; uniq: { users: number }; dimensions: { applicationId: number; applicationTypeId: number } }
/** So many apps are asked for at once. With exactly as many in the answer, there can be more. */
export const MOST_APPS = 1000;
/** Which services people use, the busiest first. */
export const loadApps = async (account: string, range: Range) => (await figures<{ apps: AppUse[] }>(account, `query GatewayApps($account: string!, $since: Time!, $until: Time!) {
  viewer { accounts(filter: { accountTag: $account }) { apps: shadowIt1hGroups(limit: ${MOST_APPS}, filter: { datetime_geq: $since, datetime_leq: $until }, orderBy: [sum_requests_DESC]) { sum { requests bodyBytesSent bodyBytesRcvd } uniq { users } dimensions { applicationId applicationTypeId } } } }
}`, { since: range.since, until: range.until }))?.apps ?? [];

/** Cloudflare writes this instead of a name when the token may not see personal data. */
export const isHidden = (text?: string | null) => text === 'REDACTED';
