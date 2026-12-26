import { HeartPulse, Pencil, Plus, Timer, Trash2, TriangleAlert } from 'lucide-react';
import { useState } from 'react';
import { ZONE } from '../data/resources';
import { call, enc, graphql, useAction, useApi } from '../lib/api';
import { differences, patch, useOpened } from '../lib/careful';
import { ms } from '../lib/data-metrics';
import { ago, dash, dateTime, num } from '../lib/format';
import { leave } from '../lib/leave';
import { course, pct, pointNames, pointNote, rangeOf, share, top, type Range, type RangeId } from '../lib/ranges';
import type { Row } from '../lib/resource';
import { go } from '../lib/route';
import { checkProblem, goodText, healthBody, healthForm, reasonOf, regionName, requestText, seconds, showHeaders, type HealthCheck } from '../lib/server-checks';
import type { Zone } from '../lib/types';
import { BarList } from '../ui/chart';
import { RangePicker, useRange } from '../ui/figures';
import { ask, Async, Badge, Button, Card, Dialog, Empty, Page, Switch, Tabs } from '../ui/kit';
import { useResource, type MoreColumn } from '../ui/resource';
import { Trend, Trends } from '../ui/trend';
import { isRefused, NoFigures } from './balancing-parts';
import { ChangeDialog } from './compute-forms';
import { CheckFields } from './server-check-form';
import { Remarks } from './stores';
import type { ZoneItemProps } from './zone-items';

export const CHECKS = ZONE.balancing[1];
const NEEDS = 'Health Checks', FIGURES = 'Analytics Read', RANGES: RangeId[] = ['24h', '3d', '7d', '30d'];
type Tab = 'metrics' | 'log' | 'settings';
const TABS: [Tab, string][] = [['metrics', 'Metrics'], ['log', 'Log'], ['settings', 'Settings']];
const STATES: Record<string, string> = { healthy: 'Healthy', unhealthy: 'Down', suspended: 'Off', unknown: 'No result yet' };
const badge = (h: HealthCheck) => (h.suspended ? 'suspended' : (h.status ?? 'unknown'));
const HealthBadge = ({ check }: { check: HealthCheck }) => { const s = badge(check); return <Badge status={s === 'suspended' ? 'off' : s} label={STATES[s]} />; };

export function HealthPage({ zone, id, tab: at }: ZoneItemProps) {
  const { query } = useResource(CHECKS, zone), check = query.data?.rows.find((r) => r.id === id) as HealthCheck | undefined, tab = TABS.find(([t]) => t === at)?.[0] ?? 'metrics', [range, setRange] = useRange('health-check'), list = () => go('zones', zone.id, 'balancing', CHECKS.id);
  return (
    <Page
      title={check?.name ?? (query.data ? id : undefined)} back={{ label: `Health checks of ${zone.name}`, onClick: list }} part={TABS.find(([t]) => t === at)?.[1]}
      sub={check && <span className="row"><HealthBadge check={check} /><span className="truncate mono">{requestText(healthForm(check))}</span></span>}
      actions={check && tab === 'metrics' && <RangePicker value={range} onChange={setRange} options={RANGES} />}
    >
      <Tabs tabs={TABS} value={tab} onChange={(t) => go('zones', zone.id, 'balancing', CHECKS.id, id, t)} />
      <Async query={query} bare needs={NEEDS}>
        {() => !check ? <Card><Empty title="This health check no longer exists" action={<Button onClick={list}>Show all health checks</Button>}>It may have been deleted since the list was loaded.</Empty></Card>
          : tab === 'log' ? <Log zone={zone} check={check} /> : tab === 'settings' ? <Settings zone={zone} check={check} /> : <Metrics zone={zone} check={check} range={range} />}
      </Async>
    </Page>
  );
}

/** What is wrong now, and what to do. */
function Trouble({ check }: { check: HealthCheck }) {
  if (check.suspended) return <div className="mv-warn"><TriangleAlert size={16} /><div>This check is off, so nobody tests the server.</div></div>;
  if (check.status !== 'unhealthy') return null;
  const reason = reasonOf(check.failure_reason);
  return <div className="mv-warn mv-bad" role="status"><TriangleAlert size={16} /><div><strong>{check.address} is down</strong><p>{reason ? `${reason.text}. ${reason.help}` : 'Cloudflare does not say why.'}</p></div></div>;
}

/* ---------- Metrics ---------- */

