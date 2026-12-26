import { FlaskConical, Pencil, Plus, Trash2, TriangleAlert } from 'lucide-react';
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useAccount } from '../lib/account';
import { bridge, call, enc, explain, get, getAll, settled, useAction, useApi } from '../lib/api';
import { dateTime, num, percent } from '../lib/format';
import { PROVIDERS, usd, type Gateway } from '../lib/gateway';
import {
  actionText, join, nameOfProvider, NEW_POLICY, nextReset, PERIODS, policyBody, policyChanges, policyEffects, policyForm, policyFromJson, policyState, readLabels, samePolicy, sharesBudget, simulatedText, WHO, whatText, whoText,
  type Policy, type PolicyBody, type PolicyForm, type PolicyUsage, type Simulated, type Who,
} from '../lib/gateway-rules';
import { splitModel } from '../lib/gateway-routes';
import { useWantedRow } from '../lib/wanted';
import { BarList } from '../ui/chart';
import { ask, Async, Badge, Button, Card, Dialog, Empty, Field, FormError, IconButton, Switch } from '../ui/kit';
import { RowPin } from '../ui/pin';
import { toast } from '../ui/toast';
import { NEEDS, type GatewayTabProps } from './gateway-data';
import { Effects, ModelList, SaveDialog, useCustomProviders, useOf, useRowPin } from './gateway-parts';

const DOCS = 'https://developers.cloudflare.com/ai-gateway/features/policies/';
const ROW = 'gateway-policies';
const MOST = 100;
/** How many budgets are asked for by themselves. The others show theirs when they are opened. */
const COUNTED = 12;

type Open = { kind: 'form' | 'details'; row?: Policy } | { kind: 'test' } | null;

