import { ArrowDownToLine, ArrowRight, CircleCheck, Eye, Globe, LoaderCircle, ShieldAlert, TriangleAlert } from 'lucide-react';
import { ZONE } from '../data/resources';
import { call, get, useAction, useApi } from '../lib/api';
import { ago, bytes, dateTime, num, percent } from '../lib/format';
import { course, pointNames, rangeOf, top } from '../lib/ranges';
import { go } from '../lib/route';
import type { Zone } from '../lib/types';
import { change } from '../lib/worker';
import { gather } from '../lib/zone-query';
import { certificateOf, issuesOf, type Issue } from '../lib/zone-health';
import { BarList } from '../ui/chart';
import { ask, Async, Button, Card, CopyButton, Empty } from '../ui/kit';
import { useResource } from '../ui/resource';
import { Trend, Trends } from '../ui/trend';
import { AttackMode } from './zone-attack';
import { NEED, RANKS, useDay, useFilters, usePeriod } from './zone-data';
import { DEVELOPMENT, SettingRow, useSetting } from './zone-settings';

/** How a domain is doing, and the way to everything else. */
export function Overview({ zone, onSettings }: { zone: Zone; onSettings: () => void }) {
  const day = useDay(zone);
  return (
    <div className="stack">
      <Attention zone={zone} day={day.data} onSettings={onSettings} />
      <Async query={day} bare needs={NEED} rows={6}>
        {({ range, now, before, points, people, hours, events, eventsBefore }) => {
          const sum = now?.[0]?.sum, old = before?.[0]?.sum;
          const found = (events ?? []).reduce((n, e) => n + e.count, 0), stopped = eventsBefore?.[0]?.count;
          if (!sum?.requests && !found) return <Card><Empty title="No traffic in the last 24 hours">Cloudflare only counts requests to proxied DNS records.</Empty></Card>;
          const names = pointNames(range), of = (f: (s: NonNullable<typeof sum>) => number) => course(range, points ?? [], (p) => p.dimensions.time, (p) => f(p.sum), 'sum');
          const visitors = course(range, hours ?? [], (h) => h.dimensions.time, (h) => h.uniq.uniques, 'sum'), cached = of((s) => s.cachedRequests);
          return (
            <div className="stack tight">
              <div className="row between wrap gw-line"><h2 className="zf-title">Last 24 hours</h2><button type="button" className="link go" onClick={() => go('zones', zone.id, 'analytics')}>Open the analytics</button></div>
              <div className="zf-four"><Trends>
                {sum && <Trend title="Requests" icon={Globe} value={num(sum.requests)} delta={change(sum.requests, old?.requests)} note={`${percent(sum.cachedRequests, sum.requests)} came from the cache`} bars points={names} lines={[{ name: 'From the cache', values: cached }, { name: 'Others', values: of((s) => s.requests).map((n, i) => Math.max(0, n - cached[i])), color: 'var(--series-2)' }]} />}
                {sum && <Trend title="Data sent" icon={ArrowDownToLine} value={bytes(sum.bytes)} delta={change(sum.bytes, old?.bytes)} note={`${percent(sum.cachedBytes, sum.bytes)} came from the cache`} bars format={bytes} points={names} lines={[{ name: 'Data', values: of((s) => s.bytes) }]} />}
                {!!people?.length && <Trend title="Visitors" icon={Eye} value={num(people[0].uniq.uniques)} note="Different IP addresses" bars points={names} lines={[{ name: 'Visitors in this hour', values: visitors }]} />}
                {events && <Trend title="Security events" icon={ShieldAlert} value={num(found)} delta={change(found, stopped)} note={found ? 'Blocked, challenged or noted' : 'No rule had to act'} bars points={names} lines={[{ name: 'Events', values: course(range, events, (e) => e.dimensions.time, (e) => e.count, 'sum'), color: 'var(--series-3)' }]} />}
              </Trends></div>
            </div>
          );
        }}
      </Async>
      <div className="zf-pair">
        <Facts zone={zone} encrypted={day.data?.now?.[0]?.ratio.encryptedRequests} onSettings={onSettings} />
        <Card title="Quick switches">
          <AttackMode zone={zone} />
          <SettingRow zone={zone} def={DEVELOPMENT} />
          <Purge zone={zone} />
        </Card>
      </div>
      <Busiest zone={zone} />
    </div>
  );
}

function Attention({ zone, day, onSettings }: { zone: Zone; day: ReturnType<typeof useDay>['data']; onSettings: () => void }) {
  const active = zone.status === 'active';
  const ssl = useSetting(zone, 'ssl'), level = useSetting(zone, 'security_level'), development = useSetting(zone, 'development_mode'), certificates = useResource(ZONE.ssl[0], zone, active).query;
  const insights = useApi(['zone-insights', zone.id], () => get<{ value: string; count: number }[] | null>(`/zones/${zone.id}/security-center/insights/severity`, { dismissed: false }).then((l) => l ?? []), { enabled: active });
  const now = day?.now?.[0];
  const issues = issuesOf({ zone, ssl: ssl.data?.value, level: level.data?.value, development: development.data?.value, certificates: certificates.data?.rows, insights: insights.data, requests: now?.sum.requests, serverErrors: now?.ratio.status5xx });
  // Something could still be found while one of them is on its way.
  if (!active) return null;
  if (!issues.length && [ssl, level, development, certificates, insights].some((q) => q.isLoading)) return <p className="zf-fine" role="status"><LoaderCircle size={16} className="spin" /> Looking at the setup</p>;
  const missing = [ssl, certificates].filter((q) => q.error && q.data === undefined).length;
  if (!issues.length) return <p className="zf-fine"><CircleCheck size={16} /> {missing ? 'Nothing found that needs your attention. Your API token cannot read everything, so something can be missing here.' : 'Nothing needs your attention.'}</p>;
  const open = ({ to }: Issue) => (to === 'settings' ? onSettings() : to[0].startsWith('/') ? go(to[0].slice(1), ...to.slice(1)) : go('zones', zone.id, ...to));
  return (
    <Card title={<><h2>Needs attention</h2><span className="count">{issues.length}</span></>}>
      <ul className="zf-issues">
        {issues.map((issue) => (
          <li key={issue.id} data-bad={issue.bad || undefined}>
            <TriangleAlert size={17} />
            <div className="grow"><strong>{issue.title}</strong><p>{issue.text}</p></div>
            <Button onClick={() => open(issue)}>{issue.action} <ArrowRight size={14} /></Button>
          </li>
        ))}
      </ul>
    </Card>
  );
}