interface Group { count: number; avg: { rttMs: number; tcpConnMs: number; tlsHandshakeMs: number; timeToFirstByteMs: number }; dimensions: { time: string; region: string; scope: string; status: string; reason: string } }
interface Answer { slots: Group[]; reasons: Pick<Group, 'count' | 'dimensions'>[] }
const isGlobal = (g: { dimensions: { region: string; scope: string } }) => /^global$/i.test(g.dimensions.scope) || /^global$/i.test(g.dimensions.region);
/** Cloudflare writes one entry for each region and one for all together, which must not be counted twice. */
const together = <G extends { dimensions: { region: string; scope: string } }>(groups: G[]) => { const all = groups.filter(isGlobal); return all.length ? all : groups; };
const good = (g: { dimensions: { status: string } }) => /^healthy$/i.test(g.dimensions.status);

async function load(zone: string, id: string, at: RangeId) {
  const range = rangeOf(at), now = 'healthCheckId: $id, datetime_geq: $since, datetime_leq: $until';
  const data = await graphql<{ viewer: { zones: Answer[] } }>(`query HealthMetrics($zone: string!, $id: string!, $since: Time!, $until: Time!) {
    viewer { zones(filter: { zoneTag: $zone }) {
      slots: healthCheckEventsAdaptiveGroups(limit: 10000, filter: { ${now} }, orderBy: [${range.field}_ASC]) { count avg { rttMs tcpConnMs tlsHandshakeMs timeToFirstByteMs } dimensions { time: ${range.field} region scope status: healthStatus } }
      reasons: healthCheckEventsAdaptiveGroups(limit: 200, filter: { ${now}, healthStatus_neq: "healthy" }, orderBy: [count_DESC]) { count dimensions { region scope reason: failureReason } }
    } }
  }`, { zone, id, since: range.since, until: range.until });
  return { range, slots: [], reasons: [], ...(data.viewer.zones[0] as Partial<Answer> | undefined) } as Answer & { range: Range };
}

function Metrics({ zone, check, range: id }: { zone: Zone; check: HealthCheck; range: RangeId }) {
  const query = useApi(['health-metrics', zone.id, check.id, id], () => load(zone.id, check.id, id), { keep: true });
  return (
    <div className="stack">
      <Trouble check={check} />
      {!query.data && isRefused(query.error) ? <NoFigures what="health checks" /> : (
        <Async query={query} bare needs={FIGURES} rows={8}>
          {({ range, slots: every, reasons }) => {
            const slots = together(every), count = (list: { count: number }[]) => list.reduce((n, g) => n + g.count, 0), all = count(slots);
            if (!all) return <Card><Empty title="No checks in this period">{check.suspended ? 'The check is off.' : 'The first results come a few minutes after a check was made.'}</Empty></Card>;
            const points = pointNames(range), timeOf = (g: Group) => g.dimensions.time, up = slots.filter(good), bad = slots.filter((g) => !good(g));
            const upAt = course(range, up, timeOf, (g) => g.count, 'sum'), allAt = course(range, slots, timeOf, (g) => g.count, 'sum'), wait = (key: keyof Group['avg']) => (count(up) ? up.reduce((n, g) => n + g.count * g.avg[key], 0) / count(up) : null);
            const phase = (key: keyof Group['avg']) => { const sums = course(range, up, timeOf, (g) => g.count * g.avg[key], 'sum'); return sums.map((n, i) => (upAt[i] ? n / upAt[i] : null)); };
            const regions = every.filter((g) => !isGlobal(g)), places = [...new Set(regions.map((g) => g.dimensions.region))];
            return (
              <div className="stack">
                <Trends>
                  <Trend title="Uptime" icon={HeartPulse} value={pct(share(count(up), all))} note={count(bad) ? `${num(count(bad))} of ${num(all)} checks failed` : `All ${num(all)} checks passed`} format={(n) => pct(n)} points={points} lines={[{ name: 'Checks that passed', values: allAt.map((n, i) => (n ? (upAt[i] / n) * 100 : null)) }]} />
                  <Trend title="Time until the answer" icon={Timer} value={ms(wait('rttMs') === null ? null : Math.round(wait('rttMs')!))} note="On average, of checks that passed" format={(n) => ms(Math.round(n))} points={points} lines={[{ name: 'Whole check', values: phase('rttMs') }]} />
                </Trends>
                <div className="bar-lists">
                  <BarList title="Why checks failed" empty="No check failed in this period." items={top(together(reasons), (g) => reasonOf(g.dimensions.reason)?.text ?? 'Cloudflare does not say why', (g) => g.count)} />
                  <Phases avg={Object.fromEntries((['tcpConnMs', 'tlsHandshakeMs', 'timeToFirstByteMs', 'rttMs'] as const).map((k) => [k, wait(k)])) as Record<keyof Group['avg'], number | null>} />
                </div>
                {places.length > 1 && (
                  <Card title="By region">
                    <div className="table-wrap"><table><thead><tr><th>Region</th><th className="num">Uptime</th><th className="num">Checks</th><th className="num">Time until the answer</th></tr></thead><tbody>{places.map((r) => { const here = regions.filter((g) => g.dimensions.region === r), fine = here.filter(good); return <tr key={r}><td>{regionName(r)}</td><td className="num">{pct(share(count(fine), count(here)))}</td><td className="num">{num(count(here))}</td><td className="num">{count(fine) ? ms(Math.round(fine.reduce((n, g) => n + g.count * g.avg.rttMs, 0) / count(fine))) : dash}</td></tr>; })}</tbody></table></div>
                  </Card>
                )}
                <Remarks>{pointNote(range)} The figures are estimates from samples.</Remarks>
              </div>
            );
          }}
        </Async>
      )}
    </div>
  );
}

