import { useMemo, type ComponentType } from 'react';
import type { Resource, Row } from '../lib/resource';
import { useRoute } from '../lib/route';
import type { Zone } from '../lib/types';
import { dash, num } from '../lib/format';
import { ResourceCard, type MoreColumn } from '../ui/resource';
import { AddBalancer, BalancerPage } from './balancing-balancer';
import { useDayRequests } from './balancing-metrics';
import { BALANCER_STATE } from './balancing-parts';
import { CertificateList } from './certificates';
import { CloudConnectors } from './cloud-connector';
import { HostnamePage, HostnameQuota } from './custom-hostname';
import { AddHealthCheck, healthColumns, HealthPage } from './health-check';
import { SpectrumFigures, spectrumColumns } from './spectrum';
import { CertificateHosts } from './ssl-client';
import { OriginPulls } from './ssl-origin-pulls';
import { WaitingCertificates } from './ssl-proof';
import { Crawlers, roomColumns, RoomPage } from './waiting-room';

export interface ZoneItemProps {
  zone: Zone;
  id: string;
  /** What stands in the address after the ID. */
  tab?: string;
}
/**
 * Own pages for single items of the lists of a domain, as `tab/list`, which stand in the address after the list.
 * They draw the whole `Page`. The list needs `opens: true`, and lib/motion.ts has to know them.
 */
export const ZONE_ITEMS: Record<string, ComponentType<ZoneItemProps>> = { 'balancing/balancers': BalancerPage, 'balancing/health': HealthPage, 'balancing/waiting': RoomPage, 'hostnames/hostnames': HostnamePage };

type InZone = ComponentType<{ zone: Zone }>;
interface Extra {
  /** Takes the place of the list. */
  list?: ComponentType<{ zone: Zone; def: Resource }>;
  toolbar?: InZone;
  above?: InZone;
  below?: InZone;
  columns?: (zone: Zone) => MoreColumn[];
}
const balancerColumns = (zone: Zone): MoreColumn[] => [BALANCER_STATE, { label: 'Requests, 24 h', cell: function Requests({ row }: { row: Row }) { const { data } = useDayRequests(zone); return <>{data ? num(data[row.name] ?? 0) : <span className="faint">{dash}</span>}</>; } }];
/** What a list of a domain needs besides its rows, by the ID of the list. */
const EXTRA: Record<string, Extra> = {
  edge: { above: WaitingCertificates },
  origin: { list: CertificateList, below: OriginPulls },
  client: { list: CertificateList, above: CertificateHosts },
  balancers: { toolbar: AddBalancer, columns: balancerColumns },
  health: { toolbar: AddHealthCheck, columns: healthColumns },
  waiting: { below: Crawlers, columns: roomColumns },
  hostnames: { above: HostnameQuota },
  spectrum: { above: SpectrumFigures, columns: spectrumColumns },
  'cloud-connector': { list: CloudConnectors },
};

/** A list of a domain with everything that belongs to it. */
export function ZoneList({ zone, def }: { zone: Zone; def: Resource }) {
  const { list: List, toolbar: Toolbar, above: Above, below: Below, columns } = EXTRA[def.id] ?? {}, tab = useRoute()[2], more = useMemo(() => columns?.(zone), [zone.id, def.id]);
  return (
    <>
      {Above && <Above zone={zone} />}
      {List ? <List def={def} zone={zone} /> : <ResourceCard def={def} zone={zone} place={def.opens && ZONE_ITEMS[`${tab}/${def.id}`] ? ['zones', zone.id, tab, def.id] : undefined} toolbar={Toolbar && <Toolbar zone={zone} />} more={more} />}
      {Below && <Below zone={zone} />}
    </>
  );
}
