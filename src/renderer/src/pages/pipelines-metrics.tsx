import { useQuery } from '@tanstack/react-query';
import { ArrowRightToLine, Boxes, Eye, EyeOff, FileOutput, Files, HardDrive, TriangleAlert, Workflow } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { useAccount } from '../lib/account';
import { useApi, type CfError } from '../lib/api';
import { ANALYTICS, compares, delta, deltaNote, droppedName, figures, FREE } from '../lib/data-metrics';
import { bytes, dash, dateTime, num } from '../lib/format';
import { course, pct, pointNames, pointNote, rangeOf, share, top, type Range, type RangeId } from '../lib/ranges';
import type { Row } from '../lib/resource';
import { BarList } from '../ui/chart';
import { Figures } from '../ui/figures';
import { Async, Button, Card } from '../ui/kit';
import type { MoreColumn } from '../ui/resource';
import { Trend, Trends } from '../ui/trend';
import { Allowance, Remarks, size } from './stores';

/* ---------- The lists ---------- */

interface Read { sum: { recordsIn: number; bytesIn: number; decodeErrors: number }; dimensions: { pipelineId: string; streamId: string } }
interface Written { sum: { recordsWritten: number; bytesWritten: number; uncompressedBytesWritten: number }; dimensions: { pipelineId: string; sinkId: string } }
interface Dropped { count: number; dimensions: { pipelineId: string } }

function useUsage() {
  const account = useAccount();
  return useApi(['pipelines-usage', account.id], async () => {
    const data = await figures<{ read: Read[]; written: Written[]; dropped: Dropped[] }>(account.id, `query PipelinesUsage($account: string!, $since: Time!) {
      viewer { accounts(filter: { accountTag: $account }) {
        read: pipelinesOperatorAdaptiveGroups(limit: 10000, filter: { datetime_geq: $since, streamId_neq: "" }) { sum { recordsIn bytesIn decodeErrors } dimensions { pipelineId streamId } }
        written: pipelinesSinkAdaptiveGroups(limit: 10000, filter: { datetime_geq: $since }) { sum { recordsWritten bytesWritten uncompressedBytesWritten } dimensions { pipelineId sinkId } }
        dropped: pipelinesUserErrorsAdaptiveGroups(limit: 10000, filter: { datetime_geq: $since }) { count dimensions { pipelineId } }
      } }
    }`, { since: new Date(Date.now() - 30 * 86_400_000).toISOString() });
    return { read: [], written: [], dropped: [], ...data } as { read: Read[]; written: Written[]; dropped: Dropped[] };
  });
}
type Usage = NonNullable<ReturnType<typeof useUsage>['data']>;
const add = <G,>(list: G[], valueOf: (group: G) => number) => list.reduce((n, g) => n + valueOf(g), 0);
/** A stream that two pipelines read is counted for each of them. What arrived is what the busiest one read. */
const arrived = (read: Read[], part: 'recordsIn' | 'bytesIn') => Math.max(0, ...read.map((g) => g.sum[part]));

/** Above the lists: what all pipelines did. */
export function PipelinesTotals() {
  const query = useUsage();
  return (
    <Figures query={query} what="the usage of Pipelines" needs={ANALYTICS}>
      {({ read, written }) => !read.length && !written.length ? null : (
        <div className="tiles">
          <Allowance label="Data processed, 30 days" value={add(read, (g) => g.sum.bytesIn)} free={FREE.pipelines.processed} per="a month" plan="Included:" format={size} />
          <Allowance label="Data written, 30 days" value={add(written, (g) => g.sum.uncompressedBytesWritten)} free={FREE.pipelines.written} per="a month, before compression" plan="Included:" format={size} />
        </div>
      )}
    </Figures>
  );
}
const cell = (value: (usage: Usage, id: string) => ReactNode) => function Cell({ row }: { row: Row }) {
  const { data } = useUsage();
  return <>{data ? value(data, row.id) : dash}</>;
};
/** Usage per item, by the ID of the list. */
export const PIPELINE_COLUMNS: Record<string, MoreColumn[]> = {
  pipelines: [
    { label: 'Events, 30 days', cell: cell(({ read }, id) => num(add(read.filter((g) => g.dimensions.pipelineId === id), (g) => g.sum.recordsIn))) },
    { label: 'Dropped', cell: cell(({ dropped }, id) => num(add(dropped.filter((g) => g.dimensions.pipelineId === id), (g) => g.count))) },
  ],
  streams: [
    { label: 'Events read, 30 days', cell: cell(({ read }, id) => num(arrived(read.filter((g) => g.dimensions.streamId === id), 'recordsIn'))) },
    { label: 'Data', cell: cell(({ read }, id) => bytes(arrived(read.filter((g) => g.dimensions.streamId === id), 'bytesIn'))) },
  ],
  sinks: [
    { label: 'Events written, 30 days', cell: cell(({ written }, id) => num(add(written.filter((g) => g.dimensions.sinkId === id), (g) => g.sum.recordsWritten))) },
    { label: 'Data', cell: cell(({ written }, id) => bytes(add(written.filter((g) => g.dimensions.sinkId === id), (g) => g.sum.bytesWritten))) },
  ],
};

