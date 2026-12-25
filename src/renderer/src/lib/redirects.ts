import type { ApiRequest } from '../../../shared/types';
import { getPath, type Row } from './resource';
import { definition, type Rule, type Ruleset } from './rules';

/** The phase whose rules decide which lists of redirects are in use. */
export const REDIRECTS = 'http_request_redirect';

const rulesFor = (set: Ruleset | null, list: string) => (set?.rules ?? []).filter((r) => getPath(r, 'action_parameters.from_list.name') === list);
const enabled = (rule: Rule) => rule.enabled !== false;
/** Whether visitors are redirected by this list. */
export const inUse = (set: Ruleset | null, list: string) => rulesFor(set, list).some(enabled);

/** The rule that Cloudflare documents for using a whole list. */
export const ruleFor = (list: string): Row => ({ action: 'redirect', expression: `http.request.full_uri in $${list}`, description: list, enabled: true, action_parameters: { from_list: { name: list, key: 'http.request.full_uri' } } });

/**
 * What to send so that a list is used or not. `set` has to be read right before, and null means that
 * Cloudflare answered 404: only then may the whole set be written, because that replaces every rule.
 */
export function switchRequests(account: string, set: Ruleset | null, list: string, on: boolean): ApiRequest[] {
  const base = `/accounts/${account}/rulesets`;
  const own = rulesFor(set, list);
  // A change replaces the whole rule, so its own condition and name are sent back.
  const change = (rule: Rule): ApiRequest => ({ method: 'PATCH', path: `${base}/${set!.id}/rules/${rule.id}`, body: { ...definition(rule), enabled: on } });
  if (!on) return own.filter(enabled).map(change);
  if (own.some(enabled)) return [];
  if (own.length) return [change(own[0])];
  return [set ? { method: 'POST', path: `${base}/${set.id}/rules`, body: ruleFor(list) } : { method: 'PUT', path: `${base}/phases/${REDIRECTS}/entrypoint`, body: { rules: [ruleFor(list)] } }];
}
