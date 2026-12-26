import { useInfiniteQuery } from '@tanstack/react-query';
import { ArrowUpRight, Eye, EyeOff, Flag, FolderInput, Search, SendHorizontal } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { EMAIL_SECURITY as NEEDS } from '../data/email-security';
import { SECTIONS } from '../data/resources';
import { useAccount } from '../lib/account';
import { bridge, call, CfError, enc, get, getAll, useAction, useApi } from '../lib/api';
import { deliverText, folderName, FOLDERS, isDangerous, moveProblem, OPERATIONS, picture, recipients, releaseProblem, verdictOf, whereabouts, type Detections, type Folder, type LogEntry, type Message, type Moved, type Released } from '../lib/email-security';
import { ago, bytes, dash, dateTime, num, visible } from '../lib/format';
import { go } from '../lib/route';
import { ask, Async, Badge, Button, Card, Dialog, Empty, ErrorBox, Field, FormError, Page, Segmented } from '../ui/kit';
import { ResourceCard } from '../ui/resource';
import { MailOverview, Original, ReportDialog, Reported } from './email-security-more';
import './trust.css';

const LISTS = SECTIONS['email-security'];
const TABS: [string, string][] = [['overview', 'Overview'], ['messages', 'Messages'], ['reported', 'Reported'], ...LISTS.map((d): [string, string] => [d.id, d.title])];
const dashboard = () => bridge.openExternal('https://one.dash.cloudflare.com/?to=/:account/email-security');
const OpenButton = () => <Button onClick={dashboard}><ArrowUpRight size={14} /> Open in Cloudflare</Button>;

export function EmailSecurity({ tab }: { tab?: string }) {
  const list = LISTS.find((d) => d.id === tab), at = TABS.find(([id]) => id === tab)?.[0] ?? 'overview';
  return (
    <Page title="Email security" sub="Mail that Cloudflare held back or marked, and the lists that decide about it." part={tab && TABS.find(([id]) => id === tab)?.[1]} actions={<OpenButton />}>
      <Bought>
        <Segmented label="Show" value={at} onChange={(id) => go('email-security', id)} options={TABS} />
        {list ? <ResourceCard key={list.id} def={list} /> : at === 'messages' ? <Messages /> : at === 'reported' ? <Reported /> : <MailOverview />}
      </Bought>
    </Page>
  );
}

/** Few accounts have this product. For the others, every list answers with an error, so one calm page takes their place. */
function Bought({ children }: { children: ReactNode }) {
  const account = useAccount();
  const { data, error, isPending, refetch } = useApi(['email-security', account.id, 'domains'], () => get<unknown[] | null>(`/accounts/${account.id}/email-security/settings/domains`, { per_page: 1 }));
  if (isPending) return <Card><Async query={{ data: undefined, error: null, refetch }}>{() => null}</Async></Card>;
  // Without permission, or without a connection, nobody knows what the account has.
  const unknown = error && (error.denied || error.rejected || !(error instanceof CfError) || error.status < 400 || error.status >= 500 || error.status === 429);
  if (data?.length || (unknown && data)) return children;
  if (unknown) return <><ErrorBox error={error} retry={() => refetch()} bare needs={NEEDS} />{error.denied && <p className="small muted trust-aside">Email security is a paid product. Accounts without it can get the same answer.</p>}</>;
  return (
    <Card>
      <Empty title={error ? 'This account does not use Email security' : 'No domain is protected yet'} action={<Button kind="primary" onClick={dashboard}><ArrowUpRight size={15} /> {error ? 'See Email security in Cloudflare' : 'Connect a domain in Cloudflare'}</Button>}>
        Email security tests the mail that your people get, and holds back phishing, malware and spam. It is a paid product for the mailboxes of a company. Forwarding mail with Email routing works without it.
        {error && <span className="small faint trust-answer">Cloudflare answered: {error.message}</span>}
      </Empty>
    </Card>
  );
}

/* ---------- Messages ---------- */

interface Filter {
  text: string;
  verdict: string;
  where: string;
  days: '1' | '7' | '30';
  /** Also mail in which nothing was found. */
  clean: boolean;
}
interface Batch {
  items: Message[];
  next?: { cursor: string; start: string; end: string };
}
const ALL: Filter = { text: '', verdict: '', where: '', days: '7', clean: false };
const keyOf = (account: string) => ['email-messages', account];

