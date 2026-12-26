import { Info, Pencil, Trash2 } from 'lucide-react';
import { useRef, useState } from 'react';
import { deviceTests, testRules } from '../data/zerotrust';
import { useAccount } from '../lib/account';
import { call, enc, get, useAction, useApi } from '../lib/api';
import { ago, bytes, country, dash, dateTime, num } from '../lib/format';
import { leave } from '../lib/leave';
import { changedSince, editBody, toggleBody, type Row } from '../lib/resource';
import { go } from '../lib/route';
import { answersOf, devicesOf, fullInterval, linesOf, PERIODS, rangeOf, systemName, TEST_INTERVALS, timeOf, top, type Count, type Period, type Slot } from '../lib/zerotrust';
import { BarList, LineChart } from '../ui/chart';
import { Tile } from '../ui/figures';
import { ask, Async, Badge, Button, Card, Empty, Page, SearchBox, Segmented, Switch } from '../ui/kit';
import { FormDialog, ResourceCard, useResource } from '../ui/resource';
import { OpenZeroTrust } from './dlp';
import { FleetHistory, Slowest, TEST_COLUMNS, TestTotals, usePeriod } from './device-tests-more';
import './zerotrust.css';

const PAGE = 'device-tests';
const NEEDS = deviceTests.needs!;
const ms = (n: number | null | undefined) => (n === null || n === undefined ? dash : n >= 1000 ? `${num(n / 1000)} s` : `${num(Math.round(n))} ms`);
const pct = (n: number | null | undefined) => (n === null || n === undefined ? dash : `${num(n)}%`);
const NETWORKS: Record<string, string> = { wifi: 'Wi-Fi', ethernet: 'Cable', cellular: 'Mobile network' };
const network = (type: string) => NETWORKS[type.toLowerCase()] ?? type;
const speed = (n: number) => `${bytes(n)}/s`;

export function DeviceTests({ tab, id }: { tab?: string; id?: string }) {
  if (id && tab === deviceTests.id) return <Test key={id} id={id} />;
  if (id && tab === 'devices') return <Device key={id} id={id} />;
  const shown = tab === 'devices' || tab === testRules.id ? tab : deviceTests.id;
  return (
    <Page title="Device tests" part={shown === deviceTests.id ? undefined : shown === 'devices' ? 'Devices now' : testRules.title} actions={<OpenZeroTrust />}>
      <Segmented label="Show" value={shown} onChange={(t) => go(PAGE, t)} options={[[deviceTests.id, deviceTests.title], ['devices', 'Devices now'], [testRules.id, testRules.title]]} />
      {shown === 'devices' ? <Fleet /> : shown === testRules.id ? <ResourceCard key={shown} def={testRules} place={[PAGE, shown]} /> : <><TestTotals /><ResourceCard key={shown} def={deviceTests} place={[PAGE, shown]} more={TEST_COLUMNS} /></>}
    </Page>
  );
}

/* ---------- Names of places ---------- */

/** Cloudflare calls its data centers by the code of the nearest airport. */
function usePlaces() {
  const account = useAccount();
  const { data } = useApi(['dex-colos', account.id], async () => {
    const { from, to } = rangeOf('week');
    const places = await get<{ airportCode: string; city: string; countryCode: string }[]>(`/accounts/${account.id}/dex/colos`, { from, to });
    return new Map((places ?? []).map((p) => [p.airportCode, p]));
  });
  return (code: string) => { const p = data?.get(code); return p ? `${p.city}, ${country(p.countryCode)}` : code || 'Unknown'; };
}

/* ---------- One test ---------- */

interface Metric { avg: number | null; min: number | null; max: number | null; slots: Slot[] }
interface Stats extends Row { availabilityPct: Metric; uniqueDevicesTotal: number; httpStatusCode?: { status200: number; status300: number; status400: number; status500: number }[] }
interface Results { all: Stats | null; places: (Stats & { colo: string })[] }

