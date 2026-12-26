import { keepPreviousData, useMutation, useQuery, useQueryClient, type QueryClient, type QueryKey } from '@tanstack/react-query';
import { useEffect, useRef } from 'react';
import type { ApiError, ApiRequest, ApiResponse, Bridge } from '../../../shared/types';
import { toast } from '../ui/toast';
import { CfError, explain, explainText } from './errors';
import { keepFocus } from './focus';

export { CfError, explain, explainText };

declare global {
  interface Window {
    slopflare: Bridge;
  }
}

export const bridge = window.slopflare;

export const enc = encodeURIComponent;

export async function call<T>(req: ApiRequest): Promise<ApiResponse<T>> {
  const res = await bridge.request<T>(req);
  if (!res.ok) throw new CfError(res.errors, res.status);
  return res;
}

export async function get<T>(path: string, query?: ApiRequest['query']): Promise<T> {
  return (await call<T>({ path, query })).result as T;
}

/** Follows page numbers until everything is loaded, or until `max` items. */
export async function getAll<T>(path: string, query: ApiRequest['query'] = {}, perPage = 50, max = 5000): Promise<T[]> {
  const items: T[] = [];
  for (let page = 1; items.length < max; page++) {
    const res = await call<T[]>({ path, query: { ...query, page, per_page: perPage } });
    const batch = res.result ?? [];
    items.push(...batch);
    const { total_pages, total_count } = res.resultInfo ?? {};
    const done = total_pages !== undefined ? page >= total_pages : total_count !== undefined ? items.length >= total_count : batch.length < perPage;
    if (done || batch.length === 0) break;
  }
  return items;
}

export async function graphql<T>(query: string, variables: Record<string, unknown>): Promise<T> {
  const res = await call<{ data: T | null; errors?: ApiError[] | null }>({ method: 'POST', path: '/graphql', body: { query, variables } });
  // GraphQL can report failures with HTTP 200 and without a code, also a missing permission.
  if (res.errors.length || !res.result?.data) throw new CfError(res.errors, res.errors.some((e) => /not authorized/i.test(e.message)) ? 403 : 200);
  return res.result.data;
}

export function useApi<T>(key: QueryKey, fn: () => Promise<T>, options: { enabled?: boolean; keep?: boolean; poll?: number } = {}) {
  return useQuery<T, CfError>({
    queryKey: key,
    queryFn: fn,
    enabled: options.enabled,
    refetchInterval: options.poll,
    placeholderData: options.keep ? (keepPreviousData as never) : undefined,
  });
}

/** Loads everything again. Lookups stay, because Cloudflare counts each of them towards a small number per month. One that failed is asked again. */
export const refreshAll = (client: QueryClient) => client.invalidateQueries({ predicate: ({ queryKey: [what], state }) => what !== 'intel' || state.data === undefined });

interface ActionOptions<V> {
  success?: string | ((vars: V) => string);
  refresh?: QueryKey[];
  onDone?: (vars: V) => void;
  /** Permission for the change, as Cloudflare names it. */
  needs?: string;
  /** A form or a draft. It closes when its lists are loaded again, because the next one would open with what was there before the change, and be refused. The error is shown where the change was made, so no notice is needed as well. If that window is closed before the answer arrives, the error becomes a notice, and `onDone` is left out: it would close the next window. */
  inline?: boolean | ((vars: V) => boolean);
  /** What `useIsMutating` can look for. */
  tag?: QueryKey;
  /** Waits for the lists as with `inline`, although the error becomes a notice. */
  wait?: boolean;
}

/** Waits until lists are loaded again, so that the next form does not open with what was there before. A slow connection holds no form for longer than this. */
const SETTLE = 3000;
export const settled = (lists: Promise<unknown>) => Promise.race([lists, new Promise((done) => setTimeout(done, SETTLE))]);

/** Runs a change, refreshes the affected lists, and reports the outcome. A missing permission is explained here, once for everybody who shows the error. */
export function useAction<V = void>(fn: (vars: V) => Promise<unknown>, options: ActionOptions<V> = {}) {
  const client = useQueryClient();
  const here = useRef(true);
  useEffect(() => {
    here.current = true;
    return () => { here.current = false; };
  }, []);
  const inline = (vars: V) => !!(typeof options.inline === 'function' ? options.inline(vars) : options.inline);
  // What forms offer to choose from comes from lists all over the app, so every change can make it old.
  const again = (queryKey: QueryKey) => client.invalidateQueries({ queryKey });
  const refresh = () => { const lists = Promise.all((options.refresh ?? []).map(again)); return { lists, all: Promise.all([lists, again(['source'])]) }; };
  return useMutation<unknown, Error, V>({
    mutationKey: options.tag,
    mutationFn: async (vars) => {
      try {
        return await fn(vars);
      } catch (error) {
        const text = explain(error, options.needs);
        throw error instanceof Error && error.message === text ? error : new Error(text, { cause: error });
      }
    },
    onSuccess: async (_result, vars) => {
      const { lists, all } = refresh();
      if (here.current && (options.wait || inline(vars))) await settled(lists);
      if (options.success) toast.ok(typeof options.success === 'string' ? options.success : options.success(vars));
      if (here.current || !inline(vars)) options.onDone?.(vars);
      await all;
      keepFocus();
    },
    onError: (error, vars) => {
      if (!here.current || !inline(vars)) toast.error(error.message);
      // A part of the change may have worked. Forms show the error without waiting for this.
      void refresh().all;
      keepFocus();
    },
  });
}

export async function saveAs(req: ApiRequest, name: string, needs?: string) {
  const res = await bridge.download(req, name);
  if (!res) return;
  if (res.ok) toast.ok(`Saved to ${res.path}`);
  else toast.error(explainText(res.error ?? 'Download failed', needs));
}

/** A secret stays out of the clipboard history of Windows. */
export async function copy(text: string, what = 'Copied', secret = false) {
  await bridge.copy(text, secret);
  toast.ok(what);
}
