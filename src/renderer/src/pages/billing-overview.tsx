import { BellPlus, Coins, Download, TriangleAlert } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { SECTIONS } from '../data/resources';
import { useAccount } from '../lib/account';
import { bridge, get, useApi } from '../lib/api';
import { addedUp, budgetOf, costOf, currenciesOf, dayText, daysOf, fixedCosts, latest, money, nextBudget, paymentProblem, periodQuery, periodsOf, periodText, productsOf, quantity, sameDays, type Charge, type Period, type Subscription, type UsageInfo } from '../lib/billing';
import { dash, num } from '../lib/format';
import { course, pointNames, split, top } from '../lib/ranges';
import { toCsv } from '../lib/resource';
import { go } from '../lib/route';
import { change } from '../lib/worker';
import { BarList } from '../ui/chart';
import { Tile } from '../ui/figures';
import { Async, Badge, Button, Card, Empty, ErrorBox, Segmented } from '../ui/kit';
import { useResource } from '../ui/resource';
import { toast } from '../ui/toast';
import { Trend } from '../ui/trend';
import { BudgetForm, useBudgets } from './billing-budget';
import { BILLING, OpenBilling, UnpaidNote, useLastBill } from './billing-parts';
import { useNextBill, usePaymentMethods } from './billing-payment';

const USAGE = 'billable-usage';
const byDay = (r: Charge) => r.ChargePeriodStart;

/** The daily costs of one period. Without a period, Cloudflare answers for the one that runs. */
function useCosts(period: Period | undefined, enabled: boolean) {
  const account = useAccount(), query = period && periodQuery(period);
  return useApi(['usage-costs', account.id, query?.from ?? 'now'], async () => ({ period, rows: (await get<Charge[] | null>(`/accounts/${account.id}/${USAGE}`, query)) ?? [] }), { enabled, keep: true });
}

/** What the account costs: usage by day and product first, then everything that comes again and again. */
export function BillingOverview() {
  const account = useAccount();
  const info = useApi(['usage-costs', account.id, 'info'], () => get<UsageInfo>(`/accounts/${account.id}/${USAGE}/info`));
  const [picked, setPicked] = useState(''), [at, setAt] = useState(0);
  const subs = latest(info.data?.subscriptions ?? []), sub = subs.find((s) => s.id === picked) ?? subs[0];
  const periods = sub ? periodsOf(sub) : [], period = periods[at];
  const denied = !info.data && !!info.error?.denied, ready = !info.isPending && !denied && info.data?.covered !== false;
  const now = useCosts(periods[0], ready), shown = useCosts(period, ready), before = useCosts(periods[at + 1], ready && !!periods[at + 1]);
  const mine = (rows: Charge[] = []) => (subs.length > 1 ? rows.filter((r) => !r.SubscriptionId || r.SubscriptionId === sub.id) : rows);
  const running = now.data && costOf(mine(now.data.rows));
  const choose = periods.length > 1 && <select aria-label="Billing period" value={at} onChange={(e) => setAt(Number(e.target.value))}>{periods.map((p, i) => <option key={p.start} value={i}>{periodText(p)}</option>)}</select>;
  const which = subs.length > 1 && <select aria-label="Subscription" value={sub.id} onChange={(e) => { setPicked(e.target.value); setAt(0); }}>{subs.map((s) => <option key={s.id} value={s.id}>{s.end_timestamp ? `Until ${dayText(s.end_timestamp)}` : `Since ${dayText(s.start_timestamp)}`}</option>)}</select>;
  const tiles = <Tiles running={info.data?.covered === false ? undefined : running} />;
  return (
    <div className="stack">
      <UnpaidNote />
      <CardNote />
      {denied ? <ErrorBox bare error={info.error!} needs={BILLING} retry={() => info.refetch()} /> : info.data?.covered === false ? (
        <Card><Empty title="Cloudflare shows no daily costs for this account" action={<OpenBilling />}>This is so for accounts with a contract, which get their bills in another way.</Empty></Card>
      ) : (
        <Async query={shown} bare needs={BILLING} rows={7}>
          {({ rows, period: of }) => <Costs rows={mine(rows)} period={of} before={of && before.data?.period && before.data.period.end === of.start ? { rows: mine(before.data.rows), period: before.data.period } : undefined} actions={<>{which}{choose}</>}>{tiles}</Costs>}
        </Async>
      )}
      {(!ready || !shown.data) && tiles}
      <p className="muted small">The costs of usage are those that go on the next bill. Cloudflare counts them once a day, so today can still be missing. Taxes are not part of them.</p>
    </div>
  );
}

