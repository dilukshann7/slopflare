import { useAccount } from './account';
import { get, useApi } from './api';
import type { Row } from './resource';

export interface Organization {
  auth_domain?: string;
  name?: string;
  login_design?: Row;
  /** Pages for applications that have none of their own, by kind. */
  custom_pages?: Record<string, string | undefined>;
  session_duration?: string;
  auto_redirect_to_identity?: boolean;
  allow_authenticate_via_warp?: boolean;
  warp_auth_session_duration?: string;
  /** How long a seat may be unused before Cloudflare frees it. */
  user_seat_expiration_inactive_time?: string;
  mfa_config?: Row;
  mfa_required_for_all_apps?: boolean;
  service_token_inactivity?: { enabled: boolean; action: string; inactivity_threshold_days: number } | null;
  /** Whether addresses without an application are closed. */
  deny_unmatched_requests?: boolean;
  deny_unmatched_requests_exempted_zone_names?: string[];
}

export const organizationPath = (account: string) => `/accounts/${account}/access/organizations`;
export const organizationKey = (account: string) => ['access-organization', account];

/** Zero Trust of this account. Null or an error until somebody sets it up. */
export function useOrganization() {
  const { id } = useAccount();
  return useApi(organizationKey(id), () => get<Organization | null>(organizationPath(id)));
}
