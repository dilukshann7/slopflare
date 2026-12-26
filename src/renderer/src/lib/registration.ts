/** Domains that are registered with Cloudflare: their state in words, and the people behind them. */
import type { Row } from './resource';

export interface Registration extends Row {
  domain_name: string;
  status: string;
  auto_renew?: boolean;
  locked?: boolean;
  privacy_mode?: string;
  created_at?: string;
  expires_at?: string;
}
export const STATES: Record<string, string> = { active: 'Active', registration_pending: 'Being registered', transfer_pending: 'Being moved', expired: 'Expired', suspended: 'Suspended', redemption_period: 'Can still be saved', pending_delete: 'About to be deleted' };
/** What somebody should know or do. */
export const ADVICE: Record<string, string> = {
  registration_pending: 'The registry has not confirmed the registration yet. This takes a few minutes, and sometimes some days.',
  transfer_pending: 'The domain is on its way to or from another registrar. This can take up to ten days.',
  expired: 'The domain is no longer reachable. Renew it in Cloudflare soon, before somebody else can have it.',
  suspended: 'The registry switched the domain off. Often the contact data was not confirmed. Look for a mail from Cloudflare, and check the data below.',
  redemption_period: 'The domain expired some time ago. It can still be restored in Cloudflare, usually for a higher price.',
  pending_delete: 'The registry deletes this domain. After that, everybody can register it.',
};
export const daysLeft = (r: Registration, now = Date.now()) => (r.expires_at ? Math.floor((Date.parse(r.expires_at) - now) / 86_400_000) : null);
/** The same questions as in the list. */
export const RENEWAL = {
  on: 'Cloudflare charges the default payment method of this account, up to 30 days before the domain expires.',
  off: 'You lose the domain after it expires, unless you renew it in Cloudflare before then.',
};

/* ---------- Contacts ---------- */

export type Role = 'registrant' | 'administrator' | 'technical' | 'billing';
export const ROLES: [Role, string, string][] = [['registrant', 'Owner', 'The domain belongs to this person or company.'], ['administrator', 'Administration', ''], ['technical', 'Technical questions', ''], ['billing', 'Invoices', '']];
export interface Contact {
  email?: string;
  phone?: string;
  fax?: string | null;
  postal_info?: { name?: string; organization?: string | null; address?: { street?: string; city?: string; state?: string; postal_code?: string; country_code?: string } };
}
export type Contacts = Partial<Record<Role, Contact>>;

export interface ContactDraft { name: string; organization: string; email: string; phone: string; street: string; city: string; state: string; postal: string; country: string }
export const contactDraft = (c: Contact = {}): ContactDraft => {
  const p = c.postal_info, a = p?.address;
  return { name: p?.name ?? '', organization: p?.organization ?? '', email: c.email ?? '', phone: c.phone ?? '', street: a?.street ?? '', city: a?.city ?? '', state: a?.state ?? '', postal: a?.postal_code ?? '', country: a?.country_code ?? '' };
};
const trimmed = (d: ContactDraft) => Object.fromEntries(Object.entries(d).map(([k, v]) => [k, v.trim()])) as unknown as ContactDraft;
const NAMES: Record<keyof ContactDraft, string> = { name: 'Name', organization: 'Organization', email: 'Email', phone: 'Phone', street: 'Street', city: 'City', state: 'State or region', postal: 'Postal code', country: 'Country' };

