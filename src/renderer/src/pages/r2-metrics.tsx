import { ArrowDownToLine, ArrowDownUp, ArrowUpFromLine, HardDrive, Pencil, Eye, Timer, TriangleAlert } from 'lucide-react';
import { useAccount } from '../lib/account';
import { useApi } from '../lib/api';
import { addLevels, ANALYTICS, bits, classOf, compares, delta, deltaNote, figures, level, measured, ms, readUsageName, speeds } from '../lib/data-metrics';
import { bytes, num } from '../lib/format';
import { course, finest, pct, pointNames, pointNote, rangeOf, share, top, type Range, type RangeId } from '../lib/ranges';
import { go } from '../lib/route';
import { JURISDICTIONS, locationName } from '../lib/storage';
import { BarList } from '../ui/chart';
import { Figures as Beside, refused } from '../ui/figures';
import { Async } from '../ui/kit';
import { Trend, Trends } from '../ui/trend';
import { Remarks } from './stores';

const REGIONS: Record<string, string> = { SAM: 'South America', AFR: 'Africa', ME: 'Middle East' };
const regionName = (code: string) => locationName(code) ?? REGIONS[code] ?? (code || 'Unknown');

type Requests = { sum: { requests: number }; dimensions: { slot: string; actionType: string } }[];
const requestsOf = (list: Requests, kind: 'a' | 'b') => list.filter((g) => classOf(g.dimensions.actionType) === kind);
const sum = (list: { sum: { requests: number } }[]) => list.reduce((n, g) => n + g.sum.requests, 0);

/** The two kinds of requests that cost money. */
function Paid({ range, points, now, before }: { range: Range; points: string[]; now: Requests; before: Requests }) {
  const one = (kind: 'a' | 'b') => {
    const list = requestsOf(now, kind);
    return { value: num(sum(list)), delta: delta(range, sum(list), before.length ? sum(requestsOf(before, kind)) : undefined), points, bars: true, lines: [{ name: 'Requests', values: course(range, list, (g) => g.dimensions.slot, (g) => g.sum.requests, 'sum'), color: kind === 'a' ? 'var(--series-2)' : 'var(--series-1)' }] };
  };
  return (
    <>
      <Trend title="Writes and lists (Class A)" icon={Pencil} note={deltaNote(range) ?? 'The more expensive kind of requests'} {...one('a')} />
      <Trend title="Reads (Class B)" icon={Eye} note={deltaNote(range) ?? 'The cheaper kind of requests'} {...one('b')} />
    </>
  );
}

interface Moved { bytesDownload: number; bytesUpload: number }
const total = (list: { sum: Moved }[], part: keyof Moved) => list.reduce((n, g) => n + g.sum[part], 0);

/* ---------- One bucket ---------- */

interface Bucket {
  slots: { sum: { requests: number }; dimensions: { slot: string; actionType: string; actionStatus: string } }[];
  before: Requests;
  times: { quantiles: { responseTimeMsP50: number; responseTimeMsP99: number }; dimensions: { slot: string } }[];
  time: { quantiles: { responseTimeMsP50: number; responseTimeMsP99: number } }[];
  errors: { sum: { requests: number }; dimensions: { responseStatusCode: number; actionType: string } }[];
  regions: { sum: { requests: number }; dimensions: { eyeballRegion: string } }[];
  objects: { sum: { requests: number }; dimensions: { objectName: string } }[];
  storage: { max: { payloadSize: number; metadataSize: number; objectCount: number; uploadCount: number }; dimensions: { datetimeHour: string; storageClass: string } }[];
}

