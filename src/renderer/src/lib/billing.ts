/** What an account costs: the answers of Cloudflare in amounts, days and words. */
import { dash, num } from './format';
import type { Range } from './ranges';
import { centsOf } from './spending';

const DAY = 86_400_000;
const isoDay = (t: number) => new Date(t).toISOString().slice(0, 10);
const floorDay = (t: number) => Math.floor(t / DAY) * DAY;
/** Billing counts in UTC. */
export const dayText = (t: number | string | undefined | null, year = true) => { const d = new Date(t ?? NaN); return Number.isNaN(d.getTime()) ? dash : d.toLocaleDateString(undefined, { day: 'numeric', month: 'short', ...(year && { year: 'numeric' }), timeZone: 'UTC' }); };

/** An amount. A cost that is less than a cent is not nothing. */
export function money(value: number | null | undefined, currency = 'USD'): string {
  if (typeof value !== 'number' || !Number.isFinite(value)) return dash;
  const show = (n: number) => { try { return new Intl.NumberFormat('en-US', { style: 'currency', currency }).format(n); } catch { return `${n.toFixed(2)} ${currency}`; } };
  return value > 0 && value < 0.005 ? `<${show(0.01)}` : show(value);
}

/* ---------- Usage ---------- */

/** What one product used on one day. Names as in FOCUS, a common format for bills. */
export interface Charge {
  ServiceName: string;
  ServiceFamilyName?: string;
  ConsumedQuantity: number;
  ConsumedUnit?: string;
  /** The part that has a price. */
  PricingQuantity?: number;
  PricingUnit?: string;
  BilledCost: number;
  BillingCurrency?: string;
  BillingPeriodStart?: string;
  ChargePeriodStart: string;
  SubscriptionId?: string | null;
  ZoneName?: string | null;
}

export interface UsageSubscription { id: string; billing_cycle_anchor_timestamp: string; start_timestamp: string; /** Only if it was cancelled. */ end_timestamp?: string }
export interface UsageInfo { covered: boolean; subscriptions: UsageSubscription[] }

/** The one that runs now, or else the last one. Most accounts have only one. */
export const latest = (list: UsageSubscription[]) => [...list].sort((a, b) => Number(!b.end_timestamp) - Number(!a.end_timestamp) || Date.parse(b.start_timestamp) - Date.parse(a.start_timestamp));

export interface Period { start: number; /** The first day after it. */ end: number; running: boolean }

/** A period starts on the same day of every month. A subscription from the 31st has its day at the end of shorter months. */
const startIn = (year: number, month: number, day: number) => Date.UTC(year, month, Math.min(day, new Date(Date.UTC(year, month + 1, 0)).getUTCDate()));

/** The billing periods of a subscription, newest first. */
export function periodsOf(sub: UsageSubscription, now = Date.now(), most = 13): Period[] {
  const day = new Date(sub.billing_cycle_anchor_timestamp).getUTCDate(), first = floorDay(Date.parse(sub.start_timestamp)), ended = sub.end_timestamp ? Date.parse(sub.end_timestamp) : Infinity;
  if (!(day > 0) || Number.isNaN(first)) return [];
  const last = Math.min(now, ended), at = new Date(last), year = at.getUTCFullYear(), out: Period[] = [];
  let month = at.getUTCMonth();
  if (startIn(year, month, day) > last) month--;
  for (; out.length < most; month--) {
    const start = startIn(year, month, day), end = startIn(year, month + 1, day);
    if (end <= first) break;
    out.push({ start, end, running: !out.length && now < end && ended > now });
  }
  return out;
}
/** Without dates, Cloudflare answers for the running period. Other dates have to contain the day on which a period starts. */
export const periodQuery = ({ start, end, running }: Period) => (running ? undefined : { from: isoDay(start), to: isoDay(end - DAY) });
export const periodText = ({ start, end, running }: Period) => (running ? `This period, since ${dayText(start, false)}` : `${dayText(start, false)} to ${dayText(end - DAY)}`);

/** The days of a period up to today, for a chart. Days that Cloudflare answered with are never left out. */
export function daysOf({ start, end }: Pick<Period, 'start' | 'end'>, rows: Charge[], now = Date.now()): Range {
  const found = rows.map((r) => floorDay(Date.parse(r.ChargePeriodStart))).filter((t) => !Number.isNaN(t));
  const first = Math.min(start, ...found), last = Math.max(Math.min(end - DAY, floorDay(now)), first, ...found);
  const points = Array.from({ length: Math.round((last - first) / DAY) + 1 }, (_, i) => first + i * DAY);
  return { id: '30d', label: `${points.length} days`, since: `${isoDay(first)}T00:00:00Z`, until: `${isoDay(last + DAY)}T00:00:00Z`, firstDay: isoDay(first), lastDay: isoDay(last), before: '', field: 'date', points, step: DAY };
}