function Messages() {
  const account = useAccount();
  const [filter, setFilter] = useState(ALL);
  const [text, setText] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const set = (change: Partial<Filter>) => setFilter((old) => ({ ...old, text: text.trim(), ...change }));
  const query = useInfiniteQuery<Batch, CfError, Batch[], unknown[], Batch['next']>({
    queryKey: [...keyOf(account.id), filter],
    queryFn: async ({ pageParam }) => {
      const now = Date.now();
      // The next page belongs to the period of the first one.
      const { start, end, cursor } = pageParam ?? { start: new Date(now - Number(filter.days) * 86_400_000).toISOString(), end: new Date(now).toISOString(), cursor: undefined };
      const res = await call<Message[] | null>({ path: `/accounts/${account.id}/email-security/investigate`, query: { start, end, cursor, per_page: 50, detections_only: !filter.clean, query: filter.text || undefined, final_disposition: filter.verdict || undefined, delivery_status: filter.where || undefined } });
      if (res.status === 202) throw new CfError([{ message: 'Cloudflare is still searching. Try again in a moment, or choose a shorter time.' }], 503);
      const next = res.resultInfo?.next;
      return { items: res.result ?? [], next: next ? { cursor: next, start, end } : undefined };
    },
    initialPageParam: undefined,
    getNextPageParam: (last) => last.next,
    select: (data) => data.pages,
    // Mail of other people does not stay in memory after the page is closed.
    gcTime: 0,
  });
  const items = query.data?.flatMap((p) => p.items) ?? [];
  const chosen = items.find((m) => m.id === open);
  const filtered = !!(filter.text || filter.verdict || filter.where);
  return (
    <>
      <form className="row wrap trust-search" onSubmit={(e) => { e.preventDefault(); set({}); }}>
        <Segmented<Filter['days']> label="Time range" value={filter.days} onChange={(days) => set({ days })} options={[['1', '24 hours'], ['7', '7 days'], ['30', '30 days']]} />
        <select aria-label="Verdict" value={filter.verdict} onChange={(e) => set({ verdict: e.target.value })}>
          <option value="">Any verdict</option><option value="MALICIOUS">Malicious</option><option value="SUSPICIOUS">Suspicious</option><option value="SPOOF">Spoof</option><option value="SPAM">Spam</option><option value="BULK">Bulk</option>{filter.clean && <option value="NONE">Nothing found</option>}
        </select>
        <select aria-label="Where it is" value={filter.where} onChange={(e) => set({ where: e.target.value })}>
          <option value="">Anywhere</option><option value="quarantined">In quarantine</option><option value="delivered">Delivered</option><option value="moved">Moved</option>
        </select>
        <label className="check"><input type="checkbox" checked={filter.clean} onChange={(e) => set({ clean: e.target.checked, verdict: filter.verdict === 'NONE' ? '' : filter.verdict })} /> Also clean mail</label>
        <span className="row grow"><input aria-label="Search messages" placeholder="Sender, recipient or subject" value={text} onChange={(e) => setText(e.target.value)} /><Button type="submit"><Search size={14} /> Search</Button></span>
      </form>
      <Card title={<><h2>Messages</h2>{items.length > 0 && <span className="count">{num(items.length)}{query.hasNextPage && '+'}</span>}</>}>
        <Async query={query} rows={8} needs={NEEDS}>
          {() => !items.length ? (
            <Empty title={filtered ? 'No message fits this search' : 'Nothing was found in this time'} action={filtered && <Button onClick={() => { setText(''); setFilter({ ...ALL, days: filter.days, clean: filter.clean }); }}>Clear search</Button>}>{!filtered && (filter.clean ? 'No mail arrived in this time.' : 'Only mail that Cloudflare marked is listed here. Choose “Also clean mail” to find any other.')}</Empty>
          ) : (
            <>
              <div className="table-wrap">
                <table>
                  <thead><tr><th>Message</th><th>For</th><th>Verdict</th><th>Where it is</th><th>Arrived</th></tr></thead>
                  <tbody>{items.map((m) => {
                    const to = recipients(m).map(visible), [label, tone] = verdictOf(m);
                    return (
                      <tr key={m.id}>
                        <td><div className="cell"><button className="link" onClick={() => setOpen(m.id)}>{visible(m.subject || 'No subject')}</button></div><div className="small faint cell" title={visible(m.from ?? '')}>{m.from_name ? `${visible(m.from_name)}, ` : ''}{visible(m.from ?? '')}</div></td>
                        <td><div className="cell" title={to.join(', ')}>{to[0] ?? dash}</div>{to.length > 1 && <div className="small faint">and {num(to.length - 1)} more</div>}</td>
                        <td><Badge status={tone} label={label} /></td>
                        <td className="muted">{whereabouts(m) || dash}</td>
                        <td className="muted" title={dateTime(m.scanned_at)}>{ago(m.scanned_at)}</td>
                      </tr>
                    );
                  })}</tbody>
                </table>
              </div>
              {query.isFetchNextPageError && <p className="form-error trust-more" role="alert">{query.error.message}</p>}
              {query.hasNextPage && <div className="trust-more"><Button busy={query.isFetchingNextPage} onClick={() => query.fetchNextPage()}>Show more</Button></div>}
            </>
          )}
        </Async>
      </Card>
      {chosen && <MessageDialog key={chosen.id} message={chosen} onClose={() => setOpen(null)} />}
    </>
  );
}

