/** AI agents: runs, conversations and what was said, from the traces that Cloudflare keeps for 7 days. */
import { stepsOf, type Step, type StepKind, type TelemetryEvent } from './observability';
import { total } from './ranges';
import type { Row } from './resource';

export interface AgentRun {
  traceId: string;
  rootTransactionName?: string;
  rootSpanName?: string;
  agents?: string[];
  services?: string[];
  models?: string[];
  providers?: string[];
  conversationIds?: string[];
  llmCallCount?: number;
  toolCallCount?: number;
  errorCount?: number;
  toolErrorCount?: number;
  /** Null if the agent reported none. */
  inputTokens?: number | null;
  outputTokens?: number | null;
  totalTokens?: number | null;
  cachedInputTokens?: number | null;
  traceDurationMs?: number;
  traceStartMs?: number;
}
export interface Conversation { conversationId: string; lastActiveMs: number; sessionStartMs: number; sessionDurationMs: number; traceCount: number }

export const HOURS: [string, string][] = [['1', '1 hour'], ['24', '24 hours'], ['72', '3 days'], ['168', '7 days']];

/** An agent without a name appears only under its Worker. */
export const agentsIn = (run: AgentRun) => (run.agents?.length ? run.agents.join(', ') : 'Agent without a name');
/** Known only if every run says how many. Null is not zero. */
export const tokensOf = (runs: AgentRun[]) => { const known = runs.filter((r) => typeof r.totalTokens === 'number'); return known.length ? total(known.map((r) => r.totalTokens!)) : null; };

/* ---------- What an agent used ---------- */

export interface AgentUse { dimensions: { agentName: string; scriptName: string; model?: string }; sum: { inputTokens: number; outputTokens: number }; uniq?: { runs: number; sessions: number } }
export interface AgentLine { key: string; name: string; worker: string; models: string[]; runs: number; sessions: number; input: number; output: number }
const keyOf = (d: AgentUse['dimensions']) => `${d.scriptName}/${d.agentName}`;
/** One line for each agent. Runs come from their own list, because one run can use several models. */
export function agentLines(agents: AgentUse[], models: AgentUse[]): AgentLine[] {
  return agents.map(({ dimensions: d, sum, uniq }) => ({
    key: keyOf(d), name: d.agentName, worker: d.scriptName, runs: uniq?.runs ?? 0, sessions: uniq?.sessions ?? 0, input: sum.inputTokens, output: sum.outputTokens,
    models: models.filter((m) => keyOf(m.dimensions) === keyOf(d) && m.dimensions.model).sort((a, b) => b.sum.inputTokens - a.sum.inputTokens).map((m) => m.dimensions.model!),
  })).sort((a, b) => b.input + b.output - a.input - a.output);
}
/** "@cf/meta/llama-3.3-70b" is known by its last part. */
export const modelName = (id: string) => id.split('/').at(-1) || id;

/* ---------- One run ---------- */

/** An attribute of a step. Cloudflare does not say whether their names stand in one piece or in levels, so both are looked for. */
export function attribute(source: unknown, name: string): unknown {
  if (source === null || typeof source !== 'object') return undefined;
  const o = source as Row;
  if (o[name] !== undefined) return o[name];
  const deep = name.split('.').reduce<unknown>((at, part) => (at !== null && typeof at === 'object' ? (at as Row)[part] : undefined), o);
  return deep !== undefined ? deep : 'attributes' in o ? attribute(o.attributes, name) : undefined;
}
const text = (v: unknown) => (typeof v === 'string' ? v : v === undefined || v === null ? '' : JSON.stringify(v, null, 2));
const operation = (e: TelemetryEvent) => text(attribute(e.source, 'gen_ai.operation.name')) || (/^(invoke_agent|chat|execute_tool)\b/.exec(e.$metadata.spanName ?? '')?.[1] ?? '');

/** In the colours of the waterfall for Workers. */
export const AGENT_KINDS: [StepKind, string, string][] = [['worker', 'Agent', 'var(--series-1)'], ['call', 'Model', 'var(--series-2)'], ['data', 'Tool', 'var(--series-4)'], ['other', 'Everything else', 'var(--rest-mark)']];
const KIND: Record<string, StepKind> = { invoke_agent: 'worker', chat: 'call', execute_tool: 'data' };
/** What people and agents wrote. It stays out of the timeline. */
const PRIVATE = /(messages|system_instructions|tool\.definitions|tool\.call\.(arguments|result)|prompt|completion)/i;

