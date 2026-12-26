import { useInfiniteQuery } from '@tanstack/react-query';
import { ChevronLeft, ChevronRight, Download } from 'lucide-react';
import { useEffect, useState } from 'react';
import { eventName, LOG_PAGE, logQuery, moreFacts, ofPerson, placeOf, reasons, type Attempt, type Reason } from '../lib/access-log';
import { LOGIN_NAMES } from '../lib/access-rules';
import { useAccount } from '../lib/account';
import { bridge, call, copy, useApi, type CfError } from '../lib/api';
import { figures } from '../lib/data-metrics';
import type { Filter, FilterField } from '../lib/filters';
import { dash, num } from '../lib/format';
import { rangeOf, type RangeId } from '../lib/ranges';
import { toCsv, type Row } from '../lib/resource';
import { go } from '../lib/route';
import { RangePicker, useRange } from '../ui/figures';
import { Filters } from '../ui/filters';
import { Async, Badge, Button, Card, Dialog, Empty, IconButton, SearchBox } from '../ui/kit';
import { useResource } from '../ui/resource';
import { allCountries } from '../ui/rule-editor';
import { toast } from '../ui/toast';
import { RANGES } from './access-figures';
import { LISTS } from './access-parts';

const NEEDS = 'Access: Audit Logs';
const clock = (time?: string) => (time ? new Date(time).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit' }) : dash);
const way = (a: Attempt) => (a.connection ? LOGIN_NAMES[a.connection] ?? a.connection : dash);

interface Narrow { app?: string; email?: string }

/** Every attempt to get in, newest first. Cloudflare searches, not this app. */
export function SignInLog({ app, email }: Narrow) {
  const account = useAccount(), path = `/accounts/${account.id}/access/logs/access_requests`;
  const [chosen, setRange] = useRange('access', '7d'), range: RangeId = RANGES.includes(chosen) ? chosen : '7d';
  const [filters, setFilters] = useState<Filter[]>([]), [text, setText] = useState(''), [words, setWords] = useState(''), [open, setOpen] = useState<number | null>(null);
  useEffect(() => {
    const timer = setTimeout(() => setWords(text.trim()), 500);
    return () => clearTimeout(timer);
  }, [text]);
  const apps = useResource(LISTS.apps).query.data?.rows ?? [], nameOf = (a: Attempt) => a.app_name || apps.find((x) => x.id === a.app_uid)?.name || a.app_domain || dash;
  const fields: FilterField[] = [
    { id: 'result', label: 'Result', ops: ['is'], options: [['false', 'Refused'], ['true', 'Let in']] }, ...(app ? [] : [{ id: 'app', label: 'Application', options: apps.filter((a) => a.type !== 'bookmark').map((a): [string, string] => [a.id, String(a.name || a.id)]) }].filter((f) => f.options.length)),
    { id: 'country', label: 'Country', options: allCountries() }, { id: 'kind', label: 'Who', ops: ['is'], options: [['person', 'Person'], ['program', 'Program with a service token or certificate']] },
    { id: 'ray', label: 'Ray ID', ops: ['is'], placeholder: '8f2a1c4b7d3e9a60', hint: 'The number on the page that says that somebody has no access.', check: (v) => (/^[\da-f]{16}/i.test(v) ? null : 'A Ray ID has 16 characters from 0 to 9 and a to f.') },
  ];
  const asked = { filters: [...filters, ...(app ? [{ field: 'app', op: 'is', value: app } as Filter] : [])], words: email ? '' : words, person: email };
  const query = useInfiniteQuery<{ rows: Attempt[]; since: string; until: string }, CfError, Attempt[], unknown[], { page: number; since: string; until: string } | undefined>({
    queryKey: ['access-log', account.id, range, asked],
    queryFn: async ({ pageParam }) => {
      const { since, until } = pageParam ?? rangeOf(range), page = pageParam?.page ?? 1;
      return { rows: (await call<Attempt[] | null>({ path, query: logQuery({ ...asked, since, until }, page) })).result ?? [], since, until };
    },
    initialPageParam: undefined,
    // The end stays the same, so that new sign-ins do not move the rows from one page to the next.
    getNextPageParam: ({ rows, since, until }, all) => (rows.length < LOG_PAGE ? undefined : { page: all.length + 1, since, until }),
    select: (data) => ofPerson(data.pages.flatMap((p) => p.rows), email),
    placeholderData: (old) => old,
  });
  const rows = query.data ?? [], narrowed = filters.length > 0 || !!words;
  const save = async () => {
    const res = await bridge.saveText(toCsv([['Time', 'Person', 'Application', 'Result', 'Event', 'Login method', 'Country', 'IP address', 'Ray ID'], ...rows.map((a) => [a.created_at, a.user_email, nameOf(a), a.allowed ? 'Let in' : 'Refused', eventName(a.action), way(a), placeOf(a), a.ip_address, a.ray_id])]), 'sign-ins.csv');
    if (res?.ok) toast.ok(`Saved to ${res.path}`);
    else if (res) toast.error(res.error ?? 'The file could not be saved.');
  };
  const at = open !== null ? rows[open] : undefined;
  return (
    <div className="stack">
      <div className="row wrap"><RangePicker value={range} onChange={setRange} options={RANGES} /><Filters fields={fields} value={filters} onChange={setFilters} /></div>
      <Card title={<><h2>Sign-ins</h2>{rows.length > 0 && <span className="count">{num(rows.length)}{query.hasNextPage && '+'}</span>}</>} actions={<>{!email && <SearchBox value={text} onChange={setText} placeholder="Search by email" />}<IconButton label="Save these sign-ins as CSV" disabled={!rows.length} onClick={save}><Download size={15} /></IconButton></>}>
        <Async query={query} rows={8} needs={NEEDS}>
          {() => !rows.length ? (
            narrowed ? <Empty title="No sign-in matches" action={<Button onClick={() => { setFilters([]); setText(''); setWords(''); }}>Clear filters</Button>}>Choose a longer period, or fewer filters. Your plan decides how long Cloudflare keeps the log.</Empty>
              : <Empty title="No sign-ins in this period">{email ? 'This person did not try to open anything.' : 'Every attempt to open an application is listed here, with its result.'} Your plan decides how long Cloudflare keeps the log.</Empty>
          ) : (
            <div className="table-wrap">
              <table>
                <thead><tr><th>Time</th>{!email && <th>Person</th>}{!app && <th>Application</th>}<th>Result</th><th>Login method</th><th>From</th></tr></thead>
                <tbody>{rows.map((a, i) => (
                  <tr key={`${a.ray_id}-${i}`}>
                    <td><button type="button" className="link" onClick={() => setOpen(i)}>{clock(a.created_at)}</button></td>
                    {!email && <td><div className="cell" title={a.user_email}>{a.user_email || 'A program'}</div></td>}
                    {!app && <td><div className="cell" title={nameOf(a)}>{nameOf(a)}</div></td>}
                    <td><Badge status={a.allowed ? 'success' : 'failed'} label={a.allowed ? 'Let in' : 'Refused'} /></td>
                    <td>{way(a)}</td>
                    <td><div className="cell">{placeOf(a) ?? a.ip_address ?? dash}</div>{placeOf(a) && <div className="small faint mono">{a.ip_address}</div>}</td>
                  </tr>
                ))}</tbody>
              </table>
            </div>
          )}
        </Async>
        {rows.length > 0 && <div className="table-foot"><span>Showing {num(rows.length)}, newest first.</span>{query.hasNextPage && <Button busy={query.isFetchingNextPage} onClick={() => query.fetchNextPage()}>Load more</Button>}</div>}
      </Card>
      {at && <OneAttempt key={open} attempt={at} name={nameOf(at)} onClose={() => setOpen(null)} onNewer={open! > 0 ? () => setOpen(open! - 1) : undefined} onOlder={open! < rows.length - 1 ? () => setOpen(open! + 1) : undefined} />}
    </div>
  );
}

function OneAttempt({ attempt: a, name, onClose, onNewer, onOlder }: { attempt: Attempt; name: string; onClose: () => void; onNewer?: () => void; onOlder?: () => void }) {
  const account = useAccount(), policies = useResource(LISTS.policies).query.data?.rows, users = useResource(LISTS.users).query.data?.rows;
  const user = users?.find((u) => u.email === a.user_email), time = Date.parse(a.created_at ?? '');
  // The log says what happened, and only the figures say why. They are kept for a shorter time.
  const why = useApi(['access-why', account.id, a.ray_id], async () => {
    const near = (ms: number) => new Date(time + ms).toISOString();
    return (await figures<{ why: { dimensions: Reason }[] }>(account.id, `query AccessWhy($account: string!, $ray: string!, $since: Time!, $until: Time!) {
      viewer { accounts(filter: { accountTag: $account }) {
        why: accessLoginRequestsAdaptiveGroups(limit: 1, filter: { cfRayId: $ray, datetime_geq: $since, datetime_leq: $until }) { count dimensions { isSuccessfulLogin approvingPolicyId hasWarpEnabled hasGatewayEnabled hasExistingJWT mtlsStatus mtlsCommonName country deviceId serviceTokenId } }
      } }
    }`, { ray: a.ray_id, since: near(-600_000), until: near(600_000) }))?.why[0]?.dimensions ?? null;
  }, { enabled: Number.isFinite(time) });
  const link = (text: string, to: string[]) => <button type="button" className="link" onClick={() => { onClose(); go(...to); }}>{text}</button>;
  const facts: [string, React.ReactNode][] = [
    ['Person', user ? link(a.user_email!, ['access', 'users', user.id]) : a.user_email || 'A program'], ['Application', a.app_uid ? link(name, ['access', 'apps', a.app_uid]) : name], ...(a.app_domain && a.app_domain !== name ? [['Address', a.app_domain] as [string, string]] : []), ['Event', eventName(a.action)], ['Login method', way(a)],
    ['IP address', a.ip_address ?? dash], ...(placeOf(a) && !why.data?.country ? [['Country', placeOf(a)] as [string, string]] : []), ...moreFacts(a), ['Ray ID', a.ray_id],
  ];
  return (
    <Dialog wide title={clock(a.created_at)} onClose={onClose} footer={<><span className="row left"><Button disabled={!onNewer} onClick={onNewer}><ChevronLeft size={14} /> Newer</Button><Button disabled={!onOlder} onClick={onOlder}>Older <ChevronRight size={14} /></Button></span><Button onClick={() => copy(JSON.stringify(a, null, 2), 'JSON copied')}>Copy as JSON</Button><Button kind="primary" onClick={onClose}>Close</Button></>}>
      <div><Badge status={a.allowed ? 'success' : 'failed'} label={a.allowed ? 'Let in' : 'Refused'} /></div>
      <dl className="kv-list">{facts.map(([label, value]) => <div key={label} style={{ display: 'contents' }}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
      <section className="rule-part">
        <h3>{a.allowed ? 'Why it worked' : 'Why it was refused'}</h3>
        {why.data ? <dl className="kv-list">{reasons(why.data, (id) => policies?.find((p: Row) => p.id === id)?.name).map(([label, value]) => <div key={label} style={{ display: 'contents' }}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
          : <p className="small muted">{why.isLoading ? 'Looking for more about it.' : why.error ? `Cloudflare did not say more. ${why.error.message}` : 'Cloudflare kept no more about this attempt. It writes down only a sample of them.'}</p>}
      </section>
    </Dialog>
  );
}
