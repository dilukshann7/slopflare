import { AppWindow, FileSearch, Timer } from 'lucide-react';
import { useAccount } from '../lib/account';
import { useApi } from '../lib/api';
import { closedBecause, costOf, dollars, minutes, PRICE } from '../lib/browser-more';
import { ANALYTICS, compares, delta, deltaNote, figures, today } from '../lib/data-metrics';
import { num } from '../lib/format';
import { course, pointNames, pointNote, rangeOf, top, type Range, type RangeId } from '../lib/ranges';
import { go } from '../lib/route';
import { BarList } from '../ui/chart';
import { Tile } from '../ui/figures';
import { Async, Button, Card, Empty } from '../ui/kit';
import { Trend, Trends } from '../ui/trend';
import { Allowance, Remarks } from './stores';

interface Time { count: number; sum: { totalSessionDurationMs: number } }
interface Slot { dimensions: { slot: string } }
interface Answer {
  day: Time[]; month: Time[]; times: (Time & Slot)[]; all: Time[]; before?: Time[];
  calls: { count: number; dimensions: { slot: string; endpoint: string } }[];
  atOnce: ({ max: { maxConcurrentSessions: number } } & Slot)[];
  ends: { uniq: { sessionIdCount: number }; dimensions: { browserCloseReason: string } }[];
  workers: { uniq: { sessionIdCount: number }; dimensions: { scriptName: string } }[];
}
const TIME = 'browserRenderingBrowserTimeUsageAdaptiveGroups', EVENTS = 'browserRenderingEventsAdaptiveGroups', VALUES = 'count sum { totalSessionDurationMs }';

async function load(account: string, id: RangeId): Promise<Answer & { range: Range }> {
  const range = rangeOf(id), { since, until, before, field } = range, compare = compares(range), now = 'filter: { datetime_geq: $since, datetime_leq: $until }';
  const data = await figures<Answer>(account, `query BrowserUse($account: string!, $since: Time!, $until: Time!, $day: Time!, $month: Time!${compare ? ', $before: Time!' : ''}) {
    viewer { accounts(filter: { accountTag: $account }) {
      day: ${TIME}(limit: 1, filter: { datetime_geq: $day }) { ${VALUES} }
      month: ${TIME}(limit: 1, filter: { datetime_geq: $month }) { ${VALUES} }
      times: ${TIME}(limit: 10000, ${now}) { ${VALUES} dimensions { slot: ${field} } }
      all: ${TIME}(limit: 1, ${now}) { ${VALUES} }
      ${compare ? `before: ${TIME}(limit: 1, filter: { datetime_geq: $before, datetime_lt: $since }) { ${VALUES} }` : ''}
      calls: browserRenderingApiAdaptiveGroups(limit: 10000, ${now}) { count dimensions { slot: ${field} endpoint } }
      atOnce: browserRenderingBindingSessionsAdaptiveGroups(limit: 10000, ${now}) { max { maxConcurrentSessions } dimensions { slot: ${field} } }
      ends: ${EVENTS}(limit: 50, ${now}) { uniq { sessionIdCount } dimensions { browserCloseReason } }
      workers: ${EVENTS}(limit: 100, ${now}) { uniq { sessionIdCount } dimensions { scriptName } }
    } }
  }`, { since, until, day: `${today()}T00:00:00Z`, month: `${today().slice(0, 7)}-01T00:00:00Z`, ...(compare && { before }) });
  return { day: [], month: [], times: [], all: [], calls: [], atOnce: [], ends: [], workers: [], ...data, range };
}

