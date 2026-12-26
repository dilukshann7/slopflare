import { Activity, Coins, DatabaseZap, Hash, Timer, TriangleAlert } from 'lucide-react';
import { useState } from 'react';
import { useAccount } from '../lib/account';
import { bridge, graphql, useApi } from '../lib/api';
import { num, percent } from '../lib/format';
import { merge, METRICS, NOTHING, providerName, PROVIDERS, restAddress, sample, took, usd, WAYS, type Metric, type Sums, type Way } from '../lib/gateway';
import { course, finest, pointNames, pointNote, rangeOf } from '../lib/ranges';
import { go } from '../lib/route';
import { change } from '../lib/worker';
import { BarList } from '../ui/chart';
import { Async, Card, CopyButton, Field, Segmented } from '../ui/kit';
import { Trend, Trends } from '../ui/trend';
import { FIGURES_NEED, LogsOff, SAMPLED, SUMS, useGatewayFilters, type GatewayTabProps } from './gateway-data';

interface Point extends Sums {
  quantiles: { durationMsP50: number; durationMsP95: number };
  dimensions: { time: string };
}
interface Figures {
  now: (Sums & { quantiles: Point['quantiles'] })[];
  before: (Sums & { quantiles: Point['quantiles'] })[];
  points: Point[];
  kinds: (Sums & { dimensions: { provider: string; model: string } })[];
}

export function GatewayOverview({ gateway, range: id }: GatewayTabProps) {
  const account = useAccount();
  const query = useApi(['ai-gateway-overview', account.id, gateway.id, id], async () => {
    const range = rangeOf(id), filter = 'gateway: $gateway, datetime_geq: $since, datetime_leq: $until', times = 'quantiles { durationMsP50 durationMsP95 }';
    const data = await graphql<{ viewer: { accounts: Figures[] } }>(
      `query GatewayOverview($account: string!, $gateway: string!, $since: Time!, $until: Time!, $before: Time!) {
        viewer {
          accounts(filter: { accountTag: $account }) {
            now: aiGatewayRequestsAdaptiveGroups(limit: 1, filter: { ${filter} }) { ${SUMS} ${times} }
            before: aiGatewayRequestsAdaptiveGroups(limit: 1, filter: { gateway: $gateway, datetime_geq: $before, datetime_lt: $since }) { ${SUMS} ${times} }
            points: aiGatewayRequestsAdaptiveGroups(limit: 1000, filter: { ${filter} }, orderBy: [${range.field}_ASC]) { ${SUMS} ${times} dimensions { time: ${range.field} } }
            kinds: aiGatewayRequestsAdaptiveGroups(limit: 1000, filter: { ${filter} }, orderBy: [count_DESC]) { ${SUMS} dimensions { provider model } }
          }
        }
      }`,
      { account: account.id, gateway: gateway.id, since: range.since, until: range.until, before: range.before },
    );
    return { range, ...data.viewer.accounts[0] };
  }, { keep: true });
  return (
    <div className="stack">
      {!gateway.collect_logs && <LogsOff gateway={gateway} />}
      <Async query={query} bare needs={FIGURES_NEED} rows={8}>
        {({ range, now: [now = { ...NOTHING, quantiles: undefined }], before: [before], points: groups, kinds }) => {
          if (!now.count && !before?.count) return <Connect gateway={gateway.id} secured={!!gateway.authentication} note={`No requests in the last ${range.label}. Send the first one like this, and its figures appear here.`} />;
          const points = pointNames(range), each = finest(range), timeOf = (g: Point) => g.dimensions.time, of = (f: (g: Point) => number) => course(range, groups, timeOf, f, 'sum');
          const compared = before?.count ? `Compared with the ${range.label} before` : '';
          const { count, sum } = now, old = before?.sum, tokens = sum.tokensIn + sum.tokensOut;
          return (
            <div className="stack">
              <div className="gw-six"><Trends>
                <Trend title="Requests" icon={Activity} value={num(count)} delta={change(count, before?.count)} note={compared} bars points={points} lines={[{ name: 'Requests', values: of((g) => g.count) }]} />
                <Trend title="Tokens" icon={Hash} value={num(tokens)} delta={old && change(tokens, old.tokensIn + old.tokensOut)} note={`${num(sum.tokensIn)} in, ${num(sum.tokensOut)} out`} bars points={points} lines={[{ name: 'In', values: of((g) => g.sum.tokensIn) }, { name: 'Out', values: of((g) => g.sum.tokensOut) }]} />
                <Trend title="Cost" icon={Coins} value={usd(sum.cost)} delta={old && change(sum.cost, old.cost)} note={count ? `About ${usd(sum.cost / count)} per request` : ''} bars points={points} format={usd} lines={[{ name: 'Cost', values: of((g) => g.sum.cost) }]} />
                <Trend title="Errors" icon={TriangleAlert} value={num(sum.erroredRequests)} delta={old && change(sum.erroredRequests, old.erroredRequests)} note={`${percent(sum.erroredRequests, count)} of all requests failed`} bars points={points} lines={[{ name: 'Errors', values: of((g) => g.sum.erroredRequests), color: 'var(--bad)' }]} />
                <Trend title="From cache" icon={DatabaseZap} value={num(sum.cachedRequests)} delta={old && change(sum.cachedRequests, old.cachedRequests)} note={gateway.cache_ttl || sum.cachedRequests ? `${percent(sum.cachedRequests, count)} of all requests cost nothing` : 'The cache is off. Settings can turn it on'} bars points={points} lines={[{ name: 'From cache', values: of((g) => g.sum.cachedRequests) }]} />
                <Trend title="Time to answer" icon={Timer} value={took(now.quantiles?.durationMsP50)} delta={now.quantiles && change(now.quantiles.durationMsP50, before?.quantiles.durationMsP50)} note={now.quantiles ? `Median. The slowest 5% took ${took(now.quantiles.durationMsP95)} or more` : ''} points={pointNames(each)} format={took}
                  lines={[{ name: 'Median', values: course(each, groups, timeOf, (g) => g.quantiles.durationMsP50, 'last') }, { name: 'Slowest 5%', values: course(each, groups, timeOf, (g) => g.quantiles.durationMsP95, 'last') }]} />
              </Trends></div>
              <Shares gateway={gateway.id} kinds={kinds} />
              <p className="small muted">{pointNote(range, true)} {SAMPLED}</p>
              <Connect gateway={gateway.id} secured={!!gateway.authentication} />
            </div>
          );
        }}
      </Async>
      {/* Without the permission for figures, this is still useful. */}
      {query.error && !query.data && <Connect gateway={gateway.id} secured={!!gateway.authentication} />}
    </div>
  );
}

