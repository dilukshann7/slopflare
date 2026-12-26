import { Pencil, Plus, Trash2, X } from 'lucide-react';
import { useState } from 'react';
import { useAccount } from '../lib/account';
import { bridge, call, enc, getAll, useAction, useApi } from '../lib/api';
import { datasetOf, headersOf, kindLabel, KINDS, movesAway, nameProblem, PROVIDERS, urlOf, urlProblem, type Header, type Kind } from '../lib/destinations';
import { ago, dateTime } from '../lib/format';
import { usePins } from '../lib/pins';
import { go } from '../lib/route';
import { useWantedRow } from '../lib/wanted';
import { ask, Async, Badge, Button, Card, Dialog, Empty, Field, FormError, IconButton, Segmented, Switch } from '../ui/kit';
import { RowPin } from '../ui/pin';
import { READ, telemetry, WRITE } from './observability-parts';
import './observability.css';

const DOCS = 'https://developers.cloudflare.com/observability/export/opentelemetry/';

export interface Destination {
  slug: string;
  name: string;
  enabled: boolean;
  scripts: string[];
  configuration: { url: string; logpushDataset: string; /** Only their names. */ headers: string[]; jobStatus?: { error_message?: string; last_complete?: string; last_error?: string } };
}

const keyOf = (account: string) => ['observability-destinations', account];
async function load(account: string) {
  const list = await getAll<Omit<Destination, 'configuration'> & { configuration: Omit<Destination['configuration'], 'headers'> & { headers?: Record<string, string | null> } }>(`${telemetry(account)}/destinations`, { perPage: 50 });
  // The values are keys of other services. Nobody needs to see them, so they are dropped at once.
  return list.map((d): Destination => ({ ...d, scripts: d.scripts ?? [], configuration: { ...d.configuration, headers: Object.keys(d.configuration.headers ?? {}) } }));
}
export function useDestinations() {
  const account = useAccount();
  return useApi(keyOf(account.id), () => load(account.id));
}

/** An error counts only if nothing arrived after it. */
function delivery({ enabled, configuration: { jobStatus: job } }: Destination) {
  const good = Date.parse(job?.last_complete ?? '') || 0, bad = Date.parse(job?.last_error ?? '') || 0;
  if (!enabled) return <Badge status="off" label="Paused" />;
  if (bad > good) return <span title={job?.error_message}><Badge status="failed" label="Cannot deliver" /></span>;
  return good ? <span className="muted" title={dateTime(good)}>{ago(good)}</span> : <span className="faint">Nothing sent yet</span>;
}

