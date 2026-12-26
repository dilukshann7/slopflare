import { ListChecks, Plus, Send, Trash2, TriangleAlert } from 'lucide-react';
import { Fragment, useState, type ReactNode } from 'react';
import { useAccount } from '../lib/account';
import { call, enc, explain, get, getAll, useAction, useApi } from '../lib/api';
import { alsoBelow, dmarcToAdd, dnsProblems, inDays, presence, readDmarc, sendingName, unquote, WATCH_ONLY, withMissing, type DnsIssue, type DnsProblem, type NeededRecord } from '../lib/email';
import { ago, dash, dateTime, num } from '../lib/format';
import { go } from '../lib/route';
import { ascii } from '../lib/tunnel';
import type { DnsRecord } from '../lib/types';
import { ask, Async, Badge, Button, Card, Dialog, Empty, Field, FormError, IconButton, Segmented, Switch } from '../ui/kit';
import { DmarcAndSpf } from './email-dmarc';
import { NeededRecords, SendingFigures, TestEmail, useMailRecords, useZoneSending, Warning, type SendingDomain } from './email-parts';
import { Email } from './zone-email';
import { ReceivedMail } from './zone-email-received';
import type { PartProps } from './zone-parts';

const PARTS = [['routing', 'Routing'], ['received', 'Received mail'], ['sending', 'Sending'], ['dmarc', 'DMARC and SPF']] as [string, string][];

/** Everything about email of one domain: what it receives, what it sends, and the records that protect its name. */
export function EmailTab({ zone, part, onPart }: PartProps) {
  const current = PARTS.find(([id]) => id === part)?.[0] ?? 'routing';
  return (
    <>
      <Segmented label="Show" value={current} onChange={onPart} options={PARTS} />
      {current === 'received' ? <ReceivedMail zone={zone} /> : current === 'sending' ? <Sending zone={zone} /> : current === 'dmarc' ? <DmarcAndSpf zone={zone} /> : <Email zone={zone} />}
    </>
  );
}

type ZoneProp = Pick<PartProps, 'zone'>;
interface DnsStatus { status?: string; records?: NeededRecord[] | null; errors?: DnsIssue[] | null }

const DNS: Record<string, { badge: string; label: string; text: string }> = {
  ready: { badge: 'active', label: 'All there', text: 'All records are in your DNS and protected against changes.' },
  unconfigured: { badge: 'failed', label: 'Missing', text: 'Records are missing, so Cloudflare does not send for this domain.' },
  misconfigured: { badge: 'failed', label: 'Need attention', text: 'Some records are missing or not right, so messages may not arrive.' },
  unlocked: { badge: 'warning', label: 'Not protected', text: 'All records are there, but they can be changed by mistake. Adding them again protects them.' },
};
const stateOfDns = (status = '') => DNS[status] ?? { badge: 'unknown', label: status || 'Unknown', text: 'Cloudflare uses a state that this app does not know yet. Compare the records below with your DNS.' };

/** What the check found. Without a list, only one state says that nothing is missing. */
const issuesOf = (found?: DnsStatus) => found?.errors ?? (found?.status === 'unlocked' ? [] : undefined);

const pathOf = (zoneId: string, tag?: string) => `/zones/${zoneId}/email/sending/subdomains${tag ? `/${enc(tag)}` : ''}`;
const useRefresh = (zoneId: string) => [['email', zoneId, 'sending'], ['email-sending', useAccount().id, 'domains'], ['dns', zoneId]];
const useDnsStatus = (zoneId: string, tag: string) => useApi(['email', zoneId, 'sending', tag, 'dns'], () => get<DnsStatus>(`${pathOf(zoneId, tag)}/dns/status`));

/* ---------- The list ---------- */

