import { Activity, ArrowDownUp, Cpu, Download, HardDrive, Hourglass, Info, MemoryStick, Search, Table2, Timer } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { SECTIONS } from '../data/resources';
import { useAccount } from '../lib/account';
import { useApi } from '../lib/api';
import { gbSeconds, INCLUDED, stretch } from '../lib/compute-figures';
import { ANALYTICS, compares, delta, deltaNote, figures, level, today } from '../lib/data-metrics';
import { PLACES, readRef, refField, refFrom, refName, refText, type Namespace, type ObjectRef, type Place } from '../lib/durable';
import { bytes, dash, num } from '../lib/format';
import { course, finest, pct, pointNames, pointNote, rangeOf, share, top, type Range, type RangeId } from '../lib/ranges';
import type { Row } from '../lib/resource';
import { go } from '../lib/route';
import { BarList } from '../ui/chart';
import { Figures, RangePicker, useRange } from '../ui/figures';
import { Async, Button, Card, CopyButton, Empty, Field, FormError, Page, Tabs } from '../ui/kit';
import { ResourceCard, useResource, type MoreColumn } from '../ui/resource';
import { Trend, Trends } from '../ui/trend';
import { ExportDialog, ObjectData } from './durable-data';
import type { ItemProps } from './registry';
import { Allowance, Remarks } from './stores';
import './compute.css';

const NEEDS = 'Workers Scripts', PAGE = 'durable-objects', LIST = 'durable-objects';
const objects = SECTIONS['durable-objects'][0];

/* ---------- The list ---------- */

interface Usage {
  day: { sum: { requests: number } }[];
  dayTime: { sum: { duration: number; rowsWritten: number } }[];
  rows: { sum: { requests: number; errors: number }; dimensions: { namespaceId: string } }[];
  stored: { max: { storedBytes: number }; dimensions: { namespaceId: string } }[];
}
function useUsage() {
  const account = useAccount();
  return useApi(['durable-usage', account.id], () => figures<Usage>(account.id, `query DurableUsage($account: string!, $since: Time!, $today: Time!, $recent: Time!) {
    viewer { accounts(filter: { accountTag: $account }) {
      day: durableObjectsInvocationsAdaptiveGroups(limit: 1, filter: { datetime_geq: $today }) { sum { requests } }
      dayTime: durableObjectsPeriodicGroups(limit: 1, filter: { datetime_geq: $today }) { sum { duration rowsWritten } }
      rows: durableObjectsInvocationsAdaptiveGroups(limit: 10000, filter: { datetime_geq: $since }) { sum { requests errors } dimensions { namespaceId } }
      stored: durableObjectsSqlStorageGroups(limit: 10000, filter: { datetime_geq: $recent }) { max { storedBytes } dimensions { namespaceId } }
    } }
  }`, { since: new Date(Date.now() - 30 * 86_400_000).toISOString(), recent: new Date(Date.now() - 2 * 86_400_000).toISOString(), today: `${today()}T00:00:00Z` }));
}

/** Above the list: what all objects did today, beside what Workers Free includes. */
export function DurableTotals() {
  return (
    <Figures query={useUsage()} what="what your objects use" needs={ANALYTICS}>
      {(data) => {
        if (!data?.rows.length && !data?.stored.length) return null;
        const free = INCLUDED.objects, time = data.dayTime[0]?.sum;
        return (
          <div className="tiles">
            <Allowance label="Requests today" value={data.day[0]?.sum.requests ?? 0} free={free.requests} per="a day" />
            <Allowance label="Time awake today" value={time?.duration ?? 0} free={free.duration} per="a day" format={gbSeconds} />
            <Allowance label="Rows written today" value={time?.rowsWritten ?? 0} free={free.rowsWritten} per="a day" />
            <Allowance label="Stored with SQLite" value={data.stored.reduce((n, g) => n + g.max.storedBytes, 0)} free={free.storage} format={bytes} />
          </div>
        );
      }}
    </Figures>
  );
}
const cell = (value: (usage: Usage, id: string) => ReactNode) => function Cell({ row }: { row: Row }) {
  const { data } = useUsage();
  return <>{data ? value(data, row.id) : <span className="faint">{dash}</span>}</>;
};
const requestsOf = (usage: Usage, id: string) => usage.rows.find((g) => g.dimensions.namespaceId === id)?.sum;
export const DURABLE_COLUMNS: MoreColumn[] = [
  { label: 'Requests, 30 days', cell: cell((u, id) => num(requestsOf(u, id)?.requests ?? 0)) },
  { label: 'Failed', cell: cell((u, id) => { const sum = requestsOf(u, id); return sum?.errors ? pct(share(sum.errors, sum.requests)) : num(0); }) },
  { label: 'Stored', cell: cell((u, id) => { const found = u.stored.find((g) => g.dimensions.namespaceId === id); return found ? bytes(found.max.storedBytes) : <span className="faint">{dash}</span>; }) },
];