/* ---------- One item ---------- */

type Kind = 'pipelines' | 'streams' | 'sinks';
interface In { sum: Read['sum']; dimensions: { slot: string; pipelineId: string } }
interface Out { sum: Written['sum'] & { filesWritten: number }; dimensions: { slot: string; pipelineId: string; sinkId: string } }
interface Bad { count: number; dimensions: { slot: string; errorType: string } }
interface Answer { read: In[]; written: Out[]; bad: Bad[]; readBefore: { sum: Read['sum'] }[]; writtenBefore: { sum: Out['sum'] }[] }

const READ = 'sum { recordsIn bytesIn decodeErrors }', WRITTEN = 'sum { recordsWritten bytesWritten uncompressedBytesWritten filesWritten }';
async function load(account: string, kind: Kind, id: string, at: RangeId) {
  const range = rangeOf(at), { since, until, before, field } = range, compare = compares(range);
  const now = 'datetime_geq: $since, datetime_leq: $until', then = 'datetime_geq: $before, datetime_lt: $since';
  const own = { pipelines: 'pipelineId', streams: 'streamId', sinks: 'sinkId' }[kind], from = `${own}: $id${kind === 'pipelines' ? ', streamId_neq: ""' : ''}`;
  const data = await figures<Answer>(account, `query PipelineMetrics($account: string!, $id: string!, $since: Time!, $until: Time!${compare ? ', $before: Time!' : ''}) {
    viewer { accounts(filter: { accountTag: $account }) {
      ${kind === 'sinks' ? '' : `read: pipelinesOperatorAdaptiveGroups(limit: 10000, filter: { ${from}, ${now} }) { ${READ} dimensions { slot: ${field} pipelineId } }`}
      ${kind === 'sinks' || !compare ? '' : `readBefore: pipelinesOperatorAdaptiveGroups(limit: 1, filter: { ${from}, ${then} }) { ${READ} }`}
      ${kind === 'streams' ? '' : `written: pipelinesSinkAdaptiveGroups(limit: 10000, filter: { ${own}: $id, ${now} }) { ${WRITTEN} dimensions { slot: ${field} pipelineId sinkId } }`}
      ${kind === 'streams' || !compare ? '' : `writtenBefore: pipelinesSinkAdaptiveGroups(limit: 1, filter: { ${own}: $id, ${then} }) { ${WRITTEN} }`}
      ${kind === 'pipelines' ? `bad: pipelinesUserErrorsAdaptiveGroups(limit: 10000, filter: { pipelineId: $id, ${now} }) { count dimensions { slot: ${field} errorType } }` : ''}
    } }
  }`, { id, since, until, ...(compare && { before }) });
  return { range, read: [], written: [], bad: [], readBefore: [], writtenBefore: [], ...data } as Answer & { range: Range };
}

export function PipelineMetrics({ kind, id, range, nameOf }: { kind: Kind; id: string; range: RangeId; /** The name of a pipeline, a stream or a sink. */ nameOf: (id: string) => string }) {
  const account = useAccount();
  const query = useApi(['pipeline-metrics', account.id, kind, id, range], () => load(account.id, kind, id, range), { keep: true });
  return (
    <div className="stack">
      <Async query={query} bare needs={ANALYTICS} rows={8}>
        {(answer) => kind === 'streams' ? <OfStream {...answer} nameOf={nameOf} /> : kind === 'sinks' ? <OfSink {...answer} nameOf={nameOf} /> : <OfPipeline {...answer} nameOf={nameOf} />}
      </Async>
      {kind === 'pipelines' && <Examples id={id} />}
    </div>
  );
}
type Shown = Answer & { range: Range; nameOf: (id: string) => string };
const slotOf = (g: { dimensions: { slot: string } }) => g.dimensions.slot;
/** At most four lines fit into a chart: the largest ones, and the rest together. */
function linesOf<G extends { dimensions: { slot: string } }>(range: Range, groups: G[], idOf: (g: G) => string, nameOf: (id: string) => string, valueOf: (g: G) => number) {
  const ids = [...new Set(groups.map(idOf))].map((id) => [id, add(groups.filter((g) => idOf(g) === id), valueOf)] as const).sort((a, b) => b[1] - a[1]).map(([id]) => id);
  const first = ids.length > 4 ? ids.slice(0, 3) : ids, over = (list: G[]) => course(range, list, slotOf, valueOf, 'sum');
  return [...first.map((id) => ({ name: nameOf(id), values: over(groups.filter((g) => idOf(g) === id)) })), ...(ids.length > first.length ? [{ name: 'All others', values: over(groups.filter((g) => !first.includes(idOf(g)))) }] : [])];
}