function Sending({ zone }: ZoneProp) {
  const [dialog, setDialog] = useState<'add' | 'test' | null>(null);
  const [open, setOpen] = useState<string>();
  const query = useZoneSending(zone.id);
  const remove = useAction((d: SendingDomain) => call({ method: 'DELETE', path: pathOf(zone.id, d.tag) }), { success: 'Sending domain removed', refresh: useRefresh(zone.id), needs: 'Email Sending' });
  const shown = query.data?.find((d) => d.tag === open);
  const add = <Button kind="primary" onClick={() => setDialog('add')}><Plus size={15} /> Add sending domain</Button>;
  const askRemoval = async (d: SendingDomain) => {
    if (await ask({ title: `Remove the sending domain ${d.name}?`, body: <><p>Workers and apps can no longer send mail from {d.name}, and their attempts fail. Cloudflare also deletes the DNS records that it added.</p><p style={{ marginTop: 10 }}>The DMARC record stays in your DNS.</p></>, action: 'Remove sending domain', typeToConfirm: d.name })) remove.mutate(d);
  };
  return (
    <div className="stack">
      <Card title={<><h2>Sending domains</h2>{!!query.data?.length && <span className="count">{query.data.length}</span>}</>} actions={!!query.data?.length && <><Button onClick={() => setDialog('test')}><Send size={14} /> Send a test email</Button>{add}</>}>
        <Async query={query} needs="Email Sending Read">
          {(domains) => !domains.length ? <Empty title="This domain does not send mail yet" action={add}>Set it up to send receipts, sign-in codes and other messages from your Workers and apps. Cloudflare adds the DNS records that prove that the mail is yours.</Empty> : (
            <div className="table-wrap">
              <table>
                <thead><tr><th>Domain</th><th>DNS records</th><th>Spam reports, 7 days</th><th>Added</th><th><span className="sr">Actions</span></th></tr></thead>
                <tbody>
                  {domains.map((d) => (
                    <tr key={d.tag}>
                      <td className="break"><button className="link" onClick={() => setOpen(d.tag)}>{d.name}</button>{!d.enabled && <div className="small muted">Sending is off</div>}</td>
                      <td><DnsCell zoneId={zone.id} tag={d.tag} /></td>
                      <td><Complaints zoneId={zone.id} tag={d.tag} /></td>
                      <td className="muted" title={dateTime(d.created)}>{ago(d.created)}</td>
                      <td className="end">
                        <IconButton label={`Records and settings of ${d.name}`} onClick={() => setOpen(d.tag)}><ListChecks size={15} /></IconButton>
                        <IconButton label={`Remove ${d.name}`} danger disabled={remove.isPending} onClick={() => askRemoval(d)}><Trash2 size={14} /></IconButton>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Async>
      </Card>
      {!!query.data?.length && <SendingFigures zone={zone} />}
      {!!query.data && <p className="small muted part-foot">Limits, reputation and addresses that get no mail belong to the whole account. <button className="link go" onClick={() => go('email')}>Open Email sending</button></p>}
      {dialog === 'add' && <AddDomain zone={zone} existing={query.data ?? []} onClose={() => setDialog(null)} onAdded={(tag) => { setDialog(null); setOpen(tag); }} />}
      {dialog === 'test' && <TestEmail zone={zone} onClose={() => setDialog(null)} />}
      {shown && <DomainDialog zone={zone} domain={shown} onClose={() => setOpen(undefined)} />}
    </div>
  );
}

function DnsCell({ zoneId, tag }: { zoneId: string; tag: string }) {
  const { data, error } = useDnsStatus(zoneId, tag);
  if (!data) return <span className="faint" title={error?.message}>{error ? 'Could not check' : 'Checking'}</span>;
  const { badge, label } = stateOfDns(data.status);
  return <Badge status={badge} label={label} />;
}

/** Cloudflare counts for at most 7 days at a time. */
function Complaints({ zoneId, tag }: { zoneId: string; tag: string }) {
  const { data, error } = useApi(['email', zoneId, 'sending', tag, 'complaints'], async () => {
    const now = Date.now();
    return get<{ complaints?: number }>(`${pathOf(zoneId, tag)}/reputation/complaints`, { start_at: inDays(-7, now), end_at: inDays(0, now) });
  });
  return <span title={error ? error.message : 'Messages that their recipients reported as spam'}>{data ? num(data.complaints) : dash}</span>;
}

/* ---------- What adding records does ---------- */

/** Cloudflare leaves a DMARC record that is there already, so one that only watches has to come before the one that it would add. */
async function addWatching(zoneId: string, record: NeededRecord) {
  const path = `/zones/${zoneId}/dns_records`, name = ascii(record.name ?? '');
  try {
    const there = await getAll<DnsRecord>(path, { 'name.exact': name }, 100);
    if (presence(record, there) === 'missing') await call({ method: 'POST', path, body: { type: 'TXT', name, content: WATCH_ONLY, ttl: 1 } });
  } catch (error) {
    throw new Error(`Nothing was changed, because the DMARC record could not be added. ${explain(error, 'DNS')}`);
  }
}
const isDmarc = (r: NeededRecord) => /^"?v=DMARC1/i.test(r.content ?? '');
const onlyWatching = (records: NeededRecord[]) => records.map((r) => (isDmarc(r) ? { ...r, content: WATCH_ONLY } : r));
const isStrict = (record?: NeededRecord): record is NeededRecord => !!record && readDmarc(record.content ?? '').policy !== 'none';

/** The DMARC record that Cloudflare adds can stop the mail of other services, so one that only watches is offered instead. */
function StrictDmarc({ zone, record, lead, watch, busy, onWatch }: ZoneProp & { record: NeededRecord; lead: ReactNode; watch: boolean; busy: boolean; onWatch: (on: boolean) => void }) {
  const name = ascii(record.name ?? '').replace(/^_dmarc\./, ''), policy = readDmarc(record.content ?? '').policy ?? 'reject', below = alsoBelow(record, zone.name);
  return (
    <Warning title={`Mail that other services send as ${name} may no longer arrive`}>
      <p>{lead} Cloudflare adds one with p={policy}. Other mail servers then {policy === 'reject' ? 'refuse' : 'move to spam'} messages from @{name} that do not pass the check, for example from a newsletter service, a shop or your mail provider.{below && ` ${below}`}</p>
      <label className="check"><input type="checkbox" checked={watch} disabled={busy} onChange={(e) => onWatch(e.target.checked)} /> Other services send with this name{below && ' or a name below it'} too: add the DMARC record with p=none, which loses no mail</label>
    </Warning>
  );
}

/** What Cloudflare found in the DNS that is in the way, with the records in question. */
function DnsProblems({ zone, list }: ZoneProp & { list: DnsProblem[] }) {
  return !!list.length && (
    <Warning title={list.some((p) => p.byHand) ? 'You have to correct this yourself' : 'Look at this too'}>
      {list.map((p) => <Fragment key={p.code}><p>{p.text}</p>{p.records.map((r, i) => <p key={i} className="mono small break">{r.type} {r.name} {unquote(r.content ?? '')}</p>)}</Fragment>)}
      {list.some((p) => p.code !== 'sending_subdomain.conflict') && <p><button type="button" className="link go" onClick={() => go('zones', zone.id, 'dns')}>Open DNS</button></p>}
    </Warning>
  );
}

/* ---------- Adding ---------- */

function AddDomain({ zone, existing, onClose, onAdded }: ZoneProp & { existing: SendingDomain[]; onClose: () => void; onAdded: (tag: string) => void }) {
  const [text, setText] = useState('mail');
  const [attempt, setAttempt] = useState(0);
  const [problem, setProblem] = useState('');
  const [needed, setNeeded] = useState<{ name: string; records: NeededRecord[]; errors: DnsIssue[] }>();
  const [watch, setWatch] = useState(false);
  const dns = useMailRecords(zone.id);
  const name = sendingName(text, zone.name);
  const preview = useAction(async () => {
    const { result } = await call<Omit<DnsStatus, 'status'>>({ method: 'POST', path: `${pathOf(zone.id)}/preview`, body: { name } });
    const errors = result?.errors ?? [];
    setNeeded({ name, records: withMissing(result?.records ?? [], errors), errors });
  }, { needs: 'Email Sending', inline: true });
  const dmarc = needed && dmarcToAdd(needed.name, needed.records, dns.data ?? [], needed.errors);
  const create = useAction(async () => {
    if (isStrict(dmarc) && watch) await addWatching(zone.id, dmarc);
    const { result } = await call<SendingDomain>({ method: 'POST', path: pathOf(zone.id), body: { name: needed!.name } });
    onAdded(result?.tag ?? '');
  }, { success: 'Sending domain added', refresh: useRefresh(zone.id), needs: 'Email Sending', inline: true });
  const look = () => {
    setAttempt(attempt + 1);
    const known = existing.find((d) => ascii(d.name) === name);
    const wrong = !/^([a-z0-9_]([a-z0-9_-]*[a-z0-9_])?\.)+[a-z0-9-]+$/.test(name) ? 'This is not a valid name. Use letters, digits and hyphens, such as mail or news.shop.' : known?.enabled ? `${known.name} sends already.` : '';
    setProblem(wrong);
    if (!wrong) preview.mutate();
  };
  return (
    <Dialog
      wide={!!needed} title={needed ? `Add ${needed.name} for sending` : 'Add sending domain'} stay={create.isPending} onClose={() => { if (!create.isPending) onClose(); }}
      onSubmit={() => { if (preview.isPending || create.isPending) return; if (needed) create.mutate(); else look(); }}
      footer={needed
        ? <><Button className="left" disabled={create.isPending} onClick={() => setNeeded(undefined)}>Back</Button><Button disabled={create.isPending} onClick={onClose}>Cancel</Button><Button type="submit" kind="primary" busy={create.isPending} disabled={dns.isPending}>Add records and turn on sending</Button></>
        : <><Button onClick={onClose}>Cancel</Button><Button type="submit" kind="primary" busy={preview.isPending}>Show the records</Button></>}
    >
      {needed ? (
        <>
          <p className="muted">Cloudflare adds these records to your DNS. They prove that mail from {needed.name} is yours and bring back messages that could not be delivered.</p>
          <DnsProblems zone={zone} list={dnsProblems(needed.errors)} />
          {isStrict(dmarc) && <StrictDmarc zone={zone} record={dmarc} lead={dns.data ? 'There is no DMARC record yet, so' : 'If there is no DMARC record yet,'} watch={watch} busy={create.isPending} onWatch={setWatch} />}
          <NeededRecords adding records={isStrict(dmarc) && watch ? onlyWatching(needed.records) : needed.records} have={dns.data} />
          {dns.error && !dns.data && <p className="small muted">The app could not compare these with your DNS. {dns.error.message}</p>}
          <FormError error={create.error} />
        </>
      ) : (
        <>
          <p className="muted">Messages come from an address at this domain, such as hello@{name}. Use a name of its own for automatic mail, so that problems with it do not hurt your normal mail.</p>
          <Field label="Name" hint={`Sends as ${name}. Leave it empty to use ${zone.name} itself.`}><input className="mono" value={text} placeholder="mail" spellCheck={false} autoComplete="off" onChange={(e) => setText(e.target.value)} /></Field>
          <FormError error={problem || preview.error} attempt={attempt} />
        </>
      )}
    </Dialog>
  );
}

/* ---------- Records and settings ---------- */

type Setting = 'preview_enabled' | 'drop_suppressed_recipients';

export function DomainDialog({ zone, domain, onClose }: ZoneProp & { domain: SendingDomain; onClose: () => void }) {
  const path = pathOf(zone.id, domain.tag);
  const status = useDnsStatus(zone.id, domain.tag);
  const needed = useApi(['email', zone.id, 'sending', domain.tag, 'records'], async () => (await get<NeededRecord[] | null>(`${path}/dns`)) ?? []);
  const dns = useMailRecords(zone.id);
  const refresh = useRefresh(zone.id);
  const [watch, setWatch] = useState(false);
  const adds = (found?: DnsIssue[]) => dmarcToAdd(domain.name, needed.data ?? [], dns.data, found);
  const issues = issuesOf(status.data), problems = dnsProblems(issues), dmarc = adds(issues);
  const fix = useAction(async () => {
    // The records may have changed since the window was opened.
    const again = await status.refetch();
    if (again.error) throw again.error;
    if (!isStrict(dmarc) && isStrict(adds(issuesOf(again.data)))) throw new Error('The DMARC record is gone meanwhile, so nothing was added. Read the warning above before you add the records.');
    if (isStrict(dmarc) && watch) await addWatching(zone.id, dmarc);
    return call({ method: 'POST', path: `${path}/dns` });
  }, { success: 'DNS records added', refresh, needs: 'Email Sending', inline: true });
  const change = useAction(({ key, on }: { key: Setting; on: boolean }) => call({ method: 'PATCH', path, body: { [key]: on } }), { success: ({ key, on }) => (key === 'preview_enabled' ? (on ? 'Cloudflare keeps a copy of new messages' : 'Cloudflare keeps no copy of new messages') : on ? 'Suppressed addresses are left out' : 'Messages to suppressed addresses fail'), refresh, needs: 'Email Sending' });
  const value = (key: Setting) => (change.isPending && change.variables.key === key ? change.variables.on : domain[key] === true);
  const state = status.data && stateOfDns(status.data.status), ready = status.data?.status === 'ready';
  const canFix = !!status.data && !ready && !problems.some((p) => p.byHand);
  const missing = needed.data && dns.data ? needed.data.filter((r) => presence(r, dns.data!) !== 'there').length : 0;
  return (
    <Dialog wide title={domain.name} stay={fix.isPending} onClose={() => { if (!fix.isPending) onClose(); }} footer={<>{canFix && <Button className="left" busy={fix.isPending} disabled={needed.isPending || dns.isPending} onClick={() => fix.mutate()}>Add the missing records</Button>}<Button kind="primary" disabled={fix.isPending} onClick={onClose}>Close</Button></>}>
      <section className="stack tight">
        <div className="row wrap"><h3 className="em-title">DNS records</h3>{state && <Badge status={state.badge} label={state.label} />}</div>
        {state && <p className="muted">{state.text}</p>}
        {ready && missing > 0 && <p className="muted small">A record that was added just now can take a few minutes to show up here.</p>}
        <DnsProblems zone={zone} list={problems} />
        {canFix && !needed.isPending && !dns.isPending && isStrict(dmarc) && <StrictDmarc zone={zone} record={dmarc} lead={dns.data || issues ? 'There is no DMARC record. If you add the missing records,' : 'If there is no DMARC record and you add the missing records,'} watch={watch} busy={fix.isPending} onWatch={setWatch} />}
        <Async query={needed} rows={4} bare needs="Email Sending Read">{(records) => { const all = withMissing(records, issues); return <NeededRecords records={isStrict(dmarc) && watch ? onlyWatching(all) : all} have={dns.data} />; }}</Async>
        {dns.error && !dns.data && <p className="small muted">The app could not compare these with your DNS. {dns.error.message}</p>}
        <FormError error={fix.error && (/2008|MX/.test(fix.error.message) ? `${fix.error.message} Another mail server uses the same name. Delete its MX records in DNS first.` : fix.error)} />
      </section>
      <section className="em-settings">
        <h3 className="em-title">Settings</h3>
        <div className="setting">
          <div className="grow"><h3>Leave out suppressed addresses</h3><p>If one person in a message is on the list of suppressions, the others still get it. While this is off, the whole message fails.</p></div>
          <Switch label="Leave out suppressed addresses" checked={value('drop_suppressed_recipients')} disabled={change.isPending} onChange={(on) => change.mutate({ key: 'drop_suppressed_recipients', on })} />
        </div>
        <div className="setting">
          <div className="grow"><h3>Keep a copy of sent messages</h3><p>For about seven days, you can look at a message with its ID. Turn this off if messages contain codes or private details.</p></div>
          <Switch label="Keep a copy of sent messages" checked={value('preview_enabled')} disabled={change.isPending} onChange={(on) => change.mutate({ key: 'preview_enabled', on })} />
        </div>
      </section>
      {!domain.enabled && <div className="warn-box"><TriangleAlert size={16} /><div><strong>Sending is off for this domain</strong><p>Add the domain again under the same name to turn it on.</p></div></div>}
    </Dialog>
  );
}
