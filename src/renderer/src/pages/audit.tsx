import { useInfiniteQuery } from '@tanstack/react-query';
import { Download } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useAccount } from '../lib/account';
import { bridge, call, copy, explain, type CfError } from '../lib/api';
import { ago, dash, dateTime, num } from '../lib/format';
import { toCsv } from '../lib/resource';
import { Async, Badge, Button, Card, Dialog, Empty, Page, SearchBox, Segmented } from '../ui/kit';
import { toast } from '../ui/toast';
import './network.css';

interface AuditEntry {
  id: string;
  action: { description?: string; result?: string; time: string; type?: string };
  actor?: { email?: string; type?: string; id?: string; context?: string; token_id?: string; token_name?: string; ip_address?: string };
  resource?: { product?: string; type?: string; id?: string; scope?: unknown };
  raw?: { cf_ray_id?: string; method?: string; status_code?: number; uri?: string; user_agent?: string };
  zone?: { name?: string };
}

interface Batch {
  items: AuditEntry[];
  next?: { cursor: string; since: string; before: string };
}

type Days = '1' | '7' | '30' | '90';
const KINDS: [string, string][] = [['', 'All changes'], ['create', 'Created'], ['update', 'Updated'], ['delete', 'Deleted'], ['view', 'Viewed']];
const ACTORS: Record<string, string> = { account: 'Account token', cloudflare_admin: 'Cloudflare staff', delegated_service: 'Cloudflare service', system: 'Cloudflare system', user: 'User' };
const CONTEXTS: Record<string, string> = { api: 'API', api_key: 'Global API key', api_token: 'API token', dash: 'Dashboard', oauth: 'Connected app', origin_ca_key: 'Origin CA key' };
/** An export stops here, so that it always ends. */
const MAX_EXPORT = 10_000;

const personOf = (e: AuditEntry) => e.actor?.email || e.actor?.token_name || ACTORS[e.actor?.type ?? ''] || 'Unknown';
/** The filter that finds everything this person did, as "parameter value". */
const filterOf = ({ actor }: AuditEntry) => (actor?.email ? `actor_email ${actor.email}` : actor?.token_name ? `actor_token_name ${actor.token_name}` : actor?.type ? `actor_type ${actor.type}` : '');
const words = (s?: string) => (s ?? '').replace(/_/g, ' ');
/** What was changed, from the most to the least specific. */
const subject = (e: AuditEntry) => [e.zone?.name, words(e.resource?.product), words(e.resource?.type)].filter(Boolean);
const signedIn = (e: AuditEntry) => [CONTEXTS[e.actor?.context ?? ''], e.actor?.email && e.actor.token_name].filter(Boolean).join(': ');

