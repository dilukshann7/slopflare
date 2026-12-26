import { ArrowUpRight, Info, Pencil, Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { spending } from '../data/pipelines';
import { useAccount } from '../lib/account';
import { bridge, call, CfError, enc, get, useAction, useApi } from '../lib/api';
import { ago, dateTime, num } from '../lib/format';
import { leave } from '../lib/leave';
import { usePins } from '../lib/pins';
import { go } from '../lib/route';
import { blocks, centsOf, CHANGES, COUNTS, differences, dollars, draftOf, draftProblem, kindName, offQuestion, policyBody, PRODUCTS, productName, reachedName, saveQuestion, stateOf, STOPS, type Change, type Draft, type Policy, type Reached } from '../lib/spending';
import { ask, Async, Badge, Button, Card, Dialog, Empty, Field, FormError, IconButton, Page, Segmented, Switch } from '../ui/kit';
import { RowPin } from '../ui/pin';
import { useResource } from '../ui/resource';
import { Choices } from '../ui/steps';
import { BudgetAlerts } from './billing-budget';
import './moving.css';
import { partsOf } from './section';

const NEEDS = 'Billing';
const CHANGED = 'This was changed elsewhere after you opened it. Close this window and open it again, so that the other change is not lost.';

/** Sends a change that is only made if the policy is still in this version. */
async function write(method: 'POST' | 'PUT' | 'DELETE', path: string, body?: object, version?: number) {
  try {
    return await call({ method, path, body, ...(version !== undefined && { ifMatch: `"${version}"` }) });
  } catch (error) {
    if (error instanceof CfError && error.status === 412) throw new Error(CHANGED, { cause: error });
    if (error instanceof CfError && error.status === 409) throw new Error(`This product already has a limit that is on. Change that one, or turn it off first. Cloudflare answered: ${error.message}`, { cause: error });
    throw error;
  }
}

/** Everything that can be done to one policy, from the list and from its own page. */
function usePolicies() {
  const account = useAccount();
  const { query, key, reload } = useResource(spending);
  const base = `/accounts/${account.id}/${spending.path}`, refresh = [key, ['spend', account.id]];
  const fresh = async (id: string) => {
    const now = (await reload()).rows.find((p) => p.id === id) as Policy | undefined;
    if (!now) throw new Error('This no longer exists. It may have been deleted elsewhere.');
    return now;
  };
  const turn = useAction(async ({ policy, on }: { policy: Policy; on: boolean }) => {
    const now = await fresh(policy.id);
    if (now.version !== policy.version) throw new Error('This was changed elsewhere. Look at it again, and then try once more.');
    await write('PUT', `${base}/${enc(now.id)}`, policyBody({ ...draftOf(now), enabled: on }), now.version);
  }, { success: ({ policy, on }) => `${policy.name} is ${on ? 'on' : 'off'}`, refresh, needs: NEEDS });
  const remove = useAction((policy: Policy) => write('DELETE', `${base}/${enc(policy.id)}`, undefined, policy.version), { success: (p) => `${kindName(p.action) === 'limit' ? 'Limit' : 'Alert'} deleted`, refresh, needs: NEEDS, onDone: (p) => leave(['billing', spending.id, p.id], 'billing', spending.id) });
  return {
    query, base, refresh, fresh, busy: turn.isPending || remove.isPending,
    turn: async (policy: Policy, on: boolean) => {
      const question = on ? saveQuestion(policyBody({ ...draftOf(policy), enabled: true }), policy) : policy.action === 'usage_block' ? offQuestion(policy) : null;
      if (!question || (await ask({ title: question.title, body: question.body, action: on ? 'Turn on limit' : question.action, safe: !on }))) turn.mutate({ policy, on });
    },
    remove: async (policy: Policy) => {
      const question = blocks(policy) ? offQuestion(policy, true) : { title: `Delete the ${kindName(policy.action)} ${policy.name}?`, body: policy.enabled ? `No mail is sent to ${policy.notification_email} any more.` : 'It is off now, so nothing changes for your products.', action: `Delete ${kindName(policy.action)}` };
      if (await ask(question)) remove.mutate(policy);
    },
  };
}

const Spend = ({ policy, big }: { policy: Policy; big?: boolean }) => {
  const { share, spent } = stateOf(policy);
  return (
    <div className="mv-meter">
      <span className="small">{spent === undefined ? `Of ${dollars(policy.threshold_cents)}` : `${dollars(spent)} of ${dollars(policy.threshold_cents)}`}</span>
      {share !== undefined && !big && <div className="mv-track" aria-hidden="true"><i className={share >= 1 ? 'full' : share >= 0.8 ? 'near' : undefined} style={{ width: `${share * 100}%` }} /></div>}
    </div>
  );
};

const Tabs = () => <Segmented label="Show" value={spending.id} onChange={(id) => go('billing', id)} options={partsOf('billing')} />;
const OpenSpending = () => <Button onClick={() => bridge.openExternal('https://dash.cloudflare.com/?to=/:account/billing')}><ArrowUpRight size={14} /> Open billing</Button>;

/** Spending limits: a part of Billing with forms that other billing lists do not have. */
export function Spending({ id }: { id?: string }) {
  return id ? <One key={id} id={id} /> : <All />;
}

function All() {
  const { query, turn, remove, busy } = usePolicies();
  const [form, setForm] = useState<Policy | 'new' | null>(null), pins = usePins(useAccount().id);
  const rows = query.data?.rows as Policy[] | undefined;
  const add = <Button kind="primary" onClick={() => setForm('new')}><Plus size={15} /> Add limit or alert</Button>;
  return (
    <Page title="Billing" part={spending.title} actions={<OpenSpending />}>
      <Tabs />
      <BudgetAlerts />
      <Card title={<><h2>{spending.title}</h2>{!!rows?.length && <span className="count">{num(rows.length)}</span>}</>} actions={!!rows?.length && add}>
        <Async query={query} needs="Billing Read">
          {() => !rows!.length ? <Empty title="No spending limits yet" action={add}>A limit stops Workers or Durable Objects when they cost more than you want. An alert only sends you mail.</Empty> : (
            <div className="table-wrap">
              <table>
                <thead><tr><th>Name</th><th>At this amount</th><th>Spent in this period</th><th>State</th><th>On</th><th><span className="sr">Actions</span></th></tr></thead>
                <tbody>
                  {rows!.map((p) => {
                    const state = stateOf(p);
                    return (
                      <tr key={p.id}>
                        <td><div className="cell"><button className="link" title={p.name} onClick={() => go('billing', spending.id, p.id)}>{p.name}</button></div><div className="small faint">{productName(p.product_id)}</div></td>
                        <td>{p.action === 'usage_block' ? `Stops ${productName(p.product_id)}` : 'Only sends mail'}{p.notification_email && <div className="small faint cell" title={p.notification_email}>{p.notification_email}</div>}</td>
                        <td><Spend policy={p} /></td>
                        <td><Badge status={state.badge} label={state.label} />{state.note && <div className="small faint">{state.note}</div>}</td>
                        <td><Switch label={`On: ${p.name}`} checked={p.enabled} disabled={busy} onChange={(on) => turn(p, on)} /></td>
                        <td className="end"><RowPin pin={{ name: p.name, to: ['billing', spending.id, p.id], note: p.action === 'usage_block' ? 'Spending limit' : 'Spending alert' }} pins={pins} /><IconButton label={`Edit ${p.name}`} onClick={() => setForm(p)}><Pencil size={15} /></IconButton><IconButton label={`Delete ${p.name}`} danger onClick={() => remove(p)}><Trash2 size={15} /></IconButton></td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </Async>
      </Card>
      {!!rows?.length && <p className="muted small">A limit is no exact maximum for your bill. Cloudflare counts with a delay, starts and ends a block within a few minutes, and leaves out plan prices and other products. Each period ends when your subscription renews, not at the end of the month.</p>}
      {query.data && <Activity />}
      {form && <PolicyForm policy={form === 'new' ? undefined : form} rows={rows ?? []} onClose={() => setForm(null)} />}
    </Page>
  );
}

function PolicyForm({ policy: given, rows, onClose }: { policy?: Policy; rows: Policy[]; onClose: () => void }) {
  const { base, refresh, fresh } = usePolicies();
  // As it was when the form opened. The list is loaded again meanwhile, and the entered values belong to the old version.
  const [policy] = useState(given);
  const [start] = useState(() => draftOf(policy));
  const [draft, setDraft] = useState(start);
  const [problem, setProblem] = useState<string | null>(null), [attempt, setAttempt] = useState(0);
  const set = (change: Partial<Draft>) => setDraft((d) => ({ ...d, ...change }));
  const limit = draft.action === 'usage_block', product = productName(draft.product);
  const save = useAction(async (body: ReturnType<typeof policyBody>) => {
    if (!policy) return write('POST', base, body);
    if ((await fresh(policy.id)).version !== policy.version) throw new Error(CHANGED);
    return write('PUT', `${base}/${enc(policy.id)}`, body, policy.version);
  }, { success: policy ? 'Changes saved' : limit ? 'Limit added' : 'Alert added', refresh, needs: NEEDS, inline: true, onDone: onClose });
  const submit = async () => {
    setAttempt((n) => n + 1);
    if (policy && JSON.stringify(draft) === JSON.stringify(start)) return onClose();
    const wrong = draftProblem(draft), body = !wrong && policyBody(draft);
    const twin = body && blocks(body) && rows.find((p) => p.id !== policy?.id && blocks(p) && p.product_id === body.product_id);
    setProblem(wrong ?? (twin ? `${product} already has a limit that is on: ${twin.name}. Change that one, or turn it off first.` : null));
    if (!body || twin) return;
    const question = saveQuestion(body, policy);
    if (question && !(await ask({ title: question.title, body: question.body, action: question.action, safe: !question.danger }))) return;
    save.mutate(body);
  };
  const cents = centsOf(draft.amount);
  return (
    <Dialog title={policy ? `Edit ${policy.name}` : 'Add limit or alert'} stay={save.isPending} onClose={() => { if (!save.isPending) onClose(); }} onSubmit={submit} footer={<><Button disabled={save.isPending} onClick={onClose}>Cancel</Button><Button type="submit" kind="primary" busy={save.isPending}>{policy ? 'Save' : limit ? 'Add limit' : 'Add alert'}</Button></>}>
      <Field label="Name"><input value={draft.name} maxLength={200} placeholder="Workers under 50 dollars" onChange={(e) => set({ name: e.target.value })} /></Field>
      <div className="mv-pair">
        <Field label="Product"><select value={draft.product} onChange={(e) => set({ product: e.target.value as Draft['product'] })}>{PRODUCTS.map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select></Field>
        <Field label="Amount in US dollars" hint="For one billing period"><input inputMode="decimal" value={draft.amount} placeholder="50" onChange={(e) => set({ amount: e.target.value })} /></Field>
      </div>
      <Choices label="When this amount is reached" value={draft.action} onChange={(action) => set({ action })} options={[['notification', 'Only send mail', `${product} keeps running and keeps costing money.`], ['usage_block', `Stop ${product}`, 'Until the next billing period, or until you raise the limit or turn it off.']]} />
      <Field label={limit ? 'Send email to (optional)' : 'Send email to'} hint={limit ? 'Cloudflare writes at 80% and at 100% of the amount. Without an address, nobody gets mail.' : 'Cloudflare writes at 80% and at 100% of the amount.'}><input type="text" inputMode="email" autoComplete="off" spellCheck={false} value={draft.email} placeholder="you@example.com" onChange={(e) => set({ email: e.target.value })} /></Field>
      {limit && <div className="mv-warn"><Info size={16} /><div>At {cents ? dollars(cents) : 'this amount'}, {STOPS[draft.product].stops} {STOPS[draft.product].stays}</div></div>}
      <p className="muted small">{COUNTS[draft.product]} The bill can still be higher, because Cloudflare counts with a delay.</p>
      <FormError error={problem ?? save.error} attempt={attempt} />
    </Dialog>
  );
}

const Period = ({ value, onChange }: { value: 'current_billing_cycle' | 'all'; onChange: (value: 'current_billing_cycle' | 'all') => void }) => <Segmented label="Period" value={value} onChange={onChange} options={[['current_billing_cycle', 'This billing period'], ['all', 'All']]} />;

function Activity() {
  const account = useAccount();
  const [period, setPeriod] = useState<'current_billing_cycle' | 'all'>('all'), [most, setMost] = useState(20);
  const query = useApi(['spend', account.id, 'activity', period, most], async () => {
    const res = await call<Change[]>({ path: `/accounts/${account.id}/${spending.path}/activity`, query: { limit: most, period } });
    return { rows: res.result ?? [], more: !!res.resultInfo?.cursor };
  }, { keep: true });
  return (
    <Card title="Changes" actions={<Period value={period} onChange={(p) => { setPeriod(p); setMost(20); }} />}>
      <Async query={query} rows={3} needs="Billing Read">
        {({ rows, more }) => !rows.length ? <Empty title="No changes">Whoever adds, changes or deletes a limit appears here.</Empty> : (
          <>
            <ul className="mv-lines">
              {rows.map((c) => (
                <li key={c.id}>
                  <span className="when" title={dateTime(c.occurred_at)}>{ago(c.occurred_at)}</span>
                  <div className="what"><b>{CHANGES[c.action] ?? c.action}: {c.details.after.name}</b>{differences(c).map((d) => <div key={d} className="small muted">{d}</div>)}<div className="small faint">By {c.actor || 'unknown'}</div></div>
                </li>
              ))}
            </ul>
            {more && most < 100 && <div className="table-foot"><span>Showing the last {num(rows.length)}.</span><Button onClick={() => setMost(100)}>Show more</Button></div>}
          </>
        )}
      </Async>
    </Card>
  );
}

function One({ id }: { id: string }) {
  const account = useAccount();
  const { query, turn, remove, busy } = usePolicies();
  const [editing, setEditing] = useState(false), [period, setPeriod] = useState<'current_billing_cycle' | 'all'>('current_billing_cycle');
  const rows = query.data?.rows as Policy[] | undefined, p = rows?.find((r) => r.id === id);
  const reached = useApi(['spend', account.id, 'audit', id, period], () => get<Reached[]>(`/accounts/${account.id}/${spending.path}/${enc(id)}/audit`, { limit: 100, period }), { enabled: !!p, keep: true });
  const state = p && stateOf(p), limit = p?.action === 'usage_block', until = p?.current_state?.billing_period_end;
  return (
    <Page title={p?.name ?? '\u00a0'} back={{ label: 'Spending limits', onClick: () => go('billing', spending.id) }} actions={p && <Button onClick={() => setEditing(true)}><Pencil size={14} /> Edit</Button>}>
      <Async query={query} bare needs="Billing Read">
        {() => !p || !state ? <Card><Empty title="This no longer exists">It may have been deleted since the list was loaded.</Empty></Card> : (
          <div className="stack">
            <Card title={<><h2>{productName(p.product_id)}</h2><Badge status={state.badge} label={state.label} /></>}>
              <div className="mv-pad stack tight mv-big">
                <div className="row wrap between"><span className="chart-value">{state.spent === undefined ? dollars(p.threshold_cents) : dollars(state.spent)}</span><span className="muted">{state.spent === undefined ? 'is the amount' : `of ${dollars(p.threshold_cents)}`}{until && `, period ends ${new Date(until).toLocaleDateString(undefined, { dateStyle: 'medium', timeZone: 'UTC' })}`}</span></div>
                {state.share !== undefined && <div className="mv-track" role="img" aria-label={`${Math.round(state.share * 100)}% of the amount is spent`}><i className={state.share >= 1 ? 'full' : state.share >= 0.8 ? 'near' : undefined} style={{ width: `${state.share * 100}%` }} /></div>}
                {state.note && <p>{state.note}</p>}
                <p className="muted small">{COUNTS[p.product_id]}{p.current_state?.evaluated_at && ` Checked ${ago(p.current_state.evaluated_at)}.`}</p>
              </div>
            </Card>
            <Card title="Settings">
              <div className="setting"><div className="grow"><h3>{limit ? `Stop ${productName(p.product_id)} at ${dollars(p.threshold_cents)}` : `Send mail at ${dollars(p.threshold_cents)}`}</h3><p>{limit ? <>At this amount, {STOPS[p.product_id].stops} {STOPS[p.product_id].stays}</> : `${productName(p.product_id)} keeps running and keeps costing money.`}</p></div><Switch label={`On: ${p.name}`} checked={p.enabled} disabled={busy} onChange={(on) => turn(p, on)} /></div>
              <div className="setting"><div className="grow"><h3>Mail</h3><p className="break">{p.notification_email ? `To ${p.notification_email}, at 80% and at 100% of the amount` : 'Nobody gets mail. Add an address to be told at 80% and at 100%.'}</p></div></div>
              <div className="setting"><div className="grow"><h3>Delete this {kindName(p.action)}</h3><p>{limit ? `Nothing stops ${productName(p.product_id)} then` : 'No more mail about this amount'}</p></div><Button kind="danger" disabled={busy} onClick={() => remove(p)}><Trash2 size={14} /> Delete {kindName(p.action)}</Button></div>
            </Card>
            <Card title="When it was reached" actions={<Period value={period} onChange={setPeriod} />}>
              <Async query={reached} rows={2} needs="Billing Read">
                {(list) => !list?.length ? <Empty title={period === 'all' ? 'Never reached' : 'Not reached in this period'}>Reaching 80% and 100% of the amount is recorded here.</Empty> : (
                  <>
                    <ul className="mv-lines">{list.map((r) => <li key={`${r.created_at} ${r.trigger}`}><span className="when" title={dateTime(r.created_at)}>{ago(r.created_at)}</span><div className="what"><b>{reachedName(r)}</b><div className="small muted">{dollars(r.balance_cents)} of {dollars(r.threshold_cents)}</div></div></li>)}</ul>
                    <p className="small faint mv-pad">An entry here does not prove that mail arrived or that a block worked.</p>
                  </>
                )}
              </Async>
            </Card>
          </div>
        )}
      </Async>
      {editing && p && <PolicyForm policy={p} rows={rows!} onClose={() => setEditing(false)} />}
    </Page>
  );
}
