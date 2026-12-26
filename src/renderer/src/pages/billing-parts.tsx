import { ArrowUpRight, Download, ExternalLink, TriangleAlert } from 'lucide-react';
import { useState } from 'react';
import { useAccount } from '../lib/account';
import { bridge, call, enc, get, saveAs, useApi } from '../lib/api';
import { dayText, payPage, receiptName, toPay, unpaidOf, type Debt, type Invoice } from '../lib/billing';
import type { Row } from '../lib/resource';
import { Button } from '../ui/kit';
import './moving.css';
import './billing.css';

export const BILLING = 'Billing';

/** Paying, changing and buying are done in the dashboard. */
export function useBillingPage() {
  const account = useAccount();
  return () => bridge.openExternal(`https://dash.cloudflare.com/${account.id}/billing`);
}
export function OpenBilling({ label = 'Open billing in Cloudflare' }: { label?: string }) {
  const open = useBillingPage();
  return <Button onClick={open}><ArrowUpRight size={14} /> {label}</Button>;
}

/** Bills that wait for a payment. Newer ones and overdue ones are two questions, and either can be refused. */
export function useUnpaid() {
  const account = useAccount(), base = `/accounts/${account.id}/billing`;
  return useApi(['unpaid', account.id], async () => {
    const [open, debt] = await Promise.allSettled([get<{ invoices?: Invoice[] | null } | null>(`${base}/unpaid-invoice`), get<Debt | null>(`${base}/bad-debt`)]);
    if (open.status === 'rejected' && debt.status === 'rejected') throw open.reason;
    return unpaidOf(open.status === 'fulfilled' ? (open.value?.invoices ?? []) : [], debt.status === 'fulfilled' ? debt.value : null);
  });
}

/** Says what is not paid yet, and leads to the page where it can be paid. Nothing is shown if there is nothing, or if Cloudflare does not tell. */
export function UnpaidNote({ short }: { short?: boolean }) {
  const { data } = useUnpaid(), open = useBillingPage();
  if (!data?.list.length) return null;
  const { list, sums } = data, only = list.length === 1 ? list[0] : undefined, page = only && payPage(only);
  return (
    <div className="mv-warn mv-bad bl-unpaid" role="status">
      <TriangleAlert size={16} />
      <div className="grow">
        <b>{sums} {only ? 'is' : `in ${list.length} bills is`} not paid yet.</b> {only?.occurred_at && `The bill is from ${dayText(only.occurred_at)}. `}Cloudflare can end paid plans when a payment fails for more than five days.
        {!short && !only && (
          <ul className="bl-bills">
            {list.map((i, n) => { const link = payPage(i); return <li key={i.id ?? n}>{toPay(i)}{i.occurred_at && `, ${dayText(i.occurred_at)}`}{i.description && `: ${i.description}`} {link && <button type="button" className="link go" onClick={() => bridge.openExternal(link)}>Pay this one</button>}</li>; })}
          </ul>
        )}
      </div>
      <Button onClick={() => (page ? bridge.openExternal(page) : open())}><ExternalLink size={14} /> Pay in Cloudflare</Button>
    </div>
  );
}

/** In the list of bills: saves the receipt of a payment as PDF. */
export function ReceiptCell({ row }: { row: Row }) {
  const account = useAccount(), [busy, setBusy] = useState(false), bill = row as Invoice;
  if (!bill.receipt_id) return <span className="faint">{'\u2013'}</span>;
  const save = async () => {
    setBusy(true);
    await saveAs({ path: `/accounts/${account.id}/receipts/${enc(bill.receipt_id!)}/pdf` }, receiptName(bill), `${BILLING} Read`).finally(() => setBusy(false));
  };
  return <Button className="bl-receipt" busy={busy} aria-label={`Save the receipt of ${dayText(bill.occurred_at)} as PDF`} onClick={save}>{!busy && <Download size={13} />} PDF</Button>;
}

/** For the question whether there was a bill at all. */
export function useLastBill() {
  const account = useAccount();
  return useApi(['last-bill', account.id], async () => ((await call<Invoice[]>({ path: `/accounts/${account.id}/billing/history`, query: { page: 1, per_page: 10 } })).result ?? []).filter((b) => b.type === 'charge').sort((a, b) => Date.parse(b.occurred_at ?? '') - Date.parse(a.occurred_at ?? ''))[0] ?? null);
}