/** The first days of a period. */
export const firstDays = (rows: Charge[], { start }: Pick<Period, 'start'>, count: number) => rows.filter((r) => Date.parse(r.ChargePeriodStart) < start + count * DAY);

export const costOf = (rows: Pick<Charge, 'BilledCost'>[]) => rows.reduce((n, r) => n + (Number(r.BilledCost) || 0), 0);
/**
 * What the same days cost in the running period and in the one before. Cloudflare counts once a day, so only days that
 * are over and counted are compared. Undefined as long as there are none.
 */
export function sameDays(rows: Charge[], { start }: Pick<Period, 'start'>, before: { rows: Charge[]; period: Pick<Period, 'start'> }, fits: (r: Charge) => boolean, now = Date.now()): { days: number; now: number; before: number } | undefined {
  const last = rows.reduce((t, r) => Math.max(t, floorDay(Date.parse(r.ChargePeriodStart)) || 0), 0), days = Math.round((Math.min(last + DAY, floorDay(now)) - start) / DAY);
  const cost = (list: Charge[], from: Pick<Period, 'start'>) => costOf(firstDays(list, from, days).filter(fits));
  return days > 0 ? { days, now: cost(rows, { start }), before: cost(before.rows, before.period) } : undefined;
}
/** Amounts in different currencies cannot be added up, so each has a sum of its own. The largest comes first. */
export function currenciesOf(rows: Charge[]): [currency: string, cost: number][] {
  const sums = new Map<string, number>();
  for (const r of rows) sums.set(r.BillingCurrency || 'USD', (sums.get(r.BillingCurrency || 'USD') ?? 0) + (Number(r.BilledCost) || 0));
  return [...sums].sort((a, b) => b[1] - a[1]);
}

export interface Product {
  id: string;
  name: string;
  family: string;
  unit: string;
  used: number;
  /** The part of it that has a price. */
  billed: number;
  /** The part that costs nothing. Undefined if both are counted in different units. */
  included?: number;
  cost: number;
}

/** One line for each product and unit, with the most expensive one first. */
export function productsOf(rows: Charge[]): Product[] {
  const found = new Map<string, Product & { same: boolean }>();
  for (const r of rows) {
    const unit = r.ConsumedUnit ?? '', id = `${r.ServiceName}|${unit}`;
    const p = found.get(id) ?? { id, name: r.ServiceName, family: r.ServiceFamilyName ?? '', unit, used: 0, billed: 0, cost: 0, same: true };
    p.used += Number(r.ConsumedQuantity) || 0;
    p.billed += Number(r.PricingQuantity) || 0;
    p.cost += Number(r.BilledCost) || 0;
    // Without a unit of its own, a product is priced in "Count".
    p.same &&= r.PricingQuantity !== undefined && (r.PricingUnit === undefined || r.PricingUnit === unit || (!unit && r.PricingUnit === 'Count'));
    found.set(id, p);
  }
  return [...found.values()].map(({ same, ...p }) => (same ? { ...p, included: Math.max(0, p.used - p.billed) } : p)).sort((a, b) => b.cost - a.cost || a.name.localeCompare(b.name));
}

/** Units that say nothing are left out. */
export const quantity = (n: number, unit: string) => `${num(n)}${unit && unit !== 'Count' ? ` ${unit}` : ''}`;
export const addedUp = (values: number[]) => { let sum = 0; return values.map((v) => (sum += v)); };

/* ---------- Subscriptions ---------- */

export interface Component { name?: string; display_name?: string; kind?: string; value?: number; default?: number; price?: number }
export interface Subscription {
  id: string;
  state?: string;
  price?: number;
  currency?: string;
  frequency?: string;
  current_period_start?: string;
  current_period_end?: string;
  rate_plan?: { id?: string; public_name?: string; currency?: string; is_contract?: boolean; externally_managed?: boolean };
  component_values?: Component[] | null;
  zone?: { id?: string | null; name?: string | null } | null;
}

const EVERY: Record<string, string> = { weekly: 'a week', monthly: 'a month', quarterly: 'a quarter', yearly: 'a year' };
export const every = (frequency?: string) => EVERY[frequency ?? ''] ?? '';
export const planName = (s: Subscription) => s.rate_plan?.public_name || s.rate_plan?.id || 'Subscription';
const OVER = new Set(['Cancelled', 'Failed', 'Expired']);
export const goesOn = (s: Subscription) => !OVER.has(s.state ?? '');

