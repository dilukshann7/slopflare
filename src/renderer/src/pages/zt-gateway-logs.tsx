import { useInfiniteQuery } from '@tanstack/react-query';
import { ChevronLeft, ChevronRight, Plus } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useAccount } from '../lib/account';
import { copy, type CfError } from '../lib/api';
import { ANALYTICS } from '../lib/data-metrics';
import type { Filter } from '../lib/filters';
import { dash, num } from '../lib/format';
import { rangeOf, type RangeId } from '../lib/ranges';
import type { Row } from '../lib/resource';
import { go } from '../lib/route';
import { permissionName } from '../lib/token';
import type { LogKind } from '../lib/zt-gateway';
import { isHidden } from '../lib/zt-figures';
import { detailOf, factsOf, isPerson, keyOf, loadLog, LOG_KINDS, LOG_PAGE, logFields, personIn, resultOf, startFrom, subjectOf, together } from '../lib/zt-logs';
import { inOrder, type Policy } from '../lib/zt-policy';
import { RangePicker } from '../ui/figures';
import { Filters } from '../ui/filters';
import { Async, Badge, Button, Card, Dialog, Empty, Segmented } from '../ui/kit';
import { useResource } from '../ui/resource';
import { allCountries } from '../ui/rule-editor';
import { Facts, loggedText, PII, RULES, useGatewayNames, useLogging } from './zt-gateway-parts';
import { PolicyDialog } from './zt-policy-form';

const RANGES: RangeId[] = ['1h', '24h', '7d', '30d'];
const clock = (time?: string, full?: boolean) => { if (!time) return dash; const t = new Date(time), day: Intl.DateTimeFormatOptions = !full && t.toDateString() === new Date().toDateString() ? {} : { month: 'short', day: 'numeric' }; return t.toLocaleString(undefined, { ...day, hour: '2-digit', minute: '2-digit', second: '2-digit' }); };

/** Filters from another page. They are personal, so they never stand in the address. */
let wanted: { kind: LogKind; filters: Filter[] } | undefined;
/** The period that was chosen last. It stays until the app is closed. */
let period: RangeId = '24h';
export function openLog(kind: LogKind, filters: Filter[], range: RangeId) { wanted = { kind, filters }; period = range; go('gateway', 'logs', kind); }

/** The part of Gateway with its three logs. */
export function GatewayLogs({ id }: { id?: string }) {
  const kind = LOG_KINDS.find(([k]) => k === id)?.[0] ?? 'dns', logging = useLogging();
  const off = logging.data && loggedText(logging.data, kind);
  return (
    <div className="stack">
      {off && <div className="note-box"><div>{off} <button type="button" className="link go" onClick={() => go('gateway', 'settings')}>Change this</button></div></div>}
      <GatewayLog key={kind} kind={kind} head={<Segmented label="Log" value={kind} onChange={(k) => go('gateway', 'logs', k)} options={LOG_KINDS} />} />
    </div>
  );
}

/**
 * What people looked up and opened, newest first. It is loaded only while it is on screen, and nothing of it is
 * kept afterwards. Cloudflare searches, not this app.
 */