const CHECK: Record<string, string> = { pass: 'Passed', fail: 'Failed', neutral: 'Not clear', none: 'Not set up', error: 'Error' };
const Fact = ({ label, children }: { label: string; children: ReactNode }) => <div><dt>{label}</dt><dd>{children}</dd></div>;

function MessageDialog({ message: m, onClose }: { message: Message; onClose: () => void }) {
  const account = useAccount();
  const path = `/accounts/${account.id}/email-security/investigate/${enc(m.id)}`;
  const [moving, setMoving] = useState(false), [reporting, setReporting] = useState(false);
  const found = useApi([...keyOf(account.id), 'detections', m.id], () => get<Detections>(`${path}/detections`));
  const log = useApi([...keyOf(account.id), 'log', m.id], () => getAll<LogEntry>(`${path}/action_log`, {}, 100));
  const refresh = [keyOf(account.id)];
  const release = useAction(async () => {
    const { result } = await call<Released[]>({ method: 'POST', path: `/accounts/${account.id}/email-security/investigate/release`, body: { ids: [m.id] } });
    const problem = releaseProblem(m.id, result);
    if (problem) throw new Error(problem);
  }, { success: 'Message released', refresh, needs: NEEDS, inline: true });
  const askRelease = async () => {
    const { body, typed } = deliverText(m, 'the inbox');
    if (await ask({ title: isDangerous(m) ? 'Release this dangerous message?' : 'Release this message?', body, action: 'Release message', typeToConfirm: typed, safe: !typed })) release.mutate();
  };
  const [label, tone, meaning] = verdictOf(m), d = found.data;
  const threats = [...new Set([...(m.threat_categories ?? []), ...(d?.threat_categories ?? []).map((t) => t.name ?? '')].filter(Boolean))];
  const checks = m.validation && ([['SPF', m.validation.spf], ['DKIM', m.validation.dkim], ['DMARC', m.validation.dmarc]] as const).filter(([, v]) => v);
  // Not inside the other dialog: the browser does not pass on what a form in a form sends.
  return (
    <>
      <Dialog
        wide
        title={visible(m.subject || 'No subject')}
        onClose={onClose}
        footer={<>
          {m.is_quarantined ? <Button className="left" busy={release.isPending} onClick={askRelease}>{!release.isPending && <SendHorizontal size={14} />} Release</Button> : <Button className="left" onClick={() => setMoving(true)}><FolderInput size={14} /> Move</Button>}
          <Button onClick={() => setReporting(true)}><Flag size={14} /> Wrong verdict</Button>
          <Button kind="primary" onClick={onClose}>Close</Button>
        </>}
      >
        <FormError error={release.error} attempt={release.submittedAt} />
        <div className="row wrap"><Badge status={tone} label={label} /><span className="muted">{meaning}</span></div>
        <dl className="trust-mail">
          <Fact label="From">{m.from_name && `${visible(m.from_name)}, `}<span className="mono">{visible(m.from ?? dash)}</span></Fact>
          {m.envelope_from && m.envelope_from !== m.from && <Fact label="Really sent by"><span className="mono">{visible(m.envelope_from)}</span></Fact>}
          {m.replyto && m.replyto !== m.from && <Fact label="Answers go to"><span className="mono">{visible(m.replyto)}</span></Fact>}
          <Fact label="To">{visible(recipients(m).join(', ')) || dash}</Fact>
          <Fact label="Arrived">{dateTime(m.scanned_at)}</Fact>
          <Fact label="Where it is">{whereabouts(m) || dash}</Fact>
          {!!checks?.length && <Fact label="Proof of the sender">{checks.map(([name, v]) => `${name}: ${(CHECK[v!] ?? v!).toLowerCase()}`).join(', ')}</Fact>}
          {!!m.detection_reasons?.length && <Fact label="Reasons">{m.detection_reasons.join(', ')}</Fact>}
          {threats.length > 0 && <Fact label="Kind of attack">{threats.join(', ')}</Fact>}
          {d?.sender_info?.ip && <Fact label="Came from"><span className="mono">{d.sender_info.ip}</span>{[d.sender_info.as_name, d.sender_info.geo].filter(Boolean).map((x) => `, ${x}`)}</Fact>}
          {!!d?.attachments?.length && <Fact label="Attachments">{d.attachments.map((a, i) => <div key={i}>{visible(a.filename || a.name || 'No name')}{a.size !== undefined && `, ${bytes(a.size)}`}{a.encrypted && ', with a password'}{a.detection && `, ${verdictOf({ final_disposition: a.detection })[0].toLowerCase()}`}</div>)}</Fact>}
          {!!d?.links?.length && <Fact label="Links in it">{d.links.slice(0, 20).map((l, i) => <div key={i} className="mono break">{visible(l.href)}</div>)}{d.links.length > 20 && <div className="small muted">and {num(d.links.length - 20)} more</div>}</Fact>}
        </dl>
        {found.error && !d && <p className="small muted">The details could not be loaded. {found.error.message}</p>}
        <Content path={path} />
        <Original message={m} path={path} />
        {!!log.data?.length && (
          <div>
            <h3 className="trust-head">What was done with it</h3>
            <ul className="trust-list">{log.data.map((e, i) => <li key={i}>{OPERATIONS[e.operation] ?? e.operation}{e.properties?.folder && ` to ${folderName(e.properties.folder)}`}{e.properties?.requested_by && ` by ${e.properties.requested_by}`}, {dateTime(e.completed_at ?? e.started_at)}{e.success === false && ', failed'}</li>)}</ul>
          </div>
        )}
      </Dialog>
      {reporting && <ReportDialog message={m} refresh={refresh} onClose={() => setReporting(false)} />}
      {moving && <MoveDialog message={m} path={path} refresh={refresh} onClose={() => setMoving(false)} />}
    </>
  );
}

