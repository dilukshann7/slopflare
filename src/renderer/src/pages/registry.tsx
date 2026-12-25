import type { ComponentType } from 'react';
import { AiSearchPage, SearchHome } from './ai-search';
import { ContainerPage } from './containers';
import { DurableObjectPage } from './durable-objects';
import { GatewayPage } from './gateway';
import { GatewayCredits } from './gateway-credits';
import { CustomProviderPage } from './gateway-providers';
import { HyperdrivePage } from './hyperdrive';
import { ImagesSettings } from './images';
import { ImagesAnalytics } from './images-analytics';
import { PicturePage } from './images-item';
import { QueuePage } from './queues';
import { Transformations } from './images-transform';
import { RealtimeAppPage, TurnKeyPage } from './realtime';
import { KitPage } from './realtime-kit';
import { StreamAnalytics } from './stream-analytics';
import { VectorIndexPage } from './vectorize';
import { WorkflowPage } from './workflows';
import { LivePage } from './stream-live';
import { StreamSettings } from './stream-settings';
import { VideoPage } from './stream-video';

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
  'ai-gateway/ai-gateway': GatewayPage,
  'ai-gateway/custom-providers': CustomProviderPage,
  'ai-search/ai-search': AiSearchPage,
  'containers/containers': ContainerPage,
  'durable-objects/durable-objects': DurableObjectPage,
  'hyperdrive/hyperdrive': HyperdrivePage,
  'images/images': PicturePage,
  'queues/queues': QueuePage,
  'realtime/kit': KitPage,
  'realtime/realtime': RealtimeAppPage,
  'realtime/turn': TurnKeyPage,
  'stream/live': LivePage,
  'stream/videos': VideoPage,
  'vectorize/vectorize': VectorIndexPage,
  'workflows/workflows': WorkflowPage,
};

/** Parts that stand beside the lists of a product, by the ID of the product. */
export const PARTS: Record<string, Part[]> = {
  'ai-gateway': [{ id: 'credits', label: 'Credits', body: GatewayCredits }],
  'ai-search': [{ id: 'instances', label: 'Instances', first: true, body: SearchHome }],
  images: [{ id: 'analytics', label: 'Analytics', body: ImagesAnalytics }, { id: 'transformations', label: 'Transformations', body: Transformations }, { id: 'settings', label: 'Settings', body: ImagesSettings }],
  stream: [{ id: 'analytics', label: 'Analytics', body: StreamAnalytics }, { id: 'settings', label: 'Settings', body: StreamSettings }],
};
