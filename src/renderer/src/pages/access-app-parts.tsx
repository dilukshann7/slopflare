import { appBody, inOrder, sameOrder, type App } from '../lib/access-apps';
import { useAccount } from '../lib/account';
import { call, enc, get, useAction, useApi } from '../lib/api';
import type { RangeId } from '../lib/ranges';
import { changedSince, dropPath, type Row } from '../lib/resource';
import { CopyButton } from '../ui/kit';
import { useResource } from '../ui/resource';
import { APPS_NEED, LISTS } from './access-parts';

export const appKey = (account: string, id: string) => ['access-app', account, id];
const without = (app: App): App => { for (const path of LISTS.apps.hide ?? []) dropPath(app, path); return app; };
export function useApp(id: string) {
  const account = useAccount(), path = `/accounts/${account.id}/access/apps/${enc(id)}`;
  return { path, key: appKey(account.id, id), query: useApi(appKey(account.id, id), async () => without(await get<App>(path))) };
}

/**
 * Writes a change of an application. PUT replaces everything, so the application is read again right before, and compared with `seen`:
 * the application as it was when somebody began to change it. The one on the page may be a newer one. Afterwards the answer is checked: an application without its policies locks everybody out.
 */
export function useSaveApp(id: string, success: string, { onDone, onMoved, inline, dialog }: { onDone?: () => void; /** Somebody else changed it, so what was entered here belongs to an old state. */ onMoved?: () => void; inline?: boolean; dialog?: boolean } = {}) {
  const account = useAccount(), { key: list } = useResource(LISTS.apps), path = `/accounts/${account.id}/access/apps/${enc(id)}`;
  return useAction(async ({ change, seen }: { change: Row; seen: App }) => {
    const now = without(await get<App>(path)), order = 'policies' in change, { policies: _policies, ...rest } = change;
    if (changedSince(seen, now, rest, {}) || (order && !sameOrder(seen, now))) {
      onMoved?.();
      throw new Error(`This application was changed elsewhere after you opened it, so nothing was saved. ${dialog ? 'Close this window and open it again.' : 'It is loaded again, so look at it first.'}`);
    }
    await call({ method: 'PUT', path, body: appBody(now, change) });
    const after = await get<App>(path), ids = JSON.stringify(inOrder(after).map((p) => p.id));
    if (ids !== JSON.stringify(order ? (change.policies as Row[]).map((p) => p.id) : inOrder(now).map((p) => p.id))) throw new Error('Cloudflare saved the application, but its policies are other ones than expected. Look at them now, so that the right people get in.');
    const kept = Object.keys(change).find((name) => (change[name] === null || change[name] === undefined) && after[name] !== null && after[name] !== undefined && after[name] !== '' && after[name] !== false && !(typeof after[name] === 'object' && !Object.keys(after[name]).length));
    if (kept && kept !== 'domain') throw new Error('Cloudflare kept the old value. Take it away in Cloudflare instead.');
  }, { success, refresh: [appKey(account.id, id), list], needs: APPS_NEED, onDone, inline });
}

/** What each tab gets. */
export interface AppTabProps { app: App; range: RangeId }

/** A value to copy, in a list of them. */
export const CopyLine = ({ label, value, mono = true }: { label: string; value: string; mono?: boolean }) => <div><dt>{label}</dt><dd className={mono ? 'mono' : ''}>{value}</dd><CopyButton text={value} label={`Copy: ${label}`} /></div>;
