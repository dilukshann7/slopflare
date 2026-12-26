/** The logs of Gateway: how they are searched, and what stands in them. */
import { figures } from './data-metrics';
import type { Filter, FilterField } from './filters';
import { country } from './format';
import type { Range } from './ranges';
import type { Row } from './resource';
import type { LogKind } from './zt-gateway';
import { isHidden } from './zt-figures';
import { actionOf, type Condition } from './zt-policy';

export const LOG_KINDS: [LogKind, string][] = [['dns', 'DNS lookups'], ['http', 'Web requests'], ['l4', 'Connections']];
export const LOG_PAGE = 100;

const SETS: Record<LogKind, { name: string; key: string; fields: string }> = {
  dns: { name: 'cf1GatewayDnsLogs', key: 'queryId', fields: 'datetime queryId queryName queryTypeName resolverDecision blocked overridden policyId email deviceId location sourceIp sourceInternalIp sourceCountryCode resolvedIps cnames responseCode responseTimeMs isResponseCached queryCategoryIds matchedCategoryIds queryApplicationNames protocol coloName customResolverAddress' },
  http: { name: 'cf1GatewayRequestLogs', key: 'requestId', fields: 'datetime requestId sessionId action ruleId email deviceId httpMethod httpHost url httpStatusCode referer userAgent categoryIds applicationIds isIsolated blockedFileName blockedFileReason uploadMatchedDlpProfiles downloadMatchedDlpProfiles uploadedFileNames downloadedFileNames sourceIp sourceInternalIp sourceCountry destinationIp destinationCountry untrustedCertificateAction redirectTargetUri coloName' },
  l4: { name: 'cf1GatewaySessionLogs', key: 'sessionId', fields: 'datetime sessionId action ruleId email deviceId transport detectedProtocol sni destinationIp destinationPort destinationCountry overrideIp overridePort sourceIp sourceInternalIp sourcePort sourceCountry categoryIds applicationIds virtualNetworkId coloName' },
};
export const keyOf = (kind: LogKind, row: Row) => `${row.datetime} ${row[SETS[kind].key]}`;

/* ---------- Filters ---------- */

