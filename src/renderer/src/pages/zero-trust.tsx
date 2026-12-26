import { CircleAlert, ChevronRight, DoorOpen, Globe, Network, Search, TriangleAlert } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { SECTIONS } from '../data/resources';
import { letIn, personName, personOf, refused, seated, sum } from '../lib/access-figures';
import { rulesOf, sourcesOf, type Policy } from '../lib/access-rules';
import { useAccount } from '../lib/account';
import { useApi } from '../lib/api';
import { ANALYTICS, delta } from '../lib/data-metrics';
import { dash, num } from '../lib/format';
import { course, pct, pointNames, pointNote, rangeOf, share, top, type RangeId } from '../lib/ranges';
import { go } from '../lib/route';
import { dnsBlocked, loadTraffic, todos, webBlocked } from '../lib/zero-trust';
import { BarList } from '../ui/chart';
import { Figures, RangePicker, Tile, useRange } from '../ui/figures';
import { Async, Card, Page } from '../ui/kit';
import { useResource } from '../ui/resource';
import { Trend, Trends } from '../ui/trend';
import { RANGES, useSignIns } from './access-figures';
import { LISTS, useNames } from './access-parts';
import { GATES } from './extras';
import { Remarks } from './stores';

const Gate = GATES.access;
const RULES = SECTIONS.gateway.find((d) => d.id === 'rules')!;

/** The first page of Zero Trust: who came in, what was kept out, and what needs a look. */
export function ZeroTrust() {
  const [chosen, setRange] = useRange('zero-trust', '7d'), range: RangeId = RANGES.includes(chosen) ? chosen : '7d';
  return (
    <Page title="Overview" name="Zero Trust overview" actions={<RangePicker value={range} onChange={setRange} options={RANGES} />}>
      <Gate><div className="stack"><Look /><Counts range={range} /><SignIns range={range} /><Traffic range={range} /><Lists range={range} /><Remarks>{pointNote(rangeOf(range))} The figures are estimates from samples.</Remarks></div></Gate>
    </Page>
  );
}

const Open = ({ label, to }: { label: string; to: string[] }) => <button type="button" className="link small" aria-label={label} onClick={() => go(...to)}>Details</button>;
const FIRST = 5;

/** What somebody should look at. Nothing is shown while nothing is wrong. */
function Look() {
  const { data, error } = useResource(LISTS.apps).query, apps = data?.rows ?? (error ? null : undefined), tokens = useResource(LISTS.tokens).query.data?.rows, people = useResource(LISTS.users).query.data?.rows, [all, setAll] = useState(false);
  const needed = sourcesOf(rulesOf((apps ?? []).flatMap((a) => (a.policies ?? []) as Policy[]))), names = useNames(needed);
  // Without the names, nobody can say who gets in.
  if (apps === undefined || needed.some((s) => names[s] === undefined)) return null;
  const list = todos({ apps, names, tokens, people });
  if (!list.length) return null;
  return (
    <Card title={<><h2>Worth a look</h2><span className="count">{list.length}</span></>}>
      <div className="ac-look">
        {(all ? list : list.slice(0, FIRST)).map((t) => <button key={t.title} type="button" className={t.level} onClick={() => go(...t.to)}>{t.level === 'bad' ? <CircleAlert size={18} /> : <TriangleAlert size={18} />}<span><b>{t.title}</b><p>{t.text}</p></span><ChevronRight size={16} /></button>)}
        {list.length > FIRST && !all && <button type="button" onClick={() => setAll(true)}><span /><span>Show {num(list.length - FIRST)} more</span><span /></button>}
      </div>
    </Card>
  );
}

function Counts({ range }: { range: RangeId }) {
  const people = useResource(LISTS.users).query, apps = useResource(LISTS.apps).query, policies = useResource(LISTS.policies).query, rules = useResource(RULES).query, traffic = useTraffic(range).data;
  const devices = traffic?.devices[0]?.uniq.deviceIdsExact, count = (q: typeof apps) => (q.data ? `${num(q.data.rows.length)}${q.data.more ? '+' : ''}` : dash);
  const tile = (label: string, value: ReactNode, about: string, to: string[]) => <Tile label={label} value={value} note={<button type="button" className="link" onClick={() => go(...to)}>{about}</button>} />;
  return (
    <div className="tiles">
      {tile('Seats in use', people.data ? `${num(seated(people.data.rows).length)}${people.data.more ? '+' : ''}` : dash, 'People and seats', ['access', 'users'])}
      {tile('Applications', count(apps), 'In Access', ['access', 'apps'])}
      {tile('Access policies', count(policies), 'Who may get in', ['access', 'policies'])}
      {tile('Gateway policies', count(rules), 'What people may reach', ['gateway', 'rules'])}
      {tile('Devices', devices === undefined ? dash : num(devices), 'Active in this period', ['devices', 'devices'])}
    </div>
  );
}