/* ---------- One class, and one object of it ---------- */

type Tab = 'metrics' | 'objects' | 'data';
const TABS: [Tab, string][] = [['metrics', 'Metrics'], ['objects', 'Objects']];
const OBJECT_TABS: [Tab, string][] = [['metrics', 'Metrics'], ['data', 'Data']];

export function DurableObjectPage({ id, tab, sub }: ItemProps) {
  const { query } = useResource(objects);
  const row = query.data?.rows.find((r) => r.id === id) as Namespace | undefined;
  if (query.data && !row) return <Page title={'\u00a0'} back={{ label: objects.title, onClick: () => go(PAGE) }}><Card><Empty title="This class no longer exists" action={<Button onClick={() => go(PAGE)}>Show all classes</Button>}>It may have been removed by a deploy since the list was loaded.</Empty></Card></Page>;
  return sub ? <ObjectPage key={sub} id={id} row={row} tab={tab} at={refFrom(sub)} /> : <ClassPage id={id} row={row} tab={tab} query={query} />;
}

const classOf = (row?: Namespace) => row?.class || row?.name || row?.id;

function ClassPage({ id, row, tab: at, query }: { id: string; row?: Namespace; tab?: string; query: ReturnType<typeof useResource>['query'] }) {
  const tab = TABS.find(([t]) => t === at)?.[0] ?? 'metrics', [range, setRange] = useRange('durable');
  return (
    <Page
      title={classOf(row) ?? '\u00a0'} back={{ label: objects.title, onClick: () => go(PAGE) }} part={TABS.find(([t]) => t === at)?.[1]}
      sub={row && <span className="row wrap"><span className="stat-pill">{row.use_sqlite ? 'SQLite storage' : 'Key-value storage'}</span>{row.script && <span>In the Worker <button type="button" className="link cx-on-dark" onClick={() => go('workers', row.script!)}>{row.script}</button></span>}<span className="row" style={{ gap: 2 }}><span className="mono">{id}</span> <CopyButton text={id} label="Copy ID" /></span></span>}
      actions={tab === 'metrics' && <RangePicker value={range} onChange={setRange} />}
    >
      <Tabs value={tab} onChange={(t) => go(PAGE, LIST, id, t)} tabs={TABS} />
      {tab === 'metrics' ? <Metrics id={id} range={range} sqlite={row?.use_sqlite !== false} /> : <Async query={query} bare needs={NEEDS}>{() => row && <Objects row={row} />}</Async>}
    </Page>
  );
}

function ObjectPage({ id, row, tab: at, at: ref }: { id: string; row?: Namespace; tab?: string; at: ObjectRef }) {
  const tab = OBJECT_TABS.find(([t]) => t === at)?.[0] ?? 'metrics', [range, setRange] = useRange('durable'), name = refName(ref), [exporting, setExporting] = useState(false);
  const place = 'name' in ref && ref.place !== 'none' ? PLACES.find(([p]) => p === ref.place)?.[1] : undefined;
  return (
    <Page
      title={'id' in ref ? <span className="cx-id">{name}</span> : name} name={name} above="Object" back={{ label: classOf(row) ?? 'Class', onClick: () => go(PAGE, LIST, id, 'objects') }} part={OBJECT_TABS.find(([t]) => t === at)?.[1]}
      sub={row && <span className="row wrap"><span className="stat-pill">{row.use_sqlite ? 'SQLite storage' : 'Key-value storage'}</span><span>{'id' in ref ? 'Found by its ID' : 'Found by its name'}{place && `, in ${place}`}</span></span>}
      actions={<>{tab === 'metrics' && <RangePicker value={range} onChange={setRange} />}{row?.use_sqlite && <Button onClick={() => setExporting(true)}><Download size={14} /> Export</Button>}</>}
    >
      <Tabs value={tab} onChange={(t) => go(PAGE, LIST, id, t, refText(ref))} tabs={OBJECT_TABS} />
      {tab === 'metrics' ? <Metrics id={id} range={range} sqlite={row?.use_sqlite !== false} at={ref} /> : !row ? null : row.use_sqlite ? <ObjectData namespace={id} at={ref} /> : (
        <Card><Empty title="The data of this object cannot be read from outside">Its class uses the older key-value storage, and Cloudflare only opens objects with SQLite storage. Your own Worker can still read it.</Empty></Card>
      )}
      {exporting && <ExportDialog namespace={id} at={ref} onClose={() => setExporting(false)} />}
    </Page>
  );
}

