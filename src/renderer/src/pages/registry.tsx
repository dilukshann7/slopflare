import type { ComponentType } from 'react';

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
};

/** Parts that stand beside the lists of a product, by the ID of the product. */
export const PARTS: Record<string, Part[]> = {
};