/** What the attributes of a step are called here. Those without a name say nothing new, or only what stands in the line already. */
const WORDS: Record<string, string> = {
  'gen_ai.agent.id': 'Instance', 'gen_ai.provider.name': 'Provider', 'gen_ai.response.model': 'Model', 'gen_ai.request.model': 'Model asked for', 'gen_ai.usage.input_tokens': 'Tokens read', 'gen_ai.usage.output_tokens': 'Tokens written', 'gen_ai.usage.cache_read.input_tokens': 'Read from the cache of the provider',
  'server.address': 'MCP server', 'error.type': 'Kind of error', 'cloudflare.mcp.tool.name': 'Name at the server',
};
const SAID = new Set(['gen_ai.operation.name', 'gen_ai.agent.name', 'gen_ai.conversation.id', 'gen_ai.tool.name', 'mcp.method.name']);

/** The steps of a run for the timeline, without anything that somebody wrote. */
export function agentSteps(events: TelemetryEvent[]): { start: number; ms: number; steps: Step[] } {
  const { start, ms, steps } = stepsOf(events), byId = new Map(events.map((e) => [e.$metadata.spanId ?? e.$metadata.id, e]));
  return {
    start, ms,
    steps: steps.map((s) => {
      const e = byId.get(s.id), op = e ? operation(e) : '', own = e && text(attribute(e.source, op === 'execute_tool' ? 'gen_ai.tool.name' : op === 'chat' ? 'gen_ai.response.model' : 'gen_ai.agent.name') ?? (op === 'chat' ? attribute(e.source, 'gen_ai.request.model') : undefined));
      return { ...s, kind: KIND[op] ?? 'other', name: own ? (op === 'chat' ? modelName(own) : own) : s.name, details: s.details.map(([name, value]): [string, string] => [name.replace(/^attributes\./, ''), value]).filter(([name, value]) => !PRIVATE.test(name) && !SAID.has(name) && value.length <= 300).map(([name, value]): [string, string] => [WORDS[name] ?? name, value]) };
    }),
  };
}

export interface Part { kind: 'text' | 'thought' | 'call' | 'answer' | 'other'; text: string; /** The tool. */ name?: string }
export interface Message { role: 'person' | 'agent' | 'tool' | 'instructions'; parts: Part[] }
const ROLES: Record<string, Message['role']> = { user: 'person', assistant: 'agent', model: 'agent', tool: 'tool', system: 'instructions', developer: 'instructions' };

const parsed = (v: unknown): unknown => { if (typeof v !== 'string') return v; try { return JSON.parse(v); } catch { return v; } };
function partOf(p: unknown): Part | null {
  if (typeof p === 'string') return p ? { kind: 'text', text: p } : null;
  if (p === null || typeof p !== 'object') return null;
  const { type, content, name, arguments: args, response, result } = p as Row, words = text(content ?? (p as Row).text);
  if (type === 'tool_call') return { kind: 'call', name: text(name), text: text(parsed(args)) };
  if (type === 'tool_call_response') return { kind: 'answer', text: text(parsed(response ?? result)) };
  if (type === 'reasoning' || type === 'thinking') return words ? { kind: 'thought', text: words } : null;
  if (words) return { kind: 'text', text: words };
  return { kind: 'other', text: `Content of the type ${text(type) || 'unknown'} is not shown here.` };
}
/** Messages as OpenTelemetry writes them down, as text or as a list. Anything else is left out. */
export function messagesOf(value: unknown): Message[] {
  const list = parsed(value);
  return (Array.isArray(list) ? list : []).flatMap((m): Message[] => {
    if (m === null || typeof m !== 'object') return [];
    const { role, parts, content } = m as Row, inside = Array.isArray(parts) ? parts : Array.isArray(content) ? content : [content], found = inside.map(partOf).filter((p): p is Part => !!p);
    return found.length ? [{ role: ROLES[String(role)] ?? 'agent', parts: found }] : [];
  });
}
const instructions = (value: unknown): Message[] => {
  const list = parsed(value), parts = (Array.isArray(list) ? list : [list]).map(partOf).filter((p): p is Part => !!p && p.kind === 'text');
  return parts.length ? [{ role: 'instructions', parts }] : [];
};

