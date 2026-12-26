import { Pencil, Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { cloudConnector as DEF } from '../data/network';
import { useAccount } from '../lib/account';
import { call, CfError, get, useAction } from '../lib/api';
import { bucketProblem, PROVIDERS, providerName, withConnector, type Connector } from '../lib/cloud-connector';
import { usePins } from '../lib/pins';
import { everything, inWords } from '../lib/rules';
import type { Zone } from '../lib/types';
import { useWantedRow } from '../lib/wanted';
import { ask, Async, Button, Card, Empty, Field, IconButton, Switch } from '../ui/kit';
import { RowPin } from '../ui/pin';
import { useResource } from '../ui/resource';
import { useWhen } from '../ui/rule-when';
import { ChangeDialog } from './compute-forms';

const NEEDS = 'Cloud Connector', PHASE = 'http_request_cloud_connector';

/** The request replaces all rules, so every change starts from the list that is at Cloudflare now. */
function useRules(zone: Zone) {
  const { query, key } = useResource(DEF, zone), path = `/zones/${zone.id}/cloud_connector/rules`;
  const load = () => get<Connector[] | null>(path).then((r) => r ?? []).catch((error) => { if (error instanceof CfError && error.status === 404) return []; throw error; });
  return { query, key, write: async (old: Connector | null, next: Connector | null) => call({ method: 'PUT', path, body: withConnector(await load(), old, next) }) };
}

/** Sends some requests to a storage service instead of the own server. */
export function CloudConnectors({ zone }: { zone: Zone }) {
  const { query, key, write } = useRules(zone), rules = (query.data?.rows ?? []) as Connector[], [open, setOpen] = useState<{ rule?: Connector }>(), nameOf = (r: Connector) => r.description || r.parameters?.host || 'rule', pins = usePins(useAccount().id);
  useWantedRow(DEF.id, { rows: query.data ? rules : undefined, loading: query.isFetching, idOf: (r) => r.id ?? '', noun: 'rule' }, (rule) => setOpen({ rule }));
  const change = useAction(({ old, next }: { old: Connector; next: Connector | null; done: string }) => write(old, next), { success: (v) => v.done, refresh: [key], needs: NEEDS });
  const toggle = async (r: Connector, on: boolean) => { if (await ask(on ? { title: `Use the rule ${nameOf(r)}?`, body: `Requests that match it go to ${r.parameters?.host} within seconds, and no longer to your server.`, action: 'Turn on rule', safe: true } : { title: `Stop using the rule ${nameOf(r)}?`, body: 'Requests that it matched go to your server again.', action: 'Turn off rule' })) change.mutate({ old: r, next: { ...r, enabled: on }, done: on ? 'Rule turned on' : 'Rule turned off' }); };
  const add = <Button kind="primary" onClick={() => setOpen({})}><Plus size={15} /> Add rule</Button>;
  return (
    <Card title={<><h2>Cloud Connector rules</h2>{rules.length > 0 && <span className="count">{rules.length}</span>}</>} actions={rules.length > 0 && add}>
      <Async query={query} needs={NEEDS}>
        {() => !rules.length ? <Empty title="No rules yet" action={add}>A rule takes some addresses of your site from a storage service, such as pictures from R2 or Amazon S3. Your server does not see these requests.</Empty> : (
          <>
            <div className="table-wrap">
              <table>
                <thead><tr><th>Rule</th><th>Requests that match</th><th>Goes to</th><th>On</th><th><span className="sr">Actions</span></th></tr></thead>
                <tbody>
                  {rules.map((r, i) => (
                    <tr key={r.id ?? i}>
                      <td><div className="cell">{nameOf(r)}</div></td><td>{everything(r.expression ?? '') ? 'Every request' : <span className={inWords(r.expression ?? '') ? 'rule-when' : 'rule-when mono'} title={r.expression}>{inWords(r.expression ?? '') || r.expression}</span>}</td><td>{providerName(r.provider)}<div className="small faint mono cell" title={r.parameters?.host}>{r.parameters?.host}</div></td>
                      <td><Switch label={`On: ${nameOf(r)}`} checked={r.enabled !== false} disabled={change.isPending} onChange={(on) => toggle(r, on)} /></td>
                      <td className="end">{r.id && <RowPin pin={{ name: nameOf(r), to: ['zones', zone.id, 'rules', DEF.id], note: 'Cloud Connector rule', row: { list: DEF.id, id: r.id } }} pins={pins} />}<IconButton label={`Edit ${nameOf(r)}`} disabled={change.isPending} onClick={() => setOpen({ rule: r })}><Pencil size={15} /></IconButton><IconButton danger label={`Delete ${nameOf(r)}`} disabled={change.isPending} onClick={async () => { if (await ask({ title: `Delete the rule ${nameOf(r)}?`, body: 'Requests that it matched go to your server again. The files in the storage stay.', action: 'Delete rule' })) change.mutate({ old: r, next: null, done: 'Rule deleted' }); }}><Trash2 size={15} /></IconButton></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="table-foot"><span>These rules come last, after all others. A domain can have 10 on Free, 25 on Pro and 50 on Business.</span></div>
          </>
        )}
      </Async>
      {open && <RuleDialog zone={zone} rule={open.rule} write={write} refresh={[key]} onClose={() => setOpen(undefined)} />}
    </Card>
  );
}

function RuleDialog({ zone, rule, write, refresh, onClose }: { zone: Zone; rule?: Connector; write: (old: Connector | null, next: Connector) => Promise<unknown>; refresh: unknown[][]; onClose: () => void }) {
  const start = { name: rule?.description ?? '', provider: rule?.provider ?? 'cloudflare_r2', host: rule?.parameters?.host ?? '' }, [f, setForm] = useState(start), set = (c: Partial<typeof start>) => setForm((x) => ({ ...x, ...c })), when = useWhen({ start: rule?.expression, phase: PHASE, all: 'Every request to this domain goes to the storage. Your server gets none any more.' }), provider = PROVIDERS.find(([id]) => id === f.provider), host = f.host.trim().replace(/^https?:\/\//, '').replace(/\/.*$/, '');
  const next = (): Connector => ({ ...rule, enabled: rule?.enabled ?? true, description: f.name.trim(), provider: f.provider, expression: when.expression, parameters: { ...rule?.parameters, host } });
  return (
    <ChangeDialog wide title={rule ? `Edit ${rule.description || 'rule'}` : 'Add rule'} action={rule ? 'Save rule' : 'Add rule'} success={rule ? 'Rule saved' : 'Rule added'} needs={NEEDS} refresh={refresh} onClose={onClose} problem={() => (!f.name.trim() ? 'Give the rule a name.' : bucketProblem(f.provider, host) ?? when.problem())} same={() => !!rule && JSON.stringify(f) === JSON.stringify(start) && when.expression === rule.expression}
      sure={async () => rule?.enabled === false || ask({ title: everything(when.expression) ? `Send every request of ${zone.name} to the storage?` : `Send these requests to ${host}?`, body: `This counts within seconds. ${everything(when.expression) ? 'Your server gets no requests any more, and pages that are not in the storage give an error.' : 'Files that are not in the storage give an error.'} Everybody has to be allowed to read the bucket.`, action: rule ? 'Save rule' : 'Add rule', safe: !everything(when.expression) })} send={() => write(rule ?? null, next())}>
      <Field label="Name"><input value={f.name} placeholder="Pictures from the bucket" onChange={(e) => set({ name: e.target.value })} /></Field>
      {when.part}
      <div className="mv-pair">
        <Field label="Storage"><select value={f.provider} onChange={(e) => set({ provider: e.target.value })}>{!provider && <option>{f.provider}</option>}{PROVIDERS.map(([id, name]) => <option key={id} value={id}>{name}</option>)}</select></Field>
        <Field label={f.provider === 'cloudflare_r2' ? 'Custom domain of the bucket' : 'Address of the bucket'} hint={provider?.[2]}><input className="mono" value={f.host} spellCheck={false} placeholder={provider?.[3]} onChange={(e) => set({ host: e.target.value })} /></Field>
      </div>
      <p className="small muted">The path stays the same: /images/a.png is looked for as images/a.png in the bucket. Another path needs a URL rewrite rule.</p>
    </ChangeDialog>
  );
}
