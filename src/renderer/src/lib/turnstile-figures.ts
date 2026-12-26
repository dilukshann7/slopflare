/** How often Turnstile widgets were shown and solved: what is asked for. */
import { figures } from './data-metrics';
import type { Filter, FilterField } from './filters';
import type { Range, RangeId } from './ranges';
import { EVENTS } from './turnstile';
import { filterText, type Limits } from './zone-query';

const SET = 'turnstileAdaptiveGroups', DAY = 86_400;
export type Counted<D> = { count: number; dimensions: D }[];

/** Cloudflare keeps these figures for 7 days, and for 30 with Enterprise. */
export const loadLimits = async (account: string) => (await figures<{ settings: { turnstile: Limits | null } }>(account, `query TurnstileLimits($account: string!) {
  viewer { accounts(filter: { accountTag: $account }) { settings { turnstile: ${SET} { enabled maxDuration notOlderThan maxPageSize } } } }
}`, {}))?.settings.turnstile ?? null;
const DAYS: Record<RangeId, number> = { '1h': 1 / 24, '24h': 1, '3d': 3, '7d': 7, '30d': 30 };
/** Until the limits are known, only what every plan has. */
export const periods = (limits: Limits | null | undefined): RangeId[] => (['24h', '3d', '7d', '30d'] as const).filter((id) => (limits ? Math.min(limits.maxDuration, limits.notOlderThan) >= DAYS[id] * DAY : id !== '30d'));
export const comparable = (limits: Limits | null | undefined, id: RangeId) => (limits?.notOlderThan ?? 7 * DAY) >= 2 * DAYS[id] * DAY;

const NOW = 'datetime_geq: $since, datetime_leq: $until';

/** All widgets together, and each one for the list. */
export async function loadAll(account: string, range: Range, compare: boolean) {
  const data = await figures<{ slots: Counted<{ slot: string; event: string; widget: string }>; before: Counted<{ event: string }> }>(account, `query TurnstileAll($account: string!, $since: Time!, $until: Time!${compare ? ', $before: Time!' : ''}) {
    viewer { accounts(filter: { accountTag: $account }) {
      slots: ${SET}(limit: 10000, filter: { ${NOW} }) { count dimensions { slot: ${range.field} event: eventType widget: siteKey } }
      ${compare ? `before: ${SET}(limit: 50, filter: { datetime_geq: $before, datetime_lt: $since }) { count dimensions { event: eventType } }` : ''}
    } }
  }`, { since: range.since, until: range.until, ...(compare && { before: range.before }) });
  return { range, slots: data?.slots ?? [], before: data?.before };
}

/* ---------- One widget ---------- */

const KNOWN = {
  country: { name: 'countryCode', type: 'string' }, host: { name: 'hostname', type: 'string' }, browser: { name: 'browserName', type: 'string' }, system: { name: 'osName', type: 'string' }, action: { name: 'action', type: 'string' }, network: { name: 'asn', type: 'uint32' }, agent: { name: 'userAgent', type: 'string' }, ip4: { name: 'ipv4', type: 'string' }, ip6: { name: 'ipv6', type: 'string' },
} as const;
export const FILTERS = (countries: [string, string][]): FilterField[] => [
  { id: 'country', label: 'Country', options: countries }, { id: 'host', label: 'Hostname', ops: ['is', 'not', 'has', 'without'], placeholder: 'www.example.com' }, { id: 'browser', label: 'Browser', placeholder: 'Chrome' }, { id: 'system', label: 'System', placeholder: 'Windows' },
  { id: 'action', label: 'Action', placeholder: 'login', hint: 'The name that you give the widget in the code of a page.' }, { id: 'network', label: 'Network (AS number)', placeholder: '64500', check: (v) => !/^\d{1,10}$/.test(v) && 'Enter the number without AS, such as 64500.' },
  { id: 'agent', label: 'User agent', ops: ['has', 'without', 'is', 'not'], placeholder: 'curl/' }, { id: 'ip4', label: 'IPv4 address', placeholder: '203.0.113.7', check: (v) => !/^[\d.]+$/.test(v) && 'Enter one IPv4 address.' }, { id: 'ip6', label: 'IPv6 address', placeholder: '2001:db8::7', check: (v) => !/^[\da-f:]+$/i.test(v) && 'Enter one IPv6 address.' },
];

