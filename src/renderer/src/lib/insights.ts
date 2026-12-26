/** Problems that Cloudflare found in the setup of a domain, called security insights. */
import { spaced } from './zone-names';

export interface Insight {
  id: string;
  subject?: string;
  issue_type?: string;
  issue_class?: string;
  severity?: string;
  since?: string;
  status?: string;
  dismissed?: boolean;
  resolve_link?: string;
  resolve_text?: string;
  user_classification?: Reason | '' | null;
  /** When Cloudflare looked at it last. */
  timestamp?: string;
  source?: string;
  payload?: Record<string, unknown> | null;
  /** More is known than fits into the list. */
  has_extended_context?: boolean;
}
export type Reason = 'false_positive' | 'accept_risk' | 'other';
export const REASONS: { id: Reason; title: string; about: string; /** Cloudflare asks for a note. */ note: boolean }[] = [
  { id: 'accept_risk', title: 'I know, and accept it', about: 'The problem is real, but you decided to live with it.', note: true },
  { id: 'false_positive', title: 'It is wrong', about: 'What Cloudflare found is no problem here.', note: false },
  { id: 'other', title: 'Another reason', about: 'For example, somebody else takes care of it.', note: true },
];
export const TYPES: [string, string][] = [['insecure_configuration', 'Unsafe setup'], ['exposed_infrastructure', 'Open to the internet'], ['weak_authentication', 'Weak sign-in'], ['email_security', 'Email'], ['compliance_violation', 'Rules that are not kept'], ['configuration_suggestion', 'Suggestions']];
export const SEVERITIES: [string, string][] = [['critical', 'Critical'], ['moderate', 'Moderate'], ['low', 'Low']];

const CAPITALS = /\b(a(?= record)|aaaa|api|cname|dkim|dmarc|dns|dnssec|hsts|https?|ip|mfa|mx|rdp|spf|ssh|ssl|tls|waf|csp|jwt)\b/gi;
export const problemName = (code = '') => spaced(code.replace(/-/g, '_')).replace(CAPITALS, (w) => w.toUpperCase()).replace(/security txt/i, 'security.txt') || 'Problem';
/** Where the dashboard fixes it. Only addresses of Cloudflare are opened. */
export function fixLink(link?: string): string | undefined {
  if (!link) return undefined;
  try {
    const url = new URL(link, 'https://dash.cloudflare.com');
    return url.protocol === 'https:' && /(^|\.)cloudflare\.com$/.test(url.hostname) ? url.href : undefined;
  } catch { return undefined; }
}
/** How many there are of each severity. Cloudflare writes the names in more than one way. */
export const countsOf = (list: { value: string; count: number }[]) => Object.fromEntries(SEVERITIES.map(([id]) => [id, list.filter((c) => c.value.toLowerCase() === id).reduce((n, c) => n + c.count, 0)]));

export interface Step { method: 'PUT' | 'PATCH'; path: string; body: Record<string, unknown> }
/** What archives an insight with a reason, or takes it back to the list. A reason cannot be replaced directly, and its note only counts together with it. */
export function archiveSteps(insight: Insight, to: { reason: Reason; note: string } | null): Step[] {
  const why = (body: Record<string, unknown>): Step => ({ method: 'PATCH', path: 'classification', body }), was = insight.user_classification || null;
  const note = to?.note.trim(), stays = !!to && was === to.reason && !note, reset = was && !stays ? [why({ classification: null })] : [];
  if (!to) return [...reset, { method: 'PUT', path: 'dismiss', body: { dismiss: false } }];
  return [...reset, ...(stays ? [] : [why({ classification: to.reason, ...(note && { rationale: note }) })]), { method: 'PUT', path: 'dismiss', body: { dismiss: true } }];
}

/* ---------- Details ---------- */

export interface Change { id: string; changed_at?: string; changed_by?: string; field_changed?: string; previous_value?: string | null; current_value?: string | null; rationale?: string | null }
/** What happened to an insight, in a sentence. */
export function saysChange({ field_changed, current_value, changed_by }: Change): string {
  const who = !changed_by || changed_by === 'system' ? 'Cloudflare' : changed_by;
  if (field_changed === 'status') return current_value === 'resolved' ? `${who} no longer found the problem` : `${who} found the problem${current_value === 'active' ? '' : ` (${current_value})`}`;
  const reason = REASONS.find((r) => r.id === current_value)?.title;
  return current_value ? `${who} chose the reason “${reason ?? current_value}”` : `${who} took the reason back`;
}

/** Names that Cloudflare writes for machines. */
const LABELS: Record<string, string> = { detection_method: 'How it was found', zone_tag: '' };
/** The facts beside an insight, one line each. Lists of plain values become one text, and what is nested stays as it is. */
export function factsOf(payload: unknown): [label: string, value: string][] {
  if (!payload || typeof payload !== 'object') return [];
  return Object.entries(payload).flatMap(([key, value]): [string, string][] => {
    const label = LABELS[key] ?? spaced(key.replace(/[-.]/g, '_')).replace(CAPITALS, (w) => w.toUpperCase());
    if (!label || value === null || value === undefined || value === '' || (Array.isArray(value) && !value.length)) return [];
    const simple = (v: unknown) => typeof v !== 'object' || v === null;
    return [[label, simple(value) ? String(value) : Array.isArray(value) && value.every(simple) ? value.join(', ') : JSON.stringify(value, null, 2)]];
  });
}
