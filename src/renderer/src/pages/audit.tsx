import { useInfiniteQuery } from '@tanstack/react-query';
import { ArrowRight, ArrowUpRight, Download, FileClock } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useAccount, useZones } from '../lib/account';
import { auditFields, bounds, CONTEXTS, courseOf, crowd, differences, failures, FIRST_FILTERS, isoDay, KINDS, listQuery, loadAudit, loadSeen, namesOf, personOf, PRESETS, settle, signedIn, subject, titleOf, unknownToFigures, whenProblem, words, type AuditEntry, type Known, type When } from '../lib/audit';
import { bridge, call, copy, enc, explain, get, useApi, type CfError } from '../lib/api';
import { ANALYTICS } from '../lib/data-metrics';
import { withFilter, type Filter } from '../lib/filters';
import { ago, dash, dateTime, num, percent } from '../lib/format';
import { useKept } from '../lib/kept';
import { top } from '../lib/ranges';
import { toCsv } from '../lib/resource';
import { go } from '../lib/route';
import { statusName } from '../lib/zone-names';
import { BarList } from '../ui/chart';
import { Figures } from '../ui/figures';
import { Filters } from '../ui/filters';
import { Async, Badge, Button, Card, Dialog, Empty, Page, SearchBox, Segmented, Tabs } from '../ui/kit';
import { toast } from '../ui/toast';
import { Trend } from '../ui/trend';
import './network.css';
import './audit.css';

interface Batch {
  items: AuditEntry[];
  next?: { cursor: string; since: string; before: string };
}
const NEEDS = 'Account Settings';
/** An export stops here, so that it always ends. */
const MAX_EXPORT = 10_000;

type Part = 'entries' | 'figures';
const PARTS: [Part, string][] = [['entries', 'Entries'], ['figures', 'Who and what']];

export function AuditLog({ tab }: { tab?: string }) {
  const account = useAccount(), part = PARTS.find(([id]) => id === tab)?.[0] ?? 'entries';
  // What was searched for stays while another page is open.
  const [{ when, filters }, keep] = useKept<{ when: When; filters: Filter[] }>(['audit-view', account.id], { when: { days: 7 }, filters: FIRST_FILTERS });
  const setWhen = (next: When) => keep((old) => ({ ...old, when: next })), setFilters = (list: Filter[]) => keep((old) => ({ ...old, filters: settle(list) }));
  const own = 'from' in when, wrong = whenProblem(when), today = isoDay(Date.now());
  const zones = useZones().data, areas = useApi(['audit-areas', account.id], () => get<{ label: string; value: string; products?: { label: string; value: string }[] }[]>(`/accounts/${account.id}/logs/audit/product_categories`));
  const fields = useMemo(() => auditFields({
    areas: (areas.data ?? []).map((a) => [a.value, a.label]),
    products: [...new Map((areas.data ?? []).flatMap((a) => a.products ?? []).map((p): [string, string] => [p.value, p.label]))].sort((a, b) => a[1].localeCompare(b[1])),
    zones: (zones ?? []).map((z) => [z.name, z.name]),
    suggest: (field) => () => loadSeen(account.id, field),
  }), [areas.data, zones, account.id]);
  const props = { when, filters, setFilters, setWhen };
  return (
    <Page title="Audit log" sub="Who changed what in this account, and when." part={part === 'entries' ? undefined : 'Who and what'} actions={<Button onClick={() => bridge.openExternal(`https://dash.cloudflare.com/${account.id}/audit-log`)}><ArrowUpRight size={14} /> Open in Cloudflare</Button>}>
      <Segmented label="Show" value={part} onChange={(id) => go('audit', ...(id === 'entries' ? [] : [id]))} options={PARTS} />
      <div className="row wrap audit-tools">
        <Segmented label="Time" value={own ? 'own' : String(when.days)} onChange={(id) => setWhen(id === 'own' ? { from: isoDay(Date.now() - 6 * 86_400_000), to: today } : { days: Number(id) })} options={PRESETS} />
        {own && (
          <span className="row audit-dates">
            <input type="date" aria-label="From" value={when.from} max={today} onChange={(e) => setWhen({ ...when, from: e.target.value })} /> to <input type="date" aria-label="To" value={when.to} max={today} onChange={(e) => setWhen({ ...when, to: e.target.value })} />
          </span>
        )}
        <Filters fields={fields} value={filters} onChange={setFilters} />
        {wrong && <span className="form-error" role="alert">{wrong}</span>}
      </div>
      {!wrong && <><Course {...props} />{part === 'entries' ? <Entries {...props} /> : <Rankings {...props} />}</>}
    </Page>
  );
}

