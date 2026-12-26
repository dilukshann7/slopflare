import { ArrowUpRight, Check, CircleAlert, Info, Pencil, Plus, RefreshCw, Trash2, X } from 'lucide-react';
import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useState, type ReactNode } from 'react';
import { pipelines, sinks, streams } from '../data/pipelines';
import { useAccount } from '../lib/account';
import { bridge, call, enc, explain, get, useAction, useApi } from '../lib/api';
import { dateTime } from '../lib/format';
import { leave } from '../lib/leave';
import { basicSql, bindingFor, COMPRESSION, compressionName, curlFor, EMPTY_SINK, exampleEvent, fieldsFrom, FIELD_TYPES, flowOf, httpBody, isSettled, isTable, LEAST_SECONDS, megabytes, mentions, nameIn, nameProblem, originsOf, originsProblem, otherTables, PATTERNS, rollingBody, rollingProblem, sinkBody, sinkProblem, SINK_TYPES, STATUS, streamBody, streamProblem, typeName, workerFor, type FieldDraft, type SchemaField, type SinkDraft, type StreamDraft, type Table } from '../lib/pipelines';
import { changedSince, dropPath, type Resource, type Row } from '../lib/resource';
import type { RangeId } from '../lib/ranges';
import { go, useRoute } from '../lib/route';
import { RangePicker, useRange } from '../ui/figures';
import { ask, Async, Badge, Button, Card, CopyButton, Dialog, Field, FormError, IconButton, Page, Segmented, Switch, Tabs } from '../ui/kit';
import { ResourceCard, useResource } from '../ui/resource';
import { Choices } from '../ui/steps';
import { toast } from '../ui/toast';
import { BucketFields, Code, KeyFields, NotKept, placeName, R2KeyHelp, R2_TOKENS, Web } from './moving-parts';
import { PIPELINE_COLUMNS, PipelineMetrics, PipelinesTotals } from './pipelines-metrics';

const PAGE = 'pipelines';
const NEEDS = 'Pipelines';
const ALL = [pipelines, streams, sinks];
const PRICES = 'https://developers.cloudflare.com/basin-pipelines/platform/pricing/';

export function Pipelines({ part, id }: { part?: string; id?: string }) {
  if (id && part === streams.id) return <StreamPage key={id} id={id} />;
  if (id && part === sinks.id) return <SinkPage key={id} id={id} />;
  if (id && part === pipelines.id) return <PipelinePage key={id} id={id} />;
  return <Lists def={ALL.find((d) => d.id === part) ?? pipelines} />;
}

function Lists({ def }: { def: Resource }) {
  const [creating, setCreating] = useState(false);
  const { query } = useResource(def);
  const close = () => setCreating(false);
  // Cloudflare deletes pipelines together with their stream, so the remembered list can be wrong.
  useEffect(() => { if (def === pipelines && query.data) void query.refetch(); }, [def]);
  const add = <Button kind="primary" onClick={() => setCreating(true)}><Plus size={15} /> Add {def.noun}</Button>;
  return (
    <Page title="Pipelines" part={def === pipelines ? undefined : def.title} actions={<Button onClick={() => bridge.openExternal('https://dash.cloudflare.com/?to=/:account/pipelines/overview')}><ArrowUpRight size={14} /> Open in Cloudflare</Button>}>
      <Segmented label="Show" value={def.id} onChange={(id) => { close(); go(PAGE, id); }} options={ALL.map((d) => [d.id, d.title])} />
      <PipelinesTotals />
      <ResourceCard key={def.id} def={def} place={[PAGE, def.id]} toolbar={query.data && add} more={PIPELINE_COLUMNS[def.id]} />
      <p className="muted small">Events go into a stream, a pipeline reads them with SQL, and a sink says where they are written. Cloudflare charges for data above a monthly amount, and pipelines need the Workers Paid plan. <Web to={PRICES}>See the prices</Web></p>
      {creating && (def === streams ? <NewStream onClose={close} /> : def === sinks ? <NewSink onClose={close} /> : <NewPipeline onClose={close} />)}
    </Page>
  );
}

/** One item as Cloudflare returns it now, without keys. */
function useItem(def: Resource, id: string, poll?: (row?: Row) => number | undefined) {
  const account = useAccount(), client = useQueryClient();
  const path = `/accounts/${account.id}/${def.path}/${enc(id)}`, key = ['pipelines', account.id, def.id, id];
  const load = async () => {
    const row = await get<Row>(path);
    for (const p of def.hide ?? []) dropPath(row, p);
    return row;
  };
  const before = client.getQueryData<Row>(key);
  const query = useApi(key, load, { poll: poll?.(before) });
  const list = ['resource', `/accounts/${account.id}/${def.path}`];
  const remove = useAction(() => call({ method: 'DELETE', path }), { success: `${def.noun.replace(/^./, (c) => c.toUpperCase())} deleted`, refresh: [list, ['resource', `/accounts/${account.id}/${pipelines.path}`]], needs: NEEDS, onDone: () => leave([PAGE, def.id, id], PAGE, def.id) });
  return { query, path, key, list, load, remove };
}

