import { ArrowDown, ArrowUp, Pencil, Plus, Trash2, X } from 'lucide-react';
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useAccount } from '../lib/account';
import { call, enc, getAll, settled, useAction } from '../lib/api';
import { ago, dash, dateTime, num } from '../lib/format';
import type { Gateway } from '../lib/gateway';
import { aliasBody, aliasError, MOST_ALIASES, routingText, type Alias, type AliasModel } from '../lib/gateway-rules';
import { modelsOf, newRoute, routeNameProblem, splitModel, TEMPLATES, type Route, type Template } from '../lib/gateway-routes';
import { usePins } from '../lib/pins';
import { go } from '../lib/route';
import { useWantedRow } from '../lib/wanted';
import { ask, Async, Button, Card, CopyButton, Empty, Field, IconButton } from '../ui/kit';
import { RowPin } from '../ui/pin';
import { toast } from '../ui/toast';
import { NEEDS, type GatewayTabProps } from './gateway-data';
import { liveSteps, ModelList, NeedsToken, SaveDialog, useOf, useRoutes, useRowPin } from './gateway-parts';
import { GatewayRoute } from './gateway-route';

export function GatewayRouting({ gateway, sub }: GatewayTabProps) {
  if (sub) return <GatewayRoute key={sub} gateway={gateway} id={sub} />;
  return <div className="stack"><Routes gateway={gateway} /><Aliases gateway={gateway} /></div>;
}

/* ---------- Dynamic routes ---------- */

