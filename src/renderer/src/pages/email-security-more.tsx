import { useInfiniteQuery } from '@tanstack/react-query';
import { MailX, Route, Save, ShieldAlert } from 'lucide-react';
import { useState } from 'react';
import { EMAIL_SECURITY as NEEDS } from '../data/email-security';
import { useAccount } from '../lib/account';
import { bridge, call, get, getAll, useAction, useApi, type CfError } from '../lib/api';
import { deliveryOf, isDangerous, monthName, monthsOf, reportBody, reportProblem, REPORTED, resultOf, verdictOf, weakness, type Group, type MailDomain, type Message, type Submission, type Verdict } from '../lib/email-security';
import { ago, dash, dateTime, num, visible } from '../lib/format';
import { go } from '../lib/route';
import { Figures } from '../ui/figures';
import { ask, Async, Badge, Button, Card, Empty, FormError, Segmented } from '../ui/kit';
import { Choices } from '../ui/steps';
import { toast } from '../ui/toast';
import { Trend, Trends } from '../ui/trend';
import { EditDialog, More } from './media-parts';
import { Remarks } from './stores';
import './security.css';
import './trust.css';

const base = (account: string) => `/accounts/${account}/email-security`;

/* ---------- Overview ---------- */

const ATTACKS: [Group, string][] = [['malicious', 'Malicious'], ['suspicious', 'Suspicious'], ['spoof', 'Spoof']], UNWANTED: [Group, string][] = [['spam', 'Spam'], ['bulk', 'Bulk']];

export function MailOverview() {
  const account = useAccount();
  const report = useApi(['email-security', account.id, 'months'], async () => monthsOf((await get<{ by_month?: Parameters<typeof monthsOf>[0] } | null>(`${base(account.id)}/analytics/monthly_report`))?.by_month));
  return (
    <div className="stack">
      <Figures query={report} what="how much mail was held back" needs={NEEDS}>
        {(months) => {
          const points = months.map((m) => monthName(m.month)), of = (groups: [Group, string][]) => groups.map(([id, name]) => ({ name, values: months.map((m) => m.counts[id]) })), now = (groups: [Group, string][]) => groups.reduce((n, [id]) => n + months.at(-1)!.counts[id], 0), year = (groups: [Group, string][]) => groups.reduce((n, [id]) => n + months.reduce((s, m) => s + m.counts[id], 0), 0);
          return (
            <>
              <Trends>
                <Trend title="Attacks" icon={ShieldAlert} value={num(now(ATTACKS))} note={`So far this month. ${num(year(ATTACKS))} in twelve months`} bars points={points} lines={of(ATTACKS)} />
                <Trend title="Unwanted mail" icon={MailX} value={num(now(UNWANTED))} note={`So far this month. ${num(year(UNWANTED))} in twelve months`} bars points={points} lines={of(UNWANTED)} />
              </Trends>
              <div className="row wrap between"><Remarks>Each point is one month. Cloudflare counts messages by the verdict that they got.</Remarks><button type="button" className="link go" onClick={() => go('email-security', 'messages')}>Look at the messages</button></div>
            </>
          );
        }}
      </Figures>
      <Protected />
    </div>
  );
}

const STATUS: Record<string, [status: string, label: string]> = { ACTIVE: ['active', 'Protected'], PENDING: ['pending', 'Not ready yet'], FAILED: ['failed', 'Failed'], TIMEOUT: ['failed', 'Took too long'] };

function Protected() {
  const account = useAccount(), query = useApi(['email-security', account.id, 'all-domains'], () => getAll<MailDomain>(`${base(account.id)}/settings/domains`, {}, 100));
  return (
    <Card title={<><h2>Domains</h2>{!!query.data?.length && <span className="count">{num(query.data.length)}</span>}</>}>
      <Async query={query} rows={3} needs={NEEDS}>
        {(list) => (
          <div className="table-wrap">
            <table>
              <thead><tr><th>Domain</th><th>State</th><th>Proof of the sender</th><th>How mail gets there</th><th>Mailboxes</th><th className="num">Tested messages</th></tr></thead>
              <tbody>{list.map((d) => {
                const [status, label] = STATUS[d.status ?? ''] ?? ['unknown', 'Not known'], weak = weakness(d);
                return <tr key={d.id}><td className="mono">{d.domain}</td><td><Badge status={status} label={label} /></td><td>{weak.length ? <span title="Others can write in the name of this domain more easily">{weak.join(', ')}</span> : d.spf_status ? 'SPF and DMARC are set up' : dash}</td><td className="muted">{deliveryOf(d) || dash}</td><td>{d.inbox_provider || dash}</td><td className="num">{num(d.emails_processed?.total_emails_processed)}</td></tr>;
              })}</tbody>
            </table>
          </div>
        )}
      </Async>
    </Card>
  );
}