/** The pipelines whose SQL names this stream or sink. */
type View = 'overview' | 'metrics';
/** The tab in the address, and the period of the figures. */
function useView(def: Resource, id: string) {
  const [, , , at] = useRoute(), view: View = at === 'metrics' ? at : 'overview', [range, setRange] = useRange('pipelines');
  return {
    view, range, part: view === 'metrics' ? 'Metrics' : undefined, picker: view === 'metrics' && <RangePicker value={range} onChange={setRange} />,
    tabs: <Tabs<View> value={view} onChange={(v) => go(PAGE, def.id, id, v)} tabs={[['overview', 'Overview'], ['metrics', 'Metrics']]} />,
  };
}
/** The figures of one item, with the names of what it is connected with. */
function Figures({ def, id, range }: { def: Resource; id: string; range: RangeId }) {
  const others = useResource(def === pipelines ? sinks : pipelines).query.data?.rows;
  return <PipelineMetrics kind={def.id as 'pipelines'} id={id} range={range} nameOf={(other) => nameIn(others, other, def === pipelines ? 'sink' : 'pipeline')} />;
}

function useUsers(name?: string) {
  const { query } = useResource(pipelines);
  return { query, users: name && query.data ? query.data.rows.filter((p) => mentions(p.sql, name)) : undefined };
}

function UsedBy({ name, empty }: { name: string; empty: string }) {
  const { query, users } = useUsers(name);
  return (
    <Card title="Pipelines that use it">
      <Async query={query} rows={1} needs={NEEDS}>
        {() => !users!.length ? <p className="muted mv-pad">{empty}</p> : <ul className="mv-lines">{users!.map((p) => <li key={p.id}><button className="link" onClick={() => go(PAGE, pipelines.id, p.id)}>{p.name}</button><Badge status={p.status} label={STATUS[p.status]} /></li>)}</ul>}
      </Async>
    </Card>
  );
}

const DeleteRow = ({ noun, text, busy, onDelete }: { noun: string; text: string; busy: boolean; onDelete: () => void }) => <div className="setting"><div className="grow"><h3>Delete this {noun}</h3><p>{text}</p></div><Button kind="danger" busy={busy} onClick={onDelete}><Trash2 size={14} /> Delete {noun}</Button></div>;
const typed = (name: string) => (name.length <= 40 ? name : 'delete');
const names = (rows: Row[]) => rows.map((r) => r.name).join(', ');

/* ---------- Streams ---------- */

function HttpFields({ http, login, origins, onChange }: { http: boolean; login: boolean; origins: string; onChange: (change: Partial<Pick<StreamDraft, 'http' | 'login' | 'origins'>>) => void }) {
  return (
    <>
      <div className="row between"><div><div>Take events over HTTP</div><div className="small muted">Gives the stream an address on the internet. Workers can send events without it.</div></div><Switch label="Take events over HTTP" checked={http} onChange={(on) => onChange({ http: on })} /></div>
      {http && (
        <>
          <Choices label="Who may send events" value={login ? 'token' : 'all'} onChange={(v) => onChange({ login: v === 'token' })} options={[['token', 'Only with a token', 'For your servers. The sender needs an API token of this account.'], ['all', 'Everybody who knows the address', 'For websites and apps. Anybody can send made-up events, and you pay for them.']]} />
          <Field label="Websites that may send from the browser (optional)" hint="One address per line, at most 5, or * for all websites. Not needed for servers and apps."><textarea rows={2} value={origins} placeholder="https://example.com" spellCheck={false} onChange={(e) => onChange({ origins: e.target.value })} /></Field>
        </>
      )}
    </>
  );
}

