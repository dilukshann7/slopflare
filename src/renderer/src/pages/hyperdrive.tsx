import { Activity, Cable, Clock, Hourglass, Info, Pencil, RotateCw, Timer, Trash2, TriangleAlert, Zap } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { useAccount } from '../lib/account';
import { call, enc, get, useAction, useApi } from '../lib/api';
import { fresh, useOpened } from '../lib/careful';
import { ANALYTICS, CACHE_WORDS, compares, delta, deltaNote, figures, FREE, hitShare, ms, today } from '../lib/data-metrics';
import { ago, bytes, dash, dateTime, num } from '../lib/format';
import { cacheProblem, checkOf, isMySql, limitProblem, originChange, originDraft, originProblem, tlsBody, tlsDraft, tlsProblem, usualPort, wayOf, type Hyperdrive, type OriginDraft, type TlsDraft, type Way } from '../lib/hyperdrive';
import { leave } from '../lib/leave';
import { course, finest, pct, pointNames, pointNote, rangeOf, share, top, type Range, type RangeId } from '../lib/ranges';
import type { Row } from '../lib/resource';
import { go } from '../lib/route';
import { BarList } from '../ui/chart';
import { Figures, RangePicker, Tile, useRange } from '../ui/figures';
import { ask, Async, Button, Card, CopyButton, Dialog, Field, FormError, Page, Switch, Tabs } from '../ui/kit';
import type { MoreColumn } from '../ui/resource';
import { Choices } from '../ui/steps';
import { Trend, Trends } from '../ui/trend';
import { Web } from './moving-parts';
import type { ItemProps } from './registry';
import { Allowance, Remarks } from './stores';

const NEEDS = 'Hyperdrive', PAGE = 'hyperdrive', LIST = 'hyperdrive';
const typeName = (scheme?: string) => (isMySql(scheme) ? 'MySQL' : 'PostgreSQL');

/* ---------- The list ---------- */

interface Usage { rows: { count: number; dimensions: { configId: string; cacheStatus: string; eventStatus: string } }[]; day: { count: number }[] }
function useUsage() {
  const account = useAccount();
  return useApi(['hyperdrive-usage', account.id], async () => {
    const data = await figures<Usage>(account.id, `query HyperdriveUsage($account: string!, $since: Time!, $today: Time!) {
      viewer { accounts(filter: { accountTag: $account }) {
        rows: hyperdriveQueriesAdaptiveGroups(limit: 10000, filter: { datetime_geq: $since }) { count dimensions { configId cacheStatus eventStatus } }
        day: hyperdriveQueriesAdaptiveGroups(limit: 1, filter: { datetime_geq: $today }) { count }
      } }
    }`, { since: new Date(Date.now() - 30 * 86_400_000).toISOString(), today: `${today()}T00:00:00Z` });
    return { rows: data?.rows ?? [], today: data?.day[0]?.count ?? 0 };
  });
}
const all = (list: { count: number }[]) => list.reduce((n, g) => n + g.count, 0);

/** Above the list: what all connections did. */
export function HyperdriveTotals() {
  const query = useUsage();
  return (
    <Figures query={query} what="the usage of Hyperdrive" needs={ANALYTICS}>
      {({ rows, today }) => {
        const failed = all(rows.filter((g) => g.dimensions.eventStatus === 'error'));
        return !rows.length ? null : (
          <div className="tiles">
            <Allowance label="Queries today" value={today} free={FREE.hyperdrive.queries} per="a day" />
            <Tile label="Queries" value={num(all(rows))} note="Last 30 days" />
            <Tile label="From the cache" value={pct(hitShare(rows))} note="Of all queries that can be cached" />
            <Tile label="Failed queries" value={num(failed)} note={`${pct(share(failed, all(rows)))} of all queries`} />
          </div>
        );
      }}
    </Figures>
  );
}
const cell = (value: (rows: Usage['rows']) => ReactNode) => function Cell({ row }: { row: Row }) {
  const { data } = useUsage();
  return <>{data ? value(data.rows.filter((g) => g.dimensions.configId === row.id)) : dash}</>;
};
export const HYPERDRIVE_COLUMNS: MoreColumn[] = [
  { label: 'Queries, 30 days', cell: cell((rows) => num(all(rows))) },
  { label: 'From the cache', cell: cell((rows) => pct(hitShare(rows))) },
];

/* ---------- One connection ---------- */

