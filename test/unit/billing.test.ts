import { describe, expect, it } from 'vitest';
import { addedUp, budgetBody, budgetDraft, budgetProblem, componentText, currenciesOf, daysOf, expiryOf, firstDays, fixedCosts, latest, methodName, money, nextBudget, paymentProblem, payPage, periodQuery, periodsOf, productsOf, sameDays, receiptName, sameAlert, switched, toldBy, unpaidOf, type AlertPolicy, type Charge, type Subscription } from '../../src/renderer/src/lib/billing';

const at = (day: string) => Date.parse(`${day}T00:00:00Z`);
const day = (t: number) => new Date(t).toISOString().slice(0, 10);

describe('amounts', () => {
  it.each([[0, '$0.00'], [12.5, '$12.50'], [0.0003, '<$0.01'], [-15, '-$15.00'], [undefined, '\u2013'], [NaN, '\u2013']])('%s is %s', (n, text) => expect(money(n)).toBe(text));
  it('survive a currency that does not exist', () => expect(money(3, 'nonsense')).toBe('3.00 nonsense'));
});

describe('billing periods', () => {
  const sub = (anchor: string, start = anchor, end?: string) => ({ id: 's', billing_cycle_anchor_timestamp: `${anchor}T09:30:00Z`, start_timestamp: `${start}T09:30:00Z`, ...(end && { end_timestamp: `${end}T00:00:00Z` }) });
  const days = (...args: Parameters<typeof periodsOf>) => periodsOf(...args).map((p) => `${day(p.start)} ${day(p.end)}${p.running ? ' now' : ''}`);
  it('start on the same day of every month, back to the first one', () => {
    expect(days(sub('2026-08-10'), at('2026-11-04'))).toEqual(['2026-10-10 2026-11-10 now', '2026-09-10 2026-10-10', '2026-08-10 2026-09-10']);
    expect(days(sub('2026-08-10'), at('2026-11-10'))[0]).toBe('2026-11-10 2026-12-10 now');
  });
  it('go over the end of a year', () => expect(days(sub('2025-11-20'), at('2026-01-05'))).toEqual(['2025-12-20 2026-01-20 now', '2025-11-20 2025-12-20']));
  it('start at the end of a month that has no such day', () => expect(days(sub('2026-01-31'), at('2026-04-15'))).toEqual(['2026-03-31 2026-04-30 now', '2026-02-28 2026-03-31', '2026-01-31 2026-02-28']));
  it('end with the subscription', () => expect(days(sub('2026-03-05', '2026-03-05', '2026-05-12'), at('2026-11-04'))).toEqual(['2026-05-05 2026-06-05', '2026-04-05 2026-05-05', '2026-03-05 2026-04-05']));
  it('are only the last ones', () => expect(periodsOf(sub('2020-01-01'), at('2026-11-04'))).toHaveLength(13));
  it('are none without a date', () => expect(periodsOf(sub('nonsense'), at('2026-11-04'))).toEqual([]));
  it('are asked for with the day on which they start, and the running one without dates', () => {
    const [now, before] = periodsOf(sub('2026-08-10'), at('2026-11-04'));
    expect(periodQuery(now)).toBeUndefined();
    expect(periodQuery(before)).toEqual({ from: '2026-09-10', to: '2026-10-09' });
  });
  it('belong first to the subscription that runs', () => expect(latest([sub('2026-01-01', '2026-01-01', '2026-06-01'), sub('2025-01-01'), sub('2026-02-01')]).map((s) => day(Date.parse(s.start_timestamp)))).toEqual(['2026-02-01', '2025-01-01', '2026-01-01']));
});

const charge = (ServiceName: string, on: string, more: Partial<Charge> = {}): Charge => ({ ServiceName, ServiceFamilyName: 'Workers', ChargePeriodStart: `${on}T00:00:00Z`, ConsumedQuantity: 10, ConsumedUnit: 'requests', PricingQuantity: 4, PricingUnit: 'requests', BilledCost: 0.5, BillingCurrency: 'USD', ...more });