/** The chart and the products of one period. */
function Costs({ rows, period, before, actions, children }: { rows: Charge[]; period?: Period; before?: { rows: Charge[]; period: Period }; actions: ReactNode; /** Between the chart and the products. */ children: ReactNode }) {
  const [view, setView] = useState<'day' | 'sum'>('day'), [chosenFamily, setFamily] = useState(''), [chosenZone, setZone] = useState(''), [product, setProduct] = useState('');
  // Another period may not have them.
  const families = [...new Set(rows.map((r) => r.ServiceFamilyName ?? '').filter(Boolean))].sort(), family = families.includes(chosenFamily) ? chosenFamily : '', zone = rows.some((r) => r.ZoneName === chosenZone) ? chosenZone : '';
  const { budgets } = useBudgets();
  if (!rows.length) return (
    <div className="stack">
      <Card title="Cost of usage" actions={actions}>
        <Empty title={period && !period.running ? 'Nothing was used in this period' : 'Nothing costs by usage so far'}>Products such as Workers, R2 and Images appear here as soon as they are used.</Empty>
      </Card>
      {children}
    </div>
  );
  const [[currency], ...others] = currenciesOf(rows), start = Date.parse(rows[0].BillingPeriodStart ?? ''), span = period ?? { start: Number.isNaN(start) ? Date.now() : start, end: Date.now() + 1, running: true };
  const range = daysOf(span, rows), cash = (n: number) => money(n, currency);
  const fits = (r: Charge) => (r.BillingCurrency || 'USD') === currency && (!family || r.ServiceFamilyName === family) && (!zone || r.ZoneName === zone);
  const products = productsOf(rows.filter(fits)), only = products.find((p) => p.id === product);
  const filter = (r: Charge) => fits(r) && (!only || (r.ServiceName === only.name && (r.ConsumedUnit ?? '') === only.unit));
  const seen = rows.filter(filter), cost = costOf(seen);
  const old = before && (span.running ? sameDays(rows, span, before, filter) : { days: 0, now: cost, before: costOf(before.rows.filter(filter)) });
  const total = course(range, seen, byDay, (r) => r.BilledCost, 'sum'), parts = split(range, seen, byDay, (r) => r.ServiceName, (r) => r.BilledCost);
  const narrowed = [only?.name, !only && family, zone].filter(Boolean).join(', ');
  // An alert counts everything, so it belongs only to the sum of everything.
  const budget = !narrowed && span.running && view === 'sum' ? nextBudget(budgets ?? [], cost) : undefined;
  const lines = view === 'day' ? (parts.length ? parts : [{ name: 'Cost', values: total }]) : [{ name: 'Cost since the period started', values: addedUp(total) }, ...(budget ? [{ name: `Budget alert at ${money(budgetOf(budget))}`, values: total.map(() => budgetOf(budget)), color: 'var(--series-3)' }] : [])];
  const zones = top(rows.filter((r) => (r.BillingCurrency || 'USD') === currency && (!family || r.ServiceFamilyName === family)), (r) => r.ZoneName || '', (r) => r.BilledCost).filter((z) => z.label);
  const showAll = () => { setFamily(''); setZone(''); setProduct(''); };
  const save = async () => {
    const text = toCsv([['Day (UTC)', 'Product', 'Group', 'Domain', 'Used', 'Unit', 'Billed', 'Cost', 'Currency'], ...rows.filter(filter).map((r) => [byDay(r).slice(0, 10), r.ServiceName, r.ServiceFamilyName, r.ZoneName, r.ConsumedQuantity, r.ConsumedUnit, r.PricingQuantity, r.BilledCost, r.BillingCurrency])]);
    const res = await bridge.saveText(text, `costs-${range.firstDay}-to-${range.lastDay}.csv`);
    if (res?.ok) toast.ok(`Saved to ${res.path}`);
    else if (res) toast.error(res.error ?? 'Could not save the file');
  };
  return (
    <div className="stack">
      <Trend
        wide title="Cost of usage" icon={Coins} value={cash(cost)} delta={old && change(old.now, old.before)} points={pointNames(range)} format={cash} bars={view === 'day'} lines={lines}
        note={<>{narrowed ? `Only ${narrowed}, ` : ''}{narrowed ? 'since' : 'Since'} {dayText(span.start)}{span.running ? `. The period ends on ${dayText(span.end)}.` : `, until ${dayText(span.end - 86_400_000)}.`}{old && (span.running ? ` The first ${old.days === 1 ? 'day' : `${old.days} days`} cost ${cash(old.now)}, and ${cash(old.before)} in the period before.` : ` ${cash(old.before)} in the period before.`)}{others.length > 0 && ` Also ${others.map(([c, n]) => money(n, c)).join(' and ')}.`}</>}
        actions={<>{actions}<Segmented label="Costs" value={view} onChange={setView} options={[['day', 'By day'], ['sum', 'Added up']]} /></>}
      />
      {children}
      <div className={zones.length ? 'bl-pair' : 'stack'}>
        <Card
          title={<><h2>Products</h2><span className="count">{num(products.length)}</span></>}
          actions={<>
            {(only || family || zone) && <Button onClick={showAll}>Show all</Button>}
            {families.length > 1 && <select aria-label="Group of products" value={family} onChange={(e) => { setFamily(e.target.value); setProduct(''); }}><option value="">All groups</option>{families.map((f) => <option key={f}>{f}</option>)}</select>}
            <Button onClick={save}><Download size={14} /> Export CSV</Button>
          </>}
        >
          <div className="table-wrap">
            <table>
              <thead><tr><th>Product</th><th className="num">Used</th><th className="num">Included</th><th className="num">Billed</th><th className="num">Cost</th></tr></thead>
              <tbody>
                {products.map((p) => (
                  <tr key={p.id} className={only && only !== p ? 'bl-quiet' : undefined}>
                    <td><div className="cell"><button type="button" className="link" aria-pressed={only === p} title={only === p ? 'Show all products again' : `Show only ${p.name} in the chart`} onClick={() => setProduct(only === p ? '' : p.id)}>{p.name}</button></div>{p.family && p.family !== p.name && <div className="small faint cell">{p.family}</div>}</td>
                    <td className="num">{quantity(p.used, p.unit)}</td>
                    <td className="num">{p.included === undefined ? <span className="faint">{dash}</span> : p.billed ? num(p.included) : p.used ? 'All of it' : dash}</td>
                    <td className="num">{p.billed ? num(p.billed) : <span className="faint">{dash}</span>}</td>
                    <td className="num"><b className="bl-cost">{cash(p.cost)}</b></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
        {zones.length > 0 && <BarList title="Cost by domain" items={zones} format={cash} empty="" onPick={(z) => setZone(zone === z.label ? '' : z.label)} pickLabel={zone ? 'Choose' : 'Show only'} />}
      </div>
    </div>
  );
}

/** Says it before a payment fails. */
function CardNote() {
  const next = useNextBill().data, methods = usePaymentMethods().data, problem = methods && paymentProblem(methods, next?.date);
  if (!problem) return null;
  return <div className="mv-warn" role="status"><TriangleAlert size={16} /><div className="grow">{problem}</div><Button onClick={() => go('billing', 'payment')}>Payment methods</Button></div>;
}

const More = ({ to, children }: { to: string; children: ReactNode }) => <button type="button" className="link go" onClick={() => go('billing', to)}>{children}</button>;

function Tiles({ running }: { /** What the usage of the running period costs. */ running?: number }) {
  const list = useResource(SECTIONS.billing[0]).query, next = useNextBill(), last = useLastBill(), { query: alerts, budgets } = useBudgets();
  const [adding, setAdding] = useState(false);
  const fixed = fixedCosts((list.data?.rows ?? []) as Subscription[]), budget = budgets && nextBudget(budgets, running ?? 0), amount = budget && budgetOf(budget);
  const wait = (q: { isPending: boolean }) => (q.isPending ? '\u00a0' : dash);
  const [first, unit] = (fixed[0]?.text ?? '').split(/ (.+)/);
  return (
    <div className="tiles bl-tiles">
      <Tile label="Subscriptions" value={fixed.length ? <>{first} <small>{unit}</small></> : list.data ? 'None' : wait(list)} note={<>{fixed.slice(1).map((f) => `And ${f.text}. `)}{list.data?.rows.length ? <More to="subscriptions">See all {num(list.data.rows.length)}</More> : list.error && !list.data ? 'Could not be loaded' : ''}</>} />
      <Tile label="Next bill" value={next.data?.date ? dayText(next.data.date, false) : wait(next)} note={next.data?.date ? <More to="payment">How it is paid</More> : next.data ? 'Cloudflare names no date' : next.error ? 'Could not be loaded' : ''} />
      {(running !== undefined || !!budgets?.length) && (
        <Tile label="Budget alert" value={amount ? money(amount) : budgets ? 'None' : wait(alerts)} note={amount ? <span className="stack bl-budget">
          {running !== undefined && <><span className="mv-track" aria-hidden="true"><i className={running >= amount ? 'full' : running >= amount * 0.8 ? 'near' : undefined} style={{ width: `${Math.min(100, (running / amount) * 100)}%` }} /></span><span>{running >= amount ? 'Reached in this period' : `${money(amount - running)} until then`}</span></>}
          <More to="spending">All alerts and limits</More>
        </span> : budgets ? <button type="button" className="link go bl-add" onClick={() => setAdding(true)}><BellPlus size={13} /> Add one</button> : alerts.error ? 'Needs the permission Notifications' : ''} />
      )}
      <Tile label="Last bill" value={last.data ? money(last.data.amount, last.data.currency) : last.data === null ? 'None' : wait(last)} note={last.data ? <span className="row bl-last"><span>{dayText(last.data.occurred_at)}</span>{last.data.status && <Badge status={last.data.status} />}<More to="bills">All bills</More></span> : last.error ? 'Could not be loaded' : ''} />
      {adding && <BudgetForm onClose={() => setAdding(false)} />}
    </div>
  );
}
