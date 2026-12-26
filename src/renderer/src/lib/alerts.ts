/** Notifications: what each kind can be narrowed to, how a form becomes a policy, and when one is muted. */
import type { AlertPolicy } from './billing';

export type { AlertPolicy };
export interface FilterOption {
  Key: string;
  AvailableValues?: { Description?: string; ID: string }[] | null;
  ComparisonOperator?: string;
  /** How many values it takes, such as 1-n or 0-1. */
  Range?: string;
  Optional?: boolean;
}
export interface AlertType { type: string; display_name: string; description?: string; filter_options?: FilterOption[] | null }
export type AlertTypes = Record<string, AlertType[]>;

/** These run a query, and Cloudflare does not say in which filter its text goes. */
export const MONITOR = 'custom_analytics';
export const typesIn = (all: AlertTypes): AlertType[] => Object.values(all).flat();
export const typeName = (all: AlertTypes | undefined, type: string) => (all && typesIn(all).find((t) => t.type === type)?.display_name) || capital(type.replace(/_/g, ' '));
const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/* ---------- Filters ---------- */

/** Lists of the account that a filter chooses from. */
export type Source = 'zones' | 'zoneNames' | 'pools' | 'projects' | 'tunnels' | 'inputs' | 'tokens';
interface Known { label: string; source?: Source; number?: true; options?: [string, string][]; hint?: string }
const KNOWN: Record<string, Known> = {
  zones: { label: 'Domains', source: 'zones' }, target_zone_name: { label: 'Domains', source: 'zoneNames' }, pool_id: { label: 'Pools', source: 'pools' }, project_id: { label: 'Pages projects', source: 'projects' }, tunnel_id: { label: 'Tunnels', source: 'tunnels' }, input_id: { label: 'Live inputs', source: 'inputs' }, token_id: { label: 'Service tokens', source: 'tokens' },
  health_check_id: { label: 'Health checks', hint: 'IDs of the health checks, one per line. You find them in the domain under Load balancing.' }, check_id: { label: 'Health checks', hint: 'IDs, one per line' }, query_id: { label: 'Saved query', hint: 'ID of the query' }, query_tag: { label: 'Saved queries', hint: 'IDs, one per line' }, logo_tag: { label: 'Logos', hint: 'IDs of the logos, one per line' },
  product: { label: 'Product' }, limit: { label: 'Above this amount', number: true, hint: 'In the unit of the product, such as requests or bytes' }, total_spend_dollars: { label: 'Above this amount in US dollars', number: true },
  requests_per_second: { label: 'From so many requests per second', number: true }, packets_per_second: { label: 'From so many packets per second', number: true }, megabits_per_second: { label: 'From so many megabits per second', number: true },
  target_hostname: { label: 'Hostnames', hint: 'One per line' }, target_ip: { label: 'IP addresses or networks', hint: 'One per line' }, protocol: { label: 'Protocols' }, services: { label: 'Security features' }, actions: { label: 'Security actions' }, where: { label: 'Only where' }, group_by: { label: 'One notification for each' },
  environment: { label: 'Environments' }, event: { label: 'Events' }, event_type: { label: 'Events' }, event_source: { label: 'Look at' }, status: { label: 'When it becomes' }, new_status: { label: 'When it becomes' }, new_health: { label: 'When it becomes' }, enabled: { label: 'When it is turned' }, slo: { label: 'Service level', hint: 'Below this share, you are told' },
  incident_impact: { label: 'Impact', options: [['INCIDENT_IMPACT_NONE', 'None'], ['INCIDENT_IMPACT_MINOR', 'Minor'], ['INCIDENT_IMPACT_MAJOR', 'Major'], ['INCIDENT_IMPACT_CRITICAL', 'Critical']] }, affected_components: { label: 'Parts of Cloudflare' }, airport_code: { label: 'Data centers', hint: 'Three letters each, such as CMB, one per line' }, pop_names: { label: 'Data centers' },
  affected_asns: { label: 'Networks', hint: 'AS numbers, one per line' }, affected_locations: { label: 'Countries', hint: 'Two letters each, such as LK, one per line' }, insight_class: { label: 'Kinds of insights' }, traffic_exclusions: { label: 'Leave out', options: [['security_events', 'Traffic that Cloudflare stopped']] },
  alert_trigger_preferences: { label: 'Tell me about' }, alert_trigger_preferences_value: { label: 'Sensitivity or limit' }, alert_trigger_preferences_short_window: { label: 'Short time', hint: 'Such as 5m' }, alert_trigger_preferences_long_window: { label: 'Long time', hint: 'Such as 4h' }, alert_trigger_preferences_minimum_threshold: { label: 'At least so many', number: true },
  tunnel_name: { label: 'Tunnel names', hint: 'One per line' }, type: { label: 'Kinds' }, selectors: { label: 'Selectors' },
};
export const filterLabel = (key: string) => KNOWN[key]?.label ?? capital(key.replace(/_/g, ' '));