function SignIns({ range: at }: { range: RangeId }) {
  return (
    <Async query={useSignIns(at)} bare needs={ANALYTICS} rows={4}>
      {({ range, slots, before }) => {
        const good = letIn(slots), bad = refused(slots), all = sum(slots), slotOf = (g: (typeof slots)[number]) => g.dimensions.slot, count = (g: { count: number }) => g.count;
        return <Trends><Trend wide title="Sign-ins to your applications" icon={DoorOpen} value={num(all)} delta={delta(range, all, before.length ? sum(before) : undefined)} note={all ? `${num(sum(bad))} refused, ${pct(share(sum(bad), all))} of all attempts` : 'Nobody tried to open an application in this period'} bars points={pointNames(range)} lines={[{ name: 'Let in', values: course(range, good, slotOf, count, 'sum') }, { name: 'Refused', values: course(range, bad, slotOf, count, 'sum'), color: 'var(--bad)' }]} actions={<Open label="Details about sign-ins" to={['access', 'analytics']} />} /></Trends>;
      }}
    </Async>
  );
}

function useTraffic(range: RangeId) { const account = useAccount(); return useApi(['zero-trust-traffic', account.id, range], () => loadTraffic(account.id, rangeOf(range)), { keep: true }); }
function Traffic({ range: at }: { range: RangeId }) {
  return (
    <Figures query={useTraffic(at)} what="what Gateway saw">
      {({ range, dns, web, network }) => {
        if (!dns.length && !web.length && !network.length) return <Card title="Gateway" pad><p className="muted">Gateway saw no traffic in this period. It filters what your people reach on the internet, once their devices or networks send it through Cloudflare. <button type="button" className="link" onClick={() => go('gateway')}>Open Gateway</button></p></Card>;
        const points = pointNames(range), count = (g: { count: number }) => g.count, slotOf = (g: { dimensions: { slot: string } }) => g.dimensions.slot;
        const one = <G extends { count: number; dimensions: { slot: string } }>(kind: 'dns' | 'http' | 'l4', title: string, icon: typeof Globe, groups: G[], blocked: (g: G) => boolean) => {
          const bad = groups.filter(blocked), good = groups.filter((g) => !blocked(g)), all = sum(groups);
          return <Trend key={title} title={title} icon={icon} value={all ? num(all) : dash} note={all ? `${num(sum(bad))} blocked, ${pct(share(sum(bad), all))}` : 'Nothing in this period'} bars points={points} lines={[{ name: 'Allowed', values: course(range, good, slotOf, count, 'sum') }, { name: 'Blocked', values: course(range, bad, slotOf, count, 'sum'), color: 'var(--bad)' }]} actions={<Open label={`Details about ${title}`} to={['gateway', 'overview', kind]} />} />;
        };
        return <Trends>{one('dns', 'DNS queries', Search, dns, dnsBlocked)}{one('http', 'Web requests', Globe, web, webBlocked)}{one('l4', 'Network connections', Network, network, webBlocked)}</Trends>;
      }}
    </Figures>
  );
}

function Lists({ range }: { range: RangeId }) {
  const { data } = useSignIns(range), apps = useResource(LISTS.apps).query.data?.rows, people = useResource(LISTS.users).query.data?.rows;
  if (!data || !sum(data.slots)) return null;
  const count = (g: { count: number }) => g.count;
  return (
    <div className="ac-half">
      <BarList title="Applications that are opened most" items={top(letIn(data.apps ?? []), (g) => String(apps?.find((a) => a.id === g.dimensions.appId || a.aud === g.dimensions.appId)?.name ?? (g.dimensions.appId || 'Not known')), count, (g) => g.dimensions.appId)} empty="Nobody was let in." onPick={({ id }) => id && go('access', 'apps', id)} pickLabel="Open" />
      <BarList title="Refused most often" items={top(refused(data.people), (g) => { const p = personOf(people, g.dimensions.userUuid); return p ? personName(p) : g.dimensions.userUuid || 'Not known'; }, count, (g) => g.dimensions.userUuid)} empty="Nobody was refused." onPick={people && (({ id }) => { const p = id ? personOf(people, id) : undefined; if (p) go('access', 'users', p.id, 'sign-ins'); })} pickLabel="Open" />
    </div>
  );
}