type Tab = 'metrics' | 'settings';
const TABS: [Tab, string][] = [['metrics', 'Metrics'], ['settings', 'Settings']];

export function HyperdrivePage({ id, tab: at }: ItemProps) {
  const account = useAccount(), path = `/accounts/${account.id}/hyperdrive/configs/${enc(id)}`;
  const query = useApi(['hyperdrive', account.id, id], () => get<Hyperdrive>(path)), config = query.data;
  const tab = TABS.find(([t]) => t === at)?.[0] ?? 'metrics';
  const [range, setRange] = useRange('hyperdrive');
  return (
    <Page
      title={config?.name ?? '\u00a0'} back={{ label: 'Hyperdrive', onClick: () => go(PAGE) }} part={TABS.find(([t]) => t === at)?.[1]}
      sub={config && <span className="row wrap"><span className="stat-pill">{typeName(config.origin.scheme)}</span><span className="row" style={{ gap: 2 }}><span className="mono">{id}</span> <CopyButton text={id} label="Copy ID" /></span></span>}
      actions={tab === 'metrics' && <RangePicker value={range} onChange={setRange} />}
    >
      <Tabs value={tab} onChange={(t) => go(PAGE, LIST, id, t)} tabs={TABS} />
      {tab === 'metrics' ? <Metrics id={id} range={range} limit={config?.origin_connection_limit} /> : <Async query={query} bare needs={NEEDS}>{(c) => <Settings path={path} config={c} />}</Async>}
    </Page>
  );
}

/* ---------- Metrics ---------- */

interface Answer {
  slots: { count: number; dimensions: { slot: string; cacheStatus: string; eventStatus: string } }[];
  times: { avg: { queryLatency: number; connectionLatency: number }; dimensions: { slot: string } }[];
  time: { avg: { queryLatency: number; connectionLatency: number } }[];
  now: { sum: { queryBytes: number; resultBytes: number } }[];
  before: { count: number; dimensions: { cacheStatus: string; eventStatus: string } }[];
  pools: { max: { currentPoolSize: number; maxPoolSize: number; waitingClients: number }; dimensions: { slot: string } }[];
}

async function load(account: string, id: string, at: RangeId) {
  const range = rangeOf(at), { since, until, before, field } = range, compare = compares(range), now = 'configId: $id, datetime_geq: $since, datetime_leq: $until';
  const data = await figures<Answer>(account, `query HyperdriveMetrics($account: string!, $id: string!, $since: Time!, $until: Time!${compare ? ', $before: Time!' : ''}) {
    viewer { accounts(filter: { accountTag: $account }) {
      slots: hyperdriveQueriesAdaptiveGroups(limit: 10000, filter: { ${now} }) { count dimensions { slot: ${field} cacheStatus eventStatus } }
      times: hyperdriveQueriesAdaptiveGroups(limit: 10000, filter: { ${now}, eventStatus: "complete" }) { avg { queryLatency connectionLatency } dimensions { slot: ${field} } }
      time: hyperdriveQueriesAdaptiveGroups(limit: 1, filter: { ${now}, eventStatus: "complete" }) { avg { queryLatency connectionLatency } }
      now: hyperdriveQueriesAdaptiveGroups(limit: 1, filter: { ${now} }) { sum { queryBytes resultBytes } }
      ${compare ? 'before: hyperdriveQueriesAdaptiveGroups(limit: 100, filter: { configId: $id, datetime_geq: $before, datetime_lt: $since }) { count dimensions { cacheStatus eventStatus } }' : ''}
      pools: hyperdrivePoolSizesAdaptiveGroups(limit: 10000, filter: { ${now} }) { max { currentPoolSize maxPoolSize waitingClients } dimensions { slot: ${field} } }
    } }
  }`, { id, since, until, ...(compare && { before }) });
  return { range, slots: [], times: [], time: [], now: [], before: [], pools: [], ...data } as Answer & { range: Range };
}

