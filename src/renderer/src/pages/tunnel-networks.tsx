import { ArrowDownUp, Route, SearchX, Users } from 'lucide-react';
import { useMemo, useState } from 'react';
import { SECTIONS } from '../data/resources';
import { useAccount } from '../lib/account';
import { call, enc, explain, get, useAction, useApi, type CfError } from '../lib/api';
import { ANALYTICS, ms } from '../lib/data-metrics';
import { bytes, num } from '../lib/format';
import { course, pointNames, pointNote, rangeOf, top, total, type RangeId } from '../lib/ranges';
import { go } from '../lib/route';
import { lookFor, placeOf, routesOf, type HostRoute, type NetworkRoute } from '../lib/routes';
import { endName, isTrouble, loadSessions, portName } from '../lib/tunnel-figures';
import { BarList } from '../ui/chart';
import { Figures, RangePicker, useRange } from '../ui/figures';
import { ask, Async, Button, Card, Empty, FormError, Switch } from '../ui/kit';
import { ResourceCard, useResource } from '../ui/resource';
import { Trend, Trends } from '../ui/trend';
import { Setting } from './media-parts';
import { Remarks } from './stores';
import './access.css';
import './security.css';

const NEEDS = 'Cloudflare Tunnel', SETTINGS = 'Zero Trust';
const [ROUTES, NAMES] = ['routes', 'hostname-routes'].map((id) => SECTIONS.networks.find((r) => r.id === id)!);
const NETWORKS = SECTIONS.networks.find((r) => r.id === 'virtual-networks')!;

/* ---------- Networks of one tunnel or Mesh node ---------- */

/** The same lists as under Private networks, but only what belongs here, and new ones lead here. */
export function OwnRoutes({ id, node }: { id: string; node?: boolean }) {
  const account = useAccount();
  const [networks, names] = useMemo(() => [
    routesOf(ROUTES, id, node ? { add: 'Add network', title: 'Networks behind it', noun: 'network', about: 'Only the server itself is reachable. Add a network to reach other computers through it.', remove: { warning: 'Devices no longer reach the computers in this network through this node.' } }
      : { add: 'Add network', title: 'Private networks', noun: 'network', about: 'Add a network that this computer can reach, such as 192.168.1.0/24. Devices with the Cloudflare client then reach it too.', remove: { warning: 'Devices no longer reach the computers in this network through this tunnel.' } }),
    routesOf(NAMES, id, { add: 'Add hostname', title: 'Private hostnames', noun: 'hostname', about: `Add the name of an app that only your people may open, such as wiki.internal.example.com. The ${node ? 'server of this node' : 'computer that runs the tunnel'} looks up its address.`, remove: { warning: `Devices can no longer open this name through this ${node ? 'node' : 'tunnel'}.` } }),
  ], [id, node]);
  // The lists of all tunnels are other ones, and show the same.
  const refresh = [['resource', `/accounts/${account.id}/${ROUTES.path}`], ['resource', `/accounts/${account.id}/${NAMES.path}`]];
  return <><ResourceCard def={networks} refresh={refresh} /><ResourceCard def={names} refresh={refresh} /></>;
}

/** Whether a tunnel serves private networks at all, so that nobody sees empty figures. */
export function useHasRoutes(id: string) {
  const [networks, names] = [ROUTES, NAMES].map((def) => useResource({ ...def, query: { ...def.query, tunnel_id: id } }).query);
  return networks.data || names.data ? !!(networks.data?.rows.length || names.data?.rows.length) : undefined;
}

export function TunnelNetworks({ id }: { id: string }) {
  const [range, setRange] = useRange('tunnel');
  return (
    <div className="stack">
      <OwnRoutes id={id} />
      <div className="row wrap between"><h2>Who uses it</h2><RangePicker value={range} onChange={setRange} /></div>
      <SessionFigures id={id} range={range} />
    </div>
  );
}

export const sessionsKey = (account: string, id: string, range: RangeId) => ['tunnel-sessions', account, id, range];

