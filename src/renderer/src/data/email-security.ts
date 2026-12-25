/** The lists of Email security that people keep themselves. */
import { isAddress, isDomain, patternProblem } from '../lib/email-security.ts';
import type { Field, Resource, Row } from '../lib/resource.ts';

/** The colon belongs to the name. */
export const EMAIL_SECURITY = 'Cloud Email Security:';
const KIND: Field = { path: 'pattern_type', label: 'Kind', type: 'select', options: [['EMAIL', 'Email address'], ['DOMAIN', 'Domain'], ['IP', 'IP address or range']], value: 'EMAIL' };
const NOTE: Field = { path: 'comments', label: 'Note', optional: true };
const DAY = 86_400_000;
const EXPIRES: Field = { path: 'expires_at', label: 'Valid for', type: 'select', on: 'create', optional: true, value: '', options: [['', 'Always'], ['7', '7 days'], ['30', '30 days'], ['90', '90 days'], ['365', '1 year']], to: ((days: string) => new Date(Date.now() + Number(days) * DAY).toISOString()) as never };
const HAND = { text: 'This entry was made with options that this app does not show. Change it in Cloudflare.', url: 'https://one.dash.cloudflare.com/' };
const plain = (r: Row) => !r.is_regex && r.pattern_type !== 'UNKNOWN';
const note = (r: Row) => [r.is_regex && 'Pattern', r.comments].filter(Boolean).join(', ') || undefined;

/** Checks the sender as it will be after the change. */
const checked = (body: Row, row?: Row) => {
  const now = { ...row, ...body };
  if ('pattern' in body || 'pattern_type' in body) {
    const problem = patternProblem(now.pattern_type, String(now.pattern ?? ''));
    if (problem) throw new Error(problem);
  }
  return body;
};
/** Cloudflare has two switches for this, of which one is on: without the tests for advertising, or without any test. */
const allowBody = (body: Row, row?: Row) => {
  const next = checked(body, row);
  return 'is_trusted_sender' in next || !row ? { ...next, is_trusted_sender: !!next.is_trusted_sender, is_acceptable_sender: !next.is_trusted_sender } : next;
};
const TRUST = 'Cloudflare then tests nothing in mail from this sender, so attacks reach your people as well. Anyone who can send in this name can use that.';
/** Asks when mail without any test gets in more easily: from another sender, or from anybody who only writes this name. */
const trustQuestion = (body: Row, row?: Row) => (body.is_trusted_sender || (row?.is_trusted_sender && body.is_trusted_sender !== false && ('pattern' in body || body.verify_sender === false)) ? TRUST : undefined);

export const allowedSenders: Resource = {
  id: 'allowed', title: 'Allowed senders', noun: 'sender', about: 'Mail from these senders is not held back as spam, bulk mail or spoof. Cloudflare still looks for attacks in it.', path: 'email-security/settings/allow_policies', perPage: 100, key: 'id', name: 'pattern', needs: EMAIL_SECURITY,
  columns: [
    { label: 'Sender', path: 'pattern', as: 'mono', note }, { label: 'Kind', path: 'pattern_type' },
    { label: 'Tested for attacks', path: 'is_trusted_sender', labels: { true: 'No', false: 'Yes' }, note: (r) => (r.is_exempt_recipient ? 'Applies to a recipient, whose mail is not tested at all' : undefined) },
    { label: 'Only if proven', path: 'verify_sender', as: 'yesno' }, { label: 'Expires', path: 'expires_at', as: 'date', expires: true },
  ],
  fields: [
    KIND, { path: 'pattern', label: 'Sender', placeholder: 'news@example.com' },
    { path: 'verify_sender', label: 'Only if the sender is proven', type: 'switch', value: true, hint: 'The mail has to pass SPF, DKIM or DMARC. Others could use this name otherwise.' },
    { path: 'is_trusted_sender', label: 'Do not test for attacks either', type: 'switch', value: false, hint: 'Only for special cases, such as a training with made-up attacks.' },
    EXPIRES, NOTE,
  ],
  create: { fixed: { is_regex: false, is_exempt_recipient: false }, prepare: (body) => allowBody(body), confirm: trustQuestion },
  edit: { method: 'PATCH', prepare: (body, { row }) => allowBody(body, row), when: (r) => plain(r) && !r.is_exempt_recipient, closed: HAND, confirm: trustQuestion },
  remove: { warning: 'New mail from this sender is tested like all other mail, so it can end up in quarantine.' },
};

