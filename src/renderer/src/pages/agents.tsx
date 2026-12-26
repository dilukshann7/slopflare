import { useInfiniteQuery } from '@tanstack/react-query';
import { ArrowUpRight, Bot, Coins, MessagesSquare, RefreshCw } from 'lucide-react';
import { useState } from 'react';
import { agentLines, agentsIn, HOURS, modelName, type AgentRun, type AgentUse, type Conversation } from '../lib/agents';
import { useAccount } from '../lib/account';
import { bridge, call, useApi, type CfError } from '../lib/api';
import { ANALYTICS, compares, delta, deltaNote, figures } from '../lib/data-metrics';
import type { Filter, FilterField } from '../lib/filters';
import { ago, dash, dateTime, num } from '../lib/format';
import { took } from '../lib/observability';
import { course, finest, pointNames, pointNote, rangeOf, top, type Range, type RangeId } from '../lib/ranges';
import { go } from '../lib/route';
import { BarList } from '../ui/chart';
import { RangePicker, useRange } from '../ui/figures';
import { Filters } from '../ui/filters';
import { Async, Button, Card, IconButton, Page, Segmented, Tabs } from '../ui/kit';
import { Trend, Trends } from '../ui/trend';
import { agentsPath, DASHBOARD, NoAgents, READ } from './agents-parts';
import { AgentRecording } from './agents-recording';
import { ConversationPage, RunPage } from './agents-run';
import { useForget } from './observability-parts';
import { Remarks } from './stores';
import './observability.css';
import './agents.css';

type Tab = 'overview' | 'runs' | 'conversations' | 'recording';
const TABS: [Tab, string][] = [['overview', 'Overview'], ['runs', 'Runs'], ['conversations', 'Conversations'], ['recording', 'Recording']];

/** What is looked at stays until the app is closed, also after a look at one run. */
let chosen: { hours: string; filters: Filter[] } = { hours: '24', filters: [] };

export function Agents({ tab: at, id, sub }: { tab?: string; id?: string; sub?: string }) {
  if (id && at === 'runs') return <RunPage key={id} id={id} tab={sub} />;
  if (id && at === 'conversations') return <ConversationPage key={id} id={id} />;
  return <Overview tab={TABS.find(([t]) => t === at)?.[0] ?? 'overview'} />;
}

function Overview({ tab }: { tab: Tab }) {
  const account = useAccount(), [range, setRange] = useRange('agents', '7d'), [view, setView] = useState(chosen);
  const change = (next: Partial<typeof chosen>) => { chosen = { ...view, ...next }; setView(chosen); };
  // Errors and conversations of agents can hold what somebody wrote, so the lists leave memory with the page.
  useForget('agents', account.id, 'lists');
  return (
    <Page title="Agents" part={tab === 'overview' ? undefined : TABS.find(([t]) => t === tab)![1]} actions={<>{tab === 'overview' ? <RangePicker value={range} onChange={setRange} /> : tab !== 'recording' && <Segmented label="Period" value={view.hours} onChange={(hours) => change({ hours })} options={HOURS} />}<Button onClick={() => bridge.openExternal(DASHBOARD)}><ArrowUpRight size={14} /> Open in Cloudflare</Button></>}>
      <Tabs tabs={TABS} value={tab} onChange={(t) => go('agents', ...(t === 'overview' ? [] : [t]))} />
      {tab === 'overview' ? <Use range={range} onPick={(worker) => { change({ hours: '168', filters: [{ field: 'service', op: 'is', value: worker }] }); go('agents', 'runs'); }} /> : tab === 'recording' ? <AgentRecording /> : <Lists tab={tab} view={view} change={change} />}
    </Page>
  );
}

/* ---------- Overview ---------- */

type Slot = Omit<AgentUse, 'dimensions'> & { dimensions: { slot: string } };
interface Answer { slots: Slot[]; all: Omit<AgentUse, 'dimensions'>[]; before?: Omit<AgentUse, 'dimensions'>[]; agents: AgentUse[]; models: AgentUse[] }

