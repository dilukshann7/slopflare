import { useQueries, useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo, useState } from 'react';
import { SECTIONS } from '../data/resources';
import { useAccount } from '../lib/account';
import { CfError, get, useApi } from '../lib/api';
import { recordSearch, type Domain, type Entry } from '../lib/search';
import type { DnsRecord } from '../lib/types';
import { keyOf, listOf, nameOf } from '../ui/resource';

/**
 * Lists whose items the search knows by name, those first that most people look for. Lists that can be very long,
 * such as videos and pictures, and those of single events are not here.
 */
export const SEARCHED: [page: string, list: string, group: string][] = [
  ['ai-gateway', 'ai-gateway', 'AI gateways'], ['mcp', 'portals', 'MCP portals'], ['mcp', 'servers', 'MCP servers'], ['vectorize', 'vectorize', 'Vectorize indexes'], ['hyperdrive', 'hyperdrive', 'Hyperdrive connections'], ['workflows', 'workflows', 'Workflows'], ['durable-objects', 'durable-objects', 'Durable Objects'], ['containers', 'containers', 'Containers'],
  ['access', 'apps', 'Access applications'], ['turnstile', 'turnstile', 'Turnstile widgets'], ['ai-search', 'ai-search', 'AI Search namespaces'], ['pipelines', 'pipelines', 'Pipelines'], ['pipelines', 'streams', 'Streams of pipelines'], ['pipelines', 'sinks', 'Sinks of pipelines'],
  ['members', 'members', 'Members'], ['members', 'groups', 'Groups of members'], ['registrar', 'registrar', 'Registered domains'], ['notifications', 'alerts', 'Notifications'], ['notifications', 'webhooks', 'Webhooks'], ['web-analytics', 'web-analytics', 'Web Analytics sites'], ['tokens', 'tokens', 'API tokens'], ['logpush', 'logpush', 'Logpush jobs'],
  ['firewall', 'lists', 'IP and redirect lists'], ['load-balancing', 'pools', 'Pools of servers'], ['load-balancing', 'monitors', 'Load balancing monitors'], ['secrets', 'secrets', 'Secrets stores'], ['worker-domains', 'domains', 'Domains of Workers'], ['platforms', 'platforms', 'Dispatch namespaces'],
  ['access', 'policies', 'Access policies'], ['access', 'groups', 'Access groups'], ['access', 'login-methods', 'Login methods'], ['access', 'service-tokens', 'Service tokens'], ['gateway', 'rules', 'Gateway policies'], ['gateway', 'lists', 'Gateway lists'], ['gateway', 'locations', 'Gateway locations'],
  ['networks', 'virtual-networks', 'Virtual networks'], ['devices', 'devices', 'Devices'], ['devices', 'profiles', 'Device profiles'], ['devices', 'posture', 'Device checks'], ['device-tests', 'tests', 'Device tests'], ['dlp', 'profiles', 'Data loss prevention'], ['stream', 'live', 'Live inputs'], ['realtime', 'realtime', 'Realtime apps'],
  ['network', 'gre', 'GRE tunnels'], ['network', 'ipsec', 'IPsec tunnels'], ['network', 'flow', 'Flow rules'],
];
/** Items of these have a page of their own, although their definitions do not say so. */
const PAGES = new Set(['dlp/profiles', 'device-tests/tests', 'members/groups']);

/** Their items are called like the domains that they belong to. */
const LIKE_DOMAINS = new Set(['registrar', 'web-analytics', 'worker-domains']);

/** So many lists are asked for at the same time. */
const FEW = 4;
/** What was loaded or refused so lately is not asked for again. */
const FRESH = 5 * 60_000;

/** The items of all products, once somebody searches. What the token may not read is left out without a word. */
export function useItems(searching: boolean): { items: Entry[]; more: number; failed: string[] } {
  const account = useAccount(), client = useQueryClient();
  const lists = useMemo(() => SEARCHED.flatMap(([page, id, group]) => { const def = SECTIONS[page]?.find((d) => d.id === id); return def ? [{ page, def, group, ...listOf(def, account.id) }] : []; }), [account.id]);
  let free = FEW;
  const results = useQueries({
    queries: lists.map(({ key, load }) => {
      const state = client.getQueryState(key), at = Math.max(state?.dataUpdatedAt ?? 0, state?.errorUpdatedAt ?? 0);
      const settled = !!state && (state.status === 'error' || (state.status === 'success' && !state.isInvalidated)) && Date.now() - at < FRESH;
      return { queryKey: key, queryFn: load, enabled: searching && !settled && free-- > 0, staleTime: FRESH, retry: false };
    }),
  });
  const loaded = results.map((r) => r.data);
  const items = useMemo(() => lists.flatMap(({ page, def, group }, i) => (loaded[i]?.rows ?? []).map((row): Entry => {
    const id = keyOf(def, row), label = nameOf(def, row), own = !!(def.child || def.opens) || PAGES.has(`${page}/${def.id}`);
    return { label, group, ...(own ? { to: [page, def.id, id] } : { to: [page, def.id], row: { list: def.id, id } }), ...(LIKE_DOMAINS.has(page) && { later: true }) };
  })), loaded);
  return {
    items,
    more: searching ? results.filter((r) => r.isPending).length : 0,
    // A product that the account does not have answers with an error too, which nobody can do anything about.
    failed: results.flatMap((r, i) => (r.error instanceof CfError && !r.data && !r.error.denied && (r.error.status === 0 || r.error.status >= 500) ? [lists[i].group] : [])),
  };
}

/** The value as it was when the typing stopped. */
function useSettled<T>(value: T, ms: number): T {
  const [settled, set] = useState(value);
  useEffect(() => { const timer = setTimeout(() => set(value), ms); return () => clearTimeout(timer); }, [JSON.stringify(value)]);
  return settled;
}

/** DNS records of the domain that was named. Cloudflare searches, because a domain can have thousands. `always` is for words that mean nothing else. */
export function useRecords(text: string, zones: Domain[] | undefined, always: boolean): Entry[] {
  const found = recordSearch(text, zones ?? []), wanted = found && (found.sure || always) && found.words.length > 1 ? { zone: found.zone.id, words: found.words } : null;
  const asked = useSettled(wanted, 400), now = asked && wanted && asked.zone === wanted.zone && asked.words === wanted.words;
  const query = useApi(['dns-search', asked?.zone, asked?.words], () => get<DnsRecord[]>(`/zones/${asked!.zone}/dns_records`, { search: asked!.words, per_page: 7 }), { enabled: !!asked });
  return useMemo(() => (now ? query.data ?? [] : []).map((r): Entry => ({ label: r.name, detail: `${r.type} ${r.content}`, group: 'DNS records', to: ['zones', asked!.zone, 'dns'], row: { list: 'dns-records', id: r.id } })), [now, query.data]);
}
