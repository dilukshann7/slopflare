import { useAccount } from './account';
import { get, useApi } from './api';
import type { Row } from './resource';

export interface Organization {
  auth_domain?: string;
  name?: string;
  login_design?: Row;
  /** Pages for applications that have none of their own, by kind. */
  custom_pages?: Record<string, string | undefined>;
}

export const organizationPath = (account: string) => `/accounts/${account}/access/organizations`;
export const organizationKey = (account: string) => ['access-organization', account];

/** Zero Trust of this account. Null or an error until somebody sets it up. */
export function useOrganization() {
  const { id } = useAccount();
  return useApi(organizationKey(id), () => get<Organization | null>(organizationPath(id)));
}