const MODES: Record<string, string> = { off: 'Off', flexible: 'Flexible', full: 'Full', strict: 'Full (strict)', origin_pull: 'Strict to your server only' };

function Facts({ zone, encrypted, onSettings }: { zone: Zone; encrypted?: number; onSettings: () => void }) {
  const ssl = useSetting(zone, 'ssl').data?.value, certificate = certificateOf(useResource(ZONE.ssl[0], zone).query.data?.rows, zone.name);
  return (
    <Card title="Setup" actions={<Button onClick={onSettings}>All details</Button>} pad>
      <dl className="kv-list zf-facts">
        <dt>Plan</dt><dd>{zone.plan.name.replace(/ Website$/, '')}</dd>
        <dt>Encryption</dt><dd><button type="button" className="link" onClick={() => go('zones', zone.id, 'ssl', 'encryption')}>{ssl === undefined ? 'Open' : (MODES[String(ssl)] ?? String(ssl))}</button>{encrypted !== undefined && <span className="muted">. {percent(encrypted, 1)} of the requests use HTTPS</span>}</dd>
        {certificate && <><dt>Certificate</dt><dd><button type="button" className="link" title={dateTime(certificate.ends)} onClick={() => go('zones', zone.id, 'ssl', 'edge')}>Expires {ago(certificate.ends)}</button>{!certificate.byHand && <span className="muted">. Cloudflare renews it</span>}</dd></>}
        <dt>Nameservers</dt>
        <dd>{zone.name_servers?.length ? zone.name_servers.map((ns) => <div key={ns} className="row zf-copy"><span className="mono break">{ns}</span><CopyButton text={ns} label={`Copy ${ns}`} /></div>) : 'Those of your DNS provider'}</dd>
        <dt>Zone ID</dt><dd><div className="row zf-copy"><span className="mono break">{zone.id}</span><CopyButton text={zone.id} label="Copy zone ID" /></div></dd>
      </dl>
    </Card>
  );
}

function Purge({ zone }: { zone: Zone }) {
  const purge = useAction(() => call({ method: 'POST', path: `/zones/${zone.id}/purge_cache`, body: { purge_everything: true } }), { success: 'The whole cache was purged', needs: 'Cache Purge' });
  return (
    <div className="setting">
      <div className="grow"><h3>Cache</h3><p>Deletes all copies, so that visitors get what your server has now. <button type="button" className="link" onClick={() => go('zones', zone.id, 'caching')}>Purge only some files</button></p></div>
      <Button kind="danger" busy={purge.isPending} onClick={async () => {
        if (await ask({ title: `Purge everything for ${zone.name}?`, body: 'Every cached file is removed. Your server gets all the traffic until the cache fills again.', action: 'Purge everything' })) purge.mutate();
      }}>Purge everything</Button>
    </div>
  );
}

type Lists = { path: { count: number; dimensions: { value: string } }[]; country: { count: number; dimensions: { value: string } }[] };

/** What is asked for most, and from where. A click opens it in the analytics. */
function Busiest({ zone }: { zone: Zone }) {
  const [, setFilters] = useFilters(zone), [, setPeriod] = usePeriod(['24h']);
  const query = useApi(['zone-busiest', zone.id], () => {
    const list = (by: string) => `httpRequestsAdaptiveGroups(limit: 20, filter: { datetime_geq: $since, datetime_leq: $until, requestSource: "eyeball" }, orderBy: [count_DESC]) { count dimensions { value: ${by} } }`;
    return gather<Lists>(zone.id, 'ZoneBusiest', { path: list(RANKS.path.by), country: list(RANKS.country.by) }, { ...rangeOf('24h') });
  });
  const { path, country } = query.data ?? {};
  // The figures above already say what is wrong, or that there was no traffic.
  if (!path?.length && !country?.length) return null;
  const open = (field: string) => ({ id }: { id: string }) => { if (id) setFilters([{ field, op: 'is', value: id }]); setPeriod('24h'); go('zones', zone.id, 'analytics'); };
  const items = (list: Lists['path'], name: (value: string) => string) => top(list, (g) => name(g.dimensions.value), (g) => g.count, (g) => g.dimensions.value);
  return (
    <div className="stack tight">
      <div className="bar-lists">
        {path && <BarList title="Most requested" empty="Nothing was counted." items={items(path, RANKS.path.name)} onPick={open('path')} pickLabel="Show in the analytics" />}
        {country && <BarList title="Countries" empty="Nothing was counted." items={items(country, RANKS.country.name)} onPick={open('country')} pickLabel="Show in the analytics" />}
      </div>
      <p className="small muted">All figures are estimates from a sample of the last 24 hours. The latest minutes can still be missing.</p>
    </div>
  );
}
