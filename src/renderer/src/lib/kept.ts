import { skipToken, useQuery, useQueryClient, type QueryKey } from '@tanstack/react-query';

/** State that stays in memory while the app is open, so that leaving a page does not lose what cost money to make. Another login starts without it. */
export function useKept<T>(key: QueryKey, empty: T) {
  const client = useQueryClient();
  const { data } = useQuery<T>({ queryKey: key, queryFn: skipToken, initialData: empty, gcTime: Infinity, staleTime: Infinity });
  return [data as T, (change: (old: T) => T) => client.setQueryData<T>(key, (old) => change(old ?? empty))] as const;
}
