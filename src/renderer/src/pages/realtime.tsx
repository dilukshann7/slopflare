import { ArrowDownToLine, ArrowUpFromLine, KeyRound, Pencil, Trash2, Users } from 'lucide-react';
import { useState } from 'react';
import { useAccount } from '../lib/account';
import { call, enc, get, useAction, useApi } from '../lib/api';
import { useOpened } from '../lib/careful';
import { ANALYTICS, compares, delta, deltaNote, figures } from '../lib/data-metrics';
import { ago, bytes, country, num } from '../lib/format';
import { leave } from '../lib/leave';
import { course, pointNames, pointNote, rangeOf, split, top, type Range, type RangeId } from '../lib/ranges';
import { FREE_GB, GB_PRICE, monthStart, trackName } from '../lib/realtime';
import { go } from '../lib/route';
import { BarList } from '../ui/chart';
import { Figures, RangePicker, Tile, useRange } from '../ui/figures';
import { ask, Async, Button, Card, CopyButton, Empty, Field, Page, Tabs } from '../ui/kit';
import { RevealDialog } from '../ui/resource';
import { Trend, Trends } from '../ui/trend';
import { confirmWord, EditDialog, Setting } from './media-parts';
import { Web } from './moving-parts';
import type { ItemProps } from './registry';
import { Allowance, Remarks } from './stores';

const PAGE = 'realtime', APPS = 'callsUsageAdaptiveGroups', TURN = 'callsTurnUsageAdaptiveGroups';
/** Cloudflare counts a GB as 1,000 MB. */
const GB = 1e9;
const usd = (n: number) => new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(n);
interface Traffic { egressBytes: number; ingressBytes: number }

/** What was sent to people this month, above the apps and above the TURN keys. Both share what is free. */
export function RealtimeUsage() {
  const account = useAccount(), query = useApi(['realtime-month', account.id], async () => {
    const data = await figures<{ apps: { sum: Traffic }[]; turn: { sum: Traffic }[] }>(account.id, `query RealtimeMonth($account: string!, $since: Time!, $until: Time!) {
      viewer { accounts(filter: { accountTag: $account }) {
        apps: ${APPS}(limit: 1, filter: { datetime_geq: $since, datetime_leq: $until }) { sum { egressBytes ingressBytes } }
        turn: ${TURN}(limit: 1, filter: { datetime_geq: $since, datetime_leq: $until }) { sum { egressBytes ingressBytes } }
      } }
    }`, { since: monthStart(), until: new Date().toISOString() });
    return { apps: data?.apps[0]?.sum.egressBytes ?? 0, turn: data?.turn[0]?.sum.egressBytes ?? 0 };
  });
  return (
    <Figures query={query} what="how much Realtime has sent" needs={ANALYTICS}>
      {({ apps, turn }) => {
        const sum = apps + turn, more = Math.max(0, sum / GB - FREE_GB);
        return (
          <>
            <div className="md-third">
              <Allowance label="Sent to people this month" value={sum} free={FREE_GB * GB} per="a month" plan="Free:" format={bytes} />
              <Tile label="By apps" value={bytes(apps)} />
              <Tile label="By TURN" value={bytes(turn)} />
            </div>
            <Remarks>{more > 0 ? `About ${num(Math.round(more))} GB are above the free part, so around ${usd(more * GB_PRICE)} so far.` : `After that, 1 GB costs ${usd(GB_PRICE)}.`} What people send to Cloudflare is free. RealtimeKit has prices of its own. Figures are estimates from samples.</Remarks>
          </>
        );
      }}
    </Figures>
  );
}

/* ---------- An app or a TURN key ---------- */

interface Item { uid: string; name?: string; created?: string; modified?: string }
interface Kind { list: 'realtime' | 'turn'; back: string; path: string; noun: string; code: string; gone: string; figures: (props: { id: string; range: RangeId }) => React.ReactNode }
const TABS: ['metrics' | 'settings', string][] = [['metrics', 'Metrics'], ['settings', 'Settings']];