/* ---------- Reported messages ---------- */

const PER = 50;

export function Reported() {
  const account = useAccount(), [who, setWho] = useState<'' | 'USER' | 'TEAM'>(''), [state, setState] = useState(''), [days, setDays] = useState<'30' | '90'>('30');
  const query = useInfiniteQuery<{ rows: Submission[]; total?: number }, CfError, { rows: Submission[]; total?: number }[], unknown[], number>({
    queryKey: ['email-submissions', account.id, who, state, days],
    queryFn: async ({ pageParam }) => {
      const res = await call<Submission[] | null>({ path: `${base(account.id)}/submissions`, query: { start: new Date(Date.now() - Number(days) * 86_400_000).toISOString(), type: who || undefined, status: state || undefined, order: 'requested_at', direction: 'desc', page: pageParam, per_page: PER } });
      return { rows: res.result ?? [], total: res.resultInfo?.total_count };
    },
    initialPageParam: 1, getNextPageParam: (last, all) => (last.rows.length < PER ? undefined : all.length + 1), select: (d) => d.pages,
    // Subjects of other people's mail do not stay in memory after the page is closed.
    gcTime: 0,
  });
  const rows = query.data?.flatMap((p) => p.rows) ?? [], name = (v?: string | null) => (v === 'NONE' ? 'Clean' : v ? verdictOf({ final_disposition: v })[0] : dash);
  return (
    <>
      <div className="row wrap trust-search">
        <Segmented<'30' | '90'> label="Time range" value={days} onChange={setDays} options={[['30', '30 days'], ['90', '90 days']]} />
        <select aria-label="Who reported it" value={who} onChange={(e) => setWho(e.target.value as typeof who)}><option value="">By anybody</option><option value="USER">By people who got it</option><option value="TEAM">By your security team</option></select>
        <select aria-label="Looked at by your team" value={state} onChange={(e) => setState(e.target.value)}><option value="">In any state</option><option value="unreviewed">Your team has not looked at it</option><option value="reviewed">Your team looked at it</option><option value="escalated">Your team sent it to Cloudflare</option></select>
      </div>
      <Card title={<><h2>Reported messages</h2>{rows.length > 0 && <span className="count">{num(query.data?.[0]?.total ?? rows.length)}</span>}</>}>
        <Async query={query} rows={6} needs={NEEDS}>
          {() => !rows.length ? <Empty title={who || state ? 'Nothing fits these filters' : 'Nobody reported a message in this time'}>People report mail with a button in their mail program, and your team does it here or in Cloudflare. Each report helps Cloudflare to judge better.</Empty> : (
            <>
              <div className="table-wrap">
                <table>
                  <thead><tr><th>Message</th><th>Reported by</th><th>Verdict</th><th>Should be</th><th>Result</th><th>When</th></tr></thead>
                  <tbody>{rows.map((s) => (
                    <tr key={s.submission_id}>
                      <td><div className="cell" title={visible(s.subject ?? '')}>{visible(s.subject || 'No subject')}</div></td>
                      <td><div className="cell">{s.requested_by || dash}</div><div className="small faint">{s.type === 'Team' ? 'Your team' : s.type === 'User' ? (s.escalated_by ? `Somebody who got it, sent on by ${s.escalated_by}` : 'Somebody who got it') : ''}</div></td>
                      <td>{name(s.original_disposition)}</td><td>{name(s.requested_disposition)}</td><td>{resultOf(s)}</td>
                      <td className="muted ls-when" title={dateTime(s.requested_at)}>{ago(s.requested_at)}</td>
                    </tr>
                  ))}</tbody>
                </table>
              </div>
              {(query.hasNextPage || (query.data?.length ?? 0) > 1) && <More query={query} shown={rows.length} total={query.data?.[0]?.total} what="reports" />}
            </>
          )}
        </Async>
      </Card>
    </>
  );
}

