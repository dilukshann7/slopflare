import { DoorOpen, ShieldX, Users } from 'lucide-react';
import type { ReactNode } from 'react';
import { crowdOf, letIn, loadSignIns, MOST, personName, personOf, refused, sum } from '../lib/access-figures';
import { LOGIN_NAMES } from '../lib/access-rules';
import { useAccount } from '../lib/account';
import { useApi } from '../lib/api';
import { ANALYTICS, delta, deltaNote } from '../lib/data-metrics';
import { country, num } from '../lib/format';
import { course, pct, pointNames, pointNote, rangeOf, share, top, type RangeId } from '../lib/ranges';
import { go } from '../lib/route';
import { BarList } from '../ui/chart';
import { RangePicker, useRange } from '../ui/figures';
import { Async, Card, Empty } from '../ui/kit';
import { useResource } from '../ui/resource';
import { Trend, Trends } from '../ui/trend';
import { LISTS } from './access-parts';
import { Remarks } from './stores';

export const RANGES: RangeId[] = ['24h', '7d', '30d'];
/** One answer for the figures, and for whoever else needs them. */
export const useSignIns = (range: RangeId, app?: string, enabled = true) => { const account = useAccount(); return useApi(['access-figures', account.id, app ?? null, range], () => loadSignIns(account.id, rangeOf(range), app), { keep: true, enabled }); };

/** How often people signed in, who, from where and how: of one application or of all. */
export function SignInFigures({ range: at, app, empty }: { range: RangeId; app?: string; empty?: ReactNode }) {
  const query = useSignIns(at, app), people = useResource(LISTS.users).query.data?.rows, apps = useResource(LISTS.apps, undefined, !app).query.data?.rows;
  return (
    <Async query={query} bare needs={ANALYTICS} rows={8}>
      {({ range, slots, before, crowd, people: users, apps: byApp = [], places, ways }) => {
        const all = sum(slots);
        if (!all && !before.length) return <Card><Empty title="Nobody signed in in this period">{empty ?? 'As soon as somebody opens one of your applications, you see here how often, who and from where.'}</Empty></Card>;
        const points = pointNames(range), slotOf = (g: (typeof slots)[number]) => g.dimensions.slot, count = (g: { count: number }) => g.count;
        const good = letIn(slots), bad = refused(slots), different = crowdOf(range, crowd);
        const nameOf = ({ dimensions: { userUuid, isSuccessfulLogin } }: (typeof users)[number]) => { const p = personOf(people, userUuid); return !userUuid ? (isSuccessfulLogin ? 'Programs' : 'Not known') : p ? personName(p) : userUuid; };
        const openPerson = ({ id }: { id?: string }) => { const p = id ? personOf(people, id) : undefined; if (p) go('access', 'users', p.id, 'sign-ins'); };
        return (
          <div className="stack">
            <Trends>
              <Trend title="Let in" icon={DoorOpen} value={num(sum(good))} delta={delta(range, sum(good), before.length ? sum(letIn(before)) : undefined)} note={deltaNote(range)} bars points={points} lines={[{ name: 'Let in', values: course(range, good, slotOf, count, 'sum') }]} />
              <Trend title="Refused" icon={ShieldX} value={num(sum(bad))} delta={delta(range, sum(bad), before.length ? sum(refused(before)) : undefined)} note={`${pct(share(sum(bad), all))} of all attempts`} bars points={points} lines={[{ name: 'Refused', values: course(range, bad, slotOf, count, 'sum'), color: 'var(--bad)' }]} />
              <Trend title="People" icon={Users} value={different ? num(different.all) : `More than ${num(MOST)}`} note={different ? 'Different people who got in' : 'Too many to count them one by one'} points={points} lines={[{ name: 'People', values: different?.course ?? points.map(() => null) }]} />
            </Trends>
            <div className="ac-half">
              {!app && <BarList title="Applications" items={top(letIn(byApp), (g) => String(apps?.find((a) => a.id === g.dimensions.appId || a.aud === g.dimensions.appId)?.name ?? (g.dimensions.appId || 'Not known')), count, (g) => g.dimensions.appId)} empty="Nobody was let in." onPick={({ id }) => id && go('access', 'apps', id)} pickLabel="Open" />}
              <BarList title="Who got in" items={top(letIn(users), nameOf, count, (g) => g.dimensions.userUuid)} empty="Nobody was let in." onPick={people && openPerson} pickLabel="Open" />
              <BarList title="Who was refused" items={top(refused(users), nameOf, count, (g) => g.dimensions.userUuid)} empty="Nobody was refused." onPick={people && openPerson} pickLabel="Open" />
              <BarList title="Countries" items={top(places, (g) => country(g.dimensions.country), count)} empty="No country is known." />
              <BarList title="Login methods" items={top(ways, (g) => LOGIN_NAMES[g.dimensions.identityProvider] ?? (g.dimensions.identityProvider || 'Not known'), count)} empty="No login method is known." />
            </div>
            <Remarks>{pointNote(range)} The figures are estimates from samples. An attempt counts when somebody signs in or is refused, not for each page that they open. What a policy with “Allow without sign-in” lets through is not counted.</Remarks>
          </div>
        );
      }}
    </Async>
  );
}

/** The part of Access with the figures of all applications. */
export function AccessAnalytics() {
  const [range, setRange] = useRange('access', '7d');
  return <div className="stack"><div className="row wrap between"><h2>Sign-ins to all applications</h2><RangePicker value={range} onChange={setRange} options={RANGES} /></div><SignInFigures range={RANGES.includes(range) ? range : '7d'} /></div>;
}