export function GatewayLog({ kind, policy, head }: { kind: LogKind; /** Only what this policy decided. */ policy?: string; head?: React.ReactNode }) {
  const account = useAccount(), [range, setChosen] = useState(period), setRange = (next: RangeId) => { period = next; setChosen(next); };
  const [filters, setFilters] = useState<Filter[]>(() => (wanted?.kind === kind && !policy ? wanted.filters : [])), [open, setOpen] = useState<number | null>(null), [making, setMaking] = useState<Row | null>(null);
  useEffect(() => { wanted = undefined; }, []);
  const loaded = useResource(RULES).query.data?.rows as Policy[] | undefined, rules = loaded ?? [], lost = loaded ? 'A policy that is gone' : 'A policy', names = useGatewayNames(kind === 'dns' ? ['locations'] : []), policies = inOrder(rules, kind).map((p): [string, string] => [p.id, p.name]);
  const asked = [...filters, ...(policy ? [{ field: 'policy', op: 'is', value: policy } as Filter] : [])];
  const query = useInfiniteQuery<{ rows: Row[]; since: string; until: string }, CfError, Row[], unknown[], { since: string; until: string } | undefined>({
    queryKey: ['gateway-log', account.id, kind, range, asked], gcTime: 0,
    queryFn: async ({ pageParam }) => { const { since, until } = pageParam ?? rangeOf(range); return { rows: await loadLog(account.id, kind, { since, until }, asked), since, until }; },
    initialPageParam: undefined,
    // The next page begins with the time at which this one ends, because several entries can have the same.
    getNextPageParam: ({ rows, since, until }) => { const last = rows.at(-1)?.datetime; return rows.length < LOG_PAGE || !last || last === until ? undefined : { since, until: last }; },
    select: (data) => together(kind, data.pages.map((p) => p.rows)),
    placeholderData: (old, before) => (before?.queryKey[2] === kind ? old : undefined),
  });
  const rows = query.data ?? [], at = open !== null ? rows[open] : undefined, hidden = rows.some((r) => isHidden(r.email)), ruleOf = (r: Row) => rules.find((p) => p.id === (r.policyId || r.ruleId));
  const fields = logFields(kind, { policies, places: names.locations ?? [], countries: allCountries() }, policy);
  return (
    <div className="stack">
      <div className="row wrap">{head}<RangePicker value={range} onChange={setRange} options={RANGES} /><Filters fields={fields} value={filters} onChange={setFilters} /></div>
      <Card title={<><h2>{LOG_KINDS.find(([k]) => k === kind)![1]}</h2>{rows.length > 0 && <span className="count">{num(rows.length)}{query.hasNextPage && '+'}</span>}</>}>
        <Async query={query} rows={8} needs={ANALYTICS}>
          {() => !rows.length ? (
            filters.length ? <Empty title="Nothing matches" action={<Button onClick={() => setFilters([])}>Clear filters</Button>}>Choose a longer period, or fewer filters.</Empty>
              : <Empty title="Nothing in this period">{policy ? 'This policy did not decide anything.' : 'As soon as devices or offices send their traffic through Gateway, you see here what was allowed and what was blocked.'} Cloudflare keeps the log for one day on the Free plan, and for 30 days on most others.</Empty>
          ) : (
            <div className="table-wrap zg-log">
              <table>
                <thead><tr><th>Time</th><th>{{ dns: 'Domain', http: 'Website', l4: 'Server' }[kind]}</th><th>Result</th>{!policy && <th>Policy</th>}<th>Person</th></tr></thead>
                <tbody>{rows.map((r, i) => {
                  const result = resultOf(kind, r);
                  return (
                    <tr key={keyOf(kind, r)}>
                      <td><button type="button" className="link" onClick={() => setOpen(i)}>{clock(r.datetime)}</button></td>
                      <td><div className="cell" title={subjectOf(kind, r)}>{subjectOf(kind, r)}</div><div className="small faint cell" title={detailOf(kind, r)}>{detailOf(kind, r)}</div></td>
                      <td><Badge status={result.status} label={result.label} /></td>
                      {!policy && <td><div className="cell">{ruleOf(r)?.name ?? (r.policyId || r.ruleId ? lost : <span className="faint">None</span>)}</div></td>}
                      <td><div className="cell" title={r.email}>{personIn(r)}</div></td>
                    </tr>
                  );
                })}</tbody>
              </table>
            </div>
          )}
        </Async>
        {rows.length > 0 && <div className="table-foot"><span>{hidden ? `Names and IP addresses are hidden. To see them, add the permission “${permissionName(PII)}” to your API token.` : 'Only shown here, and not kept on this computer.'}</span>{query.hasNextPage && <Button busy={query.isFetchingNextPage} onClick={() => query.fetchNextPage()}>Load more</Button>}</div>}
      </Card>
      {at && <Entry key={open} kind={kind} entry={at} rule={ruleOf(at)} lost={lost} onMake={() => { setOpen(null); setMaking(at); }} onClose={() => setOpen(null)} onNewer={open! > 0 ? () => setOpen(open! - 1) : undefined} onOlder={open! < rows.length - 1 ? () => setOpen(open! + 1) : undefined} />}
      {making && <PolicyDialog start={{ kind, action: resultOf(kind, making).status === 'blocked' ? 'allow' : 'block', name: `${resultOf(kind, making).status === 'blocked' ? 'Allow' : 'Block'} ${subjectOf(kind, making)}`, conditions: startFrom(kind, making) }} onSaved={(id) => go('gateway', 'rules', id)} onClose={() => setMaking(null)} />}
    </div>
  );
}

function Entry({ kind, entry: r, rule, lost, onMake, onClose, onNewer, onOlder }: { kind: LogKind; entry: Row; rule?: Policy; /** Stands for a policy that is not in the list. */ lost: string; onMake: () => void; onClose: () => void; onNewer?: () => void; onOlder?: () => void }) {
  const names = useGatewayNames(['content', 'security', 'locations', ...(kind === 'dns' ? [] : ['apps', 'networks'] as const), ...(kind === 'http' ? ['profiles'] as const : [])]), result = resultOf(kind, r), blocked = result.status === 'blocked';
  const find = (list: [string, string][] | null | undefined, id: string) => list?.find(([x]) => x === id)?.[1];
  const facts = factsOf(kind, r, { category: (id) => find(names.content, id) ?? find(names.security, id) ?? `Kind ${id}`, app: (id) => find(names.apps, id) ?? `App ${id}`, place: (id) => find(names.locations, id) ?? id, profile: (id) => find(names.profiles, id) ?? id, network: (id) => find(names.networks, id) ?? id });
  const link = (text: string, to: string[]) => <button type="button" className="link" onClick={() => { onClose(); go(...to); }}>{text}</button>, device = r.deviceId && !isHidden(r.deviceId) ? r.deviceId : undefined;
  return (
    <Dialog wide title={clock(r.datetime, true)} onClose={onClose} footer={<><span className="row left"><Button disabled={!onNewer} onClick={onNewer}><ChevronLeft size={14} /> Newer</Button><Button disabled={!onOlder} onClick={onOlder}>Older <ChevronRight size={14} /></Button></span><Button onClick={() => copy(JSON.stringify(r, null, 2), 'JSON copied')}>Copy as JSON</Button><Button onClick={onMake}><Plus size={14} /> {blocked ? 'Allow this' : 'Block this'}</Button><Button kind="primary" onClick={onClose}>Close</Button></>}>
      <div className="ac-lead"><Badge status={result.status} label={result.label} /> <b className="break">{subjectOf(kind, r)}</b></div>
      <Facts list={[['Policy', rule ? link(rule.name, ['gateway', 'rules', rule.id]) : r.policyId || r.ruleId ? lost : 'None fitted'], ...(result.why ? [['Why', result.why] as [string, string]] : []), ['Person', isPerson(r) ? r.email : personIn(r)], ...(device ? [['Device', link('Show the device', ['devices', 'devices', device])] as [string, React.ReactNode]] : [])]} />
      {facts.filter(([, list]) => list.length).map(([title, list]) => <section key={title} className="rule-part"><h3>{title}</h3><Facts list={list} /></section>)}
    </Dialog>
  );
}
