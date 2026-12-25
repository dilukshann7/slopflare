import type { ComponentType } from 'react';
import { CfError } from '../lib/api';
import { summary } from '../lib/gateway';
import type { RangeId } from '../lib/ranges';
import { go } from '../lib/route';
import { RangePicker } from '../ui/figures';
import { Async, Button, Card, Empty, Page, Tabs } from '../ui/kit';
import { GatewayAnalytics } from './gateway-analytics';
import { NEEDS, useGateway, useGatewayRange, type GatewayTabProps } from './gateway-data';
import { GatewayDomains } from './gateway-domains';
import { GatewayFirewall } from './gateway-firewall';
import { GatewayKeys } from './gateway-keys';
import { GatewayLogs } from './gateway-logs';
import { GatewayOverview } from './gateway-overview';
import { GatewayPolicies } from './gateway-policies';
import { GatewayRouting } from './gateway-routing';
import { GatewaySettings } from './gateway-settings';
import type { ItemProps } from './registry';
import './gateway.css';
import './gateway-rules.css';

export interface GatewayTab {
  /** Stands in the address. */
  id: string;
  label: string;
  body: ComponentType<GatewayTabProps>;
  /** The time ranges that the header offers for this tab. Without them it offers none. */
  ranges?: (sub?: string) => RangeId[];
}
const SHORT: RangeId[] = ['24h', '3d', '7d', '30d'];

/** Another tab needs one more line here. Settings stay last. */
export const GATEWAY_TABS: GatewayTab[] = [
  { id: 'overview', label: 'Overview', body: GatewayOverview, ranges: () => SHORT },
  { id: 'logs', label: 'Logs', body: GatewayLogs },
  { id: 'analytics', label: 'Analytics', body: GatewayAnalytics, ranges: (sub) => (sub === 'users' ? ['7d', '30d'] : SHORT) },
  { id: 'firewall', label: 'Firewall', body: GatewayFirewall },
  { id: 'keys', label: 'Provider keys', body: GatewayKeys },
  { id: 'routing', label: 'Routing', body: GatewayRouting },
  { id: 'domains', label: 'Domains', body: GatewayDomains },
  { id: 'policies', label: 'Policies', body: GatewayPolicies },
  { id: 'settings', label: 'Settings', body: GatewaySettings },
];

/** One gateway. The tab stands in the address, and what is inside of a tab behind it. */
export function GatewayPage({ id, tab, sub }: ItemProps) {
  const { query } = useGateway(id);
  const [chosen, setRange] = useGatewayRange();
  const now = GATEWAY_TABS.find((t) => t.id === tab) ?? GATEWAY_TABS[0], Body = now.body;
  const ranges = now.ranges?.(sub), range = ranges && !ranges.includes(chosen) ? ranges[0] : chosen;
  const gone = query.error instanceof CfError && query.error.status === 404;
  return (
    <Page
      title={id} back={{ label: 'AI Gateway', onClick: () => go('ai-gateway', 'ai-gateway') }} part={tab && now.id !== 'overview' ? now.label : undefined}
      sub={query.data && !gone ? summary(query.data) : undefined}
      actions={ranges && query.data && !gone && <RangePicker value={range} onChange={setRange} options={ranges} />}
    >
      {gone ? <Card><Empty title="This gateway no longer exists" action={<Button onClick={() => go('ai-gateway', 'ai-gateway')}>Show all gateways</Button>}>It may have been deleted elsewhere.</Empty></Card> : (
        <>
          <Tabs tabs={GATEWAY_TABS.map((t): [string, string] => [t.id, t.label])} value={now.id} onChange={(next) => go('ai-gateway', 'ai-gateway', id, next)} />
          <Async query={query} bare needs={NEEDS} rows={8}>{(gateway) => <Body key={now.id} gateway={gateway} sub={sub} range={range} />}</Async>
        </>
      )}
    </Page>
  );
}
