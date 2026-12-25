/** Addresses that get no mail from the account. The page "Email sending" shows them with the generic list. */
import { inDays } from '../lib/email.ts';
import { dateTime } from '../lib/format.ts';
import type { Resource, Row } from '../lib/resource.ts';
import { ascii } from '../lib/tunnel.ts';

export const REASONS: [string, string][] = [['manual', 'Added by you'], ['complaint', 'Reported as spam'], ['hard_bounce', 'Address does not work'], ['soft_bounce', 'Did not accept mail'], ['policy', 'Blocked by Cloudflare']];

const SPANS: [string, string][] = [['1', 'In 1 day'], ['7', 'In 7 days'], ['30', 'In 30 days'], ['90', 'In 90 days'], ['365', 'In 1 year']];
export const endOf = (days: string) => (days ? inDays(Number(days)) : null);

/** Whether two entries are about the same address and the same sending domain. Cloudflare keeps only one of them. */
export const sameEntry = (a: Row, b: Row) => a.email.toLowerCase() === b.email.toLowerCase() && ascii(a.scope?.value ?? '') === ascii(b.scope?.value ?? '');

const WARNINGS: Record<string, string> = {
  complaint: 'The owner reported a message from you as spam. Send there again only if they asked you to, because another report hurts the reputation of this account.',
  hard_bounce: 'Mail to this address came back, because it does not exist or its server refuses all mail. If it still does not work, it returns to this list and counts against your reputation.',
};

export const suppressions: Resource = {
  id: 'suppressions', title: 'Suppressions', noun: 'suppression', needs: 'Email Sending',
  about: 'Addresses that get no mail from this account. Cloudflare adds an address when it does not work or when its owner reports a message as spam. You can add others, for example of people who unsubscribed.',
  path: 'email/sending/suppressions', paging: 'cursor', perPage: 1000, key: 'id', name: 'email',
  columns: [
    { label: 'Address', path: 'email', sub: 'note' },
    { label: 'Reason', path: 'reason', labels: Object.fromEntries(REASONS) },
    { label: 'Counts for', path: 'scope.type', labels: { account: 'All sending domains', sending_domain: 'One domain' }, note: (row: Row) => row.scope?.value },
    { label: 'Added', path: 'created_at', as: 'date' },
    { label: 'Ends', path: 'expires_at', as: 'date' },
  ],
  fields: [
    { path: 'email', label: 'Address', on: 'create', placeholder: 'mia@example.net' },
    { path: 'scope.value', label: 'Only for mail from this domain', on: 'create', optional: true, placeholder: 'mail.example.com', hint: 'One of your sending domains. Leave it empty to block the address for all of them.' },
    // The form shows the end that an entry has now as one more choice.
    { path: 'expires_at', label: 'Ends', type: 'select', optional: true, options: [['', 'Never'], ...SPANS], back: (iso: string) => dateTime(iso), to: endOf },
    { path: 'note', label: 'Note', type: 'area', optional: true, placeholder: 'Unsubscribed by phone', hint: 'For your own records. At most 1,000 characters.' },
  ],
  create: {
    label: 'Add suppression', note: 'From now on, this address gets no mail from this account.',
    prepare: ({ scope, ...body }) => ({ ...body, ...(scope?.value ? { scope: { type: 'sending_domain', value: scope.value } } : {}) }),
  },
  // An empty time means "for good". Cloudflare understands only null for that.
  edit: {
    method: 'PATCH',
    prepare: (body) => ('expires_at' in body ? { ...body, expires_at: body.expires_at || null } : body),
    when: (row) => !row.read_only,
    closed: { text: 'Cloudflare manages this entry, so it cannot be changed or removed here.' },
  },
  remove: { verb: 'Remove', when: (row) => !row.read_only, warning: (row) => WARNINGS[row.reason as string] ?? 'This address can get mail from your account again.' },
};