async function loadBucket(account: string, bucket: string, at: RangeId) {
  const range = rangeOf(at), { since, until, before, firstDay, field } = range, compare = compares(range);
  const now = 'bucketName: $bucket, datetime_geq: $since, datetime_leq: $until';
  const data = await figures<Bucket>(account, `query R2BucketMetrics($account: string!, $bucket: string!, $since: Time!, $until: Time!, $day: Date!${compare ? ', $before: Time!' : ''}) {
    viewer { accounts(filter: { accountTag: $account }) {
      slots: r2OperationsAdaptiveGroups(limit: 10000, filter: { ${now} }) { sum { requests } dimensions { slot: ${field} actionType actionStatus } }
      ${compare ? 'before: r2OperationsAdaptiveGroups(limit: 100, filter: { bucketName: $bucket, datetime_geq: $before, datetime_lt: $since }) { sum { requests } dimensions { actionType } }' : ''}
      times: r2OperationsAdaptiveGroups(limit: 10000, filter: { ${now} }) { quantiles { responseTimeMsP50 responseTimeMsP99 } dimensions { slot: ${field} } }
      time: r2OperationsAdaptiveGroups(limit: 1, filter: { ${now} }) { quantiles { responseTimeMsP50 responseTimeMsP99 } }
      errors: r2OperationsAdaptiveGroups(limit: 50, filter: { ${now}, actionStatus_neq: "success" }, orderBy: [sum_requests_DESC]) { sum { requests } dimensions { responseStatusCode actionType } }
      regions: r2OperationsAdaptiveGroups(limit: 20, filter: { ${now} }, orderBy: [sum_requests_DESC]) { sum { requests } dimensions { eyeballRegion } }
      objects: r2OperationsAdaptiveGroups(limit: 25, filter: { ${now}, objectName_neq: "" }, orderBy: [sum_requests_DESC]) { sum { requests } dimensions { objectName } }
      storage: r2StorageAdaptiveGroups(limit: 10000, filter: { bucketName: $bucket, date_geq: $day }, orderBy: [datetimeHour_ASC]) { max { payloadSize metadataSize objectCount uploadCount } dimensions { datetimeHour storageClass } }
    } }
  }`, { bucket, since, until, day: new Date(Date.parse(firstDay) - 2 * 86_400_000).toISOString().slice(0, 10), ...(compare && { before }) });
  return { range, slots: [], before: [], times: [], time: [], errors: [], regions: [], objects: [], storage: [], ...data } as Bucket & { range: Range };
}

/** Bandwidth is a data set of its own, so that the other figures stay if an account does not have it. */
async function loadMoved(account: string, bucket: string, at: RangeId) {
  const range = rangeOf(at);
  const data = await figures<{ slots: { sum: Moved; dimensions: { slot: string } }[] }>(account, `query R2BucketTraffic($account: string!, $bucket: string!, $since: Time!, $until: Time!) {
    viewer { accounts(filter: { accountTag: $account }) {
      slots: r2BandwidthUsageAdaptiveGroups(limit: 10000, filter: { bucketName: $bucket, datetime_geq: $since, datetime_leq: $until }) { sum { bytesDownload bytesUpload } dimensions { slot: ${range.field} } }
    } }
  }`, { bucket, since: range.since, until: range.until });
  return { range, slots: data?.slots ?? [] };
}