const STEPS: [keyof Group['avg'], string][] = [['tcpConnMs', 'Connect'], ['tlsHandshakeMs', 'Encrypt'], ['timeToFirstByteMs', 'Wait for the answer']];
/** Where the time of a check goes, one step after the other. */
function Waterfall({ avg }: { avg: Record<keyof Group['avg'], number | null> }) {
  const sum = Math.max(1, STEPS.reduce((n, [k]) => n + (avg[k] ?? 0), 0));
  let from = 0;
  return (
    <div className="lb-phases">
      {STEPS.flatMap(([key, name]) => {
        const part = avg[key] ?? 0, left = from;
        from += part;
        return [<span key={name}>{name}</span>, <span key={`${name} bar`} aria-hidden><i style={{ left: `${(left / sum) * 100}%`, width: `${(part / sum) * 100}%` }} /></span>, <span key={`${name} time`} className="num">{avg[key] === null ? dash : ms(Math.round(part))}</span>];
      })}
    </div>
  );
}
const Phases = ({ avg }: { avg: Record<keyof Group['avg'], number | null> }) => <Card title="Where the time goes" pad>{avg.rttMs === null ? <p className="muted">No check passed in this period.</p> : <Waterfall avg={avg} />}</Card>;

/* ---------- Log ---------- */

interface Event { datetime: string; region: string; scope: string; healthStatus: string; healthChanged: number; failureReason: string; originIp: string; fqdn: string; originResponseStatus: number; expectedResponseCodes: string; rttMs: number; tcpConnMs: number; tlsHandshakeMs: number; timeToFirstByteMs: number }
const MOST = 200;

