import { useAccount } from '../lib/account';
import { enc, get, useApi } from '../lib/api';
import { monthStart } from '../lib/ai-search';
import { figures } from '../lib/data-metrics';
import { go } from '../lib/route';
import { latest, type FilterField, type IndexInfo, type StoredRow, type VectorIndex } from '../lib/vectorize';

export const NEEDS = 'Vectorize';
/** What every tab of an index gets. */
export interface VectorTabProps {
  index: VectorIndex;
}
export function useIndex(name: string) {
  const account = useAccount(), path = `/accounts/${account.id}/vectorize/v2/indexes/${enc(name)}`, key = ['vectorize', account.id, name];
  return { path, key, listKey: ['resource', `/accounts/${account.id}/vectorize/v2/indexes`], query: useApi(key, () => get<VectorIndex>(path)) };
}
export function useInfo(name: string) {
  const { path, key } = useIndex(name);
  return useApi([...key, 'info'], () => get<IndexInfo>(`${path}/info`));
}
export function useFilters(name: string) {
  const { path, key } = useIndex(name);
  return useApi([...key, 'filters'], async () => (await get<{ metadataIndexes?: FilterField[] }>(`${path}/metadata_index/list`)).metadataIndexes ?? []);
}

interface Month { searched: { count: number; sum: { queriedVectorDimensions: number }; dimensions: { indexName: string } }[]; stored: StoredRow[] }
/** What all indexes used since the first of the month. The list and its summary read the same answer. */
export function useMonth() {
  const account = useAccount(), first = monthStart(), week = new Date(Date.now() - 7 * 86_400_000).toISOString().slice(0, 10);
  return useApi(['vectorize-month', account.id, first], async () => {
    const data = await figures<Month>(account.id, `query VectorizeMonth($account: string!, $first: Date!, $week: Date!) {
      viewer { accounts(filter: { accountTag: $account }) {
        searched: vectorizeV2QueriesAdaptiveGroups(limit: 5000, filter: { date_geq: $first, requestStatus: "2xx" }, orderBy: [sum_queriedVectorDimensions_DESC]) { count sum { queriedVectorDimensions } dimensions { indexName } }
        stored: vectorizeV2StorageAdaptiveGroups(limit: 5000, filter: { date_geq: $week }, orderBy: [date_DESC]) { max { storedVectorDimensions vectorCount } dimensions { indexName date } }
      } }
    }`, { first, week });
    return { searches: new Map((data?.searched ?? []).map((r) => [r.dimensions.indexName, { count: r.count, dimensions: r.sum.queriedVectorDimensions }])), stored: latest(data?.stored ?? []) };
  });
}

export const open = (name: string, ...tab: string[]) => go('vectorize', 'vectorize', name, ...tab);