/** `bucket` is the name that the figures use, with the jurisdiction in front. */
export function BucketMetrics({ bucket, range }: { bucket: string; range: RangeId }) {
  const account = useAccount();
  const query = useApi(['r2-metrics', account.id, bucket, range], () => loadBucket(account.id, bucket, range), { keep: true });
  const moved = useApi(['r2-traffic', account.id, bucket, range], () => loadMoved(account.id, bucket, range), { keep: true });
  return (
    <Async query={query} bare needs={ANALYTICS} rows={8}>
      {({ range, slots, before, times, time: [time], errors, regions, objects, storage }) => {
        const points = pointNames(range), each = finest(range), all = sum(slots), failed = slots.filter((g) => g.dimensions.actionStatus !== 'success');
        const classes = [...new Set(storage.map((g) => g.dimensions.storageClass))];
        const held = (valueOf: (max: Bucket['storage'][number]['max']) => number) => classes.map((c) => level(range, storage.filter((g) => g.dimensions.storageClass === c), (g) => g.dimensions.datetimeHour, (g) => valueOf(g.max)));
        const sizes = held((m) => m.payloadSize + m.metadataSize), files = addLevels(held((m) => m.objectCount)).at(-1), uploads = addLevels(held((m) => m.uploadCount)).at(-1);
        const failures = (status: string) => course(range, failed.filter((g) => g.dimensions.actionStatus === status), (g) => g.dimensions.slot, (g) => g.sum.requests, 'sum');
        const wait = (part: 'responseTimeMsP50' | 'responseTimeMsP99') => course(each, times, (g) => g.dimensions.slot, (g) => measured(g.quantiles[part]), 'last');
        const traffic = moved.data;
        return (
          <div className="stack st-six">
            <Trends>
              <Trend title="Storage" icon={HardDrive} value={bytes(addLevels(sizes).at(-1))} note={!storage.length ? 'No readings yet' : [files !== null && files !== undefined && `${num(files)} ${files === 1 ? 'file' : 'files'}`, !!uploads && `${num(uploads)} unfinished ${uploads === 1 ? 'upload' : 'uploads'}`].filter(Boolean).join(', ')} format={bytes} points={points} lines={classes.length ? classes.map((c, i) => ({ name: c === 'InfrequentAccess' ? 'Infrequent access' : c || 'Storage', values: sizes[i] })) : [{ name: 'Storage', values: points.map(() => null) }]} />
              <Paid range={range} points={points} now={slots} before={before} />
              {traffic
                ? <Trend title="Downloaded and uploaded" icon={ArrowDownUp} value={bytes(total(traffic.slots, 'bytesDownload') + total(traffic.slots, 'bytesUpload'))} note={`${bytes(total(traffic.slots, 'bytesDownload'))} downloaded, ${bytes(total(traffic.slots, 'bytesUpload'))} uploaded`} format={bytes} bars points={points} lines={[{ name: 'Downloaded', values: course(range, traffic.slots, (g) => g.dimensions.slot, (g) => g.sum.bytesDownload, 'sum') }, { name: 'Uploaded', values: course(range, traffic.slots, (g) => g.dimensions.slot, (g) => g.sum.bytesUpload, 'sum') }]} />
                : <Trend title="Downloaded and uploaded" icon={ArrowDownUp} value={'\u2013'} note={moved.error ? (refused(moved.error) ? 'Your API token may not see this' : moved.error.message) : 'Loading'} points={points} lines={[{ name: 'Downloaded', values: points.map(() => null) }]} />}
              <Trend title="Time to answer" icon={Timer} value={ms(measured(time?.quantiles.responseTimeMsP50))} note={measured(time?.quantiles.responseTimeMsP99) === null ? 'No measurements in this period' : `Median. The slowest 1% took ${ms(time!.quantiles.responseTimeMsP99)} or more`} format={ms} points={pointNames(each)} lines={[{ name: 'Median', values: wait('responseTimeMsP50') }, { name: 'Slowest 1%', values: wait('responseTimeMsP99') }]} />
              <Trend title="Failed requests" icon={TriangleAlert} value={num(sum(failed))} note={all ? `${pct(share(sum(failed), all))} of all requests` : 'Nothing used this bucket in this period'} bars points={points} lines={[{ name: 'Wrong requests', values: failures('userError') }, { name: 'Errors of R2', values: failures('internalError') }]} />
            </Trends>
            <div className="st-half">
              <BarList title="Requests by type" empty="Nothing used this bucket in this period." items={top(slots, (g) => g.dimensions.actionType, (g) => g.sum.requests)} />
              <BarList title="Requests by place" empty="Nothing used this bucket in this period." items={top(regions, (g) => regionName(g.dimensions.eyeballRegion), (g) => g.sum.requests)} />
              <BarList title="Files with most requests" empty="No file was asked for in this period." items={top(objects, (g) => g.dimensions.objectName, (g) => g.sum.requests)} />
              <BarList title="Why requests failed" empty="No request failed." items={top(errors, (g) => `${g.dimensions.responseStatusCode}, ${g.dimensions.actionType}`, (g) => g.sum.requests)} />
            </div>
            <Remarks>{pointNote(range, true)} Figures are estimates from samples. Downloads are free, and transfers below 100 KiB are not counted in them. Storage is measured from time to time.</Remarks>
          </div>
        );
      }}
    </Async>
  );
}

