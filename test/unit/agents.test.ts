import { describe, expect, it } from 'vitest';
import { agentDataset, agentLines, agentSteps, attribute, messagesOf, saidIn, tokensOf, tracingBody, type AgentUse } from '../../src/renderer/src/lib/agents';
import type { TelemetryEvent } from '../../src/renderer/src/lib/observability';

let n = 0;
const span = (id: string, parent: string | undefined, name: string, source: object, at = n++, more: object = {}): TelemetryEvent => ({ timestamp: at, source, $metadata: { id, spanId: id, parentSpanId: parent, spanName: name, startTime: at, endTime: at + 5, duration: 5, spanStatus: 'ok', ...more } }) as never;
const say = (role: string, content: string) => ({ role, parts: [{ type: 'text', content }] });
const chat = (id: string, parent: string, input: object[], output: object[], more: object = {}) => span(id, parent, 'chat m', { 'gen_ai.operation.name': 'chat', 'gen_ai.response.model': '@cf/meta/llama', 'gen_ai.input.messages': JSON.stringify(input), 'gen_ai.output.messages': JSON.stringify(output), ...more });

describe('attributes', () => {
  it.each([[{ 'gen_ai.agent.name': 'a' }], [{ gen_ai: { agent: { name: 'a' } } }], [{ attributes: { 'gen_ai.agent.name': 'a' } }]])('are found in %j', (source) => expect(attribute(source, 'gen_ai.agent.name')).toBe('a'));
  it.each([['text'], [null], [undefined], [{ gen_ai: 'x' }], [{}]])('are missing in %j', (source) => expect(attribute(source, 'gen_ai.agent.name')).toBeUndefined());
});

describe('messages', () => {
  it('are read from text and from lists', () => {
    const list = [say('user', 'Hello')], read = [{ role: 'person', parts: [{ kind: 'text', text: 'Hello' }] }];
    expect(messagesOf(JSON.stringify(list))).toEqual(read);
    expect(messagesOf(list)).toEqual(read);
    expect(messagesOf([{ role: 'user', content: 'Hello' }])).toEqual(read);
  });
  it('know tools, thoughts and what they cannot show', () => {
    const [m] = messagesOf([{ role: 'assistant', parts: [{ type: 'reasoning', content: 'Hm' }, { type: 'tool_call', name: 'find', arguments: '{"a":1}' }, { type: 'tool_call_response', response: { ok: true } }, { type: 'blob', data: 'x' }, { type: 'reasoning', content: '' }] }]);
    expect(m.parts.map((p) => [p.kind, p.name])).toEqual([['thought', undefined], ['call', 'find'], ['answer', undefined], ['other', undefined]]);
    expect(m.parts[1].text).toBe('{\n  "a": 1\n}');
  });
  it.each(['no json', '', null, undefined, 5, [null, 3, {}]])('are none in %j', (value) => expect(messagesOf(value)).toEqual([]));
});

