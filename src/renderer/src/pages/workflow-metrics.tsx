import { CircleCheck, Cpu, ListChecks, Play, RotateCcw, Timer } from 'lucide-react';
import type { ReactNode } from 'react';
import { useAccount } from '../lib/account';
import { useApi } from '../lib/api';
import { INCLUDED, scaled, stretch } from '../lib/compute-figures';
import { ANALYTICS, compares, delta, deltaNote, figures, today } from '../lib/data-metrics';
import { dash, num } from '../lib/format';
import { course, finest, pct, pointNames, pointNote, rangeOf, share, top, type Range, type RangeId } from '../lib/ranges';
import type { Row } from '../lib/resource';
import { go } from '../lib/route';
import { BarList } from '../ui/chart';
import { Figures, Tile } from '../ui/figures';
import { Async, Card, Empty } from '../ui/kit';
import type { MoreColumn } from '../ui/resource';
import { Trend, Trends } from '../ui/trend';
import { Allowance, Remarks } from './stores';

/* ---------- All workflows ---------- */

type Event = { count: number; dimensions: { eventType: string } };
interface Usage { day: Event[]; rows: ({ count: number; dimensions: { eventType: string; workflowName: string } })[] }
const RUNS = '["WORKFLOW_START", "WORKFLOW_FAILURE", "STEP_START"]';
function useUsage() {
  const account = useAccount();
  return useApi(['workflow-usage', account.id], () => figures<Usage>(account.id, `query WorkflowUsage($account: string!, $since: Time!, $today: Time!) {
    viewer { accounts(filter: { accountTag: $account }) {
      day: workflowsAdaptiveGroups(limit: 10, filter: { datetime_geq: $today, eventType: "STEP_START" }) { count dimensions { eventType } }
      rows: workflowsAdaptiveGroups(limit: 10000, filter: { datetime_geq: $since, eventType_in: ${RUNS} }) { count dimensions { eventType workflowName } }
    } }
  }`, { since: new Date(Date.now() - 30 * 86_400_000).toISOString(), today: `${today()}T00:00:00Z` }));
}
const sum = (list: Event[], type: string, name?: string) => list.reduce((n, g) => n + (g.dimensions.eventType === type && (name === undefined || (g.dimensions as { workflowName?: string }).workflowName === name) ? g.count : 0), 0);

export function WorkflowTotals() {
  return (
    <Figures query={useUsage()} what="what your workflows did" needs={ANALYTICS}>
      {(data) => {
        if (!data?.rows.length) return null;
        const started = sum(data.rows, 'WORKFLOW_START'), failed = sum(data.rows, 'WORKFLOW_FAILURE');
        return (
          <div className="tiles">
            <Tile label="Runs, 30 days" value={num(started)} />
            <Tile label="Failed runs, 30 days" value={num(failed)} note={failed ? `${pct(share(failed, started))} of all runs` : undefined} />
            <Allowance label="Steps today" value={sum(data.day, 'STEP_START')} free={INCLUDED.workflows.steps} per="a day" />
            <Tile label="Steps, 30 days" value={num(sum(data.rows, 'STEP_START'))} note="Workers Paid includes 500,000 a month" />
          </div>
        );
      }}
    </Figures>
  );
}
const cell = (value: (rows: Usage['rows'], name: string) => ReactNode) => function Cell({ row }: { row: Row }) {
  const { data } = useUsage();
  return <>{data ? value(data.rows, row.name) : <span className="faint">{dash}</span>}</>;
};
export const WORKFLOW_COLUMNS: MoreColumn[] = [
  { label: 'Runs, 30 days', cell: cell((rows, name) => num(sum(rows, 'WORKFLOW_START', name))) },
  { label: 'Failed', cell: cell((rows, name) => { const failed = sum(rows, 'WORKFLOW_FAILURE', name); return failed ? `${num(failed)}, ${pct(share(failed, sum(rows, 'WORKFLOW_START', name)))}` : num(0); }) },
];

/* ---------- One workflow ---------- */

interface Group { count: number; avg: { wallTime: number }; sum: { cpuTime: number }; dimensions: { eventType: string; slot: string } }
interface One { dimensions: { instanceId: string } }
interface Answer { events: Group[]; all: Omit<Group, 'slot'>[]; before: Event[]; long: ({ sum: { wallTime: number } } & One)[]; hard: ({ count: number } & One)[] }

