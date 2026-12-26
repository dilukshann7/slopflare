import { Globe, Network, Search } from 'lucide-react';
import { useAccount } from '../lib/account';
import { useApi } from '../lib/api';
import { ANALYTICS, delta } from '../lib/data-metrics';
import { bytes, country, dash, num } from '../lib/format';
import { course, pct, pointNames, pointNote, rangeOf, share, top, type Range, type RangeId } from '../lib/ranges';
import { go } from '../lib/route';
import { permissionName } from '../lib/token';
import { dnsBlocked, loadTraffic, webBlocked } from '../lib/zero-trust';
import { gatewayTodos, type Certificate, type LogKind } from '../lib/zt-gateway';
import { isHidden, loadDetails, loadExtra, wasBlocked, type FigureKind } from '../lib/zt-figures';
import { LOG_KINDS } from '../lib/zt-logs';
import type { Policy } from '../lib/zt-policy';
import { BarList } from '../ui/chart';
import { RangePicker, useRange } from '../ui/figures';
import { Async, Button, Card, Empty, Segmented } from '../ui/kit';
import { useResource } from '../ui/resource';
import { Trend, Trends } from '../ui/trend';
import { RANGES } from './access-figures';
import { Remarks } from './stores';
import { CERTIFICATES, Look, PII, RULES, useCategories, useConfig, useDeviceSettings, useLogging, useStopped } from './zt-gateway-parts';
import { openLog } from './zt-gateway-logs';

/** The first part of Gateway: how much it saw, what it blocked, and what needs a look. */
export function GatewayOverview({ id }: { id?: string }) {
  const [chosen, setRange] = useRange('gateway', '7d'), range: RangeId = RANGES.includes(chosen) ? chosen : '7d', kind = LOG_KINDS.find(([k]) => k === id)?.[0];
  return <div className="stack"><Hints /><div className="row wrap between"><h2>What Gateway saw</h2><RangePicker value={range} onChange={setRange} options={RANGES} /></div><Seen range={range} kind={kind} /></div>;
}

function Hints() {
  const policies = useResource(RULES).query.data?.rows as Policy[] | undefined, certificates = useResource(CERTIFICATES).query.data?.rows as Certificate[] | undefined, config = useConfig(), logging = useLogging(), device = useDeviceSettings(), stopped = useStopped();
  // One after the other would push the figures down again and again.
  if ([config, logging, device].some((q) => q.isLoading) || !policies) return null;
  return <Look list={gatewayTodos({ policies, certificates, config: config.data, logging: logging.data, device: device.data, stopped: !!stopped.data?.disconnect })} />;
}

const count = (g: { count: number }) => g.count, sum = (list: { count: number }[]) => list.reduce((n, g) => n + g.count, 0);
type Group = { count: number; dimensions: { slot: string; action?: string; resolverDecision?: number } };

function Seen({ range: at, kind: asked }: { range: RangeId; kind?: LogKind }) {
  const account = useAccount(), query = useApi(['zero-trust-traffic', account.id, at], () => loadTraffic(account.id, rangeOf(at)), { keep: true });
  return (
    <Async query={query} bare needs={ANALYTICS} rows={8}>
      {(data) => {
        const all: [LogKind, string, typeof Globe, Group[], (g: never) => boolean][] = [['dns', 'DNS lookups', Search, data.dns, dnsBlocked], ['http', 'Web requests', Globe, data.web, webBlocked], ['l4', 'Network connections', Network, data.network, webBlocked]];
        if (!all.some(([, , , groups]) => groups.length)) return <Card><Empty title="Gateway saw nothing in this period" action={<div className="row wrap" style={{ justifyContent: 'center' }}><Button onClick={() => go('gateway', 'locations')}>Set up an office</Button><Button onClick={() => go('devices')}>Set up devices</Button></div>}>Traffic comes here in two ways: a router or a browser asks Gateway for DNS, or a device runs the Cloudflare client. Choose one of them to begin.</Empty></Card>;
        const kind = asked ?? all.find(([, , , groups]) => groups.length)![0];
        return (
          <div className="stack">
            <Trends>{all.map(([k, title, icon, groups, blocked]) => <Counted key={k} title={title} icon={icon} range={data.range} groups={groups} blocked={blocked} />)}</Trends>
            <div className="row wrap between"><h2>What stands out</h2><Segmented label="Kind of traffic" value={kind} onChange={(k) => go('gateway', 'overview', k)} options={LOG_KINDS} /></div>
            <Details key={kind} range={at} kind={kind} />
            <Remarks>{pointNote(data.range)} The figures are estimates from samples. A click on a bar shows the single entries in the log.</Remarks>
          </div>
        );
      }}
    </Async>
  );
}

