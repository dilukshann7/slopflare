import { Pencil, Plus, Trash2 } from 'lucide-react';
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useAccount } from '../lib/account';
import { call, enc, get, getAll, settled, useAction, useApi } from '../lib/api';
import { fresh } from '../lib/careful';
import { num } from '../lib/format';
import { perMillion, perToken, priceChange, priceProblem, RULES, type CustomProvider, type Price } from '../lib/gateway-rules';
import { leave } from '../lib/leave';
import { go } from '../lib/route';
import { useWantedRow } from '../lib/wanted';
import { usePins } from '../lib/pins';
import { ask, Async, Badge, Button, Card, CopyButton, Empty, Field, IconButton, Page, Switch } from '../ui/kit';
import { RowPin } from '../ui/pin';
import { useResource } from '../ui/resource';
import { toast } from '../ui/toast';
import { LIST, NEEDS } from './gateway-data';
import { PROVIDER_LIST, SaveDialog } from './gateway-parts';
import type { ItemProps } from './registry';
import './gateway.css';
import './gateway-rules.css';

const ROW = 'gateway-prices';
const back = () => go('ai-gateway', PROVIDER_LIST.id);

/** One provider of the account's own: how apps reach it, and what its models cost. */
export function CustomProviderPage({ id }: ItemProps) {
  const account = useAccount(), { query, key } = useResource(PROVIDER_LIST), gateways = useResource(LIST).query.data?.rows ?? [];
  const row = query.data?.rows.find((r) => r.id === id) as CustomProvider | undefined;
  const remove = useAction(() => call({ method: 'DELETE', path: `/accounts/${account.id}/ai-gateway/custom-providers/${enc(id)}` }), { success: 'Provider deleted', refresh: [key], needs: NEEDS, onDone: () => leave(['ai-gateway', PROVIDER_LIST.id, id], 'ai-gateway', PROVIDER_LIST.id) });
  const askRemove = async () => { if (await ask({ title: `Delete ${row!.name}?`, body: 'Apps that send requests to it through a gateway fail at once. Its prices are deleted too. Keys that are stored for it in a gateway stay there.', action: 'Delete provider', typeToConfirm: row!.slug })) remove.mutate(); };
  const gateway = String(gateways[0]?.id ?? 'default'), address = row && `https://gateway.ai.cloudflare.com/v1/${account.id}/${gateway}/custom-${row.slug}`;
  return (
    <Page title={row?.name ?? (query.data ? id : undefined)} back={{ label: PROVIDER_LIST.title, onClick: back }} sub={row && <>{row.enable === false ? 'Off' : 'On'}, {row.base_url}</>} actions={row && <Button busy={remove.isPending} onClick={askRemove}><Trash2 size={14} /> Delete</Button>}>
      <Async query={query} bare needs={NEEDS} rows={6}>
        {() => !row ? <Card><Empty title="This provider no longer exists" action={<Button onClick={back}>Show all providers</Button>}>It may have been deleted elsewhere.</Empty></Card> : (
          <div className="stack">
            <Card title={<><h2>Use it</h2><Badge status={row.enable === false ? 'off' : 'on'} label={row.enable === false ? 'Off' : 'On'} /></>} pad>
              <div className="stack">
                {row.enable === false && <p className="gw-warn">It is off, so requests to it fail. Turn it on in the list.</p>}
                <div className="field"><span>Address, here with the gateway {gateway}</span><div className="row inset"><span className="mono break grow">{address}</span><CopyButton text={address!} label="Copy the address" /></div><span className="hint">Put it in place of <span className="mono">{row.base_url}</span>. What comes after it stays the same.</span></div>
                <div className="field"><span>In requests for all models</span><div className="row inset"><span className="mono break grow">custom-{row.slug}/model-name</span><CopyButton text={`custom-${row.slug}/`} label="Copy the name for requests" /></div></div>
                <p className="small muted">Your app sends its key as before. Or store it under <b>Provider keys</b> of a gateway: <button type="button" className="link go" onClick={() => go('ai-gateway', 'ai-gateway', gateway, 'keys')}>open those of {gateway}</button></p>
              </div>
            </Card>
            <Prices provider={row} />
          </div>
        )}
      </Async>
    </Page>
  );
}

const ruleText = (p: Price) => ({ equals: '', 'starts-with': 'Starts with ', contains: 'Contains ' })[p.model_rule] ?? '';
const money = (n: number | undefined) => (n === undefined || n === null ? 'Not set' : `$${perMillion(n).replace(/\.\d$/, (end) => `${end}0`)}`);