/** The mail itself. It is loaded only on request, and only this component remembers it while it is shown. */
function Content({ path }: { path: string }) {
  const [image, setImage] = useState<string | null>(null);
  // Nothing is returned, because a mutation keeps its result for a while.
  const load = useAction(async () => {
    const shown = picture((await get<{ screenshot?: string }>(`${path}/preview`))?.screenshot);
    if (!shown) throw new Error('Cloudflare has no picture of this message.');
    setImage(shown);
  }, { needs: NEEDS, inline: true });
  if (image) return <div className="stack tight"><img className="trust-shot" src={image} alt="Picture of the message" /><div><Button onClick={() => setImage(null)}><EyeOff size={14} /> Hide the message</Button></div></div>;
  return (
    <div className="inset stack tight">
      <div className="row wrap between"><span className="muted">This is the mail of somebody else. Cloudflare notes who opened it.</span><Button busy={load.isPending} onClick={() => load.mutate()}>{!load.isPending && <Eye size={14} />} Show the message</Button></div>
      <FormError error={load.error} attempt={load.submittedAt} />
    </div>
  );
}

function MoveDialog({ message: m, path, refresh, onClose }: { message: Message; path: string; refresh: string[][]; onClose: () => void }) {
  const [folder, setFolder] = useState<Folder>('JunkEmail');
  const move = useAction(async () => {
    const { result } = await call<Moved[]>({ method: 'POST', path: `${path}/move`, body: { destination: folder } });
    const problem = moveProblem(result);
    if (problem) throw new Error(problem);
  }, { success: `Message moved to ${folderName(folder)}`, refresh, needs: NEEDS, inline: true, onDone: onClose });
  const submit = async () => {
    const { body, typed } = deliverText(m, 'the inbox');
    if (folder === 'Inbox' && !(await ask({ title: isDangerous(m) ? 'Move this dangerous message to the inbox?' : 'Move this message to the inbox?', body, action: 'Move to the inbox', typeToConfirm: typed, safe: !typed }))) return;
    move.mutate();
  };
  return (
    <Dialog title="Move the message" stay={move.isPending} onClose={() => { if (!move.isPending) onClose(); }} onSubmit={submit} footer={<><Button disabled={move.isPending} onClick={onClose}>Cancel</Button><Button type="submit" kind="primary" busy={move.isPending}>Move</Button></>}>
      <Field label="Move it to" hint="In the mailbox of everybody who got it. This works only for mailboxes that are connected to Cloudflare."><select value={folder} onChange={(e) => setFolder(e.target.value as Folder)}>{FOLDERS.map(([id, name]) => <option key={id} value={id}>{name}</option>)}</select></Field>
      <FormError error={move.error} attempt={move.submittedAt} />
    </Dialog>
  );
}