describe('usage', () => {
  it('has one line for each product and unit, the most expensive one first', () => {
    const rows = [charge('Requests', '2026-12-01'), charge('Requests', '2026-12-02'), charge('Storage', '2026-12-01', { ConsumedUnit: 'GB', PricingUnit: 'GB', BilledCost: 3 }), charge('Requests', '2026-12-02', { ConsumedUnit: 'ms', PricingUnit: 'ms', BilledCost: 0 })];
    expect(productsOf(rows).map((p) => [p.name, p.unit, p.used, p.billed, p.included, p.cost])).toEqual([['Storage', 'GB', 10, 4, 6, 3], ['Requests', 'requests', 20, 8, 12, 1], ['Requests', 'ms', 10, 4, 6, 0]]);
  });
  it('does not subtract one unit from another', () => {
    expect(productsOf([charge('Queries', '2026-12-01', { ConsumedUnit: 'GB', PricingUnit: 'Count' })])[0].included).toBeUndefined();
    expect(productsOf([charge('Queries', '2026-12-01', { ConsumedUnit: '', PricingUnit: 'Count' })])[0].included).toBe(6);
    expect(productsOf([charge('Queries', '2026-12-01', { PricingQuantity: undefined })])[0].included).toBeUndefined();
  });
  it('is never less than nothing, although Cloudflare rounds the priced part up', () => expect(productsOf([charge('Storage', '2026-12-01', { ConsumedQuantity: 12.4, PricingQuantity: 13 })])[0].included).toBe(0));
  it('keeps currencies apart', () => expect(currenciesOf([charge('a', '2026-12-01'), charge('b', '2026-12-01', { BillingCurrency: 'EUR', BilledCost: 9 }), charge('c', '2026-12-01')])).toEqual([['EUR', 9], ['USD', 1]]));
  it('has a point for each day up to today', () => {
    const period = { start: at('2026-12-01'), end: at('2027-01-01') };
    expect(daysOf(period, [], at('2026-12-03') + 5e6).points.map(day)).toEqual(['2026-12-01', '2026-12-02', '2026-12-03']);
    expect(daysOf(period, [], at('2027-02-10')).points).toHaveLength(31);
    // What Cloudflare answers with is never left out, also if its period started on another day.
    expect(daysOf(period, [charge('a', '2026-11-30')], at('2026-12-02')).points.map(day)).toEqual(['2026-11-30', '2026-12-01', '2026-12-02']);
  });
  it('is compared with as many days of the period before', () => expect(firstDays([charge('a', '2026-11-01'), charge('a', '2026-11-03'), charge('a', '2026-11-04')], { start: at('2026-11-01') }, 3)).toHaveLength(2));
  it('is compared only by days that are over and counted', () => {
    const rows = (from: string, days: number, cost: number) => Array.from({ length: days }, (_, i) => ({ ...charge('a', new Date(at(from) + i * 86_400_000).toISOString().slice(0, 10)), BilledCost: cost }));
    const before = { rows: rows('2026-11-02', 30, 1), period: { start: at('2026-11-02') } }, start = { start: at('2026-12-02') }, now = at('2026-12-04') + 36e6, all = () => true;
    // Cloudflare has not counted today yet, or only a part of it.
    expect(sameDays(rows('2026-12-02', 2, 1), start, before, all, now)).toEqual({ days: 2, now: 2, before: 2 });
    expect(sameDays([...rows('2026-12-02', 2, 1), ...rows('2026-12-04', 1, 0.3)], start, before, all, now)).toEqual({ days: 2, now: 2, before: 2 });
    // Yesterday can be missing too.
    expect(sameDays(rows('2026-12-02', 1, 3), start, before, all, now)).toEqual({ days: 1, now: 3, before: 1 });
    expect(sameDays(rows('2026-12-02', 1, 1), start, before, all, at('2026-12-02') + 36e6)).toBeUndefined();
    // A day without costs of the chosen product was still counted.
    expect(sameDays([...rows('2026-12-02', 1, 1), { ...charge('b', '2026-12-03'), BilledCost: 5 }], start, before, (r) => r.ServiceName !== 'b', now)).toMatchObject({ days: 2, now: 1 });
  });
  it('adds up', () => expect(addedUp([1, 0, 2.5])).toEqual([1, 1, 3.5]));
});

