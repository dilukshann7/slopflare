import { ArrowUpRight, Check, CircleAlert, ChevronLeft, Info, Pencil, Plus, Trash2, X } from 'lucide-react';
import { useQueryClient } from '@tanstack/react-query';
import { useState, type ReactNode } from 'react';
import { logpush, zoneLogpush } from '../data/pipelines';
import { useAccount } from '../lib/account';
import { bridge, call, enc, explain, get, useAction, useApi } from '../lib/api';
import { ago, dateTime, num } from '../lib/format';
import { leave } from '../lib/leave';
import { canDropAttacks, changedJob, DATASET_NAMES, DATASETS, destinationOf, destinationProblem, EMPTY_DESTINATION, EMPTY_OPTIONS, filterFields, filterOf, filterProblem, firstFields, isZeroTrust, jobNameProblem, KINDS, needsProof, newJob, OPERATORS, optionsOf, optionsProblem, SCHEMES, shownDestination, TIMES, type Condition, type Destination, type JobDraft, type JobRow, type Options } from '../lib/logpush';
import { toggleBody, type Row } from '../lib/resource';
import { go } from '../lib/route';
import type { Zone } from '../lib/types';
import { ask, Async, Badge, Button, Card, Dialog, Empty, Field, FormError, IconButton, Page, SearchBox, Segmented, Switch, Tabs } from '../ui/kit';
import { ResourceCard, useResource } from '../ui/resource';
import { Choices, StepDialog } from '../ui/steps';
import { toast } from '../ui/toast';
import { healthColumns, JobHealth, LogpushMonth } from './logpush-health';
import { BucketFields, Code, KeyFields, NotKept, R2KeyHelp, Web } from './moving-parts';

const NEEDS = 'Logs';
const PRICES = 'https://developers.cloudflare.com/logs/logpush/pricing/';
const OTHERS = 'https://developers.cloudflare.com/logs/logpush/logpush-job/enable-destinations/';

/** Where the jobs of an account or a domain live, in the API and in the app. */
function usePlace(zone?: Zone) {
  const account = useAccount();
  const at = zone ? ['zones', zone.id, 'logs'] : ['logpush', logpush.id];
  return { def: zone ? zoneLogpush : logpush, base: zone ? `/zones/${zone.id}/logpush` : `/accounts/${account.id}/logpush`, at, dashboard: `https://dash.cloudflare.com/${zone ? `${zone.account.id}/${zone.name}/analytics/logs` : `${account.id}/logs`}` };
}

const Open = ({ to }: { to: string }) => <Button onClick={() => bridge.openExternal(to)}><ArrowUpRight size={14} /> Open in Cloudflare</Button>;

/** Logpush of the account. */
export function Logpush({ id, tab }: { id?: string; tab?: string }) {
  const { def, at, dashboard } = usePlace();
  const { query } = useResource(def, undefined, !!id);
  const job = query.data?.rows.find((r) => String(r.id) === id) as JobRow | undefined;
  if (id) return <Page title={job ? jobTitle(job) : '\u00a0'} back={{ label: 'Logpush', onClick: () => go(at[0]) }} sub={job && <State job={job} />} part={JOB_TABS.find(([t]) => t === tab)?.[1]}><Job key={id} id={id} tab={tab} onTab={(t) => go(...at, id, ...(t === 'health' ? [] : [t]))} /></Page>;
  return <Page title="Logpush" actions={<Open to={dashboard} />}><Jobs /></Page>;
}

/** Logpush of one domain, as a tab of its page. */
export function LogsTab({ zone, part, onPart }: { zone: Zone; part?: string; onPart: (part: string) => void }) {
  const [tab, setTab] = useState<string>();
  if (!part) return <Jobs zone={zone} onOpen={onPart} />;
  return <div className="stack tight"><div><button className="crumb" onClick={() => go('zones', zone.id, 'logs')}><ChevronLeft size={14} /> All Logpush jobs</button></div><Job key={part} zone={zone} id={part} tab={tab} onTab={setTab} /></div>;
}

const jobTitle = (job: JobRow) => job.name || DATASET_NAMES[job.dataset] || job.dataset;
const State = ({ job }: { job: JobRow }) => <Badge status={!job.enabled ? 'off' : job.error_message ? 'error' : job.last_complete ? 'active' : 'pending'} label={!job.enabled ? 'Off' : job.error_message ? 'Failing' : job.last_complete ? 'Sending logs' : 'Nothing sent yet'} />;