/** What is measured, in the order of the choices above the chart. */
const METRICS: Record<string, { id: string; label: string; format: (n: number | null) => string }[]> = {
  http: [{ id: 'resourceFetchTimeMs', label: 'Whole answer', format: ms }, { id: 'serverResponseTimeMs', label: 'First answer', format: ms }, { id: 'dnsResponseTimeMs', label: 'DNS lookup', format: ms }, { id: 'availabilityPct', label: 'Available', format: pct }],
  traceroute: [{ id: 'roundTripTimeMs', label: 'Round trip', format: ms }, { id: 'packetLossPct', label: 'Lost packets', format: pct }, { id: 'hopsCount', label: 'Stations', format: num }, { id: 'availabilityPct', label: 'Reached', format: pct }],
};

function Test({ id }: { id: string }) {
  const account = useAccount();
  const { query, key, reload } = useResource(deviceTests);
  const row = query.data?.rows.find((r) => r.test_id === id);
  const path = `/accounts/${account.id}/${deviceTests.path}/${enc(id)}`;
  /** The test as it was when its form opened. The list is loaded again meanwhile, and the form does not follow. */
  const [editing, setEditing] = useState<Row | null>(null);
  const showing = useRef(editing);
  showing.current = editing;
  const [period, setPeriod] = usePeriod();
  const refresh = [key, ['dex-results', account.id, id]];
  const fresh = async () => {
    const now = (await reload()).rows.find((r) => r.test_id === id);
    if (!now) throw new Error('This test no longer exists. It may have been deleted elsewhere.');
    return now;
  };
  const save = useAction(async ({ old, body }: { old: Row; body: Row }) => {
    if (changedSince(old, await fresh(), body, deviceTests.edit!)) throw new Error('This test was changed elsewhere after you opened it. Close this window and open it again, so that the other change is not lost.');
    await call({ method: 'PUT', path, body });
  }, { success: 'Changes saved', refresh, needs: NEEDS, inline: ({ old }) => showing.current === old, onDone: ({ old }) => setEditing((now) => (now === old ? null : now)) });
  const turn = useAction(async (on: boolean) => {
    const now = await fresh();
    await call({ method: 'PUT', path, body: deviceTests.edit!.prepare!(toggleBody(now, deviceTests, on), { row: now, picked: {} }) });
  }, { success: (on) => (on ? 'The test is on' : 'The test is off'), refresh, needs: NEEDS });
  const remove = useAction(() => call({ method: 'DELETE', path }), { success: 'Test deleted', refresh, needs: NEEDS, onDone: () => leave([PAGE, deviceTests.id, id], PAGE, deviceTests.id) });
  const kind = row?.data.kind === 'traceroute' ? 'traceroute' : 'http';

  return (
    <Page title={row?.name ?? '\u00a0'} back={{ label: deviceTests.title, onClick: () => go(PAGE) }} sub={row && <span className="mono break">{row.data.host}</span>} actions={row && <Button onClick={() => setEditing(row)}><Pencil size={14} /> Edit</Button>}>
      <Async query={query} bare needs={NEEDS}>
        {() => !row ? <Card><Empty title="This test no longer exists">It may have been deleted since the list was loaded.</Empty></Card> : (
          <div className="stack">
            {!row.enabled && <div className="note-box"><Info size={16} /><div>This test is off, so no new results arrive. Cloudflare keeps results for 7 days.</div></div>}
            <Segmented label="Period" value={period} onChange={setPeriod} options={PERIODS} />
            <TestResults id={id} kind={kind} period={period} />
            <Slowest id={id} kind={kind} period={period} />
            {kind === 'traceroute' && <NetworkPath id={id} period={period} />}
            <Card title="Settings">
              <div className="setting"><div className="grow"><h3>Runs every {TEST_INTERVALS.find(([v]) => v === fullInterval(row.interval))?.[1] ?? row.interval}</h3><p>{row.target_policies?.length ? `Only on devices of ${row.target_policies.map((r: Row) => r.name ?? r.id).join(', ')}` : 'On all devices that can run it'}</p></div><Switch label="Run this test" checked={row.enabled} disabled={turn.isPending} onChange={async (on) => {
                if (on || (await ask({ title: `Turn off the test ${row.name}?`, body: deviceTests.toggle!.warnOff as string, action: 'Turn off test' }))) turn.mutate(on);
              }} /></div>
              <div className="setting"><div className="grow"><h3>Delete this test</h3><p>Its results are no longer shown</p></div><Button kind="danger" busy={remove.isPending} onClick={async () => {
                if (await ask({ title: `Delete the test ${row.name}?`, body: deviceTests.remove!.warning as string, action: 'Delete test', typeToConfirm: row.name.length <= 40 ? row.name : 'delete' })) remove.mutate();
              }}><Trash2 size={14} /> Delete test</Button></div>
            </Card>
          </div>
        )}
      </Async>
      {editing && row && <FormDialog title={`Edit ${editing.name}`} action="Save" mode="edit" fields={deviceTests.fields!} row={editing} body={(form) => deviceTests.edit!.prepare!(editBody(deviceTests.fields!, form, editing, deviceTests.edit!), { row: editing, picked: {} })} send={(body) => save.mutateAsync({ old: editing, body: body as Row })} onClose={() => setEditing(null)} />}
    </Page>
  );
}

