import { visible } from './format.ts';
import { isIp } from './zerotrust.ts';

/* ---------- Senders and domains ---------- */

export type PatternKind = 'EMAIL' | 'DOMAIN' | 'IP';
const DOMAIN = /^(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,61}[a-z0-9]$/i;
export const isDomain = (text: string) => DOMAIN.test(text);
export const isAddress = (text: string) => /^[^\s@,;<>]{1,64}@/.test(text) && isDomain(text.slice(text.lastIndexOf('@') + 1)) && text.split('@').length === 2;

/** What is wrong with a sender, or null. A wrong kind would let through or stop nothing, or far too much. */
export function patternProblem(kind: string, text: string): string | null {
  const value = text.trim();
  if (kind === 'EMAIL') return isAddress(value) ? null : 'Enter one email address, such as news@example.com.';
  if (kind === 'DOMAIN') return isDomain(value) ? null : value.includes('@') ? 'Enter only the domain, without the part before the @.' : 'Enter a domain, such as example.com.';
  const [address, size, more] = value.split('/');
  const most = address.includes(':') ? 128 : 32;
  if (!isIp(address) || more !== undefined || (size !== undefined && !(/^\d{1,3}$/.test(size) && Number(size) <= most))) return 'Enter an IP address or a range, such as 203.0.113.7 or 203.0.113.0/24.';
  return size !== undefined && Number(size) < (most === 32 ? 8 : 16) ? 'This range covers a large part of the internet. Enter a smaller one.' : null;
}

/* ---------- Messages ---------- */

export interface Message {
  id: string;
  subject?: string | null;
  from?: string | null;
  from_name?: string | null;
  to?: string[] | null;
  client_recipients?: string[] | null;
  envelope_from?: string | null;
  replyto?: string | null;
  final_disposition?: string | null;
  delivery_status?: string[] | null;
  is_quarantined?: boolean;
  scanned_at?: string | null;
  sent_at?: string | null;
  detection_reasons?: string[] | null;
  threat_categories?: string[] | null;
  validation?: { spf?: string | null; dkim?: string | null; dmarc?: string | null } | null;
}

export interface Detections {
  attachments?: { filename?: string | null; name?: string | null; size?: number; detection?: string | null; encrypted?: boolean | null }[] | null;
  links?: { href: string; text?: string | null }[] | null;
  sender_info?: { ip?: string | null; geo?: string | null; as_name?: string | null } | null;
  threat_categories?: { name?: string | null; description?: string | null }[] | null;
}

export interface LogEntry {
  operation: string;
  completed_at?: string | null;
  started_at?: string | null;
  status?: string | null;
  success?: boolean | null;
  properties?: { folder?: string | null; requested_by?: string | null } | null;
}

/** The verdict of Cloudflare in words, how bad it is, and what it means. */
export const VERDICTS: Record<string, [label: string, tone: 'error' | 'warning' | 'inactive', meaning: string]> = {
  MALICIOUS: ['Malicious', 'error', 'It tries to steal something or to do harm.'],
  'MALICIOUS-BEC': ['Malicious', 'error', 'Somebody pretends to be a person of your organization.'],
  SUSPICIOUS: ['Suspicious', 'error', 'It has signs of an attack, but Cloudflare is not certain.'],
  SPOOF: ['Spoof', 'error', 'The sender is probably not who it says.'],
  SPAM: ['Spam', 'warning', 'Unwanted advertising.'],
  BULK: ['Bulk', 'warning', 'A mass mail, such as a newsletter.'],
  ENCRYPTED: ['Encrypted', 'inactive', 'Cloudflare could not read it.'],
  EXTERNAL: ['External', 'inactive', 'It comes from outside of your organization.'],
  UNKNOWN: ['Unknown', 'inactive', 'Cloudflare gave no verdict.'],
  NONE: ['Nothing found', 'inactive', 'Cloudflare found nothing.'],
};
export const verdictOf = (m: Pick<Message, 'final_disposition'>) => VERDICTS[m.final_disposition ?? 'UNKNOWN'] ?? [m.final_disposition!, 'warning', ''];
/** Whoever opens such a message can be harmed. A verdict that this app does not know counts as well. */
export const isDangerous = (m: Pick<Message, 'final_disposition'>) => !['SPAM', 'BULK', 'NONE', 'EXTERNAL'].includes(m.final_disposition ?? '');