function SessionFigures({ id, range: at }: { id: string; range: RangeId }) {
  const account = useAccount(), query = useApi(sessionsKey(account.id, id, at), () => loadSessions(account.id, id, rangeOf(at)), { keep: true });
  return (
    <Async query={query} bare needs={ANALYTICS} rows={6}>
      {({ range, slots, total: [all], ports, ends }) => {
        if (!all?.sum.sessions) return <Card><Empty title="Nobody used it in this period">Connections of devices to private networks and hostnames are counted here. Requests to public hostnames are on the Overview.</Empty></Card>;
        const points = pointNames(range), of = (value: (s: (typeof slots)[number]['sum']) => number) => course(range, slots, (g) => g.dimensions.slot, (g) => value(g.sum), 'sum');
        const bad = ends.filter((g) => isTrouble(g.dimensions.reason)).reduce((n, g) => n + g.sum.sessions, 0), down = of((s) => s.bytesDownload), up = of((s) => s.bytesUpload);
        return (
          <div className="stack">
            <Trends>
              <Trend title="Connections" icon={Route} value={num(all.sum.sessions)} note={bad ? `${num(bad)} ended with a problem` : 'None ended with a problem'} bars points={points} lines={[{ name: 'Connections', values: of((s) => s.sessions) }]} />
              <Trend title="Data" icon={ArrowDownUp} value={bytes(total(down) + total(up))} note={`${bytes(total(down))} to devices, ${bytes(total(up))} from them`} format={bytes} bars points={points} lines={[{ name: 'To devices', values: down }, { name: 'From devices', values: up }]} />
              <section className="card trend-card">
                <header><span className="chip-icon"><Users size={14} /></span><h2>People and devices</h2></header>
                <div className="trend-figure"><b>{num(all.uniq.users)}</b></div>
                <div className="trend-note">{all.uniq.users === 1 ? 'person' : 'people'} on {num(all.uniq.devices)} {all.uniq.devices === 1 ? 'device' : 'devices'}</div>
                <p className="muted small" style={{ marginTop: 'auto' }}>{all.avg?.tcpHandshakeMs ? `A connection opened in ${ms(all.avg.tcpHandshakeMs)} on average.` : 'Traffic without a signed-in person is not in this number.'}</p>
              </section>
            </Trends>
            <div className="ac-half">
              <BarList title="What they reached" items={top(ports, (g) => portName(g.dimensions.port, g.dimensions.protocol), (g) => g.sum.sessions)} empty="No port is known." />
              <BarList title="Why connections ended" items={top(ends, (g) => endName(g.dimensions.reason), (g) => g.sum.sessions)} empty="No connection has ended yet." />
            </div>
            <Remarks>{pointNote(range)} Only traffic that Gateway sees is counted. Which person reached what is in the network log of Gateway.</Remarks>
          </div>
        );
      }}
    </Async>
  );
}

/* ---------- Which tunnel serves an address ---------- */

type Answer = { text: string; found: true; by: string; rule: string; to?: string[]; more?: string } | { text: string; found: false };

/** Most trouble with private networks is an address that no route covers, or another route than people think. */
export function RouteFinder() {
  const account = useAccount(), networks = useResource(NETWORKS).query.data?.rows ?? [];
  const [text, setText] = useState(''), [network, setNetwork] = useState(''), [asked, setAsked] = useState<{ look: { ip: string } | { host: string }; network: string } | null>(null), [problem, setProblem] = useState<string | null>(null), [attempt, setAttempt] = useState(0);
  const query = useApi<Answer>(['route-for', account.id, asked], async () => {
    const { look, network } = asked!, name = 'ip' in look ? look.ip : look.host;
    try {
      if ('ip' in look) {
        // Without a virtual network, Cloudflare looks in the default one.
        const route = await get<NetworkRoute | null>(`/accounts/${account.id}/teamnet/routes/ip/${enc(look.ip)}`, network ? { virtual_network_id: network } : undefined);
        return route?.network ? { text: name, found: true, by: route.tunnel_name || route.tunnel_id || 'a tunnel without a name', rule: `the network ${route.network}${route.virtual_network_name ? ` in the virtual network ${route.virtual_network_name}` : ''}`, to: placeOf(route) } : { text: name, found: false };
      }
      const { effective_route: route, covering_routes: all } = (await get<{ effective_route?: HostRoute | null; covering_routes?: HostRoute[] | null } | null>(`/accounts/${account.id}/zerotrust/routes/hostname/resolve/${enc(look.host)}`)) ?? {};
      const others = (all ?? []).filter((r) => r.id !== route?.id);
      return route?.hostname ? { text: name, found: true, by: route.tunnel_name || route.tunnel_id || 'a tunnel without a name', rule: `the hostname route ${route.hostname}${route.match_type === 'exact' ? '' : ' and its subdomains'}`, to: placeOf(route), more: others.length ? `${others.map((r) => r.hostname).join(', ')} would fit too, but ${route.hostname} is more exact.` : undefined } : { text: name, found: false };
    } catch (e) {
      if ((e as CfError).status === 404) return { text: name, found: false };
      throw e;
    }
  }, { enabled: !!asked });
  const submit = () => {
    const look = lookFor(text);
    setAttempt(attempt + 1);
    if ('problem' in look) return setProblem(look.problem);
    setProblem(null);
    setAsked({ look, network: 'ip' in look ? network : '' });
  };
  const answer = query.data;
  return (
    <Card title="Which tunnel leads there?" pad>
      <form className="stack tight" onSubmit={(e) => { e.preventDefault(); submit(); }}>
        <div className="tn-find">
          <input aria-label="Address or name" value={text} placeholder="10.0.0.5 or wiki.internal.example.com" spellCheck={false} autoComplete="off" onChange={(e) => setText(e.target.value)} />
          {networks.length > 1 ? <select aria-label="Virtual network" value={network} onChange={(e) => setNetwork(e.target.value)}><option value="">In the default network</option>{networks.filter((n) => !n.is_default_network).map((n) => <option key={n.id} value={n.id}>In {n.name}</option>)}</select> : <span />}
          <Button type="submit" busy={query.isFetching}>Find</Button>
        </div>
        <FormError error={problem} attempt={attempt} />
        {asked && query.error && !query.isFetching && <FormError error={explain(query.error, NEEDS)} />}
        {asked && answer && !query.isFetching && (
          <div className="tn-answer" role="status" data-found={answer.found || undefined}>
            {answer.found ? <Route size={18} /> : <SearchX size={18} />}
            <div>{answer.found ? <><b className="mono">{answer.text}</b> goes through {answer.to ? <button type="button" className="link" onClick={() => go(...answer.to!)}>{answer.by}</button> : answer.by}, because of {answer.rule}.{answer.more && <p className="small muted">{answer.more}</p>}</> : <><b className="mono">{answer.text}</b> is behind no tunnel. Devices look for it on the internet or in their own network. Add a route that contains it.</>}</div>
          </div>
        )}
      </form>
    </Card>
  );
}

