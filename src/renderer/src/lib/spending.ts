/** Rules for amounts of Workers and Durable Objects. Cloudflare calls them spend policies. */
export type Product = 'workers' | 'durable_objects';
export type Effect = 'notification' | 'usage_block';

export interface Policy {
  id: string;
  name: string;
  action: Effect;
  enabled: boolean;
  product_id: Product;
  threshold_cents: number;
  notification_email: string;
  version: number;
  /** Cloudflare can leave this out at any time. */
  current_state?: {
    status: 'disabled' | 'no_current_period' | 'unavailable' | 'below_limit' | 'limit_reached';
    balance_cents: number | null;
    billing_period_start: string | null;
    billing_period_end: string | null;
    evaluated_at: string;
    enforcement: { desired_state: 'active' | 'inactive'; delivery_status: 'pending' | 'leased' | 'retry' | 'succeeded'; desired_generation: number; applied_generation: number } | null;
  };
}

export const PRODUCTS: [Product, string][] = [['workers', 'Workers'], ['durable_objects', 'Durable Objects']];
export const productName = (id: string) => PRODUCTS.find(([p]) => p === id)?.[1] ?? id;
export const kindName = (action: Effect) => (action === 'usage_block' ? 'limit' : 'alert');

const money = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });
export const dollars = (cents: number) => money.format(cents / 100);

/** Cents of an amount such as 50 or 12.50, or null. Counted in whole cents, so that no fraction gets lost. */
export function centsOf(text: string): number | null {
  const m = /^\$?\s*(\d{1,9})(?:\.(\d{1,2}))?$/.exec(text.trim());
  return m ? Number(m[1]) * 100 + Number((m[2] ?? '').padEnd(2, '0')) : null;
}

export interface Draft { name: string; action: Effect; product: Product; amount: string; email: string; enabled: boolean }

export const draftOf = (p?: Policy): Draft => (p ? { name: p.name, action: p.action, product: p.product_id, amount: (p.threshold_cents / 100).toFixed(2).replace(/\.00$/, ''), email: p.notification_email, enabled: p.enabled } : { name: '', action: 'notification', product: 'workers', amount: '', email: '', enabled: true });