async function load(account: string, id: RangeId): Promise<Answer & { range: Range }> {
  const range = rangeOf(id), { since, until, before, field } = range, compare = compares(range), now = 'filter: { datetime_geq: $since, datetime_leq: $until }', values = 'sum { inputTokens outputTokens } uniq { runs sessions }', set = 'agentModelInvocationsAdaptiveGroups';
  const data = await figures<Answer>(account, `query AgentUse($account: string!, $since: Time!, $until: Time!${compare ? ', $before: Time!' : ''}) {
    viewer { accounts(filter: { accountTag: $account }) {
      slots: ${set}(limit: 10000, ${now}) { ${values} dimensions { slot: ${field} } }
      all: ${set}(limit: 1, ${now}) { ${values} }
      ${compare ? `before: ${set}(limit: 1, filter: { datetime_geq: $before, datetime_lt: $since }) { ${values} }` : ''}
      agents: ${set}(limit: 500, ${now}, orderBy: [uniq_runs_DESC]) { ${values} dimensions { agentName scriptName } }
      models: ${set}(limit: 1000, ${now}, orderBy: [sum_inputTokens_DESC]) { sum { inputTokens outputTokens } dimensions { agentName scriptName model } }
    } }
  }`, { since, until, ...(compare && { before }) });
  return { slots: [], all: [], agents: [], models: [], ...data, range };
}

function Use({ range: id, onPick }: { range: RangeId; /** The figures know the class of an agent, and its runs can have another name, so only the Worker is the same in both. */ onPick: (worker: string) => void }) {
  const account = useAccount(), query = useApi(['agent-use', account.id, id], () => load(account.id, id), { keep: true });
  return (
    <Async query={query} bare rows={8} needs={ANALYTICS}>
      {({ range, slots, all: [all], before, agents, models }) => {
        if (!all?.uniq?.runs && !agents.length) return <Card><NoAgents what="agents" /></Card>;
        // How many different ones there were cannot be added up over several hours.
        const points = pointNames(range), each = finest(range), names = pointNames(each), was = before?.[0], line = (value: (s: Slot) => number, by = range) => course(by, slots, (s) => s.dimensions.slot, value, 'sum'), lines = agentLines(agents, models), tokens = all.sum.inputTokens + all.sum.outputTokens;
        return (
          <div className="stack">
            <Trends>
              <Trend title="Runs" icon={Bot} value={num(all.uniq?.runs)} delta={delta(range, all.uniq?.runs, was?.uniq?.runs)} note={deltaNote(range)} bars points={names} lines={[{ name: 'Runs', values: line((s) => s.uniq?.runs ?? 0, each) }]} />
              <Trend title="Conversations" icon={MessagesSquare} value={num(all.uniq?.sessions)} delta={delta(range, all.uniq?.sessions, was?.uniq?.sessions)} note={all.uniq?.sessions ? `${num((all.uniq.runs) / all.uniq.sessions)} runs in each, on average` : 'Your agents name no conversation'} bars points={names} lines={[{ name: 'Conversations', values: line((s) => s.uniq?.sessions ?? 0, each), color: 'var(--series-2)' }]} />
              <Trend title="Tokens" icon={Coins} value={num(tokens)} delta={delta(range, tokens, was && was.sum.inputTokens + was.sum.outputTokens)} note={`${num(all.sum.inputTokens)} read and ${num(all.sum.outputTokens)} written by the models`} bars points={points} lines={[{ name: 'Read', values: line((s) => s.sum.inputTokens), color: 'var(--series-1)' }, { name: 'Written', values: line((s) => s.sum.outputTokens), color: 'var(--series-3)' }]} />
            </Trends>
            <Card title={<><h2>Agents</h2><span className="count">{num(lines.length)}</span></>}>
              <div className="table-wrap"><table>
                <thead><tr><th>Agent</th><th>Models</th><th className="num">Runs</th><th className="num">Conversations</th><th className="num">Tokens read</th><th className="num">Tokens written</th></tr></thead>
                <tbody>{lines.map((a) => (
                  <tr key={a.key}>
                    <td><div className="cell"><button type="button" className="link" title={`Show the runs of the Worker ${a.worker}`} onClick={() => onPick(a.worker)}>{a.name || 'Without a name'}</button></div><div className="cell small faint" title={a.worker}>{a.worker}</div></td>
                    <td><div className="cell" title={a.models.join('\n')}>{a.models.length ? `${modelName(a.models[0])}${a.models.length > 1 ? ` and ${a.models.length - 1} more` : ''}` : dash}</div></td>
                    <td className="num">{num(a.runs)}</td><td className="num">{num(a.sessions)}</td><td className="num">{num(a.input)}</td><td className="num">{num(a.output)}</td>
                  </tr>
                ))}</tbody>
              </table></div>
            </Card>
            <BarList title="Tokens by model" items={top(models, (m) => m.dimensions.model || 'Not known', (m) => m.sum.inputTokens + m.sum.outputTokens)} empty="No model was asked in this time." />
            <Remarks>{pointNote(range)}{each.step < range.step && ' For runs and conversations it is one hour.'} A conversation counts in each point in which it went on. The figures are estimates from samples. What the models cost depends on their provider.</Remarks>
          </div>
        );
      }}
    </Async>
  );
}

