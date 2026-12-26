import { Info, X } from 'lucide-react';
import { useState } from 'react';
import { useAccount } from '../lib/account';
import { get, graphql, useApi } from '../lib/api';
import { useOpened } from '../lib/careful';
import { dash, num } from '../lib/format';
import {
  aboutFlag, cloudName, compatibilityChanges, compatibilityProblem, cpuText, FLAG_NAMES, flagNameOk, flagNote, limitsForm, limitsProblem, placementForm, placementProblem, placementText, SMART, toLimits, toPlacement,
  type Flag, type PlacementKind, type Runtime,
} from '../lib/worker-settings';
import { periodStart } from '../lib/worker';
import { DateInput } from '../ui/date-input';
import { Button, Card, Dialog, ErrorBox, Field, FormError, IconButton } from '../ui/kit';
import { SuggestInput } from '../ui/suggest-input';
import { useSettingsChange } from './worker-change';

type Part = 'compatibility' | 'limits' | 'placement';

interface PartProps {
  path: string;
  name: string;
  settings: Runtime;
  onClose: () => void;
}

/** How Cloudflare runs the code: which rules it follows, how much it may use, and where. */
export function RuntimeCard({ path, name, settings, failed, editable }: { path: string; name: string; settings?: Runtime; /** The settings could not be loaded, so nothing can be said about them. */ failed: boolean; editable: boolean }) {
  const [part, setPart] = useState<Part | null>(null);
  const flags = settings?.compatibility_flags ?? [], limits = settings?.limits, placement = settings?.placement;
  const unknown = failed ? 'Not known, because the settings could not be loaded' : 'Loading';
  const change = (id: Part, label: string) => <Button aria-label={`Change ${label}`} disabled={!editable} onClick={() => setPart(id)}>Change</Button>;
  const props = { path, name, settings: settings ?? {}, onClose: () => setPart(null) };
  return (
    <Card title="Runtime">
      <div className="setting">
        <div className="grow"><h3>Compatibility</h3><p className="break">{!settings ? unknown : <>Behaves like the Workers of <span className="mono">{settings.compatibility_date || dash}</span>{flags.length > 0 && <>, with <span className="mono">{flags.join(', ')}</span></>}</>}</p></div>
        {change('compatibility', 'the compatibility date and flags')}
      </div>
      <div className="setting">
        <div className="grow"><h3>Limits</h3><p>{!settings ? unknown : limits?.cpu_ms || limits?.subrequests ? [limits.cpu_ms && `${cpuText(limits.cpu_ms)} of CPU time`, limits.subrequests && `${num(limits.subrequests)} subrequests`].filter(Boolean).join(' and ') + ' per run' : 'The usual ones of your plan'}</p></div>
        {change('limits', 'the limits')}
      </div>
      <div className="setting">
        <div className="grow"><h3>Placement</h3><p className="break">{!settings ? unknown : placementText(placement)}{placementForm(placement).kind === 'smart' && placement?.status && SMART[placement.status] ? `. ${SMART[placement.status]}` : ''}</p></div>
        {change('placement', 'the placement')}
      </div>
      {part === 'compatibility' && <CompatibilityDialog {...props} />}
      {part === 'limits' && <LimitsDialog {...props} />}
      {part === 'placement' && <PlacementDialog {...props} />}
    </Card>
  );
}

const Changes = ({ title, flags }: { title: string; flags: Flag[] }) => (
  <div>
    <b>{title}</b>
    <ul className="ws-flags">{flags.map((f) => <li key={f.name}>{f.about} <span className="mono faint">{f.name}</span></li>)}</ul>
  </div>
);