export function ExportView() {
  const account = useAccount();
  const query = useDestinations();
  const [editing, setEditing] = useState<Destination | 'new'>(), pins = usePins(account.id);
  useWantedRow('export-destinations', { rows: query.data, loading: query.isFetching, idOf: (d) => d.slug, noun: 'destination' }, setEditing);
  const refresh = [keyOf(account.id)], path = `${telemetry(account.id)}/destinations`;
  const turn = useAction(({ slug, enabled }: { slug: string; name: string; enabled: boolean }) => call({ method: 'PATCH', path: `${path}/${enc(slug)}`, body: { enabled } }), { success: ({ name, enabled }) => (enabled ? `${name} is on` : `${name} is paused`), refresh, needs: WRITE });
  const remove = useAction((slug: string) => call({ method: 'DELETE', path: `${path}/${enc(slug)}` }), { success: 'Destination deleted', refresh, needs: WRITE });
  const removing = async (d: Destination) => {
    if (await ask({ title: `Delete ${d.name}?`, body: d.scripts.length ? <>{d.scripts.length === 1 ? <><b>{d.scripts[0]}</b> sends</> : <><b>{d.scripts.join(', ')}</b> send</>} data there. This stops at once. What already arrived at the other service stays there.</> : 'No Worker sends data there. What already arrived at the other service stays there.', action: 'Delete destination' })) remove.mutate(d.slug);
  };
  const add = <Button kind="primary" onClick={() => setEditing('new')}><Plus size={15} /> Add destination</Button>, rows = query.data ?? [];
  return (
    <div className="stack">
      <Card title={<><h2>Destinations</h2>{rows.length > 0 && <span className="count">{rows.length}</span>}</>} actions={rows.length > 0 && add}>
        <Async query={query} rows={3} needs={READ}>
          {(list) => !list.length ? <Empty title="No destinations yet" action={add}>Cloudflare can send the logs and traces of your Workers to another service, such as Grafana, Honeycomb, Axiom or Sentry. There you can keep them for longer than 7 days.</Empty> : (
            <>
              <div className="table-wrap">
                <table>
                  <thead><tr><th>Name</th><th>Gets</th><th>Address</th><th>Workers</th><th>Last sent</th><th>On</th><th><span className="sr">Actions</span></th></tr></thead>
                  <tbody>
                    {list.map((d) => (
                      <tr key={d.slug}>
                        <td><div className="cell" title={d.name}>{d.name}</div></td>
                        <td className="muted">{kindLabel(d.configuration.logpushDataset)}</td>
                        <td className="muted"><div className="cell mono" title={d.configuration.url}>{d.configuration.url}</div></td>
                        <td className="muted"><div className="cell" title={d.scripts.join(', ')}>{d.scripts.length ? d.scripts.join(', ') : <span className="faint">None</span>}</div></td>
                        <td>{delivery(d)}</td>
                        <td><Switch label={`Send to ${d.name}`} checked={d.enabled} disabled={turn.isPending} onChange={(enabled) => turn.mutate({ slug: d.slug, name: d.name, enabled })} /></td>
                        <td className="end"><RowPin pin={{ name: d.name, to: ['observability', 'export'], note: 'Export destination', row: { list: 'export-destinations', id: d.slug } }} pins={pins} /><IconButton label={`Edit ${d.name}`} onClick={() => setEditing(d)}><Pencil size={14} /></IconButton><IconButton danger label={`Delete ${d.name}`} disabled={remove.isPending} onClick={() => removing(d)}><Trash2 size={14} /></IconButton></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="table-foot"><span>Choose for each Worker what it sends, under <button type="button" className="link go" onClick={() => go('observability', 'recording')}>Recording</button>.</span></div>
            </>
          )}
        </Async>
      </Card>
      <p className="small muted">The other service has its own prices. <button type="button" className="link go" onClick={() => bridge.openExternal(DOCS)}>How to set it up</button></p>
      {editing && <DestinationDialog old={editing === 'new' ? undefined : editing} taken={rows.map((d) => d.name)} onClose={() => setEditing(undefined)} />}
    </div>
  );
}

function DestinationDialog({ old, taken, onClose }: { old?: Destination; taken: string[]; onClose: () => void }) {
  const account = useAccount();
  const [provider, setProvider] = useState('other'), [kind, setKind] = useState<Kind>('logs'), [name, setName] = useState(''), [url, setUrl] = useState(old?.configuration.url ?? '');
  const [rows, setRows] = useState<Header[]>(old ? old.configuration.headers.map((h) => ({ name: h, value: '' })) : PROVIDERS[0].headers), [fresh, setFresh] = useState(!old), [tried, setTried] = useState(0);
  const choose = (id: string, next: Kind) => {
    if (id !== provider) setRows(PROVIDERS.find((p) => p.id === id)!.headers);
    // An address that somebody typed stays.
    if (!url || url === urlOf(provider, kind)) setUrl(urlOf(id, next));
    setProvider(id);
    setKind(next);
  };
  const given = headersOf(rows), address = url.trim(), moved = !!old && !urlProblem(address) && movesAway(old.configuration.url, address) && old.configuration.headers.length > 0;
  const wrong = (!old && nameProblem(name.trim(), taken)) || urlProblem(address) || (fresh && given.problem) || (moved && !fresh ? 'This address belongs to another server. Enter its headers too, so that it does not get the keys of the old one.' : null);
  const path = `${telemetry(account.id)}/destinations`;
  const save = useAction(async () => {
    if (!old) return call({ method: 'POST', path, body: { name: name.trim(), enabled: true, configuration: { type: 'logpush', logpushDataset: datasetOf(kind), url: address, headers: given.headers } } });
    const now = (await load(account.id)).find((d) => d.slug === old.slug), target = (d: Destination) => JSON.stringify([d.configuration.url, [...d.configuration.headers].sort()]);
    if (!now) throw new Error('This destination was deleted elsewhere, so nothing was saved.');
    if (target(now) !== target(old)) throw new Error('This destination was changed elsewhere after you opened it, so nothing was saved. Close this window and open it again, so that the other change is not lost.');
    // Cloudflare always wants to know whether it is on. Somebody could have paused it since.
    return call({ method: 'PATCH', path: `${path}/${enc(old.slug)}`, body: { enabled: now.enabled, configuration: { type: 'logpush', url: address, headers: fresh ? given.headers : {}, ...(fresh ? { replaceHeaders: true } : {}) } } });
  }, { success: old ? `${old.name} saved` : `${name.trim()} added`, refresh: [keyOf(account.id)], needs: WRITE, inline: true, onDone: onClose });
  const edit = (i: number, next: Partial<Header>) => setRows(rows.map((r, n) => (n === i ? { ...r, ...next } : r)));
  return (
    <Dialog title={old ? `Edit ${old.name}` : 'Add destination'} onClose={() => { if (!save.isPending) onClose(); }} onSubmit={() => (wrong ? setTried(tried + 1) : save.mutate())} footer={<><Button disabled={save.isPending} onClick={onClose}>Cancel</Button><Button type="submit" kind="primary" busy={save.isPending}>{old ? 'Save' : 'Add destination'}</Button></>}>
      {!old && (
        <>
          <Field label="Service"><select value={provider} onChange={(e) => choose(e.target.value, kind)}>{PROVIDERS.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}</select></Field>
          <div className="field"><span>What it gets</span><div><Segmented label="What it gets" value={kind} onChange={(id) => choose(provider, id)} options={KINDS} /></div></div>
          <Field label="Name" hint="It cannot be changed later."><input value={name} placeholder={`${provider === 'other' ? 'my-service' : provider}-${kind}`} spellCheck={false} onChange={(e) => setName(e.target.value)} /></Field>
        </>
      )}
      <Field label="Address"><input value={url} placeholder={`https://otel.example.com/v1/${kind}`} spellCheck={false} onChange={(e) => setUrl(e.target.value)} /></Field>
      <div className="field">
        <span>Headers with the key</span>
        {fresh ? (
          <>
            {rows.map((r, i) => (
              <div key={i} className="ob-header">
                <input aria-label={`Name of header ${i + 1}`} value={r.name} placeholder="Name" spellCheck={false} onChange={(e) => edit(i, { name: e.target.value })} />
                <input aria-label={`Value of header ${i + 1}`} type="password" autoComplete="off" value={r.value} placeholder="Value" onChange={(e) => edit(i, { value: e.target.value })} />
                <IconButton label={`Remove header ${i + 1}`} onClick={() => setRows(rows.filter((_, n) => n !== i))}><X size={14} /></IconButton>
              </div>
            ))}
            <div><Button onClick={() => setRows([...rows, { name: '', value: '' }])}><Plus size={14} /> Add header</Button></div>
            <span className="hint">{old ? 'These replace all headers from before.' : PROVIDERS.find((p) => p.id === provider)!.hint}</span>
          </>
        ) : <div className="row wrap"><span className="muted">{old!.configuration.headers.length ? `${old!.configuration.headers.join(', ')} stay as they are.` : 'None.'}</span><Button onClick={() => { setFresh(true); if (!rows.length) setRows([{ name: 'Authorization', value: '' }]); }}>Enter new ones</Button></div>}
      </div>
      <p className="small muted">Cloudflare sends a small test there before it saves. After that, choose under Recording which Workers use it.</p>
      <FormError error={(tried > 0 && wrong) || save.error} attempt={tried + save.failureCount} />
    </Dialog>
  );
}
