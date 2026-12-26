/** Security events of a domain: single events, pages of them, and how often each rule matched. */
import { useApi } from './api';
import type { Filter } from './filters';
import { rangeOf } from './ranges';
import type { Row } from './resource';
import type { Rule } from './rules';
import type { Zone } from './types';
import { actionText, networkName, placeName, sourceName, spaced } from './zone-names';
import { gather, loadLimits, spellings } from './zone-query';

export interface SecurityEvent {
  action: string;
  source: string;
  datetime: string;
  rayName: string;
  ruleId: string;
  rulesetId?: string;
  description?: string;
  matchIndex?: number;
  clientIP: string;
  clientAsn: string;
  clientASNDescription?: string;
  clientCountryName: string;
  clientRequestHTTPHost: string;
  clientRequestHTTPMethodName: string;
  clientRequestPath: string;
  clientRequestQuery: string;
  clientRequestHTTPProtocol?: string;
  clientRefererHost?: string;
  edgeResponseStatus?: number;
  originResponseStatus?: number;
  edgeColoName?: string;
  userAgent: string;
}
export const EVENT_FIELDS: (keyof SecurityEvent)[] = ['action', 'source', 'datetime', 'rayName', 'ruleId', 'rulesetId', 'description', 'matchIndex', 'clientIP', 'clientAsn', 'clientASNDescription', 'clientCountryName', 'clientRequestHTTPHost', 'clientRequestHTTPMethodName', 'clientRequestPath', 'clientRequestQuery', 'clientRequestHTTPProtocol', 'clientRefererHost', 'edgeResponseStatus', 'originResponseStatus', 'edgeColoName', 'userAgent'];
export const EVENT_PAGE = 100;

/** One request can make several events, and each of them has its place in the chain. */
const idOf = (e: SecurityEvent) => `${e.rayName} ${e.datetime} ${e.ruleId} ${e.source} ${e.action} ${e.matchIndex ?? ''}`;
/** All pages as one list. A page starts with the second in which the last one ended, so some events arrive twice. */
export function joined(pages: SecurityEvent[][]): SecurityEvent[] {
  const seen = new Set<string>();
  return pages.flatMap((page, n) => {
    const found = page.filter((e) => !n || !seen.has(idOf(e)));
    for (const e of page) seen.add(idOf(e));
    return found;
  });
}
/** Until when the next page is asked for, or undefined after the last one. */
export function nextUntil(page: SecurityEvent[], size = EVENT_PAGE): string | undefined {
  if (page.length < size) return undefined;
  const last = page.at(-1)!.datetime;
  // A whole page within one second would come back forever.
  return page[0].datetime !== last ? last : new Date(Date.parse(last) - 1000).toISOString().replace('.000Z', 'Z');
}

/** The name of the rule that made an event: from the lists of rules, or as Cloudflare noted it. */
export const ruleOf = (e: Pick<SecurityEvent, 'ruleId' | 'rulesetId' | 'description'>, names: Record<string, string> = {}): string => names[e.ruleId] ?? (e.description?.trim() || names[e.rulesetId ?? ''] || '');

/** Some features have rules without a name, or only a code for the feature itself. */
export const unnamed = (id: string) => (!id ? 'No rule' : /^[\da-f-]{32,}$/i.test(id) ? `Rule ${id.slice(0, 8)}` : spaced(id));

/** The part of the security tab with the rules of a feature. */
const PARTS: Record<string, string> = { 'Custom rules': 'waf', 'Rate limits': 'limits', 'Managed rules': 'managed', 'IP access rules': 'ip-rules', 'User agent rules': 'user-agents', 'Zone lockdown': 'lockdown', 'Bot Fight Mode': 'bots', 'Bot management': 'bots' };
export const partOf = (source: string): string | undefined => PARTS[sourceName(source)];

