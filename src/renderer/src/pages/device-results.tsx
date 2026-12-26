import { useInfiniteQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useAccount } from '../lib/account';
import { get, type CfError } from '../lib/api';
import { checkLabel, policiesIn } from '../lib/device-profile';
import type { Filter, FilterField } from '../lib/filters';
import { dash, num } from '../lib/format';
import { rangeOf, type RangeId } from '../lib/ranges';
import type { Row } from '../lib/resource';
import { go } from '../lib/route';
import { systemName } from '../lib/zerotrust';
import { SYSTEMS } from '../lib/zt-policy';
import { RangePicker, useRange } from '../ui/figures';
import { Filters } from '../ui/filters';
import { Async, Badge, Button, Card, Empty } from '../ui/kit';
import { useResource } from '../ui/resource';
import { ResultDialog } from './device-page';
import { CHECKS, NEEDS } from './zt-gateway-parts';

interface Entry { id: string; timestamp: string; device: { id: string; name: string; device_type: string; os_version: string; model: string; manufacturer: string; serial_number: string; version: string }; posture: { id: string; name: string; type: string; success: boolean; check?: unknown; input?: unknown; gateway_policies?: string[]; access_apps?: Record<string, string[]> }; user: { email?: string; name?: string } }
const PAGE = 50, RANGES: RangeId[] = ['24h', '7d', '30d'];
const clock = (time: string) => new Date(time).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });

/** The part of Devices with the results of all checks, to find out why somebody is refused. */
export const AllResults = () => <CheckResults />;

export function CheckResults({ device }: { device?: string }) {
  const account = useAccount(), [chosen, setRange] = useRange('device-results', '24h'), range: RangeId = RANGES.includes(chosen) ? chosen : '24h', [filters, setFilters] = useState<Filter[]>([]), [open, setOpen] = useState<Entry | null>(null), rules = useResource(CHECKS).query.data?.rows ?? [];
  const fields: FilterField[] = [{ id: 'result', label: 'Result', ops: ['is'], options: [['false', 'Failed'], ['true', 'Passed']] }, { id: 'rule_id', label: 'Check', ops: ['is'], options: rules.map((r): [string, string] => [r.id, r.name]) }, ...(device ? [] : [{ id: 'os', label: 'System', ops: ['is'], options: SYSTEMS } as FilterField])].filter((f) => f.options?.length) as FilterField[];
  const query = useInfiniteQuery<{ rows: Entry[]; since: string; until: string; page: number }, CfError, Entry[], unknown[], { since: string; until: string; page: number } | undefined>({
    queryKey: ['device-results', account.id, device ?? null, range, filters], gcTime: 0, initialPageParam: undefined,
    queryFn: async ({ pageParam }) => { const { since, until, page } = pageParam ?? { ...rangeOf(range), page: 1 }, only = Object.fromEntries(filters.map((f) => [f.field, f.value])); return { rows: (await get<Entry[] | null>(`/accounts/${account.id}/devices/logs/posture`, { since, until, page, per_page: PAGE, ...only, ...(device ? { device_id: device } : {}) })) ?? [], since, until, page }; },
    // Cloudflare does not say how many there are. The end stays the same, so that new results do not move the pages.
    getNextPageParam: ({ rows, since, until, page }) => (rows.length < PAGE ? undefined : { since, until, page: page + 1 }),
    select: (data) => data.pages.flatMap((p) => p.rows), placeholderData: (old) => old,
  });
  const rows = query.data ?? [];
  return (
    <div className="stack">
      <div className="row wrap"><RangePicker value={range} onChange={setRange} options={RANGES} /><Filters fields={fields} value={filters} onChange={setFilters} /></div>
      <Card title={<><h2>Results of checks</h2>{rows.length > 0 && <span className="count">{num(rows.length)}{query.hasNextPage && '+'}</span>}</>}>
        <Async query={query} rows={8} needs={NEEDS}>
          {() => !rows.length ? (filters.length ? <Empty title="Nothing matches" action={<Button onClick={() => setFilters([])}>Clear filters</Button>}>Choose a longer period, or fewer filters.</Empty> : <Empty title="No results in this period" action={!device && <Button onClick={() => go('devices', 'posture')}>Open the checks</Button>}>Devices report here what each check found. Cloudflare keeps the results for 30 days.</Empty>) : (
            <div className="table-wrap"><table>
              <thead><tr><th>Time</th>{!device && <th>Device</th>}<th>Check</th><th>Result</th><th>Person</th></tr></thead>
              <tbody>{rows.map((r, i) => (
                <tr key={`${r.id} ${i}`}>
                  <td><button type="button" className="link" onClick={() => setOpen(r)}>{clock(r.timestamp)}</button></td>
                  {!device && <td><div className="cell">{r.device.name || r.device.id}</div><div className="small faint">{systemName(r.device.device_type)} {r.device.os_version}</div></td>}
                  <td><div className="cell">{r.posture.name}</div><div className="small faint">{checkLabel(r.posture.type)}</div></td><td><Badge status={r.posture.success ? 'success' : 'failed'} label={r.posture.success ? 'Passed' : 'Failed'} /></td><td><div className="cell">{r.user.email || dash}</div></td>
                </tr>
              ))}</tbody>
            </table></div>
          )}
        </Async>
        {rows.length > 0 && query.hasNextPage && <div className="table-foot"><span>Showing {num(rows.length)}, newest first.</span><Button busy={query.isFetchingNextPage} onClick={() => query.fetchNextPage()}>Load more</Button></div>}
      </Card>
      {open && <ResultDialog result={resultOf(open)} facts={[['Device', <button key="d" type="button" className="link" onClick={() => { setOpen(null); go('devices', 'devices', open.device.id, 'checks'); }}>{open.device.name || open.device.id}</button>], ['System', `${systemName(open.device.device_type)} ${open.device.os_version}`], ...([['Model', [open.device.manufacturer, open.device.model].filter(Boolean).join(' ')], ['Serial number', open.device.serial_number], ['Client', open.device.version]] as [string, string][]).filter(([, v]) => v)]} onClose={() => setOpen(null)} />}
    </div>
  );
}
/** The log and the page of a device say the same with other names. */
const resultOf = (e: Entry): Row & Parameters<typeof ResultDialog>[0]['result'] => ({ rule_id: e.posture.id, rule_name: e.posture.name, type: e.posture.type, success: e.posture.success, check: e.posture.check, input: e.posture.input, timestamp: e.timestamp, user_email: e.user.email, gateway: e.posture.gateway_policies, access: policiesIn(e.posture.access_apps) });