/* ---------- The whole account ---------- */

interface Account {
  slots: Requests;
  before: Requests;
  buckets: { sum: { requests: number }; dimensions: { bucketName: string } }[];
}
interface Traffic {
  slots: { sum: Moved; dimensions: { slot: string } }[];
  limit: { max: { bandwidthLimitBitsPerSecond: number } }[];
  down: { sum: Moved; dimensions: { datetimeFiveMinutes: string } }[];
  up: { sum: Moved; dimensions: { datetimeFiveMinutes: string } }[];
  buckets: { sum: Moved; dimensions: { bucketName: string } }[];
  places: { sum: Moved; dimensions: { coloCity: string; coloCountry: string } }[];
}

async function loadAccount(account: string, at: RangeId) {
  const range = rangeOf(at), { since, until, before, field } = range, compare = compares(range);
  const data = await figures<Account>(account, `query R2Metrics($account: string!, $since: Time!, $until: Time!${compare ? ', $before: Time!' : ''}) {
    viewer { accounts(filter: { accountTag: $account }) {
      slots: r2OperationsAdaptiveGroups(limit: 10000, filter: { datetime_geq: $since, datetime_leq: $until }) { sum { requests } dimensions { slot: ${field} actionType } }
      ${compare ? 'before: r2OperationsAdaptiveGroups(limit: 100, filter: { datetime_geq: $before, datetime_lt: $since }) { sum { requests } dimensions { actionType } }' : ''}
      buckets: r2OperationsAdaptiveGroups(limit: 25, filter: { datetime_geq: $since, datetime_leq: $until, bucketName_neq: "" }, orderBy: [sum_requests_DESC]) { sum { requests } dimensions { bucketName } }
    } }
  }`, { since, until, ...(compare && { before }) });
  return { range, slots: [], before: [], buckets: [], ...data } as Account & { range: Range };
}

async function loadTraffic(account: string, at: RangeId) {
  const range = rangeOf(at), now = 'datetime_geq: $since, datetime_leq: $until', sums = 'sum { bytesDownload bytesUpload }';
  const data = await figures<Traffic>(account, `query R2Bandwidth($account: string!, $since: Time!, $until: Time!) {
    viewer { accounts(filter: { accountTag: $account }) {
      slots: r2BandwidthUsageAdaptiveGroups(limit: 10000, filter: { ${now} }) { ${sums} dimensions { slot: ${range.field} } }
      limit: r2BandwidthUsageAdaptiveGroups(limit: 1, filter: { ${now} }) { max { bandwidthLimitBitsPerSecond } }
      down: r2BandwidthUsageAdaptiveGroups(limit: 1, filter: { ${now} }, orderBy: [sum_bytesDownload_DESC]) { ${sums} dimensions { datetimeFiveMinutes } }
      up: r2BandwidthUsageAdaptiveGroups(limit: 1, filter: { ${now} }, orderBy: [sum_bytesUpload_DESC]) { ${sums} dimensions { datetimeFiveMinutes } }
      buckets: r2BandwidthUsageAdaptiveGroups(limit: 25, filter: { ${now} }, orderBy: [sum_bytesDownload_DESC]) { ${sums} dimensions { bucketName } }
      places: r2BandwidthUsageAdaptiveGroups(limit: 25, filter: { ${now} }, orderBy: [sum_bytesDownload_DESC]) { ${sums} dimensions { coloCity coloCountry } }
    } }
  }`, { since: range.since, until: range.until });
  return { range, slots: [], limit: [], down: [], up: [], buckets: [], places: [], ...data } as Traffic & { range: Range };
}

const shownName = (id: string) => { const { name, jurisdiction } = readUsageName(id); return jurisdiction === 'default' ? name : `${name}, ${JURISDICTIONS[jurisdiction] ?? jurisdiction}`; };
const openBucket = ({ id }: { id?: string }) => { const { name, jurisdiction } = readUsageName(id ?? ''); go('r2', name, jurisdiction, 'usage'); };
const both = (g: { sum: Moved }) => g.sum.bytesDownload + g.sum.bytesUpload;