async function load(account: string, name: string, at: RangeId) {
  const range = rangeOf(at), { since, until, before, field } = range, compare = compares(range), now = 'workflowName: $name, datetime_geq: $since, datetime_leq: $until';
  const data = await figures<Answer>(account, `query WorkflowMetrics($account: string!, $name: string!, $since: Time!, $until: Time!${compare ? ', $before: Time!' : ''}) {
    viewer { accounts(filter: { accountTag: $account }) {
      events: workflowsAdaptiveGroups(limit: 10000, filter: { ${now} }) { count avg { wallTime } sum { cpuTime } dimensions { eventType slot: ${field} } }
      all: workflowsAdaptiveGroups(limit: 100, filter: { ${now} }) { count avg { wallTime } sum { cpuTime } dimensions { eventType } }
      ${compare ? 'before: workflowsAdaptiveGroups(limit: 100, filter: { workflowName: $name, datetime_geq: $before, datetime_lt: $since }) { count dimensions { eventType } }' : ''}
      long: workflowsAdaptiveGroups(limit: 20, filter: { ${now}, eventType: "WORKFLOW_SUCCESS" }, orderBy: [sum_wallTime_DESC]) { sum { wallTime } dimensions { instanceId } }
      hard: workflowsAdaptiveGroups(limit: 20, filter: { ${now}, eventType: "ATTEMPT_FAILURE" }, orderBy: [count_DESC]) { count dimensions { instanceId } }
    } }
  }`, { name, since, until, ...(compare && { before }) });
  return { range, events: [], all: [], before: [], long: [], hard: [], ...data } as Answer & { range: Range };
}

export function WorkflowMetrics({ name, range }: { name: string; range: RangeId }) {
  const account = useAccount();
  const query = useApi(['workflow-metrics', account.id, name, range], () => load(account.id, name, range), { keep: true });
  return (
    <Async query={query} bare needs={ANALYTICS} rows={8}>
      {({ range, events, all, before, long, hard }) => {
        if (!all.length) return <Card><Empty title="Nothing ran in this period">Figures appear here a few minutes after the first run. Cloudflare keeps them for 31 days.</Empty></Card>;
        const points = pointNames(range), each = finest(range), of = (type: string) => sum(all, type), one = (type: string) => all.find((g) => g.dimensions.eventType === type);
        const line = (type: string) => course(range, events.filter((g) => g.dimensions.eventType === type), (g) => g.dimensions.slot, (g) => g.count, 'sum');
        const started = of('WORKFLOW_START'), done = of('WORKFLOW_SUCCESS'), failed = of('WORKFLOW_FAILURE'), stopped = of('WORKFLOW_TERMINATED'), ended = done + failed + stopped, steps = of('STEP_START');
        const cpu = course(range, events, (g) => g.dimensions.slot, (g) => g.sum.cpuTime, 'sum'), work = scaled(cpu), time = scaled(course(each, events.filter((g) => g.dimensions.eventType === 'WORKFLOW_SUCCESS'), (g) => g.dimensions.slot, (g) => g.avg.wallTime, 'last'));
        const open = ({ id = '' }: { id?: string }) => go('workflows', 'workflows', name, id);
        return (
          <div className="stack st-six">
            <Trends>
              <Trend title="Runs started" icon={Play} value={num(started)} delta={delta(range, started, before.length ? sum(before, 'WORKFLOW_START') : undefined)} note={deltaNote(range)} bars points={points} lines={[{ name: 'Started', values: line('WORKFLOW_START') }]} />
              <Trend title="Runs that ended" icon={CircleCheck} value={num(ended)} note={failed ? `${num(failed)} failed, ${pct(share(failed, ended))}${stopped ? `, ${num(stopped)} stopped` : ''}` : stopped ? `${num(stopped)} stopped, none failed` : 'None failed'} bars points={points} lines={[{ name: 'Complete', values: line('WORKFLOW_SUCCESS') }, { name: 'Failed', values: line('WORKFLOW_FAILURE'), color: 'var(--series-2)' }, { name: 'Stopped', values: line('WORKFLOW_TERMINATED'), color: 'var(--series-4)' }]} />
              <Trend title="Time of a run" icon={Timer} value={stretch(one('WORKFLOW_SUCCESS')?.avg.wallTime)} note="On average, from the start to the end of complete runs" format={time.format} points={pointNames(each)} lines={[{ name: 'Average', values: time.values }]} />
              <Trend title="Steps" icon={ListChecks} value={num(steps)} note={of('STEP_FAILURE') ? `${num(of('STEP_FAILURE'))} failed after their last attempt` : 'None failed'} bars points={points} lines={[{ name: 'Started', values: line('STEP_START') }]} />
              <Trend title="Failed attempts" icon={RotateCcw} value={num(of('ATTEMPT_FAILURE'))} note="A step is tried again until it works or reaches its limit" bars points={points} lines={[{ name: 'Failed attempts', values: line('ATTEMPT_FAILURE'), color: 'var(--series-2)' }]} />
              <Trend title="CPU time" icon={Cpu} value={stretch(cpu.reduce((n, v) => n + v, 0))} note="For all runs together. Waiting is free" bars format={work.format} points={points} lines={[{ name: 'CPU time', values: work.values }]} />
            </Trends>
            <div className="st-half">
              <BarList title="Longest complete runs" format={stretch} empty="No run was completed in this period." items={top(long, (g) => g.dimensions.instanceId, (g) => g.sum.wallTime)} onPick={open} pickLabel="Open run" />
              <BarList title="Runs with the most failed attempts" empty="No step had to be tried again." items={top(hard, (g) => g.dimensions.instanceId, (g) => g.count)} onPick={open} pickLabel="Open run" />
            </div>
            <Remarks>{pointNote(range, true)} The figures are estimates from samples.</Remarks>
          </div>
        );
      }}
    </Async>
  );
}