/* ---------- Parts of one message ---------- */

export function ReportDialog({ message: m, refresh, onClose }: { message: Message; refresh: string[][]; onClose: () => void }) {
  const account = useAccount(), now = m.final_disposition?.replace('-BEC', ''), options = REPORTED.filter(([id]) => id !== now), [verdict, setVerdict] = useState<Verdict>(options[0][0]);
  return (
    <EditDialog<object>
      wide title="Report a wrong verdict" action="Report to Cloudflare" success="Reported to Cloudflare" needs={NEEDS} refresh={[...refresh, ['email-submissions', account.id]]} onClose={onClose} problem={() => null} body={() => reportBody(m, verdict)}
      save={async (body) => {
        const { result } = await call<{ results?: { accepted?: boolean; error?: string | null }[] }>({ method: 'POST', path: `${base(account.id)}/submissions`, body });
        const problem = reportProblem(result);
        if (problem) throw new Error(problem);
      }}
    >
      <p className="muted">Cloudflare looks at this message again, and learns from it for others. The message itself stays where it is. {m.is_quarantined ? 'To let it through, use “Release”.' : 'To take it out of a mailbox, use “Move”.'}</p>
      <Choices label={`Cloudflare says: ${verdictOf(m)[0].toLowerCase()}. What is it?`} value={verdict} onChange={setVerdict} options={options} />
    </EditDialog>
  );
}

interface Trace { inbound?: { lines?: TraceLine[] | null; pending?: boolean } | null; outbound?: { lines?: TraceLine[] | null; pending?: boolean } | null }
interface TraceLine { lineno?: number; logged_at?: string; message?: string }

/** The way that the message took, and the message as a file. Both only when somebody asks for them. */
export function Original({ message: m, path }: { message: Message; path: string }) {
  const [trace, setTrace] = useState<Trace | null>(null);
  // Nothing is returned, because a mutation keeps its result for a while.
  const look = useAction(async () => { setTrace((await get<Trace | null>(`${path}/trace`)) ?? {}); }, { needs: NEEDS, inline: true });
  const save = useAction(async () => {
    const raw = (await get<{ raw?: string } | null>(`${path}/raw`))?.raw;
    if (!raw) throw new Error('Cloudflare no longer has the original of this message.');
    const res = await bridge.saveText(raw, 'message.eml');
    if (res?.ok) toast.ok(`Saved to ${res.path}`);
    else if (res) throw new Error(res.error ?? 'Could not save the file');
  }, { needs: NEEDS, inline: true });
  const part = (title: string, side: Trace['inbound']) => <div><h3 className="trust-head">{title}</h3>{side?.lines?.length ? <ul className="trust-list">{side.lines.map((l, i) => <li key={i}><span className="muted">{dateTime(l.logged_at)}</span> <span className="mono">{visible(l.message ?? '')}</span></li>)}</ul> : <p className="small muted">{side?.pending ? 'Cloudflare has not passed it on.' : 'Nothing is known.'}</p>}</div>;
  return (
    <div className="stack tight">
      <div className="row wrap">
        {!trace && <Button busy={look.isPending} onClick={() => look.mutate()}>{!look.isPending && <Route size={14} />} Show its way</Button>}
        <Button busy={save.isPending} onClick={async () => { if (await ask({ title: 'Save the original message?', body: `${isDangerous(m) ? 'It can contain harmful links and attachments, and mail programs open such a file with a double click. ' : ''}It is the mail of somebody else, so keep the file only as long as you need it.`, action: 'Save message', safe: !isDangerous(m) })) save.mutate(); }}>{!save.isPending && <Save size={14} />} Save the original</Button>
      </div>
      <FormError error={look.error ?? save.error} attempt={look.submittedAt + save.submittedAt} />
      {trace && <>{part('How it came to Cloudflare', trace.inbound)}{part('How it went on', trace.outbound)}</>}
    </div>
  );
}