/** Date and flags, also for a Pages project. Says which rules of the runtime change before anything is saved. */
export function useCompatibilityForm(start: { date: string; flags: string[] }) {
  const [date, setDate] = useState(start.date);
  const [flags, setFlags] = useState(start.flags);
  const [text, setText] = useState('');
  const today = new Date().toISOString().slice(0, 10);
  const typed = text.trim();
  const add = () => {
    if (!flagNameOk(typed) || flags.includes(typed)) return;
    setFlags([...flags, typed]);
    setText('');
  };
  const value = { date, flags }, same = date === start.date && flags.join() === start.flags.join();
  const problem = same ? null : compatibilityProblem(value, today);
  const { on, off } = compatibilityChanges(start, value);
  const fields = (
    <>
      <Field label="Compatibility date" hint={date === today ? 'Today, so all new rules apply' : <>Newer dates turn on newer rules of the runtime. <button type="button" className="link go" onClick={() => setDate(today)}>Use today</button></>}>
        <DateInput type="date" value={date} max={today} onChange={(e) => setDate(e.target.value)} />
      </Field>
      <div>
        <div className="ws-add">
          <Field label="Add a compatibility flag" hint={typed && !flagNameOk(typed) ? <span className="wk-bad">A flag has only letters, numbers and underscores.</span> : flags.includes(typed) ? <span className="wk-bad">This flag is in the list already.</span> : (aboutFlag(typed) ?? 'A flag turns one rule on or off, whatever the date says.')}>
            <SuggestInput className="mono" options={FLAG_NAMES} value={text} spellCheck={false} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && typed) { e.preventDefault(); add(); } }} />
          </Field>
          <Button disabled={!flagNameOk(typed) || flags.includes(typed)} onClick={add}>Add flag</Button>
        </div>
        {flags.length > 0 && (
          <ul className="ws-list" aria-label="Compatibility flags">
            {flags.map((f) => <li key={f}><div className="grow"><span className="mono break">{f}</span><p>{flagNote(f, date) ?? aboutFlag(f)}</p></div><IconButton label={`Remove ${f}`} onClick={() => setFlags(flags.filter((x) => x !== f))}><X size={14} /></IconButton></li>)}
          </ul>
        )}
      </div>
      {problem ? <p className="small wk-bad">{problem}</p> : on.length + off.length > 0 ? (
        <div className="inset ws-changes" tabIndex={0} aria-label="What changes">
          {on.length > 0 && <Changes title={on.length === 1 ? 'One rule is turned on' : `${on.length} rules are turned on`} flags={on} />}
          {off.length > 0 && <Changes title={off.length === 1 ? 'One rule is turned off' : `${off.length} rules are turned off`} flags={off} />}
        </div>
      ) : !same && <p className="small muted">No known rule of the runtime changes.</p>}
    </>
  );
  return { fields, value, ok: !same && !problem && !typed, /** Something is wrong, or a flag was typed but not added. */ pending: !!problem || !!typed };
}

function CompatibilityDialog({ path, name, settings: live, onClose }: PartProps) {
  const settings = useOpened(live);
  const { fields, value, ok } = useCompatibilityForm({ date: settings.compatibility_date ?? '', flags: settings.compatibility_flags ?? [] });
  const save = useSettingsChange(path, name, { inline: true, onDone: onClose });
  const send = () => save.mutate({ runtime: { compatibility_date: value.date, compatibility_flags: value.flags }, seen: settings, message: `Set compatibility to ${[value.date, ...value.flags].join(', ')}`.slice(0, 900), done: 'Compatibility saved' });
  return (
    <Dialog wide title="Compatibility" stay={save.isPending} onClose={() => { if (!save.isPending) onClose(); }} onSubmit={() => ok && send()} footer={<><Button disabled={save.isPending} onClick={onClose}>Cancel</Button><Button type="submit" kind="primary" busy={save.isPending} disabled={!ok}>Save and deploy</Button></>}>
      {fields}
      <div className="note-box"><Info size={16} /><div>Saving puts this live at once. If the code relies on an earlier rule, {name} can fail for every visitor. Watch the logs afterwards. You can go back under Deployments.</div></div>
      <FormError error={save.error} attempt={save.submittedAt} />
    </Dialog>
  );
}