/** Codes such as TUNNEL_STATUS_TYPE_DOWN or EVENT_DEPLOYMENT_FAILED. The last words say what is meant. */
export function valueName(value: string): string {
  const known = Object.values(KNOWN).flatMap((k) => k.options ?? []).find(([id]) => id === value)?.[1];
  if (known) return known;
  if (!/^[A-Z][A-Z\d]*(_[A-Z\d]+)+$/.test(value)) return /^[a-z][a-z\d]*(_[a-z\d]+)+$/.test(value) ? capital(value.replace(/_/g, ' ')) : value;
  return capital(value.replace(/^(TUNNEL_STATUS_TYPE|INCIDENT_IMPACT|ENVIRONMENT|EVENT|STATUS)_/, '').replace(/_/g, ' ').toLowerCase());
}

/** What a form shows for one filter. */
export interface FilterForm {
  key: string;
  label: string;
  kind: 'checks' | 'select' | 'number' | 'lines';
  source?: Source;
  options?: [string, string][];
  needed: boolean;
  hint?: string;
}
export function filterForms(type: AlertType | undefined): FilterForm[] {
  return (type?.filter_options ?? []).filter((o) => typeof o?.Key === 'string').map((o) => {
    const known = KNOWN[o.Key], [least, most] = String(o.Range ?? (o.Optional === false ? '1-n' : '0-n')).split('-'), one = most === '1';
    const options = o.AvailableValues?.length ? o.AvailableValues.map((v): [string, string] => [String(v.ID), v.Description || valueName(String(v.ID))]) : known?.options;
    return { key: o.Key, label: filterLabel(o.Key), needed: least !== '0', hint: known?.hint, source: options ? undefined : known?.source, options, kind: options || known?.source ? (one ? 'select' : 'checks') : known?.number ? 'number' : 'lines' };
  });
}

/* ---------- The form ---------- */

export interface AlertDraft { type: string; name: string; note: string; emails: string; webhooks: string[]; pagerduty: string[]; filters: Record<string, string[]> }
type Targets = NonNullable<AlertPolicy['mechanisms']>['email'];
const idsOf = (list: Targets) => (list ?? []).flatMap((t) => (t.id ? [t.id] : []));
export const draftOf = (p?: AlertPolicy): AlertDraft => ({
  type: p?.alert_type ?? '', name: p?.name ?? '', note: p?.description ?? '', emails: idsOf(p?.mechanisms?.email).join('\n'),
  webhooks: idsOf(p?.mechanisms?.webhooks), pagerduty: idsOf(p?.mechanisms?.pagerduty), filters: structuredClone(p?.filters ?? {}),
});
export const addresses = (text: string) => [...new Set(text.split(/[\n,;]/).map((s) => s.trim()).filter(Boolean))];
/** Without what is empty. */
const filled = (filters: Record<string, string[]>) => Object.fromEntries(Object.entries(filters).map(([k, v]): [string, string[]] => [k, (Array.isArray(v) ? v : [v]).map((x) => String(x).trim()).filter(Boolean)]).filter(([, v]) => v.length));