const blockQuestion = (body: Row, row?: Row) => (('pattern' in body || 'pattern_type' in body) && (body.pattern_type ?? row?.pattern_type) === 'DOMAIN' ? `Nobody in your organization gets mail from ${body.pattern ?? row?.pattern} any more.` : undefined);
export const blockedSenders: Resource = {
  id: 'blocked', title: 'Blocked senders', noun: 'blocked sender', about: 'Cloudflare treats all mail from these senders as malicious.', path: 'email-security/settings/block_senders', perPage: 100, key: 'id', name: 'pattern', needs: EMAIL_SECURITY,
  columns: [{ label: 'Sender', path: 'pattern', as: 'mono', note }, { label: 'Kind', path: 'pattern_type' }, { label: 'Expires', path: 'expires_at', as: 'date', expires: true }, { label: 'Added', path: 'created_at', as: 'date' }],
  fields: [KIND, { path: 'pattern', label: 'Sender', placeholder: 'offers@example.net' }, EXPIRES, NOTE],
  create: { label: 'Block a sender', fixed: { is_regex: false }, prepare: (body) => checked(body), confirm: blockQuestion },
  edit: { method: 'PATCH', prepare: (body, { row }) => checked(body, row), when: plain, closed: HAND, confirm: blockQuestion },
  remove: { warning: 'New mail from this sender can reach your people again, if Cloudflare finds nothing else.', verb: 'Remove' },
};

const domainBody = (body: Row, row?: Row) => {
  const now = { ...row, ...body };
  if ('pattern' in body && !isDomain(body.pattern)) throw new Error('Enter a domain, such as example.com.');
  if (!now.is_similarity && !now.is_recent) throw new Error('Choose at least one test that this domain does not have to pass.');
  return row ? body : { is_similarity: false, is_recent: false, ...body };
};
export const trustedDomains: Resource = {
  id: 'domains', title: 'Trusted domains', noun: 'domain', about: 'Two tests can hit honest domains: that a name looks like yours, and that a domain is new. Domains in this list do not have to pass them.', path: 'email-security/settings/trusted_domains', perPage: 100, key: 'id', name: 'pattern', needs: EMAIL_SECURITY,
  columns: [{ label: 'Domain', path: 'pattern', as: 'mono', note }, { label: 'May look like yours', path: 'is_similarity', as: 'yesno' }, { label: 'May be new', path: 'is_recent', as: 'yesno' }, { label: 'Added', path: 'created_at', as: 'date' }],
  fields: [
    { path: 'pattern', label: 'Domain', placeholder: 'partner.example.com' },
    { path: 'is_similarity', label: 'May look like one of your domains', type: 'switch', value: true, hint: 'Its mail is not marked as spoof because of the name.' },
    { path: 'is_recent', label: 'May be registered recently', type: 'switch', value: false, hint: 'Its mail is not marked as suspicious or malicious because the domain is new.' },
    NOTE,
  ],
  create: { fixed: { is_regex: false }, prepare: (body) => domainBody(body) },
  edit: { method: 'PATCH', prepare: (body, { row }) => domainBody(body, row), when: (r) => !r.is_regex, closed: HAND },
  remove: { warning: 'Mail from this domain has to pass both tests again.' },
};

const nameBody = (body: Row) => {
  if ('email' in body && !isAddress(body.email)) throw new Error('Enter one email address, such as ana@example.com.');
  return body;
};
/** Entries that come from a directory are changed there. */
const byHand = (r: Row) => !r.directory_id && (!r.provenance || r.provenance === 'A1S_INTERNAL');
export const protectedNames: Resource = {
  id: 'names', title: 'Protected names', noun: 'name', about: 'Attackers like to write in the name of a boss. Mail with one of these names from another address is reported.', path: 'email-security/settings/impersonation_registry', perPage: 100, key: 'id', name: 'name', needs: EMAIL_SECURITY,
  columns: [{ label: 'Name', path: 'name', sub: 'comments' }, { label: 'Real address', path: 'email', as: 'mono', note: (r) => (r.is_email_regex ? 'Pattern' : undefined) }, { label: 'Added', path: 'created_at', as: 'date' }],
  fields: [{ path: 'name', label: 'Name', placeholder: 'Ana Example', hint: 'As it is shown in the mail program.' }, { path: 'email', label: 'Real address', placeholder: 'ana@example.com' }, NOTE],
  create: { fixed: { is_email_regex: false }, prepare: nameBody },
  edit: { method: 'PATCH', prepare: nameBody, when: (r) => byHand(r) && !r.is_email_regex, closed: { text: 'This entry comes from a directory or has special options. Change it there or in Cloudflare.', url: 'https://one.dash.cloudflare.com/' } },
  remove: { warning: 'Mail in this name from other addresses is no longer reported for that.', when: byHand },
};

export const emailLists = [allowedSenders, blockedSenders, trustedDomains, protectedNames];