const SHOWN: Metric[] = ['requests', 'tokens', 'cost', 'errors'];
/** Who answered. A click shows the same in the analytics. */
function Shares({ gateway, kinds }: { gateway: string; kinds: Figures['kinds'] }) {
  const [metric, setMetric] = useState<Metric>('requests');
  const [, setFilters] = useGatewayFilters(gateway);
  const { of, format, label } = METRICS[metric];
  const list = (nameOf: (g: Figures['kinds'][number]) => string, labelOf: (name: string) => string) => merge(kinds, nameOf).map((g) => ({ id: g.name, label: labelOf(g.name), value: of(g) })).filter((g) => g.value > 0).sort((a, b) => b.value - a.value);
  const open = (field: string) => ({ id }: { id?: string }) => {
    if (id) setFilters([{ field, op: 'is', value: id }]);
    go('ai-gateway', 'ai-gateway', gateway, 'analytics');
  };
  const empty = `No ${label.toLowerCase()} in this period.`;
  return (
    <div className="stack tight">
      <div className="row wrap between gw-line"><h2>Who answered</h2><Segmented label="Figure" value={metric} onChange={setMetric} options={SHOWN.map((m): [Metric, string] => [m, METRICS[m].label])} /></div>
      <div className="gw-half">
        <BarList title="By model" items={list((g) => g.dimensions.model, (m) => m || 'Unknown model')} format={format} empty={empty} onPick={open('model')} pickLabel="Show in the analytics" />
        <BarList title="By provider" items={list((g) => g.dimensions.provider, providerName)} format={format} empty={empty} onPick={open('provider')} pickLabel="Show in the analytics" />
      </div>
    </div>
  );
}

const TOKENS = 'https://dash.cloudflare.com/profile/api-tokens';
const DOCS = 'https://developers.cloudflare.com/ai-gateway/usage/providers/';

function Connect({ gateway, secured, note }: { gateway: string; secured: boolean; note?: string }) {
  const account = useAccount();
  const [way, setWay] = useState<Way>('openai');
  const [provider, setProvider] = useState(PROVIDERS[0][0]);
  const code = sample(way, account.id, gateway), rest = restAddress(account.id), address = `https://gateway.ai.cloudflare.com/v1/${account.id}/${gateway}/${provider}`;
  return (
    <Card title="Connect an app" actions={<Segmented label="Kind of app" value={way} onChange={setWay} options={WAYS} />} pad>
      <div className="stack">
        {note && <p>{note}</p>}
        <div className="ai-code"><header><span>{way === 'curl' ? 'Terminal' : 'JavaScript'}</span><CopyButton text={code} label="Copy code" /></header><pre>{code}</pre></div>
        <p className="muted small">
          {way === 'worker' ? 'A Worker needs no token. Models of Workers AI and of other providers work the same way.' : <>The token is a Cloudflare API token with the permission <b>AI Gateway Run</b>. <button type="button" className="link go" onClick={() => bridge.openExternal(TOKENS)}>Create one</button>. You need no account with the provider: Cloudflare charges the credits of your account, unless your own key is stored for the gateway.</>}
        </p>
        <dl className="kv-list gw-addresses">
          <dt>One address for all models</dt>
          <dd className="row"><span className="mono break">{rest}</span><CopyButton text={rest} label="Copy the address for all models" /></dd>
          <dt><Field label="Address of one provider"><select value={provider} onChange={(e) => setProvider(e.target.value)}>{PROVIDERS.map(([id, name]) => <option key={id} value={id}>{name}</option>)}</select></Field></dt>
          <dd className="stack tight">
            <span className="row"><span className="mono break">{address}</span><CopyButton text={address} label="Copy the address of this provider" /></span>
            <span className="small muted">
              For apps that already talk to this provider: put it in place of the provider’s own address and keep your key. {secured ? <>Send the Cloudflare token in the header <span className="mono">cf-aig-authorization</span> as well, as <span className="mono">Bearer</span> and the token.</> : 'This gateway takes such requests without a Cloudflare token. Settings can change that.'}{' '}
              <button type="button" className="link go" onClick={() => bridge.openExternal(DOCS)}>Read more</button>
            </span>
          </dd>
        </dl>
      </div>
    </Card>
  );
}
