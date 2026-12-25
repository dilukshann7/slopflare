/** Filters that a person puts together, see ui/filters.tsx. */
export type FilterOp = 'is' | 'not' | 'has' | 'without' | 'over' | 'under';
export interface FilterField {
  id: string;
  label: string;
  /** What can be chosen. Without it, a text can be entered. */
  options?: [value: string, label: string][];
  /** The first one is chosen at the start. Default: is, is not. */
  ops?: FilterOp[];
  placeholder?: string;
  hint?: string;
  /** Says what is wrong with a value. */
  check?: (value: string) => string | null | undefined | false;
  /** Values that exist, for the text that was typed so far. They are offered below the field. */
  suggest?: (typed: string) => Promise<string[]>;
}
export interface Filter {
  field: string;
  op: FilterOp;
  value: string;
}

export const FILTER_OPS: Record<FilterOp, string> = { is: 'is', not: 'is not', has: 'contains', without: 'does not contain', over: 'is more than', under: 'is less than' };
export const IS_OR_NOT: FilterOp[] = ['is', 'not'];
const same = (a: Filter, b: Filter) => a.field === b.field && a.op === b.op && a.value === b.value;
/** The list with one more filter. "Is" replaces another "is" of the same field, because both together match nothing. */
export const withFilter = (list: Filter[], filter: Filter) => [...list.filter((f) => !same(f, filter) && !(filter.op === 'is' && f.op === 'is' && f.field === filter.field)), filter];
