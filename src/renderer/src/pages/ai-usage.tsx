import { Cpu } from 'lucide-react';
import { useAccount } from '../lib/account';
import { shortName, tokens } from '../lib/ai';
import { isHosted } from '../lib/ai-catalog';
import { useApi } from '../lib/api';
import { ANALYTICS, figures, ms } from '../lib/data-metrics';
import { num, percent } from '../lib/format';
import { usd } from '../lib/gateway';
import { beyond, byModel, FREE_NEURONS, lastDays, neuronsOn, untilReset, type Failed, type Use } from '../lib/neurons';
import { pointNames, rangeOf, split, type RangeId } from '../lib/ranges';
import { go } from '../lib/route';
import { Tile } from '../ui/figures';
import { Async, Button, Card, Empty } from '../ui/kit';
import { Trend } from '../ui/trend';
import { Remarks } from './stores';
import './ai-more.css';

export const USAGE_RANGES: RangeId[] = ['7d', '30d'];

/** All of the last 30 days is asked for at once. A shorter time only leaves some of it out. */
function useUsage() {
  const account = useAccount();
  return useApi(['ai-usage', account.id], async () => {
    const range = rangeOf('30d');
    const data = await figures<{ used: Use[]; failed: Failed[] }>(account.id, `query AiUsage($account: string!, $first: Date!, $last: Date!) {
      viewer { accounts(filter: { accountTag: $account }) {
        used: aiInferenceAdaptiveGroups(limit: 10000, filter: { date_geq: $first, date_leq: $last }, orderBy: [date_ASC]) { count sum { totalNeurons totalInputTokens totalOutputTokens totalInferenceTimeMs } dimensions { date modelId } }
        failed: aiInferenceAdaptiveGroups(limit: 10000, filter: { date_geq: $first, date_leq: $last, errorCode_neq: 0 }) { count dimensions { date modelId } }
      } }
    }`, { first: range.firstDay, last: range.lastDay });
    return { range, used: data?.used ?? [], failed: data?.failed ?? [] };
  });
}

/** How much of the free neurons is used, by day and by model. */
export function AiUsage({ range: id }: { range: RangeId }) {
  const query = useUsage(), count = id === '7d' ? 7 : 30;
  return (
    <Async query={query} needs={ANALYTICS} bare rows={8}>
      {({ range: whole, used, failed }) => {
        const range = { ...whole, points: whole.points.slice(-count) }, days = lastDays(count, Date.parse(whole.until));
        const now = neuronsOn(used, days.at(-1)!), full = now >= FREE_NEURONS, over = beyond(used, days), models = byModel(used, failed, days);
        const requests = models.reduce((n, m) => n + m.requests, 0), wrong = models.reduce((n, m) => n + m.failed, 0), total = models.reduce((n, m) => n + m.neurons, 0);
        const inRange = used.filter((u) => days.includes(u.dimensions.date));
        return (
          <div className="stack">
            <section className="card" aria-label="Today">
              <div className="card-head"><h2>Today</h2><div className="end muted small">Starts again in {untilReset()}, at 00:00 UTC</div></div>
              <div className="meter am-today">
                <div className="amount"><b>{num(Math.round(now))}</b><span>of {num(FREE_NEURONS)} free neurons</span></div>
                <div className={`bar-track ${full ? 'full' : ''}`}><i style={{ width: `${Math.min(100, (now / FREE_NEURONS) * 100)}%` }} /></div>
                <p className="small muted">{full ? 'The free part is used up. On Workers Free, models refuse to answer until then. On Workers Paid, 1,000 more neurons cost $0.011.' : 'Beyond that, 1,000 neurons cost $0.011 on Workers Paid. On Workers Free, models stop answering until the next day.'}</p>
              </div>
            </section>
            {!models.length ? <Card><Empty title={`No model was used in the last ${count} days`} action={<Button kind="primary" onClick={() => go('ai')}>Find a model</Button>}>What your apps and your tries use appears here after a few minutes.</Empty></Card> : (
              <>
                <div className="tiles">
                  <Tile label="Requests" value={num(requests)} note={`In the last ${count} days`} />
                  <Tile label="Failed" value={num(wrong)} note={requests ? `${percent(wrong, requests)} of all requests` : undefined} />
                  <Tile label="Beyond the free part" value={num(Math.round(over.neurons))} note={over.days ? `Neurons on ${over.days} ${over.days === 1 ? 'day' : 'days'}` : 'Every day stayed within it'} />
                  <Tile label="What that costs" value={usd(over.cost)} note="About, and only on Workers Paid" />
                </div>
                <Trend wide title="Neurons" icon={Cpu} value={num(Math.round(total))} note={`In the last ${count} days, ${num(Math.round(total / count))} a day on average`} bars points={pointNames(range)} format={(n) => num(Math.round(n))}
                  lines={split(range, inRange, (u) => u.dimensions.date, (u) => shortName(u.dimensions.modelId), (u) => u.sum.totalNeurons)} />
                <Card title={<><h2>By model</h2><span className="count">{models.length}</span></>}>
                  <div className="table-wrap">
                    <table>
                      <thead><tr><th>Model</th><th className="num">Neurons</th><th className="num">Share</th><th className="num">Requests</th><th className="num">Failed</th><th className="num">Tokens in</th><th className="num">Tokens out</th><th className="num">Time</th></tr></thead>
                      <tbody>
                        {models.map((m) => (
                          <tr key={m.id}>
                            <td><div className="cell" title={m.id}>{isHosted(m.id) ? <button className="link" onClick={() => go('ai', m.id)}>{shortName(m.id)}</button> : m.id || 'Unknown model'}</div></td>
                            <td className="num">{num(Math.round(m.neurons))}</td>
                            <td className="num">{percent(m.neurons, total)}</td>
                            <td className="num">{num(m.requests)}</td>
                            <td className={`num ${m.failed ? 'am-bad' : ''}`}>{num(m.failed)}</td>
                            <td className="num">{m.input ? tokens(Math.round(m.input)) : <span className="faint">{'\u2013'}</span>}</td>
                            <td className="num">{m.output ? tokens(Math.round(m.output)) : <span className="faint">{'\u2013'}</span>}</td>
                            <td className="num">{ms(m.time)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </Card>
              </>
            )}
            <Remarks>Days are those of UTC. Cloudflare works these figures out from a sample, so they are estimates, and the latest minutes can be missing. Models of other providers are not in here: <button type="button" className="link go" onClick={() => go('ai-gateway')}>AI Gateway</button> has their costs.</Remarks>
          </div>
        );
      }}
    </Async>
  );
}