describe('what was said', () => {
  it('has every message once, although each call of a model gets all of them', () => {
    const q = say('user', 'One?'), a = say('assistant', 'One.'), q2 = say('user', 'Two?'), a2 = say('assistant', 'Two.');
    const { said } = saidIn([span('r', undefined, 'invoke_agent x', { 'gen_ai.operation.name': 'invoke_agent', 'gen_ai.agent.name': 'x' }), chat('1', 'r', [q], [{ ...a, finish_reason: 'stop' }]), chat('2', 'r', [q, a, q2], [a2])]);
    expect(said).toHaveLength(1);
    expect(said[0].agent).toBe('x');
    expect(said[0].messages.map((m) => m.parts[0].text)).toEqual(['One?', 'One.', 'Two?', 'Two.']);
  });
  it('keeps a word that a person says twice', () => {
    const yes = say('user', 'Yes'), ok = say('assistant', 'Fine.');
    expect(saidIn([chat('1', '', [yes], [ok]), chat('2', '', [yes, ok, yes], [ok])]).said[0].messages.map((m) => m.parts[0].text)).toEqual(['Yes', 'Fine.', 'Yes', 'Fine.']);
  });
  it('keeps agents that help another one apart', () => {
    const agent = (name: string) => ({ 'gen_ai.operation.name': 'invoke_agent', 'gen_ai.agent.name': name });
    const { said } = saidIn([span('a', undefined, '', agent('main')), chat('1', 'a', [say('user', 'Q')], []), span('b', '1', '', agent('helper')), chat('2', 'b', [say('user', 'Sub')], [])]);
    expect(said.map((s) => [s.agent, s.messages.length])).toEqual([['main', 1], ['helper', 1]]);
  });
  it('lists tools with what they got and gave, and leaves out approvals', () => {
    const { tools } = saidIn([span('t', undefined, 'execute_tool find', { 'gen_ai.operation.name': 'execute_tool', 'gen_ai.tool.call.arguments': '{"a":1}', 'gen_ai.tool.call.result': 'done' }, 1, { spanStatus: 'error', spanStatusMessage: 'No' }), span('p', 't', 'tool_approval find', { 'gen_ai.operation.name': 'execute_tool' })]);
    expect(tools).toEqual([{ id: 't', name: 'find', ms: 5, failed: true, message: 'No', takes: '{\n  "a": 1\n}', gives: 'done' }]);
  });
  it('does not go round in circles', () => expect(saidIn([chat('1', '2', [say('user', 'Q')], []), chat('2', '1', [], [])]).said).toHaveLength(1));
});

describe('the timeline', () => {
  it('has names and numbers but no texts', () => {
    const { steps } = agentSteps([span('r', undefined, 'invoke_agent x', { 'gen_ai.operation.name': 'invoke_agent', 'gen_ai.agent.name': 'x' }, 0), chat('1', 'r', [say('user', 'secret words')], [say('assistant', 'more secret words')], { 'gen_ai.usage.input_tokens': 12, 'gen_ai.system_instructions': 'secret rules' })]);
    expect(steps.map((s) => [s.kind, s.name, s.depth])).toEqual([['worker', 'x', 0], ['call', 'llama', 1]]);
    expect(JSON.stringify(steps)).not.toContain('secret');
    expect(steps[1].details).toContainEqual(['Tokens read', '12']);
  });
});

describe('figures', () => {
  const use = (agentName: string, scriptName: string, input: number, model?: string): AgentUse => ({ dimensions: { agentName, scriptName, model }, sum: { inputTokens: input, outputTokens: 1 }, uniq: { runs: 2, sessions: 1 } });
  it('are one line for each agent of each Worker', () => {
    const lines = agentLines([use('a', 'w1', 5), use('a', 'w2', 50)], [use('a', 'w1', 1, 'small'), use('a', 'w1', 4, 'big'), use('a', 'w2', 50, 'big')]);
    expect(lines.map((l) => [l.worker, l.models, l.input])).toEqual([['w2', ['big'], 50], ['w1', ['big', 'small'], 5]]);
  });
  it('do not count what nobody knows as zero', () => { expect(tokensOf([{ traceId: 'a', totalTokens: null }])).toBeNull(); expect(tokensOf([{ traceId: 'a', totalTokens: null }, { traceId: 'b', totalTokens: 4 }])).toBe(4); });
});

describe('recording', () => {
  it('is found only if one kind of data is meant for agents', () => expect([['workers-logs', 'workers-agents'], ['workers-logs'], ['agents-a', 'agents-b']].map(agentDataset)).toEqual(['workers-agents', null, null]));
  it('keeps everything that the app does not show', () => {
    const now = { dataset: 'x', enabled: true, head_sampling_rate: 0.5, send_to: [{ type: 'destination', name: 'd' }], config: { redact_query_string: true }, overrides: [{ match: { resources: ['w'] } }] };
    expect(tracingBody(now, { enabled: false })).toEqual({ enabled: false, head_sampling_rate: 0.5, send_to: now.send_to, config: now.config, overrides: now.overrides });
  });
  it('goes to Cloudflare if it was never set', () => expect(tracingBody(undefined, { enabled: true })).toEqual({ enabled: true, send_to: [{ type: 'cloudflare' }] }));
});
