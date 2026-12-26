import { TriangleAlert } from 'lucide-react';
import type { ReactNode } from 'react';
import { ownTokens, tokens } from '../data/tokens';
import { useAccount } from '../lib/account';
import { get, useApi } from '../lib/api';
import type { Owner, PermissionGroup } from '../lib/api-tokens';
import './moving.css';
import './tokens.css';

export const defOf = (owner: Owner) => (owner === 'account' ? tokens : ownTokens);
export const useTokenBase = (owner: Owner) => { const { id } = useAccount(); return owner === 'account' ? `/accounts/${id}/tokens` : '/user/tokens'; };
/** What a change of a token makes old. */
export const useTokenKeys = (owner: Owner) => { const base = useTokenBase(owner); return [['resource', base], ['api-token', base]]; };

/** Everything that can be given to a token of this kind. */
export function usePermissions(owner: Owner) {
  const base = useTokenBase(owner);
  return useApi(['token-permissions', base], async () => (await get<PermissionGroup[] | null>(`${base}/permission_groups`)) ?? []);
}
/** The person whose login it is. A token of the account belongs to nobody. */
export const useMe = (enabled = true) => useApi(['me'], () => get<{ id?: string; email?: string }>('/user').catch(() => null), { enabled });

/** The token that this app uses. Null if Cloudflare does not say which one it is. Each kind of token has a question of its own. */
export function useAppToken() {
  const account = useAccount();
  return useApi(['app-token', account.id], async (): Promise<{ id: string; owner: Owner } | null> => {
    const ask = (path: string) => get<{ id?: string } | null>(path).then((t) => t?.id, () => undefined);
    const own = await ask('/user/tokens/verify');
    if (own) return { id: own, owner: 'user' };
    const shared = await ask(`/accounts/${account.id}/tokens/verify`);
    return shared ? { id: shared, owner: 'account' } : null;
  }).data;
}
/** Whether this app uses a token. */
export type InUse = 'yes' | 'no' | 'unknown';
export const inUse = (app: ReturnType<typeof useAppToken>, id: string): InUse => (!app ? 'unknown' : app.id === id ? 'yes' : 'no');

export const Warning = ({ children, bad }: { children: ReactNode; bad?: boolean }) => <div className={`mv-warn ${bad ? 'mv-bad' : ''}`}><TriangleAlert size={16} /><div>{children}</div></div>;
/** What a change means for this app itself, before the person agrees to it. */
export function AppWarning({ use, what }: { use: InUse; /** What happens to the app then, as the end of a sentence. */ what: string }) {
  if (use === 'no') return null;
  return <Warning bad={use === 'yes'}>{use === 'yes' ? <><b>Slopflare uses this token itself.</b> {what.charAt(0).toUpperCase()}{what.slice(1)}</> : <>Slopflare could not find out whether it uses this token itself. If it does, {what}</>}</Warning>;
}