/* ---------- Runs and conversations ---------- */

const PAGE = 50;
/** A part can be empty although more follows, so it asks on until something is there. */
export async function part<T>(path: string, query: Record<string, string | number | undefined>, cursor?: string): Promise<{ items: T[]; after?: string }> {
  for (let tries = 0, at = cursor; ; tries++) {
    const res = await call<T[]>({ path, query: { per_page: PAGE, ...query, cursor: at } }), items = res.result ?? [], after = (res.resultInfo as { cursors?: { after?: string | null } } | undefined)?.cursors?.after ?? undefined;
    if (items.length || !after || tries >= 5) return { items, after };
    at = after;
  }
}

function Lists({ tab, view, change }: { tab: 'runs' | 'conversations'; view: typeof chosen; change: (next: Partial<typeof chosen>) => void }) {
  const account = useAccount(), [until, setUntil] = useState(() => Date.now()), runs = tab === 'runs';
  const value = (field: string) => view.filters.find((f) => f.field === field)?.value, about = { service: value('service'), agent: value('agent') };
  const query = useInfiniteQuery<{ items: (AgentRun | Conversation)[]; after?: string }, CfError, (AgentRun | Conversation)[], unknown[], string | undefined>({
    queryKey: ['agents', account.id, 'lists', tab, view.hours, about, until],
    queryFn: ({ pageParam }) => part(`${agentsPath(account.id)}/${runs ? 'traces' : 'sessions'}`, { ...about, from: until - Number(view.hours) * 3_600_000, to: until }, pageParam),
    initialPageParam: undefined, getNextPageParam: (last) => last.after, select: ({ pages }) => pages.flatMap((p) => p.items), staleTime: Infinity,
  });
  // The names of Workers come from the figures, if the token may read them. For agents these only have the class, by which no run is found.
  const known = useApi(['agent-use', account.id, '7d'], () => load(account.id, '7d')).data?.agents ?? [];
  const those = (names: string[]) => async (typed: string) => [...new Set(names)].filter((n) => n && n.toLowerCase().includes(typed.toLowerCase()));
  const list = query.data ?? [];
  const fields: FilterField[] = [{ id: 'agent', label: 'Agent', ops: ['is'], hint: 'The whole name, as its runs have it. Capital and small letters count.', suggest: those(list.flatMap((r) => ('agents' in r && r.agents) || [])) }, { id: 'service', label: 'Worker', ops: ['is'], hint: 'The whole name', suggest: those(known.map((a) => a.dimensions.scriptName)) }];
  return (
    <div className="stack">
      <div className="ob-bar"><Filters fields={fields} value={view.filters} onChange={(filters) => change({ filters })} /><span className="ob-tools"><IconButton label={`Load the newest ${tab}`} onClick={() => setUntil(Date.now())}><RefreshCw size={15} className={query.isFetching && !query.isFetchingNextPage ? 'spin' : ''} /></IconButton></span></div>
      <Card title={<><h2>{runs ? 'Runs' : 'Conversations'}</h2>{list.length > 0 && <span className="count">{num(list.length)}{query.hasNextPage ? ' or more' : ''}</span>}</>}>
        <Async query={query} rows={6} needs={READ}>
          {() => !list.length ? <NoAgents what={tab} narrowed={view.filters.length > 0} /> : runs ? <RunTable runs={list as AgentRun[]} /> : <ConversationTable list={list as Conversation[]} />}
        </Async>
        {query.isFetchNextPageError && <p className="wk-bad ag-pad" role="alert">{query.error?.message}</p>}
        {list.length > 0 && <div className="table-foot"><span>{runs ? 'Open one to see its steps and what was said.' : 'Open one to see its runs and what was said.'} Cloudflare keeps them for 7 days.</span>{query.hasNextPage && <Button busy={query.isFetchingNextPage} onClick={() => query.fetchNextPage()}>Load more</Button>}</div>}
      </Card>
    </div>
  );
}

