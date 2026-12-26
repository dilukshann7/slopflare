import { ArrowRight, TriangleAlert } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { useAccount, useZones } from '../lib/account';
import { call, CfError, get, getAll, graphql, useAction, useApi } from '../lib/api';
import { canSendFrom, chunks, isAddress, lastDays, outcome, presence, sendProblem, sentByDay, type CountRow, type Limits, type NeededRecord, type SendResult } from '../lib/email';
import { dash, num } from '../lib/format';
import { go } from '../lib/route';
import type { DnsRecord, Zone } from '../lib/types';
import { LineChart } from '../ui/chart';
import { Figures, Tile, useRange } from '../ui/figures';
import { Async, Badge, Button, CopyButton, Dialog, Field, FormError, Segmented } from '../ui/kit';
import './zone.css';
import './email.css';

export interface SendingDomain {
  tag: string;
  name: string;
  enabled: boolean;
  created?: string;
  preview_enabled?: boolean;
  drop_suppressed_recipients?: boolean;
}

/** Every domain is asked for its own list, so a large account shows only the first ones. */
const ZONES = 50;

/** What is missing in the list of the whole account, in words. */
export const notAsked = ({ more, unread }: { more?: boolean; unread?: number } = {}) => [more && `Only the first ${ZONES} domains of the account were checked.`, !!unread && `${num(unread)} could not be read, for example because your API token does not cover them.`].filter(Boolean).join(' ');

/** The sending domains of one domain. */
export const useZoneSending = (zoneId?: string) => useApi(['email', zoneId, 'sending', 'list'], async () => (await get<SendingDomain[] | null>(`/zones/${zoneId}/email/sending/subdomains`)) ?? [], { enabled: !!zoneId });

/** The sending domains of all active domains of the account. */
export function useSendingDomains(enabled = true) {
  const account = useAccount();
  const zones = useZones();
  const active = zones.data?.filter((z) => z.status === 'active');
  const query = useApi(['email-sending', account.id, 'domains', active?.map((z) => z.id).join()], async () => {
    const domains: (SendingDomain & { zone: Zone })[] = [], errors: Error[] = [], asked = active!.slice(0, ZONES);
    for (const some of chunks(asked, 5)) {
      const lists = await Promise.all(some.map((zone) => get<SendingDomain[] | null>(`/zones/${zone.id}/email/sending/subdomains`).then((list) => (list ?? []).map((d) => ({ ...d, zone })), (e: Error) => { errors.push(e); return []; })));
      domains.push(...lists.flat());
    }
    if (errors.length && errors.length === asked.length) throw errors[0];
    return { domains, unread: errors.length, more: active!.length > ZONES };
  }, { enabled: enabled && !!active });
  return zones.error && !zones.data ? { ...query, data: undefined, error: zones.error, refetch: zones.refetch as () => unknown } : query;
}

export const useLimits = () => {
  const account = useAccount();
  return useApi(['email-sending', account.id, 'limits'], () => get<Limits>(`/accounts/${account.id}/email/sending/limits`));
};

export function Warning({ title, children }: { title: string; children?: ReactNode }) {
  return <div className="warn-box em-warning"><TriangleAlert size={16} /><div className="grow"><strong>{title}</strong>{children}</div></div>;
}

/* ---------- DNS records ---------- */

const PRESENCE = { there: ['active', 'In your DNS'], missing: ['failed', 'Missing'], different: ['warning', 'Different value'], several: ['warning', 'More than one'] } as const;

/** The records of a domain that matter for mail. */
export const useMailRecords = (zoneId: string) => useApi(['dns', zoneId, 'mail'], async () => (await Promise.all(['TXT', 'MX', 'CNAME'].map((type) => getAll<DnsRecord>(`/zones/${zoneId}/dns_records`, { type }, 100)))).flat());

