import { Activity, Cpu, Info, TriangleAlert } from 'lucide-react';
import { useState } from 'react';
import { useAccount } from '../lib/account';
import { call, graphql, useApi } from '../lib/api';
import { ago, dash, num, plural } from '../lib/format';
import { OUTCOMES } from '../lib/pages-settings';
import { course, finest, pct, pointNames, pointNote, rangeOf, share, type RangeId } from '../lib/ranges';
import { deploymentState, type PagesDetail, type PagesEnv } from '../lib/storage';
import type { PagesDeployment } from '../lib/types';
import { change } from '../lib/worker';
import { BarList } from '../ui/chart';
import { RangePicker, useRange } from '../ui/figures';
import { Async, Card, Empty, Segmented, StaleNote } from '../ui/kit';
import { Trend } from '../ui/trend';
import { cpu } from './worker-list';
import { Live } from './worker-logs';
import './workers.css';
import './worker-settings.css';

const ENVS: [PagesEnv, string][] = [['production', 'Production'], ['preview', 'Previews']];
/** Cloudflare answers for at most one week at a time. */
const RANGES: RangeId[] = ['24h', '3d', '7d'];

interface Sum { requests: number; errors: number; subrequests: number }
interface Quantiles { cpuTimeP50: number; cpuTimeP99: number; durationP50: number; durationP99: number }

/** What the Functions of one environment did. Figures know them only by the name of the Worker that runs them. */
function useFigures(script: string | undefined, id: RangeId) {
  const account = useAccount();
  return useApi(['pages-functions', account.id, script, id], async () => {
    const range = rangeOf(id), filter = '{ scriptName: $script, datetime_geq: $since, datetime_leq: $until }';
    const data = await graphql<{ viewer: { accounts: {
      hours: { dimensions: { slot: string }; sum: Sum; quantiles: Pick<Quantiles, 'cpuTimeP50' | 'cpuTimeP99'> }[];
      total: { sum: Sum & { duration: number }; quantiles: Quantiles }[];
      before: { sum: Sum }[];
      outcomes: { dimensions: { status: string }; sum: { requests: number } }[];
    }[] } }>(
      `query PagesFunctions($account: string, $script: string, $before: string, $since: string, $until: string) {
        viewer { accounts(filter: { accountTag: $account }) {
          hours: pagesFunctionsInvocationsAdaptiveGroups(limit: 1000, orderBy: [${range.field}_ASC], filter: ${filter}) { dimensions { slot: ${range.field} } sum { requests errors subrequests } quantiles { cpuTimeP50 cpuTimeP99 } }
          total: pagesFunctionsInvocationsAdaptiveGroups(limit: 1, filter: ${filter}) { sum { requests errors subrequests duration } quantiles { cpuTimeP50 cpuTimeP99 durationP50 durationP99 } }
          before: pagesFunctionsInvocationsAdaptiveGroups(limit: 1, filter: { scriptName: $script, datetime_geq: $before, datetime_lt: $since }) { sum { requests errors subrequests } }
          outcomes: pagesFunctionsInvocationsAdaptiveGroups(limit: 20, orderBy: [sum_requests_DESC], filter: ${filter}) { dimensions { status } sum { requests } }
        } }
      }`,
      { account: account.id, script, before: range.before, since: range.since, until: range.until },
    );
    const found = data.viewer.accounts[0];
    return { range, hours: found?.hours ?? [], total: found?.total[0], before: found?.before[0]?.sum, outcomes: found?.outcomes ?? [] };
  }, { enabled: !!script, keep: true });
}

const figure = (n: number | undefined) => (n === undefined ? dash : new Intl.NumberFormat('en-US', { maximumSignificantDigits: 3 }).format(n));