export function AuditLog() {
  const account = useAccount();
  const [days, setDays] = useState<Days>('7');
  const [result, setResult] = useState('');
  const [kind, setKind] = useState('');
  const [person, setPerson] = useState('');
  const [people, setPeople] = useState<Record<string, string>>({});
  const [text, setText] = useState('');
  const [open, setOpen] = useState<AuditEntry | null>(null);
  const [exporting, setExporting] = useState(false);

  const split = person.indexOf(' ');
  // Reading is logged too. Like Cloudflare's dashboard, leave it out unless it is asked for.
  const filters = { action_result: result, ...(kind ? { action_type: kind } : { 'action_type.not': 'view' }), ...(person ? { [person.slice(0, split)]: person.slice(split + 1) } : {}) };
  const load = async (from: Batch['next'], limit: number): Promise<Batch> => {
    const now = Date.now();
    // A cursor belongs to the period that it was made for.
    const { since, before, cursor } = from ?? { since: new Date(now - Number(days) * 86_400_000).toISOString(), before: new Date(now).toISOString(), cursor: undefined };
    const res = await call<AuditEntry[]>({ path: `/accounts/${account.id}/logs/audit`, query: { since, before, direction: 'desc', limit, cursor, ...filters } });
    const items = res.result ?? [], next = res.resultInfo?.cursor;
    return { items, next: next && items.length ? { cursor: next, since, before } : undefined };
  };
  const query = useInfiniteQuery<Batch, CfError, Batch[], unknown[], Batch['next']>({
    queryKey: ['audit', account.id, days, result, kind, person],
    queryFn: ({ pageParam }) => load(pageParam, 100),
    initialPageParam: undefined,
    getNextPageParam: (last) => last.next,
    select: (data) => data.pages,
    placeholderData: (old) => old,
  });
  const items = query.data?.flatMap((p) => p.items) ?? [];

  // Everybody seen so far stays in the list, or choosing one person would remove the others.
  useEffect(() => {
    const seen = Object.fromEntries((query.data ?? []).flatMap((p) => p.items).filter(filterOf).map((e) => [filterOf(e), personOf(e)]));
    setPeople((old) => (Object.keys(seen).every((k) => k in old) ? old : { ...old, ...seen }));
  }, [query.data]);

  const search = text.toLowerCase().trim();
  const matches = (list: AuditEntry[]) => list.filter((e) => !search || JSON.stringify(e).toLowerCase().includes(search));
  const shown = matches(items);

  const exportCsv = async () => {
    setExporting(true);
    try {
      const all: AuditEntry[] = [];
      let at: Batch['next'];
      do {
        const batch = await load(at, 1000);
        all.push(...batch.items);
        at = batch.next;
      } while (at && all.length < MAX_EXPORT);
      const rows = matches(all).map((e) => [e.action.time, personOf(e), signedIn(e), e.actor?.ip_address, e.action.description, e.action.type, e.action.result, e.resource?.product, e.resource?.type, e.resource?.id, e.zone?.name, e.raw?.method, e.raw?.uri, e.raw?.status_code]);
      const saved = await bridge.saveText(toCsv([['Time', 'Person', 'Signed in with', 'IP address', 'Change', 'Kind', 'Result', 'Product', 'Item type', 'Item ID', 'Domain', 'Method', 'Request', 'Status'], ...rows]), `audit-log-${new Date().toISOString().slice(0, 10)}.csv`);
      if (saved?.ok) toast.ok(`${at ? `Saved the newest entries only, ${num(rows.length)} of them, ` : `Saved ${num(rows.length)} entries `}to ${saved.path}`);
      else if (saved) toast.error(saved.error ?? 'Could not save the file');
    } catch (e) {
      toast.error(explain(e, 'Account Settings Read'));
    }
    setExporting(false);
  };

  const filtered = !!(result || kind || person);
  return (
    <Page title="Audit log" sub="Who changed what in this account, and when.">
      <div className="row wrap audit-tools">
        <Segmented<Days> label="Time range" value={days} onChange={setDays} options={[['1', '24 hours'], ['7', '7 days'], ['30', '30 days'], ['90', '90 days']]} />
        <select aria-label="Kind of change" value={kind} onChange={(e) => setKind(e.target.value)}>{KINDS.map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select>
        <select aria-label="Result" value={result} onChange={(e) => setResult(e.target.value)}><option value="">Any result</option><option value="success">Success</option><option value="failure">Failure</option></select>
        <select aria-label="Person" value={person} onChange={(e) => setPerson(e.target.value)}>
          <option value="">Everyone</option>
          {Object.entries(people).sort((a, b) => a[1].localeCompare(b[1])).map(([id, name]) => <option key={id} value={id}>{name}</option>)}
        </select>
      </div>
      <Card title={<><h2>Entries</h2>{items.length > 0 && <span className="count">{num(shown.length)}{query.hasNextPage && '+'}</span>}</>} actions={items.length > 0 && <><SearchBox value={text} onChange={setText} placeholder="Search loaded entries" /><Button busy={exporting} onClick={exportCsv}>{!exporting && <Download size={14} />} Export CSV</Button></>}>
        <Async query={query} rows={8} needs="Account Settings">
          {() => (
            <>
              {!shown.length ? (
                <Empty title={items.length ? `Nothing matches “${text}”` : filtered ? 'No entry fits these filters' : 'Nothing happened in this period'} action={items.length ? <Button onClick={() => setText('')}>Clear search</Button> : filtered && <Button onClick={() => { setResult(''); setKind(''); setPerson(''); }}>Clear filters</Button>}>
                  {items.length > 0 && query.hasNextPage && 'Only the loaded entries were searched.'}
                </Empty>
              ) : (
                <div className="table-wrap">
                  <table>
                    <thead><tr><th>When</th><th>Person</th><th>Change</th><th>On</th><th>Result</th></tr></thead>
                    <tbody>{shown.map((e) => (
                      <tr key={e.id}>
                        <td className="audit-time"><div>{dateTime(e.action.time)}</div><div className="small faint">{ago(e.action.time)}</div></td>
                        <td><div className="cell" title={personOf(e)}>{personOf(e)}</div>{(signedIn(e) || e.actor?.ip_address) && <div className="small faint cell" title={e.actor?.ip_address}>{signedIn(e) || e.actor?.ip_address}</div>}</td>
                        <td><div className="cell"><button className="link" onClick={() => setOpen(e)}>{words(e.action.description || e.action.type) || 'Unknown change'}</button></div></td>
                        <td><div className="cell">{subject(e)[0] ?? dash}</div>{subject(e).length > 1 && <div className="small faint cell">{subject(e).slice(1).join(', ')}</div>}</td>
                        <td>{e.action.result ? <Badge status={e.action.result} /> : <span className="faint">{dash}</span>}</td>
                      </tr>
                    ))}</tbody>
                  </table>
                </div>
              )}
              {query.isFetchNextPageError && <p className="net-error audit-more" role="alert">{query.error.message}</p>}
              {query.hasNextPage && <div className="table-foot"><span>{num(items.length)} loaded</span><Button busy={query.isFetchingNextPage} onClick={() => query.fetchNextPage()}>Load more</Button></div>}
            </>
          )}
        </Async>
      </Card>
      {open && <Entry entry={open} onClose={() => setOpen(null)} />}
    </Page>
  );
}

function Entry({ entry: e, onClose }: { entry: AuditEntry; onClose: () => void }) {
  const json = JSON.stringify(e, null, 2);
  const facts: [string, string | number | undefined, 'mono'?][] = [
    ['Time', dateTime(e.action.time)],
    ['Person', personOf(e)],
    ['Signed in with', signedIn(e)],
    ['IP address', e.actor?.ip_address, 'mono'],
    ['On', subject(e).join(', ')],
    ['Item ID', e.resource?.id, 'mono'],
    ['Request', [e.raw?.method, e.raw?.uri].filter(Boolean).join(' '), 'mono'],
    ['HTTP status', e.raw?.status_code],
    ['Program', e.raw?.user_agent],
    ['Ray ID', e.raw?.cf_ray_id, 'mono'],
  ];
  return (
    <Dialog wide title={words(e.action.description || e.action.type) || 'Unknown change'} onClose={onClose} footer={<><Button className="left" onClick={() => copy(json, 'JSON copied')}>Copy as JSON</Button><Button kind="primary" onClick={onClose}>Close</Button></>}>
      {e.action.result && <div><Badge status={e.action.result} /></div>}
      <dl className="kv-list">{facts.filter(([, value]) => value).map(([label, value, mono]) => <div key={label} style={{ display: 'contents' }}><dt>{label}</dt><dd className={mono ?? ''}>{value}</dd></div>)}</dl>
      <div className="inset"><pre style={{ padding: 0, maxHeight: 260 }}>{json}</pre></div>
    </Dialog>
  );
}
