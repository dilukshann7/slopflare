import { ArrowDown, Bell, CircleStop, FunctionSquare, GitFork, ListChecks, Moon, Pencil, Repeat, ShieldAlert, SquareSplitHorizontal, Terminal, Trash2, type LucideIcon } from 'lucide-react';
import { useState } from 'react';
import { SECTIONS } from '../data/resources';
import { useAccount } from '../lib/account';
import { call, enc, get, getAll, useAction, useApi } from '../lib/api';
import { patch, useOpened } from '../lib/careful';
import { ago, dash, dateTime, num } from '../lib/format';
import { leave } from '../lib/leave';
import type { Row } from '../lib/resource';
import { daysText, flowOf, keptShorter, readDays, stepsIn, type Flow, type FlowKind, type Graph, type Retention, type Version } from '../lib/workflows';
import { ask, Async, Button, Card, Empty, Field } from '../ui/kit';
import { ChangeDialog } from './compute-forms';

const NEEDS = 'Workers Scripts';

function useVersions(name: string) {
  const account = useAccount();
  return useApi(['workflow-versions', account.id, name], async () => (await getAll<Version>(`/accounts/${account.id}/workflows/${enc(name)}/versions`, {}, 100, 300)).sort((a, b) => Date.parse(b.created_on) - Date.parse(a.created_on)));
}
const named = (v: Version, i: number) => `${new Date(v.created_on).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}${i ? '' : ', the newest'}`;

/* ---------- Diagram ---------- */

/** The steps as Cloudflare read them from the code. */
export function WorkflowDiagram({ name }: { name: string }) {
  const account = useAccount(), versions = useVersions(name), [picked, setPicked] = useState(''), list = versions.data ?? [], version = list.find((v) => v.id === picked) ?? list[0];
  const query = useApi(['workflow-graph', account.id, name, version?.id], () => get<{ graph: Graph | null }>(`/accounts/${account.id}/workflows/${enc(name)}/versions/${enc(version!.id)}/graph`), { enabled: !!version?.has_dag });
  const none = <Empty title="There is no diagram of this version">{version?.language === 'python' ? 'Cloudflare cannot read the steps of workflows in Python yet.' : 'Cloudflare could not read the steps from the code. This happens with some tools that pack the code. A new deploy can help.'}</Empty>;
  return (
    <Card title="Diagram" actions={list.length > 1 && <select aria-label="Version" value={version.id} onChange={(e) => setPicked(e.target.value)}>{list.map((v, i) => <option key={v.id} value={v.id}>{named(v, i)}</option>)}</select>}>
      <Async query={versions} needs={NEEDS} rows={8}>
        {() => !version ? <Empty title="No versions yet">Every deploy with Wrangler makes one.</Empty> : !version.has_dag ? none : (
          <Async query={query} needs={NEEDS} rows={8}>
            {({ graph }) => {
              const flow = graph ? flowOf(graph.workflow.nodes, graph.workflow.functions) : [], steps = stepsIn(flow);
              return !steps ? none : (
                <>
                  <div className="cx-flow"><Flows items={flow} /></div>
                  <div className="table-foot"><span>{num(steps)} step{steps === 1 ? '' : 's'} in the code. Cloudflare reads this from the code and still tests it, so parts can be missing.</span></div>
                </>
              );
            }}
          </Async>
        )}
      </Async>
    </Card>
  );
}

const ICONS: Record<FlowKind, LucideIcon> = { step: ListChecks, sleep: Moon, event: Bell, command: Terminal, loop: Repeat, parallel: SquareSplitHorizontal, try: ShieldAlert, choice: GitFork, function: FunctionSquare, end: CircleStop };

const Flows = ({ items }: { items: Flow[] }) => <ol>{items.map((item, i) => <FlowItem key={i} item={item} last={i === items.length - 1} />)}</ol>;

function FlowItem({ item: { kind, title, about, parts }, last }: { item: Flow; last: boolean }) {
  const Icon = ICONS[kind];
  return (
    <li>
      <div className={parts.length ? 'cx-node cx-group' : 'cx-node'} data-kind={kind}>
        <div className="cx-node-head"><Icon size={15} /><div><b>{title}</b>{about && <small>{about}</small>}</div></div>
        {parts.length > 0 && <div className={parts.length > 1 ? 'cx-ways' : undefined}>{parts.map((p, i) => <div key={i}>{p.label && <p className="cx-way">{p.label}</p>}{p.items.length ? <Flows items={p.items} /> : <p className="small faint">No steps</p>}</div>)}</div>}
      </div>
      {!last && <ArrowDown size={14} className="cx-next" aria-hidden="true" />}
    </li>
  );
}

/* ---------- Versions and settings ---------- */

const keep = (r?: Retention) => (r?.success_retention === undefined && r?.error_retention === undefined ? null : r.success_retention === r.error_retention ? daysText(r.success_retention) : `${daysText(r.success_retention) || dash}, failed ones ${daysText(r.error_retention) || dash}`);

