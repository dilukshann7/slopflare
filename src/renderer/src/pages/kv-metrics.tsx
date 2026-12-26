import { Boxes, Eye, HardDrive, KeyRound, Pencil, Timer } from 'lucide-react';
import { useAccount } from '../lib/account';
import { plural } from '../lib/ai-search';
import { useApi } from '../lib/api';
import { ANALYTICS, compares, delta, deltaNote, figures, kvResult, level, measured, ms } from '../lib/data-metrics';
import { bytes, num } from '../lib/format';
import { course, finest, pct, pointNames, pointNote, rangeOf, share, top, type RangeId } from '../lib/ranges';
import { BarList } from '../ui/chart';
import { Async } from '../ui/kit';
import { Trend, Trends } from '../ui/trend';
import { Remarks } from './stores';

interface Times { latencyMsP50: number; latencyMsP99: number }
interface Figures {
  slots: { sum: { requests: number; objectBytes: number }; dimensions: { slot: string; actionType: string; result: string } }[];
  times: { quantiles: Times; dimensions: { slot: string } }[];
  read: { quantiles: Times }[];
  before: { sum: { requests: number; objectBytes: number }; dimensions: { actionType: string } }[];
  storage: { max: { keyCount: number; byteCount: number }; dimensions: { datetimeHour: string } }[];
}

async function load(account: string, id: string, at: RangeId) {
  const range = rangeOf(at), { since, until, before, firstDay, field } = range, compare = compares(range);
  const now = 'namespaceId: $id, datetime_geq: $since, datetime_leq: $until';
  const data = await figures<Figures>(account, `query KvMetrics($account: string!, $id: string!, $since: Time!, $until: Time!, $day: Date!${compare ? ', $before: Time!' : ''}) {
    viewer { accounts(filter: { accountTag: $account }) {
      slots: kvOperationsAdaptiveGroups(limit: 10000, filter: { ${now} }) { sum { requests objectBytes } dimensions { slot: ${field} actionType result } }
      times: kvOperationsAdaptiveGroups(limit: 10000, filter: { ${now}, actionType: "read" }) { quantiles { latencyMsP50 latencyMsP99 } dimensions { slot: ${field} } }
      read: kvOperationsAdaptiveGroups(limit: 1, filter: { ${now}, actionType: "read" }) { quantiles { latencyMsP50 latencyMsP99 } }
      ${compare ? 'before: kvOperationsAdaptiveGroups(limit: 10, filter: { namespaceId: $id, datetime_geq: $before, datetime_lt: $since }) { sum { requests objectBytes } dimensions { actionType } }' : ''}
      storage: kvStorageAdaptiveGroups(limit: 10000, filter: { namespaceId: $id, date_geq: $day }, orderBy: [datetimeHour_ASC]) { max { keyCount byteCount } dimensions { datetimeHour } }
    } }
  }`, { id, since, until, day: new Date(Date.parse(firstDay) - 2 * 86_400_000).toISOString().slice(0, 10), ...(compare && { before }) });
  return { range, slots: [], times: [], read: [], before: [], storage: [], ...data } as Figures & { range: typeof range };
}

export function KvMetrics({ id, range }: { id: string; range: RangeId }) {
  const account = useAccount();
  const query = useApi(['kv-metrics', account.id, id, range], () => load(account.id, id, range), { keep: true });
  return (
    <Async query={query} bare needs={ANALYTICS} rows={8}>
      {({ range, slots, times, read: [read], before, storage }) => {
        const points = pointNames(range), each = finest(range), note = deltaNote(range);
        const sum = (list: { sum: { requests: number } }[]) => list.reduce((n, g) => n + g.sum.requests, 0);
        const did = (what: string) => slots.filter((g) => g.dimensions.actionType === what), old = (what: string) => (before.length ? sum(before.filter((g) => g.dimensions.actionType === what)) : undefined);
        const over = (list: Figures['slots'], part: 'requests' | 'objectBytes' = 'requests') => course(range, list, (g) => g.dimensions.slot, (g) => g.sum[part], 'sum');
        const reads = did('read'), of = (result: string) => reads.filter((g) => g.dimensions.result === result), others = reads.filter((g) => !['hot_read', 'cold_read', 'not_found'].includes(g.dimensions.result));
        const writes = did('write'), deletes = did('delete'), lists = did('list');
        const hot = sum(of('hot_read')), found = hot + sum(of('cold_read'));
        const time = (part: keyof Times) => course(each, times, (g) => g.dimensions.slot, (g) => measured(g.quantiles[part]), 'last');
        const held = (part: 'keyCount' | 'byteCount') => level(range, storage, (g) => g.dimensions.datetimeHour, (g) => g.max[part]);
        const keys = held('keyCount'), size = held('byteCount'), measuredYet = storage.length > 0 ? 'Latest reading' : 'No readings yet';
        const objects = (list: Figures['slots']) => list.reduce((n, g) => n + g.sum.objectBytes, 0);
        return (
          <div className="stack st-six">
            <Trends>
              <Trend title="Reads" icon={Eye} value={num(sum(reads))} delta={delta(range, sum(reads), old('read'))} note={sum(reads) ? note : 'Nothing was read in this period'} bars points={points} lines={[{ name: 'Close to the visitor', values: over(of('hot_read')) }, { name: 'From central storage', values: over(of('cold_read')) }, { name: 'Key does not exist', values: over(of('not_found')) }, ...(others.length ? [{ name: 'Other', values: over(others) }] : [])]} />
              <Trend title="Changes and lists" icon={Pencil} value={num(sum(writes) + sum(deletes) + sum(lists))} delta={delta(range, sum(writes) + sum(deletes) + sum(lists), before.length ? old('write')! + old('delete')! + old('list')! : undefined)} note={`${plural(sum(writes), 'write')}, ${plural(sum(deletes), 'delete')}, ${plural(sum(lists), 'list')}`} bars points={points} lines={[{ name: 'Writes', values: over(writes) }, { name: 'Deletes', values: over(deletes) }, { name: 'Lists', values: over(lists) }]} />
              <Trend title="Time of a read" icon={Timer} value={ms(measured(read?.quantiles.latencyMsP50))} note={read ? `Median. The slowest 1% took ${ms(measured(read.quantiles.latencyMsP99))} or more` : ''} format={ms} points={pointNames(each)} lines={[{ name: 'Median', values: time('latencyMsP50') }, { name: 'Slowest 1%', values: time('latencyMsP99') }]} />
              <Trend title="Data read" icon={Boxes} value={bytes(objects(reads))} note={found ? `${pct(share(hot, found))} of the values were found close to the visitor` : ''} format={bytes} bars points={points} lines={[{ name: 'Data read', values: over(reads, 'objectBytes') }]} />
              <Trend title="Keys" icon={KeyRound} value={num(keys.at(-1))} note={measuredYet} points={points} lines={[{ name: 'Keys', values: keys, color: 'var(--series-2)' }]} />
              <Trend title="Storage" icon={HardDrive} value={bytes(size.at(-1))} note={measuredYet} format={bytes} points={points} lines={[{ name: 'Storage', values: size, color: 'var(--series-2)' }]} />
            </Trends>
            <BarList title="How it went" empty="Nothing used this namespace in this period." items={top(slots, (g) => kvResult(g.dimensions.result), (g) => g.sum.requests)} />
            <Remarks>{pointNote(range, true)} Reads of keys that do not exist count for the bill as well.</Remarks>
          </div>
        );
      }}
    </Async>
  );
}