function TestResults({ id, kind, period }: { id: string; kind: 'http' | 'traceroute'; period: Period }) {
  const account = useAccount();
  const place = usePlaces();
  const metrics = METRICS[kind], main = metrics[0];
  const [metric, setMetric] = useState(main.id);
  const shown = metrics.find((m) => m.id === metric)!;
  const query = useApi(['dex-results', account.id, id, period], async (): Promise<Results> => {
    const res = await get<Row | null>(`/accounts/${account.id}/dex/${kind}-tests/${enc(id)}`, rangeOf(period));
    return { all: res?.[`${kind}Stats`] ?? null, places: res?.[`${kind}StatsByColo`] ?? [] };
  }, { keep: true });
  return (
    <Async query={query} bare needs={NEEDS}>
      {({ all, places }) => {
        if (!all || !all.uniqueDevicesTotal) return <Card><Empty title="No results in this time">Devices need the Cloudflare One client, turned on, and about 10 minutes after the test was made. Choose a longer time to look further back.</Empty></Card>;
        const { labels, values } = linesOf([all[metric]?.slots], period);
        const answers = answersOf(all.httpStatusCode);
        const range = (m: Metric) => (m.min === null || m.max === null ? undefined : `From ${main.format(m.min)} to ${main.format(m.max)}`);
        return (
          <div className="stack">
            <div className="tiles">
              <Tile label={kind === 'http' ? 'Available' : 'Reached'} value={pct(all.availabilityPct.avg)} note={kind === 'http' ? 'Of all requests' : 'Of all tries'} />
              <Tile label={`${main.label}, average`} value={main.format(all[main.id].avg)} note={range(all[main.id])} />
              {kind === 'traceroute' && <Tile label="Lost packets" value={pct(all.packetLossPct?.avg)} note={`${num(all.hopsCount?.avg)} stations on average`} />}
              <Tile label="Devices" value={num(all.uniqueDevicesTotal)} note="Ran this test" />
            </div>
            <Segmented label="Figure" value={metric} onChange={setMetric} options={metrics.map((m) => [m.id, m.label])} />
            {labels.length ? <LineChart title={shown.label} headline={`${shown.format(all[metric].avg)} on average`} labels={labels} series={[{ name: shown.label, values: values[0] }]} format={shown.format} /> : <Card><Empty title={`No figures for “${shown.label}”`}>The devices did not report this in the chosen time.</Empty></Card>}
            <div className="grid two">
              <Card title="By place">
                {!places.length ? <Empty title="No places">Cloudflare did not say through which data centers the devices came.</Empty> : (
                  <div className="table-wrap">
                    <table>
                      <thead><tr><th>Data center</th><th className="num">Devices</th><th className="num">{kind === 'http' ? 'Available' : 'Reached'}</th><th className="num">{main.label}</th></tr></thead>
                      <tbody>{[...places].sort((a, b) => b.uniqueDevicesTotal - a.uniqueDevicesTotal).map((p) => <tr key={p.colo}><td><div className="cell zt-place" title={p.colo}>{place(p.colo)}</div></td><td className="num">{num(p.uniqueDevicesTotal)}</td><td className="num">{pct(p.availabilityPct?.avg)}</td><td className="num">{main.format(p[main.id]?.avg ?? null)}</td></tr>)}</tbody>
                    </table>
                  </div>
                )}
              </Card>
              {kind === 'http' && <BarList title="Answers of the website" items={answers} empty="No answers in this time." />}
            </div>
          </div>
        );
      }}
    </Async>
  );
}