function Metrics({ id, range, limit }: { id: string; range: RangeId; limit?: number }) {
  const account = useAccount();
  const query = useApi(['hyperdrive-metrics', account.id, id, range], () => load(account.id, id, range), { keep: true });
  return (
    <Async query={query} bare needs={ANALYTICS} rows={8}>
      {({ range, slots, times, time: [time], now: [now], before, pools }) => {
        const points = pointNames(range), each = finest(range), note = deltaNote(range), slotOf = (g: { dimensions: { slot: string } }) => g.dimensions.slot;
        const hits = slots.filter((g) => g.dimensions.cacheStatus === 'hit'), others = slots.filter((g) => g.dimensions.cacheStatus !== 'hit'), failed = slots.filter((g) => g.dimensions.eventStatus === 'error');
        const count = (list: typeof slots) => course(range, list, slotOf, (g) => g.count, 'sum');
        const hit = count(hits), miss = count(slots.filter((g) => g.dimensions.cacheStatus === 'miss')), rate = hitShare(slots), total = count(slots), bad = count(failed);
        const wait = (part: 'queryLatency' | 'connectionLatency') => course(each, times, slotOf, (g) => g.avg[part], 'last');
        const pool = (part: 'currentPoolSize' | 'maxPoolSize' | 'waitingClients') => course(range, pools, slotOf, (g) => g.max[part], 'max');
        const peak = (part: 'currentPoolSize' | 'waitingClients') => (pools.length ? Math.max(...pools.map((g) => g.max[part])) : undefined);
        const open = peak('currentPoolSize'), most = pools.length ? Math.max(...pools.map((g) => g.max.maxPoolSize)) : limit, waited = peak('waitingClients');
        return (
          <div className="stack st-six">
            {!!waited && !!open && !!most && open >= most * 0.9 && <div className="note-box"><Info size={16} /><div>All connections were in use, and queries had to wait. If your database can take more, raise the limit under <button type="button" className="link go" onClick={() => go(PAGE, LIST, id, 'settings')}>Settings</button>, or keep transactions shorter.</div></div>}
            <Trends>
              <Trend title="Queries" icon={Activity} value={num(all(slots))} delta={delta(range, all(slots), before.length ? all(before) : undefined)} note={slots.length ? note : 'Nothing was asked in this period'} bars points={points} lines={[{ name: 'From the cache', values: hit }, { name: 'From the database', values: count(others) }]} />
              <Trend title="Answers from the cache" icon={Zap} value={pct(rate)} delta={rate !== null && before.length ? `${pct(hitShare(before))} before` : null} note="Of all queries that can be cached" format={pct} points={points} lines={[{ name: 'From the cache', values: hit.map((n, i) => share(n, n + miss[i])) }]} />
              <Trend title="Time of a query" icon={Timer} value={ms(time?.avg.queryLatency)} note={time ? `Average in your database. A new connection takes ${ms(time.avg.connectionLatency)}` : ''} format={ms} points={pointNames(each)} lines={[{ name: 'Query', values: wait('queryLatency') }, { name: 'New connection', values: wait('connectionLatency') }]} />
              <Trend title="Failed queries" icon={TriangleAlert} value={num(all(failed))} note={slots.length ? `${pct(share(all(failed), all(slots)))} of all queries` : ''} format={pct} points={points} lines={[{ name: 'Failed', values: bad.map((n, i) => share(n, total[i])), color: 'var(--series-2)' }]} />
              <Trend title="Connections to your database" icon={Cable} value={num(open)} note={open === undefined ? 'None in this period' : `Most at the same time. Up to ${num(most)} are allowed`} points={points} lines={[{ name: 'In use', values: pool('currentPoolSize') }, { name: 'Allowed', values: pool('maxPoolSize'), color: 'var(--series-rest)' }]} />
              <Trend title="Waiting for a connection" icon={Hourglass} value={num(waited)} note={waited ? 'Most at the same time' : waited === 0 ? 'Nobody had to wait' : 'No connections in this period'} points={points} lines={[{ name: 'Waiting', values: pool('waitingClients'), color: 'var(--series-2)' }]} />
            </Trends>
            <BarList title="Where answers came from" empty="Nothing was asked in this period." items={top(slots, (g) => CACHE_WORDS[g.dimensions.cacheStatus] ?? g.dimensions.cacheStatus, (g) => g.count)} />
            <Remarks>{pointNote(range, true)} {now && `${bytes(now.sum.queryBytes)} were sent and ${bytes(now.sum.resultBytes)} came back. `}Answers from the cache count for the daily limit of Workers Free as well.</Remarks>
          </div>
        );
      }}
    </Async>
  );
}

/* ---------- Settings ---------- */

