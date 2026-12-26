/** What goes through a tunnel: requests to its public hostnames, and traffic to the networks behind it. */
import { compares, figures } from './data-metrics';
import type { Range } from './ranges';
import { ascii, isAnyHost, zoneFor, type Rule } from './tunnel';
import { gather } from './zone-query';

/* ---------- Public hostnames ---------- */

export interface Names { zone: { id: string; name: string }; exact: string[]; /** Everything below these names, for hostnames such as *.example.com. */ below: string[] }
/** Hostnames of web services by domain, as far as the token sees the domain. Cloudflare counts no requests for SSH and the like. */
export function namesOf(rules: Rule[], zones: { id: string; name: string }[]): Names[] {
  const found = new Map<string, Names>();
  for (const { hostname, service } of rules) {
    const zone = hostname && !isAnyHost({ hostname, service }) ? zoneFor(hostname, zones) : undefined;
    if (!zone) continue;
    const names = found.get(zone.id) ?? { zone: { id: zone.id, name: zone.name }, exact: [], below: [] }, name = ascii(hostname!), list = name.startsWith('*.') ? names.below : names.exact, entry = name.replace(/^\*\./, '');
    if (!list.includes(entry)) list.push(entry);
    found.set(zone.id, names);
  }
  return [...found.values()];
}

type Counted<D> = { count: number; dimensions: D };
export interface Requests {
  slots: Counted<{ slot: string; host: string }>[];
  failed: Counted<{ slot: string; host: string; status: number }>[];
  before: { count: number }[];
}
type Refused = { name: string; reason: string };

/** One question for each domain, so that one without permission does not hide the others. */
export async function loadRequests(names: Names[], range: Range): Promise<Requests & { range: Range; refused: Refused[] }> {
  const compare = compares(range), answers = await Promise.allSettled(names.map(({ zone, exact, below }) => {
    const variables: Record<string, unknown> = { since: range.since, until: range.until, before: range.before, exact }, types: Record<string, string> = { exact: '[string!]!' };
    below.forEach((name, i) => { variables[`below${i}`] = `%.${name.replace(/[\\%_]/g, '\\$&')}`; types[`below${i}`] = 'string!'; });
    const hosts = [...(exact.length ? ['{ clientRequestHTTPHost_in: $exact }'] : []), ...below.map((_, i) => `{ clientRequestHTTPHost_like: $below${i} }`)];
    const only = `requestSource: "eyeball", ${hosts.length > 1 ? `OR: [${hosts.join(', ')}]` : hosts[0].slice(2, -2)}`, now = `datetime_geq: $since, datetime_leq: $until, ${only}`, set = 'httpRequestsAdaptiveGroups';
    return gather<{ slots: Requests['slots']; failed: Requests['failed']; before: Requests['before'] }>(zone.id, 'TunnelRequests', {
      slots: `${set}(limit: 5000, filter: { ${now} }, orderBy: [count_DESC]) { count dimensions { slot: ${range.field} host: clientRequestHTTPHost } }`,
      failed: `${set}(limit: 5000, filter: { ${now}, edgeResponseStatus_geq: 500 }, orderBy: [count_DESC]) { count dimensions { slot: ${range.field} host: clientRequestHTTPHost status: edgeResponseStatus } }`,
      before: compare && `${set}(limit: 1, filter: { datetime_geq: $before, datetime_lt: $since, ${only} }) { count }`,
    }, variables, types);
  }));
  const good = answers.flatMap((a) => (a.status === 'fulfilled' ? [a.value] : [])), refused = answers.flatMap((a, i) => (a.status === 'rejected' ? [{ name: names[i].zone.name, reason: String((a.reason as Error)?.message ?? a.reason) }] : []));
  if (!good.length && refused.length) throw (answers.find((a) => a.status === 'rejected') as PromiseRejectedResult).reason;
  return { range, refused, slots: good.flatMap((g) => g.slots ?? []), failed: good.flatMap((g) => g.failed ?? []), before: good.flatMap((g) => g.before ?? []) };
}

const CODES: Record<number, string> = {
  500: 'The service had an error', 502: 'The service could not be reached', 503: 'The service was too busy', 504: 'The service took too long', 520: 'The service gave no usable answer', 521: 'The service refused the connection', 522: 'No connection in time', 524: 'The service took too long', 530: 'The tunnel was not connected',
};
export const codeName = (status: number) => (CODES[status] ? `${status}: ${CODES[status]}` : String(status));