function Figures({ script, env, range: id }: { script?: string; env: PagesEnv; range: RangeId }) {
  const query = useFigures(script, id);
  if (!script) return <Card title="Figures"><Empty title="No figures for this environment">Cloudflare did not say under which name it counts these Functions.</Empty></Card>;
  return (
    <Async query={query} bare rows={8} needs="Account Analytics Read">
      {({ range, hours, total, before, outcomes }) => {
        if (!total?.sum.requests) return <Card title={`Requests, last ${range.label}`}><Empty title="No requests in this time">{env === 'production' ? 'Static files are not counted here, only requests that ran a Function.' : 'Previews are counted as soon as somebody opens a page that runs a Function.'}</Empty></Card>;
        const points = pointNames(range), each = finest(range), at = (h: (typeof hours)[number]) => h.dimensions.slot, { sum, quantiles: q } = total;
        const requests = course(range, hours, at, (h) => h.sum.requests, 'sum'), errors = course(range, hours, at, (h) => h.sum.errors, 'sum');
        const line = (of: 'cpuTimeP50' | 'cpuTimeP99') => course(each, hours, at, (h) => h.quantiles[of], 'last');
        return (
          <div className={`stack ${query.isPlaceholderData ? 'stale' : ''}`}>
            <StaleNote query={query} bare />
            <div className="trends">
              <Trend title={`Requests, last ${range.label}`} icon={Activity} value={num(sum.requests)} delta={change(sum.requests, before?.requests)} note={before?.requests ? `${num(before.requests)} in the ${range.label} before` : 'Requests that ran a Function'} bars points={points} lines={[{ name: 'Requests', values: requests }]} />
              <Trend title="Error rate" icon={TriangleAlert} value={pct(share(sum.errors, sum.requests))} note={`${plural(sum.errors, 'request')} failed`} format={pct} points={points} lines={[{ name: 'Failed', values: requests.map((n, i) => share(errors[i], n)), color: 'var(--series-2)' }]} />
              <Trend title="CPU time" icon={Cpu} value={cpu(q.cpuTimeP50)} note={`Median. The slowest 1% took ${cpu(q.cpuTimeP99)} or more`} format={cpu} points={pointNames(each)} lines={[{ name: 'Median', values: line('cpuTimeP50') }, { name: 'Slowest 1%', values: line('cpuTimeP99') }]} />
            </div>
            <div className="wk-half even">
              <BarList title="How requests ended" empty="No requests" items={outcomes.map((o) => ({ label: OUTCOMES[o.dimensions.status] ?? o.dimensions.status, value: o.sum.requests }))} />
              <Card title="Work behind the requests" pad>
                <dl className="kv-list">
                  <dt>Subrequests</dt><dd>{num(sum.subrequests)}</dd>
                  <dt>Per request</dt><dd>{figure(sum.subrequests / sum.requests)}</dd>
                  <dt>Duration, median</dt><dd>{figure(q.durationP50)} GB-s</dd>
                  <dt>Duration, slowest 1%</dt><dd>{figure(q.durationP99)} GB-s or more</dd>
                </dl>
                <p className="small muted" style={{ marginTop: 12 }}>Subrequests are calls to other servers and to KV, R2 or D1. Duration is time multiplied by the memory that was reserved.</p>
              </Card>
            </div>
            <p className="small muted">{pointNote(range, true)} The figures are estimates. Every one of these requests counts towards the free requests of a day, together with those of your Workers.</p>
          </div>
        );
      }}
    </Async>
  );
}

const label = (d: PagesDeployment) => [d.deployment_trigger?.metadata?.branch ?? d.short_id, d.deployment_trigger?.metadata?.commit_message?.split('\n')[0], ago(d.created_on)].filter(Boolean).join(', ');

/** The live log belongs to one deployment, so somebody has to say which. The live one comes first. */
function FunctionLogs({ path, project, env }: { path: string; project: PagesDetail; env: PagesEnv }) {
  const [chosen, setChosen] = useState('');
  const live = env === 'production' ? project.canonical_deployment : undefined;
  const query = useApi(['pages-deployments', path, env, 'functions'], async () => (await call<PagesDeployment[]>({ path: `${path}/deployments`, query: { page: 1, per_page: 25, env } })).result ?? []);
  const found = (query.data ?? []).filter((d) => d.uses_functions !== false && !d.is_skipped && deploymentState(d) === 'success');
  const list = live && !found.some((d) => d.id === live.id) ? [live, ...found] : found;
  const id = list.some((d) => d.id === chosen) ? chosen : (live ?? list[0])?.id;
  if (!id) {
    return <Card title="Live logs"><Async query={query} rows={3} needs="Cloudflare Pages">{() => <Empty title="Nothing to watch yet">{env === 'production' ? 'Nothing is live yet.' : 'No preview with Functions was deployed yet.'}</Empty>}</Async></Card>;
  }
  return (
    <Live
      key={id} name={project.name} deployment={id}
      actions={list.length > 1 && <select aria-label="Deployment" className="ws-deployment" value={id} onChange={(e) => setChosen(e.target.value)}>{list.map((d) => <option key={d.id} value={d.id}>{d.id === live?.id ? `Live, ${label(d)}` : label(d)}</option>)}</select>}
    />
  );
}

/** What the Functions of a project do: figures first, then the live log of one deployment. */
export function PagesFunctions({ path, project }: { path: string; project: PagesDetail }) {
  const [env, setEnv] = useState<PagesEnv>('production');
  const [range, setRange] = useRange('pages-functions');
  if (project.uses_functions === false || !project.latest_deployment) {
    return (
      <Card title="Functions">
        <Empty title={project.latest_deployment ? 'This project has no Functions' : 'Nothing was deployed yet'}>{project.latest_deployment ? <>It consists of static files only. To run code, add a folder named <span className="mono">functions</span> next to your site and deploy it again with Wrangler or Git.</> : 'Figures and logs of Functions appear here after the first deployment.'}</Empty>
      </Card>
    );
  }
  return (
    <div className="stack">
      <div className="row between"><Segmented label="Environment" value={env} onChange={setEnv} options={ENVS} /><RangePicker value={RANGES.includes(range) ? range : '7d'} onChange={setRange} options={RANGES} /></div>
      <Figures script={env === 'production' ? project.production_script_name : project.preview_script_name} env={env} range={RANGES.includes(range) ? range : '7d'} />
      <FunctionLogs key={env} path={path} project={project} env={env} />
      <div className="note-box"><Info size={15} /><div>Cloudflare does not store the logs of Pages Functions. If you need to search them later, move the project to Workers.</div></div>
    </div>
  );
}
