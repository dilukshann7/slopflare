/** Prices of pay per crawl. Cloudflare counts in millionths of a cent, in steps of a tenth of a cent. */
const DOLLAR = 100_000_000;
const STEP = 100_000;
const MOST = 999_999_900_000;

export interface Crawl {
  enabled?: boolean;
  price_usd_microcents?: number;
  bot_overrides?: Record<string, 'charge' | 'bypass'>;
}

/** The price as text for the form, without anything that only looks exact. */
export const priceText = (microcents = 0) => (microcents / DOLLAR).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 3, useGrouping: false });

export function readPrice(text: string): number {
  if (!/^\d{1,4}(\.\d+)?$/.test(text.trim())) throw new Error('Write the price in US dollars with a dot, such as 0.01.');
  const [whole, part = ''] = text.trim().split('.');
  if (part.replace(/0+$/, '').length > 3) throw new Error('A price can have up to three digits after the dot.');
  const price = Number(whole) * DOLLAR + Number(part.padEnd(3, '0').slice(0, 3)) * STEP;
  if (price < STEP) throw new Error('The lowest price is $0.001.');
  if (price > MOST) throw new Error('The highest price is $9,999.999.');
  return price;
}

/** The first settings need every property. Later ones only what changes. */
export const crawlRequest = (now: Crawl | null, change: Crawl): { method: 'POST' | 'PATCH'; body: Crawl } => (now
  ? { method: 'PATCH', body: change }
  : { method: 'POST', body: { enabled: false, price_usd_microcents: 0, bot_overrides: {}, ...change } });

/** Stripe's words are not described, so only the clear one counts as ready. */
export const canPay = (stripe?: { connect_status?: string; stripe_account_id?: string } | null) => !!stripe?.stripe_account_id;
