import { Info, Plus, Trash2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useAccount } from '../lib/account';
import { plural } from '../lib/ai-search';
import { call, CfError, enc, getAll, useAction, useApi } from '../lib/api';
import { ANALYTICS, figures } from '../lib/data-metrics';
import { bytes, dash, num } from '../lib/format';
import { EMPTY_SOURCE, eventProblem, eventRule, eventsText, movedSoFar, rcloneConfig, s3Address, sourceBody, sourceProblem, type EventDraft, type MovedGroup, type Provider, type SourceDraft } from '../lib/r2-settings';
import { pct, share } from '../lib/ranges';
import { go } from '../lib/route';
import { usageName } from '../lib/storage';
import type { Bucket } from '../lib/types';
import { Figures } from '../ui/figures';
import { ask, Async, Badge, Button, Card, CopyButton, Dialog, Field, FormError, IconButton, Switch } from '../ui/kit';
import { Choices } from '../ui/steps';
import { toast } from '../ui/toast';
import { Code, KeyFields, NotKept, R2KeyHelp, R2_TOKENS, Web } from './moving-parts';
import type { BucketPlace } from './r2-transfers';
import './stores.css';

const NEEDS = 'Workers R2 Storage';
const PRICES = 'https://developers.cloudflare.com/r2/pricing/';

type Props = { target: BucketPlace & { path: string } };
/** Cloudflare answers 404 for what was never set up. */
const orNull = async <T,>(path: string, jurisdiction: string) => {
  try {
    return (await call<T>({ path, jurisdiction })).result ?? null;
  } catch (e) {
    if (e instanceof CfError && e.status === 404) return null;
    throw e;
  }
};

/* ---------- Other programs ---------- */

/** What rclone, Cyberduck or an SDK have to know. */
export function S3Access({ target: { name, jurisdiction } }: Props) {
  const account = useAccount(), address = s3Address(account.id, jurisdiction);
  const [open, setOpen] = useState(false);
  if (!address) return null;
  const row = (label: string, text: string, copyLabel: string) => <><dt>{label}</dt><dd className="row"><span className="mono break">{text}</span><CopyButton text={text} label={copyLabel} /></dd></>;
  return (
    <Card title="Use it in other programs" actions={<Button onClick={() => setOpen(true)}>Show an example</Button>}>
      <dl className="kv-list st-facts">{row('S3 address', address, 'Copy S3 address')}{row('Bucket', name, 'Copy name of the bucket')}{row('Region', 'auto', 'Copy region')}</dl>
      <p className="muted small st-foot">Programs for Amazon S3 can use the bucket with this address and a key of its own. Make the key under <Web to={R2_TOKENS}>R2 API tokens</Web>.</p>
      {open && (
        <Dialog wide title="Example for rclone" onClose={() => setOpen(false)} footer={<Button kind="primary" onClick={() => setOpen(false)}>Close</Button>}>
          <p className="muted">Add these lines to the file rclone.conf, and put your key into them.</p>
          <Code label="Configuration" text={rcloneConfig(address)} />
          <p className="muted">This then lists the files:</p>
          <Code label="Command" text={`rclone ls r2:${name}`} />
          <R2KeyHelp right="Object Read & Write" bucket={name} />
        </Dialog>
      )}
    </Card>
  );
}

/* ---------- Storage class ---------- */

type Class = 'Standard' | 'InfrequentAccess';
const CLASSES: [Class, string][] = [['Standard', 'Standard'], ['InfrequentAccess', 'Infrequent access']];
const className = (id: string) => CLASSES.find(([c]) => c === id)?.[1] ?? id;
interface MoveJob { id: string; status: string; startTime: string; storageClassMigration?: { sourceStorageClass: Class; destinationStorageClass: Class; migratedObjects: number; migratedBytes?: number; failedObjects?: number; skippedObjects?: number } }
const runs = (j: MoveJob) => j.status === 'ENQUEUED' || j.status === 'RUNNING';
/** What infrequent access costs besides its lower price for storage. */
const COSTS = 'Reading a file then costs $0.01 per GB, requests cost more than with standard storage, and nothing is free of charge. Every file is billed for at least 30 days, also if you delete, move or replace it earlier.';

