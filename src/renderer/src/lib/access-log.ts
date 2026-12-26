/** The log of sign-ins at Access: how it is searched, and what stands in it. */
import type { ApiRequest } from '../../../shared/types';
import type { Filter } from './filters';
import { typeName } from './access-apps';
import { country } from './format';
import type { Row } from './resource';

export interface Attempt extends Row {
  ray_id: string;
  action?: string;
  allowed?: boolean;
  app_uid?: string;
  app_domain?: string;
  app_name?: string;
  connection?: string;
  created_at?: string;
  ip_address?: string;
  user_email?: string;
}
export const LOG_PAGE = 100;

/** What each filter is called at Cloudflare. The operators have names of their own beside it. */
const NAMES: Record<string, string> = { app: 'app_uid', result: 'allowed', country: 'country_code', ray: 'ray_id' };
export function logQuery({ filters, words, person, since, until }: { filters: Filter[]; /** Part of an email address. */ words: string; /** The whole address of the only one who is meant. */ person?: string; since: string; until?: string }, page: number): NonNullable<ApiRequest['query']> {
  const query: NonNullable<ApiRequest['query']> = { direction: 'desc', since, ...(until && { until }), page, per_page: LOG_PAGE };
  if (person || words) Object.assign(query, person ? { email: person, emailOp: 'eq' } : { email: words, emailOp: 'contains' });
  for (const { field, op, value } of filters) {
    if (field === 'kind') query.non_identity = value === 'program';
    else if (NAMES[field]) Object.assign(query, { [NAMES[field]]: value, ...(op === 'not' && { [`${NAMES[field]}Op`]: 'neq' }) });
  }
  return query;
}

/** Only what belongs to this person. The address of somebody else can hold the same letters: joanna@ holds anna@. */
export const ofPerson = (rows: Attempt[], person?: string) => (person ? rows.filter((a) => a.user_email?.toLowerCase() === person.toLowerCase()) : rows);

const EVENTS: Record<string, string> = { login: 'Sign-in', logout: 'Sign-out', sso: 'Already signed in' };
export const eventName = (action?: string) => (action ? EVENTS[action] ?? action.replaceAll('_', ' ') : 'Sign-in');

/** Shown by itself, in another place, or for nobody to read. */
const SHOWN = new Set(['ray_id', 'action', 'allowed', 'app_uid', 'app_domain', 'app_name', 'connection', 'created_at', 'ip_address', 'user_email', 'country', 'country_code', 'temporary_access_duration']);
const TITLES: Record<string, string> = { app_type: 'Kind of application', user_id: 'User ID', user_uid: 'User ID', purpose_justification_response: 'Reason that was given', purpose_justification_prompt: 'Question that was asked', approvers: 'Approved by', isolation_required: 'Isolated browser', idp: 'Login method', service_token_id: 'Service token' };
/** Everything else that Cloudflare says about an attempt. Which fields that are differs between kinds of applications. */
export const moreFacts = (a: Attempt): [string, string][] => Object.entries(a).filter(([k, v]) => !SHOWN.has(k) && v !== null && v !== '' && v !== undefined && !(Array.isArray(v) && !v.length)).map(([k, v]) => [TITLES[k] ?? k.replaceAll('_', ' ').replace(/^./, (c) => c.toUpperCase()), k === 'app_type' ? typeName(String(v)) : typeof v === 'object' ? JSON.stringify(v) : v === true ? 'Yes' : v === false ? 'No' : String(v)]);
export const placeOf = (a: Attempt) => { const code = a.country ?? a.country_code; return code ? country(String(code).toUpperCase()) : undefined; };

export interface Reason { isSuccessfulLogin: number; approvingPolicyId: string; hasWarpEnabled: number; hasGatewayEnabled: number; hasExistingJWT: number; mtlsStatus: string; mtlsCommonName: string; country: string; deviceId: string; serviceTokenId: string }
/** What Cloudflare measured at that moment, which can explain why somebody was refused. */
export function reasons(r: Reason, policyName: (id: string) => string | undefined): [string, string][] {
  return [
    ['Decided by', r.approvingPolicyId ? policyName(r.approvingPolicyId) ?? `Policy ${r.approvingPolicyId}` : r.isSuccessfulLogin ? 'Not known' : 'No policy matched, or one blocked it'],
    ['Cloudflare client on the device', r.hasGatewayEnabled ? 'On, and part of your organization' : r.hasWarpEnabled ? 'On, but not part of your organization' : 'Off or not there'],
    ['Signed in before', r.hasExistingJWT ? 'Yes, the sign-in was still valid' : 'No'],
    ['Client certificate', !r.mtlsStatus || r.mtlsStatus === 'NONE' ? 'None was shown' : /^success$/i.test(r.mtlsStatus) ? `Accepted${r.mtlsCommonName ? `, for ${r.mtlsCommonName}` : ''}` : `Not accepted: ${r.mtlsStatus}`],
    ...(r.country ? [['Country', country(r.country)] as [string, string]] : []),
  ];
}
