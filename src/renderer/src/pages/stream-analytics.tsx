import { Clock, Hourglass, Users } from 'lucide-react';
import { useAccount } from '../lib/account';
import { call, get, useApi } from '../lib/api';
import { ANALYTICS, compares, delta, deltaNote, figures, ms } from '../lib/data-metrics';
import { country, num } from '../lib/format';
import { course, finest, pointNames, pointNote, rangeOf, top, type Range, type RangeId } from '../lib/ranges';
import { nameOf, readVideos, type LiveInput } from '../lib/stream';
import { BarList } from '../ui/chart';
import { RangePicker, useRange } from '../ui/figures';
import { Async, Card, Empty } from '../ui/kit';
import { Trend, Trends } from '../ui/trend';
import { go } from '../lib/route';
import { LIVE, openVideo, PAGE } from './stream';
import { Remarks } from './stores';

const WATCHED = 'streamMinutesViewedAdaptiveGroups', PLAYED = 'streamCMCDAdaptiveGroups';
type Sum = { sum: { minutesViewed: number } };
interface Answer {
  slots: (Sum & { dimensions: { slot: string; mediaType: string } })[];
  before: Sum[];
  places: (Sum & { dimensions: { clientCountryName: string } })[];
  videos?: (Sum & { dimensions: { videoId: string } })[];
  creators?: (Sum & { dimensions: { creatorId: string } })[];
  people: { uniq: { viewers: number }; avg: { bufferStarvationDuration: number; initialBufferStarvationDuration: number } }[];
  course: { uniq: { viewers: number }; avg: { bufferStarvationDuration: number }; dimensions: { slot: string } }[];
  kinds: { uniq: { viewers: number }; dimensions: { resolution: string } }[];
}

/** Without an ID, the figures are for all videos and live streams. */
async function load(account: string, at: RangeId, id?: string) {
  const range = rangeOf(at), { since, until, before, field } = range, compare = compares(range), time = 'datetime_geq: $since, datetime_leq: $until';
  const only = id ? ', videoId: $id' : '';
  const data = await figures<Answer>(account, `query StreamFigures($account: string!, $since: Time!, $until: Time!${compare ? ', $before: Time!' : ''}${id ? ', $id: string!' : ''}) {
    viewer { accounts(filter: { accountTag: $account }) {
      slots: ${WATCHED}(limit: 10000, filter: { ${time}${only} }) { sum { minutesViewed } dimensions { slot: ${field} mediaType } }
      ${compare ? `before: ${WATCHED}(limit: 1, filter: { datetime_geq: $before, datetime_lt: $since${only} }) { sum { minutesViewed } }` : ''}
      places: ${WATCHED}(limit: 50, filter: { ${time}${only} }, orderBy: [sum_minutesViewed_DESC]) { sum { minutesViewed } dimensions { clientCountryName } }
      ${id ? '' : `videos: ${WATCHED}(limit: 25, filter: { ${time} }, orderBy: [sum_minutesViewed_DESC]) { sum { minutesViewed } dimensions { videoId } }
      creators: ${WATCHED}(limit: 25, filter: { ${time}, creatorId_neq: "" }, orderBy: [sum_minutesViewed_DESC]) { sum { minutesViewed } dimensions { creatorId } }`}
      people: ${PLAYED}(limit: 1, filter: { ${time}${only} }) { uniq { viewers } avg { bufferStarvationDuration initialBufferStarvationDuration } }
      course: ${PLAYED}(limit: 10000, filter: { ${time}${only} }) { uniq { viewers } avg { bufferStarvationDuration } dimensions { slot: ${field} } }
      kinds: ${PLAYED}(limit: 20, filter: { ${time}${only} }) { uniq { viewers } dimensions { resolution } }
    } }
  }`, { since, until, ...(compare && { before }), ...(id && { id }) });
  return { range, slots: [], before: [], places: [], videos: [], creators: [], people: [], course: [], kinds: [], ...data } as Required<Answer> & { range: Range };
}

/** Names for the IDs in the figures. What people watch over WebRTC is counted for the live input. A deleted video keeps its ID. */
function useNames(ids: string[]) {
  const account = useAccount(), key = [...ids].sort();
  return useApi(['stream-names', account.id, key], async () => {
    const path = `/accounts/${account.id}/stream`, { videos } = readVideos((await call({ path, query: { id: key.join(','), limit: 100 }, raw: true })).text ?? '{}');
    const inputs = videos.length < key.length ? (await get<{ liveInputs?: LiveInput[] }>(`${path}/live_inputs`)).liveInputs ?? [] : [];
    return { names: Object.fromEntries([...inputs, ...videos].map((v) => [v.uid, nameOf(v)])), inputs: new Set(inputs.map((i) => i.uid)) };
  }, { enabled: ids.length > 0, keep: true });
}