const RECORDS = ['A', 'AAAA', 'CNAME', 'HTTPS', 'MX', 'NS', 'PTR', 'SRV', 'TXT'], METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS', 'CONNECT'];
const pick = (list: string[]): [string, string][] => list.map((v) => [v, v]);
const WEB_ACTIONS = ['block', 'allow', 'isolate', 'off', 'redirect', 'quarantine'], HAS: FilterField['ops'] = ['has', 'is', 'not', 'without'];
/** The fields behind the filters, for each log. */
const NAMES: Record<LogKind, Record<string, string>> = {
  dns: { domain: 'queryName', policy: 'policyId', person: 'email', place: 'location', country: 'sourceCountryCode', record: 'queryTypeName', ip: 'sourceIp', device: 'deviceId' },
  http: { result: 'action', domain: 'httpHost', url: 'url', policy: 'ruleId', person: 'email', method: 'httpMethod', ip: 'sourceIp', device: 'deviceId' },
  l4: { result: 'action', sni: 'sni', to: 'destinationIp', port: 'destinationPort', policy: 'ruleId', person: 'email', ip: 'sourceIp', device: 'deviceId' },
};
export function logFields(kind: LogKind, { policies, places, countries }: { policies: [string, string][]; places: [string, string][]; countries: [string, string][] }, own?: string): FilterField[] {
  const address = (v: string) => (/^[\da-f.:]+$/i.test(v) ? null : 'Enter a single IP address.'), person: FilterField = { id: 'person', label: 'Person', ops: HAS, placeholder: 'ana@example.com' };
  const all: Record<LogKind, FilterField[]> = {
    dns: [{ id: 'result', label: 'Result', ops: ['is'], options: [['blocked', 'Blocked'], ['allowed', 'Allowed'], ['overridden', 'Answered differently']] }, { id: 'domain', label: 'Domain', ops: HAS, placeholder: 'example.com' }, person, { id: 'place', label: 'DNS location', options: places }, { id: 'country', label: 'Country', options: countries }, { id: 'record', label: 'Type of record', options: pick(RECORDS) }, { id: 'ip', label: 'IP address', placeholder: '203.0.113.7', check: address }],
    http: [{ id: 'result', label: 'Result', options: WEB_ACTIONS.map((a) => [a, resultOf('http', { action: a }).label]) }, { id: 'domain', label: 'Website', ops: HAS, placeholder: 'example.com' }, { id: 'url', label: 'Address (URL)', ops: ['has', 'without'], placeholder: '/upload' }, person, { id: 'method', label: 'Method', options: pick(METHODS) }, { id: 'ip', label: 'IP address', placeholder: '203.0.113.7', check: address }],
    l4: [{ id: 'result', label: 'Result', options: ['block', 'allow', 'l4_override'].map((a) => [a, resultOf('l4', { action: a }).label]) }, { id: 'sni', label: 'Domain', ops: HAS, placeholder: 'example.com' }, { id: 'to', label: 'IP address of the server', placeholder: '192.0.2.10', check: address }, { id: 'port', label: 'Port of the server', placeholder: '22', check: (v) => (/^\d{1,5}$/.test(v) ? null : 'Enter a number.') }, person, { id: 'ip', label: 'IP address', placeholder: '203.0.113.7', check: address }],
  };
  const list = [...all[kind], ...(own ? [] : [{ id: 'policy', label: 'Policy', options: policies }])];
  return list.filter((f) => !f.options || f.options.length);
}
/** The filter in the words of Cloudflare, with the values beside it. */
export function logFilter(kind: LogKind, filters: Filter[]): { text: string[]; types: string[]; values: Record<string, string | number> } {
  const text: string[] = [], types: string[] = [], values: Record<string, string | number> = {};
  for (const { field, op, value } of filters) {
    if (field === 'result' && kind === 'dns') { text.push(value === 'overridden' ? '{ overridden: 1 }' : value === 'blocked' ? '{ blocked: 1, overridden: 0 }' : '{ blocked: 0 }'); continue; }
    const name = NAMES[kind][field], v = `f${types.length}`;
    if (!name) continue;
    const like = op === 'has' || op === 'without';
    text.push(`{ ${name}${{ is: '', not: '_neq', has: '_like', without: '_notlike', over: '_geq', under: '_leq' }[op]}: $${v} }`);
    types.push(`$${v}: ${field === 'port' ? 'uint16!' : 'string!'}`);
    values[v] = field === 'port' ? Number(value) : like ? `%${value.replace(/[\\%_]/g, '\\$&')}%` : value;
  }
  return { text, types, values };
}
/** One page, newest first. The next one begins after the last entry, by its time and its ID, because several can have the same time. */
export async function loadLog(account: string, kind: LogKind, range: Pick<Range, 'since' | 'until'>, filters: Filter[], after?: Row): Promise<Row[]> {
  const { name, key, fields } = SETS[kind], { text, types, values } = logFilter(kind, filters);
  if (after) {
    text.push(`{ OR: [{ datetime_lt: $at }, { datetime: $at, ${key}_lt: $after }] }`);
    types.push('$at: Time!', '$after: string!');
    Object.assign(values, { at: after.datetime, after: after[key] });
  }
  const data = await figures<{ rows: Row[] }>(account, `query GatewayLog(${['$account: string!', '$since: Time!', '$until: Time!', ...types].join(', ')}) {
    viewer { accounts(filter: { accountTag: $account }) {
      rows: ${name}(limit: ${LOG_PAGE}, filter: { datetime_geq: $since, datetime_leq: $until${text.length ? `, AND: [${text.join(', ')}]` : ''} }, orderBy: [datetime_DESC, ${key}_DESC]) { ${fields} }
    } }
  }`, { since: range.since, until: range.until, ...values });
  return data?.rows ?? [];
}
/** Entries of several pages, each one once. */
export function together(kind: LogKind, pages: Row[][]): Row[] {
  const seen = new Set<string>();
  return pages.flat().filter((r) => { const k = keyOf(kind, r); return !seen.has(k) && !!seen.add(k); });
}

/* ---------- In words ---------- */

