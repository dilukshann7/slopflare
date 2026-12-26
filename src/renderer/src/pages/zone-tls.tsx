import { graphql, useApi } from '../lib/api';
import { num } from '../lib/format';
import { rangeOf, pct, share, top } from '../lib/ranges';
import type { Zone } from '../lib/types';
import { refusedBy, TLS, tlsName } from '../lib/zone-names';
import { BarList } from '../ui/chart';
import { Figures } from '../ui/figures';

interface Group { sum: { requests: number }; dimensions: { tls: string } }
/** How visitors connected in the last seven days. */
const useVersions = (zone: Zone) => useApi(['zone-tls', zone.id], async () => {
  const { since, until } = rangeOf('7d');
  const data = await graphql<{ viewer: { zones: { groups: Group[] }[] } }>(
    `query ZoneTls($zone: string!, $since: Time!, $until: Time!) {
      viewer { zones(filter: { zoneTag: $zone }) {
        groups: httpRequestsOverviewAdaptiveGroups(limit: 20, filter: { datetime_geq: $since, datetime_leq: $until }, orderBy: [sum_requests_DESC]) { sum { requests } dimensions { tls: clientSSLProtocol } }
      } }
    }`,
    { zone: zone.id, since, until },
  );
  return (data.viewer.zones[0]?.groups ?? []).map((g) => ({ id: g.dimensions.tls || 'none', requests: g.sum.requests }));
});

/** Beside the minimum version: how many connections it refuses. Says nothing without figures. */
export function TlsRefused({ zone, minimum }: { zone: Zone; minimum: string }) {
  const { data } = useVersions(zone), next = { '1.0': '1.2', '1.1': '1.2' }[minimum], lost = data && next && refusedBy(next, data);
  if (typeof lost !== 'number') return null;
  return <p className="zf-tls">{lost ? `With TLS ${next}, ${pct(lost)} of the encrypted requests of the last 7 days would have been refused.` : `Nobody used a version older than TLS ${next} in the last 7 days.`}</p>;
}

export function TlsVersions({ zone }: { zone: Zone }) {
  const query = useVersions(zone);
  return (
    <Figures query={query} what="which TLS versions visitors use" needs="Analytics Read">
      {(list) => {
        const all = list.reduce((n, g) => n + g.requests, 0);
        if (!all) return null;
        const items = top(list, (g) => tlsName(g.id), (g) => g.requests, (g) => g.id).sort((a, b) => TLS.indexOf(b.id) - TLS.indexOf(a.id));
        return <BarList title="How visitors connected, last 7 days" empty="" items={items.map((i) => ({ ...i, value: share(i.value, all)! }))} format={pct} actions={<span className="muted small">of {num(all)} requests</span>} />;
      }}
    </Figures>
  );
}