/* ---------- Finding an object ---------- */

function Objects({ row }: { row: Namespace }) {
  const [text, setText] = useState(''), [place, setPlace] = useState<Place>('none'), [wrong, setWrong] = useState(0);
  const open = (ref: ObjectRef) => go(PAGE, LIST, row.id, row.use_sqlite ? 'data' : 'metrics', refText(ref));
  const byId = 'id' in readRef(text, place);
  return (
    <div className="stack">
      <Card title="Find an object" pad>
        <form className="cx-find" onSubmit={(e) => { e.preventDefault(); if (text.trim()) open(readRef(text, place)); else setWrong(wrong + 1); }}>
          <Field label="Name or ID" hint="The name that your Worker uses to get the object, exactly as it is written there, or the 64 characters of its ID."><input value={text} spellCheck={false} autoComplete="off" onChange={(e) => { setText(e.target.value); setWrong(0); }} /></Field>
          <Field label="Place"><select value={place} disabled={byId} onChange={(e) => setPlace(e.target.value as Place)}>{PLACES.map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select></Field>
          <Button type="submit" kind="primary"><Search size={14} /> Open object</Button>
        </form>
        {wrong > 0 && <FormError error="Enter a name or an ID." attempt={wrong} />}
      </Card>
      <ResourceCard def={{ needs: NEEDS, opens: true, ...objects.child!(row as Row) }} parent={row as Row} onOpen={(id) => open({ id })} />
    </div>
  );
}

/* ---------- Metrics ---------- */

type Slot = { dimensions: { slot: string } };
interface Calls { requests: number; errors: number }
interface Times { cpuTimeP50: number; cpuTimeP99: number; wallTimeP50: number; wallTimeP99: number }
interface Work { duration: number; cpuTime: number; rowsRead: number; rowsWritten: number; storageReadUnits: number; storageWriteUnits: number; inboundWebsocketMsgCount: number; outboundWebsocketMsgCount: number; exceededCpuErrors: number; exceededMemoryErrors: number; fatalInternalErrors: number }
interface Peak { max: { memoryUsageBytes: number; activeWebsocketConnections: number }; quantiles: { memoryUsageBytesP50: number } }
interface Named { dimensions: { objectId: string; name: string } }
interface Answer {
  calls: ({ sum: Calls; quantiles: Times } & Slot)[];
  call: { sum: Calls; quantiles: Times }[];
  before: { sum: Calls }[];
  work: ({ sum: Work } & Peak & Slot)[];
  works: ({ sum: Work } & Peak)[];
  stored: ({ max: { storedBytes: number } } & Slot)[];
  busy: ({ sum: Calls } & Named)[];
  awake: ({ sum: { duration: number } } & Named)[];
}
const WORK = 'sum { duration cpuTime rowsRead rowsWritten storageReadUnits storageWriteUnits inboundWebsocketMsgCount outboundWebsocketMsgCount exceededCpuErrors exceededMemoryErrors fatalInternalErrors } max { memoryUsageBytes activeWebsocketConnections } quantiles { memoryUsageBytesP50 }';
const CALLS = 'sum { requests errors } quantiles { cpuTimeP50 cpuTimeP99 wallTimeP50 wallTimeP99 }';

async function load(account: string, id: string, at: RangeId, sqlite: boolean, ref?: ObjectRef) {
  const range = rangeOf(at), { since, until, before, field } = range, compare = compares(range), of = refField(ref);
  const who = `namespaceId: $id${of ? `, ${of}: $object` : ''}`, now = `${who}, datetime_geq: $since, datetime_leq: $until`;
  // Cloudflare measures the size of a class only, not of a single object.
  const storage = of ? '' : sqlite ? `stored: durableObjectsSqlStorageGroups(limit: 10000, filter: { namespaceId: $id, datetime_geq: $since, datetime_leq: $until }) { max { storedBytes } dimensions { slot: ${field} } }` : `stored: durableObjectsStorageGroups(limit: 10000, filter: { namespaceIds: $id, datetime_geq: $since, datetime_leq: $until }) { max { storedBytes } dimensions { slot: ${field} } }`;
  const data = await figures<Answer>(account, `query DurableMetrics($account: string!, $id: string!, $since: Time!, $until: Time!${compare ? ', $before: Time!' : ''}${of ? ', $object: string!' : ''}) {
    viewer { accounts(filter: { accountTag: $account }) {
      calls: durableObjectsInvocationsAdaptiveGroups(limit: 10000, filter: { ${now} }) { ${CALLS} dimensions { slot: ${field} } }
      call: durableObjectsInvocationsAdaptiveGroups(limit: 1, filter: { ${now} }) { ${CALLS} }
      ${compare ? `before: durableObjectsInvocationsAdaptiveGroups(limit: 1, filter: { ${who}, datetime_geq: $before, datetime_lt: $since }) { sum { requests errors } }` : ''}
      work: durableObjectsPeriodicGroups(limit: 10000, filter: { ${now} }) { ${WORK} dimensions { slot: ${field} } }
      works: durableObjectsPeriodicGroups(limit: 1, filter: { ${now} }) { ${WORK} }
      ${storage}
      ${of ? '' : `busy: durableObjectsInvocationsAdaptiveGroups(limit: 20, filter: { ${now} }, orderBy: [sum_requests_DESC]) { sum { requests errors } dimensions { objectId name } }
      awake: durableObjectsPeriodicGroups(limit: 20, filter: { ${now} }, orderBy: [sum_duration_DESC]) { sum { duration } dimensions { objectId name } }`}
    } }
  }`, { id, since, until, ...(compare && { before }), ...(ref && { object: refName(ref) }) });
  return { range, calls: [], call: [], before: [], work: [], works: [], stored: [], busy: [], awake: [], ...data } as Answer & { range: Range };
}

const MICRO = 1000;
const slotOf = (g: Slot) => g.dimensions.slot;

function Metrics({ id, range, sqlite, at }: { id: string; range: RangeId; sqlite: boolean; at?: ObjectRef }) {
  const account = useAccount();
  const query = useApi(['durable-metrics', account.id, id, at ? refText(at) : '', range], () => load(account.id, id, range, sqlite, at), { keep: true });
  return (
    <Async query={query} bare needs={ANALYTICS} rows={8}>
      {({ range, calls, call: [call], before: [before], work, works: [works], stored, busy, awake }) => {
        if (!call?.sum.requests && !works && !stored.length) return <Card><Empty title={at ? 'This object did nothing in this period' : 'No object was used in this period'}>{at ? 'Choose a longer period, or check the name. Cloudflare does not say whether an object with this name exists.' : 'Figures appear here as soon as a Worker calls an object of this class.'}</Empty></Card>;
        const points = pointNames(range), each = finest(range), names = pointNames(each), sum = call?.sum ?? { requests: 0, errors: 0 }, done = works?.sum, note = deltaNote(range);
        const wall = (part: 'wallTimeP50' | 'wallTimeP99') => course(each, calls, slotOf, (g) => g.quantiles[part] / MICRO, 'last');
        const add = (part: keyof Work) => course(range, work, slotOf, (g) => g.sum[part], 'sum');
        const memory = course(each, work, slotOf, (g) => g.max.memoryUsageBytes || null, 'max'), size = level(range, stored, slotOf, (g) => g.max.storedBytes), now = size.findLast((n) => n !== null);
        const [read, written]: [keyof Work, keyof Work] = sqlite ? ['rowsRead', 'rowsWritten'] : ['storageReadUnits', 'storageWriteUnits'], sockets = (done?.inboundWebsocketMsgCount ?? 0) + (done?.outboundWebsocketMsgCount ?? 0) + (works?.max.activeWebsocketConnections ?? 0);
        const label = (g: Named) => g.dimensions.name || g.dimensions.objectId, idOf = (g: Named) => g.dimensions.objectId, pick = ({ id: object = '' }: { id?: string }) => go(PAGE, LIST, id, 'metrics', object);
        return (
          <div className="stack st-six">
            {!!done?.exceededMemoryErrors && <Problem>Objects ran out of memory {num(done.exceededMemoryErrors)} times. They were stopped, and lost what they had not saved. Keep less in memory, or split the work over more objects.</Problem>}
            {!!done?.exceededCpuErrors && <Problem>Objects used too much CPU time {num(done.exceededCpuErrors)} times and were stopped.</Problem>}
            <Trends>
              <Trend title="Requests" icon={Activity} value={num(sum.requests)} delta={delta(range, sum.requests, before?.sum.requests)} note={sum.errors ? `${num(sum.errors)} failed, ${pct(share(sum.errors, sum.requests))}` : note ?? 'None failed'} bars points={points} lines={[{ name: 'Succeeded', values: course(range, calls, slotOf, (g) => g.sum.requests - g.sum.errors, 'sum') }, { name: 'Failed', values: course(range, calls, slotOf, (g) => g.sum.errors, 'sum'), color: 'var(--series-2)' }]} />
              <Trend title="Time of a request" icon={Timer} value={stretch(call && call.quantiles.wallTimeP50 / MICRO)} note={call ? `Half are faster. 1 in 100 takes ${stretch(call.quantiles.wallTimeP99 / MICRO)} or longer` : 'No requests'} format={stretch} points={names} lines={[{ name: 'Half are faster', values: wall('wallTimeP50') }, { name: '99 of 100 are faster', values: wall('wallTimeP99') }]} />
              <Trend title="Time awake" icon={Hourglass} value={gbSeconds(done?.duration)} note="This is what Cloudflare bills, at 128 MB for each object" bars format={gbSeconds} points={points} lines={[{ name: 'Time awake', values: add('duration') }]} />
              <Trend title="Memory" icon={MemoryStick} value={bytes(works?.max.memoryUsageBytes || undefined)} note="Most in this period. The limit is 128 MB, which objects of a class can share" format={bytes} points={names} lines={[{ name: 'Most', values: memory }, { name: 'Usual', values: course(each, work, slotOf, (g) => g.quantiles.memoryUsageBytesP50 || null, 'last') }]} />
              <Trend title={sqlite ? 'Rows' : 'Storage operations'} icon={Table2} value={num(done?.[read])} note={`${sqlite ? 'Read' : 'Read, in units of 4 kB'}. ${num(done?.[written])} were written`} points={points} lines={[{ name: 'Read', values: add(read) }, { name: 'Written', values: add(written) }]} />
              {at ? <Trend title="CPU time" icon={Cpu} value={stretch(done && done.cpuTime / MICRO)} note="For all requests together" bars format={stretch} points={points} lines={[{ name: 'CPU time', values: add('cpuTime').map((n) => n / MICRO) }]} />
                : <Trend title="Stored data" icon={HardDrive} value={bytes(now)} note={now === undefined ? 'Not measured in this period' : 'In all objects of this class'} format={bytes} points={points} lines={[{ name: 'Stored', values: size }]} />}
              {sockets > 0 && <Trend wide title="WebSocket messages" icon={ArrowDownUp} value={num(done?.inboundWebsocketMsgCount)} note={`Received. ${num(done?.outboundWebsocketMsgCount)} were sent, over up to ${num(works?.max.activeWebsocketConnections)} open connections of one object. Messages to a sleeping object count as requests`} points={points} lines={[{ name: 'Received', values: add('inboundWebsocketMsgCount') }, { name: 'Sent', values: add('outboundWebsocketMsgCount') }]} />}
            </Trends>
            {!at && (busy.length > 0 || awake.length > 0) && (
              <div className="st-half cx-wide">
                <BarList title="Objects with the most requests" empty="No object was called in this period." items={top(busy, label, (g) => g.sum.requests, idOf)} onPick={pick} pickLabel="Open object" />
                <BarList title="Objects that were awake longest" format={gbSeconds} empty="No object was awake in this period." items={top(awake, label, (g) => g.sum.duration, idOf)} onPick={pick} pickLabel="Open object" />
              </div>
            )}
            <Remarks>{pointNote(range, true)} The figures are estimates from samples.{at ? ' Memory is measured for everything that runs in the same process, which can be more than this object.' : ''}</Remarks>
          </div>
        );
      }}
    </Async>
  );
}
const Problem = ({ children }: { children: ReactNode }) => <div className="note-box"><Info size={16} /><div>{children}</div></div>;
