// AI agents: their runs with all steps, conversations, whether they are recorded, and how many tokens they used.
// A test can set db.agents.refuse for an expression of paths, db.agents.config, and db.agents.gap for a first part of a list that is empty although more follows.
import { createHash } from 'node:crypto';
import { answer, chance, hours, roll } from '../figures.mjs';
import { TRACES } from './observability.mjs';

const hash = (text) => createHash('sha1').update(`agent ${text}`).digest('hex');
const HOUR = 3_600_000, DAY = 24 * HOUR;
const LLAMA = '@cf/meta/llama-3.3-70b-instruct-fp8-fast', WRITER = 'anthropic/writer-5';
/** The figures know an agent by its class, and its runs by the name that its code gives it. */
const AGENTS = [{ agent: 'support-assistant', worker: 'help-chat', model: WRITER, size: 1 }, { agent: 'order-helper', class: 'OrderHelper', worker: 'help-chat', model: LLAMA, size: 0.35 }, { agent: 'release-notes', worker: 'nightly-report', model: LLAMA, size: 0.06 }];
export const DATASET = 'workers-agents';
const text = (content) => ({ type: 'text', content });

/** One turn of a conversation: [what was asked, the tool that was used, its answer, what the agent said]. */
const TURNS = [
  ['Hello, my order 52014 has not arrived yet. Can you look where it is?', { name: 'find_order', arguments: { order: 52014 } }, { status: 'sent', carrier: 'Example Post', expected: '2026-12-28' }, 'Your order is on its way with Example Post. It should arrive on December 28.'],
  ['Thank you. Can I still change the address?', { name: 'change_address', arguments: { order: 52014 } }, null, 'I could not change it, because the parcel has already left our warehouse. You can ask the carrier to bring it to a parcel shop near you.'],
  ['Then please leave it at the shop next to the station.', { name: 'find_shop', arguments: { near: 'station' } }, { shop: 'Corner shop at the station', open_until: '20:00' }, 'The corner shop at the station takes parcels until 20:00. I have written down your wish. Is there anything else that I can do for you?'],
];
const SYSTEM = 'You help customers of a small online shop. Be short and friendly. Never promise a date that the carrier has not named.';

export const RUNS = 64;
export const runId = (i) => hash(`run ${i}`).slice(0, 32);
const conversationOf = (i) => (i % 9 === 8 ? undefined : `chat-${hash(`conversation ${Math.floor(i / 3)}`).slice(0, 12)}`);