function ItemPage({ id, tab: at, kind }: ItemProps & { kind: Kind }) {
  const account = useAccount(), path = `/accounts/${account.id}/realtime/${kind.path}/${enc(id)}`, query = useApi(['realtime-item', account.id, id], () => get<Item>(path));
  const tab = TABS.find(([t]) => t === at)?.[0] ?? 'metrics', [range, setRange] = useRange('realtime', '7d'), item = query.data, Shown = kind.figures;
  return (
    <Page
      title={item ? item.name || id : '\u00a0'} back={{ label: kind.back, onClick: () => go(PAGE, kind.list) }} part={TABS.find(([t]) => t === at)?.[1]}
      sub={<span className="row" style={{ gap: 5 }}>{kind.code} <span className="mono truncate">{id}</span> <CopyButton text={id} label={`Copy ${kind.code}`} /></span>} actions={tab === 'metrics' && <RangePicker value={range} onChange={setRange} />}
    >
      <Tabs value={tab} onChange={(t) => go(PAGE, kind.list, id, t)} tabs={TABS} />
      {tab === 'metrics' ? <Shown id={id} range={range} /> : <Async query={query} bare needs="Realtime" rows={5}>{(i) => <Settings item={i} path={path} kind={kind} />}</Async>}
    </Page>
  );
}

function Settings({ item, path, kind }: { item: Item; path: string; kind: Kind }) {
  const account = useAccount(), [renaming, setRenaming] = useState(false), [secret, setSecret] = useState<string | null>(null), name = item.name || item.uid, list = ['resource', `/accounts/${account.id}/realtime/${kind.path}`], refresh = [['realtime-item', account.id, item.uid], list];
  const rotate = useAction(async () => { const { result } = await call<{ secret: string }>({ method: 'POST', path: `${path}/secrets/rotate` }); setSecret(result!.secret); }, { success: 'New secret made', refresh, needs: 'Realtime' });
  const remove = useAction(() => call({ method: 'DELETE', path }), { success: `${kind.noun[0].toUpperCase()}${kind.noun.slice(1)} deleted`, refresh: [list], needs: 'Realtime', onDone: () => leave([PAGE, kind.list, item.uid], PAGE, kind.list) });
  return (
    <div className="stack">
      <Card>
        <Setting title="Name" action={<Button onClick={() => setRenaming(true)}><Pencil size={14} /> Rename</Button>}>{name}</Setting>
        {kind.list === 'realtime' ? (
          <Setting title="App secret" action={<Button busy={rotate.isPending} onClick={async () => { if (await ask({ title: `Make a new secret for ${name}?`, body: 'The one that you use now still works for up to 7 days, so enter the new one on your server in this time. If you make another one before, the present one stops working at once.', action: 'Make new secret' })) rotate.mutate(); }}><KeyRound size={14} /> Make new secret</Button>}>Your server signs in with it. Cloudflare showed it once, when the app was made.</Setting>
        ) : <Setting title="API token">Cloudflare showed it once, when the key was made. It cannot be changed. If somebody else has it, make a new key and delete this one.</Setting>}
      </Card>
      <Card><Setting title={`Delete this ${kind.noun}`} action={<Button kind="danger" busy={remove.isPending} onClick={async () => { if (await ask({ title: `Delete ${name}?`, body: kind.gone, action: `Delete ${kind.noun}`, typeToConfirm: confirmWord(name) })) remove.mutate(); }}><Trash2 size={14} /> Delete {kind.noun}</Button>}>{kind.gone}</Setting></Card>
      <p className="small muted">Created {ago(item.created)}{item.modified && `, changed ${ago(item.modified)}`}.</p>
      {renaming && <Rename name={item.name ?? ''} path={path} refresh={refresh} onClose={() => setRenaming(false)} />}
      {secret && <RevealDialog title="New app secret" values={[['App ID', item.uid], ['App secret', secret]]} onClose={() => setSecret(null)} />}
    </div>
  );
}
export function Rename({ name: given, path, method = 'PUT', max, refresh, onClose }: { name: string; path: string; method?: 'PUT' | 'PATCH'; max?: number; refresh: unknown[][]; onClose: () => void }) {
  const old = useOpened(given), [name, setName] = useState(old), now = name.trim();
  return (
    <EditDialog title="Rename" action="Rename" needs="Realtime" success="Name saved" refresh={refresh} onClose={onClose} problem={() => (now ? null : 'Enter a name.')} body={() => (now === old ? null : now)} save={(n) => call({ method, path, body: { name: n } })}>
      <Field label="Name"><input value={name} maxLength={max} onChange={(e) => setName(e.target.value)} /></Field>
    </EditDialog>
  );
}

/* ---------- Figures ---------- */

