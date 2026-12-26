import { ArrowUpRight, Check, CircleStop, Info, Pause, Play, Plus, Trash2 } from 'lucide-react';
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useAccount } from '../lib/account';
import { plural } from '../lib/ai-search';
import { bridge, call, enc, explain, get, useAction, useApi } from '../lib/api';
import { ago, dateTime, num } from '../lib/format';
import { leave } from '../lib/leave';
import { EMPTY, isOver, jobBody, logOf, progressOf, sameNames, serviceAccount, sourceBody, sourceProblem, STATUS, targetBody, targetProblem, usesSame, vendorName, VENDORS, type Draft, type Job, type Log, type Progress } from '../lib/migration';
import { go } from '../lib/route';
import { Tile } from '../ui/figures';
import { FileInput } from '../ui/file-input';
import { ask, Async, Badge, Button, Card, Empty, Field, IconButton, Page, Segmented, Switch } from '../ui/kit';
import { Choices, StepDialog } from '../ui/steps';
import { toast } from '../ui/toast';
import { BucketFields, Code, KeyFields, NotKept, placeName, PLACES, R2KeyHelp, Web } from './moving-parts';

const PAGE = 'migration';
const NEEDS = 'Workers R2 Storage';
const PRICES = 'https://developers.cloudflare.com/r2/pricing/';
const some = 20, most = 50;

const JobBadge = ({ status }: { status: string }) => <Badge status={status === 'aborted' ? 'terminated' : status} label={STATUS[status]} />;
/** Where a job reads or writes, as one line. */
const place = (s: { bucket: string; pathPrefix?: string | null }) => `${s.bucket}${s.pathPrefix ? `/${s.pathPrefix}` : ''}`;

function useProgress(job: Pick<Job, 'id' | 'status'> | undefined) {
  const account = useAccount();
  return useApi(['slurper', account.id, 'progress', job?.id], () => get<Progress>(`/accounts/${account.id}/slurper/jobs/${enc(job!.id)}/progress`), { enabled: !!job, poll: job && job.status === 'running' ? 5000 : undefined });
}

/** Pause, go on, stop and delete, with a question where it cannot be undone. */
function useJobActions() {
  const account = useAccount();
  const act = useAction(({ job, what }: { job: Job; what: 'pause' | 'resume' | 'abort' | 'delete' }) => {
    const path = `/accounts/${account.id}/slurper/jobs/${enc(job.id)}`;
    return call(what === 'delete' ? { method: 'DELETE', path } : { method: 'PUT', path: `${path}/${what}` });
  }, {
    success: ({ what }) => ({ pause: 'Job paused', resume: 'Job continues', abort: 'Job stopped', delete: 'Job deleted' })[what], refresh: [['slurper', account.id]], needs: NEEDS,
    onDone: ({ job, what }) => { if (what === 'delete') leave([PAGE, job.id], PAGE); },
  });
  const name = (job: Job) => `${place(job.source)} to ${job.target.bucket}`;
  return {
    busy: act.isPending,
    pause: (job: Job) => act.mutate({ job, what: 'pause' }),
    resume: (job: Job) => act.mutate({ job, what: 'resume' }),
    stop: async (job: Job) => { if (await ask({ title: 'Stop this job?', body: <><b>{name(job)}</b><br />Files that are being copied now are still finished. What was copied stays in the target. A stopped job cannot go on later.</>, action: 'Stop job' })) act.mutate({ job, what: 'abort' }); },
    remove: async (job: Job) => { if (await ask({ title: 'Delete this job?', body: <><b>{name(job)}</b><br />Only the job and its log are deleted. All files stay where they are.</>, action: 'Delete job' })) act.mutate({ job, what: 'delete' }); },
  };
}

export function Migration({ id }: { id?: string }) {
  return id ? <JobPage key={id} id={id} /> : <Jobs />;
}