function Log({ zone, check }: { zone: Zone; check: HealthCheck }) {
  const [only, setOnly] = useState<'changes' | 'failed' | 'all'>('changes'), [id, setRange] = useRange('health-check'), [open, setOpen] = useState<Event>();
  const query = useApi(['health-log', zone.id, check.id, id, only], async () => {
    const { since, until } = rangeOf(id), filter = only === 'changes' ? ', healthChanged: 1' : only === 'failed' ? ', healthStatus_neq: "healthy"' : '';
    const data = await graphql<{ viewer: { zones: { events: Event[] }[] } }>(`query HealthLog($zone: string!, $id: string!, $since: Time!, $until: Time!) {
      viewer { zones(filter: { zoneTag: $zone }) { events: healthCheckEventsAdaptive(limit: ${MOST}, filter: { healthCheckId: $id, datetime_geq: $since, datetime_leq: $until${filter} }, orderBy: [datetime_DESC]) {
        datetime region scope healthStatus healthChanged failureReason originIp fqdn originResponseStatus expectedResponseCodes rttMs tcpConnMs tlsHandshakeMs timeToFirstByteMs
      } } }
    }`, { zone: zone.id, id: check.id, since, until });
    return data.viewer.zones[0]?.events ?? [];
  }, { keep: true });
  if (!query.data && isRefused(query.error)) return <NoFigures what="health checks" />;
  return (
    <div className="stack">
      <div className="lb-find">
        <select aria-label="Which checks" value={only} onChange={(e) => setOnly(e.target.value as typeof only)}><option value="changes">Only when the state changed</option><option value="failed">All that failed</option><option value="all">All checks</option></select>
        <span className="end"><RangePicker value={id} onChange={setRange} options={RANGES} /></span>
      </div>
      <Card title="Checks">
        <Async query={query} needs={FIGURES}>
          {(events) => !events.length ? <Empty title={only === 'changes' ? 'The state did not change' : only === 'failed' ? 'No check failed' : 'No checks in this period'}>{only === 'changes' ? 'The server was the whole time as it is now.' : 'Choose a longer time to see more.'}</Empty> : (
            <>
              <div className="table-wrap">
                <table className="lb-log">
                  <thead><tr><th>Time</th><th>Result</th><th>Seen from</th><th>Reason</th><th className="num">Status</th><th className="num">Answered in</th></tr></thead>
                  <tbody>{events.map((e, i) => <tr key={`${e.datetime} ${i}`}><td><button type="button" className="link" title={ago(e.datetime)} onClick={() => setOpen(e)}>{dateTime(e.datetime)}</button></td><td><Badge status={/^healthy$/i.test(e.healthStatus) ? 'healthy' : 'critical'} label={/^healthy$/i.test(e.healthStatus) ? 'Passed' : 'Failed'} /></td><td>{regionName(e.region)}</td><td>{reasonOf(e.failureReason)?.text ?? <span className="faint">{dash}</span>}</td><td className="num">{e.originResponseStatus || <span className="faint">{dash}</span>}</td><td className="num">{e.rttMs ? ms(e.rttMs) : <span className="faint">{dash}</span>}</td></tr>)}</tbody>
                </table>
              </div>
              {events.length >= MOST && <div className="table-foot"><span>Only the latest {num(MOST)} are shown. Choose a shorter time to see others.</span></div>}
            </>
          )}
        </Async>
      </Card>
      {open && (
        <Dialog title={/^healthy$/i.test(open.healthStatus) ? 'The check passed' : 'The check failed'} onClose={() => setOpen(undefined)} footer={<Button kind="primary" onClick={() => setOpen(undefined)}>Close</Button>}>
          {reasonOf(open.failureReason) && <p>{reasonOf(open.failureReason)!.text}. <span className="muted">{reasonOf(open.failureReason)!.help}</span></p>}
          <dl className="kv-list">
            <dt>Time</dt><dd>{dateTime(open.datetime)}</dd>
            <dt>Seen from</dt><dd>{regionName(open.region)}</dd>
            <dt>Server</dt><dd className="mono">{[open.fqdn, open.originIp].filter(Boolean).join(', ') || dash}</dd>
            <dt>Status code</dt><dd>{open.originResponseStatus || dash}{open.expectedResponseCodes && <span className="muted">, expected {open.expectedResponseCodes}</span>}</dd>
            <dt>Whole check</dt><dd>{open.rttMs ? ms(open.rttMs) : dash}</dd>
          </dl>
          {open.rttMs > 0 && <Waterfall avg={open} />}
        </Dialog>
      )}
    </div>
  );
}

/* ---------- Settings ---------- */

const pathOf = (zone: Zone, id?: string) => `/zones/${zone.id}/healthchecks${id ? `/${enc(id)}` : ''}`;

function Settings({ zone, check }: { zone: Zone; check: HealthCheck }) {
  const { key } = useResource(CHECKS, zone), [open, setOpen] = useState(false), f = healthForm(check), headers = showHeaders(check.http_config?.header);
  const toggle = useAction((suspended: boolean) => patch(pathOf(zone, check.id), check, { suspended }, 'health check'), { success: (off) => (off ? 'Health check turned off' : 'Health check turned on'), refresh: [key], needs: NEEDS });
  const remove = useAction(() => call({ method: 'DELETE', path: pathOf(zone, check.id) }), { success: 'Health check deleted', refresh: [key], needs: NEEDS, onDone: () => leave(['zones', zone.id, 'balancing', CHECKS.id, check.id], 'zones', zone.id, 'balancing', CHECKS.id) });
  return (
    <div className="stack">
      <Card title="How the server is tested" actions={<Button onClick={() => setOpen(true)}><Pencil size={14} /> Change</Button>} pad>
        <dl className="kv-list">
          <dt>Sends</dt><dd className="mono">{requestText(f)}</dd>
          {headers && <><dt>Headers</dt><dd className="mono" style={{ whiteSpace: 'pre-line' }}>{headers}</dd></>}
          <dt>Healthy if</dt><dd>{goodText(f)}{f.type === 'https' && ` ${f.insecure ? 'Every certificate is accepted.' : 'The certificate has to be valid.'}`}</dd>
          <dt>How often</dt><dd>Every {seconds(check.interval ?? 60)}, from {check.check_regions?.length ? check.check_regions.map(regionName).join(', ') : 'a region that Cloudflare picks'}</dd>
          <dt>Counts as down</dt><dd>After {f.down === '1' || f.down === '0' ? 'the first failed check' : `${f.down} failed checks in a row`}, with {f.retries} {f.retries === '1' ? 'retry' : 'retries'} when no answer comes</dd>
          <dt>Healthy again</dt><dd>After {f.up === '1' || f.up === '0' ? 'the first good check' : `${f.up} good checks in a row`}</dd>
          {check.description && <><dt>Note</dt><dd>{check.description}</dd></>}
          <dt>Changed</dt><dd title={dateTime(check.modified_on)}>{ago(check.modified_on)}</dd>
        </dl>
      </Card>
      <Card>
        <div className="setting"><div className="grow"><h3>Test the server</h3><p>{check.suspended ? 'Off. Cloudflare sends no requests, and tells you nothing.' : 'Cloudflare tests it all the time.'}</p></div><Switch label="Test the server" checked={!check.suspended} disabled={toggle.isPending} onChange={(on) => toggle.mutate(!on)} /></div>
        <div className="setting"><div className="grow"><h3>Tell me when it goes down</h3><p>Cloudflare can send a mail, or call an address of yours, when this check changes its state.</p></div><Button onClick={() => go('notifications', 'alerts')}>Open notifications</Button></div>
        <div className="setting"><div className="grow"><h3>Delete this health check</h3><p>The server is no longer tested. Nothing changes for visitors.</p></div><Button kind="danger" busy={remove.isPending} onClick={async () => { if (await ask({ title: `Delete the health check ${check.name}?`, body: 'The server is no longer tested, and notifications about it stop. Nothing changes for visitors.', action: 'Delete health check' })) remove.mutate(); }}><Trash2 size={14} /> Delete health check</Button></div>
      </Card>
      {open && <CheckDialog zone={zone} check={check} onClose={() => setOpen(false)} />}
    </div>
  );
}

