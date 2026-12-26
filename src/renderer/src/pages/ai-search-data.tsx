import { useQueryClient } from '@tanstack/react-query';
import { SECTIONS } from '../data/resources';
import { useAccount } from '../lib/account';
import { changeBody, changedElsewhere, DEFAULT_SPACE, type Instance, type Stats } from '../lib/ai-search';
import { call, enc, get, useAction, useApi } from '../lib/api';
import { useKept } from '../lib/kept';
import type { RangeId } from '../lib/ranges';
import type { Resource, Row } from '../lib/resource';
import { go } from '../lib/route';
import { ask } from '../ui/kit';

export const NEEDS = 'AI Search';
/** Searching has a permission of its own. */
export const RUN = 'AI Search Run';
export const SPACES = SECTIONS['ai-search'][0];
/** The list of instances in one namespace. */
export const instancesOf = (space: string): Resource => SPACES.child!({ name: space });

/** What every tab of an instance gets. */
export interface SearchTabProps {
  instance: Instance;
  space: string;
  /** What is chosen in the header, for the figures. */
  range: RangeId;
  /** What stands behind the tab in the address. */
  open?: string;
}

const pathOf = (account: string, space: string, id: string) => `/accounts/${account}/ai-search/namespaces/${enc(space)}/instances/${enc(id)}`;
/** Headers that the crawler sends can be secrets. Only their names are kept. */
function quiet(i: Instance): Instance {
  const headers = i.source_params?.web_crawler?.parse_options?.include_headers;
  if (headers) for (const name of Object.keys(headers)) headers[name] = '';
  return i;
}
export function useInstance(space: string, id: string) {
  const account = useAccount(), path = pathOf(account.id, space, id), key = ['ai-search', account.id, space, id];
  const listKey = ['resource', `/accounts/${account.id}/${instancesOf(space).path}`];
  return { path, key, listKey, statsKey: [...key, 'stats'], query: useApi(key, async () => quiet(await get<Instance>(path))) };
}
export function useStats(space: string, id: string, enabled = true) {
  const account = useAccount();
  return useApi(['ai-search', account.id, space, id, 'stats'], () => get<Stats>(`${pathOf(account.id, space, id)}/stats`), { enabled });
}

interface Change {
  change: Row;
  done?: string;
  /** The instance as the form showed it. What was changed elsewhere since then is not overwritten. */
  seen: Instance;
}
/** Changes some settings, after a look at what Cloudflare has now. */
export function useSave(space: string, id: string, inline = false) {
  const { path, key, listKey } = useInstance(space, id);
  return useAction(async ({ change, seen }: Change) => {
    const now = await get<Instance>(path);
    if (changedElsewhere(seen, now, change)) throw new Error(`This was changed elsewhere ${inline ? 'after you opened it, so nothing was saved. Close this window and open it again, so that the other change is not lost.' : 'in the meantime, so nothing was saved. It is loaded again, so look at it first.'}`);
    return call({ method: 'PUT', path, body: changeBody(now, change) });
  }, { success: (v) => v.done ?? 'Changes saved', refresh: [key, listKey], needs: NEEDS, inline });
}

const COST = 'Reading files counts towards 5 million free tokens a month. A million more costs $0.75.';
/** Says once what indexing costs. After that, nobody is asked again until the app closes. */
export function useTold() {
  const account = useAccount(), [told, change] = useKept(['ai-search-told', account.id], false);
  return async (title: string, body: string, action: string) => {
    if (told) return true;
    const yes = await ask({ title, body: <>{body} {COST}</>, action, safe: true });
    if (yes) change(() => true);
    return yes;
  };
}

/** Starts a run that looks for new and changed files. */
export function useIndexNow(space: string, id: string) {
  const { path, key } = useInstance(space, id), told = useTold(), client = useQueryClient();
  const run = useAction(() => call({ method: 'POST', path: `${path}/jobs`, body: {} }), {
    success: 'The run has started', refresh: [key], needs: NEEDS,
    // The new run takes a moment to appear in the list.
    onDone: () => { setTimeout(() => void client.invalidateQueries({ queryKey: key }), 2500); },
  });
  return { busy: run.isPending, start: async () => { if (await told('Index now?', 'Cloudflare looks for new and changed files and reads them.', 'Index now')) run.mutate(); } };
}

export const open = (space: string, id: string, ...tab: string[]) => go('ai-search', 'ai-search', space, id, ...tab);
export const backTo = (space: string) => (space === DEFAULT_SPACE ? { label: 'AI Search', onClick: () => go('ai-search') } : { label: space, onClick: () => go('ai-search', 'ai-search', space) });
