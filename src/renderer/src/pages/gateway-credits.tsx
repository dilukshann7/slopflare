import { Coins, Download, ExternalLink, TriangleAlert } from 'lucide-react';
import { useAccount } from '../lib/account';
import { bridge, get, useApi } from '../lib/api';
import { dash, num } from '../lib/format';
import { usd } from '../lib/gateway';
import { cents, INVOICE_STATUS, lastsFor, topUp, type Balance, type Invoice, type InvoicePreview, type Spent } from '../lib/gateway-rules';
import { course, pointNames, pointNote, rangeOf, total, type RangeId } from '../lib/ranges';
import { RangePicker, Tile } from '../ui/figures';
import { Async, Badge, Button, Card, Empty, IconButton } from '../ui/kit';
import { Trend } from '../ui/trend';
import { NEEDS, useGatewayRange } from './gateway-data';
import './gateway.css';
import './gateway-rules.css';

const DOCS = 'https://developers.cloudflare.com/ai-gateway/features/unified-billing/';
const RANGES: RangeId[] = ['24h', '7d', '30d'];
const DAYS: Partial<Record<RangeId, number>> = { '24h': 1, '7d': 7, '30d': 30 };
const day = (seconds: number | undefined) => (seconds ? new Date(seconds * 1000).toLocaleDateString(undefined, { dateStyle: 'medium' }) : dash);

/** The money that pays for models without a key: what is left, where it goes, and the invoices. Buying is done in the dashboard. */
export function GatewayCredits() {
  const account = useAccount(), base = `/accounts/${account.id}/ai-gateway/billing`, key = ['ai-gateway-credits', account.id];
  const [picked, setRange] = useGatewayRange(), id = RANGES.includes(picked) ? picked : '7d';
  const balance = useApi([...key, 'balance'], () => get<Balance>(`${base}/credit-balance`));
  const spent = useApi([...key, 'spent', id], async () => {
    const range = rangeOf(id), { history } = await get<{ history: Spent[] }>(`${base}/usage-history`, { value_grouping_window: id === '30d' ? 'day' : 'hour', start_time: Date.parse(range.since), end_time: Date.parse(range.until) });
    return { range, values: course(range, history ?? [], (h) => new Date(h.start_time * 1000).toISOString(), (h) => h.aggregated_value, 'sum') };
  }, { keep: true });
  const invoices = useApi([...key, 'invoices'], () => get<{ invoices: Invoice[]; pagination?: { total_count?: number } }>(`${base}/invoice-history`, { type: 'all' }));
  // Without anything to pay, Cloudflare may not have one, so an error here is no news.
  const next = useApi([...key, 'next'], () => get<InvoicePreview | null>(`${base}/invoice-preview`).catch(() => null)).data;
  const buy = <Button kind="primary" onClick={() => bridge.openExternal(`https://dash.cloudflare.com/${account.id}/ai/ai-gateway`)}><ExternalLink size={14} /> Buy in the dashboard</Button>;
  return (
    <div className="stack">
      <div className="row wrap between gw-line">
        <p className="muted gw-about">Credits pay for models of other providers, so your apps need no key of them. Cloudflare adds 5% when you buy some. <button type="button" className="link go" onClick={() => bridge.openExternal(DOCS)}>Read more</button></p>
        {buy}
      </div>
      <Async query={balance} bare needs={NEEDS} rows={3}>
        {(b) => {
          const auto = topUp(b), days = spent.data && DAYS[spent.data.range.id], left = days ? lastsFor(b.balance, total(spent.data!.values), days) : null, card = b.payment_method;
          return (
            <div className="stack">
              {auto.problem && <div className="note-box gw-note gw-alert"><TriangleAlert size={16} /><div className="grow">{auto.problem}</div></div>}
              <div className="tiles">
                <Tile label="Balance" value={cents(b.balance)} note={b.balance < 0 ? 'More was used than was there. Cloudflare charges this at the end of the month' : b.balance === 0 ? 'Requests without a key of your own fail' : left ? `Lasts ${left}, if you spend as in the last ${spent.data!.range.label}` : 'Used for requests without a key of your own'} />
                <Tile label="Buys by itself" value={auto.on ? 'On' : 'Off'} note={auto.text} />
                <Tile label="Card" value={card?.last4 ? `\u2022\u2022\u2022\u2022 ${card.last4}` : b.has_default_payment_method ? 'Stored' : 'None'} note={card?.brand ? card.brand.charAt(0).toUpperCase() + card.brand.slice(1) : b.has_default_payment_method ? 'Not a card, or Cloudflare could not read it' : 'Add one in the dashboard to buy credits'} />
              </div>
            </div>
          );
        }}
      </Async>
      <Async query={spent} bare needs={NEEDS} rows={5}>
        {({ range, values }) => (
          <Trend wide title="Spending" icon={Coins} value={usd(total(values))} note={`Paid with credits in the last ${range.label}, over all gateways. ${pointNote(range)}`} bars points={pointNames(range)} format={usd} lines={[{ name: 'Spending', values }]} actions={<RangePicker value={id} onChange={setRange} options={RANGES} />} />
        )}
      </Async>
      {!!next?.amount_due && (
        <Card title="Next invoice" pad>
          <p><b>{cents(next.amount_due, next.currency)}</b> for {day(next.period_start)} to {day(next.period_end)}</p>
          {next.invoice_lines?.length > 0 && <ul className="small muted gw-effects">{next.invoice_lines.slice(0, 10).map((l, i) => <li key={i}>{l.description || 'Without a description'}: {cents(l.amount, next.currency)}</li>)}</ul>}
        </Card>
      )}
      <Card title={<><h2>Invoices</h2>{!!invoices.data?.invoices?.length && <span className="count">{num(invoices.data.invoices.length)}</span>}</>}>
        <Async query={invoices} needs={NEEDS}>
          {({ invoices: rows = [], pagination }) => !rows.length ? <Empty title="No invoice yet">Each time you buy credits, an invoice appears here.</Empty> : (
            <>
              <div className="table-wrap">
                <table>
                  <thead><tr><th>Date</th><th>Number</th><th>Bought</th><th>State</th><th className="num">Amount</th><th /></tr></thead>
                  <tbody>
                    {rows.map((v, i) => {
                      const [label, badge] = INVOICE_STATUS[v.status ?? 'draft'] ?? [v.status!, 'unknown'];
                      return (
                        <tr key={v.id ?? i}>
                          <td>{day(v.created)}</td>
                          <td><span className="mono">{v.id ?? dash}</span></td>
                          <td>{v.invoice_origin === 'auto' ? 'By itself' : 'By hand'}</td>
                          <td><Badge status={badge} label={label} />{v.amount_remaining > 0 && v.status === 'open' && <span className="small muted"> {cents(v.amount_remaining, v.currency)} left to pay</span>}</td>
                          <td className="num">{cents(v.amount_due, v.currency)}</td>
                          <td className="end">{v.invoice_pdf?.startsWith('https://') && <IconButton label={`Open the invoice ${v.id ?? day(v.created)} as PDF`} onClick={() => bridge.openExternal(v.invoice_pdf!)}><Download size={15} /></IconButton>}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              {(pagination?.total_count ?? 0) > rows.length && <div className="table-foot"><span>Cloudflare lists the newest {num(rows.length)} of {num(pagination!.total_count)} here.</span></div>}
            </>
          )}
        </Async>
      </Card>
    </div>
  );
}
