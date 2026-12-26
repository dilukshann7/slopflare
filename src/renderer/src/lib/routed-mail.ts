/** Mail that a domain received through email routing: what happened to it, and why. */
import type { FilterField } from './filters';
import { plain, spaced } from './zone-names';

export interface RoutedMail {
  datetime: string;
  from: string;
  to: string;
  subject: string;
  status: string;
  action: string;
  errorDetail: string;
  eventType: string;
  spf: string;
  dkim: string;
  dmarc: string;
  arc: string;
  isSpam: number;
  isNdr: number;
  isLastEvent: number;
  spamScore: number;
  spamThreshold: number;
  ruleMatched: string;
  messageId: string;
  sessionId: string;
}
export const MAIL_FIELDS: (keyof RoutedMail)[] = ['datetime', 'from', 'to', 'subject', 'status', 'action', 'errorDetail', 'eventType', 'spf', 'dkim', 'dmarc', 'arc', 'isSpam', 'isNdr', 'isLastEvent', 'spamScore', 'spamThreshold', 'ruleMatched', 'messageId', 'sessionId'];
export const MAIL_PAGE = 100;

export type Outcome = 'forwarded' | 'worker' | 'dropped' | 'refused' | 'failed' | 'other';
const OUTCOMES: Record<Outcome, [name: string, badge: string]> = { forwarded: ['Forwarded', 'active'], worker: ['Handled by a Worker', 'active'], dropped: ['Dropped', 'off'], refused: ['Refused', 'blocked'], failed: ['Not delivered', 'failed'], other: ['', 'unknown'] };
/** Cloudflare names what a rule wanted and how it went. A mail that went well is told apart by what the rule did with it. */
export function outcomeOf({ status, action }: { status: string; action: string }): Outcome {
  const s = plain(status), a = plain(action);
  if (/reject/.test(s)) return 'refused';
  if (/fail|error/.test(s)) return 'failed';
  if (/drop/.test(s) || a === 'drop') return 'dropped';
  if (/handled/.test(s) || a === 'worker') return 'worker';
  return /forward/.test(s) || a === 'forward' || s === 'delivered' ? 'forwarded' : 'other';
}
export const outcomeName = (m: { status: string; action: string }) => { const o = outcomeOf(m); return OUTCOMES[o][0] || spaced(m.status) || 'Unknown'; };
export const badgeOf = (o: Outcome) => OUTCOMES[o][1];

export const checkName = (value: string) => ({ pass: 'Passed', fail: 'Failed', softfail: 'Failed softly', neutral: 'Neutral', none: 'Not set up', temperror: 'Could not be checked', permerror: 'Set up wrongly' })[value.toLowerCase()] ?? (spaced(value) || 'Not checked');
export const CHECKS = ['spf', 'dkim', 'dmarc'] as const;
const CHECK_NAMES = { spf: 'SPF', dkim: 'DKIM', dmarc: 'DMARC' };
/** How many mails passed each check. Everything that is neither passed nor failed counts as not set up. */
export const checksOf = (groups: MailGroup[]) => CHECKS.map((id) => {
  const count = (test: (v: string) => boolean) => groups.filter((g) => test(plain(g.dimensions[id]))).reduce((n, g) => n + g.count, 0), pass = count((v) => v === 'pass'), fail = count((v) => /fail$/.test(v));
  return { id, name: CHECK_NAMES[id], pass, fail, none: groups.reduce((n, g) => n + g.count, 0) - pass - fail };
});

export interface MailGroup { count: number; dimensions: { time: string; status: string; action: string; type: string; last: number; rule: string; spam: number; spf: string; dkim: string; dmarc: string } }
/**
 * One entry for each mail that came in. Cloudflare notes events, and a mail can have several: its arrival, and mails
 * that a Worker wrote because of it. Its description does not say which of them the last one is, so that is only used if one is marked.
 */