export function WorkflowSettings({ row }: { row: Row }) {
  const account = useAccount(), versions = useVersions(row.name), [all, setAll] = useState(false), [editing, setEditing] = useState(false);
  const path = `/accounts/${account.id}/workflows/settings`, key = ['workflow-settings', account.id];
  const settings = useApi(key, () => get<{ default_retention?: Retention }>(path)), now = settings.data?.default_retention, own = keep(versions.data?.[0]?.default_retention);
  const remove = useAction(() => call({ method: 'DELETE', path: `/accounts/${account.id}/workflows/${enc(row.name)}` }), { success: 'Workflow deleted', refresh: [['resource', `/accounts/${account.id}/workflows`]], needs: NEEDS, onDone: () => leave(['workflows', 'workflows', row.name], 'workflows') });
  return (
    <div className="stack">
      <Card title={<><h2>Versions</h2>{!!versions.data?.length && <span className="count">{num(versions.data.length)}</span>}</>}>
        <Async query={versions} needs={NEEDS}>
          {(list) => !list.length ? <Empty title="No versions yet">Every deploy with Wrangler makes one.</Empty> : (
            <>
              <div className="table-wrap">
                <table>
                  <thead><tr><th>Deployed</th><th>Class</th><th className="num">Runs at the same time</th><th className="num">Steps of a run, at most</th><th>Keeps ended runs</th><th>Version</th></tr></thead>
                  <tbody>
                    {list.slice(0, all ? undefined : 5).map((v) => (
                      <tr key={v.id}>
                        <td title={dateTime(v.created_on)}>{ago(v.created_on)}</td><td className="mono"><div className="cell">{v.class_name}</div></td>
                        <td className="num">{v.concurrency?.limit ? num(v.concurrency.limit) : <span className="faint">As many as your plan allows</span>}</td><td className="num">{v.limits?.steps ? num(v.limits.steps) : <span className="faint">Default</span>}</td>
                        <td>{keep(v.default_retention) ?? <span className="faint">Default</span>}</td><td className="mono faint" title={v.id}>{v.id.slice(0, 8)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="table-foot"><span>These limits come from the configuration of your project. Change them there and deploy again.</span>{list.length > 5 && !all && <Button onClick={() => setAll(true)}>Show all</Button>}</div>
            </>
          )}
        </Async>
      </Card>
      <Card title="Settings">
        <div className="setting">
          <div className="grow"><h3>Keep ended runs, for all workflows</h3><p>{own ? `This workflow has its own time, ${own}, so this changes only others` : 'Kept runs count for your storage. A workflow or a run can have its own time in the code'}</p></div>
          <b>{settings.error ? dash : settings.data ? keep(now) ?? 'Default of your plan' : ''}</b>
          <Button disabled={!settings.data} onClick={() => setEditing(true)}><Pencil size={14} /> Change time</Button>
        </div>
        {settings.error && <p className="wk-bad wk-in-card">{settings.error.message}</p>}
        <div className="setting"><div className="grow"><h3>Delete this workflow</h3><p>All of its runs are deleted, also those that are still going. The Worker stays</p></div><Button kind="danger" busy={remove.isPending} onClick={async () => {
          if (await ask({ title: `Delete ${row.name}?`, body: SECTIONS.workflows[0].remove!.warning as string, action: 'Delete workflow', typeToConfirm: row.name.length <= 40 ? row.name : 'delete' })) remove.mutate();
        }}><Trash2 size={14} /> Delete workflow</Button></div>
      </Card>
      {editing && <RetentionDialog path={path} refresh={key} now={now} onClose={() => setEditing(false)} />}
    </div>
  );
}

const DAY = 86_400_000;

function RetentionDialog({ path, refresh, now, onClose }: { path: string; refresh: string[]; now?: Retention; onClose: () => void }) {
  const seen = useOpened(now), first = (ms?: number) => (ms ? String(ms / DAY) : ''), [good, setGood] = useState(first(seen?.success_retention)), [bad, setBad] = useState(first(seen?.error_retention)), none = !seen?.success_retention && !seen?.error_retention;
  const read = () => ({ success_retention: readDays(good), error_retention: readDays(bad) });
  return (
    <ChangeDialog
      title="How long are ended runs kept?" action="Save time" success="Time saved" refresh={[refresh]} needs={NEEDS} onClose={onClose}
      problem={() => Object.values(read()).find((v) => typeof v === 'string') as string | undefined ?? null}
      same={() => read().success_retention === seen?.success_retention && read().error_retention === seen?.error_retention}
      sure={async () => !keptShorter(seen, read() as Retention) || (await ask({ title: 'Keep ended runs for a shorter time?', body: `${none ? 'Workflows that were made before 10 September 2026 keep ended runs for 30 days so far. ' : ''}Cloudflare deletes ended runs earlier, with the results of all of their steps. This counts for every workflow of this account that has no own time.`, action: 'Save time' }))}
      // Both are sent, so that the one that stays is not lost.
      send={() => patch(path, { default_retention: seen }, { default_retention: read() }, 'time')}
    >
      <p className="muted">This is for all workflows of this account that have no own time. After it, a run disappears with everything it returned. On Workers Free it is always 3 days.{none && ' No time is set here yet, so Workers Paid keeps them for 7 days, and for 30 if the workflow was made before 10 September 2026.'}</p>
      <div className="cols">
        <Field label="Complete and stopped runs, in days"><input inputMode="numeric" value={good} onChange={(e) => setGood(e.target.value)} /></Field>
        <Field label="Failed runs, in days"><input inputMode="numeric" value={bad} onChange={(e) => setBad(e.target.value)} /></Field>
      </div>
    </ChangeDialog>
  );
}