export function RunTable({ runs }: { runs: AgentRun[] }) {
  const longest = Math.max(1, ...runs.map((r) => r.traceDurationMs ?? 0));
  return (
    <div className="table-wrap"><table>
      <thead><tr><th>Agent</th><th>Started</th><th className="num">Model calls</th><th className="num">Tool calls</th><th className="num">Failed steps</th><th className="num">Tokens</th><th className="ob-long">Time</th></tr></thead>
      <tbody>{runs.map((r) => (
        <tr key={r.traceId}>
          <td><div className="cell"><button type="button" className="link" title={agentsIn(r)} onClick={() => go('agents', 'runs', r.traceId)}>{agentsIn(r)}</button></div><div className="cell small faint" title={r.services?.join(', ')}>{r.services?.join(', ')}</div></td>
          <td className="muted" title={dateTime(r.traceStartMs)}>{ago(r.traceStartMs)}</td>
          <td className="num">{num(r.llmCallCount)}</td><td className="num">{num(r.toolCallCount)}</td>
          <td className="num">{r.errorCount ? <span className="wk-bad">{num(r.errorCount)}</span> : <span className="faint">0</span>}</td>
          <td className="num" title={typeof r.totalTokens === 'number' ? `${num(r.inputTokens)} read, ${num(r.outputTokens)} written` : 'The agent did not say'}>{num(r.totalTokens)}</td>
          <td><div className="ob-time"><span className="track"><i style={{ width: `${((r.traceDurationMs ?? 0) / longest) * 100}%` }} /></span><b>{took(r.traceDurationMs)}</b></div></td>
        </tr>
      ))}</tbody>
    </table></div>
  );
}

const ConversationTable = ({ list }: { list: Conversation[] }) => (
  <div className="table-wrap"><table>
    <thead><tr><th>Conversation</th><th className="num">Runs</th><th>Started</th><th>Last active</th><th className="num">Went on for</th></tr></thead>
    <tbody>{list.map((c) => (
      <tr key={c.conversationId}>
        <td><div className="cell"><button type="button" className="link mono" title={c.conversationId} onClick={() => go('agents', 'conversations', c.conversationId)}>{c.conversationId}</button></div></td>
        <td className="num">{num(c.traceCount)}</td><td className="muted">{dateTime(c.sessionStartMs)}</td><td className="muted" title={dateTime(c.lastActiveMs)}>{ago(c.lastActiveMs)}</td><td className="num">{took(c.sessionDurationMs)}</td>
      </tr>
    ))}</tbody>
  </table></div>
);