const DECISIONS: Record<string, [status: string, label: string, why: string]> = {
  blockedByQueryName: ['blocked', 'Blocked', 'A policy names this domain.'], blockedByCategory: ['blocked', 'Blocked', 'The domain belongs to a kind that a policy blocks.'], blockedRule: ['blocked', 'Blocked', 'The answer led to something that a policy blocks.'], blockedAlwaysCategory: ['blocked', 'Blocked', 'Cloudflare always blocks this domain.'],
  allowedByQueryName: ['success', 'Allowed', 'A policy allows this domain.'], allowedRule: ['success', 'Allowed', 'A policy allows the answer.'], allowedOnNoPolicyMatch: ['success', 'Allowed', 'No policy fitted.'], allowedOnNoLocation: ['success', 'Allowed', 'The lookup came from no location that you have entered, so no policy counted.'],
  overrideForSafeSearch: ['pending', 'Safe search', 'A policy turned on safe search.'], overrideApplied: ['pending', 'Answered differently', 'A policy gave another answer.'],
};
const RESULTS: Record<string, [string, string]> = { allow: ['success', 'Allowed'], block: ['blocked', 'Blocked'], isolate: ['pending', 'Isolated'], off: ['unknown', 'Not inspected'], redirect: ['pending', 'Redirected'], quarantine: ['pending', 'In the sandbox'], l4_override: ['pending', 'Sent elsewhere'], unknown: ['unknown', 'Ended early'] };
export function resultOf(kind: LogKind, row: Row): { status: string; label: string; why?: string } {
  if (kind === 'dns') { const [status, label, why] = DECISIONS[row.resolverDecision] ?? (row.blocked ? ['blocked', 'Blocked'] : ['success', 'Allowed']); return { status, label, why }; }
  const [status, label] = RESULTS[String(row.action).toLowerCase()] ?? ['pending', actionOf(String(row.action)).label];
  return { status, label, why: row.blockedFileReason && row.blockedFileReason !== 'none' ? `The file ${row.blockedFileName || ''} was ${/sandbox/i.test(row.blockedFileReason) ? 'dangerous in the sandbox' : 'found to hold a virus'}.`.replace('  ', ' ') : undefined };
}
/** What it was about, for the list. */
export const subjectOf = (kind: LogKind, row: Row): string => (kind === 'dns' ? row.queryName : kind === 'http' ? row.httpHost : row.sni || `${row.destinationIp}:${row.destinationPort}`) || 'Not known';
export const detailOf = (kind: LogKind, row: Row): string => (kind === 'dns' ? row.queryTypeName : kind === 'http' ? `${row.httpMethod} ${pathOf(row.url)}` : `${row.detectedProtocol ? String(row.detectedProtocol).toUpperCase() : String(row.transport ?? '').toUpperCase()}${row.sni ? `, ${row.destinationIp}:${row.destinationPort}` : ''}`) ?? '';
const pathOf = (url?: string) => { try { const u = new URL(url!); return u.pathname + u.search; } catch { return url ?? ''; } };
export const personIn = (row: Row): string => (isHidden(row.email) ? 'Hidden' : /^non_identity@/i.test(row.email ?? '') ? 'Nobody signed in' : row.email || 'Not known');
/** Programs, routers and offices have nobody who signed in. */
export const isPerson = (row: Row) => !!row.email && !isHidden(row.email) && !/^non_identity@/i.test(row.email);