const WAYS: [Way, string, string][] = [['public', 'On the internet', 'The database has a public address.'], ['tunnel', 'Behind a tunnel', 'Through Cloudflare Tunnel, with a service token of Access.'], ['vpc', 'In a private network', 'Through a service of Workers VPC.']];
const CHECKS = { require: 'Encrypted, without a check of the certificate', ca: 'Encrypted, and the certificate has to come from your authority', full: 'Encrypted, and the certificate also has to fit the host' } as const;

type Part = 'name' | 'database' | 'cache' | 'limit' | 'tls' | null;
interface Edit { path: string; config: Hyperdrive; onClose: () => void }

function Settings({ path, config: c }: { path: string; config: Hyperdrive }) {
  const account = useAccount(), [open, setOpen] = useState<Part>(null), close = () => setOpen(null);
  const keys = [['hyperdrive', account.id, c.id], ['resource', `/accounts/${account.id}/hyperdrive/configs`]], edit: Edit = { path, config: c, onClose: close };
  const restart = useAction(() => call({ method: 'POST', path: `${path}/restart` }), { success: 'Connections restarted', refresh: keys, needs: NEEDS });
  const remove = useAction(() => call({ method: 'DELETE', path }), { success: 'Connection deleted', refresh: [keys[1]], needs: NEEDS, onDone: () => leave([PAGE, LIST, c.id], PAGE) });
  const o = c.origin, way = wayOf(o), off = c.caching?.disabled, change = (part: Part, label: string) => <Button onClick={() => setOpen(part)}><Pencil size={14} /> {label}</Button>;
  return (
    <div className="stack">
      <Card title="Database" actions={!c.integration && change('database', 'Change')}>
        <dl className="kv-list st-facts">
          <dt>Type</dt><dd>{typeName(o.scheme)}</dd>
          <dt>Reached</dt><dd>{WAYS.find(([w]) => w === way)![1]}</dd>
          {way === 'vpc' ? <><dt>Service</dt><dd className="mono break">{o.service_id}</dd></> : <><dt>Host</dt><dd className="mono break">{o.host}{way === 'public' && `:${o.port ?? usualPort(o.scheme)}`}</dd></>}
          {o.access_client_id && <><dt>Service token</dt><dd className="mono break">{o.access_client_id}</dd></>}
          <dt>Database</dt><dd className="mono break">{o.database ?? dash}</dd>
          <dt>User</dt><dd className="mono break">{o.user ?? dash}</dd>
          <dt>Password</dt><dd className="muted">Saved at Cloudflare. Nobody can read it there.</dd>
        </dl>
        {c.integration && <p className="muted small st-foot">Cloudflare made the login for this database at PlanetScale, {c.integration.organization_name}/{c.integration.database_name}, branch {c.integration.database_branch_name}. It cannot be changed here.</p>}
      </Card>
      <Card>
        <div className="setting"><div className="grow"><h3>Name</h3><p className="break">{c.name}</p></div>{change('name', 'Rename')}</div>
        <div className="setting"><div className="grow"><h3>Cache</h3><p>{off ? 'Off. Every query goes to your database.' : `Answers to queries that only read are kept for ${num(c.caching?.max_age ?? 60)} seconds. An old answer may be used for ${num(c.caching?.stale_while_revalidate ?? 15)} more seconds while a new one is loaded.`}</p></div>{change('cache', 'Change cache')}</div>
        <div className="setting"><div className="grow"><h3>Connections to your database</h3><p>{c.origin_connection_limit ? `At most about ${num(c.origin_connection_limit)} at the same time.` : 'As many as your plan has from the start.'}</p></div>{change('limit', 'Change limit')}</div>
        <div className="setting"><div className="grow"><h3>Encryption</h3><p>{way === 'vpc' ? 'This is set in the service of Workers VPC.' : `${CHECKS[checkOf(c.mtls?.sslmode)]}.${c.mtls?.mtls_certificate_id ? ' Hyperdrive also shows a certificate of its own.' : ''}`}</p></div>{way !== 'vpc' && change('tls', 'Change encryption')}</div>
      </Card>
      <Card>
        <div className="setting">
          <div className="grow"><h3>Restart connections</h3><p>Closes all connections and opens new ones. {c.restarted_on ? <span title={dateTime(c.restarted_on)}>The last restart was {ago(c.restarted_on)}.</span> : 'It was never restarted by hand.'}</p></div>
          <Button busy={restart.isPending} onClick={async () => { if (await ask({ title: `Restart the connections of ${c.name}?`, body: 'Queries that run at this moment can fail, and Workers can see errors for a short time. This helps if connections hang, for example after your database had a problem.', action: 'Restart connections' })) restart.mutate(); }}><RotateCw size={14} /> Restart</Button>
        </div>
        <div className="setting">
          <div className="grow"><h3>Delete this connection</h3><p>The database itself stays.</p></div>
          <Button kind="danger" busy={remove.isPending} onClick={async () => { if (await ask({ title: `Delete ${c.name}?`, body: 'Workers that use this connection can no longer reach the database. To add it again, you need the password.', action: 'Delete connection', typeToConfirm: c.name })) remove.mutate(); }}><Trash2 size={14} /> Delete connection</Button>
        </div>
      </Card>
      <p className="small muted row"><Clock size={13} /><span>Created {ago(c.created_on)}{c.modified_on && <>, changed <span title={dateTime(c.modified_on)}>{ago(c.modified_on)}</span></>}</span></p>
      {open === 'database' && <DatabaseDialog {...edit} />}
      {open === 'name' && <NameDialog {...edit} />}
      {open === 'cache' && <CacheDialog {...edit} />}
      {open === 'limit' && <LimitDialog {...edit} />}
      {open === 'tls' && <TlsDialog {...edit} />}
    </div>
  );
}