function CheckDialog({ zone, check: now, onClose }: { zone: Zone; check?: HealthCheck; onClose: () => void }) {
  const check = useOpened(now), { key } = useResource(CHECKS, zone), [start] = useState(() => healthForm(check)), [form, setForm] = useState(start), change = check ? differences(healthBody(start, check), healthBody(form, check)) : {};
  return (
    <ChangeDialog
      wide title={check ? `Change ${check.name}` : 'Add health check'} action={check ? 'Save health check' : 'Add health check'} success={check ? 'Health check saved' : 'Health check added'} needs={NEEDS} refresh={[key]} onClose={onClose} problem={() => checkProblem(form, 'health', check?.name)} same={check && (() => !Object.keys(change).length)}
      send={async () => {
        if (check) return patch(pathOf(zone, check.id), check, change, 'health check');
        const { result } = await call<Row>({ method: 'POST', path: pathOf(zone), body: healthBody(form) });
        if (result?.id) go('zones', zone.id, 'balancing', CHECKS.id, result.id);
      }}
    >
      {!check && <p className="muted">Cloudflare tests one server all the time, and tells you when it does not answer. This does not change where visitors go. Health checks need the Pro plan or higher.</p>}
      <CheckFields form={form} set={(c) => setForm((f) => ({ ...f, ...c }))} kind="health" fresh={!check} />
    </ChangeDialog>
  );
}

export function AddHealthCheck({ zone }: { zone: Zone }) {
  const [open, setOpen] = useState(false);
  return <><Button kind="primary" onClick={() => setOpen(true)}><Plus size={15} /> Add health check</Button>{open && <CheckDialog zone={zone} onClose={() => setOpen(false)} />}</>;
}

/* ---------- The list ---------- */

const useDay = (zone: string) => useApi(['health-day', zone], async () => {
  const { since, until } = rangeOf('24h');
  const data = await graphql<{ viewer: { zones: { groups: { count: number; dimensions: { id: string; region: string; scope: string; status: string } }[] }[] } }>(`query HealthDay($zone: string!, $since: Time!, $until: Time!) {
    viewer { zones(filter: { zoneTag: $zone }) { groups: healthCheckEventsAdaptiveGroups(limit: 2000, filter: { datetime_geq: $since, datetime_leq: $until }) { count dimensions { id: healthCheckId region scope status: healthStatus } } } }
  }`, { zone, since, until });
  return data.viewer.zones[0]?.groups ?? [];
});
/** `zone_id` is not in the rows, so the list says which domain it belongs to. */
export const healthColumns = (zone: Zone): MoreColumn[] => [
  { label: 'Uptime, 24 h', cell: ({ row }) => { const all = together((useDay(zone.id).data ?? []).filter((g) => g.dimensions.id === row.id)), count = (list: { count: number }[]) => list.reduce((n, g) => n + g.count, 0); return all.length ? <>{pct(share(count(all.filter(good)), count(all)))}</> : <span className="faint">{dash}</span>; } },
];