function Jobs({ zone, onOpen }: { zone?: Zone; onOpen?: (id: string) => void }) {
  const { def, at, dashboard } = usePlace(zone);
  const { query } = useResource(def, zone);
  const [creating, setCreating] = useState(false), [columns] = useState(() => healthColumns(zone));
  const add = <Button kind="primary" onClick={() => setCreating(true)}><Plus size={15} /> Add job</Button>;
  return (
    <>
      {!zone && query.data && <LogpushMonth />}
      <ResourceCard def={def} zone={zone} onOpen={onOpen ?? ((id) => go(...at, id))} more={columns} toolbar={query.data && <>{zone && <Open to={dashboard} />}{add}</>} />
      {query.data && <p className="muted small">Cloudflare sends new logs only. What is written while a job is off or fails is lost. Above a monthly amount, Cloudflare charges for the logs that it sends. <Web to={PRICES}>See the prices</Web></p>}
      {creating && <NewJob zone={zone} onClose={() => setCreating(false)} />}
    </>
  );
}

/* ---------- Parts of the forms ---------- */

function useFields(base: string, dataset: string) {
  return useApi(['logpush-fields', base, dataset], async () => (await get<Record<string, string> | null>(`${base}/datasets/${enc(dataset)}/fields`)) ?? {}, { enabled: !!dataset });
}
const fieldNeeds = (dataset: string) => (isZeroTrust(dataset) ? 'Zero Trust: PII Read' : 'Logs Read');

function FieldBoxes({ base, dataset, value, onChange }: { base: string; dataset: string; value: string[] | null; onChange: (value: string[]) => void }) {
  const query = useFields(base, dataset);
  const [text, setText] = useState('');
  return (
    <Async query={query} rows={3} bare needs={fieldNeeds(dataset)}>
      {(all) => {
        // A field that Cloudflare no longer lists can still be taken out.
        const names = [...new Set([...Object.keys(all), ...(value ?? [])])].sort((a, b) => a.localeCompare(b)), chosen = value ?? firstFields(dataset, names), words = text.trim().toLowerCase();
        const shown = names.filter((n) => n.toLowerCase().includes(words));
        const usual = firstFields(dataset, names);
        return (
          <div className="stack tight" role="group" aria-label="Fields">
            <div className="row wrap between"><span><b style={{ fontWeight: 500 }}>Fields</b> <span className="small muted">{num(chosen.length)} of {num(names.length)} are sent</span></span>
              <div className="row wrap">{usual.length < names.length && <Button onClick={() => onChange(usual)}>Usual ones</Button>}<Button onClick={() => onChange(names)}>All</Button><Button onClick={() => onChange([])}>None</Button>{names.length > 12 && <SearchBox value={text} onChange={setText} placeholder="Find a field" />}</div>
            </div>
            <div className="mv-boxes">{shown.length ? shown.map((n) => <label key={n} title={all[n] ?? 'Cloudflare no longer lists this field'}><input type="checkbox" checked={chosen.includes(n)} onChange={() => onChange(chosen.includes(n) ? chosen.filter((c) => c !== n) : [...chosen, n])} /> {n}</label>) : <span className="small muted">No field matches.</span>}</div>
            <span className="small muted">Logs can contain personal data, such as IP addresses. Fewer fields also cost less.</span>
          </div>
        );
      }}
    </Async>
  );
}