/** Every call of a model gets the conversation so far, so what was there already is left out. */
function together(all: Message[], next: Message[]): Message[] {
  const key = (m: Message) => JSON.stringify([m.role, m.parts]);
  let same = 0;
  while (same < next.length && same < all.length && key(next[same]) === key(all[same])) same++;
  const later = new Set(all.slice(same).map(key));
  return [...all, ...next.slice(same).filter((m) => !later.has(key(m)))];
}

export interface Said { agent: string; messages: Message[] }
export interface ToolUse { id: string; name: string; ms: number; failed: boolean; message?: string; takes: string; gives: string }
/** What was said in one or several runs, for each agent. Agents that another one asked for help have a conversation of their own. */
export function saidIn(events: TelemetryEvent[]): { said: Said[]; tools: ToolUse[] } {
  const spans = events.filter((e) => e.$metadata.spanId).sort((a, b) => (a.$metadata.startTime ?? a.timestamp) - (b.$metadata.startTime ?? b.timestamp)), byId = new Map(spans.map((e) => [e.$metadata.spanId!, e]));
  const above = (e: TelemetryEvent): TelemetryEvent | undefined => {
    const seen = new Set<string>();
    for (let at = byId.get(e.$metadata.parentSpanId ?? ''); at && !seen.has(at.$metadata.spanId!); at = byId.get(at.$metadata.parentSpanId ?? '')) { if (operation(at) === 'invoke_agent') return at; seen.add(at.$metadata.spanId!); }
    return undefined;
  };
  const found = new Map<string, Said>();
  for (const e of spans) {
    if (operation(e) !== 'chat') continue;
    const agent = text(attribute(e.source, 'gen_ai.agent.name')) || text(attribute(above(e)?.source, 'gen_ai.agent.name')) || 'Agent', said = found.get(agent) ?? { agent, messages: [] };
    const read = (name: string) => attribute(e.source, name);
    said.messages = [...together(said.messages, [...instructions(read('gen_ai.system_instructions')), ...messagesOf(read('gen_ai.input.messages'))]), ...messagesOf(read('gen_ai.output.messages'))];
    found.set(agent, said);
  }
  const tools = spans.filter((e) => operation(e) === 'execute_tool' && !/^tool_approval\b/.test(e.$metadata.spanName ?? '')).map((e): ToolUse => ({
    id: e.$metadata.spanId!, name: text(attribute(e.source, 'gen_ai.tool.name')) || (e.$metadata.spanName ?? 'Tool').replace(/^execute_tool\s+/, ''), ms: e.$metadata.duration ?? 0, failed: e.$metadata.spanStatus === 'error' || !!e.$metadata.error, message: e.$metadata.spanStatusMessage || e.$metadata.error,
    takes: text(parsed(attribute(e.source, 'gen_ai.tool.call.arguments'))), gives: text(parsed(attribute(e.source, 'gen_ai.tool.call.result'))),
  }));
  return { said: [...found.values()].filter((s) => s.messages.length), tools };
}

/** The trace of the Worker that ran the agent, if one was recorded. */
export const workerTrace = (events: TelemetryEvent[]) => events.flatMap((e) => (e as { links?: { traceId?: string }[] }).links ?? []).find((l) => l.traceId && /^[0-9a-f]{32}$/i.test(l.traceId))?.traceId;

/* ---------- Recording ---------- */

export interface Tracing { dataset: string; enabled: boolean; send_to?: { type: string; name?: string }[]; head_sampling_rate?: number; config?: Row; overrides?: Row[] }
/** Cloudflare names the kind of data for agents only in the list of the account, so it is looked for there. Null if that is not clear. */
export function agentDataset(names: string[]): string | null {
  const found = names.filter((n) => /agent/i.test(n));
  return found.length === 1 ? found[0] : null;
}
export const shareOf = (t?: Tracing) => Number(((t?.head_sampling_rate ?? 1) * 100).toFixed(4));
/** The setting is replaced as a whole, so everything else goes along. */
export function tracingBody(now: Tracing | undefined, change: Partial<Tracing>): Row {
  const { dataset: _dataset, ...rest } = now ?? { dataset: '', enabled: false }, next = { ...rest, ...change };
  return { ...next, send_to: next.send_to?.length ? next.send_to : [{ type: 'cloudflare' }] };
}
/** False if the data goes only somewhere else, so that nothing can be shown here. */
export const keptHere = (t?: Tracing) => !t?.send_to?.length || t.send_to.some((s) => s.type === 'cloudflare');