function OfStream({ range, read, readBefore: [before], nameOf }: Shown) {
  const points = pointNames(range), readers = [...new Set(read.map((g) => g.dimensions.pipelineId))], one = readers.length < 2;
  const sum = (part: keyof Read['sum']) => add(read, (g) => g.sum[part]), over = (part: keyof Read['sum']) => course(range, read, slotOf, (g) => g.sum[part], 'sum');
  const lines = (part: keyof Read['sum'], name: string) => (one ? [{ name, values: over(part) }] : linesOf(range, read, (g) => g.dimensions.pipelineId, nameOf, (g) => g.sum[part]));
  const note = one ? deltaNote(range) : `${num(readers.length)} pipelines read this stream, and each one is counted`;
  return (
    <div className="stack">
      <Trends>
        <Trend title="Events read" icon={Eye} value={num(sum('recordsIn'))} delta={one ? delta(range, sum('recordsIn'), before?.sum.recordsIn) : null} note={read.length ? note : 'No pipeline read events in this period'} bars points={points} lines={lines('recordsIn', 'Events')} />
        <Trend title="Data read" icon={Boxes} value={bytes(sum('bytesIn'))} delta={one ? delta(range, sum('bytesIn'), before?.sum.bytesIn) : null} note={read.length ? note : ''} format={bytes} bars points={points} lines={lines('bytesIn', 'Data')} />
        <Trend title="Events that do not fit" icon={TriangleAlert} value={num(sum('decodeErrors'))} note={sum('decodeErrors') ? 'They were dropped. The pipeline shows why' : read.length ? 'All events fit the fields of the stream' : ''} points={points} lines={[{ name: 'Events', values: over('decodeErrors'), color: 'var(--series-2)' }]} />
      </Trends>
      <Remarks>{pointNote(range)} Cloudflare counts events when a pipeline reads them, not when they arrive. A stream without a pipeline shows nothing here.</Remarks>
    </div>
  );
}

function OfSink({ range, written, writtenBefore: [before], nameOf }: Shown) {
  const points = pointNames(range), sum = (part: keyof Out['sum']) => add(written, (g) => g.sum[part]), over = (part: keyof Out['sum']) => course(range, written, slotOf, (g) => g.sum[part], 'sum');
  const files = sum('filesWritten'), raw = sum('uncompressedBytesWritten'), stored = sum('bytesWritten');
  return (
    <div className="stack">
      <Trends>
        <Trend title="Events written" icon={ArrowRightToLine} value={num(sum('recordsWritten'))} delta={delta(range, sum('recordsWritten'), before?.sum.recordsWritten)} note={written.length ? deltaNote(range) : 'Nothing was written in this period'} bars points={points} lines={linesOf(range, written, (g) => g.dimensions.pipelineId, nameOf, (g) => g.sum.recordsWritten)} />
        <Trend title="Files" icon={Files} value={num(files)} delta={delta(range, files, before?.sum.filesWritten)} note={files ? `${bytes(stored / files)} each on average` : ''} bars points={points} lines={[{ name: 'Files', values: over('filesWritten') }]} />
        <Trend title="Data in the bucket" icon={HardDrive} value={bytes(stored)} delta={delta(range, stored, before?.sum.bytesWritten)} note={raw && stored < raw ? `Compression saved ${pct(100 - share(stored, raw)!)}` : ''} format={bytes} bars points={points} lines={[{ name: 'Written', values: over('bytesWritten') }]} />
        <Trend title="Data before compression" icon={FileOutput} value={bytes(raw)} delta={delta(range, raw, before?.sum.uncompressedBytesWritten)} note="Cloudflare charges for this amount" format={bytes} bars points={points} lines={[{ name: 'Before compression', values: over('uncompressedBytesWritten') }]} />
      </Trends>
      <Remarks>{pointNote(range)} For all sinks together, {size(FREE.pipelines.written)} a month are included in Workers Paid.</Remarks>
    </div>
  );
}

