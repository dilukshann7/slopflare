import { ArrowDownUp } from 'lucide-react';
import { get, useApi } from '../lib/api';
import { bytes, dash, num } from '../lib/format';
import { rangeOf } from '../lib/ranges';
import type { Row } from '../lib/resource';
import { appTotals, METRICS, type AppTotals, type Columns } from '../lib/spectrum';
import type { Zone } from '../lib/types';
import { Figures } from '../ui/figures';
import type { MoreColumn } from '../ui/resource';
import { Trend, Trends } from '../ui/trend';

const base = (zone: string) => `/zones/${zone}/spectrum/analytics/events`;
const useTotals = (zone: string) => useApi(['spectrum-totals', zone], async () => {
  const { since, until } = rangeOf('24h');
  return appTotals((await get<Columns | null>(`${base(zone)}/summary`, { metrics: METRICS.join(','), dimensions: 'appID,event', since, until })) ?? {});
});

/** Above the list: what went through all apps. Nothing while nobody connects. */
export function SpectrumFigures({ zone }: { zone: Zone }) {
  const totals = useTotals(zone.id).data, any = [...(totals?.values() ?? [])].some((t) => t.connections || t.sent), query = useApi(['spectrum-hours', zone.id], async () => {
    const { since, until } = rangeOf('24h');
    return (await get<Columns | null>(`${base(zone.id)}/bytime`, { metrics: METRICS.join(','), time_delta: 'hour', since, until })) ?? {};
  }, { enabled: any });
  if (!any) return null;
  const add = (key: keyof AppTotals) => [...totals!.values()].reduce((n, t) => n + t[key], 0);
  return (
    <Figures query={query} what="what goes through Spectrum">
      {({ data, time_intervals: hours = [] }) => {
        const [, received = [], sent = []] = (data?.[0]?.metrics as number[][] | undefined) ?? [], points = hours.map(([from]) => new Date(from).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' }));
        return (
          <Trends>
            <Trend wide title="Data through Spectrum, 24 hours" icon={ArrowDownUp} value={bytes(add('sent') + add('received'))} note={`${num(add('connections'))} new connections${add('failed') ? `, and ${num(add('failed'))} that did not get through` : ''}`} bars format={bytes} points={points} lines={[{ name: 'To clients', values: sent }, { name: 'From clients', values: received }]} />
          </Trends>
        );
      }}
    </Figures>
  );
}

export const spectrumColumns = (zone: Zone): MoreColumn[] => {
  const cell = (show: (t: AppTotals) => string) => function Cell({ row }: { row: Row }) { const { data } = useTotals(zone.id); return <>{data ? show(data.get(row.id) ?? { connections: 0, failed: 0, sent: 0, received: 0 }) : <span className="faint">{dash}</span>}</>; };
  return [{ label: 'Connections, 24 h', cell: cell((t) => num(t.connections)) }, { label: 'Data, 24 h', cell: cell((t) => bytes(t.sent + t.received)) }];
};