const cpuFigure = (us: number) => `${new Intl.NumberFormat('en-US', { maximumFractionDigits: us < 10_000 ? 1 : 0 }).format(us / 1000)} ms`;

function LimitsDialog({ path, name, settings: live, onClose }: PartProps) {
  const account = useAccount(), settings = useOpened(live);
  const start = limitsForm(settings.limits);
  const [form, setForm] = useState(start);
  const problem = limitsProblem(form);
  const save = useSettingsChange(path, name, { inline: true, onDone: onClose });
  // What the Worker needs today says best which limit is safe.
  const usage = useApi(['worker-cpu', account.id, name], async () => {
    const data = await graphql<{ viewer: { accounts: { total: { sum: { requests: number }; quantiles: { cpuTimeP99: number; cpuTimeP999: number } }[] }[] } }>(
      `query WorkerCpu($account: string, $name: string, $since: string, $until: string) {
        viewer { accounts(filter: { accountTag: $account }) {
          total: workersInvocationsAdaptive(limit: 1, filter: { scriptName: $name, datetime_geq: $since, datetime_leq: $until }) { sum { requests } quantiles { cpuTimeP99 cpuTimeP999 } }
        } }
      }`,
      { account: account.id, name, since: new Date(periodStart('7d')).toISOString(), until: new Date().toISOString() },
    );
    return data.viewer.accounts[0]?.total[0] ?? null;
  });
  const slow = usage.data?.sum.requests ? usage.data.quantiles : undefined;
  const tight = !!slow && !!form.cpu && !problem && Number(form.cpu) * 1000 < slow.cpuTimeP999;
  const ok = !problem && (form.cpu !== start.cpu || form.subrequests !== start.subrequests);
  return (
    <Dialog title="Limits" stay={save.isPending} onClose={() => { if (!save.isPending) onClose(); }} onSubmit={() => ok && save.mutate({ runtime: { limits: toLimits(form, settings.limits) }, seen: settings, message: 'Change the limits', done: 'Limits saved' })} footer={<><Button disabled={save.isPending} onClick={onClose}>Cancel</Button><Button type="submit" kind="primary" busy={save.isPending} disabled={!ok}>Save and deploy</Button></>}>
      <p className="muted">Limits protect you from a high bill if the code runs wild. They can only be set on the Workers Paid plan.</p>
      <Field label="CPU time per run, in milliseconds" hint="Leave it empty for the usual 30 seconds. The most is 300,000, which is 5 minutes. Waiting for an answer does not count.">
        <input inputMode="numeric" value={form.cpu} placeholder="30000" onChange={(e) => setForm({ ...form, cpu: e.target.value.trim() })} />
      </Field>
      <Field label="Subrequests per run" hint="Leave it empty for the usual 10,000. Calls to other servers and to KV, R2 or D1 count.">
        <input inputMode="numeric" value={form.subrequests} placeholder="10000" onChange={(e) => setForm({ ...form, subrequests: e.target.value.trim() })} />
      </Field>
      {problem && <p className="small wk-bad">{problem}</p>}
      {slow && <p className={`small ${tight ? 'wk-bad' : 'muted'}`}>{tight ? `Some runs of the last 7 days needed more than this. The slowest took ${cpuFigure(slow.cpuTimeP999)} or more, and would have failed.` : `In the last 7 days, the slowest 1% of the runs took ${cpuFigure(slow.cpuTimeP99)} or more.`}</p>}
      <div className="note-box"><Info size={16} /><div>Saving puts this live at once. A run that goes over a limit is stopped, and the visitor sees an error.</div></div>
      <FormError error={save.error} attempt={save.submittedAt} />
    </Dialog>
  );
}