/** A form for one part of the settings. It sends only this part, and Cloudflare keeps all others. */
function EditDialog({ path, /** As it was when the window opened. */ config, onClose, title, action, wide, success, problem, body, before, sure, children }: Edit & { title: string; action: string; wide?: boolean; success: string; problem: () => string | null; /** Null if nothing changed. */ body: () => Record<string, unknown> | null; /** What has to happen first. */ before?: () => Promise<unknown>; /** Asked before it is saved. */ sure?: () => Promise<boolean>; children: ReactNode }) {
  const account = useAccount(), [wrong, setWrong] = useState<string | null>(null), [attempt, setAttempt] = useState(0);
  const save = useAction(async (change: Record<string, unknown>) => {
    await fresh(path, config, change, 'connection');
    await before?.();
    const { result } = await call<Hyperdrive>({ method: 'PATCH', path, body: change });
    const wanted = (change.mtls as Hyperdrive['mtls'])?.ca_certificate_id;
    if (change.mtls && (result?.mtls?.ca_certificate_id || undefined) !== wanted) throw new Error('Cloudflare did not take over the certificate as it was chosen. Look at the encryption again before you rely on it.');
  }, { success, refresh: [['hyperdrive', account.id, config.id], ['resource', `/accounts/${account.id}/hyperdrive/configs`]], needs: NEEDS, inline: true, onDone: onClose });
  const submit = async () => {
    if (save.isPending) return;
    const text = problem();
    setAttempt(attempt + 1);
    setWrong(text);
    if (text) return;
    const change = body();
    if (!change) return onClose();
    if (!sure || (await sure())) save.mutate(change);
  };
  return (
    <Dialog title={title} wide={wide} stay={save.isPending} onClose={() => { if (!save.isPending) onClose(); }} onSubmit={submit} footer={<><Button disabled={save.isPending} onClick={onClose}>Cancel</Button><Button type="submit" kind="primary" busy={save.isPending}>{action}</Button></>}>
      {children}
      <FormError error={wrong ?? save.error} attempt={attempt} />
    </Dialog>
  );
}

function NameDialog(props: Edit) {
  const config = useOpened(props.config), [name, setName] = useState(config.name);
  return (
    <EditDialog {...props} config={config} title="Rename connection" action="Rename" success="Connection renamed" problem={() => (name.trim() ? null : 'Enter a name.')} body={() => (name.trim() === config.name ? null : { name: name.trim() })}>
      <Field label="Name" hint="Workers find the connection by its ID, so nothing else has to change."><input value={name} maxLength={2048} spellCheck={false} onChange={(e) => setName(e.target.value)} /></Field>
    </EditDialog>
  );
}