describe('subscriptions', () => {
  const sub = (price: number, frequency: string, state = 'Paid', currency = 'USD'): Subscription => ({ id: `${price}`, price, frequency, state, currency });
  it('are added up by how often they are paid, without those that end', () => {
    expect(fixedCosts([sub(84, 'yearly'), sub(25, 'monthly'), sub(5, 'monthly'), sub(0, 'monthly', 'Trial'), sub(9, 'monthly', 'Cancelled')])).toEqual([{ frequency: 'monthly', text: '$30.00 a month' }, { frequency: 'yearly', text: '$84.00 a year' }]);
    expect(fixedCosts([])).toEqual([]);
  });
  it('say what their parts are set to', () => {
    expect(componentText({ kind: 'enum', value: 1 })).toBe('On');
    expect(componentText({ kind: 'enum', value: 0 })).toBe('Off');
    expect(componentText({ kind: 'enum', value: 3 })).toBe('3');
    expect(componentText({ kind: 'usage', value: 0 })).toBe('By usage');
    expect(componentText({ kind: 'sum', value: 25, default: 20 })).toBe('25, 20 of them included');
    expect(componentText({ kind: 'sum', value: 20, default: 20 })).toBe('20');
  });
});

describe('bills', () => {
  const bill = (id: string, amount_to_pay: number, days = 1) => ({ id, amount: 99, amount_to_pay, currency: 'USD', occurred_at: `2026-12-0${days}T00:00:00Z` });
  it('that are not paid are counted once, oldest first', () => {
    const { list, sums } = unpaidOf([bill('b', 15, 5), bill('done', 0)], { total_debt_amount: 40, invoices: [bill('a', 25, 2), bill('b', 15, 5)] });
    expect([list.map((i) => i.id), sums]).toEqual([['a', 'b'], '$40.00']);
  });
  it('are named even if Cloudflare tells only the sum', () => expect(unpaidOf([], { total_debt_amount: 12, invoices: null })).toMatchObject({ list: [{ description: 'Overdue balance' }], sums: '$12.00' }));
  it('are none if everything is paid', () => expect(unpaidOf([bill('x', 0)], { total_debt_amount: 0 }).list).toEqual([]));
  it('lead only to safe addresses', () => {
    expect(payPage({ hosted_invoice_url: 'https://pay.example.com/1' })).toBe('https://pay.example.com/1');
    for (const bad of ['http://pay.example.com', 'javascript:alert(1)', undefined]) expect(payPage({ hosted_invoice_url: bad })).toBeNull();
  });
  it('have receipts with a date in their name', () => expect(receiptName({ occurred_at: '2026-12-14T10:00:00Z', receipt_id: 'r' })).toBe('cloudflare-receipt-2026-12-14.pdf'));
});

