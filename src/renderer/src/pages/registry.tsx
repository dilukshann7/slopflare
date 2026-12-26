import type { ComponentType } from 'react';
import { AppPage } from './access-app';
import { AccessAnalytics } from './access-figures';
import { BlockPageItem } from './access-pages';
import { PersonPage } from './access-people';
import { GroupPage, PolicyPage } from './access-policy';
import { AccessSettings } from './access-settings';
import { AiSearchPage, SearchHome } from './ai-search';
import { AlertPage } from './alerts';
import { HealthLog } from './balancing-log';
import { MonitorPage } from './balancing-monitor';
import { PoolPage } from './balancing-pool';
import { BillingOverview } from './billing-overview';
import { BillingPayment } from './billing-payment';
import { SubscriptionPage } from './billing-subscription';
import { ContainerPage } from './containers';
import { DevicePage } from './device-page';
import { ProfilePage } from './device-profile';
import { AllResults } from './device-results';
import { DeviceSettings } from './device-settings';
import { DurableObjectPage } from './durable-objects';
import { GatewayPage } from './gateway';
import { GatewayCredits } from './gateway-credits';
import { CustomProviderPage } from './gateway-providers';
import { HyperdrivePage } from './hyperdrive';
import { ImagesSettings } from './images';
import { ImagesAnalytics } from './images-analytics';
import { PicturePage } from './images-item';
import { ToolCalls } from './mcp';
import { PortalPage } from './mcp-portal';
import { ServerPage } from './mcp-server';
import { QueuePage } from './queues';
import { Transformations } from './images-transform';
import { RealtimeAppPage, TurnKeyPage } from './realtime';
import { ListPage } from './list-page';
import { KitPage } from './realtime-kit';
import { RegistrationPage } from './registration';
import { StreamAnalytics } from './stream-analytics';
import { OwnTokens } from './token-list';
import { AccountTokenPage } from './token-page';
import { NetworkSettings } from './tunnel-networks';
import { WidgetPage } from './turnstile';
import { VectorIndexPage } from './vectorize';
import { WorkflowPage } from './workflows';
import { LivePage } from './stream-live';
import { StreamSettings } from './stream-settings';
import { VideoPage } from './stream-video';
import { GatewayApps } from './zt-apps';
import { GatewayLogs } from './zt-gateway-logs';
import { GatewayOverview } from './zt-gateway-overview';
import { GatewaySettings } from './zt-gateway-settings';
import { LocationPage } from './zt-locations';
import { GatewayPolicyPage } from './zt-policies';
import { WebLoad, WebVisits, WebVitals } from './web-analytics';
import { SitePage } from './web-site';

/** What stands in the address after the ID of an item: its tab, and perhaps something inside of it. */
export interface ItemProps {
  id: string;
  tab?: string;
  sub?: string;
}
/** A part of a product that is more than a list. */
export interface Part {
  id: string;
  label: string;
  /** Stands before the lists, and is what the product opens with. */
  first?: boolean;
  /** Gets what stands behind the part in the address. */
  body: ComponentType<{ id?: string; sub?: string }>;
}

/**
 * Own pages for single items of products that are described in data/resources.ts, as `product/list`.
 * They draw the whole `Page`. The list needs `opens: true`, so that a click on a name leads there.
 */
export const ITEMS: Record<string, ComponentType<ItemProps>> = {
  'access/apps': AppPage,
  'access/block-pages': BlockPageItem,
  'access/groups': GroupPage,
  'access/policies': PolicyPage,
  'access/users': PersonPage,
  'ai-gateway/ai-gateway': GatewayPage,
  'ai-gateway/custom-providers': CustomProviderPage,
  'ai-search/ai-search': AiSearchPage,
  'billing/subscriptions': SubscriptionPage,
  'containers/containers': ContainerPage,
  'devices/devices': DevicePage,
  'devices/profiles': ProfilePage,
  'durable-objects/durable-objects': DurableObjectPage,
  'firewall/lists': ListPage,
  'gateway/locations': LocationPage,
  'gateway/rules': GatewayPolicyPage,
  'hyperdrive/hyperdrive': HyperdrivePage,
  'images/images': PicturePage,
  'mcp/portals': PortalPage,
  'mcp/servers': ServerPage,
  'load-balancing/monitors': MonitorPage,
  'load-balancing/pools': PoolPage,
  'notifications/alerts': AlertPage,
  'queues/queues': QueuePage,
  'realtime/kit': KitPage,
  'realtime/realtime': RealtimeAppPage,
  'realtime/turn': TurnKeyPage,
  'registrar/registrar': RegistrationPage,
  'stream/live': LivePage,
  'stream/videos': VideoPage,
  'tokens/tokens': AccountTokenPage,
  'turnstile/turnstile': WidgetPage,
  'vectorize/vectorize': VectorIndexPage,
  'web-analytics/web-analytics': SitePage,
  'workflows/workflows': WorkflowPage,
};

/** Parts that stand beside the lists of a product, by the ID of the product. */
export const PARTS: Record<string, Part[]> = {
  access: [{ id: 'analytics', label: 'Analytics', body: AccessAnalytics }, { id: 'settings', label: 'Settings', body: AccessSettings }],
  'ai-gateway': [{ id: 'credits', label: 'Credits', body: GatewayCredits }],
  'ai-search': [{ id: 'instances', label: 'Instances', first: true, body: SearchHome }],
  billing: [{ id: 'overview', label: 'Overview', first: true, body: BillingOverview }, { id: 'payment', label: 'Payment', body: BillingPayment }],
  devices: [{ id: 'results', label: 'Check results', body: AllResults }, { id: 'settings', label: 'Settings', body: DeviceSettings }],
  gateway: [{ id: 'overview', label: 'Overview', first: true, body: GatewayOverview }, { id: 'logs', label: 'Logs', first: true, body: GatewayLogs }, { id: 'apps', label: 'Apps', body: GatewayApps }, { id: 'settings', label: 'Settings', body: GatewaySettings }],
  images: [{ id: 'analytics', label: 'Analytics', body: ImagesAnalytics }, { id: 'transformations', label: 'Transformations', body: Transformations }, { id: 'settings', label: 'Settings', body: ImagesSettings }],
  mcp: [{ id: 'calls', label: 'Tool calls', body: ToolCalls }],
  'load-balancing': [{ id: 'log', label: 'Log', body: () => <HealthLog /> }],
  networks: [{ id: 'settings', label: 'Settings', body: NetworkSettings }],
  stream: [{ id: 'analytics', label: 'Analytics', body: StreamAnalytics }, { id: 'settings', label: 'Settings', body: StreamSettings }],
  tokens: [{ id: 'own', label: 'Your own tokens', body: OwnTokens }],
  'web-analytics': [{ id: 'visits', label: 'Visits', first: true, body: WebVisits }, { id: 'vitals', label: 'Core Web Vitals', first: true, body: WebVitals }, { id: 'load', label: 'Load time', first: true, body: WebLoad }],
};