/* ---------- The way of one device ---------- */

interface PathSlot { id: string; timestamp: string; clientToAppRttMs: number | null }
interface Hop { ttl: number; name: string | null; ipAddress: string | null; aso: string | null; rttMs: number | null; packetLossPct: number | null; location: { city: string | null } | null }

function NetworkPath({ id, period }: { id: string; period: Period }) {
  const account = useAccount();
  const base = `/accounts/${account.id}/dex`;
  const devices = useDevices();
  const [device, setDevice] = useState(''), [chosen, setChosen] = useState('');
  const runs = useApi(['dex-runs', account.id, id, device, period], async () => {
    const res = await get<{ networkPath: { slots: PathSlot[] } | null }>(`${base}/traceroute-tests/${enc(id)}/network-path`, { deviceId: device, ...rangeOf(period) });
    return [...(res?.networkPath?.slots ?? [])].sort((a, b) => timeOf(b.timestamp) - timeOf(a.timestamp));
  }, { enabled: !!device });
  const run = runs.data?.find((r) => r.id === chosen) ?? runs.data?.[0];
  const path = useApi(['dex-path', account.id, run?.id], () => get<{ hops: Hop[] }>(`${base}/traceroute-test-results/${enc(run!.id)}/network-path`), { enabled: !!run });
  return (
    <Card title="The way of one device">
      <div className="zt-pad zt-find">
        <select aria-label="Device" value={device} onChange={(e) => { setDevice(e.target.value); setChosen(''); }}>
          <option value="">{devices.isLoading ? 'Loading devices' : 'Choose a device'}</option>
          {devices.data?.list.map((d) => <option key={d.deviceId} value={d.deviceId}>{d.deviceName ?? d.deviceId}</option>)}
        </select>
        {!!runs.data?.length && <select aria-label="Run" value={run!.id} onChange={(e) => setChosen(e.target.value)}>{runs.data.map((r) => <option key={r.id} value={r.id}>{dateTime(timeOf(r.timestamp))}</option>)}</select>}
      </div>
      {!device ? (devices.error ? <Async query={devices} needs={NEEDS}>{() => null}</Async> : <p className="muted zt-pad">{devices.data && !devices.data.list.length ? 'No device was seen in the last hour.' : 'Shows every station between a device and the server, so that you can see where time or packets are lost.'}</p>) : (
        <Async query={runs} rows={3} needs={NEEDS}>
          {(list) => !list.length ? <Empty title="No runs of this device">It did not run this test in the chosen time.</Empty> : (
            <Async query={path} rows={3} needs={NEEDS}>
              {({ hops }) => (
                <div className="table-wrap">
                  <table>
                    <thead><tr><th className="num">Station</th><th>Address</th><th>Network</th><th className="num">Round trip</th><th className="num">Lost packets</th></tr></thead>
                    <tbody>{hops.map((h) => <tr key={h.ttl}><td className="num">{h.ttl}</td><td><div className="cell mono" title={h.ipAddress ?? ''}>{h.ipAddress || 'No answer'}</div>{h.name && h.name !== h.ipAddress && <div className="small faint cell" title={h.name}>{h.name}</div>}</td><td className="muted">{[h.aso, h.location?.city].filter(Boolean).join(', ') || dash}</td><td className="num">{ms(h.rttMs)}</td><td className="num">{pct(h.packetLossPct)}</td></tr>)}</tbody>
                  </table>
                </div>
              )}
            </Async>
          )}
        </Async>
      )}
    </Card>
  );
}