function Prices({ provider }: { provider: CustomProvider }) {
  const account = useAccount(), pins = usePins(account.id), path = `/accounts/${account.id}/ai-gateway/custom-providers/costs`, key = ['ai-gateway-prices', account.id, provider.id];
  // Cloudflare lists one kind of rule at a time.
  const query = useApi(key, async () => { const lists = await Promise.all(RULES.map(([model_rule]) => getAll<Price>(path, { account_provider_id: provider.id, model_rule }, 100))); return [...new Map(lists.flat().map((p) => [p.id, p])).values()].sort((a, b) => a.model.localeCompare(b.model)); });
  const [open, setOpen] = useState<Price | 'new' | null>(null);
  useWantedRow(ROW, { rows: query.data, loading: query.isFetching, idOf: (p) => p.id, noun: 'price' }, setOpen);
  const turn = useAction(async ({ row, on }: { row: Price; on: boolean }) => { const one = `${path}/${enc(row.id)}`; return call({ method: 'PATCH', path: one, body: priceChange(await get<Price>(one), { enable: on }) }); }, { success: ({ on }) => (on ? 'Price used for new requests' : 'Price not used any more'), refresh: [key], needs: NEEDS });
  const remove = useAction((row: Price) => call({ method: 'DELETE', path: `${path}/${enc(row.id)}` }), { success: 'Price deleted', refresh: [key], needs: NEEDS });
  const add = <Button onClick={() => setOpen('new')}><Plus size={14} /> Add price</Button>;
  return (
    <Card title={<><h2>Prices</h2>{!!query.data?.length && <span className="count">{num(query.data.length)}</span>}</>} actions={!!query.data?.length && add}>
      <Async query={query} needs={NEEDS}>
        {(rows) => !rows.length ? <Empty title="No price yet" action={add}>Cloudflare does not know what this provider costs. With prices, figures, budgets and policies count its requests too.</Empty> : (
          <>
            <p className="muted small gw-lead">In US dollars for a million tokens. New requests are counted with them, older ones stay as they are.</p>
            <div className="table-wrap">
              <table>
                <thead><tr><th>Model</th><th className="num">In</th><th className="num">Out</th><th>Used</th><th /></tr></thead>
                <tbody>
                  {rows.map((p) => (
                    <tr key={p.id}>
                      <td><div className="cell main">{ruleText(p) && <span className="muted">{ruleText(p)}</span>}<button type="button" className="link mono" onClick={() => setOpen(p)}>{p.model}</button></div></td>
                      <td className="num">{money(p.cost_in)}</td><td className="num">{money(p.cost_out)}</td>
                      <td><Switch label={`Price of ${p.model}`} checked={p.enable !== false} disabled={turn.isPending} onChange={(on) => turn.mutate({ row: p, on })} /></td>
                      <td className="end">
                        <RowPin pin={{ name: p.model, to: ['ai-gateway', PROVIDER_LIST.id, provider.id], note: `Price of ${provider.name}`, row: { list: ROW, id: p.id } }} pins={pins} />
                        <IconButton label={`Change the price of ${p.model}`} onClick={() => setOpen(p)}><Pencil size={15} /></IconButton>
                        <IconButton danger label={`Delete the price of ${p.model}`} disabled={remove.isPending} onClick={async () => { if (await ask({ title: `Delete the price of ${p.model}?`, body: 'New requests to such models are counted without a cost, unless another price fits. Budgets do not notice them then.', action: 'Delete price' })) remove.mutate(p); }}><Trash2 size={15} /></IconButton>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </Async>
      {open && <PriceDialog path={path} listKey={key} provider={provider} rows={query.data ?? []} old={open === 'new' ? undefined : open} onClose={() => setOpen(null)} />}
    </Card>
  );
}

function PriceDialog({ path, listKey, provider, rows, old, onClose }: { path: string; listKey: string[]; provider: CustomProvider; rows: Price[]; old?: Price; onClose: () => void }) {
  const client = useQueryClient();
  const [form, setForm] = useState({ model: old?.model ?? '', rule: old?.model_rule ?? 'equals' as Price['model_rule'], input: perMillion(old?.cost_in), output: perMillion(old?.cost_out) });
  const set = (change: Partial<typeof form>) => setForm({ ...form, ...change });
  const submit = async () => {
    const model = form.model.trim(), problem = priceProblem(model, form.input, form.output);
    if (problem) throw new Error(problem);
    if (rows.some((p) => p.id !== old?.id && p.model === model && p.model_rule === form.rule)) throw new Error('There is a price for this already. Change that one.');
    if (old && ((old.cost_in !== undefined && old.cost_in !== null && !form.input.trim()) || (old.cost_out !== undefined && old.cost_out !== null && !form.output.trim()))) throw new Error('A price cannot be emptied. Enter 0 if it costs nothing.');
    const next: Partial<Price> = { model, model_rule: form.rule, ...(form.input.trim() ? { cost_in: perToken(form.input) } : {}), ...(form.output.trim() ? { cost_out: perToken(form.output) } : {}) };
    if (old) {
      // Only what is different, so that finer prices which this form does not show stay as they are.
      if (form.input === perMillion(old.cost_in)) delete next.cost_in;
      if (form.output === perMillion(old.cost_out)) delete next.cost_out;
      if (model === old.model) delete next.model;
      if (form.rule === old.model_rule) delete next.model_rule;
      if (!Object.keys(next).length) return toast.ok('Nothing was changed');
      const one = `${path}/${enc(old.id)}`;
      await call({ method: 'PATCH', path: one, body: priceChange(await fresh(one, old, next, 'price'), next) });
    } else await call({ method: 'POST', path, body: { account_provider_id: provider.id, cost_type: 'tokens', enable: true, ...next } });
    toast.ok('Price saved');
    await settled(client.invalidateQueries({ queryKey: listKey }));
  };
  return (
    <SaveDialog title={old ? `Price of ${old.model}` : 'Add price'} action={old ? 'Save' : 'Add price'} onSave={submit} onClose={onClose}>
      <div className="cols">
        <Field label="For"><select value={form.rule} onChange={(e) => set({ rule: e.target.value as Price['model_rule'] })}>{RULES.map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select></Field>
        <Field label="Model"><input value={form.model} spellCheck={false} placeholder="chat-large" onChange={(e) => set({ model: e.target.value })} /></Field>
      </div>
      <div className="cols">
        <Field label="A million tokens in"><input inputMode="decimal" value={form.input} placeholder="0.25" onChange={(e) => set({ input: e.target.value })} /></Field>
        <Field label="A million tokens out"><input inputMode="decimal" value={form.output} placeholder="1.50" onChange={(e) => set({ output: e.target.value })} /></Field>
      </div>
      <p className="small muted">In US dollars. The answers of the provider must say how many tokens they used, or no cost is counted.{old?.token_pricing && ' This one also has prices for single kinds of tokens, which stay as they are.'}</p>
    </SaveDialog>
  );
}
