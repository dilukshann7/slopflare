import { Activity, Cpu, Timer, TriangleAlert } from 'lucide-react';
import { useAccount } from '../lib/account';
import { useApi } from '../lib/api';
import { ANALYTICS, compares, delta, deltaNote, figures } from '../lib/data-metrics';
import { num, plural } from '../lib/format';
import { took } from '../lib/observability';
import { course, finest, pct, pointNames, pointNote, rangeOf, share, type Range, type RangeId } from '../lib/ranges';
import { go } from '../lib/route';
import { OUTCOMES } from '../lib/pages-settings';
import { BarList } from '../ui/chart';
import { Async, Card, Empty } from '../ui/kit';
import { Trend, Trends } from '../ui/trend';
import { Remarks } from './stores';

interface Sum { sum: { requests: number; errors: number } }
interface Times { quantiles: { cpuTimeP50: number; cpuTimeP99: number; wallTimeP50: number; wallTimeP99: number } }
interface Answer {
  slots: (Sum & Times & { dimensions: { slot: string } })[]; all: (Sum & Times)[]; before?: Sum[];
  codes: (Sum & { dimensions: { httpResponseStatus: number } })[]; states: (Sum & { dimensions: { status: string } })[];
  workers?: (Sum & Times & { dimensions: { scriptName: string } })[];
}
const SET = 'workersInvocationsAdaptive', TIMES = 'quantiles { cpuTimeP50 cpuTimeP99 wallTimeP50 wallTimeP99 }', MOST = 100;

async function load(account: string, namespace: string, worker: string | undefined, id: RangeId): Promise<Answer & { range: Range }> {
  const range = rangeOf(id), { since, until, before, field } = range, compare = compares(range), who = `dispatchNamespaceName: $namespace${worker ? ', scriptName: $worker' : ''}`, now = `filter: { ${who}, datetime_geq: $since, datetime_leq: $until }`;
  const data = await figures<Answer>(account, `query CustomerWorkers($account: string!, $namespace: string!${worker ? ', $worker: string!' : ''}, $since: Time!, $until: Time!${compare ? ', $before: Time!' : ''}) {
    viewer { accounts(filter: { accountTag: $account }) {
      slots: ${SET}(limit: 10000, ${now}) { sum { requests errors } ${TIMES} dimensions { slot: ${field} } }
      all: ${SET}(limit: 1, ${now}) { sum { requests errors } ${TIMES} }
      ${compare ? `before: ${SET}(limit: 1, filter: { ${who}, datetime_geq: $before, datetime_lt: $since }) { sum { requests errors } }` : ''}
      codes: ${SET}(limit: 30, ${now}, orderBy: [sum_requests_DESC]) { sum { requests errors } dimensions { httpResponseStatus } }
      states: ${SET}(limit: 30, ${now}, orderBy: [sum_requests_DESC]) { sum { requests errors } dimensions { status } }
      ${worker ? '' : `workers: ${SET}(limit: ${MOST}, ${now}, orderBy: [sum_requests_DESC]) { sum { requests errors } ${TIMES} dimensions { scriptName } }`}
    } }
  }`, { namespace, ...(worker && { worker }), since, until, ...(compare && { before }) });
  return { slots: [], all: [], codes: [], states: [], ...data, range };
}

/** Cloudflare writes these times in microseconds. */
const us = (n: number | null | undefined) => took(n === null || n === undefined ? undefined : n / 1000);
const stateName = (s: string) => OUTCOMES[s] ?? (s || 'Not known');