export function alertProblem(d: AlertDraft, forms: FilterForm[]): string | null {
  if (!d.type) return 'Choose what you want to be told about.';
  if (!d.name.trim()) return 'Enter a name.';
  const filters = filled(d.filters);
  for (const f of forms) {
    const values = filters[f.key];
    if (f.needed && !values) return `${f.label}: this kind of notification needs it.`;
    if (f.kind === 'number' && values && !(Number(values[0]) > 0)) return `${f.label}: enter a number above zero.`;
  }
  const wrong = addresses(d.emails).find((e) => !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e));
  if (wrong) return `${wrong} is not an email address.`;
  return addresses(d.emails).length + d.webhooks.length + d.pagerduty.length ? null : 'Say where it should be sent: enter an email address, or choose a webhook.';
}
/** Cloudflare replaces the whole policy, so everything that the form does not show goes back as it is. */
export function alertBody(d: AlertDraft, old?: AlertPolicy) {
  const lists = { email: addresses(d.emails), webhooks: d.webhooks, pagerduty: d.pagerduty }, filters = filled(d.filters), note = d.note.trim();
  // Only the ways that are used, or were used before: not every plan has all of them.
  const mechanisms = Object.fromEntries((Object.keys(lists) as (keyof typeof lists)[]).filter((way) => lists[way].length || old?.mechanisms?.[way]).map((way) => [way, lists[way].map((id) => old?.mechanisms?.[way]?.find((w) => w.id === id) ?? { id })]));
  return {
    name: d.name.trim(), ...((note || old) && { description: note }), alert_type: d.type, enabled: old?.enabled ?? true, ...(old?.alert_interval && { alert_interval: old.alert_interval }), ...((old || Object.keys(filters).length) && { filters }),
    mechanisms: { ...old?.mechanisms, ...mechanisms },
  };
}
/** Filters written as JSON. Throws an explanation. */
export function readFilters(text: string): Record<string, string[]> {
  let value: unknown;
  try { value = JSON.parse(text.trim() || '{}'); } catch { throw new Error('The filters are not valid JSON.'); }
  if (!value || typeof value !== 'object' || Array.isArray(value) || !Object.values(value).every((v) => Array.isArray(v) && v.every((x) => typeof x === 'string'))) throw new Error('Every filter needs a list of texts, such as {"zones": ["ID"]}.');
  return value as Record<string, string[]>;
}

/* ---------- Mute ---------- */

export interface Silence { id: string; policy_id: string; start_time: string; end_time: string }
/** The one that keeps a notification quiet now, or the next one. The latest end counts. */
export const silenceOf = (list: Silence[] | undefined, policy: string, now = Date.now()) => list?.filter((s) => s.policy_id === policy && Date.parse(s.end_time) > now).sort((a, b) => Date.parse(b.end_time) - Date.parse(a.end_time))[0];
export const HOURS: [string, string][] = [['1', '1 hour'], ['12', '12 hours'], ['24', '24 hours'], ['own', 'Until a time of my own']];
export function muteUntil(hours: string, own: string, now = Date.now()): { until: string } | { problem: string } {
  const at = hours === 'own' ? Date.parse(own) : now + Number(hours) * 3_600_000;
  if (!Number.isFinite(at)) return { problem: 'Enter a date and a time.' };
  return at <= now ? { problem: 'This time is over already.' } : { until: new Date(at).toISOString() };
}

/* ---------- What was sent ---------- */

export interface Sent { id: string; name?: string; description?: string; alert_type?: string; alert_body?: string; mechanism?: string; mechanism_type?: string; policy_id?: string; sent: string }

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'", nbsp: ' ' };
const tidy = (text: string) => text.replace(/[^\S\n]+/g, ' ').replace(/ ?\n ?/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
/** What a person can read of a message. Mails are HTML, and webhooks get JSON. It is only ever shown as text. */
export function messageOf(body = ''): { text: string; facts: [string, string][] } {
  const start = body.trim();
  if (/^[[{]/.test(start)) {
    try {
      const value = JSON.parse(start) as Record<string, unknown>, text = ['text', 'message', 'content', 'body'].map((k) => value[k]).find((v) => typeof v === 'string') as string | undefined;
      const facts = Object.entries(value).filter(([, v]) => ['string', 'number', 'boolean'].includes(typeof v) && v !== text && v !== '').map(([k, v]): [string, string] => [capital(k.replace(/_/g, ' ')), String(v)]);
      return { text: tidy(text ?? ''), facts };
    } catch { /* It only looks like JSON. */ }
  }
  if (!/<\/?[a-z][^>]*>/i.test(body)) return { text: tidy(body), facts: [] };
  const plain = body.replace(/<(style|script|head|title)\b[\s\S]*?<\/\1>/gi, '').replace(/<!--[\s\S]*?-->/g, '').replace(/\s+/g, ' ').replace(/<(br|\/p|\/div|\/tr|\/li|\/h\d|\/table)\b[^>]*>/gi, '\n').replace(/<[^>]+>/g, ' ').replace(/&(#39|[a-z]+);/gi, (all, name: string) => ENTITIES[name.toLowerCase()] ?? all);
  return { text: tidy(plain), facts: [] };
}
/** One line for a list. */
export const summary = (s: Sent) => { const { text, facts } = messageOf(s.alert_body); return (text || facts.map(([k, v]) => `${k}: ${v}`).join(', ') || s.description || '').replace(/\s+/g, ' ').slice(0, 240); };
