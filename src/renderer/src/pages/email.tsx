import { keepPreviousData, useInfiniteQuery } from '@tanstack/react-query';
import { ArrowUpRight, Mail as MailIcon, Plus, RefreshCw, Send } from 'lucide-react';
import { useMemo, useState } from 'react';
import { REASONS, endOf, sameEntry, suppressions } from '../data/email';
import { useAccount } from '../lib/account';
import { bridge, call, CfError, enc, get, graphql, saveAs, useAction, useApi } from '../lib/api';
import { canSendFrom, chunks, groupMail, idForms, inDays, isAddress, joinEvents, mailFields, mailFilter, mailStatus, olderThan, readAddresses, REPUTATION, suspendsAt, type Limits, type MailEvent, type Reputation } from '../lib/email';
import type { Filter } from '../lib/filters';
import { ago, dash, dateTime, num, percent } from '../lib/format';
import type { RangeId } from '../lib/ranges';
import { createBody, type Resource, type Row } from '../lib/resource';
import { go } from '../lib/route';
import { Figures, useRange } from '../ui/figures';
import { FileInput } from '../ui/file-input';
import { Filters } from '../ui/filters';
import { Async, Badge, Button, Card, CopyButton, Dialog, Empty, Field, FormError, IconButton, Page, Segmented } from '../ui/kit';
import { FormDialog, ResourceCard, useResource } from '../ui/resource';
import { notAsked, SendingFigures, TestEmail, useLimits, useSendingDomains, Warning } from './email-parts';

type Part = 'overview' | 'suppressions' | 'messages';
const PARTS: [Part, string][] = [['overview', 'Overview'], ['suppressions', 'Suppressions'], ['messages', 'Messages']];

/** Email that the account sends, for all of its domains. The domains themselves are set up in their own tab. */
export function EmailSending({ part, id }: { part?: string; id?: string }) {
  const [testing, setTesting] = useState(false);
  if (part === 'messages' && id) return <MessagePage key={id} id={id} />;
  const current = PARTS.find(([p]) => p === part)?.[0] ?? 'overview';
  return (
    <Page title="Email sending" part={current === 'overview' ? undefined : PARTS.find(([p]) => p === current)![1]} actions={<Button kind="primary" onClick={() => setTesting(true)}><Send size={14} /> Send a test email</Button>}>
      <Segmented label="Show" value={current} onChange={(p) => (p === 'overview' ? go('email') : go('email', p))} options={PARTS} />
      {current === 'overview' ? <Overview /> : current === 'suppressions' ? <Suppressions /> : <Messages />}
      {testing && <TestEmail onClose={() => setTesting(false)} />}
    </Page>
  );
}

const inDashboard = (path: string) => bridge.openExternal(`https://dash.cloudflare.com/?to=/:account/${path}`);

/* ---------- Overview ---------- */

function Overview() {
  const account = useAccount();
  const limits = useLimits();
  const reputation = useApi(['email-sending', account.id, 'reputation'], () => get<Reputation>(`/accounts/${account.id}/email/sending/reputation`));
  // One missing permission is said once.
  const refused = limits.error?.denied && reputation.error?.denied && !limits.data && !reputation.data;
  return (
    <>
      {refused ? <Async query={limits} needs="Email Sending Read">{() => null}</Async> : (
        <div className="zone-columns">
          <Card title="Sending limit" actions={<Button onClick={() => inDashboard('limits-usage')}><ArrowUpRight size={14} /> Ask for more</Button>}><Async query={limits} rows={3} bare needs="Email Sending Read">{(data) => <LimitBody limits={data} />}</Async></Card>
          <Card title="Reputation"><Async query={reputation} rows={3} bare needs="Email Sending Read">{(data) => <ReputationBody reputation={data} />}</Async></Card>
        </div>
      )}
      <SendingFigures />
      {!refused && <DomainList />}
    </>
  );
}

