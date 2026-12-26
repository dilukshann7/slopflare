import { useQueryClient, type QueryClient } from '@tanstack/react-query';
import { useAccount } from '../lib/account';
import { CfError, graphql, useApi } from '../lib/api';
import { briefOf, chunk, RAW, readDays, type Brief, type Day, type Period, type RawDay } from '../lib/home';

/** Cloudflare allows ten domains per analytics query. */
const PER_QUERY = 10;
/** So many are asked one by one, if Cloudflare does not add up the account itself. */
export const LOADED = 50;

type Slots = Map<string, Day>;
/** Daily totals, and hourly ones, are two datasets with the same fields. */
const totals = ({ hourly }: Period, from = '$from', to = '$to') => {
  const time = hourly ? 'datetime' : 'date';
  return { type: hourly ? 'Time!' : 'Date!', set: `${hourly ? 'httpRequests1hGroups' : 'httpRequests1dGroups'}(limit: 31, orderBy: [${time}_ASC], filter: { ${time}_geq: ${from}, ${time}_leq: ${to} }) { dimensions { slot: ${time} } ${RAW} }` };
};

/* ---------- Several domains, asked one by one ---------- */

interface Zones {
  /** Traffic of every domain that Cloudflare answered for. */
  domains: Map<string, Slots>;
  /** Why some domains are missing. */
  problem?: CfError;
}
async function loadZones(ids: string[], dates: Period, from: string, to: string): Promise<Zones> {
  const { type, set } = totals(dates);
  const answers = await Promise.allSettled(chunk(ids, PER_QUERY).map((zones) => graphql<{ viewer: { zones: { zoneTag: string; days: RawDay[] }[] } }>(`query HomeTraffic($zones: [string!]!, $from: ${type}, $to: ${type}) {\n viewer { zones(filter: { zoneTag_in: $zones }) { zoneTag days: ${set} } }\n}`, { zones, from, to })));
  const problem: CfError | undefined = answers.find((a) => a.status === 'rejected')?.reason;
  if (answers.every((a) => a.status === 'rejected')) throw problem;
  return { domains: new Map(answers.flatMap((a) => (a.status === 'fulfilled' ? a.value.viewer.zones : [])).map((z) => [z.zoneTag, readDays(z.days)])), problem };
}
/** The cards and the table may both need them. */
const zonesOnce = (client: QueryClient, ids: string[], dates: Period, from: string, to: string) => client.fetchQuery({ queryKey: ['home-zones', ids, from, to], queryFn: () => loadZones(ids, dates, from, to), staleTime: 30_000, retry: false });

/** Another way of asking cannot help when Cloudflare is not reached, or no longer takes the token. */
const final = (error: unknown) => !(error instanceof CfError) || error.rejected || error.status === 0 || error.status === 429 || error.status >= 500;
/** The refusal that says more: a missing permission is something that somebody can change. */
const clearer = (first: unknown, second: unknown) => (first instanceof CfError && first.denied && !(second instanceof CfError && second.denied) ? first : second);

/* ---------- All domains together ---------- */

export interface Loaded {
  dates: Period;
  /** One of these for the whole account, or one for each domain that was asked by itself. */
  parts: Slots[];
  /** Cloudflare added up the account itself, so that somebody who visits two domains counts once. */
  joint: boolean;
  /** Domains that Cloudflare did not answer for, and why. */
  missing: number;
  problem?: CfError;
}

async function loadAccount(client: QueryClient, account: string, ids: string[], dates: Period, from: string, to: string): Promise<Loaded> {
  let first: unknown;
  try {
    const { type, set } = totals(dates);
    const data = await graphql<{ viewer: { accounts: { days: RawDay[] }[] } }>(`query HomeAccount($account: string!, $from: ${type}, $to: ${type}) {\n viewer { accounts(filter: { accountTag: $account }) { days: ${set} } }\n}`, { account, from, to });
    const found = readDays(data.viewer.accounts[0]?.days ?? []);
    if (found.size) return { dates, parts: [found], joint: true, missing: 0 };
  } catch (error) {
    if (final(error)) throw error;
    first = error;
  }
  // The account has no totals, or the token may read them only by domain.
  const { domains, problem } = await zonesOnce(client, ids.slice(0, LOADED), dates, from, to).catch((error) => { throw clearer(first, error); });
  return { dates, parts: [...domains.values()], joint: false, missing: Math.min(ids.length, LOADED) - domains.size, problem };
}

