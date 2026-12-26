import { FileDown, Info, TriangleAlert } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { bridge, call, CfError, explain, get, getAll, useAction, useApi } from '../lib/api';
import { CSV_COLUMNS, csvRow, shortName } from '../lib/dns';
import { batchLimit, bodies, changedMeanwhile, labelOf, planMany, priorityOf, TTLS, type Deed, type ManyPlan, type Owners } from '../lib/dns-many';
import { num, ttl } from '../lib/format';
import { toCsv } from '../lib/resource';
import type { DnsRecord, Zone } from '../lib/types';
import { ask, Button, Dialog, Field, FormError } from '../ui/kit';
import { toast } from '../ui/toast';
import './dns-many.css';

/** With `hidden`, Cloudflare also says which records NS records hide. It does so for up to 1,000 records in one answer. */
export const listOf = (zone: Zone, hidden?: boolean) => getAll<DnsRecord>(`/zones/${zone.id}/dns_records`, hidden ? { include_shadow_metadata: true } : {}, 1000, 50_000);
export const count = (n: number, one = 'record') => `${n.toLocaleString('en-US')} ${one}${n === 1 ? '' : 's'}`;

export const STOPPED = 'Stopped. Nothing was changed';

export const askDnsOnly = (list: { name: string }[]) => {
  const one = list.length === 1;
  return ask({
    title: `Switch ${one ? list[0].name : `${list.length} records`} to DNS only?`,
    body: `Everyone can then see the address behind ${one ? 'this name' : 'these names'}. Caching, security rules and Cloudflare's certificate no longer apply to ${one ? 'it' : 'them'}.`,
    action: 'Switch to DNS only',
  });
};

const few = (names: string[]) => (names.length > 4 ? `${names.slice(0, 4).join(', ')} and ${num(names.length - 4)} more` : names.join(', '));

/** Who the records of a domain belong to, and what could not be read of that. */
async function readOwners(zone: Zone): Promise<{ owners: Owners; unread: string[] }> {
  const email = `/zones/${zone.id}/email/routing`;
  const [workers, routing] = await Promise.allSettled([
    get<{ hostname: string; service: string }[]>(`/accounts/${zone.account.id}/workers/domains`, { zone_id: zone.id }),
    get<{ enabled?: boolean; status?: string }>(email).then((s) => (s.enabled && s.status !== 'unlocked' ? get<Owners['mail']>(`${email}/dns`) : [])),
  ]);
  return {
    owners: { workers: new Map((workers.status === 'fulfilled' ? (workers.value ?? []) : []).map((d) => [d.hostname.toLowerCase(), d.service])), mail: routing.status === 'fulfilled' ? (routing.value ?? []) : [] },
    unread: [workers.status === 'rejected' && 'custom domains of Workers', routing.status === 'rejected' && 'email routing'].filter((s) => s !== false),
  };
}

export type ManyKind = 'delete' | 'proxied' | 'dns-only' | 'ttl' | 'replace';
const NO_OWNERS: Owners = { workers: new Map(), mail: [] };
const PAGE = 200;

const WORDS: Record<ManyKind, { title: string; action: (n: number) => string; done: (n: number) => string; none: string; same: (n: number) => string }> = {
  delete: { title: 'Delete records', action: (n) => `Delete ${count(n)}`, done: (n) => `${count(n)} deleted`, none: 'None of these records can be deleted here.', same: () => '' },
  proxied: { title: 'Switch records to proxied', action: (n) => `Proxy ${count(n)}`, done: (n) => `${count(n)} now proxied`, none: 'There is nothing to switch.', same: (n) => `${count(n)} ${n === 1 ? 'is' : 'are'} proxied already.` },
  'dns-only': { title: 'Switch records to DNS only', action: (n) => `Switch ${count(n)}`, done: (n) => `${count(n)} now DNS only`, none: 'There is nothing to switch.', same: (n) => `${count(n)} ${n === 1 ? 'is' : 'are'} DNS only already.` },
  ttl: { title: 'Change the TTL', action: (n) => `Change ${count(n)}`, done: (n) => `TTL of ${count(n)} changed`, none: 'There is nothing to change.', same: (n) => `${count(n)} ${n === 1 ? 'has' : 'have'} this TTL already.` },
  replace: { title: 'Replace text in values', action: (n) => `Change ${count(n)}`, done: (n) => `Text replaced in ${count(n)}`, none: 'Nothing would change.', same: (n) => `${count(n)} ${n === 1 ? 'does' : 'do'} not contain this text.` },
};