/* ---------- All devices ---------- */

const STATES: Record<string, string> = { connected: 'Connected', disconnected: 'Not connected', paused: 'Paused', connecting: 'Connecting' };
const state = (value: string) => STATES[value?.toLowerCase()] ?? value;
const StateBadge = ({ value }: { value: string }) => <Badge status={{ connected: 'active', disconnected: 'error', paused: 'paused' }[value?.toLowerCase()] ?? 'pending'} label={state(value)} />;
const MOST_DEVICES = 500;

/** Every device that reported something in the last hour, which is the longest that Cloudflare allows for this list. */
function useDevices() {
  const account = useAccount();
  return useApi(['dex-devices', account.id], async () => {
    const { from, to } = rangeOf('hour');
    const rows: Row[] = [];
    for (let page = 1; rows.length < MOST_DEVICES; page++) {
      const batch = (await get<Row[] | null>(`/accounts/${account.id}/dex/fleet-status/devices`, { from, to, page, per_page: 50, source: 'last_seen' })) ?? [];
      rows.push(...batch);
      if (batch.length < 50) break;
    }
    return { list: devicesOf(rows), more: rows.length >= MOST_DEVICES };
  });
}

interface FleetStats { deviceStats?: { uniqueDevicesTotal?: number; byStatus?: Count[] | null; byPlatform?: Count[] | null; byVersion?: Count[] | null; byColo?: Count[] | null } }

function Fleet() {
  const account = useAccount();
  const place = usePlaces();
  const live = useApi(['dex-live', account.id], () => get<FleetStats>(`/accounts/${account.id}/dex/fleet-status/live`, { since_minutes: 10 }), { poll: 60_000 });
  return (
    <Async query={live} bare needs={NEEDS}>
      {(res) => {
        const stats = res?.deviceStats ?? {};
        const count = (name: string) => (stats.byStatus ?? []).filter((c) => c.value.toLowerCase() === name).reduce((n, c) => n + c.uniqueDevicesTotal, 0);
        const total = stats.uniqueDevicesTotal ?? 0;
        return (
          <div className="stack">
            <div className="tiles">
              <Tile label="Devices" value={num(total)} note="Seen in the last 10 minutes" />
              <Tile label="Connected" value={num(count('connected'))} note={total ? `${num((count('connected') / total) * 100)}% of them` : undefined} />
              <Tile label="Not connected" value={num(count('disconnected'))} />
              <Tile label="Paused" value={num(count('paused'))} note="Turned off by the person" />
            </div>
            <div className="figures zt-bars">
              <BarList title="Systems" items={top(stats.byPlatform, systemName)} empty="No devices." />
              <BarList title="Versions of the client" items={top(stats.byVersion, (v) => v || 'Unknown')} empty="No devices." />
              <BarList title="Data centers" items={top(stats.byColo, (code) => place(code).split(',')[0])} empty="No devices." />
            </div>
            <FleetHistory />
            <DeviceList />
          </div>
        );
      }}
    </Async>
  );
}

