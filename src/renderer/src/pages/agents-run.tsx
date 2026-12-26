import { ChevronRight, Lock, MessagesSquare } from 'lucide-react';
import { useState } from 'react';
import { AGENT_KINDS, agentsIn, agentSteps, modelName, saidIn, tokensOf, workerTrace, type AgentRun, type Message, type Part, type ToolUse } from '../lib/agents';
import { useAccount } from '../lib/account';
import { bridge, call, CfError, copy, get, useApi } from '../lib/api';
import { ago, dateTime, num } from '../lib/format';
import { KEPT, took, type TelemetryEvent } from '../lib/observability';
import { total } from '../lib/ranges';
import { go } from '../lib/route';
import { Tile } from '../ui/figures';
import { Async, Button, Card, Empty, Page, Tabs } from '../ui/kit';
import { part, RunTable } from './agents';
import { agentsPath, GUIDE, Hint, READ } from './agents-parts';
import { useForget } from './observability-parts';
import { Waterfall } from './observability-traces';
import './observability.css';
import './agents.css';

const EVENTS = 500, PARTS = 4;
/** All steps of a run, with the texts in them. Asked for only when somebody opens the run. */
async function loadEvents(account: string, id: string): Promise<{ events: TelemetryEvent[]; cut: boolean }> {
  const events: TelemetryEvent[] = [];
  let cursor: string | undefined;
  for (let i = 0; i < PARTS; i++) {
    const res = await call<TelemetryEvent[]>({ path: `${agentsPath(account)}/traces/${id}/events`, query: { per_page: EVENTS, cursor } });
    events.push(...(res.result ?? []));
    cursor = (res.resultInfo as { cursors?: { after?: string | null } } | undefined)?.cursors?.after ?? undefined;
    if (!cursor) break;
  }
  return { events, cut: !!cursor };
}

type Tab = 'timeline' | 'said';
const TABS: [Tab, string][] = [['timeline', 'Timeline'], ['said', 'What was said']];

export function RunPage({ id, tab: at }: { id: string; tab?: string }) {
  const account = useAccount(), tab = TABS.find(([t]) => t === at)?.[0] ?? 'timeline', valid = /^[0-9a-f]{32}$/i.test(id);
  useForget('agents', account.id, 'run', id);
  const query = useApi(['agents', account.id, 'run', id], () => get<AgentRun>(`${agentsPath(account.id)}/traces/${id}`), { enabled: valid }), run = query.data;
  const steps = useApi(['agents', account.id, 'run', id, 'events'], () => loadEvents(account.id, id), { enabled: valid });
  const gone = !valid || (query.error instanceof CfError && query.error.status === 404), [conversation] = run?.conversationIds ?? [];
  return (
    <Page
      title={run ? agentsIn(run) : gone ? 'Run' : '\u00a0'} name={`Run ${id.slice(0, 8)}`} back={{ label: 'Runs', onClick: () => go('agents', 'runs') }} part={tab === 'said' ? 'What was said' : undefined}
      sub={run && `${dateTime(run.traceStartMs)}${run.services?.length ? `, ${run.services.join(', ')}` : ''}`} actions={<>{conversation && <Button onClick={() => go('agents', 'conversations', conversation)}><MessagesSquare size={14} /> Whole conversation</Button>}<Button onClick={() => copy(id, 'Run ID copied')}>Copy ID</Button></>}
    >
      {gone ? <Card><Empty title="This run is gone" action={<Button onClick={() => go('agents', 'runs')}>Back to all runs</Button>}>Cloudflare keeps runs for 7 days. A new one can need a few minutes until it is complete.</Empty></Card> : (
        <>
          <Tabs tabs={TABS} value={tab} onChange={(t) => go('agents', 'runs', id, t)} />
          <Async query={query} bare needs={READ} rows={6}>
            {(r) => (
              <div className="stack">
                {tab === 'timeline' && (
                  <div className="tiles">
                    <Tile label="Time" value={took(r.traceDurationMs)} note={r.errorCount ? `${num(r.errorCount)} step${r.errorCount === 1 ? '' : 's'} failed` : 'No step failed'} />
                    <Tile label="Model calls" value={num(r.llmCallCount)} note={r.models?.length ? r.models.map(modelName).join(', ') : 'No model named'} />
                    <Tile label="Tool calls" value={num(r.toolCallCount)} note={r.toolErrorCount ? `${num(r.toolErrorCount)} failed` : r.toolCallCount ? 'None failed' : 'It used no tool'} />
                    <Tile label="Tokens" value={num(r.totalTokens)} note={typeof r.totalTokens === 'number' ? `${num(r.inputTokens)} read, ${num(r.outputTokens)} written` : 'The agent did not say'} />
                  </div>
                )}
                <Async query={steps} bare needs={READ} rows={6}>
                  {({ events, cut }) => <div className="stack">{cut && <Hint>This run has more than the {num(events.length)} steps here. The oldest ones are missing.</Hint>}{tab === 'timeline' ? <Timeline events={events} /> : <Conversation events={events} />}</div>}
                </Async>
              </div>
            )}
          </Async>
        </>
      )}
    </Page>
  );
}