function Conditions({ dataset, names, list, any, onChange }: { dataset: string; names: string[]; list: Condition[]; any: boolean; onChange: (list: Condition[], any: boolean) => void }) {
  const set = (at: number, change: Partial<Condition>) => onChange(list.map((c, i) => (i === at ? { ...c, ...change } : c)), any);
  return (
    <div className="mv-fields" role="group" aria-label="Conditions">
      <div><span style={{ fontWeight: 500, fontSize: 13 }}>Send only some logs (optional)</span><div className="small muted">Without a condition, every log is sent. Conditions say what is kept, not what is left out.</div></div>
      {list.length > 1 && <Segmented label="How conditions work together" value={any ? 'any' : 'all'} onChange={(v) => onChange(list, v === 'any')} options={[['all', 'All conditions are true'], ['any', 'At least one is true']]} />}
      {list.map((c, i) => (
        <div key={i} className="mv-filter">
          <select aria-label={`Field of condition ${i + 1}`} value={c.key} onChange={(e) => set(i, { key: e.target.value })}><option value="">Choose a field</option>{filterFields(dataset, names).map((n) => <option key={n}>{n}</option>)}</select>
          <select aria-label={`Comparison of condition ${i + 1}`} value={c.operator} onChange={(e) => set(i, { operator: e.target.value })}>{OPERATORS.map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select>
          <input aria-label={`Value of condition ${i + 1}`} value={c.value} placeholder={c.operator.endsWith('in') ? '500, 502, 503' : 'Value'} spellCheck={false} onChange={(e) => set(i, { value: e.target.value })} />
          <IconButton label={`Take out condition ${i + 1}`} onClick={() => onChange(list.filter((_, n) => n !== i), any)}><X size={14} /></IconButton>
        </div>
      ))}
      <div><Button onClick={() => onChange([...list, { key: '', operator: 'eq', value: '' }], any)}><Plus size={14} /> Add condition</Button></div>
    </div>
  );
}

function OptionFields({ dataset, value: o, onChange }: { dataset: string; value: Options; onChange: (change: Partial<Options>) => void }) {
  const [open] = useState(!!(o.seconds || o.records || o.megabytes));
  return (
    <>
      <div className="mv-pair">
        <Field label="Share of logs to send, in percent" hint="Less than 100 sends a random part, which costs less."><input inputMode="decimal" value={o.sample} onChange={(e) => onChange({ sample: e.target.value })} /></Field>
        <Field label="How times are written"><select value={o.time} onChange={(e) => onChange({ time: e.target.value })}>{TIMES.map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select></Field>
        <Field label="Format"><select value={o.type} onChange={(e) => onChange({ type: e.target.value as Options['type'] })}><option value="ndjson">JSON, one log per line</option><option value="csv">CSV</option></select></Field>
      </div>
      {canDropAttacks(dataset) && <div className="row between"><div><div>Leave out DDoS attacks</div><div className="small muted">Requests that Cloudflare stopped as an attack are not sent.</div></div><Switch label="Leave out DDoS attacks" checked={o.attack} onChange={(attack) => onChange({ attack })} /></div>}
      <details className="mv-more" open={open}><summary>Size of the files</summary>
        <div className="stack tight">
          <p className="small muted">Cloudflare finishes a file when it reaches one of these. Leave them empty to let Cloudflare decide.</p>
          <div className="mv-pair">
            <Field label="Seconds" hint="30 to 300"><input inputMode="numeric" value={o.seconds} onChange={(e) => onChange({ seconds: e.target.value })} /></Field>
            <Field label="Lines" hint="1,000 to 1,000,000"><input inputMode="numeric" value={o.records} onChange={(e) => onChange({ records: e.target.value })} /></Field>
            <Field label="Megabytes, not compressed" hint="5 to 1,000"><input inputMode="decimal" value={o.megabytes} onChange={(e) => onChange({ megabytes: e.target.value })} /></Field>
          </div>
        </div>
      </details>
    </>
  );
}

const s3Policy = (d: Destination) => JSON.stringify({ Version: '2012-10-17', Statement: [{ Sid: 'CloudflareLogpush', Effect: 'Allow', Principal: { AWS: ['arn:aws:iam::391854517948:user/cloudflare-logpush'] }, Action: ['s3:PutObject'], Resource: `arn:aws:s3:::${[d.bucket.trim() || 'BUCKET', d.folder.trim().replace(/^\/+|\/+$/g, '')].filter(Boolean).join('/')}/*` }] }, null, 2);

function DestinationFields({ value: d, onChange }: { value: Destination; onChange: (change: Partial<Destination>) => void }) {
  const bucket = d.kind === 'r2' || d.kind === 's3' || d.kind === 'like-s3';
  return (
    <>
      <Choices label="Send the logs to" value={d.kind} onChange={(kind) => onChange({ kind, bucket: '' })} options={KINDS} />
      {d.kind === 'r2' && <BucketFields value={d.bucket} place="default" places={false} onChange={(name) => onChange({ bucket: name })} />}
      {(d.kind === 's3' || d.kind === 'like-s3') && (
        <div className="mv-pair">
          <Field label="Name of the bucket"><input value={d.bucket} spellCheck={false} onChange={(e) => onChange({ bucket: e.target.value })} /></Field>
          <Field label="Region"><input className="mono" value={d.region} placeholder="eu-west-1" spellCheck={false} onChange={(e) => onChange({ region: e.target.value })} /></Field>
        </div>
      )}
      {d.kind === 'like-s3' && <Field label="Address of the storage" hint="Without https:// and without the bucket"><input className="mono" value={d.endpoint} placeholder="s3.eu-central-003.backblazeb2.com" spellCheck={false} onChange={(e) => onChange({ endpoint: e.target.value })} /></Field>}
      {bucket && (
        <>
          <Field label="Folder (optional)"><input className="mono" value={d.folder} placeholder="logs/http" spellCheck={false} onChange={(e) => onChange({ folder: e.target.value })} /></Field>
          <div className="row between"><div>A folder for every day, such as 20260131</div><Switch label="A folder for every day" checked={d.daily} onChange={(daily) => onChange({ daily })} /></div>
        </>
      )}
      {(d.kind === 'r2' || d.kind === 'like-s3') && <KeyFields id={d.keyId} secret={d.secret} onChange={(keyId, secret) => onChange({ keyId, secret })} />}
      {d.kind === 'r2' && <><p className="muted small">Cloudflare needs a key for your own bucket too. It becomes a part of the job.</p><R2KeyHelp right="Object Read & Write" bucket={d.bucket} /></>}
      {d.kind === 'like-s3' && <p className="muted small">The key must be allowed to write files into this bucket.</p>}
      {d.kind === 's3' && (
        <>
          <div className="row between"><div>Encrypt the files in S3 (AES-256)</div><Switch label="Encrypt the files in S3" checked={d.encrypt} onChange={(encrypt) => onChange({ encrypt })} /></div>
          <p className="muted small">Add this policy to the bucket in AWS first, so that Cloudflare may write there. No key is needed.</p>
          <Code label="Policy" text={s3Policy(d)} />
        </>
      )}
      {d.kind === 'http' && (
        <>
          <Field label="Address" hint="Cloudflare sends a small compressed test file there when you go on. Your server has to accept it."><input className="mono" value={d.url} placeholder="https://logs.example.com/cloudflare" spellCheck={false} onChange={(e) => onChange({ url: e.target.value })} /></Field>
          <Field label="Authorization header (optional)" hint="Sent with every file, such as Bearer and a token"><input className="mono" type="password" autoComplete="off" value={d.header} spellCheck={false} onChange={(e) => onChange({ header: e.target.value })} /></Field>
        </>
      )}
      {d.kind === 'other' && (
        <>
          <Field label="Destination address" hint={`Starts with ${SCHEMES.slice(2, 8).map((s) => `${s}://`).join(', ')} or another one that Cloudflare knows`}><input className="mono" type="password" autoComplete="off" value={d.address} spellCheck={false} onChange={(e) => onChange({ address: e.target.value })} /></Field>
          <p className="muted small">It contains the key of the service, so it is hidden here. How to write it is described for every service. <Web to={OTHERS}>Open the guide</Web></p>
        </>
      )}
      {d.kind !== 's3' && <NotKept />}
    </>
  );
}

function Proof({ destination, file, value, onChange }: { destination: string; file: string; value: string; onChange: (value: string) => void }) {
  return (
    <>
      <div className="note-box"><Info size={16} /><div>Cloudflare wrote a small file there, to be sure that the place is yours. {destination.startsWith('sumo:') ? 'Look for it in Live Tail of Sumo Logic.' : file && <>Open <b className="mono break">{file}</b> in your storage.</>} Copy its whole content here.</div></div>
      <Field label="Content of the file"><textarea rows={3} value={value} spellCheck={false} onChange={(e) => onChange(e.target.value)} /></Field>
    </>
  );
}

/**
 * Checks a destination before anything is saved. Cloudflare writes a file with a secret text to places that it
 * can write to without a key, and the user has to bring that text back. Everywhere else it only tries to write.
 */
function useDestinationCheck(base: string) {
  const [asked, setAsked] = useState<{ destination: string; file: string } | null>(null);
  const [proof, setProof] = useState('');
  return {
    asked, proof, setProof, forget: () => { setAsked(null); setProof(''); },
    /** True when the destination can be used. False when the text of the file has to be entered first. */
    check: async (destination: string): Promise<boolean> => {
      const body = { destination_conf: destination };
      if (!needsProof(destination)) {
        const { result } = await call<{ valid?: boolean; message?: string } | null>({ method: 'POST', path: `${base}/validate/destination`, body });
        if (!result?.valid) throw new Error(`Cloudflare could not write to this destination. ${result?.message ?? ''}`.trim());
        return true;
      }
      if (asked?.destination === destination) {
        if (!proof.trim()) throw new Error('Enter the content of the file.');
        const { result } = await call<{ valid?: boolean } | null>({ method: 'POST', path: `${base}/ownership/validate`, body: { ...body, ownership_challenge: proof.trim() } });
        if (!result?.valid) throw new Error('This is not the content of the file. Copy all of it, without spaces around it.');
        return true;
      }
      const { result } = await call<{ valid?: boolean; message?: string; filename?: string } | null>({ method: 'POST', path: `${base}/ownership`, body });
      if (result?.valid === false) throw new Error(`Cloudflare could not write to this destination. ${result.message ?? ''}`.trim());
      setProof('');
      setAsked({ destination, file: result?.filename ?? '' });
      return false;
    },
  };
}

/* ---------- A new job ---------- */

const STEPS = ['Logs', 'Destination', 'Options', 'Start'];
const EMPTY = { name: '', dataset: 'http_requests', fields: null as string[] | null, conditions: [] as Condition[], any: false, options: EMPTY_OPTIONS, destination: EMPTY_DESTINATION, enabled: true };

/** The destination contains keys, so it stays in the state of this form and is never remembered by the query client. */
function NewJob({ zone, onClose }: { zone?: Zone; onClose: () => void }) {
  const account = useAccount(), client = useQueryClient();
  const { base, at, def } = usePlace(zone);
  const { key } = useResource(def, zone, false);
  const [draft, setDraft] = useState(EMPTY), [step, setStep] = useState(0);
  const [busy, setBusy] = useState(false), [error, setError] = useState<string | null>(null), [attempt, setAttempt] = useState(0);
  const { asked, proof, setProof, forget, check } = useDestinationCheck(base);
  // What is being checked must not change meanwhile.
  const set = (change: Partial<typeof EMPTY>) => { if (busy) return; setDraft((d) => ({ ...d, ...change })); setError(null); };
  const d = draft, all = useFields(base, d.dataset), names = Object.keys(all.data ?? {});
  const fields = d.fields ?? firstFields(d.dataset, names), destination = destinationOf(d.destination, account.id);
  const waiting = step === 1 && asked?.destination === destination;
  const job = (): JobDraft => ({ ...d, fields, proof });

  const next = async () => {
    setAttempt((n) => n + 1);
    const problem = step === 0 ? (!all.data ? 'The fields of these logs could not be loaded, so a job cannot be made for them.' : !fields.length ? 'Choose at least one field.' : null)
      : step === 1 ? destinationProblem(d.destination)
      : step === 2 ? jobNameProblem(d.name) ?? filterProblem(d.conditions, d.any) ?? optionsProblem(d.options) : null;
    setError(problem);
    if (problem) return;
    if (step === 0 || step === 2) return setStep(step + 1);
    setBusy(true);
    try {
      if (step === 1) { if (await check(destination)) setStep(2); return; }
      const res = await call<JobRow>({ method: 'POST', path: `${base}/jobs`, body: newJob(job(), account.id) });
      toast.ok('Job added');
      void client.invalidateQueries({ queryKey: key });
      onClose();
      if (res.result?.id) go(...at, String(res.result.id));
    } catch (e) {
      setError(explain(e, NEEDS));
    } finally {
      setBusy(false);
    }
  };
  const back = () => { setError(null); if (waiting) forget(); else setStep(step - 1); };
  const lists = DATASETS.filter(([, , scopes]) => scopes.includes(zone ? 'zone' : 'account'));
  return (
    <StepDialog title={zone ? `Send logs of ${zone.name}` : 'Send logs of this account'} steps={STEPS} step={step} onBack={back} onNext={next} next={step === 1 ? (busy ? 'Checking' : 'Check and go on') : step === 3 ? 'Add job' : 'Next'} busy={busy} error={error} attempt={attempt} unsaved={d !== EMPTY} onClose={onClose}>
      {step === 0 && (
        <>
          <Field label="Which logs" hint={isZeroTrust(d.dataset) ? 'Your API token also needs the permission “Zero Trust: PII Read” for these.' : 'Some logs need a paid plan or a product that you use. Cloudflare says so when it refuses them.'}><select value={d.dataset} onChange={(e) => set({ dataset: e.target.value, fields: null, conditions: [], options: { ...d.options, attack: false } })}>{lists.map(([id, name]) => <option key={id} value={id}>{name}</option>)}</select></Field>
          {!zone && ['http_requests', 'firewall_events'].includes(d.dataset) && <p className="muted small">For the logs of one domain only, open the domain and choose Logs there.</p>}
          <FieldBoxes key={d.dataset} base={base} dataset={d.dataset} value={d.fields} onChange={(f) => set({ fields: f })} />
        </>
      )}
      {step === 1 && (waiting ? <Proof destination={destination} file={asked!.file} value={proof} onChange={(v) => { if (!busy) { setProof(v); setError(null); } }} /> : <DestinationFields value={d.destination} onChange={(change) => set({ destination: { ...d.destination, ...change } })} />)}
      {step === 2 && (
        <>
          <Field label="Name of the job (optional)" hint="Letters, numbers, dots, dashes and underscores"><input value={d.name} maxLength={512} placeholder={zone?.name ?? 'account-logs'} spellCheck={false} onChange={(e) => set({ name: e.target.value })} /></Field>
          <Conditions dataset={d.dataset} names={names} list={d.conditions} any={d.any} onChange={(conditions, any) => set({ conditions, any })} />
          <OptionFields dataset={d.dataset} value={d.options} onChange={(change) => set({ options: { ...d.options, ...change } })} />
        </>
      )}
      {step === 3 && (
        <>
          <dl className="mv-sum">
            <dt>Logs</dt><dd>{DATASET_NAMES[d.dataset]}{zone && ` of ${zone.name}`}, {num(fields.length)} fields</dd>
            <dt>Send to</dt><dd><span className="mono">{shownDestination(destination)}</span> <span className="mv-ok small"><Check size={13} /> Checked</span></dd>
            <dt>Which ones</dt><dd>{d.conditions.length ? `Only those where ${d.any ? 'one of' : ''} ${num(d.conditions.length)} condition${d.conditions.length === 1 ? ' is' : 's are'} true` : 'All'}{Number(d.options.sample) < 100 && `, of these ${d.options.sample}%`}</dd>
          </dl>
          <div className="row between"><div><div>Start at once</div><div className="small muted">The first logs arrive after some minutes.</div></div><Switch label="Start at once" checked={d.enabled} onChange={(enabled) => set({ enabled })} /></div>
          <div className="mv-warn"><Info size={16} /><div><b>This can cost money.</b> Above a monthly amount, Cloudflare charges for every gigabyte that it sends. The destination charges for writing and storage on its own. A site with many visitors makes a lot of logs. <Web to={PRICES}>See the prices</Web></div></div>
        </>
      )}
    </StepDialog>
  );
}

/* ---------- One job ---------- */

const Line = ({ title, children, action }: { title: string; children: ReactNode; action?: ReactNode }) => <div className="setting"><div className="grow"><h3>{title}</h3><div className="small muted break">{children}</div></div>{action}</div>;

const JOB_TABS: [string, string][] = [['health', 'Health'], ['settings', 'Settings']];

function Job({ zone, id, tab, onTab }: { zone?: Zone; id: string; tab?: string; onTab: (tab: string) => void }) {
  const { def, base, at, dashboard } = usePlace(zone);
  const { query, key, reload } = useResource(def, zone);
  const job = query.data?.rows.find((r) => String(r.id) === id) as JobRow | undefined;
  const path = `${base}/jobs/${enc(id)}`;
  const [dialog, setDialog] = useState<'edit' | 'filter' | 'destination' | null>(null);
  const turn = useAction((on: boolean) => call({ method: 'PUT', path, body: toggleBody({}, def, on) }), { success: (on) => `The job is ${on ? 'on' : 'off'}`, refresh: [key], needs: NEEDS });
  const remove = useAction(() => call({ method: 'DELETE', path }), { success: 'Job deleted', refresh: [key], needs: NEEDS, onDone: () => leave([...at, id], ...(zone ? at : [at[0]])) });
  return (
    <Async query={query} bare needs={NEEDS}>
      {() => {
        if (!job) return <Card><Empty title="This job no longer exists">It may have been deleted since the list was loaded.</Empty></Card>;
        const o = optionsOf(job), fields = job.output_options?.field_names, title = jobTitle(job), open = JOB_TABS.find(([t]) => t === tab)?.[0] ?? 'health';
        return (
          <div className="stack">
            <Tabs tabs={JOB_TABS} value={open} onChange={onTab} />
            {job.error_message && <div className="mv-warn mv-bad" role="status"><CircleAlert size={16} /><div className="grow"><b>Cloudflare cannot deliver these logs</b><div>{job.error_message}</div><div className="muted small">{job.last_error && `Last tried ${ago(job.last_error)}. `}Logs that are not delivered are lost. Check that the destination exists and that its key still works.</div></div></div>}
            {open === 'health' && <JobHealth zone={zone} job={job} />}
            {open === 'settings' && <><Card title={<><h2>{zone ? title : 'Delivery'}</h2>{zone && <State job={job} />}</>}>
              <Line title="Send these logs" action={<Switch label={`On: ${title}`} checked={job.enabled} disabled={turn.isPending} onChange={async (on) => {
                if (on || (await ask({ title: `Turn off the job ${title}?`, body: def.toggle!.warnOff as string, action: 'Turn off job' }))) turn.mutate(on);
              }} />}>{job.last_complete ? <span title={dateTime(job.last_complete)}>Last sent {ago(job.last_complete)}</span> : 'Nothing was sent yet'}</Line>
              <Line title="Destination" action={<Button onClick={() => setDialog('destination')}>Change</Button>}><span className="mono">{job.destination_name ?? 'Not shown by Cloudflare'}</span></Line>
              <Line title="Delete this job" action={<Button kind="danger" busy={remove.isPending} onClick={async () => { if (await ask({ title: `Delete the job ${title}?`, body: def.remove!.warning as string, action: 'Delete job', typeToConfirm: title.length <= 40 ? title : 'delete' })) remove.mutate(); }}><Trash2 size={14} /> Delete job</Button>}>Logs that were already sent stay</Line>
            </Card>
            <Card title="What is sent" actions={<Button onClick={() => setDialog('edit')}><Pencil size={14} /> Edit</Button>}>
              <Line title="Logs">{DATASET_NAMES[job.dataset] ?? job.dataset}</Line>
              <Line title={fields ? `${num(fields.length)} fields` : 'Fields'}>{fields ? <span className="mv-code">{fields.join(', ')}</span> : job.logpull_options ? 'This job uses an old format for its fields. Change them in Cloudflare.' : 'Cloudflare did not list them.'}</Line>
              <Line title="Conditions" action={<Button onClick={() => setDialog('filter')}>Replace</Button>}>{job.filter ? <span className="mv-code">{job.filter}</span> : 'Cloudflare does not say here whether this job has conditions.'}</Line>
              <Line title="Share and format">{o.sample === '100' ? 'All logs' : `${o.sample}% of the logs`}, {o.type === 'csv' ? 'CSV' : 'JSON'}{o.attack && ', without DDoS attacks'}{[o.seconds && `${o.seconds} seconds`, o.records && `${num(Number(o.records))} lines`, o.megabytes && `${o.megabytes} MB`].filter(Boolean).length > 0 && `. A file ends at ${[o.seconds && `${o.seconds} seconds`, o.records && `${num(Number(o.records))} lines`, o.megabytes && `${o.megabytes} MB`].filter(Boolean).join(' or ')}`}</Line>
              <Line title="Change logs before they are sent" action={<Open to={dashboard} />}>Transformers rewrite logs with SQL, for example to take out IP addresses. They are made in the Cloudflare dashboard. A job has either conditions or a transformer.</Line>
            </Card></>}
            {dialog === 'edit' && <EditJob job={job} base={base} path={path} refresh={key} reload={reload} onClose={() => setDialog(null)} />}
            {dialog === 'filter' && <ReplaceFilter job={job} base={base} path={path} refresh={key} onClose={() => setDialog(null)} />}
            {dialog === 'destination' && <ChangeDestination job={job} base={base} path={path} refresh={key} onClose={() => setDialog(null)} />}
          </div>
        );
      }}
    </Async>
  );
}

interface EditProps { job: JobRow; base: string; path: string; refresh: unknown[]; onClose: () => void }

function EditJob({ job: given, base, path, refresh, reload, onClose }: EditProps & { reload: () => Promise<{ rows: Row[] }> }) {
  // As it was when the form opened. The list is loaded again meanwhile, and the entered values belong to the old state.
  const [job] = useState(given);
  const known = !!job.output_options?.field_names;
  const [name, setName] = useState(job.name ?? ''), [fields, setFields] = useState(job.output_options?.field_names ?? []), [options, setOptions] = useState(() => optionsOf(job));
  const [problem, setProblem] = useState<string | null>(null), [attempt, setAttempt] = useState(0);
  const save = useAction(async (body: object) => {
    const now = (await reload()).rows.find((r) => r.id === job.id);
    if (!now) throw new Error('This job no longer exists. It may have been deleted elsewhere.');
    // The output options are replaced as a whole.
    if (JSON.stringify(now.output_options) !== JSON.stringify(job.output_options)) throw new Error('This job was changed elsewhere after you opened it. Close this window and open it again, so that the other change is not lost.');
    await call({ method: 'PUT', path, body });
  }, { success: 'Changes saved. They can take 15 minutes', refresh: [refresh], needs: NEEDS, inline: true, onDone: onClose });
  const submit = () => {
    setAttempt((n) => n + 1);
    const wrong = jobNameProblem(name) ?? (known && !fields.length ? 'Choose at least one field.' : optionsProblem(options));
    setProblem(wrong);
    if (wrong) return;
    const body = changedJob(job, { name, fields, options });
    if (!Object.keys(body).length) return onClose();
    save.mutate(body);
  };
  return (
    <Dialog wide title={`Edit ${jobTitle(job)}`} stay={save.isPending} onClose={() => { if (!save.isPending) onClose(); }} onSubmit={submit} footer={<><Button disabled={save.isPending} onClick={onClose}>Cancel</Button><Button type="submit" kind="primary" busy={save.isPending}>Save</Button></>}>
      <Field label="Name of the job (optional)"><input value={name} maxLength={512} spellCheck={false} onChange={(e) => setName(e.target.value)} /></Field>
      {known ? <><FieldBoxes base={base} dataset={job.dataset} value={fields} onChange={setFields} /><OptionFields dataset={job.dataset} value={options} onChange={(c) => setOptions((o) => ({ ...o, ...c }))} /></> : <p className="muted">The fields and the format of this job can only be changed in the Cloudflare dashboard, because it uses an older kind of setting.</p>}
      <FormError error={problem ?? save.error} attempt={attempt} />
    </Dialog>
  );
}

function ReplaceFilter({ job, base, path, refresh, onClose }: EditProps) {
  const all = useFields(base, job.dataset);
  const [list, setList] = useState<Condition[]>([{ key: '', operator: 'eq', value: '' }]), [any, setAny] = useState(false);
  const [problem, setProblem] = useState<string | null>(null), [attempt, setAttempt] = useState(0);
  const save = useAction((filter: string) => call({ method: 'PUT', path, body: { filter } }), { success: 'Conditions replaced. They can take 15 minutes', refresh: [refresh], needs: NEEDS, inline: true, onDone: onClose });
  const submit = () => {
    setAttempt((n) => n + 1);
    const wrong = list.length ? filterProblem(list, any) : 'Add at least one condition. To send all logs again, delete this job and add a new one.';
    setProblem(wrong);
    if (!wrong) save.mutate(filterOf(list, any)!);
  };
  return (
    <Dialog wide title={`Conditions of ${jobTitle(job)}`} stay={save.isPending} onClose={() => { if (!save.isPending) onClose(); }} onSubmit={submit} footer={<><Button disabled={save.isPending} onClick={onClose}>Cancel</Button><Button type="submit" kind="primary" busy={save.isPending}>Replace conditions</Button></>}>
      <p className="muted">These replace all conditions that the job has now. Logs that do not match are no longer sent.</p>
      <Async query={all} rows={2} bare needs={fieldNeeds(job.dataset)}>{(names) => <Conditions dataset={job.dataset} names={Object.keys(names)} list={list} any={any} onChange={(l, a) => { setList(l); setAny(a); }} />}</Async>
      <FormError error={problem ?? save.error} attempt={attempt} />
    </Dialog>
  );
}

function ChangeDestination({ job, base, path, refresh, onClose }: EditProps) {
  const account = useAccount(), client = useQueryClient();
  const [value, setValue] = useState(EMPTY_DESTINATION), [busy, setBusy] = useState(false), [error, setError] = useState<string | null>(null), [attempt, setAttempt] = useState(0);
  const { asked, proof, setProof, forget, check } = useDestinationCheck(base);
  const destination = destinationOf(value, account.id), waiting = asked?.destination === destination;
  const submit = async () => {
    if (busy) return;
    setAttempt((n) => n + 1);
    const wrong = destinationProblem(value);
    setError(wrong);
    if (wrong) return;
    setBusy(true);
    try {
      if (!(await check(destination))) return;
      await call({ method: 'PUT', path, body: { destination_conf: destination, ...(needsProof(destination) && { ownership_challenge: proof.trim() }) } });
      toast.ok('Destination changed. It can take 15 minutes');
      void client.invalidateQueries({ queryKey: refresh });
      onClose();
    } catch (e) {
      setError(explain(e, NEEDS));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog wide title={`Destination of ${jobTitle(job)}`} stay={busy} onClose={() => { if (!busy) onClose(); }} onSubmit={submit} footer={<>{waiting && <Button className="left" disabled={busy} onClick={() => { forget(); setError(null); }}>Back</Button>}<Button disabled={busy} onClick={onClose}>Cancel</Button><Button type="submit" kind="primary" busy={busy}>Check and save</Button></>}>
      <p className="muted">Now: <span className="mono break">{job.destination_name ?? 'not shown'}</span>. To replace only the key, enter the same place again with the new key.</p>
      {waiting ? <Proof destination={destination} file={asked!.file} value={proof} onChange={(v) => { if (!busy) setProof(v); }} /> : <DestinationFields value={value} onChange={(c) => { if (busy) return; setValue((v) => ({ ...v, ...c })); setError(null); }} />}
      <FormError error={error} attempt={attempt} />
    </Dialog>
  );
}
