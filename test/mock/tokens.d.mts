import type { ApiToken, PermissionGroup } from '../../src/renderer/src/lib/api-tokens';

/** The ID that Cloudflare gives the token of this app when it is asked to check it. */
export const APP_TOKEN: string;
export const GROUPS: PermissionGroup[];
/** Everything for a token of an account. */
export const ACCOUNT_GROUPS: PermissionGroup[];
export const ACCOUNT_TOKENS: ApiToken[];
export const OWN_TOKENS: ApiToken[];
