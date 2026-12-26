import { useQueryClient } from '@tanstack/react-query';
import { Archive, Download, ExternalLink, RotateCcw, ScanSearch } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { SECTIONS } from '../data/resources';
import { useAccount, useZones } from '../lib/account';
import { bridge, call, enc, get, useAction, useApi } from '../lib/api';
import { turns } from '../lib/careful';
import { ago, dateTime, num } from '../lib/format';
import { archiveSteps, countsOf, factsOf, fixLink, problemName, REASONS, saysChange, SEVERITIES, TYPES, type Change, type Insight, type Reason } from '../lib/insights';
import { toCsv } from '../lib/resource';
import { Async, Badge, Button, Card, Dialog, Empty, Field, FormError, IconButton, Segmented } from '../ui/kit';
import { toast } from '../ui/toast';
import './rules.css';
import './security.css';
import './trust.css';

/** Cloudflare gives so many at once. */
const MOST = 1000;
const TONE: Record<string, string> = { critical: 'critical', moderate: 'warning', low: 'unknown' };
type Count = { value: string; count: number }[];

/** Where insights are read and changed: those of a domain, or of the whole account. */
export interface Place {
  /** Address up to "insights", for reading. */
  base: string;
  /** The same for changes. */
  change: string;
  cache: string[];
  needs: string;
  /** Permission to read, if it is another one. */
  reads?: string;
  /** What was looked at, for the end of a sentence. */
  what: string;
}