const deedOf = (kind: ManyKind, seconds: number, from: string, to: string): Deed =>
  kind === 'delete' ? { kind } : kind === 'ttl' ? { kind, ttl: seconds } : kind === 'replace' ? { kind, from: from.trim(), to: to.trim() } : { kind: 'proxy', on: kind === 'proxied' };

async function saveCsv(zone: Zone, records: DnsRecord[]) {
  const res = await bridge.saveText(toCsv([CSV_COLUMNS, ...records.map(csvRow)]), `${zone.name} before the change.csv`);
  if (res?.ok) toast.ok(`Saved to ${res.path}`);
  else if (res) toast.error(res.error ?? 'Could not save the file');
}

/** Changes many records in the same way. Shows what each of them becomes before anything is sent. */
export function ManyDialog({ zone, kind, all, ids, onClose, onDone }: { zone: Zone; kind: ManyKind; all: DnsRecord[]; ids: ReadonlySet<string>; onClose: () => void; onDone: () => void }) {
  const words = WORDS[kind];
  const [seconds, setSeconds] = useState(300);
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [typed, setTyped] = useState('');
  const [limit, setLimit] = useState(PAGE);
  const who = useApi(['dns-owners', zone.id], () => readOwners(zone));
  const picked = useMemo(() => all.filter((r) => ids.has(r.id)), [all, ids]);
  const deed = useMemo(() => deedOf(kind, seconds, from, to), [kind, seconds, from, to]);
  const waits = deed.kind === 'replace' && !deed.from;
  const plan = useMemo<ManyPlan>(() => (waits ? { changes: [], left: [], same: 0, mixed: [] } : planMany(deed, picked, all, who.data?.owners ?? NO_OWNERS, zone.name)), [waits, deed, picked, all, who.data, zone.name]);
  const { changes, left, same, mixed } = plan;
  const size = batchLimit(zone.plan.name), parts = Math.ceil(changes.length / size);
  const path = `/zones/${zone.id}/dns_records`;

  // What was sent cannot be taken back, but nothing follows after "Stop" or once this window is gone.
  const stop = useRef(false);
  useEffect(() => () => { stop.current = true; }, []);
  const run = useAction(async ({ changes }: ManyPlan) => {
    stop.current = false;
    const now = await listOf(zone);
    if (stop.current) return toast.ok(STOPPED);
    const newer = changedMeanwhile(changes.map((c) => c.record), now);
    if (newer.length) throw new Error(`Nothing was changed, because ${newer.length === 1 ? 'a record was' : `${count(newer.length)} were`} changed or deleted elsewhere meanwhile: ${few(newer.map((r) => labelOf(r, zone.name)))}. The list now shows the records as they are. Check it, then try again.`);
    let sent = 0;
    for (const body of bodies(changes, deed, size)) {
      if (stop.current) break;
      await call({ method: 'POST', path: `${path}/batch`, body }).catch((error) => {
        // Without an answer nobody knows whether the change arrived.
        const unsure = !(error instanceof CfError) || !error.status || error.status >= 500;
        const before = sent ? `Only the first ${num(sent)} of ${count(changes.length)} were changed for certain.` : '';
        throw new Error(`${unsure ? `${before} Cloudflare's answer to ${sent ? 'the next part' : 'the change'} is missing. Look at the list to see whether it arrived.` : before || 'Nothing was changed: Cloudflare changes all of these records or none.'} ${explain(error, 'DNS Write')}`.trim());
      });
      sent = Math.min(sent + size, changes.length);
    }
    toast.ok(`${sent < changes.length ? 'Stopped. ' : ''}${words.done(sent)}`);
    if (sent === changes.length) onDone();
  }, { refresh: [['dns', zone.id], ['dns-usage', zone.id]], needs: 'DNS Write', inline: true });

  const busy = run.isPending;
  const typing = kind === 'delete' && changes.length > 1;
  const ready = changes.length > 0 && !who.isPending && !busy && (!typing || typed.trim().toLowerCase() === 'delete');
  const submit = async () => {
    if (!ready) return;
    const bare = kind === 'dns-only' ? changes.map((c) => c.record) : [];
    if (!bare.length || await askDnsOnly(bare)) run.mutate(plan);
  };
  return (
    <Dialog
      wide title={words.title} stay={busy} onClose={() => { if (!busy) onClose(); }} onSubmit={submit}
      footer={<><Button onClick={() => { if (busy) stop.current = true; else onClose(); }}>{busy ? 'Stop' : 'Cancel'}</Button><Button type="submit" kind={kind === 'delete' ? 'danger' : 'primary'} className={kind === 'delete' ? 'solid' : ''} busy={busy || (who.isPending && !waits)} disabled={!ready}>{changes.length ? words.action(changes.length) : words.title}</Button></>}
    >
      {kind === 'ttl' && <Field label="New TTL" hint="How long others may remember a value. With a short one, a later change is seen sooner."><select value={seconds} disabled={busy} onChange={(e) => setSeconds(Number(e.target.value))}>{TTLS.map((s) => <option key={s} value={s}>{ttl(s)}</option>)}</select></Field>}
      {kind === 'replace' && (
        <div className="cols">
          <Field label="Text to replace" hint="For example an old server address. Only whole words are found."><input autoFocus className="mono" value={from} disabled={busy} spellCheck={false} onChange={(e) => setFrom(e.target.value)} /></Field>
          <Field label="New text"><input className="mono" value={to} disabled={busy} spellCheck={false} onChange={(e) => setTo(e.target.value)} /></Field>
        </div>
      )}
      {!waits && !changes.length && !who.isPending && <p>{words.none}</p>}
      {changes.length > 0 && (
        <div className="inset flush scroll many-list" tabIndex={0} role="group" aria-label="What will change">
          <table className="plain">
            <thead><tr><th>Type</th><th>Name</th>{kind === 'delete' ? <th>Value</th> : <><th>Now</th><th>After</th></>}</tr></thead>
            <tbody>{changes.slice(0, limit).map(({ record, before, after }) => (
              <tr key={record.id}>
                <td><span className="tag">{record.type}</span></td>
                <td className="mono break">{shortName(record.name, zone.name)}</td>
                <td className="mono break many-old">{(kind === 'delete' || kind === 'replace') && priorityOf(record)}{before}</td>
                {kind !== 'delete' && <td className="mono break">{kind === 'replace' && priorityOf(record)}{after}</td>}
              </tr>
            ))}</tbody>
          </table>
          {changes.length > limit && <Button onClick={() => setLimit(limit + PAGE * 5)}>Show more of {num(changes.length)}</Button>}
        </div>
      )}
      {same > 0 && !waits && <p className="small muted">{words.same(same)}</p>}
      {left.length > 0 && (
        <details className="many-left small" open={left.length < 6}>
          <summary>{count(left.length)} left out</summary>
          <dl className="kv-list">{left.slice(0, 100).map(({ record, why }) => <div key={record.id}><dt className="mono break">{labelOf(record, zone.name)}</dt><dd>{why}</dd></div>)}</dl>
          {left.length > 100 && <p className="muted">and {num(left.length - 100)} more</p>}
        </details>
      )}
      {mixed.length > 0 && <div className="warn-box"><TriangleAlert size={16} /><div>{few(mixed.map((name) => shortName(name, zone.name)))} {mixed.length === 1 ? 'has' : 'have'} more than one address, and only some of them would be proxied. Cloudflare then treats all addresses of the name as proxied.</div></div>}
      {kind === 'proxied' && changes.length > 0 && <p className="small muted">Only websites work through the proxy. A name that is used for something else, such as SSH or a mail server, stops working.</p>}
      {!!who.data?.unread.length && changes.length > 0 && <div className="note-box"><Info size={15} /><span>Slopflare could not read the {who.data.unread.join(' and the ')} of this domain. If one of these records belongs to that, Cloudflare refuses the change.</span></div>}
      {parts > 1 && <div className="note-box"><Info size={15} /><span>Cloudflare takes {num(size)} records at once on this plan, so this goes in {parts} parts. If one of them fails, the parts before it stay changed.</span></div>}
      {changes.length > 0 && (kind === 'delete' || kind === 'replace') && (
        <div className="row between wrap">
          <span className="small muted">{kind === 'delete' ? 'This cannot be undone. What relies on these records stops working once caches expire.' : 'A copy lets you go back: import the file to get the old values again.'}</span>
          <Button onClick={() => saveCsv(zone, changes.map((c) => c.record))}><FileDown size={14} /> Save a copy first</Button>
        </div>
      )}
      {typing && <Field label="Type delete to confirm"><input value={typed} spellCheck={false} autoComplete="off" onChange={(e) => setTyped(e.target.value)} /></Field>}
      <FormError error={run.error} attempt={run.submittedAt} />
    </Dialog>
  );
}