function run(i, now) {
  const kind = AGENTS[i % 9 === 8 ? 2 : i % 5 === 4 ? 1 : 0], turn = 2 - (i % 3), start = now - 4 * 60_000 - Math.round((i / RUNS) ** 1.6 * (6.8 * DAY)), traceId = runId(i), conversation = conversationOf(i), silent = i % 7 === 6, failed = turn === 1 && kind.size === 1;
  const [asked, call, gave, said] = TURNS[turn], events = [], messages = TURNS.slice(0, turn).flatMap(([q, c, g, a], n) => [{ role: 'user', parts: [text(q)] }, { role: 'assistant', parts: [{ type: 'tool_call', id: `call-${n}`, ...c }] }, { role: 'tool', parts: [{ type: 'tool_call_response', id: `call-${n}`, response: g ?? 'The parcel has already left.' }] }, { role: 'assistant', parts: [text(a)] }]);
  const identity = { 'gen_ai.agent.name': kind.agent, 'gen_ai.agent.id': `${kind.agent}-1`, ...(conversation ? { 'gen_ai.conversation.id': conversation } : {}) };
  const span = (name, at, ms, parent, attributes, error) => {
    const spanId = hash(`span ${i} ${events.length}`).slice(0, 16), from = start + at;
    events.push({ dataset: DATASET, timestamp: from, source: attributes, $metadata: { id: hash(`event ${i} ${events.length}`).slice(0, 26), service: kind.worker, traceId, spanId, ...(parent ? { parentSpanId: parent } : {}), spanName: name, spanStatus: error ? 'error' : 'ok', ...(error ? { spanStatusMessage: error, error } : {}), startTime: from, endTime: from + ms, duration: ms, transactionName: `invoke_agent ${kind.agent}`, type: 'span' }, links: events.length || i % 3 ? [] : [{ traceId: TRACES[i % TRACES.length], spanId: hash(`link ${i}`).slice(0, 16) }] });
    return spanId;
  };
  const long = 1400 + Math.round(4200 * roll(`long ${i}`)), root = span(`invoke_agent ${kind.agent}`, 0, long, undefined, { 'gen_ai.operation.name': 'invoke_agent', ...identity });
  const input = [...messages, { role: 'user', parts: [text(asked)] }], used = { role: 'assistant', parts: [{ type: 'tool_call', id: `call-${turn}`, ...call }] }, reply = { role: 'tool', parts: [{ type: 'tool_call_response', id: `call-${turn}`, response: gave ?? 'The parcel has already left.' }] };
  const chat = (at, ms, inputs, output, tokens) => span(`chat ${kind.model}`, at, ms, root, { 'gen_ai.operation.name': 'chat', ...identity, 'gen_ai.provider.name': kind.model.startsWith('@cf') ? 'cloudflare.workers_ai' : 'anthropic', 'gen_ai.request.model': kind.model, 'gen_ai.response.model': kind.model, 'gen_ai.usage.input_tokens': tokens[0], 'gen_ai.usage.output_tokens': tokens[1], ...(silent ? {} : { 'gen_ai.system_instructions': JSON.stringify([text(SYSTEM)]), 'gen_ai.input.messages': JSON.stringify(inputs), 'gen_ai.output.messages': JSON.stringify([{ ...output, finish_reason: 'stop' }]) }) });
  const first = [820 + turn * 460, 60], second = [980 + turn * 480, 140];
  chat(20, long * 0.3, input, used, first);
  span(`execute_tool ${call.name}`, Math.round(long * 0.33), Math.round(long * 0.18), root, { 'gen_ai.operation.name': 'execute_tool', 'gen_ai.tool.name': call.name, 'mcp.method.name': 'tools/call', 'server.address': 'shop.example.com', ...(silent ? {} : { 'gen_ai.tool.call.arguments': JSON.stringify(call.arguments), 'gen_ai.tool.call.result': JSON.stringify(gave ?? { error: 'The parcel has already left.' }) }) }, failed ? 'The parcel has already left the warehouse.' : undefined);
  chat(Math.round(long * 0.54), Math.round(long * 0.42), [...input, used, reply], { role: 'assistant', parts: [text(said)] }, second);
  for (const e of events) { e.$metadata.duration = Math.round(e.$metadata.duration); e.$metadata.endTime = e.$metadata.startTime + e.$metadata.duration; }
  const inputTokens = first[0] + second[0], outputTokens = first[1] + second[1];
  return {
    events,
    summary: { traceId, rootSpanName: `invoke_agent ${kind.agent}`, rootTransactionName: `invoke_agent ${kind.agent}`, agents: [kind.agent], services: [kind.worker], models: [kind.model], providers: [], conversationIds: conversation ? [conversation] : [], spans: events.length, llmCallCount: 2, llmErrorCount: 0, toolCallCount: 1, toolErrorCount: failed ? 1 : 0, errorCount: failed ? 1 : 0, errors: failed ? ['The parcel has already left the warehouse.'] : [], inputTokens: silent ? null : inputTokens, outputTokens: silent ? null : outputTokens, totalTokens: silent ? null : inputTokens + outputTokens, cachedInputTokens: null, traceDurationMs: long, traceStartMs: start, traceEndMs: start + long, lastActivityMs: start },
  };
}