/** What Cloudflare found, open or archived. Counted and filtered by Cloudflare, because there can be thousands. */
export function InsightList({ place, choose }: { place: Place; /** More filters. */ choose?: ReactNode }) {
  const { base, change, cache, needs, reads = needs, what } = place;
  const [archived, setArchived] = useState(false), [severity, setSeverity] = useState(''), [type, setType] = useState(''), [problem, setProblem] = useState(''), [chosen, setChosen] = useState<string[]>([]), [archiving, setArchiving] = useState<Insight[] | null>(null), [open, setOpen] = useState<Insight | null>(null);
  const filter = { dismissed: archived, ...(type && { issue_type: type }), ...(problem && { issue_class: problem }) };
  // Another filter shows other rows, and nobody should archive what is out of sight.
  useEffect(() => { setChosen([]); }, [base, archived, severity, type, problem]);
  const counts = useApi([...cache, 'counts', base, archived, type, problem], async () => countsOf((await get<Count | null>(`${base}/severity`, filter)) ?? []), { keep: true });
  const problems = useApi([...cache, 'problems', base, archived, type], async () => ((await get<Count | null>(`${base}/class`, { dismissed: archived, ...(type && { issue_type: type }) })) ?? []).sort((a, b) => b.count - a.count), { keep: true });
  const query = useApi([...cache, 'list', base, archived, type, problem, severity], async () => (await get<{ issues?: Insight[]; count?: number } | null>(base, { ...filter, ...(severity && { severity }), per_page: MOST })) ?? {}, { keep: true });
  const back = useAction(async (list: Insight[]) => { const turn = turns(3); await Promise.all(list.map((i) => turn(() => apply(change, i, null)))); }, { success: (l) => (l.length === 1 ? 'It is in the list again' : `${num(l.length)} are in the list again`), refresh: [cache], needs, onDone: () => { setChosen([]); setOpen(null); } });
  const all = Object.values(counts.data ?? {}).reduce((a, b) => a + b, 0), narrowed = !!severity || !!type || !!problem, rows = query.data?.issues ?? [], picked = rows.filter((i) => chosen.includes(i.id));
  const save = async () => {
    const cells = rows.map((i) => [problemName(i.issue_class), i.subject, i.severity, TYPES.find(([id]) => id === i.issue_type)?.[1] ?? i.issue_type, i.since, i.resolve_text]);
    const res = await bridge.saveText(toCsv([['Problem', 'Affects', 'Severity', 'Kind', 'Since', 'What to do'], ...cells]), 'security-insights.csv');
    if (res?.ok) toast.ok(`Saved to ${res.path}`);
    else if (res) toast.error(res.error ?? 'Could not save the file');
  };
  const reset = () => { setSeverity(''); setProblem(''); };
  return (
    <>
      <Card
        title={<Segmented label="Which insights" value={archived ? 'archived' : 'open'} onChange={(v) => { setArchived(v === 'archived'); reset(); }} options={[['open', 'Open'], ['archived', 'Archived']]} />}
        actions={(
          <>
            {choose}
            <select aria-label="Kind" value={type} onChange={(e) => { setType(e.target.value); setProblem(''); }}><option value="">All kinds</option>{TYPES.map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select>
            {((problems.data?.length ?? 0) > 1 || problem) && <select aria-label="Problem" className="in-problem" value={problem} onChange={(e) => setProblem(e.target.value)}><option value="">All problems</option>{problems.data?.map((p) => <option key={p.value} value={p.value}>{problemName(p.value)} ({num(p.count)})</option>)}</select>}
            {rows.length > 0 && <IconButton label="Export these insights as CSV" onClick={save}><Download size={15} /></IconButton>}
          </>
        )}
      >
        {(all > 0 || severity) && (
          <div className="type-filter" role="group" aria-label="Severity">
            {[['', 'All', all] as const, ...SEVERITIES.map(([id, label]) => [id, label, counts.data?.[id] ?? 0] as const)].map(([id, label, n]) => <button key={id} aria-pressed={severity === id} onClick={() => setSeverity(id)}>{label} <span>{num(n)}</span></button>)}
          </div>
        )}
        <Async query={query} rows={5} needs={`${reads} Read`}>
          {({ issues = [], count = 0 }) => !issues.length ? (
            <Empty title={archived ? 'Nothing is archived' : narrowed ? 'Nothing of this kind' : 'Nothing found'} action={narrowed && <Button onClick={() => { reset(); setType(''); }}>Show everything</Button>}>{archived ? 'Insights that you put away are listed here.' : narrowed ? 'Change the filter to see the others.' : `Cloudflare looks regularly for mistakes in the setup of ${what}. It found none that is open.`}</Empty>
          ) : (
            <>
              <div className="table-wrap">
                <table>
                  <thead><tr><th className="in-pick"><input type="checkbox" aria-label="Choose all" checked={picked.length === issues.length} onChange={(e) => setChosen(e.target.checked ? issues.map((i) => i.id) : [])} /></th><th>Problem</th><th>Affects</th><th>Severity</th><th>Since</th><th><span className="sr">Actions</span></th></tr></thead>
                  <tbody>
                    {issues.map((i) => {
                      const name = problemName(i.issue_class), link = fixLink(i.resolve_link), kind = TYPES.find(([id]) => id === i.issue_type)?.[1], why = REASONS.find((r) => r.id === i.user_classification)?.title;
                      return (
                        <tr key={i.id}>
                          <td className="in-pick"><input type="checkbox" aria-label={`Choose ${name} of ${i.subject}`} checked={chosen.includes(i.id)} onChange={(e) => setChosen(e.target.checked ? [...chosen, i.id] : chosen.filter((x) => x !== i.id))} /></td>
                          <td><button type="button" className="link break" onClick={() => setOpen(i)}>{name}</button><div className="small muted">{archived ? why ?? 'Archived without a reason' : kind}</div></td>
                          <td className="mono break">{i.subject}</td>
                          <td><Severity of={i} /></td>
                          <td className="muted ls-when" title={dateTime(i.since)}>{ago(i.since)}</td>
                          <td className="end">
                            {!archived && link && <Button aria-label={`Fix ${name} of ${i.subject}`} title={i.resolve_text || 'Opens the place in the dashboard'} onClick={() => bridge.openExternal(link)}>Fix <ExternalLink size={13} /></Button>}
                            {archived ? <IconButton label={`Put ${name} of ${i.subject} back into the list`} title="Put it back into the list" disabled={back.isPending} onClick={() => back.mutate([i])}><RotateCcw size={14} /></IconButton>
                              : <IconButton label={`Archive ${name} of ${i.subject}`} title="Archive" onClick={() => setArchiving([i])}><Archive size={14} /></IconButton>}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              {(count > issues.length || picked.length > 0) && (
                <div className="table-foot">
                  <span>{picked.length ? `${num(picked.length)} of ${num(issues.length)} chosen` : `The first ${num(issues.length)} of ${num(count)}. Choose a severity or a problem to see the others.`}</span>
                  {picked.length > 0 && (archived ? <Button busy={back.isPending} onClick={() => back.mutate(picked)}><RotateCcw size={14} /> Put back</Button> : <Button onClick={() => setArchiving(picked)}><Archive size={14} /> Archive chosen</Button>)}
                </div>
              )}
            </>
          )}
        </Async>
      </Card>
      {open && <DetailsDialog insight={open} archived={archived} place={place} busy={back.isPending} onArchive={() => { setArchiving([open]); setOpen(null); }} onBack={() => back.mutate([open])} onClose={() => setOpen(null)} />}
      {archiving && <ArchiveDialog list={archiving} place={place} onDone={() => setChosen([])} onClose={() => setArchiving(null)} />}
    </>
  );
}

const Severity = ({ of }: { of: Insight }) => <Badge status={TONE[of.severity?.toLowerCase() ?? ''] ?? 'unknown'} label={of.severity?.toLowerCase()} />;

/** The steps of one insight belong in this order. */
async function apply(base: string, insight: Insight, to: { reason: Reason; note: string } | null) {
  for (const s of archiveSteps(insight, to)) await call({ method: s.method, path: `${base}/${enc(insight.id)}/${s.path}`, body: s.body });
}

function DetailsDialog({ insight: i, archived, place, busy, onArchive, onBack, onClose }: { insight: Insight; archived: boolean; place: Place; busy: boolean; onArchive: () => void; onBack: () => void; onClose: () => void }) {
  const { change: base, cache } = place, at = `${base}/${enc(i.id)}`, link = fixLink(i.resolve_link), reason = REASONS.find((r) => r.id === i.user_classification)?.title;
  // Only the account has this address, and only some insights have more to say.
  const context = useApi([...cache, 'context', i.id], () => get<Record<string, unknown> | null>(`${at}/context`), { enabled: !!i.has_extended_context && base.startsWith('/accounts/') });
  const history = useApi([...cache, 'history', i.id], async () => (await get<Change[] | null>(`${at}/audit-log`, { per_page: 50 })) ?? []);
  const facts = factsOf(context.data ?? i.payload);
  return (
    <Dialog wide title={problemName(i.issue_class)} onClose={onClose} footer={(
      <>
        {archived ? <Button className="left" busy={busy} onClick={onBack}>{!busy && <RotateCcw size={14} />} Put back into the list</Button> : <Button className="left" onClick={onArchive}><Archive size={14} /> Archive</Button>}
        <Button onClick={onClose}>Close</Button>
        {link && <Button kind="primary" onClick={() => bridge.openExternal(link)}>Fix in Cloudflare <ExternalLink size={13} /></Button>}
      </>
    )}>
      <div className="row wrap"><Severity of={i} /><span className="muted">{TYPES.find(([id]) => id === i.issue_type)?.[1]}</span></div>
      <dl className="kv-list">
        <dt>Affects</dt><dd className="mono">{i.subject}</dd>
        {i.resolve_text && <><dt>What to do</dt><dd>{i.resolve_text}</dd></>}
        <dt>First seen</dt><dd>{dateTime(i.since)}</dd>
        {i.timestamp && <><dt>Last seen</dt><dd>{dateTime(i.timestamp)}</dd></>}
        {i.source && i.source !== 'cloudflare' && <><dt>Found by</dt><dd>{i.source}</dd></>}
        {archived && <><dt>Archived because</dt><dd>{reason ?? 'No reason was given'}</dd></>}
        {facts.map(([label, value]) => <div key={label} style={{ display: 'contents' }}><dt>{label}</dt><dd>{value.includes('\n') ? <pre className="in-raw">{value}</pre> : value}</dd></div>)}
      </dl>
      {context.isFetching && <p className="small muted" role="status">Loading what Cloudflare knows about it.</p>}
      {context.error && <p className="small muted">More details could not be loaded. {context.error.message}</p>}
      {link && <p className="small muted">After you have fixed it, it stays in the list until Cloudflare looks again. Use “Scan now” if you do not want to wait.</p>}
      {!!history.data?.length && <div><h3 className="trust-head">What happened</h3><ul className="trust-list">{history.data.map((c) => <li key={c.id}>{saysChange(c)}, {dateTime(c.changed_at)}{c.rationale && <div className="small muted break">“{c.rationale}”</div>}</li>)}</ul></div>}
    </Dialog>
  );
}

function ArchiveDialog({ list, place, onDone, onClose }: { list: Insight[]; place: Place; onDone: () => void; onClose: () => void }) {
  const [reason, setReason] = useState<Reason>('accept_risk'), [note, setNote] = useState(''), [problem, setProblem] = useState(''), [tries, setTries] = useState(0), one = list.length === 1 ? list[0] : undefined;
  const { note: needed } = REASONS.find((r) => r.id === reason)!;
  const save = useAction(async () => {
    const turn = turns(3), answers = await Promise.allSettled(list.map((i) => turn(() => apply(place.change, i, { reason, note })))), lost = answers.filter((a) => a.status === 'rejected');
    if (lost.length) throw list.length === 1 ? lost[0].reason : new Error(`${num(lost.length)} of ${num(list.length)} could not be archived. ${(lost[0].reason as Error).message}`);
  }, { success: one ? 'Insight archived' : `${num(list.length)} insights archived`, refresh: [place.cache], onDone: () => { onDone(); onClose(); }, needs: place.needs, inline: true });
  const submit = () => {
    const missing = needed && !note.trim() ? 'Write a short note, so that others know why.' : '';
    setProblem(missing);
    setTries(tries + 1);
    if (!missing) save.mutate();
  };
  return (
    <Dialog title={one ? 'Archive this insight' : `Archive ${num(list.length)} insights`} stay={save.isPending} onClose={() => { if (!save.isPending) onClose(); }} onSubmit={submit} footer={<><Button disabled={save.isPending} onClick={onClose}>Cancel</Button><Button type="submit" kind="primary" busy={save.isPending}>Archive</Button></>}>
      <p className="break">{one ? <><strong>{problemName(one.issue_class)}</strong> <span className="mono">{one.subject}</span></> : [...new Set(list.map((i) => problemName(i.issue_class)))].join(', ')}</p>
      <p className="muted">{one ? 'It leaves the list and does not come back by itself. The problem is not fixed by this.' : 'They leave the list and do not come back by themselves. The problems are not fixed by this.'}</p>
      <div className="stack tight" role="radiogroup" aria-label="Reason">
        {REASONS.map((r) => <label key={r.id} className="check"><input type="radio" name="reason" checked={reason === r.id} onChange={() => setReason(r.id)} /> <span>{r.title}<span className="small muted" style={{ display: 'block' }}>{r.about}</span></span></label>)}
      </div>
      <Field label={needed ? 'Note' : 'Note (optional)'}><textarea rows={2} value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} /></Field>
      <FormError error={problem || save.error} attempt={tries} />
    </Dialog>
  );
}

interface Scans { quota?: { available?: number; used?: number }; scans?: { scan_id: string; started_at: string; status: string }[] }

/** Cloudflare looks by itself now and then. Few scans can be asked for, and all domains of the account share them. */
export function Scan({ base, cache, needs, what }: Place) {
  const client = useQueryClient(), key = ['insight-scans', base], [waiting, setWaiting] = useState(false);
  const query = useApi(key, async () => (await get<Scans | null>(`${base}/scans`)) ?? {}, { poll: waiting ? 5000 : undefined });
  const start = useAction(() => call({ method: 'POST', path: `${base}/scans`, body: {} }), { success: `Cloudflare is looking at ${what}`, refresh: [key], onDone: () => setWaiting(true), needs });
  const { scans = [], quota } = query.data ?? {}, running = scans.some((s) => s.status === 'in_progress'), last = scans.map((s) => s.started_at).sort().at(-1), left = quota?.available;
  useEffect(() => {
    if (!query.data || start.isPending) return;
    if (waiting && !running) void client.invalidateQueries({ queryKey: cache });
    setWaiting(running);
  }, [query.dataUpdatedAt]);
  return (
    <div className="row wrap">
      <span className="small muted" role="status">{running ? `Looking at ${what}. New problems show up here.` : [last && `Last scan ${ago(last)}`, left !== undefined && `${num(left)} left in 24 hours for the whole account`].filter(Boolean).join(', ')}</span>
      <Button busy={start.isPending || running} disabled={left === 0} title={left === 0 ? 'The scans of the last 24 hours are used up' : undefined} onClick={() => start.mutate()}>{!start.isPending && !running && <ScanSearch size={14} />} Scan now</Button>
    </div>
  );
}

/** Of the whole account, or of one of its domains. */
export function AccountInsights() {
  const account = useAccount(), zones = useZones().data ?? [], [zone, setZone] = useState(''), name = zones.find((z) => z.id === zone)?.name;
  const base = `/accounts/${account.id}/security-center/insights`, place: Place = { base, change: base, cache: ['insights', account.id], needs: SECTIONS.insights[0].needs!, what: 'your account' };
  return (
    <div className="stack">
      <div className="row between wrap"><p className="muted">Mistakes in the setup of your domains and your account, and what is open to attack.</p><Scan {...place} /></div>
      <InsightList
        place={name ? { ...place, base: `/zones/${zone}/security-center/insights`, reads: 'Zone Settings', what: name } : place}
        choose={zones.length > 1 && <select aria-label="Domain" value={name ? zone : ''} onChange={(e) => setZone(e.target.value)}><option value="">All domains</option>{zones.map((z) => <option key={z.id} value={z.id}>{z.name}</option>)}</select>}
      />
    </div>
  );
}