interface Props { when: When; filters: Filter[]; setFilters: (list: Filter[]) => void; setWhen: (when: When) => void }

/* ---------- Figures ---------- */

function useFigures({ when, filters }: Props) {
  const account = useAccount(), lost = unknownToFigures(filters).length > 0;
  return { lost, query: useApi(['audit-figures', account.id, when, filters], () => loadAudit(account.id, when, filters), { keep: true, enabled: !lost }) };
}
const NotHere = () => <p className="ai-quiet">Cloudflare cannot count by domain, IP address, area or Ray ID, so there are no figures for these filters.</p>;

/** How much was changed over time. A click on a day looks closer at it. */
function Course(props: Props) {
  const { query, lost } = useFigures(props);
  if (lost) return <NotHere />;
  return (
    <Figures query={query} what="how much was changed" needs={ANALYTICS}>
      {(data) => {
        const all = data.all[0];
        if (!all?.count) return null;
        const failed = failures(data.points), { unit, points } = data.slots;
        return (
          <div className={query.isPlaceholderData ? 'stale' : ''}>
            <Trend title={props.filters.some((f) => f.field === 'action' && f.op === 'not' && f.value === 'view') ? 'Changes' : 'Actions'} icon={FileClock} value={num(all.count)} wide bars points={namesOf(data.slots)}
              note={`By ${num(all.uniq.actors)} ${all.uniq.actors === 1 ? 'person or program' : 'people and programs'}${all.uniq.products ? ` in ${num(all.uniq.products)} product${all.uniq.products === 1 ? '' : 's'}` : ''}. ${failed ? `${percent(failed, all.count)} failed.` : 'None failed.'}`}
              lines={[{ name: 'Worked', values: courseOf(data, false) }, { name: 'Failed', values: courseOf(data, true), color: 'var(--bad)' }]}
              onPick={unit === 'hour' ? undefined : (i) => { const day = (t: number) => new Date(t).toISOString().slice(0, 10); props.setWhen({ from: day(points[i]), to: day(points[i] + data.slots.step - 86_400_000) }); }} />
          </div>
        );
      }}
    </Figures>
  );
}

function Rankings(props: Props) {
  const { query, lost } = useFigures(props), { filters, setFilters } = props;
  const pick = (field: string) => ({ id }: { id?: string }) => { if (id) setFilters(withFilter(filters, { field, op: 'is', value: id })); };
  if (lost) return null;
  return (
    <Async query={query} bare rows={6} needs={ANALYTICS}>
      {({ all, people, products, kinds, types, ways, failed }) => !all[0]?.count ? <Card><Empty title="Nothing fits">Change the filters, or choose a longer time.</Empty></Card> : (
        <div className="stack">
          <div className="bar-lists">
            <BarList title="Who" items={crowd(people)} empty="Nobody." onPick={({ id }) => { const at = id.indexOf(' '); if (at > 0) setFilters(withFilter(filters, { field: id.slice(0, at), op: 'is', value: id.slice(at + 1) })); }} />
            <BarList title="Products" items={top(products, (g) => words(g.dimensions.resourceProduct) || 'Unknown', (g) => g.count, (g) => g.dimensions.resourceProduct)} empty="None." onPick={pick('product')} />
            <BarList title="Kinds of change" items={top(kinds, (g) => KINDS[g.dimensions.actionType] ?? (words(g.dimensions.actionType) || 'Unknown'), (g) => g.count, (g) => g.dimensions.actionType)} empty="None." onPick={pick('action')} />
            <BarList title="Types of items" items={top(types, (g) => words(g.dimensions.resourceType) || 'Unknown', (g) => g.count, (g) => g.dimensions.resourceType)} empty="None." onPick={pick('type')} />
            <BarList title="Signed in with" items={top(ways, (g) => CONTEXTS[g.dimensions.actorContext] ?? 'Cloudflare itself', (g) => g.count, (g) => g.dimensions.actorContext)} empty="None." onPick={pick('way')} />
            <BarList title="Why it failed" items={top(failed, (g) => statusName(g.dimensions.rawStatusCode), (g) => g.count, (g) => String(g.dimensions.rawStatusCode || ''))} empty="Nothing failed." onPick={pick('status')} />
          </div>
          <p className="small muted">A click on a bar shows only that. Days are those of UTC.</p>
        </div>
      )}
    </Async>
  );
}