function Routes({ gateway: g }: { gateway: Gateway }) {
  const { path, key, query } = useRoutes(g.id), account = useAccount(), pins = usePins(account.id);
  const [open, setOpen] = useState(false);
  const show = (id: string) => go('ai-gateway', 'ai-gateway', g.id, 'routing', id);
  const add = <Button kind="primary" onClick={() => setOpen(true)}><Plus size={14} /> Create route</Button>;
  return (
    <>
      {!g.authentication && !!query.data?.length && <NeedsToken gateway={g.id} />}
      <Card title={<><h2>Dynamic routes</h2>{!!query.data?.length && <span className="count">{num(query.data.length)}</span>}</>} actions={!!query.data?.length && add}>
        <Async query={query} needs={NEEDS}>
          {(rows) => !rows.length ? <Empty title="No dynamic route yet" action={add}>Your app asks for a route in place of a model, and the route decides: by customer, by budget, or by which model answers. You can change it without touching the app.</Empty> : (
            <div className="table-wrap">
              <table>
                <thead><tr><th>Name</th><th>Models</th><th>Live since</th><th /></tr></thead>
                <tbody>
                  {rows.map((r) => {
                    const models = modelsOf(liveSteps(r)).map((m) => m.model), name = `dynamic/${r.name}`;
                    return (
                      <tr key={r.id}>
                        <td><div className="cell main"><button type="button" className="link" onClick={() => show(r.id)}>{r.name}</button></div></td>
                        <td><div className="cell gw-model" title={models.join(', ')}>{models.join(', ') || dash}</div></td>
                        <td title={r.deployment ? dateTime(r.deployment.created_at) : undefined}>{r.deployment ? ago(r.deployment.created_at) : 'Not live'}</td>
                        <td className="end"><RowPin pin={{ name: r.name, to: ['ai-gateway', 'ai-gateway', g.id, 'routing', r.id], note: 'Dynamic route' }} pins={pins} /><CopyButton text={name} label={`Copy ${name}`} /></td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </Async>
      </Card>
      {open && <NewRoute gateway={g} path={path} listKey={key} names={(query.data ?? []).map((r) => r.name)} onClose={() => setOpen(false)} />}
    </>
  );
}

function NewRoute({ gateway, path, listKey, names, onClose }: { gateway: Gateway; path: string; listKey: string[]; names: string[]; onClose: () => void }) {
  const client = useQueryClient();
  const [form, setForm] = useState({ name: '', template: 'fallback' as Template, first: '', second: '' });
  const set = (change: Partial<typeof form>) => setForm({ ...form, ...change });
  const now = TEMPLATES.find((t) => t.id === form.template)!;
  const submit = async () => {
    const name = form.name.trim().replace(/^dynamic\//, ''), problem = routeNameProblem(name, names);
    if (problem) throw new Error(problem);
    for (const m of [form.first, form.second]) { const { provider, model } = splitModel(m); if (!provider || !model) throw new Error('Write each model with its provider, for example openai/gpt.'); }
    if (form.first.trim() === form.second.trim()) throw new Error('Choose two different models.');
    const { result } = await call<Route>({ method: 'POST', path, body: { name, elements: newRoute(form.template, form.first, form.second) } });
    toast.ok(`${name} created`);
    await settled(client.invalidateQueries({ queryKey: listKey }));
    if (result?.id) go('ai-gateway', 'ai-gateway', gateway.id, 'routing', result.id);
  };
  return (
    <SaveDialog title="Create route" action="Create route" onSave={submit} onClose={onClose}>
      <Field label="Name" hint={`Apps ask for the model dynamic/${form.name.trim() || 'name'}.`}><input value={form.name} spellCheck={false} placeholder="support" onChange={(e) => set({ name: e.target.value })} /></Field>
      <Field label="Start with" hint={now.text}><select value={form.template} onChange={(e) => set({ template: e.target.value as Template })}>{TEMPLATES.map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}</select></Field>
      <Field label={now.first}><input list="gw-route-models" value={form.first} spellCheck={false} placeholder="provider/model" onChange={(e) => set({ first: e.target.value })} /></Field>
      <Field label={now.second}><input list="gw-route-models" value={form.second} spellCheck={false} placeholder="provider/model" onChange={(e) => set({ second: e.target.value })} /></Field>
      <ModelList id="gw-route-models" />
      <p className="small muted">It is live at once, but nothing changes until an app asks for it. All steps can be changed afterwards.</p>
    </SaveDialog>
  );
}

/* ---------- Aliases ---------- */

const ROW = 'gateway-aliases';

function Aliases({ gateway: g }: { gateway: Gateway }) {
  const { path, key, query } = useOf<Alias>(g.id, 'model_aliases');
  const [open, setOpen] = useState<Alias | 'new' | null>(null);
  const pinOf = useRowPin(g.id, 'routing', ROW, 'Model alias');
  useWantedRow(ROW, { rows: query.data, loading: query.isFetching, idOf: (a) => a.id, noun: 'alias' }, setOpen);
  const remove = useAction((a: Alias) => call({ method: 'DELETE', path: `${path}/${enc(a.id)}` }), { success: 'Alias deleted', refresh: [key], needs: NEEDS });
  const askRemove = async (a: Alias) => { if (await ask({ title: `Delete the alias ${a.name}?`, body: <>Apps that ask for the model <span className="mono">custom/{a.name}</span> fail at once.</>, action: 'Delete alias', typeToConfirm: a.name })) remove.mutate(a); };
  const full = (query.data?.length ?? 0) >= MOST_ALIASES;
  const add = <Button disabled={full} title={full ? `A gateway can have ${MOST_ALIASES} of them` : undefined} onClick={() => setOpen('new')}><Plus size={14} /> Create alias</Button>;
  return (
    <>
      <Card title={<><h2>Model aliases</h2>{!!query.data?.length && <span className="count">{num(query.data.length)}</span>}</>} actions={!!query.data?.length && add}>
        <Async query={query} needs={NEEDS}>
          {(rows) => !rows.length ? <Empty title="No alias yet" action={add}>A name of your own for one or several models. Change the model behind it here, and every app uses the new one.</Empty> : (
            <div className="table-wrap">
              <table>
                <thead><tr><th>Name</th><th>Leads to</th><th>Which one</th><th /></tr></thead>
                <tbody>
                  {rows.map((a) => (
                    <tr key={a.id}>
                      <td><div className="cell main"><button type="button" className="link" onClick={() => setOpen(a)}>{a.name}</button></div></td>
                      <td><div className="cell gw-model" title={a.models.map((m) => m.model).join(', ')}>{a.models[0]?.model}{a.models.length > 1 && <span className="muted">, then {a.models.length > 2 ? `${a.models.length - 1} more` : a.models[1].model}</span>}</div></td>
                      <td>{a.models.length > 1 ? routingText(a.routing) : 'Always this one'}</td>
                      <td className="end">
                        <RowPin {...pinOf(a.name, a.id)} />
                        <CopyButton text={`custom/${a.name}`} label={`Copy custom/${a.name}`} />
                        <IconButton label={`Change ${a.name}`} onClick={() => setOpen(a)}><Pencil size={15} /></IconButton>
                        <IconButton danger label={`Delete ${a.name}`} disabled={remove.isPending} onClick={() => askRemove(a)}><Trash2 size={15} /></IconButton>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Async>
      </Card>
      {open && <AliasDialog path={path} listKey={key} gateway={g.id} old={open === 'new' ? undefined : open} names={(query.data ?? []).filter((a) => open === 'new' || a.id !== open.id).map((a) => a.name)} onClose={() => setOpen(null)} />}
    </>
  );
}

type Which = 'preferred' | 'smart' | 'cost' | 'best';
const WHICH: [Which, string, string][] = [
  ['preferred', 'The first one that answers', 'The others are tried from top to bottom if one fails.'], ['smart', 'Cloudflare chooses for each request', 'By what the request is about. If one fails, the order counts.'],
  ['cost', 'Cloudflare chooses, and saves money', 'It prefers cheap models that are good enough. If one fails, the order counts.'], ['best', 'Cloudflare chooses the best one', 'It prefers good answers over a low price. If one fails, the order counts.'],
];
const whichOf = (r: Alias['routing']): Which => (r?.algorithm === 'smart' ? (r.mode ?? 'smart') : 'preferred');

function AliasDialog({ path, listKey, gateway, old, names, onClose }: { path: string; listKey: string[]; gateway: string; old?: Alias; names: string[]; onClose: () => void }) {
  const client = useQueryClient();
  const [name, setName] = useState(old?.name ?? '');
  const [models, setModels] = useState<(AliasModel & { key: number })[]>(() => (old?.models ?? [{ model: '' }]).map((m, key) => ({ ...m, key })));
  const [which, setWhich] = useState(whichOf(old?.routing));
  const set = (at: number, model: string) => setModels(models.map((m, i) => (i === at ? { key: m.key, model } : m)));
  const move = (at: number, by: number) => { const next = [...models]; [next[at], next[at + by]] = [next[at + by], next[at]]; setModels(next); };
  const submit = async () => {
    const id = name.trim().replace(/^custom\//, ''), problem = aliasError(id, models, names);
    if (problem) throw new Error(problem);
    const routing = which === whichOf(old?.routing) ? old?.routing : which === 'preferred' ? null : { algorithm: 'smart' as const, ...(which === 'smart' ? {} : { mode: which }) };
    const body = aliasBody(id, models, routing);
    if (!old) await call({ method: 'POST', path, body });
    else {
      if (JSON.stringify(body) === JSON.stringify(aliasBody(old.name, old.models, old.routing))) return toast.ok('Nothing was changed');
      const now = (await getAll<Alias>(path, {}, 100)).find((a) => a.id === old.id);
      if (!now || JSON.stringify(aliasBody(now.name, now.models, now.routing)) !== JSON.stringify(aliasBody(old.name, old.models, old.routing))) throw new Error(`This alias was ${now ? 'changed' : 'deleted'} elsewhere after you opened it, so nothing was saved. Close this window and look at it again.`);
      if (id !== old.name && !(await ask({ title: `Rename ${old.name}?`, body: <>Apps that ask for <span className="mono">custom/{old.name}</span> fail at once, until they ask for <span className="mono">custom/{id}</span>.</>, action: 'Rename' }))) return false;
      await call({ method: 'PUT', path: `${path}/${enc(old.id)}`, body });
    }
    toast.ok(old ? 'Alias saved' : `${id} created`);
    await settled(client.invalidateQueries({ queryKey: listKey }));
  };
  return (
    <SaveDialog title={old ? `Alias ${old.name}` : 'Create alias'} action={old ? 'Save' : 'Create alias'} onSave={submit} onClose={onClose}>
      <Field label="Name" hint={`Apps ask for the model custom/${name.trim() || 'name'}, at the address for all models and with the header cf-aig-gateway-id: ${gateway}.`}><input value={name} spellCheck={false} placeholder="support-fast" onChange={(e) => setName(e.target.value)} /></Field>
      <div className="field" role="group" aria-label="Models">
        <span>Models</span>
        {models.map((m, i) => (
          <div key={m.key} className="row gw-tools">
            <input list="gw-alias-models" aria-label={`Model ${i + 1}`} value={m.model} spellCheck={false} placeholder="provider/model" onChange={(e) => set(i, e.target.value)} />
            {models.length > 1 && <><IconButton label={`Move model ${i + 1} up`} disabled={!i} onClick={() => move(i, -1)}><ArrowUp size={14} /></IconButton><IconButton label={`Move model ${i + 1} down`} disabled={i === models.length - 1} onClick={() => move(i, 1)}><ArrowDown size={14} /></IconButton><IconButton label={`Remove model ${i + 1}`} onClick={() => setModels(models.filter((_, n) => n !== i))}><X size={14} /></IconButton></>}
          </div>
        ))}
        <div><Button disabled={models.length >= 50} onClick={() => setModels([...models, { model: '', key: Math.max(-1, ...models.map((m) => m.key)) + 1 }])}><Plus size={14} /> Add model</Button></div>
        {models.some((m) => m.providers?.length) && <span className="hint">{models.filter((m) => m.providers?.length).map((m) => `${m.model} only goes to ${m.providers!.join(', ')}`).join('. ')}. That stays as long as you do not change the model.</span>}
      </div>
      <ModelList id="gw-alias-models" />
      {models.length > 1 && <Field label="Which one answers" hint={WHICH.find(([id]) => id === which)![2]}><select value={which} onChange={(e) => setWhich(e.target.value as Which)}>{WHICH.map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select></Field>}
    </SaveDialog>
  );
}