const CODES: Record<number, string> = { 0: 'No error', 2: 'The DNS server failed', 3: 'The domain does not exist', 5: 'Refused' };
const listOf = (v: unknown): string[] => (Array.isArray(v) ? v : v === null || v === undefined || v === '' ? [] : [v]).map(String).filter(Boolean);
export interface Known { category: (id: string) => string; app: (id: string) => string; place: (id: string) => string; profile: (id: string) => string; network: (id: string) => string }
type Facts = [title: string, facts: [label: string, value: string, mono?: true][]][];
/** Everything that is worth reading about an entry. What is empty is left out. */
export function factsOf(kind: LogKind, r: Row, known: Known): Facts {
  const names = (ids: unknown, name: (id: string) => string) => [...new Set(listOf(ids).map(name))].join(', '), place = (code?: string) => (code ? country(code.toUpperCase()) : '');
  const what: Facts[number][1] = kind === 'dns' ? [
    ['Domain', r.queryName, true], ['Type of record', r.queryTypeName], ['Answer', listOf(r.resolvedIps).join(', '), true], ['Leads through', listOf(r.cnames).join(', '), true], ['Response', r.responseCode === undefined ? '' : (CODES[r.responseCode] ?? `Code ${r.responseCode}`)], ['Time', r.responseTimeMs === undefined ? '' : `${r.responseTimeMs} ms${r.isResponseCached ? ', from the cache' : ''}`], ['Kinds', names(r.queryCategoryIds, known.category)], ['Kind that fitted', names(r.matchedCategoryIds, known.category)], ['App', listOf(r.queryApplicationNames).join(', ')], ['Asked at', r.customResolverAddress ?? '', true],
  ] : kind === 'http' ? [
    ['Address', r.url, true], ['Method', r.httpMethod], ['Answer', r.httpStatusCode ? `HTTP ${r.httpStatusCode}` : ''], ['Isolated browser', r.isIsolated ? 'Yes' : ''], ['Redirected to', r.redirectTargetUri, true], ['Kinds', names(r.categoryIds, known.category)], ['App', names(r.applicationIds, known.app)], ['Uploaded files', listOf(r.uploadedFileNames).join(', ')], ['Downloaded files', listOf(r.downloadedFileNames).join(', ')],
    ['Confidential data', names([...listOf(r.uploadMatchedDlpProfiles), ...listOf(r.downloadMatchedDlpProfiles)], known.profile)], ['Certificate of the website', r.untrustedCertificateAction && r.untrustedCertificateAction !== 'none' ? `Not trusted, ${{ block: 'blocked', error: 'refused with an error', passThrough: 'let through', pass_through: 'let through' }[r.untrustedCertificateAction as string] ?? r.untrustedCertificateAction}` : ''], ['Came from the page', r.referer, true],
  ] : [
    ['Server', `${r.destinationIp}:${r.destinationPort}`, true], ['Domain', r.sni, true], ['Protocol', [r.detectedProtocol, r.transport].filter(Boolean).map((t: string) => t.toUpperCase()).join(' over ')], ['Country of the server', place(r.destinationCountry)], ['Sent to', r.overrideIp ? `${r.overrideIp}${r.overridePort ? `:${r.overridePort}` : ''}` : '', true], ['Virtual network', r.virtualNetworkId ? known.network(r.virtualNetworkId) : ''], ['Kinds', names(r.categoryIds, known.category)], ['App', names(r.applicationIds, known.app)],
  ];
  const who: Facts[number][1] = [['DNS location', r.location ? known.place(r.location) : ''], ['Public IP address', isHidden(r.sourceIp) ? 'Hidden' : r.sourceIp, true], ['Inside IP address', isHidden(r.sourceInternalIp) ? 'Hidden' : r.sourceInternalIp, true], ['Country', place(r.sourceCountryCode ?? r.sourceCountry)], ['Asked over', r.protocol && String(r.protocol).toUpperCase()], ['Data center', r.coloName], ['Browser or app', r.userAgent]];
  const full = (list: Facts[number][1]) => list.filter(([, v]) => v !== undefined && v !== null && v !== '');
  return [['What', full(what)], ['From', full(who)]];
}

/** What no policy of yours decided. Another policy may not change that, so whoever makes one from here has to know. */
export function notByPolicy(kind: LogKind, r: Row): string | undefined {
  if (kind === 'dns' && r.resolverDecision === 'allowedOnNoLocation') return 'This lookup came from no location that you have entered, so no policy counts for it.';
  if (resultOf(kind, r).status !== 'blocked') return undefined;
  if (r.blockedFileReason && r.blockedFileReason !== 'none') return 'This was blocked because of a file in it. A policy that allows the website does not change that.';
  return r.policyId || r.ruleId ? undefined : 'None of your policies blocked this, so a policy that allows it may change nothing.';
}
/** The condition with which a new policy about this entry begins. */
export function startFrom(kind: LogKind, r: Row): Condition[] {
  if (kind === 'dns') return [{ field: 'domain', op: 'is', values: [String(r.queryName).replace(/\.$/, '')] }];
  if (kind === 'http') return [{ field: 'host', op: 'is', values: [String(r.httpHost)] }];
  return r.sni ? [{ field: 'sni', op: 'is', values: [String(r.sni)] }] : [{ field: 'ip-to', op: 'is', values: [String(r.destinationIp)] }, { field: 'port', op: 'is', values: [String(r.destinationPort)] }];
}