/** Records that Cloudflare asks for. With `have`, each says whether it is in the DNS of the domain. `adding`: what is missing is about to be added. */
export function NeededRecords({ records, have, adding }: { records: NeededRecord[]; have?: DnsRecord[]; adding?: boolean }) {
  return (
    <div className="inset flush">
      <div className="table-wrap">
        <table className="plain em-records">
          <thead><tr><th>Type</th><th>Name</th><th>Value</th>{have && <th>State</th>}</tr></thead>
          <tbody>
            {records.map((r, i) => {
              const state = presence(r, have ?? []);
              const [badge, label] = adding && state === 'missing' ? ['off', 'New'] : PRESENCE[state];
              return (
                <tr key={i}>
                  <td><span className="tag">{r.type}</span></td>
                  <td className="mono break">{r.name}</td>
                  <td className="mono break"><span className="em-long" title={r.content}>{r.type === 'MX' && r.priority !== undefined && <span className="faint">{r.priority} </span>}{r.content}</span></td>
                  {have && <td><Badge status={badge} label={label} /></td>}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/* ---------- Figures ---------- */

const DATES = 'filter: { date_geq: $since, date_leq: $until }';

/** Messages of the account or of one domain, by what happened to them. */
export function SendingFigures({ zone }: { zone?: Zone }) {
  const account = useAccount();
  const [range, setRange] = useRange('email', '7d'), span = range === '30d' ? '30' : '7';
  const id = zone?.id ?? account.id, days = lastDays(Number(span));
  const from = zone ? 'zones(filter: { zoneTag: $id })' : 'accounts(filter: { accountTag: $id })';
  const variables = { id, since: days[0], until: days.at(-1) };
  const load = async <T,>(name: string, fields: string) => {
    const data = await graphql<{ viewer: { zones?: { rows: T[] }[]; accounts?: { rows: T[] }[] } }>(`query ${name}($id: string!, $since: Date!, $until: Date!) { viewer { ${from} { ${fields} } } }`, variables);
    return (data.viewer.zones ?? data.viewer.accounts)?.[0]?.rows ?? [];
  };
  const key = ['email-sending', account.id, 'figures', id, days[0], days.at(-1)];
  const sent = useApi([...key, 'sent'], () => load<CountRow>('EmailSendingCounts', `rows: emailSendingAdaptiveGroups(limit: 1000, ${DATES}) { count dimensions { date status } }`), { keep: true });
  const reports = useApi([...key, 'reports'], async () => (await load<{ count: number }>('EmailSendingReports', `rows: emailComplaintsAdaptiveGroups(limit: 1000, ${DATES}) { count dimensions { date } }`)).reduce((n, r) => n + r.count, 0), { keep: true });
  return (
    <Figures query={sent} what="how many messages were sent" needs={zone ? 'Analytics Read' : 'Account Analytics Read'}>
      {(rows) => {
        const { delivered, failed, spam, totals } = sentByDay(rows, days);
        const all = totals.delivered + totals.failed + totals.spam + totals.other;
        const share = (n: number) => (all ? `${num((n / all) * 100)}% of all messages` : undefined);
        return (
          <div className="stack">
            <div className="row between wrap">
              <h2 className="part-title">Messages in the last {span} days</h2>
              <Segmented label="Time" value={span} onChange={(days) => setRange(`${days}d`)} options={[['7', '7 days'], ['30', '30 days']]} />
            </div>
            <div className="tiles">
              <Tile label="Delivered" value={num(totals.delivered)} note={share(totals.delivered)} />
              <Tile label="Not delivered" value={num(totals.failed)} note={share(totals.failed)} />
              <Tile label="Stopped as spam" value={num(totals.spam)} note={share(totals.spam)} />
              <Tile label="Reported as spam" value={reports.data === undefined ? dash : num(reports.data)} note="By people who got them" />
            </div>
            {all > 0 && <LineChart title="Messages per day" labels={days.map((d) => new Date(`${d}T12:00:00`).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }))} series={[{ name: 'Delivered', values: delivered }, { name: 'Not delivered or stopped', values: failed.map((n, i) => n + spam[i]) }]} />}
          </div>
        );
      }}
    </Figures>
  );
}

/* ---------- Test email ---------- */

export function TestEmail({ zone, onClose }: { /** Offers only the domains below this one. */ zone?: Zone; onClose: () => void }) {
  const account = useAccount();
  // The list of the account holds only the first domains, and this one may not be among them.
  const own = useZoneSending(zone?.id), all = useSendingDomains(!zone);
  const limits = useLimits();
  const onlyConfirmed = limits.data?.recipient_mode === 'verified_only';
  const inboxes = useApi(['email-addresses', account.id], () => getAll<{ email: string; verified?: string | null }>(`/accounts/${account.id}/email/routing/addresses`), { enabled: onlyConfirmed });
  const [form, setForm] = useState({ name: 'test', domain: '', to: '', subject: 'Test from Slopflare', text: 'This is a test. If you can read it, sending works.' });
  const [attempt, setAttempt] = useState(0);
  const [problem, setProblem] = useState('');
  const [result, setResult] = useState<{ to: string; answer: SendResult }>();
  const domains = canSendFrom((zone ? own.data : all.data?.domains) ?? []), gaps = zone ? '' : notAsked(all.data);
  const domain = form.domain || domains[0] || '';
  const confirmed = inboxes.data?.filter((a) => a.verified).map((a) => a.email) ?? [];
  const to = (onlyConfirmed && !inboxes.error ? form.to || confirmed[0] || '' : form.to).trim();
  const from = `${form.name.trim()}@${domain}`;
  const set = (change: Partial<typeof form>) => setForm({ ...form, ...change });

  const send = useAction(async () => {
    try {
      const { result: answer } = await call<SendResult>({ method: 'POST', path: `/accounts/${account.id}/email/sending/send`, body: { from, to, subject: form.subject.trim(), text: form.text } });
      setResult({ to, answer: answer ?? {} });
    } catch (error) {
      if (!(error instanceof CfError)) throw error;
      const text = error.status === 0 || error.status >= 500 ? `It is not clear whether the message was sent. Look at “Messages” before you send it again. ${error.message}` : sendProblem(error.errors);
      throw text ? new Error(text) : error;
    }
  }, { refresh: [['email-sending', account.id]], needs: 'Email Sending', inline: true });
  const submit = () => {
    setAttempt(attempt + 1);
    const wrong = !isAddress(from) ? 'Enter the first part of the sender, such as test.' : !isAddress(to) ? 'Enter a complete address for the recipient, such as mia@example.net.' : !form.subject.trim() ? 'Enter a subject.' : !form.text.trim() ? 'Enter a message.' : '';
    setProblem(wrong);
    if (!wrong) send.mutate();
  };

  if (result) {
    const { good, text } = outcome(result.answer, result.to), id = result.answer.message_id;
    return (
      <Dialog title={good ? 'Test email sent' : 'Nobody got the test email'} onClose={onClose} footer={<>{id && <Button className="left" onClick={() => { onClose(); go('email', 'messages', id); }}>Show what happened</Button>}<Button kind="primary" onClick={onClose}>Close</Button></>}>
        <p className="break">{text}</p>
        {id && <div className="copy-row"><span>Message ID</span><code className="mono break grow">{id}</code><CopyButton text={id} label="Copy message ID" /></div>}
        <p className="small muted">It can take a few minutes until the message is shown under “Messages”.</p>
      </Dialog>
    );
  }
  const ready = !!domains.length && !limits.isPending;
  return (
    <Dialog title="Send a test email" stay={send.isPending} onClose={() => { if (!send.isPending) onClose(); }} onSubmit={() => ready && !send.isPending && submit()} footer={<><Button disabled={send.isPending} onClick={onClose}>Cancel</Button><Button type="submit" kind="primary" busy={send.isPending} disabled={!ready}>Send test email</Button></>}>
      <Async<unknown> query={zone ? own : all} rows={3} bare needs="Email Sending Read">
        {() => !domains.length ? (
          <div className="stack tight">
            <p>{zone ? `${zone.name} has no sending domain yet.` : gaps ? 'No sending domain was found.' : 'No domain of this account can send yet.'} Add one under a domain, in the tab “Email”, part “Sending”.</p>
            {gaps && <p className="small muted">{gaps} You can also send a test email from the page of a domain.</p>}
            {!zone && <div><Button onClick={() => { onClose(); go('zones'); }}>Open domains <ArrowRight size={14} /></Button></div>}
          </div>
        ) : (
          <div className="stack tight em-form">
            <div className="note-box">This sends a real email right away. It counts toward your sending limit, and on a paid plan toward the messages that you pay for.</div>
            <div className="em-sender">
              <Field label="From"><input className="mono" value={form.name} spellCheck={false} autoComplete="off" onChange={(e) => set({ name: e.target.value })} /></Field>
              <Field label="At this sending domain"><select value={domain} onChange={(e) => set({ domain: e.target.value })}>{domains.map((d) => <option key={d} value={d}>@{d}</option>)}</select></Field>
            </div>
            {gaps && <p className="small muted">{gaps} Open the tab “Email” of a domain to send from one that is not in the list.</p>}
            {onlyConfirmed && !inboxes.error ? (
              <Field label="To" hint={confirmed.length || inboxes.isPending ? 'Your plan sends only to your own confirmed inboxes.' : 'Your plan sends only to your own confirmed inboxes, and there is none yet. Add one under Email, Routing of a domain.'}>
                <select value={to} disabled={!confirmed.length} onChange={(e) => set({ to: e.target.value })}>{confirmed.length ? confirmed.map((a) => <option key={a}>{a}</option>) : <option value="">{inboxes.isPending ? 'Loading' : 'No confirmed inbox'}</option>}</select>
              </Field>
            ) : (
              <Field label="To" hint={onlyConfirmed ? 'Your plan sends only to your own confirmed inboxes.' : 'Use an address of your own. Mail to an address that does not work hurts your reputation.'}><input type="email" value={form.to} placeholder="you@example.net" spellCheck={false} onChange={(e) => set({ to: e.target.value })} /></Field>
            )}
            <Field label="Subject"><input value={form.subject} maxLength={200} onChange={(e) => set({ subject: e.target.value })} /></Field>
            <Field label="Message"><textarea rows={4} value={form.text} onChange={(e) => set({ text: e.target.value })} /></Field>
            <FormError error={problem || send.error} attempt={attempt} />
          </div>
        )}
      </Async>
    </Dialog>
  );
}
