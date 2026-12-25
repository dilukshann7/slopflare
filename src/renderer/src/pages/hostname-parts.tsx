import { web3 } from '../data/network';
import { useAccount } from '../lib/account';
import { get, useApi } from '../lib/api';
import type { Resource } from '../lib/resource';
import type { Zone } from '../lib/types';
import { ResourceCard, useResource } from '../ui/resource';

/** The names of the regions for their list. Without them, the codes stay. */
export function useRegionNames(list: Resource[], shown: boolean): Resource[] {
  const account = useAccount();
  const { data } = useApi(['regions', account.id], () => get<{ key: string; label: string }[]>(`/accounts/${account.id}/addressing/regional_hostnames/regions`), { enabled: shown });
  if (!data) return list;
  const labels = Object.fromEntries(data.map((r) => [r.key, r.label]));
  return list.map((def) => (def.id === 'regions' ? { ...def, columns: def.columns.map((c) => (c.path === 'region_key' ? { ...c, labels } : c)) } : def));
}

/** What gateways for any content must not show, one list for each of them. */
export function BlockedContent({ zone }: { zone: Zone }) {
  const rows = useResource(web3, zone).query.data?.rows ?? [];
  return <>{rows.filter((r) => r.target === 'ipfs_universal_path').map((r) => <ResourceCard key={r.id} def={{ ...web3.child!(r), title: `Blocked content of ${r.name}` }} zone={zone} parent={r} />)}</>;
}
