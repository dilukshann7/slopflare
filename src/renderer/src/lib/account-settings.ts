/** The settings of an account and of the person who uses it. */
import { emailProblem, type Member } from './members';

export interface AccountDetails {
  id: string;
  name: string;
  type?: string;
  created_on?: string;
  settings?: { abuse_contact_email?: string | null; enforce_twofactor?: boolean } & Record<string, unknown>;
  managed_by?: { parent_org_id?: string; parent_org_name?: string };
}
export interface AccountChange { name?: string; abuse_contact_email?: string; enforce_twofactor?: boolean }

/** Cloudflare counts bytes, and most letters outside of English take more than one. */
export const LONGEST_NAME = 65;
export function accountNameProblem(name: string): string | null {
  const text = name.trim();
  if (!text) return 'Enter a name.';
  const bytes = new TextEncoder().encode(text).length;
  return bytes > LONGEST_NAME ? `This name is too long for Cloudflare. Leave out about ${bytes - LONGEST_NAME} ${bytes - LONGEST_NAME === 1 ? 'letter' : 'letters'}.` : null;
}
export const contactProblem = (email: string) => (email.trim() ? emailProblem(email.trim()) : null);

/** The value that a change replaces. */
const valueOf = (a: AccountDetails, key: keyof AccountChange) => (key === 'name' ? a.name : key === 'enforce_twofactor' ? !!a.settings?.enforce_twofactor : (a.settings?.abuse_contact_email ?? ''));
const KEYS: (keyof AccountChange)[] = ['name', 'abuse_contact_email', 'enforce_twofactor'];
/** Whether what is being changed is still as the person saw it. */
export const changedMeanwhile = (seen: AccountDetails, now: AccountDetails, change: AccountChange) => KEYS.some((k) => change[k] !== undefined && valueOf(seen, k) !== valueOf(now, k));

/** The whole account as Cloudflare wants it, because it replaces the settings. */
export function accountBody(now: AccountDetails, { name, ...settings }: AccountChange) {
  const all = Object.fromEntries(Object.entries({ ...now.settings, ...settings }).filter(([, v]) => v !== null && v !== undefined));
  return { id: now.id, name: name?.trim() ?? now.name, type: now.type ?? 'standard', settings: all };
}
/** Whether Cloudflare saved what was asked. An answer that leaves the settings out says nothing. */
export const accountSaved = (saved: AccountDetails | null | undefined, change: AccountChange) => !saved || KEYS.every((k) => change[k] === undefined || (k !== 'name' && !saved.settings) || valueOf(saved, k) === (k === 'name' ? change.name!.trim() : change[k]));

/** Members who could be locked out when two-factor sign-in is required. People who have not joined yet are asked when they do. */
export const withoutSecondFactor = (members: Member[]) => members.filter((m) => m.status !== 'pending' && m.user?.two_factor_authentication_enabled === false);

/* ---------- The person ---------- */

export interface User { id?: string; email?: string; first_name?: string | null; last_name?: string | null; telephone?: string | null; country?: string | null; zipcode?: string | null; two_factor_authentication_enabled?: boolean }
export type Profile = Record<'first_name' | 'last_name' | 'telephone' | 'country' | 'zipcode', string>;
export const profileOf = (u: User): Profile => ({ first_name: u.first_name ?? '', last_name: u.last_name ?? '', telephone: u.telephone ?? '', country: u.country ?? '', zipcode: u.zipcode ?? '' });
export const LIMITS: Record<keyof Profile, number> = { first_name: 60, last_name: 60, telephone: 20, country: 30, zipcode: 20 };
/** Only what was changed. Cloudflare takes null for something that was emptied. */
export function profileBody(form: Profile, old: Profile): Partial<Record<keyof Profile, string | null>> | null {
  const changed = (Object.keys(LIMITS) as (keyof Profile)[]).filter((k) => form[k].trim() !== old[k]);
  return changed.length ? Object.fromEntries(changed.map((k) => [k, form[k].trim() || null])) : null;
}

export interface Membership { id: string; status?: string; account?: { id: string; name: string }; roles?: string[] | null }
/** Open invitations first, then the accounts by name. An invitation that was turned down is over. */
export const sortMemberships = (list: Membership[]) => list.filter((m) => m.status !== 'rejected').sort((a, b) => Number(b.status === 'pending') - Number(a.status === 'pending') || (a.account?.name ?? '').localeCompare(b.account?.name ?? ''));

/* ---------- Invitations to this account ---------- */

/** One request for each person, so a long list would run into Cloudflare's limits. */
export const MOST_INVITED = 25;
export const emailsIn = (text: string) => [...new Map(text.split(/[\s,;]+/).filter(Boolean).map((e) => [e.toLowerCase(), e])).values()];
export function emailsProblem(text: string): string | null {
  const emails = emailsIn(text), wrong = emails.find((e) => emailProblem(e));
  if (!emails.length) return 'Enter at least one email address.';
  if (wrong) return `“${wrong}” is not an email address that Cloudflare takes.`;
  return emails.length > MOST_INVITED ? `Invite ${MOST_INVITED} people at most at once.` : null;
}
