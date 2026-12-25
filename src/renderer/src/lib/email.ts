/** Rules and words for sending email and for the records that prove who sent a message. No requests in here. */
import type { Filter, FilterField, FilterOp } from './filters.ts';
import { num } from './format.ts';
import { ascii } from './tunnel.ts';

const DAY = 86_400_000;
const ADDRESS = /^[^\s@,;:<>"]+@[^\s@,;:<>"]+\.[^\s@,;:<>"]+$/;
/** Words with an @. What cannot be in an address, such as the colon of "mailto:", ends a word. An apostrophe can be in it, but only before the @. */
const FOUND = /[^\s,;:<>"()[\]\\]+@[\p{L}\p{M}\p{N}-]+(?:\.[\p{L}\p{M}\p{N}-]+)+(?![\p{L}\p{M}\p{N}_@-])/gu;
/** Without the quote or bracket that opens before the address, as in 'mia@example.net' or email='mia@example.net'. */
const unwrap = (text: string) => text.replace(/^(?:.*=)?[^\p{L}\p{M}\p{N}_]*['‘’“”„«»`{]+/u, '');
/** Signs that show that more than the address was read. The apostrophe in o'brien@example.com follows a letter. */
const ODD = /[‘’“”„«»`{}]|(?<![\p{L}\p{M}\p{N}])'/u;

export const isAddress = (text: string) => ADDRESS.test(text.trim());
export const domainOf = (address: string) => address.slice(address.lastIndexOf('@') + 1).toLowerCase();

/** The addresses in a list, a CSV file or lines such as "Mia <mia@example.net>", each once, and the lines without any. */
export function readAddresses(text: string): { found: string[]; without: string[] } {
  const found = new Set<string>(), without: string[] = [];
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const here = (line.match(FOUND) ?? []).map(unwrap);
    for (const address of here) if (isAddress(address) && !ODD.test(address)) found.add(address.toLowerCase()); else without.push(address);
    if (!here.length) without.push(line.trim());
  }
  return { found: [...found], without };
}

export const chunks = <T>(list: T[], size: number): T[][] => Array.from({ length: Math.ceil(list.length / size) }, (_, i) => list.slice(i * size, (i + 1) * size));

/** The days before and including today, oldest first, as the analytics API writes them. */
export const lastDays = (count: number, now = Date.now()) => Array.from({ length: count }, (_, i) => new Date(now - (count - 1 - i) * DAY).toISOString().slice(0, 10));
/** When something ends that starts now and lasts this many days. */
export const inDays = (days: number, now = Date.now()) => new Date(now + days * DAY).toISOString();

/* ---------- Limits and reputation ---------- */

export interface Limits {
  quota: { unit: string; value: number } | null;
  recipient_mode: string;
  usage: { over_quota: boolean; resets_at: string | null; sent: number } | null;
}

interface Threshold { warning_at: number; at_risk_at: number; minimum_denominator: number }
export interface Reputation {
  status: string;
  status_since: string | null;
  evaluated_at: string | null;
  grace_started_at: string | null;
  active_policy: { complaint: Threshold; customer_bounce: Threshold; spam_rejection: Threshold; suspension_after_hours: number };
}

export const REPUTATION: Record<string, { label: string; badge: string; text: string }> = {
  healthy: { label: 'Healthy', badge: 'healthy', text: 'Few messages bounce or are reported as spam.' },
  warning: { label: 'Warning', badge: 'warning', text: 'More messages than usual bounce or are reported as spam. Send only to people who asked for it, and remove addresses that no longer work.' },
  at_risk: { label: 'At risk', badge: 'critical', text: 'Too many messages bounce or are reported as spam. If this goes on, Cloudflare stops all sending from this account.' },
  suspended: { label: 'Suspended', badge: 'suspended', text: 'Cloudflare stopped all sending from this account, because too many messages bounced or were reported as spam. Contact Cloudflare support to send again.' },
};

/** When Cloudflare suspends sending if nothing gets better, or null while there is no such date. */
export function suspendsAt({ status, grace_started_at, active_policy }: Reputation): string | null {
  if (status !== 'at_risk' || !grace_started_at || !active_policy?.suspension_after_hours) return null;
  return new Date(Date.parse(grace_started_at) + active_policy.suspension_after_hours * 3_600_000).toISOString();
}

/* ---------- Sending ---------- */

/** Refusals that no permission changes. Cloudflare answers with a code word, so the app says what to do. */
const SEND_ERRORS: Record<number, string> = {
  10205: 'This address is on the list of suppressions, so nothing was sent. Remove it there first, if its owner wants mail from you.',
  10105: 'This account cannot send email yet. Open Email sending in the Cloudflare dashboard to turn it on.',
  10203: 'Sending is turned off for this account. Open Email sending in the Cloudflare dashboard to see why.',
  10204: 'This domain is not set up for sending. Open the domain in this app and check its records under Email, Sending.',
  10206: 'Cloudflare is still setting up this domain. Try again in a few minutes.',
  10207: 'Cloudflare suspended sending for this account, because too many messages bounced or were reported as spam.',
  10208: 'Your plan sends only to your own confirmed inboxes. Choose one of them, or move to the Workers Paid plan in the Cloudflare dashboard.',
  10004: 'You reached the sending limit, so nothing was sent. Try again later.',
};
export const sendProblem = (errors: { code?: number }[]) => errors.map((e) => SEND_ERRORS[e.code ?? 0]).find(Boolean);

export interface SendResult {
  message_id?: string;
  delivered?: string[];
  queued?: string[];
  permanent_bounces?: string[];
  suppressed_recipients?: string[];
}

/** What happened to a test message to one address. */
export function outcome(result: SendResult, to: string): { good: boolean; text: string } {
  const has = (list?: string[]) => !!list?.some((a) => a.toLowerCase() === to.toLowerCase());
  if (has(result.suppressed_recipients)) return { good: false, text: `${to} is on the list of suppressions, so it got no message.` };
  if (has(result.permanent_bounces)) return { good: false, text: `The mail server of ${domainOf(to)} refused the message to ${to}. Check the address.` };
  if (has(result.delivered)) return { good: true, text: `The mail server of ${domainOf(to)} accepted the message to ${to}. If it is not in the inbox, look in the spam folder.` };
  return { good: true, text: `The message to ${to} is on its way. Cloudflare tries again for a while if the other mail server does not answer.` };
}

/** Names of domains that a message can come from. A name with * stands for others and is no address itself. */
export const canSendFrom = (domains: { name: string; enabled: boolean }[]) => domains.filter((d) => d.enabled && !d.name.includes('*')).map((d) => d.name);

/* ---------- What happened to messages ---------- */

export interface MailEvent {
  datetime: string;
  from: string;
  to: string;
  subject: string;
  status: string;
  eventType: string;
  sendingDomain: string;
  messageId: string;
  sessionId: string;
  errorCause: string;
  errorDetail: string;
  dkim: string;
  spf: string;
  dmarc: string;
}
export interface Mail extends Omit<MailEvent, 'eventType' | 'sessionId'> {
  key: string;
  /** Oldest first. */
  events: MailEvent[];
}

const inWords = (code: string) => { const text = code.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[-_.]/g, ' ').toLowerCase().trim(); return text.charAt(0).toUpperCase() + text.slice(1); };
const MAIL_STATUS: Record<string, [badge: string, label: string]> = {
  delivered: ['success', 'Delivered'],
  deliveryfailed: ['failed', 'Not delivered'],
  spamrejection: ['failed', 'Stopped as spam'],
  rejected: ['failed', 'Suppressed'],
  failed: ['failed', 'Could not be sent'],
};
/** Colour and words for the state of a message. States that Cloudflare does not document are shown as it writes them. */
export const mailStatus = (status: string): [badge: string, label: string] => MAIL_STATUS[status.toLowerCase()] ?? ['pending', inWords(status) || 'Unknown'];

/** One entry for every message and recipient, newest first, because Cloudflare reports each attempt on its own. */
export function groupMail(events: MailEvent[]): Mail[] {
  const groups = new Map<string, MailEvent[]>();
  for (const e of [...events].sort((a, b) => Date.parse(a.datetime) - Date.parse(b.datetime))) {
    const key = `${e.messageId || e.sessionId} ${e.to}`;
    groups.set(key, [...(groups.get(key) ?? []), e]);
  }
  return [...groups].map(([key, list]) => ({ ...list.at(-1)!, key, events: list })).sort((a, b) => Date.parse(b.datetime) - Date.parse(a.datetime));
}

/** What can be looked for among all messages. Cloudflare looks, so it finds also those that are not in the list yet. */
export const mailFields = (domains: string[]): FilterField[] => [
  { id: 'status', label: 'State', ops: ['is', 'not'], options: Object.entries({ delivered: 'Delivered', deliveryFailed: 'Not delivered', spamRejection: 'Stopped as spam', rejected: 'Suppressed', failed: 'Could not be sent' }) },
  { id: 'to', label: 'Recipient', ops: ['is', 'has'], placeholder: 'mia@example.net' },
  { id: 'from', label: 'Sender', ops: ['is', 'has'], placeholder: 'hello@mail.example.com' },
  { id: 'subject', label: 'Subject', ops: ['has', 'is'] },
  { id: 'sendingDomain', label: 'Sending domain', ...(domains.length ? { options: domains.map((d): [string, string] => [d, d]) } : { placeholder: 'mail.example.com' }) },
];
const ENDING: Partial<Record<FilterOp, string>> = { is: '', not: '_neq', has: '_like' };
/** Filters as a part of a GraphQL query. What somebody typed travels as a variable. */
export function mailFilter(filters: Filter[]): { declare: string; text: string; variables: Record<string, string> } {
  const known = filters.filter(({ field, op }) => ENDING[op] !== undefined && mailFields([]).some((f) => f.id === field));
  return {
    declare: known.map((_, i) => `, $f${i}: string!`).join(''),
    text: known.length ? `, AND: [${known.map(({ field, op }, i) => `{ ${field}${ENDING[op]}: $f${i} }`).join(', ')}]` : '',
    variables: Object.fromEntries(known.map(({ op, value }, i) => [`f${i}`, op === 'has' ? `%${value.replace(/[\\%_]/g, '\\$&')}%` : value])),
  };
}
const eventId = (e: MailEvent) => [e.datetime, e.sessionId, e.messageId, e.to, e.status].join(' ');
/** The events of all loaded pages. Each page starts at the moment at which the one before it ended, so some are in both. */
export const joinEvents = (pages: MailEvent[][]): MailEvent[] => [...new Map(pages.flat().map((e) => [eventId(e), e])).values()];
/** Where the next page ends, or undefined if there is none. */
export const olderThan = (page: MailEvent[], size: number): string | undefined => (page.length < size || page[0].datetime === page.at(-1)!.datetime ? undefined : page.at(-1)!.datetime);

/** An ID with and without its angle brackets, as people copy it either way. */
export const idForms = (text: string): string[] => { const bare = text.trim().replace(/^<|>$/g, ''); return bare ? [bare, `<${bare}>`] : []; };

export interface CountRow { count: number; dimensions: { date: string; status: string } }
export interface Sent { days: string[]; delivered: number[]; failed: number[]; spam: number[]; other: number[]; totals: { delivered: number; failed: number; spam: number; other: number } }

/** Messages for every day by what happened to them. A day without mail has no row, and counts as zero. */
export function sentByDay(rows: CountRow[], days: string[]): Sent {
  const kind = (status: string) => ({ delivered: 'delivered', deliveryfailed: 'failed', spamrejection: 'spam' } as const)[status.toLowerCase()] ?? 'other';
  const empty = () => days.map(() => 0);
  const out = { days, delivered: empty(), failed: empty(), spam: empty(), other: empty() };
  for (const { count, dimensions } of rows) {
    const at = days.indexOf(dimensions.date);
    if (at >= 0) out[kind(dimensions.status)][at] += count;
  }
  const sum = (list: number[]) => list.reduce((a, b) => a + b, 0);
  return { ...out, totals: { delivered: sum(out.delivered), failed: sum(out.failed), spam: sum(out.spam), other: sum(out.other) } };
}

/* ---------- DNS records ---------- */

/** The text of a TXT record. DNS stores it as quoted pieces of up to 255 characters. */
export function unquote(content: string): string {
  const pieces = content.trim().match(/"(?:[^"\\]|\\.)*"/g);
  return pieces ? pieces.map((p) => p.slice(1, -1).replace(/\\(.)/g, '$1')).join('') : content.trim();
}
export const quote = (text: string) => (text.match(/.{1,255}/gs) ?? ['']).map((p) => `"${p.replace(/([\\"])/g, '\\$1')}"`).join(' ');

export interface NeededRecord { type?: string; name?: string; content?: string; priority?: number }
export type Presence = 'there' | 'missing' | 'different' | 'several';

/** Cloudflare names a domain in its own letters, but its DNS records in ASCII: münchen.de has records at xn--mnchen-3ya.de. */
const plainName = (name = '') => ascii(name);
const plainText = (r: NeededRecord) => (r.type === 'TXT' ? unquote(r.content ?? '').replace(/\s+/g, ' ') : plainName(r.content));
/** What a TXT record is for. Two of the same kind on one name do not work. */
const kindOf = (r: NeededRecord) => (r.type === 'TXT' ? /^v=(spf1|dmarc1|dkim1)\b/i.exec(plainText(r))?.[1].toLowerCase() : undefined);

/** Whether a record that Cloudflare asks for is in the DNS of the domain. */
export function presence(needed: NeededRecord, have: NeededRecord[]): Presence {
  const here = have.filter((r) => plainName(r.name) === plainName(needed.name)), same = here.filter((r) => r.type === needed.type);
  const kind = kindOf(needed), own = same.filter((r) => kindOf(r) === kind);
  if (kind && own.length > 1) return 'several';
  if (same.some((r) => plainText(r) === plainText(needed))) return 'there';
  // Any DMARC record will do, also one that a CNAME leads to: Cloudflare leaves the one that is there.
  if (kind === 'dmarc1' && (own.length || here.some((r) => r.type === 'CNAME'))) return 'there';
  return kind && own.length ? 'different' : 'missing';
}

/** The full name of a new sending domain in ASCII, from its first part or the whole name. */
export function sendingName(text: string, zone: string): string {
  // Only the letters are translated. A name that cannot be one stays as it was typed, so that it is refused.
  const own = ascii(zone), part = /[\s/?#@:\\]/.test(text.trim()) ? text.trim() : ascii(text);
  return !part || part === own ? own : part.endsWith(`.${own}`) ? part : `${part}.${own}`;
}

/** Something that Cloudflare found when it compared the DNS with what sending needs. */
export interface DnsIssue { code: string; conflicting_subdomain?: string; existing?: NeededRecord | null; missing?: NeededRecord | null; multiple?: NeededRecord[] | null }

/** All records that are needed, with those that only the check of the DNS names, such as the one for DMARC. */
export const withMissing = (needed: NeededRecord[], issues?: DnsIssue[] | null): NeededRecord[] => [...needed, ...(issues ?? []).flatMap((i) => (i.missing && presence(i.missing, needed) === 'missing' ? [i.missing] : []))];

/**
 * The DMARC record that Cloudflare would add, or undefined if it would add none. Without an answer
 * about the DNS (`issues` is undefined) it is the one that Cloudflare documents, unless `have` has one.
 * If the app could not read the DNS (`have` is undefined), only the answer counts.
 */
export function dmarcToAdd(domain: string, needed: NeededRecord[], have: NeededRecord[] | undefined, issues?: DnsIssue[] | null): NeededRecord | undefined {
  const told = issues?.find((i) => i.code === 'dmarc.missing');
  if (issues && !told && !have) return undefined;
  const usual = { type: 'TXT', name: `_dmarc.${ascii(domain).replace(/^\*\./, '')}`, content: '"v=DMARC1; p=reject;"' };
  const record = told?.missing ?? needed.find((r) => kindOf(r) === 'dmarc1') ?? (told || !issues ? usual : undefined);
  // Next to a CNAME there can be no other record.
  const there = record && presence(record, (have ?? []).filter((r) => !told || r.type === 'CNAME')) !== 'missing';
  return there ? undefined : record;
}

const ISSUES: Record<string, string> = {
  'mx.foreign': 'Another mail server uses the same name. Delete its MX records.',
  'spf.foreign': 'The SPF record has another value than the one that is needed.',
  'spf.multiple': 'There is more than one SPF record, so mail servers count SPF as failed. Keep the one that is needed and delete the others.',
  'dkim.conflict': 'There is more than one DKIM key at the same name, so mail servers may not accept the signature. Keep the one that is needed and delete the others.',
  'dmarc.multiple': 'There is more than one DMARC record, so mail servers ignore all of them. Keep one and delete the others.',
  'dmarc.incompatible': 'The DMARC record does not allow a sending domain with *. It has to be valid, and it must not contain adkim=s or aspf=s.',
  'domainkey.delegated': 'NS records hand the names of the DKIM keys to other nameservers, so nobody finds the key of Cloudflare. Delete these NS records.',
};
/** Cloudflare refuses to add records while one of these is there. */
const BY_HAND = new Set(['mx.foreign', 'spf.multiple', 'dkim.conflict', 'dmarc.multiple', 'domainkey.delegated', 'dmarc.incompatible', 'sending_subdomain.conflict']);

export interface DnsProblem { code: string; text: string; /** Those that are in the way. */ records: NeededRecord[]; byHand: boolean }

/** What is in the way of the records for sending, each kind once. Records that are only missing are not named, because the list of records shows them. */
export function dnsProblems(issues?: DnsIssue[] | null): DnsProblem[] {
  const out = new Map<string, DnsProblem>();
  for (const { code, existing, multiple, conflicting_subdomain: other } of issues ?? []) {
    if (code.endsWith('.missing')) continue;
    const text = code === 'sending_subdomain.conflict' ? `${other || 'Another sending domain'} sends for some of the same names, but signs the mail in another way. Remove one of the two sending domains.` : ISSUES[code] ?? `Cloudflare reports a problem: ${inWords(code)}.`;
    const entry = out.get(code) ?? { code, text, records: [], byHand: BY_HAND.has(code) };
    entry.records.push(...(multiple?.length ? multiple : existing ? [existing] : []));
    out.set(code, entry);
  }
  return [...out.values()];
}

/* ---------- DMARC ---------- */

export type Policy = 'none' | 'quarantine' | 'reject';
/** The record to start with. It changes nothing for any message. */
export const WATCH_ONLY = '"v=DMARC1; p=none;"';

export interface Dmarc {
  valid: boolean;
  policy?: Policy;
  /** For names below the domain, if it is another one. */
  below?: Policy;
  /** Share of the mail that the policy is meant for. */
  share: number;
  reports: string[];
}

const POLICY = new Set(['none', 'quarantine', 'reject']);
const asPolicy = (text?: string) => { const p = text?.toLowerCase(); return p && POLICY.has(p) ? (p as Policy) : undefined; };

export function readDmarc(content: string): Dmarc {
  const text = unquote(content);
  const tags = Object.fromEntries(text.split(';').map((t) => t.split('=')).filter((t) => t.length > 1).map(([k, ...v]) => [k.trim().toLowerCase(), v.join('=').trim()]));
  const share = Number(tags.pct ?? 100);
  return {
    valid: /^v\s*=\s*DMARC1\s*(;|$)/i.test(text) && !!asPolicy(tags.p),
    policy: asPolicy(tags.p),
    below: asPolicy(tags.sp),
    share: Number.isFinite(share) ? share : 100,
    reports: (tags.rua ?? '').split(',').map((a) => a.trim().replace(/^mailto:/i, '').replace(/!\d+[kmgt]?$/i, '')).filter(Boolean),
  };
}

/** The same record with another policy. Everything else in it stays as it is. */
export function withPolicy(content: string, policy: Policy): string {
  const text = unquote(content);
  if (!/^v\s*=\s*DMARC1\s*;/i.test(text) || !/;\s*p\s*=\s*[^;]*/i.test(text)) throw new Error('This record is not written as DMARC asks, so the app cannot change it. Edit it in DNS.');
  return quote(text.replace(/(;\s*p\s*=\s*)[^;]*/i, `$1${policy}`));
}

export const POLICIES: { id: Policy; title: string; text: string; /** What to do after a while. */ next?: string; before: string }[] = [
  { id: 'none', title: 'Only watch', text: 'Other mail servers deliver the message anyway and tell you about it in their reports. No mail is lost, but your name is not protected.', next: 'When the reports show that all of your own mail passes, change to “Move to spam”.', before: 'Anybody can send mail in the name of this domain again, and other mail servers deliver it.' },
  { id: 'quarantine', title: 'Move to spam', text: 'Messages that fail the check land in the spam folder, where their recipients can still find them.', next: 'When none of your own mail has failed for a few weeks, change to “Refuse”.', before: 'Your own mail lands in the spam folder too if it does not pass: newsletters, invoices, contact forms and every other service that sends as this domain.' },
  { id: 'reject', title: 'Refuse', text: 'Messages that fail the check are not delivered at all. This protects your name best.', before: 'Your own mail is lost too if it does not pass: newsletters, invoices, contact forms and every other service that sends as this domain. Nobody receives it, not even in the spam folder.' },
];
export const policyOf = (id?: Policy) => POLICIES.find((p) => p.id === id);
/** Says that the policy of the domain itself counts for its subdomains too, unless the record names another one for them. */
export const alsoBelow = ({ name, content }: NeededRecord, domain: string) => (plainName(name) !== plainName(`_dmarc.${domain}`) || readDmarc(content ?? '').below ? undefined : `This also counts for every name below ${domain} that has no DMARC record of its own, such as news.${domain}.`);
/** Whether a change of policy can make mail disappear that arrives now. */
export const isStricter = (from: Policy | undefined, to: Policy) => POLICIES.findIndex((p) => p.id === to) > POLICIES.findIndex((p) => p.id === (from ?? 'none'));

/** What stands in the way of reports, by the state that Cloudflare names. */
export const REPORT_PROBLEMS: Record<string, string> = {
  'missing-dmarc-report': 'There is no DMARC record, so nobody sends reports. Add one first.',
  'multiple-dmarc-reports': 'There is more than one DMARC record. Mail servers then ignore all of them. Delete the wrong ones in DNS.',
  'missing-dmarc-rua': 'The DMARC record does not name the address of Cloudflare, so the reports do not arrive here. Turn the reports off and on again.',
  'cname-on-dmarc-record': 'The DMARC record is a CNAME, but there is no DMARC record at its target. Correct the CNAME in DNS.',
  'unauthorized-reporting-domain': 'The DMARC record sends reports to an address at a domain that has not allowed it. Remove that address, or ask its owner to allow it.',
};
export const reportProblem = (status?: string) => status && (REPORT_PROBLEMS[status] ?? `Cloudflare reports a problem: ${inWords(status)}.`);

/** What the reports say about a stricter policy. `on` is undefined if the app could not read whether there are any. */
export function reportsSay(on: boolean | undefined, { data, error }: { data?: MailSource[]; error?: unknown }): string {
  if (on === undefined) return 'The app cannot read the reports, so it cannot tell whether your own mail passes. Look at them in the Cloudflare dashboard first.';
  if (!on) return 'The reports are off, so you cannot see whether your own mail passes. Turn them on first and wait for a few weeks.';
  if (!data) return error ? 'The app could not read the reports, so it cannot tell whether your own mail passes.' : 'Checking the reports';
  const total = data.reduce((n, s) => n + s.total, 0), failed = total - data.reduce((n, s) => n + s.dmarc, 0);
  if (!total) return 'No report has arrived yet, so you cannot see whether your own mail passes. Wait for a few weeks.';
  return `In the last 30 days, ${num(failed)} of ${num(total)} messages did not pass.${failed ? ' Look at “Who sends as this domain” to find out which of them are yours.' : ''}`;
}

export interface AuthRecord { id: string; type?: string; name?: string; content?: string; /** What a CNAME leads to. Empty: nothing useful. Not there: nobody looked. */ resolved?: string[] | null }
export type AuthKind = 'dmarc' | 'spf' | 'dkim';
export type AuthRecords = Partial<Record<`${'' | 'cname_'}${AuthKind}_records`, AuthRecord[] | null>> & { resolved_dmarc_records?: { content?: string }[] | null };

const isSpf = (content = '') => /^v=spf1(\s|$)/i.test(unquote(content));
/** The records that count for mail from the domain itself, and in `below` those of its subdomains. */
export function recordsFor(records: AuthRecords | undefined, kind: AuthKind, domain: string) {
  const at = plainName(kind === 'dmarc' ? `_dmarc.${domain}` : domain);
  const here = (r: AuthRecord) => kind === 'dkim' || plainName(r.name) === at;
  const all = records?.[`${kind}_records`] ?? [], own = all.filter(here);
  const aliases = (records?.[`cname_${kind}_records`] ?? []).filter(here);
  // A CNAME of the domain itself mostly leads to a website and has nothing to do with mail.
  return { own, aliases: kind === 'spf' ? aliases.filter((r) => !own.length && r.resolved?.some(isSpf)) : aliases, below: all.filter((r) => !here(r)) };
}

/**
 * The DMARC record of a domain that has none in its DNS at Cloudflare, for example at another DNS provider.
 * Cloudflare looks it up itself, and names a state only if something is wrong. Undefined: it found none, or nobody asked.
 */
export function dmarcElsewhere({ enabled, status, records }: { enabled?: boolean; status?: string; records?: AuthRecords }, domain: string): { content?: string; several?: boolean } | undefined {
  const { own, aliases } = recordsFor(records, 'dmarc', domain);
  if (enabled === undefined || own.length || aliases.length || status === 'missing-dmarc-report' || status === 'cname-on-dmarc-record') return undefined;
  return { content: records?.resolved_dmarc_records?.[0]?.content, several: status === 'multiple-dmarc-reports' };
}

/** The same groups as Cloudflare makes, from the plain list of DNS records. */
export function groupRecords(records: AuthRecord[]): AuthRecords {
  const pick = (type: string, test: (r: AuthRecord) => boolean) => records.filter((r) => r.type === type && test(r));
  const dmarc = (r: AuthRecord) => /^_dmarc\./i.test(r.name ?? ''), dkim = (r: AuthRecord) => /\._domainkey\./i.test(r.name ?? '');
  return { dmarc_records: pick('TXT', dmarc), cname_dmarc_records: pick('CNAME', dmarc), spf_records: pick('TXT', (r) => isSpf(r.content)), dkim_records: pick('TXT', dkim), cname_dkim_records: pick('CNAME', dkim) };
}

export interface SourceRow {
  sum: { totalMatchingMessages: number; dmarc: number; spfPass: number; dkimPass: number };
  uniq?: { ipCount: number };
  dimensions: { sourceOrgName?: string; date?: string };
}
export interface MailSource { name: string; total: number; dmarc: number; spf: number; dkim: number; ips: number }

/** Who sent mail as the domain, the largest first. */
export function sources(rows: SourceRow[]): MailSource[] {
  const all = new Map<string, MailSource>();
  for (const { sum, uniq, dimensions } of rows) {
    const name = dimensions.sourceOrgName?.trim() || 'Unknown sender';
    const s = all.get(name) ?? { name, total: 0, dmarc: 0, spf: 0, dkim: 0, ips: 0 };
    all.set(name, { name, total: s.total + sum.totalMatchingMessages, dmarc: s.dmarc + sum.dmarc, spf: s.spf + sum.spfPass, dkim: s.dkim + sum.dkimPass, ips: s.ips + (uniq?.ipCount ?? 0) });
  }
  return [...all.values()].sort((a, b) => b.total - a.total);
}

/** Messages for every day up to the last one with reports, because these arrive a day or more later. */
export function checkedByDay(rows: SourceRow[], all: string[]): { days: string[]; passed: number[]; failed: number[] } {
  const last = Math.max(...rows.map((r) => all.indexOf(r.dimensions.date ?? '')), 0), days = all.slice(0, last + 1);
  const passed = days.map(() => 0), failed = days.map(() => 0);
  for (const { sum, dimensions } of rows) {
    const at = days.indexOf(dimensions.date ?? '');
    if (at < 0) continue;
    passed[at] += sum.dmarc;
    failed[at] += Math.max(0, sum.totalMatchingMessages - sum.dmarc);
  }
  return { days, passed, failed };
}

/* ---------- SPF ---------- */

/** Mail servers stop after this many lookups and then count SPF as failed. */
export const MAX_LOOKUPS = 10;

export interface SpfPart { type: string; value?: string; result?: string; lookup_count?: number; nested?: Spf | null }
export interface Spf { domain?: string; record?: string; total_lookups?: number; components?: SpfPart[]; errors?: { code: string; domain?: string; message?: string; details?: string }[] }
export interface Finding { level: 'good' | 'warn' | 'bad'; text: string }

const SPF_ERRORS: Record<string, (domain: string) => string> = {
  lookup_failed: (d) => `The record of ${d} could not be read, so its servers may not count as allowed. Check the name.`,
  spf_not_found: (d) => `${d} is named in the record but has no SPF record itself. Remove it, or correct the name.`,
  invalid_spf: (d) => `The SPF record of ${d} is not written correctly, so mail servers may ignore all of it.`,
  invalid_domain: (d) => `${d} is not a valid name. Correct it in the record.`,
  loop_detected: (d) => `The record leads back to itself at ${d}. Remove that part.`,
  invalid_mechanism: (d) => `A part of the record of ${d} is not known to mail servers. Correct or remove it.`,
  resource_limit_exceeded: (d) => `The record of ${d} is too large to be checked completely.`,
  max_lookups: () => `The record needs more than ${MAX_LOOKUPS} lookups. Mail servers stop there and count SPF as failed. Remove services that you no longer use.`,
};
const up = (text = '') => text.toUpperCase();
const low = (text = '') => text.toLowerCase().replace(/[-_]/g, '');

/** Every part of the record, also of the records that it includes, with its depth and the domain whose record it is in. */
export function spfParts(spf: Spf, depth = 0): (SpfPart & { depth: number; domain?: string })[] {
  if (depth > 12) return [];
  return (spf.components ?? []).flatMap((c) => [{ ...c, depth, domain: spf.domain }, ...(c.nested ? spfParts(c.nested, depth + 1) : [])]);
}

/** The parts of the check that an owner has to know, the most serious first. */
export function spfFindings(spf: Spf): Finding[] {
  const out: Finding[] = [], seen = new Set<string>();
  const add = (level: Finding['level'], text: string) => { if (!seen.has(text)) { seen.add(text); out.push({ level, text }); } };
  const errors = (s: Spf, depth = 0) => {
    for (const e of s.errors ?? []) add('bad', SPF_ERRORS[e.code]?.(e.domain || s.domain || 'this domain') ?? `Cloudflare found a problem: ${e.message || inWords(e.code)}.`);
    if (depth < 12) for (const c of s.components ?? []) if (c.nested) errors(c.nested, depth + 1);
  };
  errors(spf);
  const lookups = spf.total_lookups ?? 0, own = spf.components ?? [];
  if (lookups > MAX_LOOKUPS) add('bad', SPF_ERRORS.max_lookups(''));
  else if (lookups >= MAX_LOOKUPS - 1) add('warn', `The record uses ${lookups} of ${MAX_LOOKUPS} lookups. One or two more services would break it.`);
  const rest = own.find((c) => up(c.type) === 'ALL')?.result;
  if (rest !== undefined) {
    if (low(rest) === 'pass') add('bad', 'The record ends with +all, so it allows every server in the world to send as this domain. Change the end to ~all.');
    else if (low(rest) === 'neutral') add('warn', 'The record ends with ?all, so it says nothing about other servers. Change the end to ~all.');
    else if (low(rest) === 'softfail') add('good', 'All other servers count as suspicious (~all). This is the usual setting.');
    else if (low(rest) === 'fail') add('good', 'All other servers count as not allowed (-all).');
  } else if (own.length && !own.some((c) => up(c.type) === 'REDIRECT')) add('warn', 'The record does not say what counts for all other servers. Add ~all at the end.');
  if (spfParts(spf).some((c) => up(c.type) === 'PTR')) add('warn', 'The record uses “ptr”, which is slow and which some mail servers ignore. Replace it with the addresses of the servers.');
  if (!out.some((f) => f.level === 'bad') && lookups < MAX_LOOKUPS - 1) add('good', `It needs ${lookups} of at most ${MAX_LOOKUPS} lookups.`);
  const order = { bad: 0, warn: 1, good: 2 };
  return out.sort((a, b) => order[a.level] - order[b.level]);
}

const RESULTS: Record<string, string> = { pass: 'May send', neutral: 'No opinion', softfail: 'Suspicious', fail: 'Not allowed', none: 'No answer', temperror: 'Could not be checked', permerror: 'Broken' };
export const spfResult = (result?: string) => RESULTS[low(result)] ?? (inWords(result ?? '') || 'Unknown');

/** Who a part of the record is about. Cloudflare writes most parts as in the record, such as "~mx:example.com", but only the address of an IP4 or IP6. */
export function spfWho({ type, value = '' }: SpfPart, domain: string): string {
  const name = value.trim().replace(/^[+~?-]?(?:(?:include|exists|redirect|ptr|mx|a)(?=[:=/]|$)[:=]?)?/i, '');
  // Without a name it is the domain of the record, also before the size of a network as in "mx/24".
  const what = !name || name.startsWith('/') ? domain + name : name;
  switch (up(type)) {
    case 'ALL': return 'All other servers';
    case 'INCLUDE': return `Servers that ${what} allows`;
    case 'REDIRECT': return `The rules of ${what} count instead`;
    case 'A': return `Servers of ${what}`;
    case 'MX': return `Mail servers of ${what}`;
    case 'IP4': case 'IP6': return value.trim() || 'An address';
    case 'EXISTS': return `Servers that ${what} answers for`;
    case 'PTR': return `Servers whose name ends in ${what}`;
    default: return [type, value.trim()].filter(Boolean).join(' ');
  }
}
