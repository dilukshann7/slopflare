import { network } from '../data/network';
import { useAccount } from '../lib/account';
import { graphql, useApi } from '../lib/api';
import { num } from '../lib/format';
import { healthOf, type Health } from '../lib/network';
import { Figures, Tile } from '../ui/figures';
import { Badge } from '../ui/kit';
import { useResource } from '../ui/resource';

const MINUTES = 15;
const QUERY = `query TunnelHealth($account: string!, $from: Time!, $to: Time!) {
  viewer { accounts(filter: { accountTag: $account }) {
    magicTransitTunnelHealthChecksAdaptiveGroups(limit: 1000, filter: { datetime_geq: $from, datetime_lt: $to }) { avg { tunnelState } dimensions { tunnelName } }
  } }
}`;
interface Answer {
  viewer: { accounts: { magicTransitTunnelHealthChecksAdaptiveGroups: { avg: { tunnelState: number }; dimensions: { tunnelName: string } }[] }[] };
}
const ORDER: [Health, string][] = [['active', 'Healthy'], ['pending', 'Problems'], ['down', 'Down'], ['unknown', 'Unknown']];

/** How many tunnels work, above their list. Only the names of those that do not are written out. */
export function TunnelHealth({ kind }: { kind: 'gre' | 'ipsec' }) {
  const account = useAccount();
  const tunnels = useResource(network.find((r) => r.id === kind)!).query.data?.rows ?? [];
  const query = useApi(['tunnel-health', account.id], async () => {
    const now = Date.now();
    const data = await graphql<Answer>(QUERY, { account: account.id, from: new Date(now - MINUTES * 60_000).toISOString(), to: new Date(now).toISOString() });
    return new Map((data.viewer.accounts[0]?.magicTransitTunnelHealthChecksAdaptiveGroups ?? []).map((g) => [g.dimensions.tunnelName, g.avg.tunnelState]));
  }, { enabled: tunnels.length > 0, poll: 60_000 });
  if (!tunnels.length) return null;
  return (
    <Figures query={query} what="the health of your tunnels" needs="Account Analytics Read">
      {(states) => {
        const all = tunnels.map((t) => ({ name: String(t.name), health: healthOf(states.get(t.name), t.health_check?.enabled !== false) }));
        const named = all.filter(({ health }) => health[0] !== 'active');
        return (
          <div className="stack tight">
            <div className="tiles">{ORDER.map(([id, label]) => <Tile key={id} label={<Badge status={id === 'unknown' ? 'paused' : id} label={label} />} value={num(all.filter(({ health }) => health[0] === id).length)} />)}</div>
            <p className="ai-quiet">{named.map(({ name, health }) => `${name}: ${health[1].toLowerCase()}.`).join(' ')} Measured by Cloudflare’s data centers in the last {MINUTES} minutes.</p>
          </div>
        );
      }}
    </Figures>
  );
}