const KINDS: [PlacementKind, string][] = [['default', 'Near the visitor'], ['smart', 'Smart: Cloudflare finds the best place'], ['region', 'Near a cloud region'], ['hostname', 'Near a website or API'], ['host', 'Near a server, such as a database']];
const ABOUT: Record<PlacementKind, string> = {
  default: 'The Worker runs in the location of Cloudflare that is closest to each visitor.',
  smart: 'Cloudflare measures which place makes the answers fastest. This helps if the Worker asks the same server several times per request. It can take 15 minutes.',
  region: 'Choose the region in which your database or API runs. Useful if the Worker asks it several times per request.',
  hostname: 'Cloudflare measures where this name answers, and runs the Worker close to it.',
  host: 'Cloudflare measures where this address answers, and runs the Worker close to it.',
};

function PlacementDialog({ path, name, settings: live, onClose }: PartProps) {
  const account = useAccount(), settings = useOpened(live);
  const start = placementForm(settings.placement);
  const [form, setForm] = useState(start);
  const regions = useApi(['placement-regions', account.id], async () => (await get<{ providers?: { id: string; regions?: { id: string }[] }[] }>(`/accounts/${account.id}/workers/placement/regions`)).providers ?? [], { enabled: form.kind === 'region' });
  const problem = placementProblem(form);
  const save = useSettingsChange(path, name, { inline: true, onDone: onClose });
  const ok = problem === null && (form.kind !== start.kind || form.value !== start.value);
  const known = regions.data?.some((p) => p.regions?.some((r) => regionId(p.id, r.id) === form.value));
  return (
    <Dialog title="Placement" stay={save.isPending} onClose={() => { if (!save.isPending) onClose(); }} onSubmit={() => ok && save.mutate({ runtime: { placement: toPlacement(form) }, seen: settings, message: `Set placement: ${placementText(toPlacement(form))}`, done: 'Placement saved' })} footer={<><Button disabled={save.isPending} onClick={onClose}>Cancel</Button><Button type="submit" kind="primary" busy={save.isPending} disabled={!ok}>Save and deploy</Button></>}>
      <Field label="Where it runs" hint={ABOUT[form.kind]}><select value={form.kind} onChange={(e) => { const kind = e.target.value as PlacementKind; setForm(kind === start.kind ? start : { kind, value: '' }); }}>{KINDS.map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select></Field>
      {form.kind === 'region' && (regions.error ? <ErrorBox bare error={regions.error} needs="Workers Scripts" retry={() => regions.refetch()} /> : (
        <Field label="Region"><select value={form.value} disabled={!regions.data} onChange={(e) => setForm({ ...form, value: e.target.value })}>
          {!known && <option value={form.value}>{regions.data ? form.value || 'Choose one' : 'Loading'}</option>}
          {regions.data?.map((p) => <optgroup key={p.id} label={cloudName(p.id)}>{p.regions?.map((r) => <option key={r.id} value={regionId(p.id, r.id)}>{r.id.replace(`${p.id}:`, '')}</option>)}</optgroup>)}
        </select></Field>
      ))}
      {form.kind === 'hostname' && <Field label="Hostname" hint={problem ? <span className="wk-bad">{problem}</span> : 'Without https:// and without a path.'}><input className="mono" value={form.value} placeholder="api.example.com" spellCheck={false} onChange={(e) => setForm({ ...form, value: e.target.value.trim() })} /></Field>}
      {form.kind === 'host' && <Field label="Address and port" hint={problem ? <span className="wk-bad">{problem}</span> : 'The server has to be reachable from the internet.'}><input className="mono" value={form.value} placeholder="db.example.com:5432" spellCheck={false} onChange={(e) => setForm({ ...form, value: e.target.value.trim() })} /></Field>}
      <p className="muted small">Saving deploys the Worker again. Static files are always sent from near the visitor.</p>
      <FormError error={save.error} attempt={save.submittedAt} />
    </Dialog>
  );
}

/** Cloudflare wants “aws:us-east-1”. */
const regionId = (provider: string, region: string) => (region.includes(':') ? region : `${provider}:${region}`);
