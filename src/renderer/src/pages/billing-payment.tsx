import { CreditCard, TriangleAlert } from 'lucide-react';
import { useAccount } from '../lib/account';
import { CfError, get, useApi } from '../lib/api';
import { dayText, expiryOf, methodName, money, paymentProblem, type PaymentMethod } from '../lib/billing';
import { country, dash, plural } from '../lib/format';
import { Tile } from '../ui/figures';
import { Async, Badge, Card, Empty } from '../ui/kit';
import { BILLING, OpenBilling, UnpaidNote } from './billing-parts';

/** Cloudflare's answers hold far more about cards and people than a page needs. Only this is kept. */
interface Details { name: string; company?: string; address: string[]; email?: string; vat?: string }
interface Raw { next_bill_date?: string | null; first_name?: string; last_name?: string; company?: string; address?: string; address2?: string; city?: string; state?: string; zipcode?: string; country?: string; primary_email?: string; vat?: string }
interface Credits { has_record?: boolean; confirmed_balance_cents?: number; original_amount_cents?: number; currency?: string; days_remaining?: number; valid_to?: string; projected_depletion_date?: string }

const useProfilePath = () => `/accounts/${useAccount().id}/billing/profile`;
/** An account that never bought anything has no profile. */
const readProfile = (path: string) => get<Raw | null>(path).catch((error) => { if (error instanceof CfError && error.status === 404) return null; throw error; });
export function useNextBill() {
  const path = useProfilePath();
  return useApi(['next-bill', path], async () => ({ date: (await readProfile(path))?.next_bill_date ?? null }));
}
export function usePaymentMethods() {
  const account = useAccount();
  return useApi(['payment-methods', account.id], async () => ((await get<PaymentMethod[] | null>(`/accounts/${account.id}/payment-methods`, { per_page: 50 })) ?? []).map(({ id, type, last_four, expiration_date, default: used, bank_name, payment_email, nick_name }): PaymentMethod => ({ id, type, last_four, expiration_date, default: used, bank_name, payment_email, nick_name })));
}

/** How bills are paid, and to whom they are addressed. Every change is made in the dashboard. */
export function BillingPayment() {
  const account = useAccount(), path = useProfilePath();
  const next = useNextBill(), methods = usePaymentMethods();
  const details = useApi(['billing-details', account.id], async (): Promise<Details> => {
    const p = (await readProfile(path)) ?? {};
    return { name: [p.first_name, p.last_name].filter(Boolean).join(' '), company: p.company || undefined, address: [p.address, p.address2, [p.zipcode, p.city].filter(Boolean).join(' '), p.state, p.country && country(p.country) !== 'Unknown' ? country(p.country) : p.country].filter((l): l is string => !!l), email: p.primary_email || undefined, vat: p.vat || undefined };
  });
  const credits = useApi(['billing-credits', account.id], () => get<Credits | null>(`/accounts/${account.id}/billing/credits`)).data;
  const problem = methods.data && paymentProblem(methods.data, next.data?.date);
  return (
    <div className="stack">
      <UnpaidNote />
      {problem && <div className="mv-warn" role="status"><TriangleAlert size={16} /><div className="grow">{problem} Choose another one in Cloudflare.</div></div>}
      {(next.data?.date || credits?.has_record) && (
        <div className="tiles bl-tiles">
          {next.data?.date && <Tile label="Next bill" value={dayText(next.data.date)} />}
          {credits?.has_record && <Tile label="Credits left" value={money((credits.confirmed_balance_cents ?? 0) / 100, credits.currency)} note={[credits.original_amount_cents && `Of ${money(credits.original_amount_cents / 100, credits.currency)}.`, credits.valid_to && `They end on ${dayText(credits.valid_to)}${credits.days_remaining !== undefined && credits.days_remaining >= 0 ? `, in ${plural(credits.days_remaining, 'day')}` : ''}.`, credits.projected_depletion_date && `Cloudflare expects them to be used up on ${dayText(credits.projected_depletion_date)}.`].filter(Boolean).join(' ')} />}
        </div>
      )}
      <Card title="Payment methods" actions={<OpenBilling label="Change in Cloudflare" />}>
        <Async query={methods} needs={BILLING} rows={2}>
          {(list) => !list.length ? <Empty title="No payment method yet">Add a card or another way to pay in Cloudflare. Without one, you can use everything that is free.</Empty> : (
            <ul className="bl-methods">
              {list.map((m, i) => {
                const end = expiryOf(m.expiration_date), gone = end !== undefined && end <= Date.now();
                return (
                  <li key={m.id ?? i}>
                    <span className="chip-icon"><CreditCard size={14} /></span>
                    <div className="grow"><b>{methodName(m)}</b>{(m.nick_name || m.payment_email) && <div className="small muted break">{m.nick_name || m.payment_email}</div>}</div>
                    {m.expiration_date && <span className="small muted">{end === undefined ? `Expires ${m.expiration_date}` : `${gone ? 'Expired' : 'Expires'} ${new Date(end - 1).toLocaleDateString(undefined, { month: 'long', year: 'numeric', timeZone: 'UTC' })}`}</span>}
                    {gone ? <Badge status="expired" /> : m.default && <Badge status="active" label="Pays the bills" />}
                  </li>
                );
              })}
            </ul>
          )}
        </Async>
      </Card>
      <Card title="Billing address" actions={<OpenBilling label="Change in Cloudflare" />}>
        <Async query={details} needs={BILLING} rows={3}>
          {(d) => !d.name && !d.company && !d.address.length ? <Empty title="No billing address yet">Cloudflare asks for it when you buy something.</Empty> : (
            <dl className="kv-list bl-facts">
              <dt>Name</dt><dd>{[d.name, d.company].filter(Boolean).join(', ') || dash}</dd>
              <dt>Address</dt><dd>{d.address.length ? d.address.map((l, i) => <div key={i}>{l}</div>) : dash}</dd>
              {d.email && <><dt>Email</dt><dd>{d.email}</dd></>}
              {d.vat && <><dt>Tax number</dt><dd>{d.vat}</dd></>}
            </dl>
          )}
        </Async>
      </Card>
    </div>
  );
}
