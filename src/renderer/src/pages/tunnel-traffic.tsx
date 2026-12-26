import { CircleAlert, Globe } from 'lucide-react';
import type { ReactNode } from 'react';
import { useApi } from '../lib/api';
import { delta, deltaNote } from '../lib/data-metrics';
import { num } from '../lib/format';
import { course, pct, pointNames, pointNote, rangeOf, share, split, top, type RangeId } from '../lib/ranges';
import type { Rule } from '../lib/tunnel';
import { codeName, loadRequests, namesOf } from '../lib/tunnel-figures';
import type { Zone } from '../lib/types';
import { BarList } from '../ui/chart';
import { Figures } from '../ui/figures';
import { Trend, Trends } from '../ui/trend';
import { Remarks } from './stores';
import './access.css';

const sum = (list: { count: number }[]) => list.reduce((n, g) => n + g.count, 0);

/** Requests to the public hostnames, as the domains count them. `children` stand beside them. */
export function PublicTraffic({ id, range: at, rules, zones, children }: { id: string; range: RangeId; rules: Rule[]; zones: Zone[]; children?: ReactNode }) {
  const names = namesOf(rules, zones), key = names.map((n) => [n.zone.id, n.exact, n.below]);
  const query = useApi(['tunnel-requests', id, key, at], () => loadRequests(names, rangeOf(at)), { keep: true, enabled: names.length > 0 });
  if (!names.length) return children ? <Trends>{children}</Trends> : null;
  return (
    <Figures query={query} what="the requests to the public hostnames" needs="Analytics Read">
      {({ range, slots, failed, before, refused }) => {
        const all = sum(slots), bad = sum(failed), points = pointNames(range), slot = (g: { dimensions: { slot: string } }) => g.dimensions.slot, host = (g: { dimensions: { host: string } }) => g.dimensions.host, count = (g: { count: number }) => g.count;
        const lines = split(range, slots, slot, host, count), paths = rules.some((r) => r.path), wide = names.some((n) => n.below.length);
        return (
          <>
            <Trends>
              <Trend title="Requests to public hostnames" icon={Globe} value={num(all)} delta={delta(range, all, before.length ? sum(before) : undefined)} note={all ? deltaNote(range) : 'Nobody opened them in this period'} bars points={points} lines={lines.length ? lines : [{ name: 'Requests', values: points.map(() => 0) }]} />
              <Trend title="Requests that failed" icon={CircleAlert} value={pct(share(bad, all))} note={bad ? `${num(bad)} ended with a server error` : all ? 'No server error' : 'Nothing to count'} bars points={points} lines={[{ name: 'Server errors', values: course(range, failed, slot, count, 'sum'), color: 'var(--bad)' }]} />
              {children}
            </Trends>
            {bad > 0 && (
              <div className="ac-half">
                <BarList title="Why they failed" items={top(failed, (g) => codeName(g.dimensions.status), count)} empty="No server error." />
                <BarList title="Where they failed" items={top(failed, host, count)} empty="No server error." />
              </div>
            )}
            <Remarks>
              {pointNote(range)} The figures are estimates from samples.{refused.length > 0 && ` Not counted: ${refused.map((r) => `${r.name} (${r.reason})`).join(', ')}.`}
              {(paths || wide) && ` They count by hostname, so ${wide ? 'names below a wildcard that lead somewhere else' : 'paths that lead somewhere else'} are in them too.`}
            </Remarks>
          </>
        );
      }}
    </Figures>
  );
}