const DELIVERY: Record<string, string> = { delivered: 'Delivered', moved: 'Moved', quarantined: 'In quarantine', rejected: 'Rejected', deferred: 'Delayed', bounced: 'Bounced', queued: 'Waiting', move_failed: 'Could not be moved' };
export const whereabouts = (m: Message) => (m.is_quarantined ? ['In quarantine'] : [...new Set((m.delivery_status ?? []).map((s) => DELIVERY[s] ?? s))]).join(', ');
export const recipients = (m: Message) => [...new Set([...(m.client_recipients?.length ? m.client_recipients : (m.to ?? []))])];

export type Folder = 'Inbox' | 'JunkEmail' | 'DeletedItems';
export const FOLDERS: [Folder, string][] = [['JunkEmail', 'Junk'], ['DeletedItems', 'Deleted items'], ['Inbox', 'Inbox']];
export const folderName = (id?: string | null) => FOLDERS.find(([f]) => f === id)?.[1] ?? id ?? '';

/** The question before somebody gets a message that was held back. */
export function deliverText(m: Message, whereto: string): { body: string; typed?: string } {
  const to = recipients(m), who = to.length === 1 ? visible(to[0]) : to.length ? `${to.length} people` : 'the people it was sent to';
  if (!isDangerous(m)) return { body: `${who} ${to.length === 1 ? 'finds' : 'find'} the message in ${whereto} and can open its links and attachments.` };
  return { body: `Cloudflare says about this message: ${verdictOf(m)[0].toLowerCase()}. ${verdictOf(m)[2]} ${who} can then open its links and attachments. Do this only if you know the sender and asked them about it in another way.`, typed: 'deliver' };
}

export interface Released {
  id: string;
  delivered?: string[] | null;
  undelivered?: string[] | null;
  failed?: string[] | null;
}

/** Null if everybody got the message, or what went wrong. A request can succeed although the delivery failed. */
export function releaseProblem(id: string, answer: Released[] | null | undefined): string | null {
  const one = answer?.find((r) => r.id === id) ?? answer?.[0];
  if (!one) return 'Cloudflare did not say whether the message was delivered. Look at it again in a moment.';
  const missed = [...(one.failed ?? []), ...(one.undelivered ?? [])];
  if (missed.length) return visible(`Cloudflare could not deliver it to ${missed.join(', ')}.${one.delivered?.length ? ` ${one.delivered.join(', ')} got it.` : ''}`);
  return null;
}

export interface Moved {
  success: boolean;
  recipient?: string | null;
  status?: string | null;
}

export function moveProblem(answer: Moved[] | null | undefined): string | null {
  if (!answer?.length) return 'Cloudflare moved nothing. It can move messages only in mailboxes that are connected to it.';
  const failed = answer.filter((r) => !r.success);
  return failed.length ? visible(`Could not be moved for ${failed.map((r) => r.recipient || 'one person').join(', ')}${failed[0].status ? `: ${failed[0].status}` : ''}.`) : null;
}

export const OPERATIONS: Record<string, string> = { PREVIEW: 'Preview opened', QUARANTINE_RELEASE: 'Released', RELEASE: 'Released', SUBMISSION: 'Reported to Cloudflare', MOVE: 'Moved' };

/** A picture that an answer brings, or null if it is none. */
export const picture = (screenshot: unknown): string | null => (typeof screenshot === 'string' && /^iVBORw0KGgo[\w+/=\s]+$/.test(screenshot) ? `data:image/png;base64,${screenshot.replace(/\s/g, '')}` : null);