export function StorageClass({ target: { path, jurisdiction }, held }: Props & { /** What the bucket holds, if that is known. */ held?: { files: number; bytes: number } }) {
  const account = useAccount(), infoKey = ['r2-bucket', path, jurisdiction], jobsKey = ['r2-moves', path, jurisdiction];
  const info = useApi(infoKey, async () => (await call<Bucket>({ path, jurisdiction })).result!);
  const [busy, setBusy] = useState(false), [moving, setMoving] = useState<{ to: Class } | null>(null);
  const jobs = useApi(jobsKey, async () => (await call<{ jobs: MoveJob[] }>({ path: `${path}/jobs`, jurisdiction, query: { jobType: 'storageClassMigration', maxKeys: 1000 } })).result?.jobs ?? [], { poll: busy ? 3000 : undefined });
  const latest = [...(jobs.data ?? [])].sort((a, b) => (a.startTime < b.startTime ? 1 : -1))[0], running = jobs.data?.some(runs) ?? false;
  useEffect(() => {
    if (busy && !running && jobs.data) { if (latest?.status === 'COMPLETED') toast.ok('Files moved'); else toast.error('Cloudflare stopped before every file was moved.'); }
    setBusy(running);
  }, [jobs.data]);
  const now = info.data?.storage_class as Class | undefined;
  const change = useAction((to: Class) => call({ method: 'PATCH', path, jurisdiction, storageClass: to }), { success: (to) => `New files go to ${className(to).toLowerCase()} storage`, refresh: [infoKey, ['r2', account.id]], needs: NEEDS });
  const start = useAction((to: Class) => call({ method: 'POST', path: `${path}/jobs`, jurisdiction, body: { jobType: 'storageClassMigration', sourceStorageClass: to === 'Standard' ? 'InfrequentAccess' : 'Standard', destinationStorageClass: to } }), { success: 'Move started', refresh: [jobsKey], needs: NEEDS, inline: true, onDone: () => setMoving(null) });
  const job = latest?.storageClassMigration;
  return (
    <Card title="Storage class">
      <Async query={info} rows={2} needs={NEEDS}>
        {() => (
          <>
            <div className="setting">
              <div className="grow"><h3>For new files</h3><p>{now === 'InfrequentAccess' ? 'Files cost less to store, but reading them costs extra.' : 'Best for files that are read often.'} A program that uploads a file can choose another class for it.</p></div>
              <select aria-label="Storage class for new files" className="st-choice" value={now} disabled={change.isPending} onChange={async (e) => {
                const to = e.target.value as Class;
                if (to === 'Standard' || (await ask({ title: 'Use infrequent access for new files?', body: <><p>{COSTS}</p><p>Files that are in the bucket already stay as they are.</p></>, action: 'Use infrequent access' }))) change.mutate(to);
              }}>{CLASSES.map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select>
            </div>
            <div className="setting">
              <div className="grow">
                <h3>For files that are here already</h3>
                {job ? (
                  <p role={running ? 'status' : undefined}>
                    {running ? `Moving to ${className(job.destinationStorageClass).toLowerCase()}. This continues if you close the app. ` : latest!.status === 'COMPLETED' ? `The last move, to ${className(job.destinationStorageClass).toLowerCase()}, is done. ` : 'The last move stopped before it was done. '}
                    {[`${plural(job.migratedObjects, 'file')}${job.migratedBytes ? ` (${bytes(job.migratedBytes)})` : ''} moved`, job.skippedObjects && `${num(job.skippedObjects)} skipped`, job.failedObjects && `${num(job.failedObjects)} failed`].filter(Boolean).join(', ')}.
                  </p>
                ) : <p>Moves all files of the bucket to another storage class. To move only some of them after a while, use a lifecycle rule.</p>}
              </div>
              <Button disabled={!jobs.data || running} onClick={() => { start.reset(); setMoving({ to: now === 'InfrequentAccess' ? 'InfrequentAccess' : 'Standard' }); }}>Move files</Button>
            </div>
          </>
        )}
      </Async>
      {moving && (
        <Dialog title="Move all files" loose stay={start.isPending} onClose={() => { if (!start.isPending) setMoving(null); }} onSubmit={() => start.mutate(moving.to)} footer={<><Button disabled={start.isPending} onClick={() => setMoving(null)}>Cancel</Button><Button type="submit" kind="primary" busy={start.isPending}>Move files</Button></>}>
          <Choices label="Move" value={moving.to} onChange={(to) => setMoving({ to: to as Class })} options={[['InfrequentAccess', 'From standard to infrequent access', 'Cheaper to store, for files that are hardly ever read.'], ['Standard', 'From infrequent access to standard', 'For files that are read often.']]} />
          <div className="mv-warn"><Info size={16} /><div>
            <b>This can cost money.</b> {moving.to === 'InfrequentAccess' ? COSTS : 'Files that were in infrequent access for less than 30 days are billed for 30 days anyway, and reading them out can cost $0.01 per GB.'} Moving can be billed as one write request (Class A) for each file. {held && `The bucket holds ${plural(held.files, 'file')} with ${bytes(held.bytes)}.`} <Web to={PRICES}>See the prices</Web>
          </div></div>
          <p className="muted small">Cloudflare moves the files in the background, and this cannot be stopped. Files that arrive in the meantime keep their class. The bucket can be used as before.</p>
          <FormError error={start.error} attempt={start.failureCount} />
        </Dialog>
      )}
    </Card>
  );
}

/* ---------- Local uploads ---------- */

export function LocalUploads({ target: { path, jurisdiction } }: Props) {
  const key = ['r2-local', path];
  const query = useApi(key, async () => (await orNull<{ enabled: boolean }>(`${path}/local-uploads`, jurisdiction))?.enabled ?? false, { enabled: jurisdiction === 'default' });
  const toggle = useAction((enabled: boolean) => call({ method: 'PUT', path: `${path}/local-uploads`, body: { enabled } }), { success: (on) => (on ? 'Local uploads are on' : 'Local uploads are off'), refresh: [key], needs: NEEDS });
  // Files would leave the place that a jurisdiction guarantees.
  if (jurisdiction !== 'default') return null;
  return (
    <Card>
      <div className="setting">
        <div className="grow"><h3>Local uploads</h3><p className="break">{query.error ? query.error.message : 'Uploads from far away become faster: Cloudflare takes a file close to the person who sends it, and moves it to the bucket afterwards. The file can be read at once. This costs nothing extra.'}</p></div>
        <Switch label="Local uploads" checked={query.data ?? false} disabled={query.data === undefined || toggle.isPending} onChange={(on) => toggle.mutate(on)} />
      </div>
    </Card>
  );
}

/* ---------- Event notifications ---------- */

interface Rule { ruleId?: string; actions: string[]; prefix?: string; suffix?: string; description?: string }
interface QueueRules { queueId: string; queueName?: string; rules: Rule[] }
const NO_RULE: EventDraft = { queue: '', added: true, removed: false, prefix: '', suffix: '', description: '' };

export function Events({ target: { path, jurisdiction } }: Props) {
  const base = path.replace('/r2/buckets/', '/event_notifications/r2/') + '/configuration', key = ['r2-events', path, jurisdiction];
  const query = useApi(key, async () => (await orNull<{ queues?: QueueRules[] }>(base, jurisdiction))?.queues ?? []);
  const [adding, setAdding] = useState(false);
  // Without an ID, Cloudflare would delete all rules of the queue.
  const remove = useAction(({ queue, rule }: { queue: string; rule: string }) => call({ method: 'DELETE', path: `${base}/queues/${enc(queue)}`, jurisdiction, body: { ruleIds: [rule] } }), { success: 'Rule deleted', refresh: [key], needs: NEEDS });
  const add = <Button disabled={!query.data} onClick={() => setAdding(true)}><Plus size={14} /> Add rule</Button>;
  return (
    <Card title="Event notifications" actions={<>{!!query.data?.length && <Button onClick={() => go('queues')}>Open queues</Button>}{add}</>}>
      <Async query={query} rows={2} needs={NEEDS}>
        {(queues) => !queues.some((q) => q.rules.length) ? <p className="muted s-none">Cloudflare can send a message to a queue when files are added or deleted. A Worker can then act on it.</p> : (
          <div className="table-wrap"><table>
            <thead><tr><th>Queue</th><th>Sends a message for</th><th>Names that start with</th><th>Names that end with</th><th><span className="sr">Actions</span></th></tr></thead>
            <tbody>{queues.flatMap((q) => q.rules.map((r, i) => {
              const name = q.queueName ?? q.queueId, what = `${name}${r.description ? `, ${r.description}` : ''}`;
              return (
                <tr key={`${q.queueId}-${r.ruleId ?? i}`}>
                  <td><div className="cell">{name}</div>{r.description && <div className="small faint cell">{r.description}</div>}</td>
                  <td>{eventsText(r.actions)}</td>
                  <td className="mono">{r.prefix || dash}</td>
                  <td className="mono">{r.suffix || dash}</td>
                  <td className="end">{r.ruleId && <IconButton danger label={`Delete the rule for ${what}`} title="Delete rule" disabled={remove.isPending} onClick={async () => {
                    if (await ask({ title: 'Delete this rule?', body: <>No more messages are sent to <b>{name}</b> for these files. Messages that are in the queue already stay there.</>, action: 'Delete rule' })) remove.mutate({ queue: q.queueId, rule: r.ruleId! });
                  }}><Trash2 size={14} /></IconButton>}</td>
                </tr>
              );
            }))}</tbody>
          </table></div>
        )}
      </Async>
      {adding && <AddRule base={base} jurisdiction={jurisdiction} listKey={key} onClose={() => setAdding(false)} />}
    </Card>
  );
}

function AddRule({ base, jurisdiction, listKey, onClose }: { base: string; jurisdiction: string; listKey: string[]; onClose: () => void }) {
  const account = useAccount();
  const queues = useApi(['queues', account.id, 'choices'], () => getAll<{ queue_id: string; queue_name: string }>(`/accounts/${account.id}/queues`, {}, 500, 10_000));
  const [draft, setDraft] = useState(NO_RULE), [problem, setProblem] = useState<string | null>(null), [attempt, setAttempt] = useState(0);
  const set = (change: Partial<EventDraft>) => setDraft((d) => ({ ...d, ...change }));
  const save = useAction(() => call({ method: 'PUT', path: `${base}/queues/${enc(draft.queue)}`, jurisdiction, body: { rules: [eventRule(draft)] } }), { success: 'Rule added', refresh: [listKey], needs: NEEDS, inline: true, onDone: onClose });
  const submit = () => {
    if (save.isPending) return;
    const wrong = eventProblem(draft);
    setAttempt(attempt + 1);
    setProblem(wrong);
    if (!wrong) save.mutate();
  };
  return (
    <Dialog title="Add rule" stay={save.isPending} onClose={() => { if (!save.isPending) onClose(); }} onSubmit={submit} footer={<><Button disabled={save.isPending} onClick={onClose}>Cancel</Button><Button type="submit" kind="primary" busy={save.isPending}>Add rule</Button></>}>
      <Async query={queues} bare rows={1} needs="Queues Read">
        {(list) => list?.length ? (
          <Field label="Queue" hint="The rules of other queues stay as they are."><select value={draft.queue} onChange={(e) => set({ queue: e.target.value })}><option value="">Choose a queue</option>{list.map((q) => <option key={q.queue_id} value={q.queue_id}>{q.queue_name}</option>)}</select></Field>
        ) : <div className="note-box"><Info size={16} /><div>There is no queue yet. <button type="button" className="link go" onClick={() => { onClose(); go('queues'); }}>Add one under Queues</button> first.</div></div>}
      </Async>
      <div role="group" aria-label="Send a message when" className="st-checks">
        <span className="small muted">Send a message when</span>
        <label><input type="checkbox" checked={draft.added} onChange={(e) => set({ added: e.target.checked })} /> a file is added or replaced</label>
        <label><input type="checkbox" checked={draft.removed} onChange={(e) => set({ removed: e.target.checked })} /> a file is deleted</label>
      </div>
      <div className="cols">
        <Field label="Only names that start with (optional)"><input className="mono" value={draft.prefix} placeholder="images/" spellCheck={false} onChange={(e) => set({ prefix: e.target.value })} /></Field>
        <Field label="Only names that end with (optional)"><input className="mono" value={draft.suffix} placeholder=".jpg" spellCheck={false} onChange={(e) => set({ suffix: e.target.value })} /></Field>
      </div>
      <Field label="Description (optional)"><input value={draft.description} onChange={(e) => set({ description: e.target.value })} /></Field>
      <p className="muted small">Two rules may not wait for the same files. Queues bill every message.</p>
      <FormError error={problem ?? save.error} attempt={attempt} />
    </Dialog>
  );
}

/* ---------- Moving files on demand ---------- */

interface Migration { enabled?: boolean; source?: { provider?: string; bucket?: string; bucketUrl?: string; container?: string; region?: string } }
const PROVIDERS: [Provider, string, string][] = [['aws', 'Amazon S3', 'A bucket at AWS'], ['gcs', 'Google Cloud Storage', 'With the key of a service account'], ['azure', 'Azure Blob Storage', 'A container'], ['s3', 'Works like S3', 'Such as Backblaze B2 or Wasabi']];

export function OnDemand({ target }: Props) {
  const { path, name, jurisdiction } = target, account = useAccount(), key = ['r2-sippy', path, jurisdiction];
  const query = useApi(key, () => orNull<Migration>(`${path}/sippy`, jurisdiction));
  const on = !!query.data?.enabled, source = query.data?.source;
  const [open, setOpen] = useState(false);
  const stop = useAction(() => call({ method: 'DELETE', path: `${path}/sippy`, jurisdiction }), { success: 'Files are no longer moved', refresh: [key], needs: NEEDS });
  const moved = useApi(['r2-moved', account.id, name, jurisdiction], async () => movedSoFar((await figures<{ rows: MovedGroup[] }>(account.id, `query R2Moved($account: string!, $bucket: string!, $since: Time!) {
    viewer { accounts(filter: { accountTag: $account }) {
      rows: sippyOperationsAdaptiveGroups(limit: 100, filter: { bucket: $bucket, datetime_geq: $since }) { count sum { size } dimensions { initiator target } }
    } }
  }`, { bucket: usageName(name, jurisdiction), since: new Date(Date.now() - 7 * 86_400_000).toISOString() }))?.rows ?? []), { enabled: on });
  return (
    <Card title={<><h2>Move files on demand</h2>{on && <Badge status="active" label="On" />}</>} actions={on && <Button kind="danger" busy={stop.isPending} onClick={async () => {
      if (await ask({ title: 'Stop moving files?', body: 'Files that are in R2 by now stay here. For all others, this bucket answers that they do not exist, even if the old storage still has them.', action: 'Stop' })) stop.mutate();
    }}>Stop</Button>}>
      <Async query={query} rows={1} needs={NEEDS}>
        {() => on ? (
          <>
            <dl className="kv-list st-facts">
              <dt>Old storage</dt><dd>{PROVIDERS.find(([id]) => id === source?.provider)?.[1] ?? source?.provider ?? dash}</dd>
              <dt>Bucket</dt><dd className="mono break">{source?.bucket ?? source?.container ?? source?.bucketUrl ?? dash}{source?.region && <span className="muted"> ({source.region})</span>}</dd>
            </dl>
            <div className="st-inside">
              <Figures query={moved} what="how much was moved" needs={ANALYTICS}>
                {({ own, old, copied }) => own + old + copied ? <p>In the last 7 days, R2 answered <b>{pct(share(own, own + old))}</b> of {plural(own + old, 'request')} itself and asked the old storage for the others. <b>{bytes(copied)}</b> were copied to R2.</p> : <p className="muted">Nobody asked for a file in the last 7 days.</p>}
              </Figures>
            </div>
            <p className="muted small st-foot">Files that nobody asks for are not moved. To finish, copy the rest under <button type="button" className="link go" onClick={() => go('migration')}>Data migration</button>.</p>
          </>
        ) : (
          <div className="setting">
            <div className="grow"><h3>Not set up</h3><p>If a file is not in this bucket, R2 gets it from your old storage, answers with it, and keeps a copy. So you can move without a pause.</p></div>
            <Button onClick={() => setOpen(true)}>Set up</Button>
          </div>
        )}
      </Async>
      {open && <SetUp target={target} listKey={key} onClose={() => setOpen(false)} />}
    </Card>
  );
}

function SetUp({ target: { path, name, jurisdiction }, listKey, onClose }: Props & { listKey: string[]; onClose: () => void }) {
  const [d, setDraft] = useState(EMPTY_SOURCE), [problem, setProblem] = useState<string | null>(null), [attempt, setAttempt] = useState(0);
  const set = (change: Partial<SourceDraft>) => setDraft((old) => ({ ...old, ...change }));
  const save = useAction(() => call({ method: 'PUT', path: `${path}/sippy`, jurisdiction, body: sourceBody(d) }), { success: 'Files are now moved on demand', refresh: [listKey], needs: NEEDS, inline: true, onDone: onClose });
  const submit = () => {
    if (save.isPending) return;
    const wrong = sourceProblem(d);
    setAttempt(attempt + 1);
    setProblem(wrong);
    if (!wrong) save.mutate();
  };
  return (
    <Dialog wide title="Move files on demand" stay={save.isPending} onClose={() => { if (!save.isPending) onClose(); }} onSubmit={submit} footer={<><Button disabled={save.isPending} onClick={onClose}>Cancel</Button><Button type="submit" kind="primary" busy={save.isPending}>Turn on</Button></>}>
      <Choices label="Where are the files now?" value={d.provider} onChange={(provider) => set({ ...EMPTY_SOURCE, provider: provider as Provider, r2KeyId: d.r2KeyId, r2Secret: d.r2Secret })} options={PROVIDERS} />
      {d.provider === 's3' && <Field label="Address of the bucket" hint="The S3 address with the name of the bucket."><input className="mono" value={d.url} placeholder="https://s3.example.com/photos" spellCheck={false} onChange={(e) => set({ url: e.target.value })} /></Field>}
      {d.provider === 'azure' && <div className="mv-pair"><Field label="Storage account"><input className="mono" value={d.storageAccount} spellCheck={false} onChange={(e) => set({ storageAccount: e.target.value })} /></Field><Field label="Container"><input className="mono" value={d.bucket} spellCheck={false} onChange={(e) => set({ bucket: e.target.value })} /></Field></div>}
      {d.provider === 'aws' && <div className="mv-pair"><Field label="Bucket"><input className="mono" value={d.bucket} spellCheck={false} onChange={(e) => set({ bucket: e.target.value })} /></Field><Field label="Region"><input className="mono" value={d.region} placeholder="us-east-1" spellCheck={false} onChange={(e) => set({ region: e.target.value })} /></Field></div>}
      {(d.provider === 'aws' || d.provider === 's3') && <KeyFields id={d.keyId} secret={d.secret} onChange={(keyId, secret) => set({ keyId, secret })} />}
      {d.provider === 'gcs' && (
        <>
          <Field label="Bucket"><input className="mono" value={d.bucket} spellCheck={false} onChange={(e) => set({ bucket: e.target.value })} /></Field>
          <Field label="Email of the service account" hint="client_email in its key file."><input className="mono" value={d.email} placeholder="reader@project.example.com" autoComplete="off" spellCheck={false} onChange={(e) => set({ email: e.target.value })} /></Field>
          <Field label="Private key" hint="private_key in its key file, with the first and the last line."><textarea className="mono" rows={3} value={d.privateKey} autoComplete="off" spellCheck={false} onChange={(e) => set({ privateKey: e.target.value })} /></Field>
        </>
      )}
      {d.provider === 'azure' && (
        <div className="mv-pair">
          <Field label="Kind of secret"><select value={d.sas ? 'sas' : 'key'} onChange={(e) => set({ sas: e.target.value === 'sas', secret: '' })}><option value="key">Access key of the account</option><option value="sas">SAS token</option></select></Field>
          <Field label={d.sas ? 'SAS token' : 'Access key'}><input className="mono" type="password" value={d.secret} autoComplete="off" spellCheck={false} onChange={(e) => set({ secret: e.target.value })} /></Field>
        </div>
      )}
      <p className="muted small">This key only needs to read the files of the old storage.</p>
      <h3>Key for {name}</h3>
      <R2KeyHelp right="Object Read & Write" bucket={name} />
      <KeyFields id={d.r2KeyId} secret={d.r2Secret} onChange={(r2KeyId, r2Secret) => set({ r2KeyId, r2Secret })} />
      <NotKept />
      <div className="mv-warn"><Info size={16} /><div>
        <b>This can cost money.</b> Every file that is copied counts as a write request at R2, and your old provider can charge for its download. R2 keeps the copy as it is: later changes in the old storage do not arrive here. A file that you delete here comes back if it is still in the old storage.
      </div></div>
      <FormError error={problem ?? save.error} attempt={attempt} />
    </Dialog>
  );
}
