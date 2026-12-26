import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useState } from 'react';
import { useAccount } from '../lib/account';
import { useApi } from '../lib/api';
import { eventState, eventText, LOG_WEEKS, weekOf, type HealthEvent } from '../lib/balancing';
import { ANALYTICS, figures } from '../lib/data-metrics';
import { ago, dateTime, num } from '../lib/format';
import { reasonOf, regionName } from '../lib/server-checks';
import { Async, Badge, Button, Card, Dialog, Empty, IconButton } from '../ui/kit';
import { isRefused, NoFigures, PoolLink, StateBadge, usePools } from './balancing-parts';

const MOST = 200;
const day = (iso: string) => new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });

/** One week at a time, because Cloudflare answers for no more than that. */
function WeekPicker({ back, onChange, most = LOG_WEEKS }: { back: number; onChange: (back: number) => void; most?: number }) {
  const { since, until } = weekOf(back);
  return (
    <span className="lb-week">
      <IconButton label="The week before" disabled={back >= most - 1} onClick={() => onChange(back + 1)}><ChevronLeft size={16} /></IconButton>
      <span>{back ? `${day(since)} to ${day(until)}` : 'Last 7 days'}</span>
      <IconButton label="The week after" disabled={!back} onClick={() => onChange(back - 1)}><ChevronRight size={16} /></IconButton>
    </span>
  );
}

/** Every time that a server or a pool changed its state. Without `pools`, those of the whole account. */
export function HealthLog({ pools: only }: { pools?: string[] }) {
  const account = useAccount(), { pools } = usePools(), [back, setBack] = useState(0), [regional, setRegional] = useState(false), [pool, setPool] = useState(''), [open, setOpen] = useState<HealthEvent>();
  const chosen = pool ? [pool] : only;
  const query = useApi(['lb-log', account.id, chosen ?? null, back, regional], async () => {
    const { since, until } = weekOf(back);
    const data = await figures<{ events: HealthEvent[] }>(account.id, `query LbHealth($account: string!, $since: Time!, $until: Time!${chosen ? ', $pools: [string!]' : ''}) {
      viewer { accounts(filter: { accountTag: $account }) {
        events: lbHealthEvents(limit: ${MOST}, filter: { datetime_geq: $since, datetime_leq: $until${regional ? '' : ', scope: "global"'}${chosen ? ', poolId_in: $pools' : ''} }, orderBy: [datetime_DESC]) {
          datetime scope region poolId poolName poolHealth poolHealthChanged changedOriginName changedOriginHealth poolCriticalOriginCount poolMinimumHealthyOrigins
          origins { originName ip fqdn health failureReason responseCode enabled }
        }
      } }
    }`, { since, until, ...(chosen && { pools: chosen }) });
    return data?.events ?? [];
  }, { keep: true, enabled: !only || only.length > 0 });
  const choices = pools.filter((p) => !only || only.includes(p.id));
  if (!query.data && isRefused(query.error)) return <NoFigures what="changes of health" />;
  return (
    <div className="stack">
      <div className="lb-find">
        {choices.length > 1 && <select aria-label="Pool" value={pool} onChange={(e) => setPool(e.target.value)}><option value="">All pools</option>{choices.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select>}
        <label className="check"><input type="checkbox" checked={regional} onChange={(e) => setRegional(e.target.checked)} /> Changes in one region too</label>
        <span className="end"><WeekPicker back={back} onChange={setBack} /></span>
      </div>
      <Card title="Health changes">
        <Async query={only && !only.length ? { data: [], error: null, refetch: () => {} } : query} needs={ANALYTICS}>
          {(events) => !events.length ? <Empty title={back ? 'Nothing changed in this week' : 'Nothing changed in the last 7 days'}>Cloudflare writes an entry each time a server becomes healthy or stops answering. Pools without a monitor have none.</Empty> : (
            <>
              <div className="table-wrap">
                <table className="lb-log">
                  <thead><tr><th>Time</th><th>What happened</th><th>Reason</th><th>{only?.length === 1 ? 'Pool after that' : 'Pool'}</th></tr></thead>
                  <tbody>
                    {events.map((e, i) => {
                      const { title, pool: after } = eventText(e), server = e.origins.find((o) => o.originName === e.changedOriginName), reason = e.changedOriginHealth === 'critical' ? reasonOf(server?.failureReason) : null;
                      return (
                        <tr key={`${e.datetime} ${i}`}>
                          <td><span title={ago(e.datetime)}>{dateTime(e.datetime)}</span></td>
                          <td><button type="button" className="link break" onClick={() => setOpen(e)}>{title}</button>{e.scope !== 'global' && <div className="small muted">Seen from {regionName(e.region)}</div>}</td>
                          <td>{reason ? <>{reason.text}{!!server?.responseCode && <span className="muted"> ({server.responseCode})</span>}</> : <span className="faint">{'\u2013'}</span>}</td>
                          <td><span className="row wrap" style={{ gap: 8 }}><StateBadge state={eventState(e.poolHealth)} title={after} />{only?.length !== 1 && <PoolLink id={e.poolId} name={e.poolName} />}</span></td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              <div className="table-foot"><span>{events.length >= MOST ? `Only the latest ${num(MOST)} changes of this week are shown.` : 'A server counts as down when most places that test it agree.'} Cloudflare keeps them for 90 days.</span></div>
            </>
          )}
        </Async>
      </Card>
      {open && <EventDialog event={open} onClose={() => setOpen(undefined)} />}
    </div>
  );
}

/** All servers of the pool at that moment. */
function EventDialog({ event: e, onClose }: { event: HealthEvent; onClose: () => void }) {
  const { title, pool } = eventText(e);
  return (
    <Dialog wide title={title} onClose={onClose} footer={<Button kind="primary" onClick={onClose}>Close</Button>}>
      <p className="muted">{dateTime(e.datetime)}, {e.scope === 'global' ? 'decided from all places together' : `seen from ${regionName(e.region)}`}. {pool && `${pool}.`} It needs {num(e.poolMinimumHealthyOrigins)} healthy {e.poolMinimumHealthyOrigins === 1 ? 'server' : 'servers'}.</p>
      <div className="table-wrap">
        <table className="plain">
          <thead><tr><th>Server</th><th>State</th><th>Answer</th><th>Reason</th></tr></thead>
          <tbody>
            {e.origins.map((o) => {
              const reason = o.health === 'critical' ? reasonOf(o.failureReason) : null;
              return (
                <tr key={o.originName}>
                  <td>{o.originName}<div className="small faint mono">{o.fqdn || o.ip}</div></td>
                  <td>{o.enabled ? <StateBadge state={eventState(o.health)} /> : <Badge status="off" />}</td>
                  <td>{o.responseCode || <span className="faint">{'\u2013'}</span>}</td>
                  <td>{reason ? <>{reason.text}<div className="small muted">{reason.help}</div></> : <span className="faint">{'\u2013'}</span>}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </Dialog>
  );
}
