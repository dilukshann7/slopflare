import { ArrowDownUp, Boxes, Cpu, HardDrive, Info, MemoryStick, ReceiptText } from 'lucide-react';
import { useAccount } from '../lib/account';
import { useApi } from '../lib/api';
import { CONTAINERS_PAID, GIB_HOUR, gibHours, scaled, stretch } from '../lib/compute-figures';
import { ANALYTICS, compares, delta, figures } from '../lib/data-metrics';
import { bytes } from '../lib/format';
import { course, finest, pct, pointNames, pointNote, rangeOf, share, top, type Range, type RangeId } from '../lib/ranges';
import { BarList } from '../ui/chart';
import { Async, Card, Empty } from '../ui/kit';
import { Trend, Trends } from '../ui/trend';
import { Remarks } from './stores';

type Slot = { dimensions: { slot: string } };
interface Load {
  sum: { rxBytes: number; txBytes: number };
  max: { memory: number; diskUsage: number };
  quantiles: { cpuUtilizationP50: number; cpuUtilizationP95: number; memoryP50: number };
}
interface Bill { cpuTimeSec: number; allocatedMemory: number; allocatedDisk: number; txBytes: number }
interface Answer {
  loads: (Load & Slot)[];
  load: Load[];
  bills: ({ sum: Bill } & Slot)[];
  bill: { sum: Bill }[];
  before: { sum: Bill }[];
  busy: { sum: { cpuTimeSec: number }; dimensions: { instanceId: string } }[];
  places: { sum: { cpuTimeSec: number }; dimensions: { location: string } }[];
}
const LOAD = 'sum { rxBytes txBytes } max { memory diskUsage } quantiles { cpuUtilizationP50 cpuUtilizationP95 memoryP50 }', BILL = 'sum { cpuTimeSec allocatedMemory allocatedDisk txBytes }';

async function load(account: string, id: string, at: RangeId, instance?: string) {
  const range = rangeOf(at), { since, until, before, field } = range, compare = compares(range);
  const who = `applicationId: $id${instance ? ', instanceId: $instance' : ''}`, now = `${who}, datetime_geq: $since, datetime_leq: $until`;
  const data = await figures<Answer>(account, `query ContainerMetrics($account: string!, $id: string!, $since: Time!, $until: Time!${compare ? ', $before: Time!' : ''}${instance ? ', $instance: string!' : ''}) {
    viewer { accounts(filter: { accountTag: $account }) {
      loads: containersMetricsAdaptiveGroups(limit: 10000, filter: { ${now} }) { ${LOAD} dimensions { slot: ${field} } }
      load: containersMetricsAdaptiveGroups(limit: 1, filter: { ${now} }) { ${LOAD} }
      bills: containersUsageAdaptiveGroups(limit: 10000, filter: { ${now} }) { ${BILL} dimensions { slot: ${field} } }
      bill: containersUsageAdaptiveGroups(limit: 1, filter: { ${now} }) { ${BILL} }
      ${compare ? `before: containersUsageAdaptiveGroups(limit: 1, filter: { ${who}, datetime_geq: $before, datetime_lt: $since }) { ${BILL} }` : ''}
      ${instance ? '' : `busy: containersUsageAdaptiveGroups(limit: 20, filter: { ${now} }, orderBy: [sum_cpuTimeSec_DESC]) { sum { cpuTimeSec } dimensions { instanceId } }`}
      places: containersUsageAdaptiveGroups(limit: 20, filter: { ${now} }, orderBy: [sum_cpuTimeSec_DESC]) { sum { cpuTimeSec } dimensions { location } }
    } }
  }`, { id, since, until, ...(compare && { before }), ...(instance && { instance }) });
  return { range, loads: [], load: [], bills: [], bill: [], before: [], busy: [], places: [], ...data } as Answer & { range: Range };
}

const slotOf = (g: Slot) => g.dimensions.slot, seconds = (n: number | null | undefined) => stretch(n === null || n === undefined ? n : n * 1000);
const part = (n: number | null) => pct(n === null ? null : n * 100);

