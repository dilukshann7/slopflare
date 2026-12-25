import { Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { NEEDS, tokenConfigs } from '../data/api-shield';
import { call, get, useAction, useApi } from '../lib/api';
import { claimName, claimOf, identifierProblem, MAX_IDENTIFIERS, sameIdentifier, type Identifier } from '../lib/api-shield';
import type { Zone } from '../lib/types';
import { ask, Async, Button, Card, Dialog, Empty, Field, FormError, IconButton, Segmented } from '../ui/kit';
import { useResource } from '../ui/resource';
import { AddOn, base, EDIT, keyOf, withoutAddOn } from './api-shield-parts';

interface Configuration {
  auth_id_characteristics?: Identifier[] | null;
}

const KINDS: Record<Identifier['type'], string> = { header: 'Header', cookie: 'Cookie', jwt: 'Claim of a token' };

export function SessionIdentifiers({ zone }: { zone: Zone }) {
  const path = `${base(zone)}/configuration`;
  const load = () => get<Configuration | null>(path).then((c) => c?.auth_id_characteristics ?? []);
  const list = useApi(keyOf(zone, 'sessions'), load);
  const configs = useResource(tokenConfigs, zone);
  const [adding, setAdding] = useState(false);
  // Cloudflare replaces the whole list, so it is read again right before every change. Entries stay as they came.
  const change = useAction(async ({ entry, add }: { entry: Identifier; add: boolean }) => {
    const now = await load(), rest = now.filter((i) => !sameIdentifier(i, entry));
    if (add) {
      const problem = identifierProblem(entry, now);
      if (problem) throw new Error(problem);
    } else if (rest.length === now.length) return;
    await call({ method: 'PUT', path, body: { auth_id_characteristics: add ? [...now, entry] : rest } });
  }, { success: ({ add }) => (add ? 'Identifier added' : 'Identifier removed'), refresh: [keyOf(zone, 'sessions')], needs: EDIT, inline: ({ add }) => add, onDone: () => setAdding(false) });

  const claimText = (name: string) => {
    const claim = claimOf(name);
    return claim ? { name: claim.path, from: configs.query.data?.rows.find((c) => c.id === claim.config)?.title ?? claim.config } : { name, from: undefined };
  };
  const askRemove = async (entry: Identifier) => {
    if (await ask({ title: `Remove ${entry.type === 'jwt' ? claimText(entry.name).name : entry.name}?`, body: 'Cloudflare no longer tells sessions apart by it. Suggested limits, the search for endpoints and the labels for missing sign-ins depend on these identifiers, and so do rules that count requests by them.', action: 'Remove identifier' })) change.mutate({ entry, add: false });
  };
  if (withoutAddOn(list.error) && !list.data) return <AddOn zone={zone} title="Session identifiers are not available here" error={list.error!}>They tell Cloudflare which requests belong to the same client of your API.</AddOn>;
  const add = <Button kind="primary" onClick={() => setAdding(true)}><Plus size={15} /> Add identifier</Button>;
  return (
    <>
      <Card title={<><h2>Session identifiers</h2>{!!list.data?.length && <span className="count">{list.data.length} of {MAX_IDENTIFIERS}</span>}</>} actions={!!list.data?.length && list.data.length < MAX_IDENTIFIERS && add}>
        <Async query={list} needs={NEEDS}>
          {(all) => !all.length ? <Empty title="No session identifiers yet" action={add}>Name the header, cookie or token claim that differs from client to client, such as Authorization. Cloudflare uses it to suggest limits and to notice requests without a sign-in.</Empty> : (
            <div className="table-wrap">
              <table>
                <thead><tr><th>Name</th><th>Where it is</th><th><span className="sr">Actions</span></th></tr></thead>
                <tbody>
                  {all.map((entry) => {
                    const { name, from } = entry.type === 'jwt' ? claimText(entry.name) : { name: entry.name, from: undefined };
                    return (
                      <tr key={`${entry.type} ${entry.name}`}>
                        <td className="mono"><div className="cell" title={entry.name}>{name}</div></td>
                        <td>{KINDS[entry.type] ?? entry.type}{from && <div className="cell small faint">{from}</div>}</td>
                        <td className="end"><IconButton label={`Remove ${name}`} danger disabled={change.isPending} onClick={() => askRemove(entry)}><Trash2 size={15} /></IconButton></td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </Async>
      </Card>
      {adding && <AddIdentifier others={list.data ?? []} configs={(configs.query.data?.rows ?? []).map((c): [string, string] => [c.id, c.title])} busy={change.isPending} failed={change.error} onSend={(entry) => change.mutate({ entry, add: true })} onClose={() => { setAdding(false); change.reset(); }} />}
    </>
  );
}

function AddIdentifier({ others, configs, busy, failed, onSend, onClose }: { others: Identifier[]; configs: [string, string][]; busy: boolean; failed: Error | null; onSend: (entry: Identifier) => void; onClose: () => void }) {
  const [type, setType] = useState<Identifier['type']>('header');
  const [name, setName] = useState('');
  const [chosen, setConfig] = useState('');
  const config = chosen || (configs[0]?.[0] ?? '');
  const [problem, setProblem] = useState('');
  const [tries, setTries] = useState(0);
  const submit = () => {
    const entry: Identifier = { type, name: type === 'jwt' ? claimName(config, name.trim()) : type === 'header' ? name.trim().toLowerCase() : name.trim() };
    const wrong = identifierProblem(entry, others);
    setTries((n) => n + 1);
    setProblem(wrong ?? '');
    if (!wrong) onSend(entry);
  };
  const noConfig = type === 'jwt' && !configs.length;
  return (
    <Dialog title="Add identifier" onClose={onClose} onSubmit={submit} footer={<><Button onClick={onClose}>Cancel</Button><Button type="submit" kind="primary" busy={busy} disabled={noConfig}>Add identifier</Button></>}>
      <Segmented label="Where it is" options={Object.entries(KINDS) as [Identifier['type'], string][]} value={type} onChange={(t) => { setType(t); setProblem(''); }} />
      {noConfig ? <p className="muted">This needs a token configuration. Add one under JWT checks first.</p> : (
        <>
          {type === 'jwt' && <Field label="Token configuration"><select value={config} onChange={(e) => setConfig(e.target.value)}>{configs.map(([id, title]) => <option key={id} value={id}>{title}</option>)}</select></Field>}
          <Field
            label={type === 'jwt' ? 'Claim' : 'Name'}
            hint={type === 'jwt' ? 'The claim with the ID of the client, such as sub, or a path such as $.user.id.' : 'Choose one that is different for every client, and that every signed-in request carries.'}
          >
            <input value={name} spellCheck={false} autoComplete="off" placeholder={type === 'header' ? 'authorization' : type === 'cookie' ? 'session' : 'sub'} onChange={(e) => { setProblem(''); setName(e.target.value); }} />
          </Field>
        </>
      )}
      <FormError error={problem || failed} attempt={tries} />
    </Dialog>
  );
}