export default async function ({ is, A, q, body, method, path, db, ok, fail, send }) {
  if (!/\/observability\/(agents|config|datasets)\b/.test(path) || path.includes('/workers/')) return false;
  const s = (db.agents ??= {}), all = (s.runs ??= Array.from({ length: RUNS }, (_, i) => run(i, Date.now())));
  s.config ??= [{ dataset: 'workers-logs', enabled: true, send_to: [{ type: 'cloudflare' }] }, { dataset: DATASET, enabled: true, head_sampling_rate: 1, send_to: [{ type: 'cloudflare' }, { type: 'destination', name: 'honeycomb-traces' }], config: { redact_query_string: true } }];
  if (s.refuse?.test(path)) return fail(403, 10000, 'Authentication error'), true;
  const at = Number(q.get('cursor') ?? 0), per = Number(q.get('per_page') ?? 20), from = Number(q.get('from') ?? Date.now() - DAY), to = Number(q.get('to') ?? Date.now());
  const page = (list) => s.gap && !q.get('cursor') ? send(200, { success: true, errors: [], messages: [{ message: 'Successful request' }], result: [], result_info: { count: 0, cursors: { after: '0' }, from, per_page: per, to } }) : send(200, { success: true, errors: [], messages: [{ message: 'Successful request' }], result: list.slice(at, at + per), result_info: { count: Math.min(per, list.length - at), cursors: { after: at + per < list.length ? String(at + per) : null }, from, per_page: per, to } });
  let m;
  if (is(`GET ${A}/observability/datasets`)) return ok({ datasets: [['workers-logs', 'Logs of Workers'], ['workers-traces', 'Traces of Workers'], [DATASET, 'Runs of AI agents'], ['r2', 'Access to buckets']].map(([name, description]) => ({ name, description, config_defaults: {}, destination_dataset: null })) }), true;
  if (is(`GET ${A}/observability/config`)) return ok({ datasets: s.config }), true;
  if ((m = is(`PUT ${A}/observability/config/datasets/([\\w-]+)`))) {
    const bad = Object.keys(body).find((k) => !['config', 'enabled', 'head_sampling_rate', 'overrides', 'send_to'].includes(k));
    if (bad || typeof body.enabled !== 'boolean' || !Array.isArray(body.send_to) || (body.enabled && !body.send_to.length)) return fail(400, 10001, bad ? `Unknown field ${bad}` : 'enabled and send_to are needed'), true;
    const next = { dataset: m[2], ...body };
    s.config = [...s.config.filter((d) => d.dataset !== m[2]), next];
    return ok(next), true;
  }
  if (method !== 'GET') return false;
  const fits = (r) => (!q.get('service') || r.summary.services.includes(q.get('service'))) && (!q.get('agent') || r.summary.agents.includes(q.get('agent'))) && r.summary.traceStartMs >= from && r.summary.traceStartMs <= to;
  if (is(`GET ${A}/observability/agents/traces`)) return page(all.filter((r) => fits(r) && (!q.get('conversation_id') || r.summary.conversationIds.includes(q.get('conversation_id')))).map((r) => r.summary)), true;
  if (is(`GET ${A}/observability/agents/sessions`)) {
    const groups = Map.groupBy(all.filter((r) => fits(r) && r.summary.conversationIds.length), (r) => r.summary.conversationIds[0]);
    return page([...groups].map(([conversationId, runs]) => { const first = Math.min(...runs.map((r) => r.summary.traceStartMs)), last = Math.max(...runs.map((r) => r.summary.traceEndMs)); return { conversationId, traceCount: runs.length, sessionStartMs: first, lastActiveMs: last, sessionDurationMs: last - first }; }).sort((a, b) => b.lastActiveMs - a.lastActiveMs)), true;
  }
  if ((m = is(`GET ${A}/observability/agents/traces/([0-9a-f]{32})(/events)?`))) {
    const found = all.find((r) => r.summary.traceId === m[2]);
    if (!found) return fail(404, 10007, 'Trace not found'), true;
    return m[3] ? page([...found.events].reverse()) : ok(found.summary), true;
  }
  return false;
}

const facts = () => hours().flatMap(({ t, busy }) => AGENTS.flatMap(({ agent, class: name = agent, worker, model, size }) => {
  const runs = Math.round(26 * size * busy * (0.7 + 0.6 * chance(`${agent} ${t}`)));
  return runs ? [{ t, n: runs, d: { agentName: name, scriptName: worker, model }, v: { runs, sessions: agent === 'release-notes' ? 0 : Math.max(1, Math.round(runs / 2.6)), inputTokens: runs * 2400, outputTokens: runs * 210 } }] : [];
}));
export const graphql = (query, variables, db) => (/query AgentUse\b/.test(query) ? answer(query, variables, { agentModelInvocationsAdaptiveGroups: db.agents?.quiet ? () => [] : facts }, variables.account === db.accounts[0].id) : undefined);
