import { useState, type ReactNode } from 'react';
import type { CfError } from '../lib/api';
import { permissionName } from '../lib/token';
import { rangeLabel, type RangeId } from '../lib/ranges';
import { Segmented, StaleNote } from './kit';
import '../pages/ai.css';

interface QueryLike<T> {
  data: T | undefined;
  error: Error | null;
  dataUpdatedAt?: number;
  isRefetchError?: boolean;
  refetch: () => unknown;
}

/** GraphQL refuses with a message only, not with a status. */
export const refused = (error: Error) => (error as CfError).denied || /not authorized/i.test(error.message);

/** Figures beside a list. If they cannot be loaded, one line says so and the list stays usable. `needs` is the permission for them. */
export function Figures<T>({ query, what, needs, children }: { query: QueryLike<T>; what: string; needs?: string; children: (data: T) => ReactNode }) {
  // Only the main figures of a page name a permission, so the line appears once.
  if (query.data !== undefined) return <>{needs && <StaleNote query={query} bare />}{children(query.data)}</>;
  if (query.error && refused(query.error) && needs) return <p className="ai-quiet">To see {what}, add the permission “{permissionName(needs)}” to your API token.</p>;
  if (query.error) return <p className="ai-quiet">Could not load {what}. {query.error.message}</p>;
  return <section className="card"><div className="loading" role="status" aria-label="Loading"><i style={{ width: '30%' }} /><i /></div></section>;
}

export const Tile = ({ label, value, note }: { label: ReactNode; value: ReactNode; note?: ReactNode }) => <div className="card tile"><span className="label">{label}</span><span className="value">{value}</span>{note && <span className="note">{note}</span>}</div>;

/** What was chosen stays until the app is closed, also on another item of the same kind. */
const chosen = new Map<string, RangeId>();
/** The time range of a page. `of` names the kind of page, such as "queue". */
export function useRange(of: string, first: RangeId = '24h') {
  const [id, setId] = useState(chosen.get(of) ?? first);
  return [id, (next: RangeId) => { chosen.set(of, next); setId(next); }] as const;
}
const RANGES: RangeId[] = ['24h', '3d', '7d', '30d'];
/** Belongs into the `actions` of a page, or above the figures of a part. */
export const RangePicker = ({ value, onChange, options = RANGES }: { value: RangeId; onChange: (id: RangeId) => void; options?: RangeId[] }) => <Segmented label="Period" value={value} onChange={onChange} options={options.map((id) => [id, rangeLabel(id)])} />;