/** A time without players had no viewers. */
export const viewersIn = (range: Range, list: { uniq: { viewers: number }; dimensions: { slot: string } }[]) => course(range, list, (g) => g.dimensions.slot, (g) => g.uniq.viewers, 'max').map((n) => n ?? 0);
const minutes = (list: Sum[]) => list.reduce((n, g) => n + g.sum.minutesViewed, 0);
const PRICE = 1 / 1000;
const usd = (n: number) => new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(n);

/** Minutes, viewers and places: of one video or of everything. */
export function VideoFigures({ range: at, id, live }: { range: RangeId; id?: string; /** A broadcast that goes on. */ live?: boolean }) {
  const account = useAccount(), query = useApi(['stream-figures', account.id, id ?? null, at], () => load(account.id, at, id), { keep: true });
  const { data: { names, inputs } = { names: {} as Record<string, string>, inputs: new Set<string>() } } = useNames(query.data?.videos.map((g) => g.dimensions.videoId) ?? []);
  return (
    <Async query={query} bare needs={ANALYTICS} rows={8}>
      {({ range, slots, before, places, videos, creators, people: [all], course: steps, kinds }) => {
        const points = pointNames(range), each = finest(range), sum = minutes(slots), slotOf = (g: { dimensions: { slot: string } }) => g.dimensions.slot, saved = slots.filter((g) => g.dimensions.mediaType === 'downloads'), watched = slots.filter((g) => g.dimensions.mediaType !== 'downloads');
        const count = (list: typeof slots) => course(range, list, slotOf, (g) => g.sum.minutesViewed, 'sum');
        if (!slots.length && !steps.length) return <Card><Empty title="Nobody watched in this period">{live ? 'The first figures come a few minutes after the start.' : id ? 'Choose a longer period, or come back when the video was watched.' : 'As soon as somebody watches one of your videos, you see here how long, where and which one.'}</Empty></Card>;
        return (
          <div className="stack">
            <Trends>
              <Trend title="Minutes delivered" icon={Clock} value={num(sum)} delta={delta(range, sum, before.length ? minutes(before) : undefined)} note={deltaNote(range)} bars wide points={points} lines={[{ name: 'Watched', values: count(watched) }, ...(saved.length ? [{ name: 'Downloaded', values: count(saved) }] : [])]} />
            </Trends>
            <Trends>
              <Trend title="Viewers" icon={Users} value={num(all?.uniq.viewers)} note="Sessions in the player of Stream, not people" points={points} lines={[{ name: range.id === '3d' || range.id === '7d' ? 'Viewers in the busiest hour' : 'Viewers', values: viewersIn(range, steps) }]} />
              <Trend title="Waiting while playing" icon={Hourglass} value={ms(all?.avg.bufferStarvationDuration)} note={all ? `Average. Before the start: ${ms(all.avg.initialBufferStarvationDuration)}` : 'No player reported it'} format={ms} points={pointNames(each)} lines={[{ name: 'Waiting', values: course(each, steps, slotOf, (g) => g.avg.bufferStarvationDuration, 'last'), color: 'var(--series-2)' }]} />
            </Trends>
            <div className="md-half">
              {!id && <BarList title="Most watched" items={top(videos, (g) => names[g.dimensions.videoId] ?? g.dimensions.videoId, (g) => g.sum.minutesViewed, (g) => g.dimensions.videoId)} empty="Nothing was watched in this period." onPick={({ id: video }) => (inputs.has(video) ? go(PAGE, LIVE, video) : openVideo(video, 'metrics'))} pickLabel="Open" />}
              <BarList title="Countries" items={top(places, (g) => country(g.dimensions.clientCountryName), (g) => g.sum.minutesViewed)} empty="Cloudflare knows no countries for this period." />
              {!id && creators.length > 0 && <BarList title="Creators" items={top(creators, (g) => g.dimensions.creatorId, (g) => g.sum.minutesViewed)} empty="" />}
              <BarList title="Viewers by size of the picture" items={top(kinds, (g) => g.dimensions.resolution || 'Unknown', (g) => g.uniq.viewers)} empty="No player reported it." />
            </div>
            <Remarks>{pointNote(range, true)} Lists show minutes. Delivered minutes cost {usd(1)} for 1,000, so these are about {usd(sum * PRICE)}. A download counts like the whole video. Figures are estimates and some minutes late.</Remarks>
          </div>
        );
      }}
    </Async>
  );
}

export function StreamAnalytics() {
  const [range, setRange] = useRange('stream', '7d');
  return <div className="stack"><div className="row wrap between md-head"><h2>All videos and live streams</h2><RangePicker value={range} onChange={setRange} /></div><VideoFigures range={range} /></div>;
}