/** How much of its size a container uses, all instances together or one of them. */
export function ContainerMetrics({ id, range, room, size, instance, onInstance }: {
  id: string;
  range: RangeId;
  /** What one instance has, in bytes. */
  room: { memory?: number; disk?: number };
  size: string;
  instance?: string;
  onInstance?: (id: string) => void;
}) {
  const account = useAccount();
  const query = useApi(['container-metrics', account.id, id, instance ?? '', range], () => load(account.id, id, range, instance), { keep: true });
  return (
    <Async query={query} bare needs={ANALYTICS} rows={8}>
      {({ range, loads, load: [all], bills, bill: [bill], before: [before], busy, places }) => {
        if (!all && !bill) return <Card><Empty title={instance ? 'This instance did not run in this period' : 'Nothing ran in this period'}>{instance ? 'Choose a longer period.' : 'Figures appear here a few minutes after a Worker started an instance.'}</Empty></Card>;
        const points = pointNames(range), each = finest(range), names = pointNames(each), traffic = (n: 'rxBytes' | 'txBytes') => course(range, loads, slotOf, (g) => g.sum[n], 'sum');
        const memory = all?.max.memory ?? 0, disk = all?.max.diskUsage ?? 0, tight = !!room.memory && memory / room.memory > 0.9, full = !!room.disk && disk / room.disk > 0.9;
        const cpu = scaled(course(range, bills, slotOf, (g) => g.sum.cpuTimeSec * 1000, 'sum')), most = (of: number | null) => `Most ${instance ? 'in this period' : 'that one instance used'}${of === null ? '' : `, ${pct(of)} of what it has`}`;
        return (
          <div className="stack st-six">
            {(tight || full) && <div className="note-box"><Info size={16} /><div>{instance ? 'This' : 'An'} instance came close to the end of its {tight && full ? 'memory and its disk' : tight ? 'memory' : 'disk'}. A program that needs more is stopped. Choose a larger size in the configuration of your project and deploy it.</div></div>}
            <Trends>
              <Trend title="CPU" icon={Cpu} value={part(all?.quantiles.cpuUtilizationP95 ?? null)} note={`95 of 100 measurements are lower. Half are below ${part(all?.quantiles.cpuUtilizationP50 ?? null)}`} format={(n) => part(n)} points={names} lines={[{ name: '95 of 100 are lower', values: course(each, loads, slotOf, (g) => g.quantiles.cpuUtilizationP95, 'last') }, { name: 'Half are lower', values: course(each, loads, slotOf, (g) => g.quantiles.cpuUtilizationP50, 'last') }]} />
              <Trend title="Memory" icon={MemoryStick} value={bytes(all?.max.memory)} note={most(share(memory, room.memory ?? 0))} format={bytes} points={names} lines={[{ name: 'Most', values: course(each, loads, slotOf, (g) => g.max.memory, 'last') }, { name: 'Usual', values: course(each, loads, slotOf, (g) => g.quantiles.memoryP50, 'last') }]} />
              <Trend title="Disk" icon={HardDrive} value={bytes(all?.max.diskUsage)} note={most(share(disk, room.disk ?? 0))} format={bytes} points={points} lines={[{ name: 'Most', values: course(range, loads, slotOf, (g) => g.max.diskUsage, 'max') }]} />
              <Trend title="Network" icon={ArrowDownUp} value={bytes(all?.sum.txBytes)} note={`Sent. ${bytes(all?.sum.rxBytes)} were received`} format={bytes} points={points} lines={[{ name: 'Sent', values: traffic('txBytes') }, { name: 'Received', values: traffic('rxBytes') }]} />
              <Trend title="CPU time that is billed" icon={ReceiptText} value={seconds(bill?.sum.cpuTimeSec)} delta={delta(range, bill?.sum.cpuTimeSec ?? 0, before?.sum.cpuTimeSec)} note={`Workers Paid includes ${CONTAINERS_PAID.cpu} a month for all containers`} bars format={cpu.format} points={points} lines={[{ name: 'CPU time', values: cpu.values }]} />
              <Trend title="Memory that is billed" icon={Boxes} value={gibHours(bill?.sum.allocatedMemory)} note={`For the whole size while an instance runs. ${CONTAINERS_PAID.memory} a month are included`} bars format={(n) => gibHours(n * GIB_HOUR)} points={points} lines={[{ name: 'Memory', values: course(range, bills, slotOf, (g) => g.sum.allocatedMemory / GIB_HOUR, 'sum') }]} />
            </Trends>
            {(busy.length > 0 || places.length > 1) && (
              <div className={busy.length > 0 ? 'st-half' : undefined}>
                {busy.length > 0 && <BarList title="Instances with the most CPU time" format={seconds} empty="No instance used CPU time in this period." items={top(busy, (g) => g.dimensions.instanceId, (g) => g.sum.cpuTimeSec)} onPick={({ id: found = '' }: { id?: string }) => onInstance?.(found)} pickLabel="Open instance" />}
                <BarList title="Where they ran" format={seconds} empty="No place was measured in this period." items={top(places, (g) => g.dimensions.location || 'Not known', (g) => g.sum.cpuTimeSec)} />
              </div>
            )}
            <Remarks>{pointNote(range, true)} The figures are estimates from samples. {instance && size && `The instance has ${size}. `}CPU, memory and disk are those of your own programs, and the billed figures also have what Cloudflare needs to run them.</Remarks>
          </div>
        );
      }}
    </Async>
  );
}
