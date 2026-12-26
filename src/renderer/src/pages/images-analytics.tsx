import { Activity, Timer, TriangleAlert } from 'lucide-react';
import { useAccount } from '../lib/account';
import { enc, get, useApi } from '../lib/api';
import { ANALYTICS, compares, delta, deltaNote, figures, ms } from '../lib/data-metrics';
import { country, num } from '../lib/format';
import { answerKind, formatName, pictureName, PRICES, statusName, type Picture } from '../lib/images';
import { average, course, pct, pointNames, pointNote, rangeOf, share, split, top, type Range, type RangeId } from '../lib/ranges';
import { BarList } from '../ui/chart';
import { RangePicker, useRange } from '../ui/figures';
import { Async, Card, Empty } from '../ui/kit';
import { Trend, Trends } from '../ui/trend';
import { openPicture } from './images';
import { Remarks } from './stores';

const DATA = 'imagesHostedRequestsAdaptiveGroups';
type By<K extends string> = { count: number; dimensions: Record<K, string> };
interface Answer {
  slots: { count: number; avg: { subrequestDurationMs: number }; dimensions: { slot: string; httpStatus: number } }[];
  before: { count: number }[];
  time: { avg: { subrequestDurationMs: number } }[];
  pictures?: By<'imageId'>[];
  sizes: { count: number; dimensions: { variant: string; isFlexibleVariant: number } }[];
  places: By<'clientCountryName'>[];
  sites: By<'clientRefererHost'>[];
  formats: By<'contentType'>[];
  browsers: By<'userAgentBrowser'>[];
}
async function load(account: string, at: RangeId, id?: string) {
  const range = rangeOf(at), { since, until, before, field } = range, compare = compares(range), only = id ? ', imageId: $id' : '', now = `datetime_geq: $since, datetime_leq: $until${only}`;
  const list = (limit: number, dimensions: string) => `${DATA}(limit: ${limit}, filter: { ${now} }, orderBy: [count_DESC]) { count dimensions { ${dimensions} } }`;
  const data = await figures<Answer>(account, `query PictureFigures($account: string!, $since: Time!, $until: Time!${compare ? ', $before: Time!' : ''}${id ? ', $id: string!' : ''}) {
    viewer { accounts(filter: { accountTag: $account }) {
      slots: ${DATA}(limit: 10000, filter: { ${now} }) { count avg { subrequestDurationMs } dimensions { slot: ${field} httpStatus } }
      time: ${DATA}(limit: 1, filter: { ${now} }) { avg { subrequestDurationMs } }
      ${compare ? `before: ${DATA}(limit: 1, filter: { datetime_geq: $before, datetime_lt: $since${only} }) { count }` : ''}
      ${id ? '' : `pictures: ${list(15, 'imageId')}`}
      sizes: ${list(30, 'variant isFlexibleVariant')}
      places: ${list(50, 'clientCountryName')}
      sites: ${list(30, 'clientRefererHost')}
      formats: ${list(10, 'contentType')}
      browsers: ${list(20, 'userAgentBrowser')}
    } }
  }`, { since, until, ...(compare && { before }), ...(id && { id }) });
  return { range, slots: [], before: [], time: [], pictures: [], sizes: [], places: [], sites: [], formats: [], browsers: [], ...data } as Required<Answer> & { range: Range };
}
/** Names for the IDs in the figures. A deleted picture keeps its ID. */
function useNames(ids: string[]) {
  const account = useAccount(), key = [...ids].sort();
  return useApi(['images-names', account.id, key], async () => {
    const found = await Promise.allSettled(key.map((id) => get<Picture>(`/accounts/${account.id}/images/v1/${enc(id)}`)));
    return Object.fromEntries(found.flatMap((f, i) => (f.status === 'fulfilled' ? [[key[i], pictureName(f.value)]] : [])));
  }, { enabled: ids.length > 0, keep: true });
}
const add = (list: { count: number }[]) => list.reduce((n, g) => n + g.count, 0);
const usd = (n: number) => new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(n);