/* ---------- The list ---------- */

function Entries({ when, filters, setFilters }: Props) {
  const account = useAccount(), [text, setText] = useState(''), [open, setOpen] = useState<AuditEntry | null>(null), [exporting, setExporting] = useState(false);
  const load = async (from: Batch['next'], limit: number): Promise<Batch> => {
    // A cursor belongs to the time that it was made for.
    const { since, before, cursor } = from ?? { ...bounds(when), cursor: undefined };
    const res = await call<AuditEntry[]>({ path: `/accounts/${account.id}/logs/audit`, query: { since, before, direction: 'desc', limit, cursor, ...listQuery(filters) } });
    const items = res.result ?? [], next = res.resultInfo?.cursor;
    return { items, next: next && items.length ? { cursor: next, since, before } : undefined };
  };
  const query = useInfiniteQuery<Batch, CfError, Batch[], unknown[], Batch['next']>({
    queryKey: ['audit', account.id, when, filters],
    queryFn: ({ pageParam }) => load(pageParam, 100),
    initialPageParam: undefined,
    getNextPageParam: (last) => last.next,
    select: (data) => data.pages,
    placeholderData: (old) => old,
  });
  const items = query.data?.flatMap((p) => p.items) ?? [];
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

  const filtered = filters.length > 0;
  return (
    <>
      <Card title={<><h2>Entries</h2>{items.length > 0 && <span className="count">{num(shown.length)}{query.hasNextPage && '+'}</span>}</>} actions={items.length > 0 && <><SearchBox value={text} onChange={setText} placeholder="Search loaded entries" /><Button busy={exporting} onClick={exportCsv}>{!exporting && <Download size={14} />} Export CSV</Button></>}>
        <Async query={query} rows={8} needs={NEEDS}>
          {() => (
            <>
              {!shown.length ? (
                <Empty title={items.length ? `Nothing matches “${text}”` : filtered ? 'No entry fits these filters' : 'Nothing happened in this time'} action={items.length ? <Button onClick={() => setText('')}>Clear search</Button> : filtered && <Button onClick={() => setFilters([])}>Clear filters</Button>}>
                  {items.length > 0 && query.hasNextPage && 'Only the loaded entries were searched. A filter looks at all of them.'}
                </Empty>
              ) : (
                <div className="table-wrap">
                  <table>
                    <thead><tr><th>When</th><th>Person</th><th>Change</th><th>On</th><th>Result</th></tr></thead>
                    <tbody>{shown.map((e) => (
                      <tr key={e.id}>
                        <td className="audit-time"><div>{dateTime(e.action.time)}</div><div className="small faint">{ago(e.action.time)}</div></td>
                        <td><div className="cell" title={personOf(e)}>{personOf(e)}</div>{(signedIn(e) || e.actor?.ip_address) && <div className="small faint cell" title={e.actor?.ip_address}>{signedIn(e) || e.actor?.ip_address}</div>}</td>
                        <td><div className="cell"><button className="link" onClick={() => setOpen(e)}>{titleOf(e)}</button></div></td>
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
      {open && <Entry key={open.id} entry={open} onOpen={setOpen} onClose={() => setOpen(null)} onFilter={(filter) => { setFilters(withFilter(filters, filter)); setOpen(null); }} />}
    </>
  );
}

/* ---------- One entry ---------- */

function Entry({ entry: e, onOpen, onFilter, onClose }: { entry: AuditEntry; onOpen: (entry: AuditEntry) => void; onFilter: (filter: Filter) => void; onClose: () => void }) {
  const [tab, setTab] = useState<'details' | 'history'>('details'), json = JSON.stringify(e, null, 2);
  const facts: [string, string | number | undefined, 'mono'?, Filter?][] = [
    ['Time', dateTime(e.action.time)],
    ['Person', personOf(e), undefined, e.actor?.email ? { field: 'person', op: 'is', value: e.actor.email } : undefined],
    ['Signed in with', signedIn(e)],
    ['IP address', e.actor?.ip_address, 'mono', e.actor?.ip_address ? { field: 'ip', op: 'is', value: e.actor.ip_address } : undefined],
    ['On', subject(e).join(', ')],
    ['Item ID', e.resource?.id, 'mono', e.resource?.id ? { field: 'item', op: 'is', value: e.resource.id } : undefined],
    ['Request', [e.raw?.method, e.raw?.uri].filter(Boolean).join(' '), 'mono'],
    ['HTTP status', e.raw?.status_code],
    ['Program', e.raw?.user_agent],
    ['Ray ID', e.raw?.cf_ray_id, 'mono'],
  ];
  return (
    <Dialog wide title={titleOf(e)} onClose={onClose} footer={<><Button className="left" onClick={() => copy(json, 'JSON copied')}>Copy as JSON</Button><Button kind="primary" onClick={onClose}>Close</Button></>}>
      <Tabs tabs={[['details', 'Details'], ['history', 'History of this item']]} value={tab} onChange={setTab} />
      {tab === 'history' ? <History entry={e} onOpen={onOpen} /> : (
        <>
          {e.action.result && <div><Badge status={e.action.result} /></div>}
          <dl className="kv-list">{facts.filter(([, value]) => value).map(([label, value, mono, filter]) => <div key={label} style={{ display: 'contents' }}><dt>{label}</dt><dd className={mono ?? ''}>{value} {filter && <button type="button" className="link audit-only" onClick={() => onFilter(filter)}>Show only this</button>}</dd></div>)}</dl>
          <div className="inset"><pre style={{ padding: 0, maxHeight: 260 }}>{json}</pre></div>
        </>
      )}
    </Dialog>
  );
}

/** Other changes of the same item, and what differs between one of them and this one. */
function History({ entry: e, onOpen }: { entry: AuditEntry; onOpen: (entry: AuditEntry) => void }) {
  const account = useAccount(), [picked, setPicked] = useState<string | null>(null);
  const query = useApi(['audit-history', account.id, e.id], async () => {
    const res = await call<AuditEntry[]>({ path: `/accounts/${account.id}/logs/audit/${enc(e.id)}/history`, query: { action_time: e.action.time, ...bounds({ days: 365 }), direction: 'desc', limit: 50 } });
    return { items: (res.result ?? []).filter((x) => x.id !== e.id), known: (res.resultInfo as { history_status?: Known } | undefined)?.history_status };
  });
  return (
    <Async query={query} rows={4} bare needs={NEEDS}>
      {({ items, known }) => {
        if (known === 'unavailable') return <Empty title="No history for this entry">Cloudflare does not know which item it belongs to. That is so for some of its own changes.</Empty>;
        if (!items.length) return <Empty title="This is the only change of this item">Cloudflare found no other one in the last 12 months.</Empty>;
        // At first with the change directly before it.
        const other = items.find((x) => x.id === picked) ?? items.find((x) => x.action.time < e.action.time) ?? items[0], changed = differences(e, other), later = other.action.time > e.action.time;
        return (
          <div className="stack">
            {known === 'approximate' && <p className="note-box">Cloudflare could not tell exactly which item this is, so other items of the same kind can be in the list.</p>}
            <div className="audit-history" role="group" aria-label="Changes of this item">
              {items.map((x) => (
                <button key={x.id} type="button" className="audit-change" aria-pressed={x.id === other.id} onClick={() => setPicked(x.id)}>
                  <span><b>{titleOf(x)}</b>{x.action.result === 'failure' && <Badge status="failure" />}</span><small>{dateTime(x.action.time)} by {personOf(x)}</small>
                </button>
              ))}
            </div>
            <div className="row between wrap">
              <h3>{later ? 'What changed after this entry' : 'What changed since then'}</h3><Button onClick={() => onOpen(other)}>Open that entry <ArrowRight size={14} /></Button>
            </div>
            {!changed ? <p className="muted">Cloudflare did not keep the content of both changes, so they cannot be compared.</p> : !changed.length ? <p className="muted">The content of both changes is the same.</p> : (
              <div className="table-wrap audit-compare">
                <table>
                  <thead><tr><th>Field</th><th>{later ? 'In this entry' : 'Then'}</th><th>{later ? 'Afterwards' : 'In this entry'}</th></tr></thead>
                  <tbody>{changed.map((d) => <tr key={d.field}><td className="mono">{d.field}</td><td>{d.before === undefined ? <span className="faint">Not there</span> : <del>{d.before || 'Empty'}</del>}</td><td>{d.after === undefined ? <span className="faint">Not there</span> : <ins>{d.after || 'Empty'}</ins>}</td></tr>)}</tbody>
                </table>
              </div>
            )}
          </div>
        );
      }}
    </Async>
  );
}
