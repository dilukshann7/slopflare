import { BellPlus, Pencil, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { SECTIONS } from '../data/resources';
import { useAccount } from '../lib/account';
import { call, enc, useAction } from '../lib/api';
import { budgetBody, budgetDraft, budgetOf, budgetProblem, budgetsOf, money, sameAlert, switched, toldBy, type AlertPolicy, type BudgetDraft } from '../lib/billing';
import { num } from '../lib/format';
import { usePins } from '../lib/pins';
import { useWantedRow } from '../lib/wanted';
import { ask, Async, Button, Card, Empty, Field, IconButton, Switch } from '../ui/kit';
import { RowPin } from '../ui/pin';
import { useResource } from '../ui/resource';
import { EditDialog } from './media-parts';
import './moving.css';

const ALERTS = SECTIONS.notifications.find((r) => r.id === 'alerts')!;
const NEEDS = 'Notifications', ROW = 'budget-alerts';

/** Budget alerts are notifications of one kind, so they come from the same list as the page with all notifications. */
export function useBudgets(enabled = true) {
  const { query, key, resolve, reload } = useResource(ALERTS, undefined, enabled);
  const base = resolve(ALERTS.path);
  /** The alert as it is now. Stops if somebody else changed it after the person saw it. */
  const fresh = async (seen: AlertPolicy, then = 'It is loaded again, so look at it first.') => {
    const now = (await reload()).rows.find((r) => r.id === seen.id) as AlertPolicy | undefined;
    if (!now) throw new Error('This alert no longer exists. It may have been deleted elsewhere.');
    if (!sameAlert(seen, now)) throw new Error(`This alert was changed elsewhere after you opened it, so nothing was saved. ${then}`);
    return now;
  };
  return { query, key, base, fresh, budgets: query.data && budgetsOf(query.data.rows as unknown as AlertPolicy[]) };
}

/** Alerts for everything that costs by usage. They only send mail. */
export function BudgetAlerts() {
  const { query, key, base, fresh, budgets } = useBudgets();
  const [form, setForm] = useState<AlertPolicy | 'new' | null>(null), pins = usePins(useAccount().id);
  useWantedRow(ROW, { rows: budgets, loading: query.isFetching, idOf: (b) => b.id, noun: 'budget alert' }, setForm);
  const turn = useAction(async ({ alert, on }: { alert: AlertPolicy; on: boolean }) => call({ method: 'PUT', path: `${base}/${enc(alert.id)}`, body: switched(await fresh(alert), on) }), { success: ({ alert, on }) => `${alert.name} is ${on ? 'on' : 'off'}`, refresh: [key], needs: NEEDS });
  const remove = useAction((alert: AlertPolicy) => call({ method: 'DELETE', path: `${base}/${enc(alert.id)}` }), { success: 'Budget alert deleted', refresh: [key], needs: NEEDS });
  const askRemove = async (alert: AlertPolicy) => {
    if (await ask({ title: `Delete the budget alert ${alert.name}?`, body: `Nobody is told any more when your usage costs ${money(budgetOf(alert))}.`, action: 'Delete budget alert' })) remove.mutate(alert);
  };
  const add = <Button kind="primary" onClick={() => setForm('new')}><BellPlus size={15} /> Add budget alert</Button>;
  return (
    <Card title={<><h2>Budget alerts</h2>{!!budgets?.length && <span className="count">{num(budgets.length)}</span>}</>} actions={!!budgets?.length && add}>
      <Async query={query} needs={NEEDS} rows={2}>
        {() => !budgets!.length ? <Empty title="No budget alert yet" action={add}>Cloudflare can send you mail as soon as the usage of the whole account costs more than you want. Nothing is stopped.</Empty> : (
          <>
            <div className="table-wrap">
              <table>
                <thead><tr><th>Name</th><th className="num">At this amount</th><th>Tells</th><th>On</th><th><span className="sr">Actions</span></th></tr></thead>
                <tbody>
                  {budgets!.map((b) => (
                    <tr key={b.id}>
                      <td><div className="cell" title={b.name}>{b.name}</div>{b.description && <div className="small faint cell" title={b.description}>{b.description}</div>}</td>
                      <td className="num">{money(budgetOf(b))}</td>
                      <td><div className="cell" title={toldBy(b)}>{toldBy(b) || <span className="faint">Nobody</span>}</div></td>
                      <td><Switch label={`On: ${b.name}`} checked={b.enabled} disabled={turn.isPending} onChange={(on) => turn.mutate({ alert: b, on })} /></td>
                      <td className="end"><RowPin pin={{ name: b.name, to: ['billing', 'spending'], note: 'Budget alert', row: { list: ROW, id: b.id } }} pins={pins} /><IconButton label={`Edit ${b.name}`} onClick={() => setForm(b)}><Pencil size={15} /></IconButton><IconButton label={`Delete ${b.name}`} danger disabled={remove.isPending} onClick={() => askRemove(b)}><Trash2 size={15} /></IconButton></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="muted small mv-pad">Cloudflare writes once in each billing period, when the usage of all products together reaches the amount. Subscriptions do not count.</p>
          </>
        )}
      </Async>
      {form && <BudgetForm alert={form === 'new' ? undefined : form} onClose={() => setForm(null)} />}
    </Card>
  );
}

export function BudgetForm({ alert: given, onClose }: { alert?: AlertPolicy; onClose: () => void }) {
  const { key, base, fresh } = useBudgets();
  // As it was when the form opened. The list is loaded again meanwhile.
  const [alert] = useState(given), [start] = useState(() => budgetDraft(given)), [draft, setDraft] = useState(start);
  const set = (change: Partial<BudgetDraft>) => setDraft((d) => ({ ...d, ...change }));
  const others = (alert?.mechanisms?.webhooks?.length ?? 0) + (alert?.mechanisms?.pagerduty?.length ?? 0);
  return (
    <EditDialog
      title={alert ? `Edit ${alert.name}` : 'Add budget alert'} action={alert ? 'Save' : 'Add budget alert'} needs={NEEDS} success={alert ? 'Changes saved' : 'Budget alert added'} refresh={[key]} onClose={onClose}
      problem={() => budgetProblem(draft, alert)} body={() => (alert && JSON.stringify(draft) === JSON.stringify(start) ? null : draft)}
      save={async (d) => (alert ? call({ method: 'PUT', path: `${base}/${enc(alert.id)}`, body: budgetBody(d, await fresh(alert, 'Close this window and open it again, so that the other change is not lost.')) }) : call({ method: 'POST', path: base, body: budgetBody(d) }))}
    >
      <div className="mv-pair">
        <Field label="Name"><input value={draft.name} maxLength={200} placeholder="More than usual" onChange={(e) => set({ name: e.target.value })} /></Field>
        <Field label="Amount in US dollars" hint="For one billing period"><input inputMode="decimal" value={draft.amount} placeholder="50" onChange={(e) => set({ amount: e.target.value })} /></Field>
      </div>
      <Field label="Send email to" hint={others ? 'One address per line. The other services that get this alert stay as they are.' : 'One address per line'}><textarea rows={2} value={draft.emails} spellCheck={false} placeholder="you@example.com" onChange={(e) => set({ emails: e.target.value })} /></Field>
      <Field label="Note (optional)"><input value={draft.note} onChange={(e) => set({ note: e.target.value })} /></Field>
      <p className="muted small">Cloudflare adds up what the usage of all products costs. Nothing is stopped when the amount is reached. To stop Workers or Durable Objects, add a spending limit.</p>
    </EditDialog>
  );
}