function Timeline({ events }: { events: TelemetryEvent[] }) {
  const { steps, ms } = agentSteps(events);
  if (!steps.length) return <Card><Empty title="No steps yet">A new run can need a few minutes until its steps are here.</Empty></Card>;
  const trace = workerTrace(events);
  return <Card title="Step by step" actions={trace && <Button onClick={() => go('observability', 'traces', trace)}>What the Worker did</Button>}><div className="card-body"><Waterfall steps={steps} ms={ms} kinds={AGENT_KINDS} note="Click a step for its details. Texts stand under “What was said”." /></div></Card>;
}

/* ---------- What was said ---------- */

const ROLES: Record<Message['role'], string> = { person: 'Person', agent: 'Agent', tool: 'Tool', instructions: 'Instructions' };
/** Long texts are folded, and nothing in them is ever drawn as anything but text. */
const LONG = 1200;

function Text({ part }: { part: Part }) {
  const [all, setAll] = useState(false), long = part.text.length > LONG;
  if (part.kind === 'call' || part.kind === 'answer' || part.kind === 'thought') {
    return <details className="ag-fold"><summary><ChevronRight size={13} />{part.kind === 'call' ? <>Used the tool <b>{part.name || 'without a name'}</b></> : part.kind === 'answer' ? 'Answer of the tool' : 'Thoughts of the model'}</summary><pre>{part.text || 'Nothing'}</pre></details>;
  }
  return <p className={part.kind === 'other' ? 'muted small' : undefined}>{long && !all ? `${part.text.slice(0, LONG)}…` : part.text}{long && <> <button type="button" className="link" onClick={() => setAll(!all)}>{all ? 'Show less' : 'Show all'}</button></>}</p>;
}

function Conversation({ events }: { events: TelemetryEvent[] }) {
  const { said, tools } = saidIn(events);
  if (!said.length && !tools.some((t) => t.takes || t.gives)) return <Card><Empty title="No text was recorded" action={<Button onClick={() => bridge.openExternal(GUIDE)}>Read how it works</Button>}>The code of the agent decides whether texts are recorded. This one sent only names, times and tokens.</Empty></Card>;
  return (
    <>
      <p className="ag-private small muted"><Lock size={13} /> This can hold personal things that people wrote. It is loaded only while you look at it, and never saved on this computer.</p>
      {said.map((s) => (
        <Card key={s.agent} title={said.length > 1 ? s.agent : 'Conversation'}>
          <ol className="ag-talk">{s.messages.map((m, i) => <li key={i} data-role={m.role}>{m.role === 'instructions' ? <details className="ag-fold"><summary><ChevronRight size={13} />Instructions for the agent</summary><pre>{m.parts.map((p) => p.text).join('\n\n')}</pre></details> : <><span>{ROLES[m.role]}</span><div>{m.parts.map((p, n) => <Text key={n} part={p} />)}</div></>}</li>)}</ol>
        </Card>
      ))}
      {tools.some((t) => t.takes || t.gives) && <Card title={<><h2>Tools</h2><span className="count">{num(tools.length)}</span></>}><div className="ag-tools">{tools.map((t) => <ToolLine key={t.id} tool={t} />)}</div></Card>}
    </>
  );
}

