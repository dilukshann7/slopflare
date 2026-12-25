import { Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { NEEDS, tokenConfigs } from '../data/api-shield';
import { useAction } from '../lib/api';
import { claimName, claimOf, identifierProblem, MAX_IDENTIFIERS, sameIdentifier, type Identifier } from '../lib/api-shield';
import type { Zone } from '../lib/types';
import { ask, Async, Button, Card, Dialog, Empty, Field, FormError, IconButton, Segmented } from '../ui/kit';
import { useResource } from '../ui/resource';
import { AddOn, EDIT, keyOf, loadSessions, saveSessions, useSessions, withoutAddOn } from './api-shield-parts';

const KINDS: Record<Identifier['type'], string> = { header: 'Header', cookie: 'Cookie', jwt: 'Claim of a token' };

/** Cloudflare replaces the whole list, so it is read again right before every change. Entries stay as they came. */
const useChange = (zone: Zone, options: { inline?: boolean; onDone?: () => void } = {}) => useAction(async ({ entry, add }: { entry: Identifier; add: boolean }) => {
  const now = await loadSessions(zone), rest = now.filter((i) => !sameIdentifier(i, entry));
  if (add) {
    const problem = identifierProblem(entry, now);
    if (problem) throw new Error(problem);
  } else if (rest.length === now.length) return;
  await saveSessions(zone, add ? [...now, entry] : rest);
}, { success: ({ add }) => (add ? 'Identifier added' : 'Identifier removed'), refresh: [keyOf(zone, 'sessions')], needs: EDIT, ...options });

export function SessionIdentifiers({ zone }: { zone: Zone }) {
  const list = useSessions(zone);
  const configs = useResource(tokenConfigs, zone);
  const [adding, setAdding] = useState(false);
  const change = useChange(zone);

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
      {adding && <AddIdentifier zone={zone} others={list.data ?? []} configs={(configs.query.data?.rows ?? []).map((c): [string, string] => [c.id, c.title])} onClose={() => setAdding(false)} />}
    </>
  );
}

function AddIdentifier({ zone, others, configs, onClose }: { zone: Zone; others: Identifier[]; configs: [string, string][]; onClose: () => void }) {
  const save = useChange(zone, { inline: true, onDone: onClose });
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
    if (!wrong) save.mutate({ entry, add: true });
  };
  const noConfig = type === 'jwt' && !configs.length;
  return (
    <Dialog title="Add identifier" stay={save.isPending} onClose={() => { if (!save.isPending) onClose(); }} onSubmit={submit} footer={<><Button disabled={save.isPending} onClick={onClose}>Cancel</Button><Button type="submit" kind="primary" busy={save.isPending} disabled={noConfig}>Add identifier</Button></>}>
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
      <FormError error={problem || save.error} attempt={tries} />
    </Dialog>
  );
}