/* ---------- Private networks ---------- */

interface Sessions { sum: { sessions: number; bytesUpload: number; bytesDownload: number } }
export interface Private {
  slots: (Sessions & { dimensions: { slot: string } })[];
  total: (Sessions & { uniq: { users: number; devices: number }; avg: { tcpHandshakeMs: number } })[];
  ports: (Sessions & { dimensions: { port: string; protocol: string } })[];
  ends: (Sessions & { dimensions: { reason: string } })[];
}

/** Sessions of people who reached something behind the tunnel. Cloudflare adds them up by hour, and by day for longer times. */
export async function loadSessions(account: string, tunnel: string, range: Range): Promise<Private & { range: Range }> {
  const set = range.id === '30d' ? 'cf1GatewayNetworkSession1dGroups' : 'cf1GatewayNetworkSession1hGroups', filter = 'destinationTunnelId: $tunnel, datetime_geq: $since, datetime_leq: $until', sums = 'sum { sessions bytesUpload bytesDownload }';
  const data = await figures<Private>(account, `query TunnelSessions($account: string!, $tunnel: string!, $since: Time!, $until: Time!) {
    viewer { accounts(filter: { accountTag: $account }) {
      slots: ${set}(limit: 1000, filter: { ${filter} }) { ${sums} dimensions { slot: datetime } }
      total: ${set}(limit: 1, filter: { ${filter} }) { ${sums} uniq { users devices } avg { tcpHandshakeMs } }
      ports: ${set}(limit: 50, filter: { ${filter} }, orderBy: [sum_sessions_DESC]) { ${sums} dimensions { port: destinationPort protocol } }
      ends: ${set}(limit: 50, filter: { ${filter} }, orderBy: [sum_sessions_DESC]) { ${sums} dimensions { reason: connectionCloseReason } }
    } }
  }`, { tunnel, since: range.since, until: range.until });
  return { range, slots: [], total: [], ports: [], ends: [], ...data };
}

const PORTS: Record<string, string> = { 22: 'SSH', 53: 'DNS', 80: 'HTTP', 139: 'Windows files', 443: 'HTTPS', 445: 'Windows files', 1433: 'SQL Server', 3306: 'MySQL', 3389: 'Remote desktop', 5432: 'PostgreSQL', 5900: 'VNC', 6379: 'Redis', 8080: 'HTTP', 8443: 'HTTPS' };
export function portName(port: string, protocol: string): string {
  const way = protocol.toUpperCase();
  if (!port || port === '0') return way || 'Not known';
  return `${PORTS[port] ? `${PORTS[port]}, ` : ''}${way ? `${way} ` : ''}port ${port}`;
}

const ENDS: Record<string, string> = {
  clientclosed: 'Closed by the device', originclosed: 'Closed by the service', clientidletimeout: 'Nothing was sent for a while', clienterror: 'Error on the device', clienttlserror: 'Encryption failed on the device', originerror: 'Error of the service', origintlserror: 'Encryption failed at the service',
  originunreachable: 'The service could not be reached', originunroutable: 'No way leads to the service', proxyconnrefused: 'Refused by Cloudflare', egressportallocationerror: 'No free port at Cloudflare', mismatchedipversions: 'IPv4 and IPv6 do not fit together', unknown: 'Not known',
  toomanyactivesessionsforaccount: 'Too many open connections in the account', toomanyactivesessionsforuser: 'Too many open connections of one person', toomanynewsessionsforaccount: 'Too many new connections in the account', toomanynewsessionsforuser: 'Too many new connections of one person',
};
/** Cloudflare writes these codes as CLIENT_CLOSED in one place and may write them differently in another. */
export const endName = (reason: string) => ENDS[reason.toLowerCase().replace(/[^a-z]/g, '')] ?? (reason ? reason.replace(/_/g, ' ').toLowerCase().replace(/^./, (c) => c.toUpperCase()) : 'Still open, or not TCP');
/** Ends that point to a problem at the service or on the way to it. */
export const isTrouble = (reason: string) => /origin(?!closed)|refused|toomany|tls|error|mismatched/.test(reason.toLowerCase().replace(/[^a-z]/g, ''));