/** Cloudflare takes only the address, without a name in front of it. */
const isAddress = (text: string) => /^[^\s@<>,;"]+@[^\s@<>,;"]+\.[^\s@<>,;".]+$/.test(text);

export function draftProblem(d: Draft): string | null {
  const cents = centsOf(d.amount);
  if (!d.name.trim()) return 'Name is required.';
  if (new TextEncoder().encode(d.name.trim()).length > 200) return 'This name is too long.';
  if (cents === null) return 'Write the amount in US dollars, such as 50 or 12.50.';
  if (cents < 1) return 'The amount must be more than zero.';
  if (d.action === 'notification' && !d.email.trim()) return 'An alert needs an email address.';
  if (d.email.trim() && !isAddress(d.email.trim())) return 'Enter one email address, such as you@example.com.';
  return null;
}

/** The whole policy, because Cloudflare replaces it and refuses fields that it does not know. */
export function policyBody(d: Draft) {
  const email = d.email.trim();
  return { action: d.action, enabled: d.enabled, name: d.name.trim(), product_id: d.product, threshold_cents: centsOf(d.amount)!, ...(email && { notification_email: email }) };
}

/** Whether this policy can stop a product. */
export const blocks = (p: { action: Effect; enabled: boolean }) => p.enabled && p.action === 'usage_block';

/** What stops, and what goes on, when the amount of a limit is reached. */
export const STOPS: Record<Product, { stops: string; stays: string }> = {
  workers: {
    stops: 'every Worker in this account stops: visitors get error 1103, and schedules, queues, email Workers and calls from other Workers do not run them.',
    stays: 'Static files that need no Worker are still served.',
  },
  durable_objects: {
    stops: 'every Durable Object in this account refuses new requests, reads and writes of its SQLite storage, and new alarms.',
    stays: 'What already runs goes on, and stored data still costs money. Alarms that are due wait. Those that are more than seven days late are deleted.',
  },
};
export const COUNTS: Record<Product, string> = {
  workers: 'Counts requests and CPU time after the included usage, without the price of the plan.',
  durable_objects: 'Counts requests, duration, and reads and writes of storage after the included usage. Stored data and the price of the plan are not counted.',
};

/** The question before a policy is saved, if the change can stop a product or lets it run again. */
export function saveQuestion(next: ReturnType<typeof policyBody>, before?: Policy): { title: string; body: string; action: string; danger: boolean } | null {
  const product = productName(next.product_id), amount = dollars(next.threshold_cents);
  const same = before && before.product_id === next.product_id;
  if (blocks(next)) {
    const stricter = !same || !blocks(before) || next.threshold_cents < before.threshold_cents;
    const spent = same ? before.current_state?.balance_cents : undefined;
    if (stricter) {
      const now = typeof spent !== 'number' ? ' What was already spent in this billing period counts too. If that is this much or more, the stop starts within minutes.' : spent >= next.threshold_cents ? ` You have already spent ${dollars(spent)} in this billing period, so this can start within minutes.` : '';
      const lost = before && !same && blocks(before) ? ` ${offQuestion(before).body}` : '';
      return { title: `Stop ${product} at ${amount}?`, body: `When ${product} costs ${amount} in one billing period, ${STOPS[next.product_id].stops}${now}${lost}`, action: before ? 'Save limit' : 'Add limit', danger: true };
    }
  }
  if (before && blocks(before) && (!blocks(next) || !same)) return offQuestion(before);
  return null;
}

/** Without a limit, a product can cost any amount. */
export function offQuestion(p: Policy, gone = false) {
  const product = productName(p.product_id);
  return { title: gone ? `Delete the limit ${p.name}?` : `Turn off the limit ${p.name}?`, body: `Nothing stops ${product} at ${dollars(p.threshold_cents)} any more, so it can cost more than that.${p.current_state?.status === 'limit_reached' ? ` ${product} starts to run again within a few minutes.` : ''}`, action: gone ? 'Delete limit' : 'Turn off limit', danger: gone };
}

export interface State { badge: string; label: string; note?: string; /** Part of the amount that is spent, up to 1. */ share?: number; spent?: number }

/** What is known about a policy now. Cloudflare says that a reached limit is no proof that the block works already. */
export function stateOf(p: Policy): State {
  const s = p.current_state;
  if (!p.enabled) return { badge: 'off', label: 'Off' };
  if (!s || s.status === 'unavailable') return { badge: 'unknown', label: 'Not known', note: 'Cloudflare did not say how much was spent.' };
  if (s.status === 'no_current_period') return { badge: 'unknown', label: 'No billing period', note: 'There is no running billing period for this product.' };
  const spent = s.balance_cents ?? undefined, share = spent === undefined ? undefined : Math.min(1, spent / p.threshold_cents);
  const { enforcement: e } = s, sent = e?.delivery_status === 'succeeded' && e.applied_generation >= e.desired_generation;
  if (s.status === 'limit_reached') {
    if (p.action === 'notification') return { badge: 'pending', label: 'Amount reached', note: `${productName(p.product_id)} keeps running.`, share, spent };
    return { badge: 'critical', label: 'Limit reached', note: e?.desired_state === 'active' && sent ? 'The block was sent to Cloudflare’s network.' : 'The block can take a few minutes to start.', share, spent };
  }
  if (e?.desired_state === 'inactive' && !sent) return { badge: 'pending', label: 'Starting again', note: 'The block can take a few minutes to end.', share, spent };
  return share !== undefined && share >= 0.8 ? { badge: 'pending', label: 'Nearly reached', share, spent } : { badge: 'active', label: 'Below', share, spent };
}

export interface Change { id: string; action: 'created' | 'updated' | 'enabled' | 'disabled' | 'deleted'; actor: string; details: { before: Policy | null; after: Policy }; occurred_at: string; policy_id: string }
export const CHANGES: Record<Change['action'], string> = { created: 'Added', updated: 'Changed', enabled: 'Turned on', disabled: 'Turned off', deleted: 'Deleted' };

/** The differences between two versions, in words. */
export function differences({ details: { before, after } }: Pick<Change, 'details'>): string[] {
  const kind = (p: Policy) => (p.action === 'usage_block' ? 'stops the product' : 'only sends mail');
  if (!before) return [`${productName(after.product_id)}, ${dollars(after.threshold_cents)}, ${kind(after)}`];
  const out: string[] = [];
  if (before.name !== after.name) out.push(`Name from “${before.name}” to “${after.name}”`);
  if (before.product_id !== after.product_id) out.push(`Product from ${productName(before.product_id)} to ${productName(after.product_id)}`);
  if (before.threshold_cents !== after.threshold_cents) out.push(`Amount from ${dollars(before.threshold_cents)} to ${dollars(after.threshold_cents)}`);
  if (before.action !== after.action) out.push(after.action === 'usage_block' ? 'Now stops the product' : 'Now only sends mail');
  if (before.notification_email !== after.notification_email) out.push(after.notification_email ? `Mail to ${after.notification_email}` : 'No mail any more');
  // Alone, this is the title of the entry already.
  if (before.enabled !== after.enabled && out.length) out.push(after.enabled ? 'Now on' : 'Now off');
  return out;
}

export interface Reached { action: Effect; balance_cents: number; threshold_cents: number; created_at: string; trigger: string; policy_version: number }
export const reachedName = ({ trigger }: Pick<Reached, 'trigger'>) => ({ limit_reached: 'Amount reached', approaching_limit: '80% reached' })[trigger] ?? trigger.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase());
