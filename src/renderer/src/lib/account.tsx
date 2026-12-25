import { createContext, useContext } from 'react';
import { CfError, getAll, useApi } from './api';
import type { Account, Zone } from './types';

export const AccountContext = createContext<Account>({ id: '', name: '' });
export const useAccount = () => useContext(AccountContext);

/** All accounts that the token can see, and how to change to another one. */
export const AccountsContext = createContext<{ accounts: Account[]; choose: (id: string) => void }>({ accounts: [], choose: () => {} });
export const useAccounts = () => useContext(AccountsContext);

/** Accounts the token can see. A token limited to zones may list none, so those zones' owners are used. */
export async function loadAccounts(): Promise<Account[]> {
  const accounts = await getAll<Account>('/accounts').catch((error) => {
    // Only a refusal says something about the token. Anything else may work a moment later.
    if (!(error instanceof CfError && (error.denied || [401, 403, 404].includes(error.status)))) throw error;
    return [];
  });
  if (accounts.length) return accounts;
  const zones = await getAll<Zone>('/zones');
  return [...new Map(zones.map((z) => [z.account.id, z.account])).values()];
}

export function useZones() {
  const account = useAccount();
  return useApi(['zones', account.id], () => getAll<Zone>('/zones', { 'account.id': account.id, order: 'name' }));
}