/** What the subscriptions cost again and again, one sum for each length. Those that end are left out. */
export function fixedCosts(list: Subscription[]): { text: string; frequency: string }[] {
  const sums = new Map<string, number>();
  for (const s of list) if (goesOn(s) && s.price) { const key = `${s.frequency ?? ''}|${s.currency ?? s.rate_plan?.currency ?? 'USD'}`; sums.set(key, (sums.get(key) ?? 0) + s.price); }
  const order = Object.keys(EVERY).reverse();
  return [...sums].map(([key, sum]) => { const [frequency, currency] = key.split('|'); return { frequency, text: `${money(sum, currency)} ${every(frequency)}`.trim() }; }).sort((a, b) => order.indexOf(b.frequency) - order.indexOf(a.frequency));
}

/** What one part of a subscription is set to. Something that can only be on or off comes as 0 or 1. */
export function componentText({ kind, value = 0, default: included }: Component): string {
  if (kind === 'enum' && (value === 0 || value === 1)) return value ? 'On' : 'Off';
  if (kind === 'usage') return 'By usage';
  return `${num(value)}${included !== undefined && included > 0 && included !== value ? `, ${num(included)} of them included` : ''}`;
}

/* ---------- Bills ---------- */

export interface Invoice {
  id?: string;
  type?: string;
  description?: string;
  amount?: number;
  amount_to_pay?: number;
  currency?: string;
  occurred_at?: string;
  status?: string;
  hosted_invoice_url?: string;
  invoice_id?: string;
  receipt_id?: string;
}
export interface Debt { total_debt_amount?: number; invoices?: Invoice[] | null }

const leftOf = (i: Invoice) => i.amount_to_pay ?? i.amount ?? 0;
/** Everything that is still to be paid, oldest first. The same invoice can be in both answers. */
export function unpaidOf(open: Invoice[] = [], debt?: Debt | null): { list: Invoice[]; sums: string } {
  const found = new Map<string, Invoice>();
  for (const i of [...open, ...(debt?.invoices ?? [])]) if (leftOf(i) > 0) found.set(i.id ?? i.invoice_id ?? JSON.stringify(i), i);
  if (!found.size && (debt?.total_debt_amount ?? 0) > 0) found.set('debt', { description: 'Overdue balance', amount_to_pay: debt!.total_debt_amount });
  const list = [...found.values()].sort((a, b) => (Date.parse(a.occurred_at ?? '') || 0) - (Date.parse(b.occurred_at ?? '') || 0));
  const sums = new Map<string, number>();
  for (const i of list) sums.set(i.currency || 'USD', (sums.get(i.currency || 'USD') ?? 0) + leftOf(i));
  return { list, sums: [...sums].map(([currency, sum]) => money(sum, currency)).join(' + ') };
}
export const toPay = (i: Invoice) => money(leftOf(i), i.currency);
/** Where Cloudflare takes the payment. Null for anything that is not a normal web address. */
export const payPage = (i: Invoice) => (i.hosted_invoice_url?.startsWith('https://') ? i.hosted_invoice_url : null);
export const receiptName = (i: Invoice) => `cloudflare-receipt-${(i.occurred_at ?? '').slice(0, 10) || i.receipt_id}.pdf`;

/* ---------- Payment ---------- */

export interface PaymentMethod { id?: string; type?: string; last_four?: string; expiration_date?: string; default?: boolean; bank_name?: string; payment_email?: string; nick_name?: string }

const METHODS: Record<string, string> = { CREDIT_CARD: 'Card', PAYPAL: 'PayPal', CASHAPP: 'Cash App', SEPA_DEBIT: 'SEPA direct debit', LINK: 'Link', ACH_DIRECT_DEBIT: 'ACH direct debit' };
export const methodName = ({ type, last_four, bank_name }: PaymentMethod) => [METHODS[type ?? ''] ?? type ?? 'Payment method', bank_name, last_four && `ending ${last_four}`].filter(Boolean).join(' ');

/** The end of the month in which a card expires. Cloudflare documents no format for it, so an unknown one gives undefined. */
export function expiryOf(text?: string): number | undefined {
  const short = /^(\d{1,2})\s*[/-]\s*(\d{2}|\d{4})$/.exec(text?.trim() ?? ''), iso = /^(\d{4})-(\d{2})/.exec(text?.trim() ?? '');
  const [year, month] = iso ? [Number(iso[1]), Number(iso[2])] : short ? [Number(short[2]) + (short[2].length === 2 ? 2000 : 0), Number(short[1])] : [];
  return year && month && month <= 12 ? Date.UTC(year, month, 1) : undefined;
}