export function received<T extends { dimensions: { type: string; last: number } }>(groups: T[]): T[] {
  const own = groups.filter((g) => !['reply', 'newemail', 'newemailsending'].includes(plain(g.dimensions.type))), incoming = own.filter((g) => plain(g.dimensions.type) === 'incoming'), base = incoming.length ? incoming : own;
  const last = base.filter((g) => Number(g.dimensions.last) === 1);
  return last.length ? last : base;
}

/** Tries that belong to the same mail, the newest first. */
export interface Received { key: string; mail: RoutedMail; tries: RoutedMail[] }
export function groupReceived(list: RoutedMail[]): Received[] {
  const found = new Map<string, RoutedMail[]>();
  list.forEach((m, i) => { const key = m.sessionId || (m.messageId ? `${m.messageId} ${m.to}` : `row ${i}`); found.set(key, [...(found.get(key) ?? []), m]); });
  return [...found].map(([key, tries]) => { const order = [...tries].sort((a, b) => b.datetime.localeCompare(a.datetime)); return { key, mail: order[0], tries: order }; });
}
/** Until when older mails are asked for. Undefined after the last ones. */
export const olderThan = (page: RoutedMail[]) => {
  if (page.length < MAIL_PAGE) return undefined;
  const last = page.at(-1)!.datetime;
  return page[0].datetime !== last ? last : new Date(Date.parse(last) - 1000).toISOString().replace('.000Z', 'Z');
};
/** The same mail can arrive with two pages, because a page begins with the second in which the last one ended. */
export function joinPages(pages: RoutedMail[][]): RoutedMail[] {
  const seen = new Set<string>();
  return pages.flat().filter((m) => { const id = `${m.sessionId} ${m.messageId} ${m.datetime} ${m.to} ${m.status} ${m.eventType}`; return !seen.has(id) && !!seen.add(id); });
}

/** Rules are named by their ID, which has hyphens in some places and none in others. */
const bare = (id = '') => id.replace(/-/g, '').toLowerCase();
export function ruleName(id: string, rules: { id?: string; tag?: string; matchers?: { type: string; value?: string }[] }[]): string {
  if (!bare(id)) return 'No rule fitted';
  const rule = rules.find((r) => bare(r.id) === bare(id) || bare(r.tag) === bare(id)), first = rule?.matchers?.[0];
  return !rule ? 'A rule that is deleted' : first?.type === 'all' ? 'All other addresses' : first?.value ?? 'Unnamed rule';
}

const text = (name: string) => ({ name, type: 'string' as const });
export const MAIL_KNOWN = { to: text('to'), from: text('from'), subject: text('subject'), status: { ...text('status'), codes: true }, action: text('action'), id: text('messageId'), spf: text('spf'), dkim: text('dkim'), dmarc: text('dmarc'), spam: { name: 'isSpam', type: 'uint8' as const } };
const CHECK: [string, string][] = ['pass', 'fail', 'none'].map((v) => [v, checkName(v)]);
export const mailFields = (): FilterField[] => [
  { id: 'to', label: 'Recipient', ops: ['has', 'is', 'not'], placeholder: 'hello@example.com' },
  { id: 'from', label: 'Sender', ops: ['has', 'without'], placeholder: 'mia@example.net' },
  { id: 'subject', label: 'Subject', ops: ['has', 'without'], placeholder: 'Invoice' },
  { id: 'action', label: 'What the rule says', options: [['forward', 'Forward'], ['worker', 'Run a Worker'], ['drop', 'Drop']] },
  { id: 'status', label: 'Result', options: [['delivered', 'Went well'], ['deliveryFailed', 'Not delivered'], ['rejected', 'Refused'], ['dropped', 'Dropped'], ['error', 'Error']] },
  { id: 'spam', label: 'Spam', ops: ['is'], options: [['1', 'Yes'], ['0', 'No']] },
  { id: 'spf', label: 'SPF', options: CHECK }, { id: 'dkim', label: 'DKIM', options: CHECK }, { id: 'dmarc', label: 'DMARC', options: CHECK },
  { id: 'id', label: 'Message ID', ops: ['has', 'is'], placeholder: '<a1b2c3@mail.example.net>' },
];