type Slots = { sum: Traffic; dimensions: { slot: string } }[];
const sum = (list: { sum: Traffic }[], key: keyof Traffic) => list.reduce((n, g) => n + g.sum[key], 0);
const over = (range: Range, slots: Slots, key: keyof Traffic) => course(range, slots, (g) => g.dimensions.slot, (g) => g.sum[key], 'sum');
interface DataProps { range: Range; slots: Slots; before?: Traffic }
const Sent = ({ range, slots, before }: DataProps) => <Trend title="Sent to people" icon={ArrowDownToLine} value={bytes(sum(slots, 'egressBytes'))} delta={delta(range, sum(slots, 'egressBytes'), before?.egressBytes)} note={deltaNote(range)} format={bytes} points={pointNames(range)} lines={[{ name: 'Sent to people', values: over(range, slots, 'egressBytes') }]} />;
const Received = ({ range, slots, before }: DataProps) => <Trend title="Received from people" icon={ArrowUpFromLine} value={bytes(sum(slots, 'ingressBytes'))} delta={delta(range, sum(slots, 'ingressBytes'), before?.ingressBytes)} note="Free" format={bytes} points={pointNames(range)} lines={[{ name: 'Received from people', values: over(range, slots, 'ingressBytes'), color: 'var(--series-2)' }]} />;

interface AppAnswer {
  slots: { sum: Traffic; dimensions: { slot: string; trackType: string } }[];
  before: { sum: Traffic }[];
  sessions: { sum: Traffic; dimensions: { sessionId: string } }[];
}
async function loadApp(account: string, id: string, at: RangeId) {
  const range = rangeOf(at), { since, until, before, field } = range, compare = compares(range), only = 'appId: $id, datetime_geq: $since, datetime_leq: $until';
  const data = await figures<AppAnswer>(account, `query RealtimeApp($account: string!, $id: string!, $since: Time!, $until: Time!${compare ? ', $before: Time!' : ''}) {
    viewer { accounts(filter: { accountTag: $account }) {
      slots: ${APPS}(limit: 10000, filter: { ${only} }) { sum { egressBytes ingressBytes } dimensions { slot: ${field} trackType } }
      ${compare ? `before: ${APPS}(limit: 1, filter: { appId: $id, datetime_geq: $before, datetime_lt: $since }) { sum { egressBytes ingressBytes } }` : ''}
      sessions: ${APPS}(limit: 10, filter: { ${only} }, orderBy: [sum_egressBytes_DESC]) { sum { egressBytes ingressBytes } dimensions { sessionId } }
    } }
  }`, { id, since, until, ...(compare && { before }) });
  return { range, slots: [], before: [], sessions: [], ...data } as AppAnswer & { range: Range };
}
function AppFigures({ id, range: at }: { id: string; range: RangeId }) {
  const account = useAccount(), query = useApi(['realtime-app', account.id, id, at], () => loadApp(account.id, id, at), { keep: true });
  return (
    <Async query={query} bare needs={ANALYTICS} rows={8}>
      {({ range, slots, before: [before], sessions }) => !slots.length ? <Nothing>As soon as somebody joins a call of this app, you see here how much was sent. <Web to="https://developers.cloudflare.com/realtime/sfu/get-started/">How to start</Web></Nothing> : (
        <div className="stack">
          <Trends><Trend title="Sent to people" icon={ArrowDownToLine} value={bytes(sum(slots, 'egressBytes'))} delta={delta(range, sum(slots, 'egressBytes'), before?.sum.egressBytes)} note={deltaNote(range)} bars wide format={bytes} points={pointNames(range)} lines={split(range, slots, (g) => g.dimensions.slot, (g) => trackName(g.dimensions.trackType), (g) => g.sum.egressBytes)} /></Trends>
          <div className="md-half">
            <Received range={range} slots={slots} before={before?.sum} />
            <BarList title="By kind" format={bytes} items={top(slots, (g) => trackName(g.dimensions.trackType), (g) => g.sum.egressBytes)} empty="Nothing was sent." />
            <BarList title="Connections with the most data" format={bytes} items={top(sessions, (g) => g.dimensions.sessionId || 'Unknown', (g) => g.sum.egressBytes)} empty="Nothing was sent." />
          </div>
          <Remarks>{pointNote(range)} Figures are estimates from samples.</Remarks>
        </div>
      )}
    </Async>
  );
}
const Nothing = ({ children }: { children: React.ReactNode }) => <Card><Empty title="Nothing was sent in this period">{children}</Empty></Card>;