/** How often pictures were asked for, and what came back: of one picture or of all. */
export function PictureFigures({ range: at, id }: { range: RangeId; id?: string }) {
  const account = useAccount(), query = useApi(['images-figures', account.id, id ?? null, at], () => load(account.id, at, id), { keep: true });
  const { data: names = {} } = useNames(query.data?.pictures.map((g) => g.dimensions.imageId) ?? []);
  return (
    <Async query={query} bare needs={ANALYTICS} rows={8}>
      {({ range, slots, before, time: [time], pictures, sizes, places, sites, formats, browsers }) => {
        const all = add(slots), points = pointNames(range), slotOf = (g: Answer['slots'][number]) => g.dimensions.slot, good = slots.filter((g) => g.dimensions.httpStatus < 400), bad = slots.filter((g) => g.dimensions.httpStatus >= 400), count = (g: { count: number }) => g.count;
        if (!all) return <Card><Empty title={id ? 'Nobody asked for this picture in this period' : 'Nobody asked for a picture in this period'}>{id ? 'Choose a longer period.' : 'As soon as a website shows one of your pictures, you see here how often, where and in which size.'}</Empty></Card>;
        const total = course(range, slots, slotOf, count, 'sum'), wrong = course(range, bad, slotOf, count, 'sum');
        return (
          <div className="stack">
            <Trends>
              <Trend title="Requests" icon={Activity} value={num(all)} delta={delta(range, all, before.length ? add(before) : undefined)} note={deltaNote(range)} bars wide points={points} lines={split(range, slots, slotOf, (g) => answerKind(g.dimensions.httpStatus), count)} />
            </Trends>
            <Trends>
              <Trend title="Not delivered" icon={TriangleAlert} value={num(add(bad))} note={`${pct(share(add(bad), all))} of all requests`} format={pct} points={points} lines={[{ name: 'Not delivered', values: wrong.map((n, i) => share(n, total[i])), color: 'var(--series-2)' }]} />
              <Trend title="Time to answer" icon={Timer} value={ms(time?.avg.subrequestDurationMs)} note="Average at Cloudflare" format={ms} points={points} lines={[{ name: 'Time to answer', values: average(range, good, slotOf, (g) => g.avg.subrequestDurationMs, count) }]} />
            </Trends>
            <div className="md-half">
              {!id && <BarList title="Pictures" items={top(pictures, (g) => names[g.dimensions.imageId] ?? g.dimensions.imageId, count, (g) => g.dimensions.imageId)} empty="No picture was asked for." onPick={({ id: picture }) => openPicture(picture, 'metrics')} pickLabel="Open" />}
              <BarList title="Sizes" items={top(sizes, (g) => (g.dimensions.isFlexibleVariant ? `${g.dimensions.variant} (free size)` : g.dimensions.variant || 'Unknown'), count)} empty="No size is known." />
              <BarList title="Websites that show them" items={top(sites, (g) => g.dimensions.clientRefererHost || 'Opened directly or unknown', count)} empty="No website is known." />
              <BarList title="Countries" items={top(places, (g) => country(g.dimensions.clientCountryName), count)} empty="No country is known." />
              <BarList title="Answers" items={top(slots, (g) => statusName(g.dimensions.httpStatus), count)} empty="There were no answers." />
              <BarList title="Formats" items={top(formats, (g) => formatName(g.dimensions.contentType), count)} empty="No format is known." />
              <BarList title="Browsers" items={top(browsers, (g) => g.dimensions.userAgentBrowser || 'Unknown', count)} empty="No browser is known." />
            </div>
            <Remarks>{pointNote(range)} Delivered pictures cost {usd(PRICES.delivered)} for 100,000. Figures are estimates from samples.</Remarks>
          </div>
        );
      }}
    </Async>
  );
}

export function ImagesAnalytics() {
  const [range, setRange] = useRange('images', '7d');
  return <div className="stack"><div className="row wrap between md-head"><h2>All stored pictures</h2><RangePicker value={range} onChange={setRange} /></div><PictureFigures range={range} /></div>;
}