function Counted({ title, icon, range, groups, blocked }: { title: string; icon: typeof Globe; range: Range; groups: Group[]; blocked: (g: never) => boolean }) {
  const bad = groups.filter((g) => blocked(g as never)), good = groups.filter((g) => !blocked(g as never)), all = sum(groups), slot = (g: Group) => g.dimensions.slot;
  return <Trend title={title} icon={icon} value={all ? num(all) : dash} note={all ? `${num(sum(bad))} blocked, ${pct(share(sum(bad), all))}` : 'Nothing in this period'} bars points={pointNames(range)} lines={[{ name: 'Allowed', values: course(range, good, slot, count, 'sum') }, { name: 'Blocked', values: course(range, bad, slot, count, 'sum'), color: 'var(--bad)' }]} />;
}

function Details({ range: at, kind }: { range: RangeId; kind: FigureKind }) {
  const account = useAccount(), query = useApi(['gateway-details', account.id, kind, at], () => loadDetails(account.id, rangeOf(at), kind), { keep: true });
  const extra = useApi(['gateway-extra', account.id, kind, at], () => loadExtra(account.id, rangeOf(at), kind), { keep: true, enabled: kind !== 'l4' }).data;
  const rules = useResource(RULES).query.data?.rows as Policy[] | undefined, categories = useCategories(kind === 'dns').data, names = new Map((categories ?? []).flatMap((c) => [c, ...(c.subcategories ?? [])]).map((c) => [c.id, c.name]));
  const looked = (field: string, value?: string) => value && openLog(kind, [{ field, op: 'is', value }, ...(field === 'policy' ? [] : [{ field: 'result', op: 'is' as const, value: kind === 'dns' ? 'blocked' : 'block' }])], at);
  return (
    <Async query={query} bare needs={ANALYTICS} rows={6}>
      {({ range, now: groups, before, blocked, policies, places, people, kinds }) => {
        const old = sum(before), stopped = before.filter((g) => wasBlocked(g.dimensions)), now = groups.filter((g) => wasBlocked(g.dimensions)), who = people?.map((g) => ({ label: g.dimensions.email, value: g.count })) ?? extra?.people?.map((g) => ({ label: g.dimensions.email, value: g.sum.queries })), hidden = who?.some((w) => isHidden(w.label));
        const files = extra?.files?.[0]?.sum, persons = (who ?? []).filter((w) => w.label && !isHidden(w.label) && !/^non_identity@/.test(w.label));
        const change = old ? delta(range, sum(now), sum(stopped)) : null;
        return (
          <div className="stack">
            <p className="muted">Gateway blocked {num(sum(now))} {{ dns: 'DNS lookups', http: 'web requests', l4: 'connections' }[kind]}{change ? `, ${change} compared with the ${range.label} before` : ''}. {files && `Gateway looked into ${num(files.filesScanned)} files and found ${files.avBlockedFiles ? `a virus in ${num(files.avBlockedFiles)}` : 'no virus'}. ${files.isolatedRequests ? `${num(files.isolatedRequests)} requests opened in an isolated browser.` : ''}`}</p>
            <div className="ac-half">
              <BarList title={{ dns: 'Domains that were blocked', http: 'Websites that were blocked', l4: 'Servers that were blocked' }[kind]} items={top(blocked, (g) => (kind === 'l4' ? `${g.dimensions.name}, port ${g.dimensions.port}` : String(g.dimensions.name)), count, (g) => String(g.dimensions.name))} empty="Nothing was blocked." onPick={({ id }) => looked(kind === 'l4' ? 'to' : 'domain', id)} pickLabel="Show in the log" />
              <BarList title="Policies that decide most" items={top(policies, (g) => rules?.find((p) => p.id === g.dimensions.id)?.name ?? (g.dimensions.name || (rules ? 'A policy that is gone' : 'A policy')), count, (g) => g.dimensions.id)} empty="No policy fitted. Everything was allowed." onPick={({ id }) => id && go('gateway', 'rules', id)} pickLabel="Open" />
              {who && <BarList title="People who were blocked most" items={persons.map((w) => ({ ...w, id: w.label }))} empty={hidden ? `The names are hidden. Add the permission “${permissionName(PII)}” to your API token to see them.` : 'Nobody who was signed in was blocked.'} onPick={({ label }) => looked('person', label)} pickLabel="Show in the log" />}
              {kinds && <BarList title={kind === 'dns' ? 'Kinds that were blocked' : 'Protocols'} items={top(kinds, (g) => (kind === 'dns' ? names.get(Number(g.dimensions.kind)) ?? `Kind ${g.dimensions.kind}` : String(g.dimensions.kind).toUpperCase() || 'Not known'), count)} empty={kind === 'dns' ? 'Nothing was blocked for its kind.' : 'No protocol is known.'} />}
              {extra?.hosts && <BarList title="Most data" items={top(extra.hosts, (g) => g.dimensions.httpHost, (g) => g.sum.bodyBytesRcvd + g.sum.bodyBytesSent)} format={bytes} empty="No data was sent or received." />}
              <BarList title={kind === 'l4' ? 'Countries of the servers' : 'Countries that it came from'} items={top(places, (g) => country(g.dimensions.country), count)} empty="No country is known." />
            </div>
          </div>
        );
      }}
    </Async>
  );
}
