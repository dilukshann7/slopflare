import type { Zone } from '../lib/types';
import { InsightList, Scan, type Place } from './insights';

/** Problems in the setup of one domain. pages/insights.tsx has the same list for the whole account. */
export function Insights({ zone }: { zone: Zone }) {
  const base = `/zones/${zone.id}/security-center/insights`, place: Place = { base, change: base, cache: ['zone-insights', zone.id], needs: 'Zone Settings', what: 'this domain' };
  return (
    <div className="stack">
      <div className="row between wrap"><p className="muted">Mistakes in the setup of this domain, and what is open to attack.</p><Scan {...place} /></div>
      <InsightList place={place} />
    </div>
  );
}