type Counted<K extends string> = { sum: Traffic; dimensions: Record<K, string> };
interface TurnAnswer {
  slots: Counted<'slot'>[]; before: { sum: Traffic }[]; open: { avg: { value: number }; dimensions: { slot: string } }[];
  cities: Counted<'datacenterCity' | 'datacenterCountry'>[]; users: Counted<'username'>[]; own: Counted<'customIdentifier'>[];
}
async function loadTurn(account: string, id: string, at: RangeId) {
  const range = rangeOf(at), { since, until, before, field } = range, compare = compares(range), only = 'keyId: $id, datetime_geq: $since, datetime_leq: $until', step = at === '1h' ? 'FiveMinutes' : 'Hour';
  const list = (limit: number, dimensions: string, more = '') => `${TURN}(limit: ${limit}, filter: { ${only}${more} }, orderBy: [sum_egressBytes_DESC]) { sum { egressBytes ingressBytes } dimensions { ${dimensions} } }`;
  const data = await figures<TurnAnswer>(account, `query TurnKey($account: string!, $id: string!, $since: Time!, $until: Time!${compare ? ', $before: Time!' : ''}) {
    viewer { accounts(filter: { accountTag: $account }) {
      slots: ${TURN}(limit: 10000, filter: { ${only} }) { sum { egressBytes ingressBytes } dimensions { slot: ${field} } }
      ${compare ? `before: ${TURN}(limit: 1, filter: { keyId: $id, datetime_geq: $before, datetime_lt: $since }) { sum { egressBytes ingressBytes } }` : ''}
      open: ${TURN}(limit: 10000, filter: { ${only} }) { avg { value: concurrentConnections${step} } dimensions { slot: datetime${step} } }
      cities: ${list(20, 'datacenterCity datacenterCountry')}
      users: ${list(10, 'username')}
      own: ${list(10, 'customIdentifier', ', customIdentifier_neq: ""')}
    } }
  }`, { id, since, until, ...(compare && { before }) });
  return { range, slots: [], before: [], open: [], cities: [], users: [], own: [], ...data } as TurnAnswer & { range: Range };
}
function TurnFigures({ id, range: at }: { id: string; range: RangeId }) {
  const account = useAccount(), query = useApi(['realtime-turn', account.id, id, at], () => loadTurn(account.id, id, at), { keep: true });
  return (
    <Async query={query} bare needs={ANALYTICS} rows={8}>
      {({ range, slots, before: [before], open, cities, users, own }) => {
        if (!slots.length) return <Nothing>TURN is only used when two people cannot reach each other directly, so small numbers are normal. <Web to="https://developers.cloudflare.com/realtime/turn/">How to use it</Web></Nothing>;
        const at = course(range, open, (g) => g.dimensions.slot, (g) => g.avg.value, 'max'), most = Math.max(0, ...at.map((n) => n ?? 0)), sent = (g: { sum: Traffic }) => g.sum.egressBytes;
        return (
          <div className="stack">
            <Trends>
              <Sent range={range} slots={slots} before={before?.sum} />
              <Received range={range} slots={slots} before={before?.sum} />
              <Trend title="Connections at the same time" icon={Users} value={num(most)} note={`Most in ${range.id === '1h' ? '5 minutes' : 'an hour'}, on average`} points={pointNames(range)} lines={[{ name: 'Connections', values: at }]} />
            </Trends>
            <div className="md-half">
              <BarList title="Data centers" format={bytes} items={top(cities, (g) => [g.dimensions.datacenterCity, g.dimensions.datacenterCountry && country(g.dimensions.datacenterCountry)].filter(Boolean).join(', ') || 'Unknown', sent)} empty="No data center is known." />
              {own.length > 0 && <BarList title="Your own identifiers" format={bytes} items={top(own, (g) => g.dimensions.customIdentifier, sent)} empty="" />}
              <BarList title="User names of the credentials" format={bytes} items={top(users, (g) => g.dimensions.username || 'Unknown', sent)} empty="No user name is known." />
            </div>
            <Remarks>{pointNote(range)} Figures are estimates from samples.</Remarks>
          </div>
        );
      }}
    </Async>
  );
}

const APP: Kind = { list: 'realtime', back: 'Realtime apps', path: 'sfu_apps', noun: 'app', code: 'App ID', gone: 'Running calls end, and nobody can start a new one with this app. This cannot be taken back.', figures: AppFigures };
const TURN_KEY: Kind = { list: 'turn', back: 'TURN keys', path: 'turn_keys', noun: 'TURN key', code: 'Key ID', gone: 'Your apps can no longer make credentials with it, so people behind strict firewalls cannot join. This cannot be taken back.', figures: TurnFigures };
export const RealtimeAppPage = (props: ItemProps) => <ItemPage {...props} kind={APP} />;
export const TurnKeyPage = (props: ItemProps) => <ItemPage {...props} kind={TURN_KEY} />;