function OfPipeline({ range, read, written, bad, readBefore: [before], writtenBefore: [wroteBefore], nameOf }: Shown) {
  const points = pointNames(range), events = add(read, (g) => g.sum.recordsIn), wrote = add(written, (g) => g.sum.recordsWritten), dropped = add(bad, (g) => g.count), data = add(read, (g) => g.sum.bytesIn);
  const over = <G extends { dimensions: { slot: string } }>(list: G[], valueOf: (g: G) => number) => course(range, list, slotOf, valueOf, 'sum');
  return (
    <div className="stack">
      <Trends>
        <Trend title="Events read" icon={Workflow} value={num(events)} delta={delta(range, events, before?.sum.recordsIn)} note={read.length ? deltaNote(range) : 'No events in this period'} bars points={points} lines={[{ name: 'Events', values: over(read, (g) => g.sum.recordsIn) }]} />
        <Trend title="Events written" icon={ArrowRightToLine} value={num(wrote)} delta={delta(range, wrote, wroteBefore?.sum.recordsWritten)} note={wrote ? 'Fewer than read if the SQL leaves some out' : 'Nothing was written in this period'} bars points={points} lines={linesOf(range, written, (g) => g.dimensions.sinkId, nameOf, (g) => g.sum.recordsWritten)} />
        <Trend title="Dropped events" icon={TriangleAlert} value={num(dropped)} note={dropped ? `${pct(share(dropped, events))} of all events. They are lost` : 'No event was dropped'} points={points} lines={[{ name: 'Dropped', values: over(bad, (g) => g.count), color: 'var(--series-2)' }]} />
        <Trend title="Data processed" icon={Boxes} value={bytes(data)} delta={delta(range, data, before?.sum.bytesIn)} note="Cloudflare charges for this amount" format={bytes} bars points={points} lines={[{ name: 'Data', values: over(read, (g) => g.sum.bytesIn) }]} />
      </Trends>
      {dropped > 0 && <BarList title="Why events were dropped" empty="" items={top(bad, (g) => droppedName(g.dimensions.errorType), (g) => g.count)} />}
      <Remarks>{pointNote(range)} For all pipelines together, {size(FREE.pipelines.processed)} a month are included in Workers Paid.</Remarks>
    </div>
  );
}

interface Example { datetime: string; errorType: string; errorDetails: string }

/** What was wrong with single events. It can contain parts of the events, so it is only loaded on request, and forgotten when it is hidden. */
function Examples({ id }: { id: string }) {
  const [open, setOpen] = useState(false);
  return (
    <Card title="The latest dropped events" actions={<Button aria-expanded={open} onClick={() => setOpen(!open)}>{open ? <><EyeOff size={14} /> Hide</> : <><Eye size={14} /> Show the last 24 hours</>}</Button>}>
      {open ? <ExampleRows id={id} /> : <p className="muted mv-pad">Cloudflare writes down what was wrong with single events. This can contain parts of the events, so it is only loaded when you ask for it.</p>}
    </Card>
  );
}

function ExampleRows({ id }: { id: string }) {
  const account = useAccount();
  const query = useQuery<Example[], CfError>({
    queryKey: ['pipeline-dropped', account.id, id], gcTime: 0,
    queryFn: async () => (await figures<{ rows: Example[] }>(account.id, `query PipelineDropped($account: string!, $id: string!, $since: Time!) {
      viewer { accounts(filter: { accountTag: $account }) {
        rows: pipelinesUserErrorsAdaptive(limit: 20, filter: { pipelineId: $id, datetime_geq: $since }, orderBy: [datetime_DESC]) { datetime errorType errorDetails }
      } }
    }`, { id, since: new Date(Date.now() - 86_400_000).toISOString() }))?.rows ?? [],
  });
  return (
    <Async query={query} rows={3} needs={ANALYTICS}>
      {(rows) => !rows.length ? <p className="muted mv-pad">No event was dropped in the last 24 hours.</p> : (
        <div className="table-wrap"><table>
          <thead><tr><th>Time</th><th>Reason</th><th>What was wrong</th></tr></thead>
          <tbody>{rows.map((r, i) => <tr key={i}><td className="truncate">{dateTime(r.datetime)}</td><td>{droppedName(r.errorType)}</td><td className="mono"><div className="cell" title={r.errorDetails}>{r.errorDetails}</div></td></tr>)}</tbody>
        </table></div>
      )}
    </Async>
  );
}
