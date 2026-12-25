import type { PermissionGroup, ResourceGroup } from '../../src/renderer/src/lib/members';

export const DOMAINS: { com: string; net: string; org: string };
export const PERMISSION_GROUPS: PermissionGroup[];
export const PLACES: (ResourceGroup & { scope: { key: string; objects: { key: string }[] } })[];