function LimitBody({ limits: { quota, usage, recipient_mode } }: { limits: Limits }) {
  const per = quota?.unit === 'hour' ? 'this hour' : 'today';
  return (
    <div className="card-body stack tight">
      {quota ? (
        <div className="em-meter">
          <div className="amount"><b>{usage ? usage.sent.toLocaleString('en-US') : dash}</b><span>of {quota.value.toLocaleString('en-US')} messages {per}</span></div>
          <div className={`bar-track ${usage?.over_quota ? 'full' : ''}`}><i style={{ width: `${Math.min(100, ((usage?.sent ?? 0) / Math.max(1, quota.value)) * 100)}%` }} /></div>
          {usage?.resets_at && <span className="small muted">Starts again {ago(usage.resets_at)}, on {dateTime(usage.resets_at)}</span>}
        </div>
      ) : <p>Cloudflare has not named a limit for this account yet. New accounts start with a small daily limit.</p>}
      {usage?.over_quota && <Warning title="The limit is reached"><p>Cloudflare refuses further messages until it starts again. Mail to your own confirmed inboxes still works.</p></Warning>}
      <p className="muted small">{recipient_mode === 'verified_only' ? 'Your plan sends only to your own confirmed inboxes. To send to everybody, move to the Workers Paid plan in the Cloudflare dashboard.' : 'You can send to every address. Mail to your own confirmed inboxes does not count.'}</p>
    </div>
  );
}

const SIGNS: [keyof Pick<Reputation['active_policy'], 'customer_bounce' | 'complaint' | 'spam_rejection'>, string][] = [['customer_bounce', 'Messages that bounce'], ['complaint', 'Reported as spam'], ['spam_rejection', 'Stopped as spam']];

function ReputationBody({ reputation: r }: { reputation: Reputation }) {
  const { label, badge, text } = REPUTATION[r.status] ?? { label: r.status, badge: 'unknown', text: 'Cloudflare uses a state that this app does not know yet.' };
  const ends = suspendsAt(r);
  return (
    <div className="card-body stack tight">
      <div className="row wrap"><Badge status={badge} label={label} />{r.status_since && <span className="small muted" title={dateTime(r.status_since)}>since {dateTime(r.status_since)}</span>}</div>
      <p>{text}</p>
      {ends && <Warning title={`Sending stops ${ago(ends)}`}><p>Cloudflare suspends sending on {dateTime(ends)} if the numbers do not get better until then.</p></Warning>}
      {r.active_policy && (
        <div className="inset flush">
          <table className="plain">
            <thead><tr><th>Share of your messages</th><th className="num">Warning</th><th className="num">At risk</th></tr></thead>
            <tbody>{SIGNS.map(([key, name]) => { const t = r.active_policy[key]; return t && <tr key={key}><td>{name}</td><td className="num">{percent(t.warning_at, 1)}</td><td className="num">{percent(t.at_risk_at, 1)}</td></tr>; })}</tbody>
          </table>
        </div>
      )}
      <p className="small muted">Cloudflare compares your messages with these limits.{r.evaluated_at && ` It last did so ${ago(r.evaluated_at)}.`}</p>
    </div>
  );
}