function NewStream({ onClose }: { onClose: () => void }) {
  const account = useAccount();
  const [draft, setDraft] = useState<StreamDraft>({ name: '', fixed: true, fields: [{ name: '', type: 'string', required: true }], http: true, login: true, origins: '' });
  const [example, setExample] = useState<string | null>(null), [problem, setProblem] = useState<string | null>(null), [attempt, setAttempt] = useState(0);
  const set = (change: Partial<StreamDraft>) => setDraft((d) => ({ ...d, ...change }));
  const field = (at: number, change: Partial<FieldDraft>) => set({ fields: draft.fields.map((f, i) => (i === at ? { ...f, ...change } : f)) });
  const create = useAction(async () => {
    const { result } = await call<Row>({ method: 'POST', path: `/accounts/${account.id}/${streams.path}`, body: streamBody(draft) });
    if (result?.id) go(PAGE, streams.id, result.id);
  }, { success: 'Stream added', refresh: [['resource', `/accounts/${account.id}/${streams.path}`]], needs: NEEDS, inline: true, onDone: onClose });
  const fill = () => {
    setAttempt((n) => n + 1);
    try {
      set({ fields: fieldsFrom(example ?? '') });
      setExample(null);
      setProblem(null);
    } catch (e) {
      setProblem((e as Error).message);
    }
  };
  const submit = () => {
    setAttempt((n) => n + 1);
    const wrong = streamProblem(draft);
    setProblem(wrong);
    if (!wrong) create.mutate();
  };
  return (
    <Dialog wide title="Add stream" stay={create.isPending} onClose={() => { if (!create.isPending) onClose(); }} onSubmit={submit} footer={<><Button disabled={create.isPending} onClick={onClose}>Cancel</Button><Button type="submit" kind="primary" busy={create.isPending}>Add stream</Button></>}>
      <Field label="Name" hint="Letters, numbers and underscores. The SQL of a pipeline uses this name."><input className="mono" value={draft.name} maxLength={128} placeholder="clicks" spellCheck={false} onChange={(e) => set({ name: e.target.value })} /></Field>
      <Choices label="What the events look like" value={draft.fixed ? 'fixed' : 'any'} onChange={(v) => set({ fixed: v === 'fixed' })} options={[['fixed', 'Always the same fields', 'Every field becomes a column. Events that do not fit are taken, but dropped later.'], ['any', 'Any JSON', 'Everything goes into one column called value.']]} />
      {draft.fixed && (
        <div className="mv-fields" role="group" aria-label="Fields">
          <div className="row between wrap"><span className="small muted">The fields cannot be changed later.</span><button type="button" className="link go small" onClick={() => setExample(example === null ? '' : null)}>{example === null ? 'Fill in from an example event' : 'Close the example'}</button></div>
          {example !== null && <div className="inset stack tight"><Field label="Example event" hint="One event or a list of them, as JSON. It stays on this computer."><textarea rows={5} value={example} placeholder={'{ "user": "mia", "amount": 29.99, "created_at": "2026-01-31T12:00:00Z" }'} spellCheck={false} onChange={(e) => setExample(e.target.value)} /></Field><div><Button onClick={fill}>Fill in the fields</Button></div></div>}
          {draft.fields.map((f, i) => (
            <div key={i} className="mv-field">
              <input className="mono" aria-label={`Name of field ${i + 1}`} value={f.name} placeholder="user_id" spellCheck={false} onChange={(e) => field(i, { name: e.target.value })} />
              <select aria-label={`Type of field ${i + 1}`} value={f.type} onChange={(e) => field(i, { type: e.target.value })}>{FIELD_TYPES.map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select>
              <label className="check"><input type="checkbox" checked={f.required} onChange={(e) => field(i, { required: e.target.checked })} /> Required</label>
              <IconButton label={`Take out field ${i + 1}${f.name && `, ${f.name}`}`} disabled={draft.fields.length === 1} onClick={() => set({ fields: draft.fields.filter((_, n) => n !== i) })}><X size={14} /></IconButton>
            </div>
          ))}
          <div><Button onClick={() => set({ fields: [...draft.fields, { name: '', type: 'string', required: false }] })}><Plus size={14} /> Add field</Button></div>
        </div>
      )}
      <HttpFields {...draft} onChange={set} />
      <FormError error={problem ?? create.error} attempt={attempt} />
    </Dialog>
  );
}

function StreamPage({ id }: { id: string }) {
  const { query, path, key, list, load, remove } = useItem(streams, id);
  const row = query.data, { users, query: all } = useUsers(row?.name);
  const [editing, setEditing] = useState(false), [way, setWay] = useState<'http' | 'worker'>('http'), { view, range, part, picker, tabs } = useView(streams, id);
  const event = exampleEvent(row?.schema?.fields), http = !!row?.http?.enabled && !!row.endpoint;
  const shown = http ? way : 'worker';
  return (
    <Page title={row?.name ?? '\u00a0'} back={{ label: 'Streams', onClick: () => go(PAGE, streams.id) }} sub={row && `Stream, added ${dateTime(row.created_at)}`} part={part} actions={picker || (row && <Button onClick={() => setEditing(true)}><Pencil size={14} /> Change who can send</Button>)}>
      {tabs}
      {view === 'metrics' ? <Figures def={streams} id={id} range={range} /> : <Async query={query} bare needs={NEEDS}>
        {(row) => (
          <div className="stack">
            <Card title="Send events" actions={http && <Segmented label="Way to send" value={way} onChange={setWay} options={[['http', 'Over HTTP'], ['worker', 'From a Worker']]} />}>
              <div className="mv-pad stack tight">
                {shown === 'http' ? (
                  <>
                    <div className="row inset"><span className="mono break grow">{row.endpoint}</span><CopyButton text={row.endpoint} label="Copy the address" /></div>
                    <Code label="Command" text={curlFor(row.endpoint, !!row.http.authentication, event)} />
                    <p className="muted small">Always send a list, also for one event, and at most 5 MB at once. {row.http.authentication ? <>Replace YOUR_API_TOKEN with a token of this account that has the permission Pipelines Send. Never put it into a website or an app.</> : 'Everybody who knows this address can send events, and you pay for them.'}</p>
                  </>
                ) : !row.worker_binding?.enabled ? <p>Workers cannot send to this stream. Turn it on with “Change who can send”.</p> : (
                  <>
                    <p className="muted">Add this to the wrangler.jsonc of the Worker, and publish it.</p>
                    <Code label="Setting" text={bindingFor(row.id)} />
                    <p className="muted">Then send events from its code.</p>
                    <Code label="Code" text={workerFor(event)} />
                  </>
                )}
              </div>
            </Card>
            <Card title="Fields">
              {row.schema?.fields?.length ? (
                <><div className="table-wrap"><table><thead><tr><th>Name</th><th>Type</th><th>Required</th></tr></thead><tbody>{(row.schema.fields as SchemaField[]).map((f) => <tr key={f.name}><td className="mono"><div className="cell" title={f.name}>{f.name}</div></td><td>{typeName(f)}{f.type === 'list' && f.items && ` of ${typeName(f.items).toLowerCase()}`}</td><td>{f.required ? 'Yes' : 'No'}</td></tr>)}</tbody></table></div>
                  <p className="muted small mv-pad">Events that do not fit are taken without an error, but dropped later. The fields of a stream cannot be changed.</p></>
              ) : <p className="muted mv-pad">This stream takes any JSON. Everything goes into one column called <span className="mono">value</span>.</p>}
            </Card>
            <UsedBy name={row.name} empty="No pipeline reads from this stream yet, so its events are not written anywhere." />
            <Card title="Settings">
              <div className="setting"><div className="grow"><h3>Over HTTP</h3><p>{!row.http?.enabled ? 'Off' : row.http.authentication ? 'On, only with a token' : 'On, for everybody who knows the address'}{!!row.http?.cors?.origins?.length && `. Websites: ${row.http.cors.origins.map((o: string) => (o === '*' ? 'all' : o)).join(', ')}`}</p></div></div>
              <div className="setting"><div className="grow"><h3>From Workers</h3><p>{row.worker_binding?.enabled ? 'On, for Workers of this account' : 'Off'}</p></div></div>
              <DeleteRow noun="stream" text="Pipelines that read from it are deleted too" busy={remove.isPending} onDelete={async () => {
                const hit = users?.length ? `These pipelines are deleted too: ${names(users)}.` : all.data ? 'No pipeline of this account seems to read from it. If one does, it is deleted too.' : 'Every pipeline that reads from it is deleted too.';
                if (await ask({ title: `Delete the stream ${row.name}?`, body: `${hit} Events that were not written yet are lost. Apps that still send events get an error.`, action: 'Delete stream', typeToConfirm: typed(row.name) })) remove.mutate();
              }} />
            </Card>
            {editing && <EditStream row={row} path={path} refresh={[key, list]} load={load} onClose={() => setEditing(false)} />}
          </div>
        )}
      </Async>}
    </Page>
  );
}

function EditStream({ row: given, path, refresh, load, onClose }: { row: Row; path: string; refresh: unknown[][]; load: () => Promise<Row>; onClose: () => void }) {
  // As it was when the form opened. The page loads it again meanwhile, and the entered values belong to the old state.
  const [row] = useState(given);
  const [start] = useState(() => ({ http: !!row.http?.enabled, login: !!row.http?.authentication, origins: (row.http?.cors?.origins ?? []).join('\n'), worker: !!row.worker_binding?.enabled }));
  const [form, setForm] = useState(start), [problem, setProblem] = useState<string | null>(null), [attempt, setAttempt] = useState(0);
  const save = useAction(async (body: Row) => {
    if (changedSince(row, await load(), body, {})) throw new Error('This stream was changed elsewhere after you opened it. Close this window and open it again, so that the other change is not lost.');
    await call({ method: 'PATCH', path, body });
  }, { success: 'Changes saved', refresh, needs: NEEDS, inline: true, onDone: onClose });
  const submit = async () => {
    setAttempt((n) => n + 1);
    const wrong = form.http ? originsProblem(form.origins) : null;
    setProblem(wrong);
    if (wrong) return;
    const body: Row = {};
    // Websites that were allowed stay with the stream while HTTP is off.
    if (form.http !== start.http || form.login !== start.login || form.origins !== start.origins) body.http = form.http ? { ...httpBody(form), ...(!form.origins.trim() && start.origins && { cors: { origins: [] } }) } : { enabled: false, authentication: form.login, ...(start.origins && { cors: { origins: originsOf(start.origins) } }) };
    if (form.worker !== start.worker) body.worker_binding = { enabled: form.worker };
    if (!Object.keys(body).length) return onClose();
    const warnings = [
      start.http && !form.http && 'Its address stops working, so apps and servers that send events there get an error.',
      form.http && start.http && form.login && !start.login && 'Everybody who sends events without a token gets an error from now on.',
      form.http && !form.login && (!start.http || start.login) && 'Everybody who knows the address can then send events, and you pay for them.',
      start.worker && !form.worker && 'Workers can no longer send events to this stream.',
    ].filter(Boolean);
    if (warnings.length && !(await ask({ title: 'Save these changes?', body: warnings.join(' '), action: 'Save', safe: true }))) return;
    save.mutate(body);
  };
  return (
    <Dialog title={`Who can send to ${row.name}`} stay={save.isPending} onClose={() => { if (!save.isPending) onClose(); }} onSubmit={submit} footer={<><Button disabled={save.isPending} onClick={onClose}>Cancel</Button><Button type="submit" kind="primary" busy={save.isPending}>Save</Button></>}>
      <HttpFields {...form} onChange={(change) => setForm((f) => ({ ...f, ...change }))} />
      <div className="row between"><div><div>Take events from Workers</div><div className="small muted">Only Workers of this account that name this stream</div></div><Switch label="Take events from Workers" checked={form.worker} onChange={(worker) => setForm((f) => ({ ...f, worker }))} /></div>
      <FormError error={problem ?? save.error} attempt={attempt} />
    </Dialog>
  );
}

/* ---------- Sinks ---------- */

const Rolling = ({ seconds, size, table, onChange }: { seconds: string; size: string; table: boolean; onChange: (change: { seconds?: string; size?: string }) => void }) => (
  <div className="mv-pair">
    <Field label="Finish a file after, in seconds" hint={`At least ${table ? LEAST_SECONDS.table : LEAST_SECONDS.r2}. Data appears only when its file is finished.`}><input inputMode="numeric" value={seconds} onChange={(e) => onChange({ seconds: e.target.value })} /></Field>
    <Field label="Or at this size, in MB (optional)" hint="At least 5. Many small files are slower to read."><input inputMode="numeric" value={size} onChange={(e) => onChange({ size: e.target.value })} /></Field>
  </div>
);
const TokenHelp = ({ bucket }: { bucket?: string }) => (
  <ol className="mv-help">
    <li>Turn on the data catalog for {bucket ? <b>{bucket}</b> : 'the bucket'} in the settings of the bucket, on its R2 page.</li>
    <li>Open <Web to={R2_TOKENS}>R2 API tokens</Web> and create a token with the permission <b>Admin Read &amp; Write</b>.</li>
    <li>Copy its token value here. Cloudflare shows it once.</li>
  </ol>
);

function NewSink({ onClose }: { onClose: () => void }) {
  const account = useAccount(), client = useQueryClient();
  const [draft, setDraft] = useState<SinkDraft>(EMPTY_SINK), [error, setError] = useState<string | null>(null), [attempt, setAttempt] = useState(0), [busy, setBusy] = useState(false);
  const set = (change: Partial<SinkDraft>) => setDraft((d) => ({ ...d, ...change }));
  const files = draft.type === 'r2', format = files ? draft.format : 'parquet';
  // Not a mutation of the query client, which would remember the key for some minutes.
  const submit = async () => {
    if (busy) return;
    setAttempt((n) => n + 1);
    const wrong = sinkProblem(draft);
    setError(wrong);
    if (wrong) return;
    setBusy(true);
    try {
      const { result } = await call<Row>({ method: 'POST', path: `/accounts/${account.id}/${sinks.path}`, body: sinkBody(draft, account.id) });
      toast.ok('Sink added');
      void client.invalidateQueries({ queryKey: ['resource', `/accounts/${account.id}/${sinks.path}`] });
      onClose();
      if (result?.id) go(PAGE, sinks.id, result.id);
    } catch (e) {
      setError(explain(e, NEEDS));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog wide title="Add sink" stay={busy} onClose={() => { if (!busy) onClose(); }} onSubmit={submit} footer={<><Button disabled={busy} onClick={onClose}>Cancel</Button><Button type="submit" kind="primary" busy={busy}>Add sink</Button></>}>
      <Field label="Name" hint="Letters, numbers and underscores. The SQL of a pipeline uses this name."><input className="mono" value={draft.name} maxLength={128} placeholder="clicks_archive" spellCheck={false} onChange={(e) => set({ name: e.target.value })} /></Field>
      <Choices label="Write to" value={draft.type} onChange={(type) => set({ type, seconds: type === 'r2' || Number(draft.seconds) >= LEAST_SECONDS.table ? draft.seconds : '300' })} options={[['r2', 'Files in R2', 'JSON or Parquet files in folders by date.'], ['basin_catalog', 'Table in the data catalog', 'An Apache Iceberg table that query tools can open.']]} />
      <BucketFields value={draft.bucket} place={files ? draft.jurisdiction : 'default'} places={files} onChange={(bucket, jurisdiction) => set({ bucket, jurisdiction })} />
      {files ? (
        <>
          <div className="mv-pair">
            <Field label="Folder (optional)"><input className="mono" value={draft.path} placeholder="events/clicks" spellCheck={false} onChange={(e) => set({ path: e.target.value })} /></Field>
            <Field label="Folders by time"><select value={draft.pattern} onChange={(e) => set({ pattern: e.target.value })}>{PATTERNS.map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select></Field>
          </div>
          <KeyFields id={draft.keyId} secret={draft.secret} onChange={(keyId, secret) => set({ keyId, secret })} />
          <R2KeyHelp right="Object Read & Write" bucket={draft.bucket} />
        </>
      ) : (
        <>
          <div className="mv-pair">
            <Field label="Namespace" hint="Made if it is not there yet"><input className="mono" value={draft.namespace} placeholder="web" spellCheck={false} onChange={(e) => set({ namespace: e.target.value })} /></Field>
            <Field label="Table" hint="It must not exist yet"><input className="mono" value={draft.table} placeholder="clicks" spellCheck={false} onChange={(e) => set({ table: e.target.value })} /></Field>
          </div>
          <Field label="API token for the catalog"><input className="mono" type="password" autoComplete="off" value={draft.token} spellCheck={false} onChange={(e) => set({ token: e.target.value })} /></Field>
          <TokenHelp bucket={draft.bucket} />
        </>
      )}
      <NotKept />
      <div className="mv-pair">
        {files && <Field label="Format"><select value={draft.format} onChange={(e) => { const next = e.target.value as SinkDraft['format']; set({ format: next, compression: COMPRESSION[next][0][0] }); }}><option value="parquet">Parquet, for query tools</option><option value="json">JSON, one event per line</option></select></Field>}
        <Field label="Compression"><select value={draft.compression} onChange={(e) => set({ compression: e.target.value })}>{COMPRESSION[format].map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select></Field>
      </div>
      <Rolling seconds={draft.seconds} size={draft.size} table={!files} onChange={(c) => set(c)} />
      <p className="muted small">Later, only the key and these last two values can be changed.</p>
      <FormError error={error} attempt={attempt} />
    </Dialog>
  );
}

function SinkPage({ id }: { id: string }) {
  const { query, path, key, list, load, remove } = useItem(sinks, id);
  const row = query.data, { users } = useUsers(row?.name);
  const [dialog, setDialog] = useState<'key' | 'rolling' | null>(null);
  const close = () => setDialog(null), { view, range, part, picker, tabs } = useView(sinks, id);
  return (
    <Page title={row?.name ?? '\u00a0'} back={{ label: 'Sinks', onClick: () => go(PAGE, sinks.id) }} sub={row && `Sink, writes ${(SINK_TYPES[row.type] ?? row.type).replace(/^[FT]/, (c) => (c === 'F' ? 'f' : 'a t'))}`} part={part} actions={picker}>
      {tabs}
      {view === 'metrics' ? <Figures def={sinks} id={id} range={range} /> : <Async query={query} bare needs={NEEDS}>
        {(row) => {
          const { config: c = {}, format = {} } = row, table = isTable(row.type), rolling = c.rolling_policy;
          return (
            <div className="stack">
              <Card title="Where it writes" pad>
                <dl className="mv-sum">
                  <dt>Bucket</dt><dd><button className="link" onClick={() => go('r2', c.bucket, c.jurisdiction ?? 'default')}>{c.bucket}</button>{placeName(c.jurisdiction) && `, ${placeName(c.jurisdiction)}`}</dd>
                  {table ? <><dt>Table</dt><dd className="mono">{[c.namespace, c.table_name].filter(Boolean).join('.')}</dd></> : <><dt>Folder</dt><dd>{c.path ? <span className="mono">{c.path}</span> : 'None'}</dd><dt>Folders by time</dt><dd className="mono">{c.partitioning?.time_pattern ?? PATTERNS[0][2]}</dd></>}
                  <dt>Format</dt><dd>{format.type === 'json' ? 'JSON' : 'Parquet'}{format.compression && format.compression !== 'uncompressed' && `, ${compressionName(format.compression)}`}</dd>
                </dl>
              </Card>
              <Card title="Settings">
                <div className="setting"><div className="grow"><h3>Key</h3><p>Cloudflare does not show it. Replace it before it expires.</p></div><Button onClick={() => setDialog('key')}>Replace key</Button></div>
                <div className="setting"><div className="grow"><h3>When a file is finished</h3><p>{rolling?.interval_seconds ? `After ${rolling.interval_seconds} seconds` : 'After 300 seconds'}{megabytes(rolling?.file_size_bytes) > 0 && `, or at ${megabytes(rolling.file_size_bytes)} MB`}</p></div><Button onClick={() => setDialog('rolling')}>Change</Button></div>
                <DeleteRow noun="sink" text="Written files and tables stay" busy={remove.isPending} onDelete={async () => {
                  if (await ask({ title: `Delete the sink ${row.name}?`, body: `${users?.length ? `These pipelines write to it: ${names(users)}. They stop writing there.` : 'Pipelines that write to it stop writing there.'} The files and tables that were already written stay.`, action: 'Delete sink', typeToConfirm: typed(row.name) })) remove.mutate();
                }} />
              </Card>
              <UsedBy name={row.name} empty="No pipeline writes to this sink yet." />
              {dialog === 'key' && <SinkKey row={row} path={path} refresh={[key, list]} onClose={close} />}
              {dialog === 'rolling' && <SinkRolling row={row} path={path} refresh={[key, list]} load={load} onClose={close} />}
            </div>
          );
        }}
      </Async>}
    </Page>
  );
}

const Later = () => <div className="note-box"><Info size={16} /><div>Pipelines that use this sink keep the old version. Open each of them afterwards and choose “Update pipeline”.</div></div>;

function SinkKey({ row, path, refresh, onClose }: { row: Row; path: string; refresh: unknown[][]; onClose: () => void }) {
  const client = useQueryClient(), table = isTable(row.type);
  const [id, setId] = useState(''), [secret, setSecret] = useState(''), [error, setError] = useState<string | null>(null), [attempt, setAttempt] = useState(0), [busy, setBusy] = useState(false);
  const submit = async () => {
    if (busy) return;
    setAttempt((n) => n + 1);
    const wrong = !secret.trim() || (!table && !id.trim()) ? (table ? 'The API token is required.' : 'Both parts of the R2 key are required.') : null;
    setError(wrong);
    if (wrong) return;
    setBusy(true);
    try {
      await call({ method: 'PATCH', path, body: { config: table ? { token: secret.trim() } : { credentials: { access_key_id: id.trim(), secret_access_key: secret.trim() } } } });
      toast.ok('Key replaced');
      for (const queryKey of refresh) void client.invalidateQueries({ queryKey });
      onClose();
    } catch (e) {
      setError(explain(e, NEEDS));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog title={`Replace the key of ${row.name}`} stay={busy} onClose={() => { if (!busy) onClose(); }} onSubmit={submit} footer={<><Button disabled={busy} onClick={onClose}>Cancel</Button><Button type="submit" kind="primary" busy={busy}>Replace key</Button></>}>
      {table ? <><Field label="API token for the catalog"><input className="mono" type="password" autoComplete="off" value={secret} spellCheck={false} onChange={(e) => setSecret(e.target.value)} /></Field><TokenHelp bucket={row.config?.bucket} /></> : <><KeyFields id={id} secret={secret} onChange={(a, b) => { setId(a); setSecret(b); }} /><R2KeyHelp right="Object Read & Write" bucket={row.config?.bucket} /></>}
      <NotKept />
      <Later />
      <FormError error={error} attempt={attempt} />
    </Dialog>
  );
}

function SinkRolling({ row: given, path, refresh, load, onClose }: { row: Row; path: string; refresh: unknown[][]; load: () => Promise<Row>; onClose: () => void }) {
  // As it was when the form opened, like in EditStream.
  const [row] = useState(given);
  const old = row.config?.rolling_policy as Row | undefined, table = isTable(row.type);
  const [start] = useState(() => ({ seconds: String(old?.interval_seconds ?? 300), size: megabytes(old?.file_size_bytes) ? String(megabytes(old!.file_size_bytes)) : '' }));
  const [form, setForm] = useState(start), [problem, setProblem] = useState<string | null>(null), [attempt, setAttempt] = useState(0);
  const save = useAction(async (rolling_policy: Row) => {
    if (JSON.stringify((await load()).config?.rolling_policy ?? null) !== JSON.stringify(old ?? null)) throw new Error('This sink was changed elsewhere after you opened it. Close this window and open it again, so that the other change is not lost.');
    await call({ method: 'PATCH', path, body: { config: { rolling_policy } } });
  }, { success: 'Changes saved', refresh, needs: NEEDS, inline: true, onDone: onClose });
  const submit = () => {
    setAttempt((n) => n + 1);
    if (form.seconds === start.seconds && form.size === start.size) return onClose();
    const wrong = rollingProblem(form, table);
    setProblem(wrong);
    if (!wrong) save.mutate(rollingBody(form, old));
  };
  return (
    <Dialog title="When a file is finished" stay={save.isPending} onClose={() => { if (!save.isPending) onClose(); }} onSubmit={submit} footer={<><Button disabled={save.isPending} onClick={onClose}>Cancel</Button><Button type="submit" kind="primary" busy={save.isPending}>Save</Button></>}>
      <Rolling {...form} table={table} onChange={(c) => setForm((f) => ({ ...f, ...c }))} />
      <Later />
      <FormError error={problem ?? save.error} attempt={attempt} />
    </Dialog>
  );
}

/* ---------- Pipelines ---------- */

const Flow = ({ tables }: { tables: Parameters<typeof flowOf>[0] }) => {
  const { reads, writes } = flowOf(tables), list = (rows: Table[]) => rows.map((t, i): ReactNode => <span key={t.id}>{i > 0 && ', '}<b className="mono">{t.name}</b></span>);
  return <>Reads from {reads.length ? list(reads) : 'no stream'} and writes to {writes.length ? list(writes) : 'no sink'}.</>;
};

function NewPipeline({ onClose }: { onClose: () => void }) {
  const account = useAccount();
  const from = useResource(streams), to = useResource(sinks);
  const [name, setName] = useState(''), [stream, setStream] = useState(''), [sink, setSink] = useState(''), [sql, setSql] = useState('');
  const [problem, setProblem] = useState<string | null>(null), [attempt, setAttempt] = useState(0);
  const [checked, setChecked] = useState<{ sql: string; tables: Record<string, Table> } | null>(null);
  const base = `/accounts/${account.id}/pipelines/v1`;
  const validate = async () => {
    const res = await call<{ tables: Record<string, Table> }>({ method: 'POST', path: `${base}/validate_sql`, body: { sql: sql.trim() } });
    const tables = res.result?.tables ?? {}, { reads, writes } = flowOf(tables);
    if (!reads.length || !writes.length) throw new Error('This SQL has to read from a stream and write to a sink: INSERT INTO my_sink SELECT * FROM my_stream');
    setChecked({ sql, tables });
    return tables;
  };
  const check = useAction(validate, { needs: NEEDS, inline: true });
  const create = useAction(async () => {
    const wrong = otherTables(await validate(), stream, sink);
    if (wrong) throw new Error(wrong);
    const { result } = await call<Row>({ method: 'POST', path: `${base}/pipelines`, body: { name: name.trim(), sql: sql.trim() } });
    if (result?.id) go(PAGE, pipelines.id, result.id);
  }, { success: 'Pipeline added', refresh: [['resource', `/accounts/${account.id}/${pipelines.path}`]], needs: NEEDS, inline: true, onDone: onClose });
  const forget = () => { setProblem(null); check.reset(); create.reset(); };
  const pick = (a: string, b: string) => {
    forget();
    // Text that the user wrote stays.
    if (!sql.trim() || sql === basicSql(stream, sink)) setSql(basicSql(a, b));
    setStream(a);
    setSink(b);
  };
  const run = (what: 'check' | 'create') => {
    setAttempt((n) => n + 1);
    const wrong = (what === 'create' && nameProblem(name)) || (!sql.trim() ? 'The SQL is required.' : null);
    setProblem(wrong);
    check.reset();
    create.reset();
    if (!wrong) (what === 'check' ? check : create).mutate();
  };
  const none = from.query.data && to.query.data && (!from.query.data.rows.length || !to.query.data.rows.length);
  const choices = (rows?: Row[]) => rows?.map((r) => <option key={r.id} value={r.name}>{r.name}</option>);
  return (
    <Dialog wide title="Add pipeline" stay={create.isPending} onClose={() => { if (!create.isPending) onClose(); }} onSubmit={() => run('create')} footer={<><Button className="left" busy={check.isPending} onClick={() => run('check')}>Check SQL</Button><Button disabled={create.isPending} onClick={onClose}>Cancel</Button><Button type="submit" kind="primary" busy={create.isPending}>Add pipeline</Button></>}>
      {none && <div className="note-box"><Info size={16} /><div>A pipeline needs a stream and a sink. Add {!from.query.data!.rows.length ? 'a stream' : 'a sink'} first.</div></div>}
      <Field label="Name" hint="Letters, numbers and underscores"><input className="mono" value={name} maxLength={128} placeholder="clicks_to_r2" spellCheck={false} onChange={(e) => setName(e.target.value)} /></Field>
      <div className="mv-pair">
        <Field label="Read from this stream"><select value={stream} onChange={(e) => pick(e.target.value, sink)}><option value="">Choose a stream</option>{choices(from.query.data?.rows)}</select></Field>
        <Field label="Write to this sink"><select value={sink} onChange={(e) => pick(stream, e.target.value)}><option value="">Choose a sink</option>{choices(to.query.data?.rows)}</select></Field>
      </div>
      <Field label="SQL" hint="Add a WHERE to keep only some events, or name the columns to write. Several INSERT statements can be separated by semicolons. The SQL cannot be changed later."><textarea rows={7} value={sql} placeholder={basicSql('', '')} spellCheck={false} onChange={(e) => { setSql(e.target.value); forget(); }} /></Field>
      {checked && checked.sql === sql && !check.error && !create.error && <p className="mv-ok" role="status"><Check size={15} /> <span>This SQL works. <Flow tables={checked.tables} /></span></p>}
      <FormError error={problem ?? check.error ?? create.error} attempt={attempt} />
    </Dialog>
  );
}

function PipelinePage({ id }: { id: string }) {
  const { query, path, key, list, remove } = useItem(pipelines, id, (row) => (row && !isSettled(row.status) ? 5000 : undefined));
  const row = query.data;
  const update = useAction(() => call({ method: 'POST', path: `${path}/update_tables` }), { success: 'The pipeline is being updated', refresh: [key, list], needs: NEEDS });
  const failed = row?.status?.toLowerCase() === 'failed', { view, range, part, picker, tabs } = useView(pipelines, id);
  const run = async () => {
    if (await ask({ title: failed ? `Try ${row!.name} again?` : `Update ${row!.name}?`, body: 'The pipeline starts again with the newest version of its stream and sinks. Events that arrive meanwhile wait in the stream.', action: failed ? 'Try again' : 'Update pipeline', safe: true })) update.mutate();
  };
  return (
    <Page title={row?.name ?? '\u00a0'} back={{ label: 'Pipelines', onClick: () => go(PAGE, pipelines.id) }} sub={row && <div className="row wrap" style={{ gap: 8 }}><Badge status={row.status} label={STATUS[row.status]} /><span>Added {dateTime(row.created_at)}</span></div>} part={part} actions={picker}>
      {tabs}
      {view === 'metrics' ? <Figures def={pipelines} id={id} range={range} /> : <Async query={query} bare needs={NEEDS}>
        {(row) => (
          <div className="stack">
            {failed && <div className="mv-warn mv-bad" role="status"><CircleAlert size={16} /><div className="grow"><b>This pipeline stopped working</b><div>{row.failure_reason || 'Cloudflare gave no reason.'}</div><div className="muted small">If the key of a sink is wrong or has expired, replace it there first. Then try again here.</div></div><Button busy={update.isPending} onClick={run}><RefreshCw size={14} /> Try again</Button></div>}
            {!failed && row.outdated && <div className="note-box"><Info size={16} /><div className="grow">A stream or sink was changed. This pipeline still uses the version from before.</div><Button busy={update.isPending} onClick={run}><RefreshCw size={14} /> Update pipeline</Button></div>}
            <Card title="SQL"><div className="mv-pad"><Code label="SQL" text={row.sql} /></div></Card>
            <Card title="Reads and writes">
              {!row.tables?.length ? <p className="muted mv-pad">Cloudflare did not list the stream and sinks.</p> : (
                <div className="table-wrap"><table><thead><tr><th>Name</th><th>What it is</th><th>Version in use</th></tr></thead><tbody>{(row.tables as Table[]).map((t) => <tr key={t.id}><td><div className="cell"><button className="link" onClick={() => go(PAGE, t.type === 'sink' ? sinks.id : streams.id, t.id)}>{t.name}</button></div></td><td>{t.type === 'sink' ? 'Sink, written to' : 'Stream, read from'}</td><td>{t.version}{t.latest !== undefined && t.latest > t.version && <span className="muted">, {t.latest} is the newest</span>}</td></tr>)}</tbody></table></div>
              )}
            </Card>
            <Card title="Settings">
              <div className="setting"><div className="grow"><h3>Another SQL</h3><p>The SQL of a pipeline cannot be changed. Delete the pipeline and add a new one.</p></div></div>
              <DeleteRow noun="pipeline" text="Its stream and sinks stay" busy={remove.isPending} onDelete={async () => {
                if (await ask({ title: `Delete the pipeline ${row.name}?`, body: pipelines.remove!.warning as string, action: 'Delete pipeline', typeToConfirm: typed(row.name) })) remove.mutate();
              }} />
            </Card>
          </div>
        )}
      </Async>}
    </Page>
  );
}