function DeviceList() {
  const query = useDevices();
  const place = usePlaces();
  const [text, setText] = useState(''), [only, setOnly] = useState('');
  const words = text.trim().toLowerCase();
  const rows = query.data?.list ?? [], states = [...new Set(rows.map((d) => String(d.status)))];
  const shown = rows.filter((d) => (!only || d.status === only) && [d.deviceName, d.personEmail, d.platform, d.version].some((v) => String(v ?? '').toLowerCase().includes(words)));
  return (
    <Card title={<><h2>Devices in the last hour</h2>{rows.length > 0 && <span className="count">{num(rows.length)}{query.data!.more && '+'}</span>}</>} actions={rows.length > 5 && <>{states.length > 1 && <select className="zt-state" aria-label="State" value={only} onChange={(e) => setOnly(e.target.value)}><option value="">All states</option>{states.map((s) => <option key={s} value={s}>{state(s)}</option>)}</select>}<SearchBox value={text} onChange={setText} placeholder="Find a device" /></>}>
      <Async query={query} needs={NEEDS}>
        {() => !rows.length ? <Empty title="No devices in the last hour">Devices appear here when they run the Cloudflare One client and are enrolled in your account.</Empty> : !shown.length ? <Empty title="No device matches" action={<Button onClick={() => { setText(''); setOnly(''); }}>Clear filter</Button>} /> : (
          <div className="table-wrap">
            <table>
              <thead><tr><th>Device</th><th>State</th><th>System</th><th>Client</th><th>Data center</th><th>Seen</th></tr></thead>
              <tbody>
                {shown.map((d) => (
                  <tr key={d.deviceId}>
                    <td><div className="cell"><button className="link" title={d.deviceName} onClick={() => go(PAGE, 'devices', d.deviceId)}>{d.deviceName || d.deviceId}</button></div>{d.personEmail && <div className="small faint cell" title={d.personEmail}>{d.personEmail}</div>}</td>
                    <td><StateBadge value={d.status} /></td><td>{systemName(String(d.platform))}</td><td className="mono">{d.version}</td><td><div className="cell zt-place">{place(d.colo)}</div></td><td title={dateTime(timeOf(d.timestamp))}>{ago(timeOf(d.timestamp))}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Async>
      {query.data?.more && <p className="table-foot">Only {num(rows.length)} devices are listed here. More of them reported something in the last hour.</p>}
    </Card>
  );
}

/* ---------- One device ---------- */

interface Live extends Row { deviceName?: string }
interface OverTime { over_time: Record<string, Slot[] | undefined> }

function Device({ id }: { id: string }) {
  const account = useAccount();
  const place = usePlaces();
  const path = `/accounts/${account.id}/dex/devices/${enc(id)}/fleet-status`;
  const [period, setPeriod] = usePeriod();
  const list = useDevices();
  const known = list.data?.list.find((d) => d.deviceId === id);
  const live = useApi(['dex-device', account.id, id], () => get<Live | null>(`${path}/live`, { since_minutes: 60 }), { poll: 60_000 });
  const past = useApi(['dex-device-past', account.id, id, period], () => get<OverTime | null>(`${path}/over-time`, rangeOf(period)), { keep: true });
  const now = live.data;
  return (
    <Page title={now?.deviceName ?? known?.deviceName ?? '\u00a0'} back={{ label: 'Devices now', onClick: () => go(PAGE, 'devices') }} sub={known && <>{known.personEmail && `${known.personEmail}, `}{systemName(String(known.platform))}, client {known.version}</>}>
      <div className="stack">
        <Async query={live} bare needs={NEEDS}>
          {(d) => !d?.deviceId ? <Card><Empty title="Nothing in the last hour">The device is switched off, offline or does not run the client. Its earlier figures are below.</Empty></Card> : (
            <div className="stack">
              <div className="tiles">
                <Tile label="Client" value={<span className="zt-word"><StateBadge value={d.status} /></span>} note={d.colo ? `Through ${place(d.colo)}` : undefined} />
                <Tile label="Network" value={<span className="zt-word">{d.networkSsid || (d.connectionType ? network(d.connectionType) : dash)}</span>} note={[d.networkSsid && d.connectionType && network(d.connectionType), d.wifiStrengthDbm && `${d.wifiStrengthDbm} dBm`, d.ispIpv4?.aso].filter(Boolean).join(', ') || undefined} />
                <Tile label="Processor" value={pct(d.cpuPct)} note={busiest(d.cpuPctByApp, 'cpu_pct')} />
                <Tile label="Memory" value={pct(d.ramUsedPct)} note={busiest(d.ramUsedPctByApp, 'ram_used_pct')} />
                <Tile label="Disk in use" value={pct(d.diskUsagePct)} />
                {d.batteryPct !== null && d.batteryPct !== undefined && <Tile label="Battery" value={pct(d.batteryPct)} note={d.batteryCharging ? 'Charging' : undefined} />}
              </div>
            </div>
          )}
        </Async>
        <Segmented label="Period" value={period} onChange={setPeriod} options={PERIODS} />
        <Async query={past} bare needs={live.error ? undefined : NEEDS}>{(res) => <History over={res?.over_time ?? {}} period={period} />}</Async>
        <DeviceResults id={id} />
      </div>
    </Page>
  );
}

const busiest = (apps: Row[] | null | undefined, name: string) => { const app = [...(apps ?? [])].filter((a) => a.name).sort((a, b) => (b[name] ?? 0) - (a[name] ?? 0))[0]; return app && `Most by ${app.name}`; };

function History({ over, period }: { over: OverTime['over_time']; period: Period }) {
  const states = over.status as unknown as Slot<string>[] | undefined;
  const connected = states?.map((s) => ({ timestamp: s.timestamp, value: String(s.value).toLowerCase() === 'connected' ? 100 : 0 }));
  const charts: { title: string; slots: (Slot[] | undefined)[]; names: string[]; format: (n: number) => string }[] = [
    { title: 'Processor and memory', slots: [over.cpu_pct, over.ram_used_pct], names: ['Processor', 'Memory'], format: pct },
    { title: 'Network', slots: [over.network_rcvd_bps, over.network_sent_bps], names: ['Received', 'Sent'], format: speed },
    { title: 'Disk in use', slots: [over.disk_usage_pct], names: ['Disk'], format: pct },
    { title: 'Battery', slots: [over.battery_pct], names: ['Battery'], format: pct },
  ];
  const drawn = charts.map((c) => ({ ...c, ...linesOf(c.slots, period) })).filter((c) => c.labels.length);
  const share = connected?.length ? connected.reduce((n, s) => n + s.value, 0) / connected.length : undefined;
  if (!drawn.length) return <Card><Empty title="No figures in this time">Choose a longer time to look further back. Cloudflare keeps them for 7 days.</Empty></Card>;
  return (
    <div className="stack">
      {share !== undefined && <p className="muted">Connected in {num(share)}% of the reports in this time.</p>}
      <div className="grid two zt-charts">{drawn.map((c) => <LineChart key={c.title} title={c.title} labels={c.labels} series={c.names.map((name, i) => ({ name, values: c.values[i] }))} format={c.format} />)}</div>
    </div>
  );
}

interface Overview { tests: { id: string; name: string; kind: string; host: string; enabled: boolean; httpResults: { resourceFetchTime: { avgMs: number | null } } | null; tracerouteResults: { roundTripTime: { avgMs: number | null } } | null }[] }

function DeviceResults({ id }: { id: string }) {
  const account = useAccount();
  const query = useApi(['dex-device-tests', account.id, id], async () => (await get<Overview | null>(`/accounts/${account.id}/dex/tests/overview`, { deviceId: id, per_page: 50 }))?.tests ?? []);
  return (
    <Card title="Tests on this device">
      <Async query={query} rows={2} needs={NEEDS}>
        {(tests) => {
          const ran = tests.map((t) => ({ ...t, avg: t.httpResults?.resourceFetchTime.avgMs ?? t.tracerouteResults?.roundTripTime.avgMs ?? null })).filter((t) => t.avg !== null);
          return !ran.length ? <Empty title="No test results">This device has not run a test yet, or none is meant for it.</Empty> : (
            <div className="table-wrap">
              <table>
                <thead><tr><th>Test</th><th>Target</th><th className="num">Average</th></tr></thead>
                <tbody>{ran.map((t) => <tr key={t.id}><td><div className="cell"><button className="link" title={t.name} onClick={() => go(PAGE, deviceTests.id, t.id)}>{t.name}</button></div></td><td><div className="cell mono" title={t.host}>{t.host}</div></td><td className="num">{ms(t.avg)}</td></tr>)}</tbody>
              </table>
            </div>
          );
        }}
      </Async>
    </Card>
  );
}