const asked = (filters: Filter[]) => { const { text, variables, types } = filterText(KNOWN, filters); return { text, variables, declare: Object.entries(types).map(([name, type]) => `, $${name}: ${type}`).join('') }; };

export async function loadWidget(account: string, widget: string, range: Range, filters: Filter[], compare: boolean) {
  const { text, variables, declare } = asked(filters);
  const data = await figures<{ slots: Counted<{ slot: string; event: string }>; before: Counted<{ event: string }> }>(account, `query TurnstileWidget($account: string!, $widget: string!, $since: Time!, $until: Time!${compare ? ', $before: Time!' : ''}${declare}) {
    viewer { accounts(filter: { accountTag: $account }) {
      slots: ${SET}(limit: 5000, filter: { siteKey: $widget, ${NOW}${text} }) { count dimensions { slot: ${range.field} event: eventType } }
      ${compare ? `before: ${SET}(limit: 50, filter: { siteKey: $widget, datetime_geq: $before, datetime_lt: $since${text} }) { count dimensions { event: eventType } }` : ''}
    } }
  }`, { widget, since: range.since, until: range.until, ...(compare && { before: range.before }), ...variables });
  return { range, slots: data?.slots ?? [], before: data?.before };
}

export type Listed = Counted<{ event: string; value: string | number }>;
const LISTS = { country: 'countryCode', host: 'hostname', browser: 'browserName', system: 'osName', network: 'asn', action: 'action' };
export type ListId = keyof typeof LISTS;
const ONLY = `eventType_in: ${JSON.stringify([...EVENTS.shown, ...EVENTS.solved])}`;

/** Where the widget was shown and solved, in one request. */
export async function loadLists(account: string, widget: string, range: Range, filters: Filter[]): Promise<Record<ListId, Listed>> {
  const { text, variables, declare } = asked(filters);
  const data = await figures<Record<ListId, Listed>>(account, `query TurnstileLists($account: string!, $widget: string!, $since: Time!, $until: Time!${declare}) {
    viewer { accounts(filter: { accountTag: $account }) {
      ${Object.entries(LISTS).map(([id, name]) => `${id}: ${SET}(limit: 300, filter: { siteKey: $widget, ${NOW}, ${ONLY}${text} }, orderBy: [count_DESC]) { count dimensions { event: eventType value: ${name} } }`).join('\n      ')}
    } }
  }`, { widget, since: range.since, until: range.until, ...variables });
  return { country: [], host: [], browser: [], system: [], network: [], action: [], ...data };
}

/** Addresses of visitors are asked for only when somebody wants to see them. */
export async function loadAddresses(account: string, widget: string, range: Range, filters: Filter[]): Promise<Listed> {
  const { text, variables, declare } = asked(filters);
  const data = await figures<{ addresses: Counted<{ event: string; v4: string; v6: string }> }>(account, `query TurnstileAddresses($account: string!, $widget: string!, $since: Time!, $until: Time!${declare}) {
    viewer { accounts(filter: { accountTag: $account }) {
      addresses: ${SET}(limit: 200, filter: { siteKey: $widget, ${NOW}, ${ONLY}${text} }, orderBy: [count_DESC]) { count dimensions { event: eventType v4: ipv4 v6: ipv6 } }
    } }
  }`, { widget, since: range.since, until: range.until, ...variables });
  // A visitor has one of the two. The other one is empty, or all zeros.
  const real = (ip: string) => (ip && !/^[0:.]+$/.test(ip) ? ip : '');
  return (data?.addresses ?? []).map(({ count, dimensions: { event, v4, v6 } }) => ({ count, dimensions: { event, value: real(v4) || real(v6) } }));
}
