import { javascript } from '@codemirror/lang-javascript';
import { EditorState } from '@codemirror/state';
import { basicSetup, EditorView } from 'codemirror';
import { ArrowUpRight, FileCode, Info, Lock, Pencil, Plus, Trash2, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { SECTIONS } from '../data/resources';
import { useAccount } from '../lib/account';
import { bridge, call, copy, enc, get, useAction, useApi } from '../lib/api';
import { MAX_TAGS, tagProblem } from '../lib/compute';
import { ago, dateTime, percent } from '../lib/format';
import { leave } from '../lib/leave';
import { PART, partIn, tagsOf, type CustomerScript } from '../lib/platforms';
import { go } from '../lib/route';
import { bindingLabel, BINDINGS, bindingTarget, changeBindings, changedElsewhere, isSecret, isVariable, keepsLogs, loggedShare, lostBindings, readSource, withLogs, type Binding, type Observability, type Source } from '../lib/worker';
import { RangePicker, useRange } from '../ui/figures';
import { ask, Async, Button, Card, Dialog, Empty, Field, FormError, IconButton, Page, Tabs } from '../ui/kit';
import { ResourceCard, useResource } from '../ui/resource';
import { OpenInCloudflare } from './compute-parts';
import { EventsView } from './observability-events';
import { SpanPicker, useForget, useView } from './observability-parts';
import { DeleteByTag } from './platforms-cleanup';
import { PlatformMetrics } from './platforms-metrics';
import { theme } from './worker-editor';
import { BindingDialog, SecretDialog, Target, VariableDialog } from './workers';

const NEEDS = 'Workers Scripts';
const namespaces = SECTIONS.platforms[0];
const toNamespace = (name: string) => go('platforms', namespaces.id, name);

/** Above the list of namespaces: what this product is for, because few accounts have it. */
export function PlatformsIntro() {
  return (
    <div className="note-box">
      <Info size={16} />
      <div>
        Workers for Platforms runs code that your own customers write, with a separate Worker for each of them. It is a paid product with its own monthly price.{' '}
        <button className="link go" onClick={() => bridge.openExternal('https://developers.cloudflare.com/cloudflare-for-platforms/workers-for-platforms/reference/pricing/')}>See the prices <ArrowUpRight size={12} /></button>
      </div>
    </div>
  );
}
export const OpenPlatforms = () => <OpenInCloudflare path="workers-for-platforms" />;

export function PlatformPage({ namespace, worker, tab }: { namespace: string; /** Or a tab of the namespace, behind a sign that no name can begin with. */ worker?: string; tab?: string }) {
  const part = partIn(worker);
  return worker && part === undefined ? <CustomerWorker key={`${namespace}/${worker}`} namespace={namespace} name={worker} tab={tab} /> : <Namespace key={namespace} name={namespace} tab={part} />;
}

type NamespaceTab = 'metrics' | 'workers' | 'settings';
const NAMESPACE_TABS: [NamespaceTab, string][] = [['metrics', 'Metrics'], ['workers', 'Workers'], ['settings', 'Settings']];

function Namespace({ name, tab: at }: { name: string; tab?: string }) {
  const tab = NAMESPACE_TABS.find(([t]) => t === at)?.[0] ?? 'metrics', [range, setRange] = useRange('platforms');
  const { query } = useResource(namespaces);
  const row = query.data?.rows.find((r) => r.namespace_name === name);
  const account = useAccount();
  const scripts = useResource(namespaces.child!({ namespace_name: name }), undefined, !!row);
  const count = scripts.query.data?.rows.length ?? row?.script_count;
  const list = ['resource', `/accounts/${account.id}/workers/dispatch/namespaces`];
  const remove = useAction(() => call({ method: 'DELETE', path: `${list[1]}/${enc(name)}` }), { success: 'Namespace deleted', refresh: [list], needs: NEEDS, onDone: () => leave(['platforms', namespaces.id, name], 'platforms') });
  return (
    <Page title={row ? name : '\u00a0'} back={{ label: namespaces.title, onClick: () => go('platforms') }} sub={row && (row.trusted_workers ? 'The Workers in it are trusted: they share the cache of your domain' : 'The Workers in it are kept apart from each other')} part={tab === 'metrics' ? undefined : NAMESPACE_TABS.find(([t]) => t === tab)![1]} actions={<>{tab === 'metrics' && <RangePicker value={range} onChange={setRange} />}<OpenPlatforms /></>}>
      <Tabs tabs={NAMESPACE_TABS} value={tab} onChange={(t) => go('platforms', namespaces.id, name, ...(t === 'metrics' ? [] : [`${PART}${t}`]))} />
      <Async query={query} bare needs={NEEDS}>
        {() => !row ? <Card><Empty title="This namespace no longer exists">It may have been deleted since the list was loaded.</Empty></Card> : tab === 'metrics' ? <PlatformMetrics namespace={name} range={range} /> : tab === 'workers' ? (
          <ResourceCard def={namespaces.child!(row)} parent={row} place={['platforms', namespaces.id, name]} toolbar={<DeleteByTag namespace={name} rows={(scripts.query.data?.rows ?? []) as CustomerScript[]} refresh={[scripts.key, list]} />} />
        ) : (
          <div className="stack">
            <Card title="Send requests to these Workers" pad>
              <p className="muted cx-gap">Visitors reach them only through a Worker of yours. Give that Worker a binding to this namespace in its Wrangler configuration, then pick the customer’s Worker by its name.</p>
              <Snippet text={`"dispatch_namespaces": [{ "binding": "CUSTOMERS", "namespace": ${JSON.stringify(name)} }]\n\n// In your Worker:\nreturn env.CUSTOMERS.get('name-of-the-worker').fetch(request);`} />
            </Card>
            <Card>
              <div className="setting">
                <div><h3>Delete all Workers of a customer</h3><p>{tagsOf((scripts.query.data?.rows ?? []) as CustomerScript[]).length ? 'Finds them by a tag, and shows them before anything is deleted' : 'This works if your platform gives each Worker a tag, such as customer-123'}</p></div>
                <DeleteByTag namespace={name} rows={(scripts.query.data?.rows ?? []) as CustomerScript[]} refresh={[scripts.key, list]} />
              </div>
              <div className="setting">
                <div><h3>Delete this namespace</h3><p>{count ? 'Cloudflare deletes only empty namespaces, so delete its Workers first' : 'It is empty. It cannot be brought back, and a namespace cannot be renamed'}</p></div>
                <Button kind="danger" disabled={!!count} busy={remove.isPending} onClick={async () => {
                  if (await ask({ title: `Delete the namespace ${name}?`, body: namespaces.remove!.warning as string, action: 'Delete namespace', typeToConfirm: name })) remove.mutate();
                }}><Trash2 size={14} /> Delete namespace</Button>
              </div>
            </Card>
          </div>
        )}
      </Async>
    </Page>
  );
}

const Snippet = ({ text }: { text: string }) => <div className="inset cx-text"><pre>{text}</pre><span className="cx-text-tools"><Button onClick={() => copy(text, 'Code copied')}>Copy</Button></span></div>;

/* ---------- One Worker of a customer ---------- */

interface Script {
  modified_on?: string;
  script?: { has_modules?: boolean };
}
interface Settings {
  observability?: Observability | null;
  bindings?: Binding[];
  compatibility_date?: string;
  compatibility_flags?: string[];
}
interface Change {
  save?: Binding;
  remove?: string;
  /** The binding as this page showed it. */
  old?: Binding;
  done: string;
}

type WorkerTab = 'metrics' | 'logs' | 'settings' | 'code';
const WORKER_TABS: [WorkerTab, string][] = [['metrics', 'Metrics'], ['logs', 'Logs'], ['settings', 'Settings'], ['code', 'Code']];

function CustomerWorker({ namespace, name, tab: at }: { namespace: string; name: string; tab?: string }) {
  const account = useAccount();
  const path = `/accounts/${account.id}/workers/dispatch/namespaces/${enc(namespace)}/scripts/${enc(name)}`;
  const tab = WORKER_TABS.find(([t]) => t === at)?.[0] ?? 'metrics', [range, setRange] = useRange('platforms'), [view, change] = useView(name);
  useForget('telemetry', account.id, name);
  const query = useApi(['dispatch-worker', account.id, namespace, name], () => get<Script>(path));
  const gone = query.error?.status === 404;
  return (
    <Page title={name} back={{ label: namespace, onClick: () => toNamespace(namespace) }} sub={query.data && <span title={dateTime(query.data.modified_on)}>Changed {ago(query.data.modified_on)}</span>} part={tab === 'metrics' ? undefined : WORKER_TABS.find(([t]) => t === tab)![1]} actions={tab === 'metrics' ? <RangePicker value={range} onChange={setRange} /> : tab === 'logs' ? <SpanPicker view={view} change={change} /> : <OpenPlatforms />}>
      {gone ? <Card><Empty title="This Worker no longer exists" action={<Button onClick={() => toNamespace(namespace)}>Show the others</Button>}>It may have been deleted since the list was loaded.</Empty></Card> : (
        <Async query={query} bare needs={NEEDS}>
          {(worker) => (
            <div className="stack">
              <Tabs value={tab} onChange={(t) => go('platforms', namespaces.id, namespace, name, ...(t === 'metrics' ? [] : [t]))} tabs={WORKER_TABS} />
              {tab === 'metrics' ? <PlatformMetrics namespace={namespace} worker={name} range={range} /> : tab === 'logs' ? <Logs path={path} namespace={namespace} name={name} view={view} change={change} /> : tab === 'settings' ? <WorkerSettings path={path} namespace={namespace} name={name} /> : <Code path={path} modules={worker.script?.has_modules} version={worker.modified_on} />}
            </div>
          )}
        </Async>
      )}
    </Page>
  );
}

/** What a customer's Worker logged, if Cloudflare keeps it. */
function Logs({ path, namespace, name, view, change }: { path: string; namespace: string; name: string; view: ReturnType<typeof useView>[0]; change: ReturnType<typeof useView>[1] }) {
  const account = useAccount(), key = ['dispatch-settings', account.id, namespace, name], query = useApi(key, () => get<Settings>(`${path}/settings`)), known = !!query.data, on = keepsLogs(query.data?.observability), share = loggedShare(query.data?.observability);
  const keep = useAction(async () => {
    const { observability } = await get<Settings>(`${path}/settings`);
    await call({ method: 'PATCH', path: `${path}/settings`, form: { settings: JSON.stringify({ observability: withLogs(observability, true) }) } });
  }, { success: 'Cloudflare keeps the logs now', refresh: [key], needs: NEEDS });
  const turnOn = async () => { if (await ask({ title: `Keep the logs of ${name}?`, body: 'Cloudflare stores what this Worker does and logs for 7 days. That counts towards the data for logs: Workers Paid includes 50 GB a month, and each GB after that costs $0.25. Storing costs extra from about 43 GB a month on. If your platform uploads the Worker again without this setting, it is off again.', action: 'Keep logs', safe: true })) keep.mutate(); };
  return (
    <EventsView
      worker={name} view={view} change={change} note={`${on && share < 1 ? `Only ${percent(share, 1)} of the requests are logged. ` : ''}Logs are found by the name of the Worker, so another one with the same name appears here too.`}
      off={known && !on && 'Cloudflare can store what this Worker does and logs for up to 7 days. Your platform can also turn that on for every Worker that it uploads.'}
      offAction={known && !on && <Button kind="primary" busy={keep.isPending} onClick={turnOn}>Keep logs</Button>}
    />
  );
}

function WorkerSettings({ path, namespace, name }: { path: string; namespace: string; name: string }) {
  const account = useAccount();
  const keys = { worker: ['dispatch-worker', account.id, namespace, name], settings: ['dispatch-settings', account.id, namespace, name], tags: ['dispatch-tags', account.id, namespace, name], list: ['resource', `/accounts/${account.id}/workers/dispatch/namespaces/${enc(namespace)}/scripts`], all: ['resource', `/accounts/${account.id}/workers/dispatch/namespaces`] };
  const settings = useApi(keys.settings, () => get<Settings>(`${path}/settings`));
  const loadTags = async () => (await get<string[] | null>(`${path}/tags`)) ?? [];
  const tags = useApi(keys.tags, loadTags);
  const [dialog, setDialog] = useState<{ kind: 'variable' | 'binding'; old?: Binding } | { kind: 'secret'; name?: string } | { kind: 'tag' } | null>(null);
  const close = () => setDialog(null);
  const refresh = [keys.settings, keys.worker, keys.list];

  const untag = useAction((tag: string) => call({ method: 'DELETE', path: `${path}/tags/${enc(tag)}` }), { success: 'Tag removed', refresh: [keys.tags, keys.list], needs: NEEDS });
  const removeSecret = useAction((secret: string) => call({ method: 'DELETE', path: `${path}/secrets/${enc(secret)}`, query: { url_encoded: true } }), { success: 'Secret deleted', refresh, needs: NEEDS });
  const remove = useAction(() => call({ method: 'DELETE', path }), { success: `${name} deleted`, refresh: [keys.list, keys.all], needs: NEEDS, onDone: () => leave(['platforms', namespaces.id, namespace, name], 'platforms', namespaces.id, namespace) });
  const apply = useAction(async ({ save, remove, old }: Change) => {
    // The change is based on what Cloudflare has now, not on what this page loaded earlier.
    const now = (await get<Settings>(`${path}/settings`)).bindings ?? [];
    const target = save?.name ?? remove!;
    const problem = changedElsewhere(target, old, now.find((b) => b.name === target));
    if (problem) throw new Error(problem);
    const bindings = changeBindings(now, { save, remove });
    await call({ method: 'PATCH', path: `${path}/settings`, form: { settings: JSON.stringify({ bindings }) } });
    const lost = lostBindings(bindings, (await get<Settings>(`${path}/settings`)).bindings ?? []);
    if (lost.length) throw new Error(`Cloudflare saved this but dropped ${lost.join(', ')}. Upload the Worker again to get ${lost.length === 1 ? 'it' : 'them'} back.`);
  }, { success: (c) => c.done, refresh, needs: NEEDS, onDone: (c) => { if (c.save) close(); } });

  const bindings = settings.data?.bindings ?? [];
  const variables = bindings.filter(isVariable), others = bindings.filter((b) => !isVariable(b));
  const taken = bindings.map((b) => b.name);
  const drop = async (b: Binding, what: string) => {
    if (await ask({ title: `Delete ${b.name}?`, body: `Code that reads env.${b.name} may fail. ${what}The change is live at once.`, action: isVariable(b) ? 'Delete variable' : 'Delete binding' })) apply.mutate({ remove: b.name, old: b, done: `${b.name} deleted` });
  };
  const save = (old?: Binding) => (binding: Binding) => apply.mutate({ save: binding, old, done: `${binding.name} saved` });

  return (
    <div className="stack">
      <Card title="Tags" actions={<Button disabled={!tags.data || tags.data.length >= MAX_TAGS} onClick={() => setDialog({ kind: 'tag' })}><Plus size={14} /> Add tag</Button>}>
        <Async query={tags} rows={1} needs={NEEDS}>
          {(list) => !list.length ? <Empty title="No tags">Tags help you find Workers, for example by customer or by plan.</Empty> : (
            <ul className="cx-tags">
              {list.map((tag) => <li key={tag}><span className="mono break">{tag}</span><IconButton label={`Remove the tag ${tag}`} disabled={untag.isPending} onClick={async () => {
                if (await ask({ title: `Remove the tag ${tag}?`, body: 'Programs that look for this tag no longer find the Worker.', action: 'Remove tag' })) untag.mutate(tag);
              }}><X size={13} /></IconButton></li>)}
            </ul>
          )}
        </Async>
      </Card>

      <Card title="Variables and secrets" actions={<><Button disabled={!settings.data} onClick={() => setDialog({ kind: 'variable' })}><Plus size={14} /> Add variable</Button><Button disabled={!settings.data} onClick={() => setDialog({ kind: 'secret' })}><Lock size={13} /> Add secret</Button></>}>
        <Async query={settings} rows={3} needs={NEEDS}>
          {() => !variables.length ? <Empty title="No variables or secrets">Values that the code reads from env. A secret is encrypted, and nobody can view it after saving.</Empty> : (
            <div className="table-wrap">
              <table>
                <thead><tr><th>Name</th><th>Type</th><th>Value</th><th><span className="sr">Actions</span></th></tr></thead>
                <tbody>
                  {variables.map((b) => (
                    <tr key={b.name}>
                      <td className="mono"><div className="cell" title={b.name}>{b.name}</div></td>
                      <td className="muted">{b.type === 'json' ? 'JSON' : isSecret(b) ? 'Secret' : 'Text'}</td>
                      <td>{isSecret(b) ? <span className="faint">Hidden</span> : <div className="cell mono wk-value" title={bindingTarget(b)}>{bindingTarget(b)}</div>}</td>
                      <td className="end">
                        {isSecret(b) ? (
                          <>
                            {b.type === 'secret_text' && <Button aria-label={`Replace the value of ${b.name}`} onClick={() => setDialog({ kind: 'secret', name: b.name })}>Replace value</Button>}{' '}
                            <IconButton label={`Delete ${b.name}`} danger disabled={removeSecret.isPending} onClick={async () => {
                              if (await ask({ title: `Delete ${b.name}?`, body: 'Cloudflare cannot show or restore the value afterwards. Code that reads this secret may fail.', action: 'Delete secret' })) removeSecret.mutate(b.name);
                            }}><Trash2 size={14} /></IconButton>
                          </>
                        ) : (
                          <>
                            <IconButton label={`Edit ${b.name}`} onClick={() => setDialog({ kind: 'variable', old: b })}><Pencil size={14} /></IconButton>
                            <IconButton label={`Delete ${b.name}`} danger disabled={apply.isPending} onClick={() => drop(b, '')}><Trash2 size={14} /></IconButton>
                          </>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Async>
      </Card>

      <Card title="Bindings" actions={<Button disabled={!settings.data} onClick={() => setDialog({ kind: 'binding' })}><Plus size={14} /> Add binding</Button>}>
        <Async query={settings} rows={2} needs={NEEDS}>
          {() => !others.length ? <Empty title="No bindings">A binding gives the code access to something in your account, such as a KV namespace. Give each customer only their own.</Empty> : (
            <div className="table-wrap">
              <table>
                <thead><tr><th>Name</th><th>Type</th><th>Points to</th><th><span className="sr">Actions</span></th></tr></thead>
                <tbody>
                  {others.map((b) => (
                    <tr key={b.name}>
                      <td className="mono"><div className="cell" title={b.name}>{b.name}</div></td>
                      <td className="muted">{bindingLabel(b.type)}</td>
                      <td><Target binding={b} /></td>
                      <td className="end">
                        {BINDINGS[b.type]?.key && <IconButton label={`Edit ${b.name}`} onClick={() => setDialog({ kind: 'binding', old: b })}><Pencil size={14} /></IconButton>}
                        <IconButton label={`Delete ${b.name}`} danger disabled={apply.isPending} onClick={() => drop(b, 'What it points to is not deleted. ')}><Trash2 size={14} /></IconButton>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Async>
      </Card>

      <Card title="Runtime">
        <div className="setting"><h3>Compatibility date</h3><span className="mono">{settings.data?.compatibility_date || '–'}</span></div>
        {!!settings.data?.compatibility_flags?.length && <div className="setting"><h3>Compatibility flags</h3><span className="mono break">{settings.data.compatibility_flags.join(', ')}</span></div>}
        <div className="setting">
          <div><h3>Delete this Worker</h3><p>It stops running at once. Its secrets and its Durable Objects are deleted</p></div>
          <Button kind="danger" busy={remove.isPending} onClick={async () => {
            if (await ask({ title: `Delete ${name}?`, body: 'The Worker of this customer stops running at once. Its secrets are deleted, and so is all data in Durable Objects that it defines. This cannot be undone.', action: 'Delete Worker', typeToConfirm: name })) remove.mutate();
          }}><Trash2 size={14} /> Delete Worker</Button>
        </div>
      </Card>

      {dialog?.kind === 'variable' && <VariableDialog old={dialog.old} taken={taken} busy={apply.isPending} onClose={close} onSave={save(dialog.old)} />}
      {dialog?.kind === 'binding' && <BindingDialog old={dialog.old} taken={taken} busy={apply.isPending} onClose={close} onSave={save(dialog.old)} />}
      {dialog?.kind === 'secret' && <SecretDialog path={path} name={name} secret={dialog.name} taken={dialog.name ? [] : taken} refresh={refresh} onClose={close} />}
      {dialog?.kind === 'tag' && <TagDialog path={path} tags={tags.data ?? []} load={loadTags} refresh={[keys.tags, keys.list]} onClose={close} />}
    </div>
  );
}

function TagDialog({ path, tags, load, refresh, onClose }: { path: string; tags: string[]; load: () => Promise<string[]>; refresh: string[][]; onClose: () => void }) {
  const [tag, setTag] = useState('');
  const [tried, setTried] = useState(0);
  const problem = tagProblem(tag, tags);
  const save = useAction(async () => {
    const now = tagProblem(tag, await load());
    if (now) throw new Error(now);
    await call({ method: 'PUT', path: `${path}/tags/${enc(tag)}` });
  }, { success: 'Tag added', refresh, needs: NEEDS, inline: true, onDone: onClose });
  return (
    <Dialog title="Add tag" stay={save.isPending} onClose={() => { if (!save.isPending) onClose(); }} onSubmit={() => { setTried(tried + 1); if (!problem) save.mutate(); }} footer={<><Button disabled={save.isPending} onClick={onClose}>Cancel</Button><Button type="submit" kind="primary" busy={save.isPending}>Add tag</Button></>}>
      <Field label="Tag" hint={`For example customer-123 or production. Up to ${MAX_TAGS} for each Worker.`}><input className="mono" value={tag} spellCheck={false} onChange={(e) => setTag(e.target.value.trim())} /></Field>
      <FormError error={tried ? (problem ?? save.error) : null} attempt={tried} />
    </Dialog>
  );
}

/* ---------- Code ---------- */

function Code({ path, modules, version }: { path: string; modules?: boolean; version?: string }) {
  const query = useApi(['dispatch-code', path, version], async () => readSource(await call({ path: `${path}/content`, raw: true }), modules));
  return <Async query={query} rows={8} bare needs={NEEDS}>{(source) => source?.modules.length ? <CodeView source={source} /> : <Card><Empty title="The code cannot be shown">It is not text. Use Wrangler or the program that uploaded it.</Empty></Card>}</Async>;
}

function CodeView({ source }: { source: Source }) {
  const [file, setFile] = useState(source.entry);
  const module = source.modules.find((m) => m.name === file) ?? source.modules[0];
  const host = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!host.current) return;
    const view = new EditorView({ parent: host.current, state: EditorState.create({ doc: module.text ?? '', extensions: [basicSetup, /javascript|json|typescript/.test(module.type) ? javascript() : [], theme, EditorState.readOnly.of(true), EditorView.contentAttributes.of({ 'aria-label': `Code of ${module.name}` })] }) });
    return () => view.destroy();
  }, [module]);
  return (
    <Card title="Code" actions={module.text !== undefined && <Button onClick={() => copy(module.text!, 'Code copied')}>Copy {source.modules.length > 1 ? 'this file' : 'code'}</Button>}>
      <div className="wk-messages"><div className="note-box"><Lock size={15} /><div>You can read the code here but not change it. Your platform uploads new code, and that replaces the old one at once.</div></div></div>
      <div className={`wk-editor ${source.modules.length > 1 ? 'files' : ''}`}>
        {source.modules.length > 1 && (
          <nav className="wk-files" aria-label="Files">
            {source.modules.map((m) => <button key={m.name} aria-current={m.name === module.name ? 'true' : undefined} title={m.name} onClick={() => setFile(m.name)}><FileCode size={14} /><span className="cell">{m.name}</span></button>)}
          </nav>
        )}
        {module.text === undefined ? <div className="wk-cm"><Empty title="Not a text file">It cannot be shown here.</Empty></div> : <div className="wk-cm" ref={host} />}
      </div>
    </Card>
  );
}