export function contactProblem(d: ContactDraft, before: ContactDraft): string | null {
  const now = trimmed(d);
  // Cloudflare refuses blank texts. Something that was empty before may stay so.
  for (const key of Object.keys(NAMES) as (keyof ContactDraft)[]) if (key !== 'organization' && !now[key] && before[key]) return `${NAMES[key]} is required.`;
  if (now.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(now.email)) return 'This is not an email address.';
  if (now.phone && now.phone !== before.phone && !/^\+\d{1,3}\.\d{4,14}$/.test(now.phone)) return 'Write the phone number with the country code and a dot, such as +1.2025550123.';
  return null;
}
/** Only what was changed, because Cloudflare keeps the rest. Null if nothing was. An emptied organization has to be said. */
export function contactChange(d: ContactDraft, before: ContactDraft): Contact | null {
  const now = trimmed(d), changed = (key: keyof ContactDraft) => now[key] !== before[key];
  const address = Object.fromEntries(([['street', 'street'], ['city', 'city'], ['state', 'state'], ['postal', 'postal_code'], ['country', 'country_code']] as const).filter(([key]) => changed(key) && now[key]).map(([key, name]) => [name, now[key]]));
  const postal = { ...(changed('name') && now.name && { name: now.name }), ...(changed('organization') && { organization: now.organization || null }), ...(Object.keys(address).length && { address }) };
  const out: Contact = { ...(changed('email') && now.email && { email: now.email }), ...(changed('phone') && now.phone && { phone: now.phone }), ...(Object.keys(postal).length && { postal_info: postal }) };
  return Object.keys(out).length ? out : null;
}
/** A new owner has to be approved by mail. */
export const needsApproval = (change: Contact) => change.email !== undefined || change.postal_info?.name !== undefined || change.postal_info?.organization !== undefined;

const plain = (c?: Contact) => JSON.stringify(contactDraft(c));
/** Roles with the same data stand together, so that the same address is not there four times. */
export function together(contacts: Contacts): { roles: Role[]; contact: Contact }[] {
  const out: { roles: Role[]; contact: Contact }[] = [];
  for (const [role] of ROLES) {
    const contact = contacts[role], same = contact && out.find((g) => plain(g.contact) === plain(contact));
    if (same) same.roles.push(role);
    else if (contact) out.push({ roles: [role], contact });
  }
  return out;
}
/** Every role that the domain has gets the change directly, and a part of them is named. */
export const contactsBody = (contacts: Contacts, roles: Role[], change: Contact) => ({ contacts: ROLES.every(([r]) => !contacts[r] || roles.includes(r)) ? change : Object.fromEntries(roles.map((r) => [r, change])) });

/* ---------- A change that is under way ---------- */

export interface Workflow {
  state: 'pending' | 'in_progress' | 'action_required' | 'blocked' | 'succeeded' | 'failed';
  completed?: boolean;
  created_at?: string;
  updated_at?: string;
  error?: { code?: string; message?: string } | null;
  context?: { confirmation_sent_to?: string[]; cor_expires_at?: string; cor_required?: boolean; cor_status?: string };
}
export const isWorking = (w: Workflow | null | undefined) => w?.state === 'pending' || w?.state === 'in_progress';
/** Cloudflare can answer that all is well, with a change in it that has failed already. */
export const failure = (w: Workflow | null | undefined): string | undefined => (w?.state === 'failed' ? `This did not work. ${w.error?.message ?? 'Cloudflare gave no reason.'}` : undefined);
const DAY = 86_400_000;
/** What to say about the last change. Nothing about one that worked, was cancelled, or failed long ago. */
export function aboutChange(w: Workflow | null | undefined, now = Date.now()): { kind: 'wait' | 'approve' | 'failed'; text: string } | null {
  if (!w) return null;
  if (isWorking(w)) return { kind: 'wait', text: 'Cloudflare is saving the new contact data.' };
  if (w.state === 'blocked') return { kind: 'wait', text: 'The registry has not answered yet. The new contact data counts as soon as it does.' };
  if (w.state === 'action_required') {
    const to = w.context?.confirmation_sent_to ?? [];
    return { kind: 'approve', text: `The new contact data has to be approved. Cloudflare sent a mail${to.length ? ` to ${to.join(' and ')}` : ''}. ${to.length > 1 ? 'Both of them have' : 'The link in it has'} to be ${to.length > 1 ? 'opened and approved' : 'opened'}, and until then nothing is changed.` };
  }
  if (w.state === 'failed' && w.error?.code !== 'cor_cancelled' && now - Date.parse(w.updated_at ?? '') < 14 * DAY) return { kind: 'failed', text: `The last change of the contact data did not work. ${w.error?.message ?? ''}`.trim() };
  return null;
}