/** Requests, errors and times of all Workers in a namespace, or of a single one. */
export function PlatformMetrics({ namespace, worker, range: id }: { namespace: string; worker?: string; range: RangeId }) {
  const account = useAccount(), query = useApi(['platform-metrics', account.id, namespace, worker ?? '', id], () => load(account.id, namespace, worker, id), { keep: true });
  return (
    <Async query={query} bare rows={8} needs={ANALYTICS}>
      {({ range, slots, all: [all], before, codes, states, workers = [] }) => {
        if (!all?.sum.requests) return <Card><Empty title={worker ? 'Nobody used this Worker' : 'Nobody used these Workers'}>There were no requests in this period. New ones appear some minutes after they happened.</Empty></Card>;
        const points = pointNames(range), each = finest(range), names = pointNames(each), at = (s: { dimensions: { slot: string } }) => s.dimensions.slot, { requests, errors } = all.sum, was = before?.[0]?.sum, line = (value: (q: Times['quantiles']) => number) => course(each, slots, at, (s) => value(s.quantiles), 'last'), q = all.quantiles;
        const good = course(range, slots, at, (s) => s.sum.requests - s.sum.errors, 'sum'), bad = course(range, slots, at, (s) => s.sum.errors, 'sum');
        return (
          <div className="stack">
            <Trends>
              <Trend title="Requests" icon={Activity} value={num(requests)} delta={delta(range, requests, was?.requests)} note={deltaNote(range)} bars points={points} lines={[{ name: 'Successful', values: good }, { name: 'Failed', values: bad }]} />
              <Trend title="Failed" icon={TriangleAlert} value={pct(share(errors, requests))} note={plural(errors, 'request')} format={pct} points={points} lines={[{ name: 'Failed', values: good.map((n, i) => share(bad[i], n + bad[i])), color: 'var(--series-2)' }]} />
              <Trend title="CPU time" icon={Cpu} value={us(q.cpuTimeP50)} note={`Median. The slowest 1% took ${us(q.cpuTimeP99)} or more`} format={us} points={names} lines={[{ name: 'Median', values: line((x) => x.cpuTimeP50) }, { name: 'Slowest 1%', values: line((x) => x.cpuTimeP99) }]} />
              <Trend title="Total time" icon={Timer} value={us(q.wallTimeP50)} note={`Median, with waiting. The slowest 1% took ${us(q.wallTimeP99)} or more`} format={us} points={names} lines={[{ name: 'Median', values: line((x) => x.wallTimeP50) }, { name: 'Slowest 1%', values: line((x) => x.wallTimeP99) }]} />
            </Trends>
            {!worker && (
              <Card title="Most used Workers">
                <div className="table-wrap"><table>
                  <thead><tr><th>Worker</th><th className="num">Requests</th><th className="num">Share</th><th className="num">Failed</th><th className="num">CPU time</th><th className="num">Slowest 1%</th></tr></thead>
                  <tbody>{workers.map(({ dimensions: { scriptName: name }, sum, quantiles }) => <tr key={name}><td><div className="cell">{name ? <button type="button" className="link" title={name} onClick={() => go('platforms', 'platforms', namespace, name)}>{name}</button> : <span className="faint">Not known</span>}</div></td><td className="num">{num(sum.requests)}</td><td className="num">{pct(share(sum.requests, requests))}</td><td className="num">{pct(share(sum.errors, sum.requests))}</td><td className="num">{us(quantiles.cpuTimeP50)}</td><td className="num">{us(quantiles.cpuTimeP99)}</td></tr>)}</tbody>
                </table></div>
                {workers.length >= MOST && <div className="table-foot"><span>The {MOST} with the most requests.</span></div>}
              </Card>
            )}
            <div className="ac-half">
              <BarList title="How requests ended" items={states.map((s) => ({ id: s.dimensions.status, label: stateName(s.dimensions.status), value: s.sum.requests }))} empty="Nothing ran in this period." />
              <BarList title="Status codes" items={codes.map((c) => ({ label: c.dimensions.httpResponseStatus ? String(c.dimensions.httpResponseStatus) : 'No web answer', value: c.sum.requests }))} empty="Nothing ran in this period." />
            </div>
            <Remarks>{pointNote(range, true)} The figures are estimates from samples, and are there also for Workers that keep no logs.</Remarks>
          </div>
        );
      }}
    </Async>
  );
}