function CacheDialog(props: Edit) {
  const config = useOpened(props.config), { caching: c } = config;
  const [on, setOn] = useState(!c?.disabled), [age, setAge] = useState(String(c?.max_age ?? 60)), [stale, setStale] = useState(String(c?.stale_while_revalidate ?? 15));
  return (
    <EditDialog {...props} config={config} title="Change cache" action="Save cache" success="Cache saved" problem={() => (on ? cacheProblem(age, stale) : null)} body={() => ({ caching: on ? { disabled: false, max_age: Number(age), stale_while_revalidate: Number(stale) } : { disabled: true } })}>
      <div className="row between"><div><div>Keep answers in the cache</div><div className="small muted">Only for queries that read, and that always give the same answer.</div></div><Switch label="Keep answers in the cache" checked={on} onChange={setOn} /></div>
      {on ? (
        <div className="cols">
          <Field label="Keep an answer for, in seconds" hint="1 to 3600. Until then, changes in the database are not seen."><input inputMode="numeric" value={age} onChange={(e) => setAge(e.target.value)} /></Field>
          <Field label="Use an old answer for, in seconds" hint="While a new one is loaded."><input inputMode="numeric" value={stale} onChange={(e) => setStale(e.target.value)} /></Field>
        </div>
      ) : <p className="muted small">Every query then goes to your database. Cloudflare forgets the times that are set now.</p>}
    </EditDialog>
  );
}

function LimitDialog(props: Edit) {
  const config = useOpened(props.config), old = config.origin_connection_limit, [limit, setLimit] = useState(old ? String(old) : '');
  return (
    <EditDialog {...props} config={config} title="Change limit" action="Save limit" success="Limit saved" problem={() => limitProblem(limit)} body={() => (Number(limit) === old ? null : { origin_connection_limit: Number(limit) })}>
      <Field label="Connections at the same time" hint="At least 5. How many are possible depends on your plan: about 20 with Workers Free, and more with Workers Paid."><input inputMode="numeric" value={limit} onChange={(e) => setLimit(e.target.value)} /></Field>
      <p className="muted small">Keep it below what your database allows, and leave some for other programs. For a short time, Hyperdrive can open a few more. <Web to="https://developers.cloudflare.com/hyperdrive/configuration/tune-connection-pool/">How to choose it</Web></p>
    </EditDialog>
  );
}

function DatabaseDialog(props: Edit) {
  const config = useOpened(props.config), { origin } = config, account = useAccount();
  const [d, setDraft] = useState(() => originDraft(origin)), set = (change: Partial<OriginDraft>) => setDraft((old) => ({ ...old, ...change }));
  const services = useApi(['vpc-services', account.id], () => get<{ service_id: string; name: string; type: string }[]>(`/accounts/${account.id}/connectivity/directory/services`), { enabled: d.way === 'vpc' });
  return (
    <EditDialog
      {...props} config={config} wide title="Change database" action="Save database" success="Database saved" problem={() => originProblem(d, origin)}
      body={() => { const change = originChange(d, origin); return change && { origin: change }; }}
      sure={() => ask({ title: 'Use this database from now on?', body: 'Cloudflare first tries to connect with it, and saves nothing if that fails. After that, all Workers that use this connection talk to it.', action: 'Save database' })}
    >
      <Choices label="Where is the database?" value={d.way} onChange={(way) => set({ way: way as Way })} options={WAYS} />
      {d.way !== 'vpc' && (
        <div className="mv-pair">
          <Field label="Host"><input className="mono" value={d.host} placeholder="db.example.com" spellCheck={false} onChange={(e) => set({ host: e.target.value })} /></Field>
          {d.way === 'public' && <Field label="Port" hint={`Usually ${usualPort(origin.scheme)} for ${typeName(origin.scheme)}`}><input inputMode="numeric" value={d.port} onChange={(e) => set({ port: e.target.value })} /></Field>}
        </div>
      )}
      {d.way === 'tunnel' && (
        <div className="mv-pair">
          <Field label="Client ID of the service token"><input className="mono" value={d.clientId} autoComplete="off" spellCheck={false} onChange={(e) => set({ clientId: e.target.value })} /></Field>
          <Field label="Client Secret" hint={wayOf(origin) === 'tunnel' ? 'Only needed if the host or the token changes.' : undefined}><input className="mono" type="password" value={d.clientSecret} placeholder={wayOf(origin) === 'tunnel' ? 'Unchanged' : ''} autoComplete="off" onChange={(e) => set({ clientSecret: e.target.value })} /></Field>
        </div>
      )}
      {d.way === 'vpc' && (services.error && !services.data
        ? <Field label="ID of the service" hint={`The list could not be loaded. ${services.error.message}`}><input className="mono" value={d.service} spellCheck={false} onChange={(e) => set({ service: e.target.value.trim() })} /></Field>
        : <Field label="Service" hint={services.data && !services.data.length ? 'There is no service yet. Add one in the dashboard under Workers VPC.' : undefined}><select value={d.service} onChange={(e) => set({ service: e.target.value })}><option value="">{services.data ? 'Choose a service' : 'Loading'}</option>{services.data?.filter((s) => s.type === 'tcp' || s.service_id === d.service).map((s) => <option key={s.service_id} value={s.service_id}>{s.name}</option>)}</select></Field>)}
      <div className="cols">
        <Field label="Name of the database"><input className="mono" value={d.database} spellCheck={false} onChange={(e) => set({ database: e.target.value })} /></Field>
        <Field label="User"><input className="mono" value={d.user} autoComplete="off" spellCheck={false} onChange={(e) => set({ user: e.target.value })} /></Field>
        <Field label="Password" hint="Leave it empty to keep the one that is saved."><input type="password" value={d.password} placeholder="Unchanged" autoComplete="new-password" onChange={(e) => set({ password: e.target.value })} /></Field>
      </div>
      <p className="muted small">For another type of database, add a new connection. Slopflare does not keep the password.</p>
    </EditDialog>
  );
}