/* ---------- Settings of all private networks ---------- */

interface Connectivity { icmp_proxy_enabled?: boolean; offramp_warp_enabled?: boolean }
const CHOICES: { key: keyof Connectivity; title: string; on: string; off: string; ask: (on: boolean) => { title: string; body: string } }[] = [
  {
    key: 'icmp_proxy_enabled', title: 'Ping and traceroute', on: 'Devices can use them for computers behind your tunnels, which helps to find problems.', off: 'Devices get no answer to a ping from computers behind your tunnels, although they may reach them.',
    ask: (on) => ({ title: on ? 'Let ping and traceroute through?' : 'Stop ping and traceroute?', body: on ? 'Devices can then see which computers in your private networks answer. Network policies of Gateway still count.' : 'Computers behind your tunnels no longer answer a ping. Everything else goes on, but tests that use ping fail.' }),
  },
  {
    key: 'offramp_warp_enabled', title: 'Devices reach each other', on: 'Devices with the client, and Mesh nodes, reach each other by their addresses in your network.', off: 'Devices reach only what is behind tunnels. Mesh nodes and connections between devices do not work.',
    ask: (on) => ({ title: on ? 'Let devices reach each other?' : 'Stop devices from reaching each other?', body: on ? 'Every enrolled device can then open connections to every other one, unless a network policy of Gateway blocks it. Look at your policies first.' : 'Mesh nodes and all connections between devices stop at once, such as remote help or files on another computer.' }),
  },
];

export function NetworkSettings() {
  const account = useAccount(), path = `/accounts/${account.id}/zerotrust/connectivity_settings`, key = ['connectivity', account.id];
  const query = useApi(key, async () => (await get<Connectivity | null>(path)) ?? {});
  const save = useAction((change: Connectivity) => call({ method: 'PATCH', path, body: change }), { success: 'Changes saved', refresh: [key], needs: SETTINGS });
  return (
    <Card title="For all private networks">
      <Async query={query} rows={3} needs={SETTINGS}>
        {(now) => <div>{CHOICES.map((c) => {
          const on = !!now[c.key];
          return <Setting key={c.key} title={c.title} action={<Switch label={c.title} checked={on} disabled={save.isPending} onChange={async (next) => { const q = c.ask(next); if (await ask({ ...q, action: next ? 'Turn on' : 'Turn off', safe: next && c.key === 'icmp_proxy_enabled' })) save.mutate({ [c.key]: next }); }} />}>{on ? c.on : c.off}</Setting>;
        })}</div>}
      </Async>
    </Card>
  );
}

/** Only a line on the overview of a tunnel. The rest is on the tab for private networks. */
export function PrivateTrend({ id, range: at }: { id: string; range: RangeId }) {
  const account = useAccount(), query = useApi(sessionsKey(account.id, id, at), () => loadSessions(account.id, id, rangeOf(at)), { keep: true });
  return (
    <Figures query={query} what="the traffic to private networks">
      {({ range, slots, total: [all] }) => <Trend title="Private connections" icon={Route} value={num(all?.sum.sessions ?? 0)} note={all?.sum.sessions ? `${bytes(all.sum.bytesDownload + all.sum.bytesUpload)} for ${num(all.uniq.users)} ${all.uniq.users === 1 ? 'person' : 'people'}` : 'Nobody used them in this period'} bars points={pointNames(range)} lines={[{ name: 'Connections', values: course(range, slots, (g) => g.dimensions.slot, (g) => g.sum.sessions, 'sum') }]} />}
    </Figures>
  );
}