/** Traffic of all buckets together, for which Cloudflare has a limit. */
export function AccountMetrics({ range }: { range: RangeId }) {
  const account = useAccount();
  const query = useApi(['r2-metrics', account.id, '', range], () => loadAccount(account.id, range), { keep: true });
  const traffic = useApi(['r2-traffic', account.id, '', range], () => loadTraffic(account.id, range), { keep: true });
  return (
    <div className="stack">
      {!refused(query.error ?? new Error()) && (
        <Beside query={traffic} what="the bandwidth of R2">
          {({ range, slots, limit: [limit], down: [down], up: [up] }) => {
            const points = pointNames(range), most = limit?.max.bandwidthLimitBitsPerSecond;
            const one = (part: keyof Moved, peak?: Traffic['down'][number]) => ({
              value: bits(peak && (peak.sum[part] * 8) / 300), format: bits, points,
              note: peak ? <>Busiest 5 minutes, {new Date(peak.dimensions.datetimeFiveMinutes).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}. {bytes(total(slots, part))} in all</> : 'Nothing was moved in this period',
              lines: [{ name: 'Average', values: speeds(range, course(range, slots, (g) => g.dimensions.slot, (g) => g.sum[part], 'sum')), color: part === 'bytesUpload' ? 'var(--series-2)' : 'var(--series-1)' }],
            });
            const near = most ? Math.max(down?.sum.bytesDownload ?? 0, up?.sum.bytesUpload ?? 0) * 8 / 300 / most : 0;
            return (
              <div className="stack">
                <div className="st-half">
                  <Trend title="Fastest download" icon={ArrowDownToLine} {...one('bytesDownload', down)} />
                  <Trend title="Fastest upload" icon={ArrowUpFromLine} {...one('bytesUpload', up)} />
                </div>
                {!!most && (
                  <div className="card st-limit">
                    <div className="row between"><span>Bandwidth limit of the account: <b>{bits(most)}</b>, for downloads and for uploads</span><span className="muted">{pct(near * 100)} used at the busiest time</span></div>
                    <span className="mv-track" aria-hidden><i className={near >= 1 ? 'full' : near >= 0.8 ? 'near' : undefined} style={{ width: `${Math.min(1, near) * 100}%` }} /></span>
                    <p className="small muted">Above the limit, transfers become slower, and R2 can refuse new requests with status 429.</p>
                  </div>
                )}
              </div>
            );
          }}
        </Beside>
      )}
      <Async query={query} bare needs={ANALYTICS} rows={6}>
        {({ range, slots, before, buckets }) => (
          <div className="stack">
            <div className="st-half"><Paid range={range} points={pointNames(range)} now={slots} before={before} /></div>
            <div className="st-half">
              <BarList title="Buckets by requests" empty="No bucket was used in this period." pickLabel="Open the metrics of" onPick={openBucket} items={top(buckets, (g) => shownName(g.dimensions.bucketName), (g) => g.sum.requests, (g) => g.dimensions.bucketName)} />
              {traffic.data && <BarList title="Buckets by traffic" empty="Nothing was moved in this period." format={bytes} pickLabel="Open the metrics of" onPick={openBucket} items={top(traffic.data.buckets, (g) => shownName(g.dimensions.bucketName), both, (g) => g.dimensions.bucketName)} />}
              {traffic.data && <BarList title="Data centers by traffic" empty="Nothing was moved in this period." format={bytes} items={top(traffic.data.places, (g) => [g.dimensions.coloCity, g.dimensions.coloCountry].filter(Boolean).join(', ') || 'Unknown', both)} />}
              <BarList title="Requests by type" empty="No bucket was used in this period." items={top(slots, (g) => g.dimensions.actionType, (g) => g.sum.requests)} />
            </div>
            <Remarks>{pointNote(range)} Figures are estimates from samples, and transfers below 100 KiB are not counted in the bandwidth. Downloads are free.</Remarks>
          </div>
        )}
      </Async>
    </div>
  );
}