async function loadDomain(id: string, dates: Period, from: string, to: string): Promise<Loaded> {
  const { domains } = await loadZones([id], dates, from, to), found = domains.get(id);
  return { dates, parts: found ? [found] : [], joint: true, missing: 0 };
}

/** The period with today, and the one before it. They are loaded apart, because Cloudflare may refuse the older days. */
export function useTraffic(ids: string[], domain: string | undefined, dates: Period) {
  const account = useAccount(), client = useQueryClient(), enabled = ids.length > 0;
  const load = (from: string, to: string) => (domain ? loadDomain(domain, dates, from, to) : loadAccount(client, account.id, ids, dates, from, to));
  const now = useApi(['home-traffic', account.id, domain ?? ids, dates.days[0], dates.today], () => load(dates.days[0], dates.today), { enabled, keep: true });
  const before = useApi(['home-traffic', account.id, domain ?? ids, dates.before[0], dates.before.at(-1)], () => load(dates.before[0], dates.before.at(-1)!), { enabled });
  return { now, before };
}

/* ---------- Each domain, for the table ---------- */

export interface Table {
  dates: Period;
  domains: Map<string, Map<string, Brief>>;
  /** Every domain was asked for. Without it, only the first ones were. */
  whole: boolean;
}
async function loadTable(client: QueryClient, account: string, ids: string[], dates: Period): Promise<Table> {
  const field = dates.hourly ? 'datetimeHour' : 'date', type = dates.hourly ? 'Time!' : 'Date!', from = dates.days[0], to = dates.days.at(-1)!;
  let first: unknown;
  try {
    type Answer = { viewer: { accounts: { groups: { dimensions: { zoneTag: string; slot: string }; sum: { requests: number; cachedRequests: number; bytes: number; pageViews: number }; ratio: { status5xx: number } }[] }[] } };
    const data = await graphql<Answer>(`query HomeDomains($account: string!, $from: ${type}, $to: ${type}) {\n viewer { accounts(filter: { accountTag: $account }) { groups: httpRequestsOverviewAdaptiveGroups(limit: 10000, orderBy: [sum_requests_DESC], filter: { ${field}_geq: $from, ${field}_leq: $to }) { dimensions { zoneTag slot: ${field} } sum { requests cachedRequests bytes pageViews } ratio { status5xx } } } }\n}`, { account, from, to });
    const groups = data.viewer.accounts[0]?.groups ?? [], domains: Table['domains'] = new Map(ids.map((id) => [id, new Map()]));
    for (const { dimensions: d, sum, ratio } of groups) domains.get(d.zoneTag)?.set(d.slot, { requests: sum.requests, cached: sum.cachedRequests, bytes: sum.bytes, pageViews: sum.pageViews, broken: Math.round((ratio.status5xx ?? 0) * sum.requests) });
    if (groups.length) return { dates, domains, whole: true };
  } catch (error) {
    if (final(error)) throw error;
    first = error;
  }
  const { domains } = await zonesOnce(client, ids.slice(0, LOADED), dates, from, dates.today).catch((error) => { throw clearer(first, error); });
  return { dates, domains: new Map([...domains].map(([id, slots]) => [id, new Map([...slots].map(([slot, day]) => [slot, briefOf(day)]))])), whole: ids.length <= LOADED };
}
export function useTable(ids: string[], dates: Period) {
  const account = useAccount(), client = useQueryClient();
  return useApi(['home-domains', account.id, ids, dates.days[0], dates.id], () => loadTable(client, account.id, ids, dates), { enabled: ids.length > 0, keep: true });
}