const COLUMNS: [string, (e: SecurityEvent, names: Record<string, string>) => unknown][] = [
  ['Time', (e) => e.datetime], ['Action', (e) => actionText(e.action)], ['Found by', (e) => sourceName(e.source)], ['Rule', (e, names) => ruleOf(e, names)], ['Rule ID', (e) => e.ruleId], ['IP address', (e) => e.clientIP], ['Network', (e) => networkName(e.clientAsn, e.clientASNDescription)], ['Country', (e) => placeName(e.clientCountryName)],
  ['Method', (e) => e.clientRequestHTTPMethodName], ['Hostname', (e) => e.clientRequestHTTPHost], ['Path', (e) => e.clientRequestPath], ['Query string', (e) => e.clientRequestQuery], ['Status code', (e) => e.edgeResponseStatus || ''], ['User agent', (e) => e.userAgent], ['Ray ID', (e) => e.rayName],
];
export const eventRows = (events: SecurityEvent[], names: Record<string, string> = {}): unknown[][] => [COLUMNS.map(([label]) => label), ...events.map((e) => COLUMNS.map(([, read]) => read(e, names)))];

/** A list of codes as it stands in a question, in all their spellings. */
export const anyOf = (codes: string[]) => JSON.stringify([...new Set(codes.flatMap(spellings))]);

/* ---------- How often rules matched ---------- */

/** So many rules can be counted one by one, in requests of this size. */
const MOST = 60, AT_ONCE = 20;

/** What an event calls a rule of a list: a rule that runs a ruleset is only known by that ruleset. */
export const counted = (rule: Row): { field: 'ruleId' | 'rulesetId'; id: string } => (rule.action === 'execute' && rule.action_parameters?.id ? { field: 'rulesetId', id: String(rule.action_parameters.id) } : { field: 'ruleId', id: String(rule.id) });

async function countMatches(zone: string, rules: Rule[], inGroups: boolean): Promise<Record<string, number>> {
  const range = rangeOf('24h'), when = 'datetime_geq: $since, datetime_leq: $until', of = rules.map((rule) => ({ rule: rule.id, ...counted(rule) }));
  if (inGroups) {
    const parts = Object.fromEntries((['ruleId', 'rulesetId'] as const).filter((field) => of.some((r) => r.field === field)).map((field) => [field, `firewallEventsAdaptiveGroups(limit: 1000, filter: { ${when}, ${field}_in: ${JSON.stringify([...new Set(of.filter((r) => r.field === field).map((r) => r.id))])} }) { count dimensions { id: ${field} } }`]));
    const found = await gather<Record<string, { count: number; dimensions: { id: string } }[]>>(zone, 'RuleMatches', parts, { ...range });
    return Object.fromEntries(of.filter((r) => found[r.field]).map((r) => [r.rule, found[r.field]!.filter((g) => g.dimensions.id === r.id).reduce((n, g) => n + g.count, 0)]));
  }
  // This dataset is there on every plan. It names no rule, but it can count one.
  const counts: Record<string, number> = {}, few = of.slice(0, MOST);
  for (let i = 0; i < few.length; i += AT_ONCE) {
    const some = few.slice(i, i + AT_ONCE);
    const found = await gather<Record<string, { count: number }[]>>(zone, 'RuleMatchesOneByOne', Object.fromEntries(some.map((r, n) => [`r${n}`, `firewallEventsAdaptiveByTimeGroups(limit: 10, filter: { ${when}, ${r.field}: ${JSON.stringify(r.id)} }) { count dimensions { date } }`])), { ...range });
    some.forEach((r, n) => { const groups = found[`r${n}`]; if (groups) counts[r.rule] = groups.reduce((sum, g) => sum + g.count, 0); });
  }
  return counts;
}

/** Matches of security rules in the last 24 hours, by the ID of the rule. Undefined while they are not known. */
export function useMatches(zone: Zone, rules: Rule[], wanted: boolean): Record<string, number> | undefined {
  const ids = rules.map((r) => counted(r).id), enabled = wanted && rules.length > 0;
  const limits = useApi(['zone-limits', zone.id], () => loadLimits(zone.id), { enabled });
  return useApi(['rule-matches', zone.id, ids], () => countMatches(zone.id, rules, !!limits.data?.grouped?.enabled), { enabled: enabled && !limits.isLoading, keep: true }).data;
}
/** What shows the events of one rule. */
export const matchFilter = (rule: Row): Filter => { const { field, id } = counted(rule); return { field: field === 'ruleId' ? 'rule' : 'ruleset', op: 'is', value: id }; };
