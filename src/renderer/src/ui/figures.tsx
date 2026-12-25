import type { ReactNode } from 'react';
import type { CfError } from '../lib/api';
import { permissionName } from '../lib/token';
import { StaleNote } from './kit';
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