function Bar({ progress }: { progress: Progress }) {
  const { share, failed } = progressOf(progress);
  return <div className="mv-track" role="img" aria-label={share === undefined ? 'No files found yet' : `${Math.floor(share * 100)}% of the files are done`}><i className={failed ? 'near' : undefined} style={{ width: `${(share ?? 0) * 100}%` }} /></div>;
}

function RowProgress({ job }: { job: Job }) {
  const { data, error } = useProgress(job);
  if (!data) return <span className="faint small">{error ? 'Not known' : 'Loading'}</span>;
  const { done, found, failed } = progressOf(data);
  return <div className="mv-meter"><span className="small">{found ? `${num(done)} of ${plural(found, 'file')}` : 'No files found yet'}{failed > 0 && `, ${num(failed)} failed`}</span><Bar progress={data} /></div>;
}

function Jobs() {
  const account = useAccount();
  const [count, setCount] = useState(some), [creating, setCreating] = useState(false);
  const { pause, resume, stop, remove, busy } = useJobActions();
  const query = useApi(['slurper', account.id, 'jobs', count], async () => {
    const jobs: Job[] = [];
    while (jobs.length < count) {
      const limit = Math.min(most, count - jobs.length), batch = (await get<Job[] | null>(`/accounts/${account.id}/slurper/jobs`, { limit, offset: jobs.length })) ?? [];
      jobs.push(...batch);
      if (batch.length < limit) return { jobs, more: false };
    }
    return { jobs, more: true };
  }, { keep: true, poll: 30_000 });
  const add = <Button kind="primary" onClick={() => setCreating(true)}><Plus size={15} /> Copy a bucket</Button>;
  return (
    <Page title="Data migration" sub="Copies files from other storage into R2. Cloudflare does the work, also when Slopflare is closed." actions={query.data && query.data.jobs.length > 0 && add}>
      <Card title="Jobs" actions={<Button onClick={() => bridge.openExternal('https://dash.cloudflare.com/?to=/:account/r2/slurper')}><ArrowUpRight size={14} /> Open in Cloudflare</Button>}>
        <Async query={query} needs={NEEDS}>
          {({ jobs, more }) => !jobs.length ? <Empty title="Nothing was copied yet" action={add}>Copy a bucket from Amazon S3, Google Cloud Storage or another R2 bucket. Nothing is deleted at the source.</Empty> : (
            <>
              <div className="table-wrap">
                <table>
                  <thead><tr><th>From</th><th>To</th><th>State</th><th>Files</th><th>Started</th><th><span className="sr">Actions</span></th></tr></thead>
                  <tbody>
                    {jobs.map((job) => {
                      const from = place(job.source), label = `${from} to ${job.target.bucket}`;
                      return (
                        <tr key={job.id}>
                          <td><div className="cell"><button className="link" title={from} onClick={() => go(PAGE, job.id)}>{from}</button></div><div className="small faint">{vendorName(job.source)}</div></td>
                          <td><div className="cell" title={job.target.bucket}>{job.target.bucket}</div><div className="small faint">{job.overwrite ? 'Replaces files' : 'Skips files that are there'}</div></td>
                          <td><JobBadge status={job.status} /></td>
                          <td><RowProgress job={job} /></td>
                          <td title={dateTime(job.createdAt)}>{ago(job.createdAt)}</td>
                          <td className="end">
                            {job.status === 'running' && <IconButton label={`Pause ${label}`} disabled={busy} onClick={() => pause(job)}><Pause size={15} /></IconButton>}
                            {job.status === 'paused' && <IconButton label={`Continue ${label}`} disabled={busy} onClick={() => resume(job)}><Play size={15} /></IconButton>}
                            {isOver(job.status) ? <IconButton label={`Delete ${label}`} danger disabled={busy} onClick={() => remove(job)}><Trash2 size={15} /></IconButton> : <IconButton label={`Stop ${label}`} danger disabled={busy} onClick={() => stop(job)}><CircleStop size={15} /></IconButton>}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              {more && <div className="table-foot"><span>Showing the newest {num(jobs.length)}.</span><Button onClick={() => setCount(count + some)}>Show more</Button></div>}
            </>
          )}
        </Async>
      </Card>
      {creating && <NewJob onClose={() => setCreating(false)} />}
    </Page>
  );
}

/* ---------- One job ---------- */

function JobPage({ id }: { id: string }) {
  const account = useAccount();
  const query = useApi(['slurper', account.id, 'job', id], () => get<Job>(`/accounts/${account.id}/slurper/jobs/${enc(id)}`), { poll: 15_000 });
  const job = query.data, progress = useProgress(job), actions = useJobActions();
  const p = progress.data && progressOf(progress.data);
  return (
    <Page
      title={job ? place(job.source) : '\u00a0'} back={{ label: 'Data migration', onClick: () => go(PAGE) }} sub={job && <div className="row wrap" style={{ gap: 8 }}><JobBadge status={job.status} /><span>Into {job.target.bucket}</span></div>}
      actions={job && <>
        {job.status === 'running' && <Button disabled={actions.busy} onClick={() => actions.pause(job)}><Pause size={14} /> Pause</Button>}
        {job.status === 'paused' && <Button kind="primary" disabled={actions.busy} onClick={() => actions.resume(job)}><Play size={14} /> Continue</Button>}
        {isOver(job.status) ? <Button disabled={actions.busy} onClick={() => actions.remove(job)}><Trash2 size={14} /> Delete job</Button> : <Button disabled={actions.busy} onClick={() => actions.stop(job)}><CircleStop size={14} /> Stop</Button>}
      </>}
    >
      <Async query={query} bare needs={NEEDS}>
        {(job) => (
          <div className="stack">
            <Async query={progress} bare rows={2} needs={NEEDS}>
              {(raw) => (
                <div className="stack">
                  <div className="tiles">
                    <Tile label="Files found" value={num(p!.found)} note={job.status === 'running' ? 'Can still grow' : undefined} />
                    <Tile label="Copied" value={num(p!.copied)} />
                    <Tile label="Skipped" value={num(p!.skipped)} note={job.overwrite ? undefined : 'Files that were there already, and the ones below'} />
                    <Tile label="Failed" value={num(p!.failed)} note={p!.failed ? 'See the log below' : undefined} />
                  </div>
                  <div className="card pad mv-big"><Bar progress={raw} /></div>
                </div>
              )}
            </Async>
            <Logs id={id} status={job.status} />
            <Card title="Settings" pad>
              <dl className="mv-sum">
                <dt>Source</dt><dd>{vendorName(job.source)}, bucket {job.source.bucket}{job.source.endpoint && <span className="mono"> at {job.source.endpoint}</span>}{placeName(job.source.jurisdiction) && `, ${placeName(job.source.jurisdiction)}`}</dd>
                <dt>Files</dt><dd>{job.source.keys?.length ? `${num(job.source.keys.length)} chosen files` : job.source.pathPrefix ? <>Names that start with <span className="mono">{job.source.pathPrefix}</span></> : 'The whole bucket'}</dd>
                <dt>Target</dt><dd>R2 bucket <button className="link" onClick={() => go('r2', job.target.bucket, job.target.jurisdiction ?? 'default')}>{job.target.bucket}</button>{placeName(job.target.jurisdiction) && `, ${placeName(job.target.jurisdiction)}`}</dd>
                <dt>Files that are there already</dt><dd>{job.overwrite ? 'Replaced' : 'Skipped'}</dd>
                <dt>Started</dt><dd>{dateTime(job.createdAt)}</dd>
                {job.finishedAt && <><dt>Ended</dt><dd>{dateTime(job.finishedAt)}</dd></>}
              </dl>
            </Card>
          </div>
        )}
      </Async>
    </Page>
  );
}

function Logs({ id, status }: { id: string; status: string }) {
  const account = useAccount();
  const [count, setCount] = useState(most), [only, setOnly] = useState<'all' | 'problems'>('all');
  const query = useApi(['slurper', account.id, 'logs', id, count], async () => {
    const logs: Log[] = [];
    while (logs.length < count) {
      const batch = (await get<Log[] | null>(`/accounts/${account.id}/slurper/jobs/${enc(id)}/logs`, { limit: most, offset: logs.length })) ?? [];
      logs.push(...batch);
      if (batch.length < most) return { logs, more: false };
    }
    return { logs, more: true };
  }, { keep: true, poll: status === 'running' ? 15_000 : undefined });
  const shown = query.data?.logs.filter((l) => only === 'all' || logOf(l).kind !== 'info') ?? [];
  return (
    <Card title="Log" actions={!!query.data?.logs.length && <Segmented label="Show in the log" value={only} onChange={setOnly} options={[['all', 'Everything'], ['problems', 'Failed and skipped']]} />}>
      <Async query={query} needs={NEEDS}>
        {({ logs, more }) => !shown.length ? <Empty title={logs.length ? 'No failed or skipped files' : 'Nothing in the log yet'}>{more ? 'Load more of the log to look further.' : logs.length ? 'Every file that this log names was copied.' : 'Files that cannot be copied appear here.'}{more && <><br /><Button onClick={() => setCount(count + most)}>Load more</Button></>}</Empty> : (
          <>
            <div className="table-wrap">
              <table>
                <thead><tr><th>What happened</th><th>File</th><th>When</th></tr></thead>
                <tbody>{shown.map((l, i) => { const { label, kind } = logOf(l); return <tr key={i}><td>{kind === 'info' ? label : <Badge status={kind === 'bad' ? 'error' : 'skipped'} label={label} />}{l.message && <div className="small faint break">{l.message}</div>}</td><td><div className="cell mono" title={l.objectKey ?? ''}>{l.objectKey}</div></td><td title={dateTime(l.createdAt)}>{ago(l.createdAt)}</td></tr>; })}</tbody>
              </table>
            </div>
            {more && <div className="table-foot"><span>{num(logs.length)} entries loaded.</span><Button onClick={() => setCount(count + most)}>Load more</Button></div>}
          </>
        )}
      </Async>
    </Card>
  );
}

/* ---------- A new job ---------- */

const ABOUT: Record<Draft['from'], string> = { s3: 'A bucket in your AWS account', 'like-s3': 'Backblaze B2, DigitalOcean Spaces, Scaleway, Wasabi and others', gcs: 'A bucket in Google Cloud', r2: 'Another R2 bucket' };
const STEPS = ['Source', 'What to copy', 'Target', 'Start'];
const policy = (bucket: string) => JSON.stringify({ Version: '2012-10-17', Statement: [{ Effect: 'Allow', Action: ['s3:Get*', 's3:List*'], Resource: [`arn:aws:s3:::${bucket || 'BUCKET'}`, `arn:aws:s3:::${bucket || 'BUCKET'}/*`] }] }, null, 2);

/** The keys live in the state of this form only, and are gone when it closes. */
function NewJob({ onClose }: { onClose: () => void }) {
  const account = useAccount(), client = useQueryClient();
  const base = `/accounts/${account.id}/slurper`;
  const [draft, setDraft] = useState<Draft>(EMPTY), [step, setStep] = useState(0);
  const [busy, setBusy] = useState(false), [error, setError] = useState<string | null>(null), [attempt, setAttempt] = useState(0);
  // What is being checked must not change meanwhile.
  const set = (change: Partial<Draft>) => { if (busy) return; setDraft((d) => ({ ...d, ...change })); setError(null); };
  const d = draft;

  /** Asks Cloudflare to open the bucket with this key. */
  const check = async (what: 'source' | 'target') => {
    const res = await call<{ connectivityStatus: string }>({ method: 'PUT', path: `${base}/${what}/connectivity-precheck`, body: what === 'source' ? sourceBody(d) : targetBody(d) });
    if (res.result?.connectivityStatus !== 'success') throw new Error(what === 'source' ? `Cloudflare could not open the bucket ${d.bucket.trim()}. Check its name, the key, and that the key may list and read this bucket.` : `Cloudflare could not open the bucket ${d.target}. Check that the key may write to it.`);
  };
  const next = async () => {
    setAttempt((n) => n + 1);
    const problem = step === 0 ? sourceProblem(d) : step === 2 ? targetProblem(d) : null;
    setError(problem);
    if (problem) return;
    if (step === 2 && sameNames(d) && !(await ask({ title: 'Are these two different buckets?', body: `The source and the target are both called ${d.target}. If both keys belong to the same account, this is one bucket, and there is nothing to copy.`, action: 'They are different', safe: true }))) return;
    setBusy(true);
    try {
      if (step === 0) await check('source');
      if (step === 2) await check('target');
      if (step < 3) return setStep(step + 1);
      const res = await call<{ id: string }>({ method: 'POST', path: `${base}/jobs`, body: jobBody(d) });
      toast.ok('Copying started');
      void client.invalidateQueries({ queryKey: ['slurper', account.id] });
      onClose();
      if (res.result?.id) go(PAGE, res.result.id);
    } catch (e) {
      setError(explain(e, NEEDS));
    } finally {
      setBusy(false);
    }
  };
  let person: string | undefined;
  try { person = d.keyFile ? serviceAccount(d.keyFile).clientEmail : undefined; } catch { /* Said when the step is left. */ }

  return (
    <StepDialog title="Copy a bucket into R2" steps={STEPS} step={step} onBack={() => { setStep(step - 1); setError(null); }} onNext={next} next={step === 3 ? 'Start copying' : step === 1 ? 'Next' : busy ? 'Checking' : 'Check and go on'} busy={busy} error={error} attempt={attempt} unsaved={d !== EMPTY} onClose={onClose}>
      {step === 0 && (
        <>
          <Choices label="Copy from" value={d.from} onChange={(from) => set({ from })} options={Object.entries(VENDORS).map(([id, name]) => [id as Draft['from'], name, ABOUT[id as Draft['from']]])} />
          <div className="mv-pair">
            <Field label="Name of the bucket"><input value={d.bucket} spellCheck={false} onChange={(e) => set({ bucket: e.target.value })} /></Field>
            {d.from === 'r2' && <Field label="Where its files are stored"><select value={d.jurisdiction} onChange={(e) => set({ jurisdiction: e.target.value })}>{PLACES.map(([id, name]) => <option key={id} value={id}>{name}</option>)}</select></Field>}
            {(d.from === 's3' || d.from === 'like-s3') && <Field label="Region (optional)"><input className="mono" value={d.region} placeholder="eu-west-1" spellCheck={false} onChange={(e) => set({ region: e.target.value })} /></Field>}
          </div>
          {d.from === 'like-s3' && <Field label="Address of the storage" hint="Without the name of the bucket"><input className="mono" value={d.endpoint} placeholder="https://s3.eu-central-003.backblazeb2.com" spellCheck={false} onChange={(e) => set({ endpoint: e.target.value })} /></Field>}
          {d.from === 'gcs' ? (
            <>
              <KeyFile name={person} onText={(keyFile) => set({ keyFile })} />
              <p className="muted small">In Google Cloud, make a service account with the role Storage Object Viewer and the permission storage.buckets.get. Then add a JSON key to it and choose that file here.</p>
            </>
          ) : (
            <>
              <KeyFields id={d.keyId} secret={d.secret} onChange={(keyId, secret) => set({ keyId, secret })} />
              {d.from === 'r2' ? <R2KeyHelp right="Object Read only" bucket={d.bucket.trim()} /> : d.from === 's3' ? <details className="mv-more"><summary>What the key must be allowed to do</summary><div className="stack tight"><p className="muted small">In AWS, make a user for this and give it only this policy.</p><Code label="Policy" text={policy(d.bucket.trim())} /></div></details> : <p className="muted small">Make a key that may only list and read this bucket.</p>}
            </>
          )}
          <NotKept />
        </>
      )}
      {step === 1 && (
        <>
          <Field label="Only names that start with (optional)" hint="End it with a slash for one folder: photos/2026/. Without the slash, photos also copies photos-old/a.jpg. Leave it empty for the whole bucket."><input className="mono" value={d.prefix} placeholder="photos/2026/" spellCheck={false} onChange={(e) => set({ prefix: e.target.value })} /></Field>
          <Choices label="If a file is in the target already" value={d.overwrite ? 'replace' : 'skip'} onChange={(v) => set({ overwrite: v === 'replace' })} options={[['skip', 'Skip it', 'The file in the target stays as it is.'], ['replace', 'Replace it', 'The file in the target is lost.']]} />
          <p className="muted small">Files over 1 TB, and files in an archive such as S3 Glacier Flexible Retrieval, are skipped. The log names them.</p>
        </>
      )}
      {step === 2 && (
        <>
          <BucketFields value={d.target} place={d.targetJurisdiction} onChange={(target, targetJurisdiction) => set({ target, targetJurisdiction })} />
          {d.from === 'r2' && <div className="row between"><div><div>Use the same key as for the source</div><div className="small muted">If it may also write to this bucket</div></div><Switch label="Use the same key as for the source" checked={d.same} onChange={(same) => set({ same })} /></div>}
          {!usesSame(d) && <><KeyFields id={d.targetKeyId} secret={d.targetSecret} onChange={(targetKeyId, targetSecret) => set({ targetKeyId, targetSecret })} /><R2KeyHelp right="Object Read & Write" bucket={d.target} /><NotKept /></>}
        </>
      )}
      {step === 3 && (
        <>
          <dl className="mv-sum">
            <dt>From</dt><dd>{VENDORS[d.from]}, bucket {d.bucket.trim()} <span className="mv-ok small"><Check size={13} /> Can be read</span></dd>
            <dt>Files</dt><dd>{d.prefix ? <>Names that start with <span className="mono">{d.prefix}</span></> : 'The whole bucket'}</dd>
            <dt>Into</dt><dd>R2 bucket {d.target}{placeName(d.targetJurisdiction) && `, ${placeName(d.targetJurisdiction)}`} <span className="mv-ok small"><Check size={13} /> Can be opened</span></dd>
            <dt>Files that are there already</dt><dd>{d.overwrite ? <b>Are replaced</b> : 'Are skipped'}</dd>
          </dl>
          <div className="mv-warn"><Info size={16} /><div><b>This can cost money.</b> {d.from === 'r2' ? 'Reading the source is charged as R2 operations.' : 'The source can charge for every file that is read, and for the traffic to Cloudflare. That is often the largest part, so look at its prices first.'} Cloudflare does not charge for the copying itself, but R2 charges for each file that is written and for its storage. <Web to={PRICES}>R2 prices</Web></div></div>
          <p className="muted small">Nothing is deleted at the source. You can pause or stop the job at any time.</p>
        </>
      )}
    </StepDialog>
  );
}

function KeyFile({ name, onText }: { name?: string; onText: (text: string) => void }) {
  return (
    <Field label="JSON key file of a service account" hint={name ? `Key of ${name}` : undefined}>
      <FileInput accept=".json,application/json" onChange={async (e) => { const file = e.target.files?.[0]; if (file && file.size < 100_000) onText(await file.text()); else onText(file ? 'too large' : ''); }} />
    </Field>
  );
}