/** Who may use which models, and for how much money. */
export function GatewayPolicies({ gateway: g }: GatewayTabProps) {
  const account = useAccount(), { path, key, query } = useOf<Policy>(g.id, 'policies'), drafts = useOf<Policy>(g.id, 'policy_drafts').query.data ?? [], custom = useCustomProviders();
  const [open, setOpen] = useState<Open>(null);
  const pinOf = useRowPin(g.id, 'policies', ROW, 'Policy');
  useWantedRow(ROW, { rows: query.data, loading: query.isFetching, idOf: (p) => p.id, noun: 'policy' }, (row) => setOpen({ kind: 'details', row }));
  const names = (slug: string) => nameOfProvider(slug, custom), list = query.data ?? [], usageKey = ['ai-gateway-policy-usage', account.id, g.id];
  const turn = useAction(({ row, on }: { row: Policy; on: boolean }) => call({ method: 'PATCH', path: `${path}/${enc(row.id)}`, body: { enabled: on } }), { success: ({ row, on }) => `${row.name} is ${on ? 'on' : 'off'}`, refresh: [key], needs: NEEDS });
  const remove = useAction((row: Policy) => call({ method: 'DELETE', path: `${path}/${enc(row.id)}` }), { success: 'Policy deleted', refresh: [key], needs: NEEDS });
  const busy = turn.isPending || remove.isPending;
  /** Every change can let more through or stop an app, so it is always said first. */
  const sure = async (after: Policy[], title: string, action: string, danger = false) => { const { lines, stops, all } = policyEffects(list, after); return ask({ title, body: <Effects lines={lines} />, action, safe: !stops && !danger, ...(all ? { typeToConfirm: g.id } : {}) }); };
  const askTurn = async (row: Policy, on: boolean) => { if (await sure(list.map((p) => (p.id === row.id ? { ...p, enabled: on } : p)), `Turn ${on ? 'on' : 'off'} “${row.name}”?`, on ? 'Turn on' : 'Turn off')) turn.mutate({ row, on }); };
  const askRemove = async (row: Policy) => { if (await sure(list.filter((p) => p.id !== row.id), `Delete “${row.name}”?`, 'Delete policy', true)) remove.mutate(row); };
  const state = policyState(list), staged = drafts.filter((d) => { const now = list.find((p) => p.id === d.id); return !now || !samePolicy(now, d); });
  const budgets = list.filter((p) => p.enabled && p.action.type === 'limit').slice(0, COUNTED).map((p) => p.id);
  const add = <Button kind="primary" disabled={list.length >= MOST} title={list.length >= MOST ? 'A gateway can have 100 of them' : undefined} onClick={() => setOpen({ kind: 'form' })}><Plus size={14} /> Add policy</Button>;
  return (
    <div className="stack">
      {staged.length > 0 && <div className="note-box gw-note"><TriangleAlert size={16} /><div className="grow">{staged.length === 1 ? 'A change to a policy waits' : `Changes to ${num(staged.length)} policies wait`} in the Cloudflare dashboard to be published: {join(staged.map((d) => d.name))}. If you change the same policy here, what waits for it there is lost.</div><Button onClick={() => bridge.openExternal(`https://dash.cloudflare.com/${account.id}/ai/ai-gateway`)}>Open the dashboard</Button></div>}
      <OldLimits gateway={g} />
      <Card title={<><h2>Policies</h2>{list.length > 0 && <span className="count">{num(list.length)}</span>}</>} actions={list.length > 0 && <><Button onClick={() => setOpen({ kind: 'test' })}><FlaskConical size={14} /> Test</Button>{add}</>}>
        <Async query={query} needs={NEEDS}>
          {(rows) => !rows.length ? <Empty title="Everybody can use everything" action={<div className="row wrap gw-center">{add}<Button onClick={() => bridge.openExternal(DOCS)}>Read more</Button></div>}>A policy gives a person, a team or everyone a budget, or keeps them away from models. With the first one, requests that fit no policy are refused.</Empty> : (
            <>
              <p className={`small gw-lead ${state.bad ? 'gw-bad' : 'muted'}`}>{state.text}</p>
              <div className="table-wrap">
                <table className="gw-policies">
                  <thead><tr><th>Policy</th><th>Models</th><th>What happens</th><th>On</th><th /></tr></thead>
                  <tbody>
                    {rows.map((p) => (
                      <tr key={p.id} className={p.enabled ? '' : 'gw-idle'}>
                        <td><div className="cell main"><button type="button" className="link" onClick={() => setOpen({ kind: 'details', row: p })}>{p.name}</button><div className="small muted truncate" title={whoText(p)}>{whoText(p)}</div></div></td>
                        <td><div className="cell gw-model" title={whatText(p.resource, names)}>{whatText(p.resource, names)}</div></td>
                        <td>{p.action.type === 'block' ? <Badge status="block" label={actionText(p.action)} /> : <span>{actionText(p.action)}</span>}{budgets.includes(p.id) && <Used policy={p} path={path} usageKey={usageKey} />}</td>
                        <td><Switch label={`Policy ${p.name}`} checked={p.enabled} disabled={busy} onChange={(on) => askTurn(p, on)} /></td>
                        <td className="end">
                          <RowPin {...pinOf(p.name, p.id)} />
                          <IconButton label={`Change ${p.name}`} onClick={() => setOpen({ kind: 'form', row: p })}><Pencil size={15} /></IconButton>
                          <IconButton danger label={`Delete ${p.name}`} disabled={busy} onClick={() => askRemove(p)}><Trash2 size={15} /></IconButton>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </Async>
      </Card>
      {open?.kind === 'form' && <PolicyDialog path={path} listKey={key} usageKey={usageKey} old={open.row} list={list} onClose={() => setOpen(null)} />}
      {open?.kind === 'details' && <Details policy={open.row!} names={names} path={path} usageKey={usageKey} onEdit={() => setOpen({ kind: 'form', row: open.row })} onClose={() => setOpen(null)} />}
      {open?.kind === 'test' && <TestDialog path={path} policies={list} onClose={() => setOpen(null)} />}
    </div>
  );
}

/** Limits from before there were policies. Both count. */
function OldLimits({ gateway: g }: { gateway: Gateway }) {
  const old = g.spend_limits as { enabled?: boolean; rules?: unknown[] } | null | undefined;
  if (!old?.enabled || !old.rules?.length) return null;
  return <div className="note-box gw-note"><TriangleAlert size={16} /><div className="grow">This gateway also has {old.rules.length === 1 ? 'a spend limit' : `${num(old.rules.length)} spend limits`} of the older kind, which {old.rules.length === 1 ? 'counts' : 'count'} beside the policies. The Cloudflare dashboard shows {old.rules.length === 1 ? 'it' : 'them'} in the settings of the gateway.</div></div>;
}

/** Without a time, Cloudflare counts what the budget counts right now. */
const useUsage = (policy: Policy, path: string, usageKey: string[]) => useApi([...usageKey, policy.id, JSON.stringify(policy.action)], () => get<PolicyUsage>(`${path}/${enc(policy.id)}/usage`));

function Used({ policy, path, usageKey }: { policy: Policy; path: string; usageKey: string[] }) {
  const { data, error } = useUsage(policy, path, usageKey), a = policy.action;
  if (a.type !== 'limit') return null;
  if (error) return <div className="small muted" title={explain(error, NEEDS)}>What is used is not known</div>;
  if (!data) return <div className="small faint" role="status">Counting</div>;
  if (!sharesBudget(policy)) return <div className="small muted">{usd(data.total_cost)} used by all together</div>;
  const full = data.total_cost >= a.amount;
  return <><div className={`small ${full ? 'gw-bad' : 'muted'}`}>{usd(data.total_cost)} used, {percent(data.total_cost, a.amount)}</div><div className={`bar-track gw-track ${full ? 'full' : ''}`}><i style={{ width: `${Math.min(100, (data.total_cost / a.amount) * 100)}%` }} /></div></>;
}

/** Who has nothing left. */
function usedUp(usage: PolicyUsage, amount: number): string {
  const full = Object.values(usage.usage_by_dimension ?? {}).flat().filter((r) => r.cost >= amount).map((r) => r.value || 'Unknown');
  return !full.length ? '' : full.length > 5 ? ` ${num(full.length)} have used it up.` : ` ${join(full)} ${full.length === 1 ? 'has' : 'have'} used it up.`;
}

function Details({ policy: p, names, path, usageKey, onEdit, onClose }: { policy: Policy; names: (slug: string) => string; path: string; usageKey: string[]; onEdit: () => void; onClose: () => void }) {
  const query = useUsage(p, path, usageKey), a = p.action, limit = a.type === 'limit' ? a : null, shared = sharesBudget(p);
  return (
    <Dialog title={p.name} onClose={onClose} footer={<><Button onClick={onEdit}><Pencil size={13} /> Change</Button><Button kind="primary" onClick={onClose}>Close</Button></>}>
      <dl className="kv-list">
        <dt>State</dt><dd><Badge status={p.enabled ? 'on' : 'off'} label={p.enabled ? 'On' : 'Off'} /></dd>
        <dt>Who</dt><dd>{whoText(p)}</dd>
        <dt>Models</dt><dd>{whatText(p.resource, names)}</dd>
        <dt>What happens</dt><dd>{actionText(a)}</dd>
        {limit?.period && <><dt>Starts again</dt><dd>{dateTime(nextReset(limit.period))}</dd></>}
        {!!limit?.alerts?.length && <><dt>Alerts</dt><dd>At {join(limit.alerts.map((x) => `${x.percentage}%`))}. They need a notification, which the Cloudflare dashboard offers in the settings of the gateway.</dd></>}
        {p.modified_at && <><dt>Changed</dt><dd>{dateTime(p.modified_at)}</dd></>}
      </dl>
      <Async query={query} bare needs={NEEDS} rows={2}>
        {(u) => (
          <div className="stack">
            <p><b>{usd(u.total_cost)}</b>{limit && shared ? ` of ${usd(limit.amount)}` : ''} for {num(u.total_requests)} request{u.total_requests === 1 ? '' : 's'} since {dateTime(u.start)}.{limit && !shared && ` Each has a budget of ${usd(limit.amount)}.${usedUp(u, limit.amount)}`}</p>
            {Object.entries(u.usage_by_dimension ?? {}).filter(([, rows]) => rows.length > 0).map(([field, rows]) => (
              <div className="gw-plain" key={field}><BarList title={`By ${field.replace(/^metadata\./, '')}`} items={[...rows].sort((x, y) => y.cost - x.cost).slice(0, 20).map((r) => ({ id: r.value, label: r.value || 'Unknown', value: r.cost }))} format={usd} empty="Nothing yet." /></div>
            ))}
          </div>
        )}
      </Async>
    </Dialog>
  );
}

/* ---------- The form ---------- */

const ACTIONS: [PolicyForm['action'], string][] = [['limit', 'Allow up to an amount'], ['no-limit', 'Allow without a limit'], ['block', 'Block'], ['except', 'Block everything else']];
const PERSON: Partial<Record<Who, [label: string, placeholder: string, hint: string]>> = {
  user: ['Mail address', 'mara@example.com', 'Works for people who come through Cloudflare Access.'], domain: ['Domain', 'example.com', 'Everybody with such a mail address shares one budget. Works for people who come through Cloudflare Access.'],
  label: ['Label', 'team', 'Your app sends it with each request, in the header cf-aig-metadata. Every value has a budget of its own.'], own: ['Counted for', 'team:{metadata.team}', 'What is in { } is filled in for each request. Everything with the same result shares one budget.'],
};
const TIMES: [string, string][] = [['3600', 'hour'], ['86400', 'day'], ['604800', '7 days'], ['2592000', '30 days']];

function PolicyDialog({ path, listKey, usageKey, old, list, onClose }: { path: string; listKey: string[]; usageKey: string[]; old?: Policy; list: Policy[]; onClose: () => void }) {
  const client = useQueryClient(), custom = useCustomProviders();
  const [form, setForm] = useState<PolicyForm | null>(() => (old ? policyForm(old) : NEW_POLICY));
  const [json, setJson] = useState<string | null>(() => (old && !policyForm(old) ? JSON.stringify(plain(old), null, 2) : null));
  const [error, setError] = useState('');
  const set = (change: Partial<PolicyForm>) => setForm({ ...form!, ...change });
  const f = form ?? NEW_POLICY, person = PERSON[f.who];
  const providers: [string, string][] = [...custom.map((c): [string, string] => [`custom-${c.slug}`, c.name]), ...PROVIDERS, ...f.providers.filter((p) => !PROVIDERS.some(([id]) => id === p) && !custom.some((c) => `custom-${c.slug}` === p)).map((p): [string, string] => [p, p])];
  const body = () => (json === null ? policyBody(f) : policyFromJson(json));
  const toJson = () => { setError(''); try { setJson(JSON.stringify(policyBody(f), null, 2)); } catch (e) { setError((e as Error).message); } };
  const toForm = () => { setError(''); try { const next = policyForm(policyFromJson(json!)); if (!next) throw new Error('The form cannot show all of this, so it stays as JSON.'); setForm(next); setJson(null); } catch (e) { setError((e as Error).message); } };
  const submit = async () => {
    setError('');
    const next = body(), change = old && policyChanges(old, next);
    if (list.some((p) => p.id !== old?.id && p.name === next.name)) throw new Error('Another policy has this name. With different names, you can tell the budgets apart.');
    if (change && !Object.keys(change).length) return toast.ok('Nothing was changed');
    // Other policies decide what a change does, so the list is read again right before.
    const now = await getAll<Policy>(path, {}, 100), current = old && now.find((p) => p.id === old.id);
    if (old && (!current || !samePolicy(current, old))) throw new Error(`This policy was ${current ? 'changed' : 'deleted'} elsewhere after you opened it, so nothing was saved. Close this window and look at it again.`);
    const after = old ? now.map((p) => (p.id === old.id ? { ...p, ...next } : p)) : [...now, { ...next, id: '' }], { lines, stops, all } = policyEffects(now, after);
    if (Object.keys(change ?? next).some((k) => k !== 'name') && !(await ask({ title: old ? `Save “${next.name}”?` : `Add “${next.name}”?`, body: <Effects lines={lines} />, action: old ? 'Save policy' : 'Add policy', safe: !stops, ...(all ? { typeToConfirm: next.name } : {}) }))) return false;
    await call(old ? { method: 'PATCH', path: `${path}/${enc(old.id)}`, body: change } : { method: 'POST', path, body: next });
    toast.ok(old ? 'Policy saved' : 'Policy added');
    await settled(client.invalidateQueries({ queryKey: listKey }));
    void client.invalidateQueries({ queryKey: usageKey });
  };
  const slides = f.every === 'sliding' || f.every === 'fixed';
  return (
    <SaveDialog title={old ? `Change ${old.name}` : 'Add policy'} action={old ? 'Save' : 'Add policy'} left={<Button onClick={json === null ? toJson : toForm}>{json === null ? 'Edit as JSON' : 'Back to the form'}</Button>} onSave={submit} onClose={onClose}>
      {json !== null ? (
        <Field label="Policy as JSON" hint={old && !policyForm(old) ? 'This policy has more than the form can show.' : 'Everything that Cloudflare takes for a policy.'}><textarea rows={14} value={json} spellCheck={false} onChange={(e) => setJson(e.target.value)} /></Field>
      ) : (
        <>
          <Field label="Name"><input value={f.name} placeholder="Budget of the support team" onChange={(e) => set({ name: e.target.value })} /></Field>
          <div className="cols">
            <Field label="Who"><select value={f.who} onChange={(e) => set({ who: e.target.value as Who, person: '' })}>{WHO.map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select></Field>
            <Field label="What happens"><select value={f.action} onChange={(e) => set({ action: e.target.value as PolicyForm['action'], ...(e.target.value === 'except' && f.what === 'all' ? { what: 'models' as const } : {}) })}>{ACTIONS.map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select></Field>
          </div>
          {person && <Field label={person[0]} hint={person[2]}><input value={f.person} spellCheck={false} placeholder={person[1]} onChange={(e) => set({ person: e.target.value })} /></Field>}
          {f.who === 'each' && <p className="small muted">Users are known if they come through Cloudflare Access. Requests of anybody else do not fit this policy.</p>}
          {f.action === 'limit' && (
            <>
              <div className="cols">
                <Field label="Amount in US dollars"><input inputMode="decimal" value={f.amount} placeholder="100" onChange={(e) => set({ amount: e.target.value })} /></Field>
                <Field label="Counted"><select value={f.every} onChange={(e) => set({ every: e.target.value as PolicyForm['every'] })}>{PERIODS.map(([id, label]) => <option key={id} value={id}>{label}</option>)}<option value="sliding">Over the last time</option><option value="fixed">In fixed steps of time</option></select></Field>
                {slides && <Field label="Time"><select value={f.window} onChange={(e) => set({ window: e.target.value })}>{!TIMES.some(([n]) => n === f.window) && <option value={f.window}>{f.window} seconds</option>}{TIMES.map(([n, label]) => <option key={n} value={n}>{label}</option>)}</select></Field>}
              </div>
              {!slides && <Field label="Alerts at percent (optional)" hint="Separated by commas. Mails also need a notification, which the Cloudflare dashboard offers in the settings of the gateway."><input value={f.alerts} placeholder="50, 80" onChange={(e) => set({ alerts: e.target.value })} /></Field>}
            </>
          )}
          <Field label={f.action === 'except' ? 'Stays allowed' : 'Models'}><select value={f.what} onChange={(e) => set({ what: e.target.value as PolicyForm['what'], providers: [] })}><option value="all" disabled={f.action === 'except'}>All models</option><option value="providers">All models of some providers</option><option value="models">Single models</option></select></Field>
          {f.what === 'providers' && <div className="field" role="group" aria-label="Providers"><span>Providers</span><div className="checks">{providers.map(([id, name]) => <label key={id}><input type="checkbox" checked={f.providers.includes(id)} onChange={() => set({ providers: f.providers.includes(id) ? f.providers.filter((x) => x !== id) : [...f.providers, id] })} /> {name}</label>)}</div></div>}
          {f.what === 'models' && (
            <>
              <Field label="Models by name" hint="One per line. A * stands for any text up to the next slash, as in openai/gpt-*."><textarea rows={3} value={f.models} spellCheck={false} placeholder="openai/gpt-*" onChange={(e) => set({ models: e.target.value })} /></Field>
              <Field label="Only from the provider (optional)"><select value={f.providers[0] ?? ''} onChange={(e) => set({ providers: e.target.value ? [e.target.value] : [] })}><option value="">Any provider</option>{providers.map(([id, name]) => <option key={id} value={id}>{name}</option>)}</select></Field>
            </>
          )}
          <Field label="Only if (optional)" hint={'An expression, for example metadata.environment == "production", cf.country == "US" or "contractors" in cf.user.groups.'}><input className="mono" value={f.condition} spellCheck={false} onChange={(e) => set({ condition: e.target.value })} /></Field>
        </>
      )}
      <FormError error={error} />
    </SaveDialog>
  );
}
const plain = ({ name, enabled, actor, resource, condition, action }: PolicyBody): PolicyBody => ({ name, enabled, actor, resource, condition, action });

/* ---------- Test ---------- */

function TestDialog({ path, policies, onClose }: { path: string; policies: Policy[]; onClose: () => void }) {
  const [form, setForm] = useState({ model: '', email: '', groups: '', country: '', labels: '' });
  const [result, setResult] = useState<Simulated | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (change: Partial<typeof form>) => { setForm({ ...form, ...change }); setResult(null); };
  const used = JSON.stringify(policies.map((p) => [p.actor, p.condition]));
  const run = async () => {
    if (busy) return;
    setError('');
    setResult(null);
    try {
      const { provider, model } = splitModel(form.model), email = form.email.trim(), country = form.country.trim().toUpperCase(), metadata = readLabels(form.labels), groups = form.groups.split(',').map((x) => x.trim()).filter(Boolean);
      if (!provider || !model) throw new Error('Write the model with its provider, for example openai/gpt.');
      if (country && !/^[A-Z]{2}$/.test(country)) throw new Error('Write the country as two letters, for example US.');
      if (groups.length && !email) throw new Error('Groups belong to a user. Enter the mail address too.');
      setBusy(true);
      const cf = { ...(email ? { user: { id: email, email, groups } } : {}), ...(country ? { country } : {}) };
      setResult((await call<Simulated>({ method: 'POST', path: `${path}/simulate`, body: { model: form.model.trim(), provider, identity: { ...(Object.keys(cf).length ? { cf } : {}), ...(Object.keys(metadata).length ? { metadata } : {}) } } })).result ?? null);
    } catch (e) {
      setError(explain(e, NEEDS));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog loose title="Test the policies" onClose={onClose} onSubmit={run} footer={<><Button onClick={onClose}>Close</Button><Button type="submit" kind="primary" busy={busy}>Test</Button></>}>
      <p className="muted">Nothing is sent to a provider, and nothing is charged. What was spent so far does not count here.</p>
      <Field label="Model"><input list="gw-test-models" value={form.model} spellCheck={false} placeholder="provider/model" onChange={(e) => set({ model: e.target.value })} /></Field>
      <ModelList id="gw-test-models" />
      <div className="cols">
        <Field label="Mail address (optional)"><input value={form.email} spellCheck={false} placeholder="mara@example.com" onChange={(e) => set({ email: e.target.value })} /></Field>
        <Field label="Country (optional)"><input value={form.country} spellCheck={false} placeholder="US" onChange={(e) => set({ country: e.target.value })} /></Field>
      </div>
      {used.includes('cf.user.groups') && <Field label="Groups (optional)" hint="Separated by commas, by name or ID."><input value={form.groups} spellCheck={false} placeholder="contractors" onChange={(e) => set({ groups: e.target.value })} /></Field>}
      <Field label="Labels (optional)" hint="One per line, as your app sends them in cf-aig-metadata."><textarea rows={3} value={form.labels} spellCheck={false} placeholder="team: support" onChange={(e) => set({ labels: e.target.value })} /></Field>
      {result && <div className="note-box" role="status" ref={(box) => box?.scrollIntoView({ block: 'nearest' })}><Badge status={result.allowed ? 'on' : 'error'} label={result.allowed ? 'Allowed' : 'Refused'} /><div>{simulatedText(result).replace(/^(Allowed|Refused)[.,]? ?/, '').replace(/^\w/, (c) => c.toUpperCase())}</div></div>}
      <FormError error={error} />
    </Dialog>
  );
}