const ENDPOINTS: Record<string, string> = { snapshot: 'Several formats', content: 'HTML', markdown: 'Markdown', screenshot: 'Pictures', pdf: 'PDF', links: 'Links', scrape: 'Parts of pages', json: 'Data with AI', crawl: 'Crawls' };
const endpointName = (id: string) => { const name = id.replace(/^\/+/, '').replace(/^browser-(run|rendering)\//, ''); return ENDPOINTS[name] ?? (name || 'Not known'); };

/** How much browser time was used, what it costs, and for what. */
export function BrowserOverview({ range: id }: { range: RangeId }) {
  const account = useAccount(), query = useApi(['browser-use', account.id, id], () => load(account.id, id), { keep: true });
  return (
    <Async query={query} bare rows={8} needs={ANALYTICS}>
      {({ range, day: [day], month: [month], times, all: [all], before, calls, atOnce, ends, workers }) => {
        const used = month?.sum.totalSessionDurationMs ?? 0, cost = costOf(used), points = pointNames(range), slot = (s: Slot) => s.dimensions.slot, time = all?.sum.totalSessionDurationMs ?? 0, requests = calls.reduce((n, c) => n + c.count, 0);
        const peaks = course(range, atOnce, slot, (s) => s.max.maxConcurrentSessions, 'max'), most = Math.max(0, ...peaks.map((v) => v ?? 0));
        return (
          <div className="stack">
            <div className="tiles">
              <Allowance label="Browser time today" value={day?.sum.totalSessionDurationMs ?? 0} free={PRICE.free} per="a day" format={minutes} />
              <Allowance label="Browser time this month" value={used} free={PRICE.included} per="a month" plan="Workers Paid:" format={minutes} />
              <Tile label="Cost this month" value={cost === null ? '$0.00' : dollars(cost)} note={`With Workers Paid. More than ${minutes(PRICE.included)} cost $${PRICE.hour} an hour`} />
            </div>
            {!times.length && !requests ? <Card><Empty title="No browser ran in this time" action={<Button kind="primary" onClick={() => go('browser-run', 'page')}>Open a page</Button>}>Open a page here, crawl a website, or let a Worker start a browser.</Empty></Card> : (
              <>
                <Trends>
                  <Trend title="Browser time" icon={Timer} value={minutes(time)} delta={delta(range, time, before?.[0]?.sum.totalSessionDurationMs)} note={`${num(all?.count ?? 0)} browsers${compares(range) ? `. ${deltaNote(range)}` : ''}`} format={minutes} bars points={points} lines={[{ name: 'Browser time', values: course(range, times, slot, (t) => t.sum.totalSessionDurationMs, 'sum') }]} />
                  <Trend title="Requests to the API" icon={FileSearch} value={num(requests)} note="Pages, pictures, PDFs and crawls" bars points={points} lines={[{ name: 'Requests', values: course(range, calls, (c) => c.dimensions.slot, (c) => c.count, 'sum'), color: 'var(--series-2)' }]} />
                  <Trend title="Browsers at the same time" icon={AppWindow} value={num(most)} note="Most in this period. Workers Paid includes 10 on average, and each more costs $2 a month" points={points} lines={[{ name: 'At the same time', values: peaks, color: 'var(--series-3)' }]} />
                </Trends>
                <div className="tools-three">
                  <BarList title="What was asked for" items={top(calls, (c) => endpointName(c.dimensions.endpoint), (c) => c.count)} empty="Nobody used the API in this time." />
                  <BarList title="Workers that opened browsers" items={top(workers, (w) => w.dimensions.scriptName || 'Another program', (w) => w.uniq.sessionIdCount)} empty="No Worker opened a browser in this time." />
                  <BarList title="Why browsers closed" items={top(ends, (e) => closedBecause(e.dimensions.browserCloseReason)?.text ?? '', (e) => (closedBecause(e.dimensions.browserCloseReason) ? e.uniq.sessionIdCount : 0))} empty="No browser closed in this time." />
                </div>
                <Remarks>{pointNote(range)} The figures are estimates from samples. Your invoice counts by billing period and not by calendar month, and rounds to whole hours.</Remarks>
              </>
            )}
          </div>
        );
      }}
    </Async>
  );
}