interface Certificate { id: string; name?: string; ca: boolean; expires_on?: string }

function TlsDialog(props: Edit) {
  const { path } = props, config = useOpened(props.config), account = useAccount(), old = tlsDraft(config.mtls);
  const [d, setDraft] = useState(old), set = (change: Partial<TlsDraft>) => setDraft((now) => ({ ...now, ...change }));
  const certificates = useApi(['mtls-certificates', account.id], () => get<Certificate[]>(`/accounts/${account.id}/mtls_certificates`, { per_page: 1000 }));
  /** A certificate has to be made ready for Hyperdrive before a connection can use it. */
  const bind = async () => {
    for (const id of [d.check !== 'require' && d.ca !== old.ca && d.ca, d.client !== old.client && d.client]) if (id) await call({ method: 'POST', path: path.replace(/configs\/.*$/, 'mtls/bind'), body: { mtls_certificate_id: id.trim(), enabled: true } });
  };
  const choose = (label: string, value: string, ca: boolean, none: string, onChange: (id: string) => void) => {
    const list = (certificates.data ?? []).filter((c) => c.ca === ca);
    return certificates.error && !certificates.data
      ? <Field label={`${label} (ID)`} hint={`The list could not be loaded. ${certificates.error.message}`}><input className="mono" value={value} spellCheck={false} onChange={(e) => onChange(e.target.value)} /></Field>
      : <Field label={label} hint={certificates.data && !list.length ? 'There is none yet. Upload one with wrangler cert upload.' : undefined}><select value={value} onChange={(e) => onChange(e.target.value)}><option value="">{certificates.data ? none : 'Loading'}</option>{value && !list.some((c) => c.id === value) && <option value={value}>{value}</option>}{list.map((c) => <option key={c.id} value={c.id}>{c.name || c.id}{c.expires_on && Date.parse(c.expires_on) < Date.now() ? ' (expired)' : ''}</option>)}</select></Field>;
  };
  return (
    <EditDialog {...props} config={config} title="Change encryption" action="Save encryption" success="Encryption saved" before={bind} problem={() => tlsProblem(d)} body={() => (d.check === old.check && d.client === old.client && (d.check === 'require' || d.ca === old.ca) ? null : { mtls: tlsBody(d, config.origin.scheme) })}>
      <Choices label="How does Hyperdrive check the database?" value={d.check} onChange={(check) => set({ check: check as TlsDraft['check'] })} options={[['require', 'Encrypted only', 'Any certificate is fine.'], ['ca', 'Check who issued the certificate', 'It has to come from your authority.'], ['full', 'Check the issuer and the host', 'The certificate also has to be for this host.']]} />
      {d.check !== 'require' && choose('Certificate of your authority (CA)', d.ca, true, 'Choose a certificate', (ca) => set({ ca }))}
      {choose('Certificate that Hyperdrive shows (optional)', d.client, false, 'None', (client) => set({ client }))}
      <p className="muted small">Hyperdrive always encrypts. If the check fails, Workers cannot reach the database, so Cloudflare tries it out before it saves. A new certificate can take a few minutes until it is ready.</p>
    </EditDialog>
  );
}