/** What is wrong with the way in which the next bill is paid, or null. */
export function paymentProblem(methods: PaymentMethod[], nextBill?: string | null, now = Date.now()): string | null {
  const used = methods.find((m) => m.default);
  if (!used) return methods.length ? 'None of the payment methods is the default one, so Cloudflare may not be able to collect the next bill.' : null;
  const end = expiryOf(used.expiration_date), next = Date.parse(nextBill ?? '');
  if (end === undefined) return null;
  if (end <= now) return `The ${methodName(used)} has expired. The next payment will fail.`;
  if (end <= next) return `The ${methodName(used)} expires before the next bill on ${dayText(next)}.`;
  return null;
}

/* ---------- Budget alerts ---------- */

export const BUDGET = 'billing_budget_alert';
interface Target { id?: string }
export interface AlertPolicy {
  id: string;
  name: string;
  description?: string;
  alert_type: string;
  alert_interval?: string;
  enabled: boolean;
  filters?: Record<string, string[]>;
  mechanisms?: { email?: Target[]; webhooks?: Target[]; pagerduty?: Target[] };
}
/** The amount in dollars at which it writes, or null if there is none that this app understands. */
export function budgetOf(policy: AlertPolicy): number | null {
  const amount = Number(policy.filters?.total_spend_dollars?.[0]);
  return amount > 0 ? amount : null;
}
export const budgetsOf = (rows: AlertPolicy[]) => rows.filter((r) => r.alert_type === BUDGET).sort((a, b) => (budgetOf(a) ?? 0) - (budgetOf(b) ?? 0));
/** The first amount that is not reached yet, or else the last one. */
export function nextBudget(rows: AlertPolicy[], cost: number) {
  const on = budgetsOf(rows).filter((r) => r.enabled && budgetOf(r) !== null);
  return on.find((r) => budgetOf(r)! > cost) ?? on.at(-1);
}
/** Who gets the message, in words. */
export function toldBy({ mechanisms }: AlertPolicy): string {
  const hooks = (mechanisms?.webhooks?.length ?? 0) + (mechanisms?.pagerduty?.length ?? 0);
  return [...(mechanisms?.email ?? []).map((e) => e.id), hooks && `${hooks} ${hooks === 1 ? 'other service' : 'other services'}`].filter(Boolean).join(', ');
}

export interface BudgetDraft { name: string; note: string; amount: string; emails: string }
export const budgetDraft = (p?: AlertPolicy): BudgetDraft => ({ name: p?.name ?? '', note: p?.description ?? '', amount: p?.filters?.total_spend_dollars?.[0] ?? '', emails: (p?.mechanisms?.email ?? []).map((e) => e.id).join('\n') });
const addresses = (text: string) => [...new Set(text.split(/[\n,;]/).map((s) => s.trim()).filter(Boolean))];

export function budgetProblem(d: BudgetDraft, old?: AlertPolicy): string | null {
  const cents = centsOf(d.amount), emails = addresses(d.emails), wrong = emails.find((e) => !/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>.]+$/.test(e));
  if (!d.name.trim()) return 'Enter a name.';
  if (cents === null) return 'Write the amount in US dollars, such as 50 or 12.50.';
  if (cents < 1) return 'The amount must be more than zero.';
  if (wrong) return `“${wrong}” is not an email address.`;
  if (!emails.length && !old?.mechanisms?.webhooks?.length && !old?.mechanisms?.pagerduty?.length) return 'Enter at least one email address.';
  return null;
}
/** The whole alert, because Cloudflare replaces it. Other services that get it stay. */
export function budgetBody(d: BudgetDraft, old?: AlertPolicy) {
  return {
    name: d.name.trim(), description: d.note.trim(), alert_type: BUDGET, enabled: old?.enabled ?? true,
    ...(old?.alert_interval && { alert_interval: old.alert_interval }),
    filters: { ...old?.filters, total_spend_dollars: [String(centsOf(d.amount)! / 100)] },
    mechanisms: { ...old?.mechanisms, email: addresses(d.emails).map((id) => old?.mechanisms?.email?.find((e) => e.id === id) ?? { id }) },
  };
}
/** Whether somebody else changed it since it was opened. */
export const sameAlert = (a: AlertPolicy, b: AlertPolicy) => { const text = (p: AlertPolicy) => JSON.stringify([p.name, p.description ?? '', p.enabled, p.filters ?? {}, p.mechanisms ?? {}, p.alert_interval ?? '']); return text(a) === text(b); };
/** The alert as it is, only on or off. */
export const switched = (p: AlertPolicy, enabled: boolean) => ({ name: p.name, description: p.description ?? '', alert_type: p.alert_type, enabled, ...(p.alert_interval && { alert_interval: p.alert_interval }), filters: p.filters ?? {}, mechanisms: p.mechanisms ?? {} });
