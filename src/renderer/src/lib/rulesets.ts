import { call, enc, get, useApi } from './api';
import type { ManagedRule } from './managed-rules';
import type { Ruleset } from './rules';
import type { Zone } from './types';

/** All rulesets of a domain without their rules: its own ones, and those of Cloudflare that it could run. */
export const useRulesets = (zone: Zone) => useApi(['rulesets', zone.id], async () => {
  const found: Ruleset[] = [];
  let cursor: string | undefined;
  do {
    const res = await call<Ruleset[]>({ path: `/zones/${zone.id}/rulesets`, query: { per_page: 50, ...(cursor ? { cursor } : {}) } });
    found.push(...(res.result ?? []));
    cursor = res.resultInfo?.cursors?.after;
  } while (cursor);
  return found;
});

/** One of Cloudflare's rulesets with all of its rules. There can be more than a thousand. */
export const rulesetKey = (zone: Zone, id: string) => ['ruleset', zone.id, id];
export const loadRuleset = (zone: Zone, id: string) => get<Ruleset & { description?: string; rules?: ManagedRule[] }>(`/zones/${zone.id}/rulesets/${enc(id)}`);