const ToolLine = ({ tool: t }: { tool: ToolUse }) => (
  <details className="ag-fold">
    <summary><ChevronRight size={13} /><b className="mono">{t.name}</b>{t.failed && <span className="wk-bad">failed</span>}<span className="muted ag-ms">{took(t.ms)}</span></summary>
    {t.failed && t.message && <p className="wk-bad">{t.message}</p>}
    {t.takes && <><h4>It was given</h4><pre>{t.takes}</pre></>}{t.gives && <><h4>It answered</h4><pre>{t.gives}</pre></>}{!t.takes && !t.gives && <p className="muted small">Its texts were not recorded.</p>}
  </details>
);

/* ---------- One conversation ---------- */

/** So many of the latest runs are read for the text. */
const READ_RUNS = 10;
/** So many parts of the list of runs are read, with 100 in each. */
const RUN_PARTS = 5;

export function ConversationPage({ id }: { id: string }) {
  const account = useAccount(), [from] = useState(() => Date.now() - KEPT), [reading, setReading] = useState(false);
  useForget('agents', account.id, 'conversation', id);
  const query = useApi(['agents', account.id, 'conversation', id], async () => {
    const runs: AgentRun[] = [];
    let after: string | undefined;
    for (let i = 0; i < RUN_PARTS; i++) {
      const next = await part<AgentRun>(`${agentsPath(account.id)}/traces`, { conversation_id: id, from, per_page: 100 }, after);
      runs.push(...next.items);
      after = next.after;
      if (!after) break;
    }
    return { runs, more: !!after };
  });
  const runs = query.data?.runs ?? [], latest = [...runs].sort((a, b) => (b.traceStartMs ?? 0) - (a.traceStartMs ?? 0)).slice(0, READ_RUNS);
  const text = useApi(['agents', account.id, 'conversation', id, 'events', latest.map((r) => r.traceId)], async () => (await Promise.all(latest.map((r) => loadEvents(account.id, r.traceId)))).flatMap((r) => r.events), { enabled: reading && latest.length > 0 });
  const errors = total(runs.map((r) => r.errorCount ?? 0)), tokens = tokensOf(runs), started = Math.min(...runs.map((r) => r.traceStartMs ?? Infinity));
  return (
    // Its ID can be a name or an address, so the page is not remembered for quick access.
    <Page title="Conversation" name="" back={{ label: 'Conversations', onClick: () => go('agents', 'conversations') }} sub={<span className="mono">{id}</span>} actions={<Button onClick={() => copy(id, 'Conversation ID copied')}>Copy ID</Button>}>
      <Async query={query} bare needs={READ} rows={6}>
        {({ more }) => !runs.length ? <Card><Empty title={more ? 'No runs found yet' : 'This conversation is gone'} action={<Button onClick={() => go('agents', 'conversations')}>Back to all conversations</Button>}>{more ? 'Cloudflare has not looked through all runs. Try it again later.' : 'Cloudflare keeps conversations for 7 days.'}</Empty></Card> : (
          <div className="stack">
            <div className="tiles">
              <Tile label="Runs" value={`${num(runs.length)}${more ? ' or more' : ''}`} note={[...new Set(runs.flatMap((r) => r.agents ?? []))].join(', ')} />
              <Tile label="Started" value={more ? 'Earlier' : ago(started)} note={more ? `The oldest run here began ${dateTime(started)}` : dateTime(started)} />
              <Tile label="Tokens" value={`${num(tokens)}${more && tokens !== null ? ' or more' : ''}`} note="Every run reads the conversation again" />
              <Tile label="Failed steps" value={`${num(errors)}${more ? ' or more' : ''}`} note={errors ? 'Open a run to see which' : more ? 'None in these runs' : 'None'} />
            </div>
            <Card title="Runs"><RunTable runs={runs} /></Card>
            {!reading ? <Card><div className="setting"><div className="grow"><h3>What was said</h3><p>It can hold personal things that people wrote, so it is loaded only if you ask for it.</p></div><Button onClick={() => setReading(true)}>Show what was said</Button></div></Card> : (
              <Async query={text} bare needs={READ} rows={5}>{(events) => <div className="stack">{runs.length > READ_RUNS && <Hint>This is from the latest {READ_RUNS} runs.</Hint>}<Conversation events={events} /></div>}</Async>
            )}
          </div>
        )}
      </Async>
    </Page>
  );
}