describe('payment methods', () => {
  it.each([['12/2027', '2028-01-01'], ['3/27', '2027-04-01'], ['2027-03', '2027-04-01'], ['2027-03-31T00:00:00Z', '2027-04-01']])('expire at the end of %s', (text, end) => expect(day(expiryOf(text)!)).toBe(end));
  it.each(['', undefined, 'soon', '14/2027'])('with the date %s say nothing', (text) => expect(expiryOf(text)).toBeUndefined());
  const card = (expiration_date: string, used = true) => ({ type: 'CREDIT_CARD', last_four: '4242', expiration_date, default: used });
  const now = at('2026-12-10');
  it('are a problem before the next bill cannot be paid', () => {
    expect(paymentProblem([card('11/2026')], '2026-12-20T00:00:00Z', now)).toContain('has expired');
    expect(paymentProblem([card('12/2026')], '2027-01-03T00:00:00Z', now)).toContain('expires before the next bill');
    expect(paymentProblem([card('12/2026')], '2026-12-20T00:00:00Z', now)).toBeNull();
    expect(paymentProblem([card('11/2026', false), card('12/2030')], '2026-12-20T00:00:00Z', now)).toBeNull();
    expect(paymentProblem([card('12/2030', false)], null, now)).toContain('default');
    expect(paymentProblem([], null, now)).toBeNull();
  });
  it('have a name', () => {
    expect(methodName(card('12/2030'))).toBe('Card ending 4242');
    expect(methodName({ type: 'SEPA_DEBIT', bank_name: 'Sample Bank', last_four: '0001' })).toBe('SEPA direct debit Sample Bank ending 0001');
    expect(methodName({ type: 'PAYPAL' })).toBe('PayPal');
  });
});

describe('budget alerts', () => {
  const alert: AlertPolicy = { id: 'a', name: 'Costs', description: 'Look', alert_type: 'billing_budget_alert', enabled: false, alert_interval: '24h', filters: { total_spend_dollars: ['50'], other: ['x'] }, mechanisms: { email: [{ id: 'a@example.com' }], webhooks: [{ id: 'w' }] } };
  it('keep everything that the form does not show', () => {
    expect(budgetBody({ ...budgetDraft(alert), amount: '75.5', emails: 'a@example.com\nb@example.com' }, alert)).toEqual({ name: 'Costs', description: 'Look', alert_type: 'billing_budget_alert', enabled: false, alert_interval: '24h', filters: { total_spend_dollars: ['75.5'], other: ['x'] }, mechanisms: { email: [{ id: 'a@example.com' }, { id: 'b@example.com' }], webhooks: [{ id: 'w' }] } });
    const { id: _id, ...same } = alert;
    expect(budgetBody(budgetDraft(alert), alert)).toEqual(same);
    expect(switched(alert, true)).toEqual({ ...same, enabled: true });
  });
  it('start turned on', () => expect(budgetBody({ name: ' New ', note: '', amount: '10', emails: 'a@example.com' })).toEqual({ name: 'New', description: '', alert_type: 'billing_budget_alert', enabled: true, filters: { total_spend_dollars: ['10'] }, mechanisms: { email: [{ id: 'a@example.com' }] } }));
  it.each<[string, Partial<ReturnType<typeof budgetDraft>>, RegExp | null]>([['everything', {}, null], ['no name', { name: ' ' }, /name/], ['no amount', { amount: 'lots' }, /US dollars/], ['nothing', { amount: '0' }, /more than zero/], ['a wrong address', { emails: 'a@example.com, me' }, /“me”/], ['nobody', { emails: '' }, /at least one/]])('with %s are checked', (_what, change, problem) => {
    const text = budgetProblem({ name: 'a', note: '', amount: '5', emails: 'a@example.com', ...change });
    if (problem) expect(text).toMatch(problem); else expect(text).toBeNull();
  });
  it('need no mail if another service gets them', () => expect(budgetProblem({ ...budgetDraft(alert), emails: '' }, alert)).toBeNull());
  it('tell the next amount that is not reached', () => {
    const list = [50, 200, 100].map((n): AlertPolicy => ({ ...alert, id: `${n}`, enabled: n !== 100, filters: { total_spend_dollars: [`${n}`] } }));
    expect([10, 60, 500].map((cost) => nextBudget(list, cost)?.id)).toEqual(['50', '200', '200']);
    expect(nextBudget([], 5)).toBeUndefined();
  });
  it('say who is told', () => expect(toldBy(alert)).toBe('a@example.com, 1 other service'));
  it('notice a change by somebody else', () => {
    expect(sameAlert(alert, structuredClone(alert))).toBe(true);
    expect(sameAlert(alert, { ...alert, enabled: true })).toBe(false);
  });
});