function DomainList() {
  const query = useSendingDomains();
  return (
    <Card title={<><h2>Sending domains</h2>{!!query.data?.domains.length && <span className="count">{query.data.domains.length}</span>}</>}>
      <Async query={query} needs="Email Sending Read">
        {({ domains, ...rest }) => (
          <>
            {!domains.length ? <Empty title="No sending domains yet" action={<Button onClick={() => go('zones')}>Open domains</Button>}>Open a domain, then the tab “Email” and the part “Sending”, to set it up for sending.</Empty> : (
              <div className="table-wrap">
                <table>
                  <thead><tr><th>Domain</th><th>State</th><th>Added</th></tr></thead>
                  <tbody>
                    {domains.map((d) => (
                      <tr key={d.tag}>
                        <td className="break"><button className="link" onClick={() => go('zones', d.zone.id, 'email', 'sending')}>{d.name}</button></td>
                        <td>{d.enabled ? <Badge status="active" /> : <Badge status="off" />}</td>
                        <td className="muted" title={dateTime(d.created)}>{ago(d.created)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {notAsked(rest) && <p className="table-foot">{notAsked(rest)}</p>}
          </>
        )}
      </Async>
    </Card>
  );
}

/* ---------- Suppressions ---------- */

function Suppressions() {
  const [reason, setReason] = useState('');
  const [find, setFind] = useState('');
  const [typed, setTyped] = useState('');
  const [adding, setAdding] = useState<'one' | 'many' | null>(null);
  const found = useSendingDomains();
  // Without all domains, there is nothing to choose from, only a field.
  const names = notAsked(found.data) ? [] : canSendFrom(found.data?.domains ?? []);
  const query = { ...(reason && { reason }), ...(find && { search: find }) };
  const asked: Resource = { ...suppressions, ...(Object.keys(query).length ? { query } : {}) };
  const list = useResource(asked);
  const rows = list.query.data?.rows;
  const def: Resource = {
    ...asked,
    ...(asked.query && !rows?.length && { about: 'No address on the list matches what you chose above.' }),
    // Added in a window of its own, because the whole list has to be asked first.
    create: undefined,
    fields: suppressions.fields!.map((f) => (f.path === 'scope.value' && names.length ? { ...f, type: 'select' as const, label: 'Counts for', options: [['', 'All sending domains'], ...names.map((n): [string, string] => [n, `Only mail from ${n}`])], hint: undefined } : f)),
  };
  // Filtering in the list below finds only what was loaded.
  const long = !!list.query.data?.more || !!find;
  return (
    <>
      <div className="row wrap em-filter">
        <Field label="Reason"><select value={reason} onChange={(e) => setReason(e.target.value)}><option value="">All reasons</option>{REASONS.map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select></Field>
        {long && (
          <form className="row" onSubmit={(e) => { e.preventDefault(); setFind(typed.trim()); }}>
            <Field label="Look up an address in the whole list"><input value={typed} spellCheck={false} placeholder="mia@example.net" onChange={(e) => setTyped(e.target.value)} /></Field>
            <Button type="submit">Look up</Button>
            {find && <Button onClick={() => { setFind(''); setTyped(''); }}>Show all</Button>}
          </form>
        )}
      </div>
      <ResourceCard key={`${reason} ${find}`} def={def} toolbar={(list.query.data || !list.query.error) && <><Button onClick={() => setAdding('many')}>Add many</Button><Button kind="primary" onClick={() => setAdding('one')}><Plus size={15} /> Add suppression</Button></>} />
      {adding === 'one' && <AddOne fields={def.fields!} onClose={() => setAdding(null)} />}
      {adding === 'many' && <AddMany domains={names} onClose={() => setAdding(null)} />}
    </>
  );
}

/** Asks first whether the address is on the list. Cloudflare would leave the old entry as it is and say that all went well. */
export async function addSuppression(path: string, body: Row) {
  if (!isAddress(String(body.email ?? ''))) throw new Error('Enter a complete address, such as mia@example.net.');
  let cursor: string | undefined;
  do {
    const { result, resultInfo } = await call<Row[]>({ path, query: { search: body.email, per_page: 1000, cursor } });
    if (result?.some((r) => sameEntry(r, body))) throw new Error(`${body.email} is on the list already. Edit that entry to change its end or its note.`);
    cursor = resultInfo?.next_cursor || undefined;
  } while (cursor);
  return call({ method: 'POST', path, body });
}

function AddOne({ fields, onClose }: { fields: NonNullable<Resource['fields']>; onClose: () => void }) {
  const path = `/accounts/${useAccount().id}/${suppressions.path}`, { label, note, prepare } = suppressions.create!;
  const add = useAction((body: Row) => addSuppression(path, body), { success: 'Suppression added', refresh: [['resource', path]], needs: 'Email Sending', inline: true, onDone: onClose });
  return <FormDialog title={label!} note={note} action="Add" mode="create" fields={fields} body={(form) => prepare!(createBody(fields, form), { picked: {} })} send={(body) => add.mutateAsync(body as Row)} onClose={onClose} />;
}

const PER_CALL = 1000;
/** Cloudflare takes ten lists a minute. */
const MOST = 10 * PER_CALL;
interface BulkItem { email?: string; status?: string; error?: string | null }
interface BulkAnswer { processed?: number; deduplicated?: number; items?: BulkItem[] }

function AddMany({ domains, onClose }: { domains: string[]; onClose: () => void }) {
  const account = useAccount();
  const [text, setText] = useState('');
  const [form, setForm] = useState({ domain: '', ends: '', note: '' });
  const [attempt, setAttempt] = useState(0);
  const [problem, setProblem] = useState('');
  const [done, setDone] = useState<{ added: number; refused: BulkItem[] }>();
  const { found, without } = useMemo(() => readAddresses(text), [text]);
  const add = useAction(async () => {
    const expires_at = endOf(form.ends), note = form.note.trim();
    let added = 0;
    const refused: BulkItem[] = [];
    for (const some of chunks(found, PER_CALL)) {
      const items = some.map((email) => ({ email, ...(expires_at && { expires_at }), ...(note && { note }), ...(form.domain && { scope: { type: 'sending_domain', value: form.domain } }) }));
      try {
        const { result } = await call<BulkAnswer>({ method: 'POST', path: `/accounts/${account.id}/email/sending/suppressions/bulk`, body: { items } });
        added += result?.processed ?? 0;
        refused.push(...(result?.items ?? []).filter((i) => i.status !== 'processed'));
      } catch (error) {
        if (!added || !(error instanceof Error)) throw error;
        throw new Error(`${num(added)} addresses were added before this problem: ${error.message} You can add the same list again later. Nothing is added twice.`);
      }
    }
    setDone({ added, refused });
  }, { refresh: [['resource', `/accounts/${account.id}/${suppressions.path}`]], needs: 'Email Sending', inline: true });
  const submit = () => {
    setAttempt(attempt + 1);
    const wrong = !found.length ? 'Enter at least one address.' : found.length > MOST ? `Cloudflare takes ${num(MOST)} addresses a minute. Split the list.` : '';
    setProblem(wrong);
    if (!wrong) add.mutate();
  };
  if (done) return (
    <Dialog title={done.added ? `${num(done.added)} ${done.added === 1 ? 'address' : 'addresses'} added` : 'No address was added'} onClose={onClose} footer={<Button kind="primary" onClick={onClose}>Close</Button>}>
      {done.refused.length ? (
        <>
          <p>Cloudflare did not take {done.refused.length === 1 ? 'this one' : `these ${num(done.refused.length)}`}:</p>
          <div className="inset flush em-scroll"><table className="plain"><thead><tr><th>Address</th><th>Reason</th></tr></thead><tbody>{done.refused.slice(0, 200).map((r, i) => <tr key={i}><td className="mono break">{r.email || dash}</td><td className="break">{r.error || (r.status === 'skipped' ? 'It is on the list already and cannot be changed' : 'It is not a valid address')}</td></tr>)}</tbody></table></div>
        </>
      ) : <p>They get no mail from {form.domain || 'this account'} any more. It can take a moment until this works everywhere.</p>}
    </Dialog>
  );
  return (
    <Dialog wide title="Add many suppressions" stay={add.isPending} onClose={() => { if (!add.isPending) onClose(); }} onSubmit={() => !add.isPending && submit()} footer={<><Button disabled={add.isPending} onClick={onClose}>Cancel</Button><Button type="submit" kind="primary" busy={add.isPending}>Add {found.length ? `${num(found.length)} ${found.length === 1 ? 'address' : 'addresses'}` : 'addresses'}</Button></>}>
      <p className="muted">These addresses get no mail from this account any more. An address that is on the list already gets the note and the end that you choose here.</p>
      <Field label="Addresses" hint={`One on each line, or a CSV file.${without.length ? ` ${num(without.length)} ${without.length === 1 ? 'line has' : 'lines have'} no address and ${without.length === 1 ? 'is' : 'are'} left out: ${without.slice(0, 3).join(', ').slice(0, 120)}` : ''}`}><textarea rows={8} className="mono" value={text} spellCheck={false} placeholder={'mia@example.net\nlee@example.org'} onChange={(e) => setText(e.target.value)} /></Field>
      <Field label="Or read them from a file"><FileInput accept=".txt,.csv,.tsv" onChange={async (e) => { const file = e.target.files?.[0]; if (file) setText(await file.text()); }} /></Field>
      <div className="em-sender">
        {domains.length ? (
          <Field label="Counts for"><select value={form.domain} onChange={(e) => setForm({ ...form, domain: e.target.value })}><option value="">All sending domains</option>{domains.map((d) => <option key={d} value={d}>Only mail from {d}</option>)}</select></Field>
        ) : <Field label="Only for mail from this domain (optional)" hint="Leave it empty to block the addresses for all sending domains."><input value={form.domain} spellCheck={false} placeholder="mail.example.com" onChange={(e) => setForm({ ...form, domain: e.target.value.trim() })} /></Field>}
        <Field label="Ends"><select value={form.ends} onChange={(e) => setForm({ ...form, ends: e.target.value })}>{suppressions.fields!.find((f) => f.path === 'expires_at')!.options!.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></Field>
      </div>
      <Field label="Note (optional)"><input value={form.note} maxLength={1000} placeholder="Moved from the old newsletter" onChange={(e) => setForm({ ...form, note: e.target.value })} /></Field>
      <FormError error={problem || add.error} attempt={attempt} />
    </Dialog>
  );
}

/* ---------- Messages ---------- */

const EVENT = 'datetime from to subject status eventType sendingDomain messageId sessionId errorCause errorDetail dkim spf dmarc';
const LOADED = 500;

async function loadEvents(account: string, { since, until = inDays(0), ids, filters = [] }: { since: string; until?: string; ids?: string[]; filters?: Filter[] }) {
  const { declare, text, variables } = mailFilter(filters);
  const data = await graphql<{ viewer: { accounts: { events: MailEvent[] }[] } }>(
    `query EmailMessages($account: string!, $since: Time!, $until: Time!${ids ? ', $ids: [string!]' : ''}${declare}) {
      viewer { accounts(filter: { accountTag: $account }) {
        events: emailSendingAdaptive(limit: ${LOADED}, filter: { datetime_geq: $since, datetime_leq: $until${ids ? ', messageId_in: $ids' : ''}${text} }, orderBy: [datetime_DESC]) { ${EVENT} }
      } }
    }`,
    { account, since, until, ...(ids && { ids }), ...variables },
  );
  return data.viewer.accounts[0]?.events ?? [];
}

const PERIODS: [id: RangeId, label: string, days: number][] = [['24h', '24 hours', 1], ['7d', '7 days', 7], ['30d', '30 days', 30]];

function Messages() {
  const account = useAccount(), domains = useSendingDomains();
  const [id, setId] = useState(''), [filters, setFilters] = useState<Filter[]>([]);
  const [chosen, choose] = useRange('email', '7d'), [range, label, days] = PERIODS.find(([p]) => p === chosen) ?? PERIODS[1];
  // The start stays the same until another period is chosen, so that older messages fit to those that are there.
  const [since, setSince] = useState(() => inDays(-days));
  const query = useInfiniteQuery<MailEvent[], CfError, MailEvent[], unknown[], string | undefined>({
    queryKey: ['email-sending', account.id, 'messages', since, filters],
    queryFn: ({ pageParam }) => loadEvents(account.id, { since, until: pageParam, filters }),
    initialPageParam: undefined,
    getNextPageParam: (page) => olderThan(page, LOADED),
    select: ({ pages }) => joinEvents(pages),
    placeholderData: keepPreviousData,
  });
  const mails = useMemo(() => groupMail(query.data ?? []), [query.data]);
  return (
    <>
      <Card pad title="What happened to a message">
        <form className="em-find" onSubmit={(e) => { e.preventDefault(); if (id.trim()) go('email', 'messages', id.trim()); }}>
          <Field label="Message ID" hint="Your Worker or app gets it when it sends a message. It is also in the header “Message-ID” of the message."><input className="mono" value={id} spellCheck={false} onChange={(e) => setId(e.target.value)} /></Field>
          <Button type="submit" disabled={!id.trim()}>Find message</Button>
        </form>
      </Card>
      <div className="row between wrap">
        <Filters fields={mailFields(domains.data?.domains.map((d) => d.name) ?? [])} value={filters} onChange={setFilters} />
        <Segmented label="Period" value={range} onChange={(id) => { choose(id); setSince(inDays(-PERIODS.find(([p]) => p === id)![2])); }} options={PERIODS.map(([p, name]) => [p, name])} />
      </div>
      <Card title={<><h2>Messages</h2>{mails.length > 0 && <span className="count">{num(mails.length)}{query.hasNextPage && '+'}</span>}</>} actions={<IconButton label="Load the newest messages" onClick={() => setSince(inDays(-days))}><RefreshCw size={15} className={query.isFetching && !query.isFetchingNextPage ? 'spin' : ''} /></IconButton>}>
        <Async query={query} rows={8} needs="Account Analytics Read">
          {() => !mails.length ? <Empty title={filters.length ? 'No message matches' : `No messages in the last ${label}`}>{filters.length ? 'Remove a filter, or choose a longer period. Cloudflare keeps messages for about a month.' : 'A message shows up here a few minutes after it was sent.'}</Empty> : (
            <>
              <div className="table-wrap">
                <table>
                  <thead><tr><th>To</th><th>Subject</th><th>From</th><th>State</th><th>Sent</th></tr></thead>
                  <tbody>
                    {mails.map((m) => {
                      const [badge, state] = mailStatus(m.status);
                      return (
                        <tr key={m.key}>
                          <td><div className="cell" title={m.to}>{m.messageId ? <button className="link" onClick={() => go('email', 'messages', m.messageId)}>{m.to}</button> : m.to}</div></td>
                          <td><div className="cell" title={m.subject}>{m.subject || <span className="faint">No subject</span>}</div></td>
                          <td><div className="cell" title={m.from}>{m.from}</div></td>
                          <td><Badge status={badge} label={state} /></td>
                          <td className="muted em-when" title={dateTime(m.events[0].datetime)}>{ago(m.events[0].datetime)}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              <div className="table-foot">
                <span>{num(mails.length)} message{mails.length === 1 ? '' : 's'}{query.hasNextPage ? ', the newest of this period' : ` in the last ${label}`}.{filters.some((f) => f.field === 'status') && ' A message can come to another state later. Open it to see all of them.'}</span>
                {query.hasNextPage && <Button busy={query.isFetchingNextPage} onClick={() => query.fetchNextPage()}>Load older ones</Button>}
              </div>
            </>
          )}
        </Async>
        {query.isFetchNextPageError && <p className="wk-bad wk-in-card" role="alert">{query.error?.message}</p>}
      </Card>
    </>
  );
}

const CHECKS = [['spf', 'SPF'], ['dkim', 'DKIM'], ['dmarc', 'DMARC']] as const;

function MessagePage({ id }: { id: string }) {
  const account = useAccount();
  const query = useApi(['email-sending', account.id, 'message', id], () => loadEvents(account.id, { since: inDays(-30), ids: idForms(id) }));
  const mails = useMemo(() => groupMail(query.data ?? []), [query.data]);
  const [source, setSource] = useState<string | null>(null);
  const [path, setPath] = useState('');
  const file = `message-${id.replace(/[^\w.-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60)}.eml`;
  const show = useAction(async () => {
    // The ID is written with or without angle brackets.
    for (const form of new Set([id, ...idForms(id)])) {
      const from = `/accounts/${account.id}/email/sending/messages/${enc(form)}`;
      try {
        const { text } = await call({ path: from, raw: true });
        setPath(from);
        return setSource(text ?? '');
      } catch (error) {
        if (!(error instanceof CfError) || error.status !== 404) throw error;
      }
    }
    throw new Error('Cloudflare has no copy of this message. It keeps one for about seven days, and only while “Keep a copy of sent messages” is on for the sending domain.');
  }, { needs: 'Email Sending Read' });
  const first = mails[0];
  return (
    <Page title={first?.subject || 'Message'} sub={<span className="row"><span className="mono break">{id}</span><CopyButton text={id} label="Copy message ID" /></span>} back={{ label: 'Messages', onClick: () => go('email', 'messages') }} actions={<Button busy={show.isPending} onClick={() => show.mutate()}><MailIcon size={14} /> Show message</Button>}>
      <Figures query={query} what="what happened to this message" needs="Account Analytics Read">
        {() => !mails.length ? <Card><Empty title="Nothing is known about this message" action={<Button onClick={() => query.refetch()}>Look again</Button>}>A new message shows up after a few minutes, and Cloudflare forgets it after about a month. Check that the ID is complete.</Empty></Card> : (
          <div className="stack">
            {mails.map((m) => {
              const [badge, label] = mailStatus(m.status);
              return (
                <Card key={m.key} title={<><h2 className="break">{m.to}</h2><Badge status={badge} label={label} /></>}>
                  <div className="card-body stack">
                    <dl className="kv-list">
                      <dt>From</dt><dd>{m.from}</dd>
                      <dt>Subject</dt><dd>{m.subject || dash}</dd>
                      <dt>Checks</dt><dd className="row wrap">{CHECKS.map(([key, name]) => <span key={key} className="tag plain">{name} {m[key] || 'not checked'}</span>)}</dd>
                    </dl>
                    <div className="inset flush">
                      <table className="plain">
                        <thead><tr><th>Time</th><th>State</th><th>Details</th></tr></thead>
                        <tbody>
                          {m.events.map((e, i) => <tr key={i}><td className="em-time">{dateTime(e.datetime)}</td><td>{mailStatus(e.status)[1]}</td><td className="break">{e.errorDetail || e.errorCause || <span className="faint">{dash}</span>}</td></tr>)}
                        </tbody>
                      </table>
                    </div>
                  </div>
                </Card>
              );
            })}
          </div>
        )}
      </Figures>
      {source !== null && (
        <Dialog wide title="Message as it was sent" onClose={() => setSource(null)} footer={<><Button className="left" onClick={() => saveAs({ path }, file, 'Email Sending Read')}>Save as file</Button><Button kind="primary" onClick={() => setSource(null)}>Close</Button></>}>
          <p className="muted small">{source ? 'This is the text that mail servers see. Save it as a file to open it in your mail program.' : 'This message cannot be shown as text. Save it as a file and open it in your mail program.'}</p>
          {source && <div className="inset em-source"><pre tabIndex={0} aria-label="Message">{source.slice(0, 100_000)}</pre></div>}
          {source.length > 100_000 && <p className="small muted">This is only the beginning. Save the file to get all of it.</p>}
        </Dialog>
      )}
    </Page>
  );
}
