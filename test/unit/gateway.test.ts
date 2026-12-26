import { describe, expect, it, vi } from 'vitest';
import { SECTIONS } from '../../src/renderer/src/data/resources';
import {
  changesOf, csvOf, deleteOld, eventQuery, fieldMap, figureFilter, FORMS, fromEvent, fromLegacy, insights, isOf, labelsOf, lasting, legacyQuery, limitText, logFields, median, merge, readError, readHeaders, readPrompt, readReply, roomQuestion, sample,
  spanOf, storage, summary, textsOf, took, usd, usersOf, WAYS, whyEmpty, withSettings, type Gateway, type LegacyLog, type TelemetryEvent, type UserDay,
} from '../../src/renderer/src/lib/gateway';
import { formProblem, toForm } from '../../src/renderer/src/lib/resource';
import { problems } from '../mock/graphql.mjs';

const gateway: Gateway = { id: 'shop', internal_id: '0f3a', collect_logs: true, cache_ttl: 0, rate_limiting_interval: 0, rate_limiting_limit: 0 };
const edit = SECTIONS['ai-gateway'][0].edit!;

describe('figures of a gateway', () => {
  it('keeps small costs readable', () => expect([0, 0.00042, 0.0421, 0.5, 21.7, 1234.5, 0.0000001, null, undefined].map(usd)).toEqual(['$0.00', '$0.00042', '$0.042', '$0.50', '$21.70', '$1,235', 'under $0.000001', '\u2013', '\u2013']));
  it('says how long something took', () => expect([12.4, 999, 2600, 90_000, 7_200_000, null].map(took)).toEqual(['12 ms', '999 ms', '2.6 s', '1.5 min', '2 hours', '\u2013']));
  it('names a time without rounding it', () => expect([1, 45, 60, 90, 3600, 86_400, 172_800].map(lasting)).toEqual(['1 second', '45 seconds', '1 minute', '90 seconds', '1 hour', '1 day', '2 days']));
  it('adds up groups with the same name, largest first', () => {
    const g = (count: number, cost: number, model: string) => ({ count, sum: { cost, tokensIn: 1, tokensOut: 2, cachedRequests: 0, erroredRequests: 1 }, model });
    expect(merge([g(1, 0.5, 'a'), g(5, 1, 'b'), g(9, 1, 'a')], (x) => x.model)).toEqual([{ name: 'a', count: 10, sum: { cost: 1.5, tokensIn: 2, tokensOut: 4, cachedRequests: 0, erroredRequests: 2 } }, { name: 'b', count: 5, sum: { cost: 1, tokensIn: 1, tokensOut: 2, cachedRequests: 0, erroredRequests: 1 } }]);
  });
  it('sends filters as variables, and never as a part of the query', () => {
    const { declare, text, variables } = figureFilter([{ field: 'model', op: 'has', value: '50%_"}' }, { field: 'model', op: 'not', value: 'x' }, { field: 'status', op: 'over', value: '399' }, { field: 'label', op: 'is', value: 'team' }, { field: 'cached', op: 'is', value: '0' }]);
    expect(text).toBe(', AND: [{ model_like: $f0 }, { model_neq: $f1 }, { statusCode_gt: $f2 }, { metadataKeys_has: $f3 }, { cached: $f4 }]');
    expect(variables).toEqual({ f0: '%50\\%\\_"}%', f1: 'x', f2: 399, f3: 'team', f4: 0 });
    expect(problems(`query A($account: string!${declare}) { viewer { accounts(filter: { accountTag: $account }) { aiGatewayRequestsAdaptiveGroups(limit: 1, filter: { gateway: "a"${text} }) { count } } } }`, { account: 'a', ...variables })).toEqual([]);
    expect(figureFilter([])).toEqual({ declare: '', text: '', variables: {} });
  });
});

const old: LegacyLog = { id: 'L1', created_at: '2026-12-01T10:00:00Z', provider: 'openai', model: 'chat', duration: 900, status_code: 200, success: true, cached: false, cost: 0.01, tokens_in: 5, tokens_out: null, metadata: '{"team":"sales","n":2,"empty":null}', collect_log_payload: false };
const event = (source: unknown, meta = {}): TelemetryEvent => ({ timestamp: 1000, source, $metadata: { id: 'E1', ...meta } });

describe('stored requests', () => {
  it('reads the older storage', () => expect(fromLegacy(old)).toMatchObject({ id: 'L1', time: Date.parse('2026-12-01T10:00:00Z'), failed: false, cost: 0.01, tokensIn: 5, tokensOut: null, labels: [['team', 'sales'], ['n', '2']], texts: false }));
  it('reads an event, whatever it calls its fields', () => {
    const wanted = { id: 'E1', model: 'chat', provider: 'openai', status: 429, failed: true, cached: false, cost: 0.02, tokensIn: 7, tokensOut: 3, ms: 850 };
    expect(fromEvent(event({ gateway: 'shop', model: 'chat', provider: 'openai', statusCode: 429, cached: false, metrics: { cost: 0.02, durationMs: 850, tokensIn: 7, tokensOut: 3 } }))).toMatchObject(wanted);
    expect(fromEvent(event('{"Gateway":"shop","Model":"chat","Provider":"openai","StatusCode":429,"Cached":false,"Metrics":{"cost":0.02,"durationMs":850},"TokensIn":7,"TokensOut":3}'))).toMatchObject(wanted);
    expect(fromEvent(event({ 'gen_ai.request.model': 'auto', 'gen_ai.response.model': 'chat', 'gen_ai.model.provider': 'openai', 'gen_ai.usage.input_tokens': 7, 'gen_ai.usage.output_tokens': 3, 'gen_ai.usage.cost': 0.02 }, { statusCode: 429, duration: 850 }))).toMatchObject({ ...wanted, asked: 'auto' });
    expect(fromEvent(event({ cacheStatus: 'HIT', success: true, metadata: '{"team":"sales"}' }))).toMatchObject({ cached: true, failed: false, cost: null, tokensIn: null, labels: [['team', 'sales']] });
    expect(fromEvent(event({ error: 'timeout' }))).toMatchObject({ failed: true });
    expect(fromEvent(event('just words'))).toMatchObject({ id: 'E1', time: 1000, cost: null });
  });
  it('leaves prompts and answers out of a list', () => {
    const secret = event({ model: 'chat', requestBody: '{"messages":[{"role":"user","content":"my secret"}]}', responseBody: { text: 'my secret' } });
    expect(JSON.stringify(fromEvent(secret))).not.toContain('secret');
    expect(textsOf(secret.source)).toEqual({ request: { messages: [{ role: 'user', content: 'my secret' }] }, response: { text: 'my secret' } });
    expect(JSON.stringify(csvOf([fromEvent(secret)]))).not.toContain('secret');
  });
  it('finds the fields that can be asked for', () => {
    const map = fieldMap([{ key: '$metadata.statusCode', type: 'number' }, { key: 'requestBody.model', type: 'string' }, { key: 'model', type: 'string' }, { key: 'gatewayId', type: 'string' }, { key: 'metrics.durationMs', type: 'number' }, { key: 'cached', type: 'string' }, { key: '$workers.scriptName', type: 'string' }]);
    expect(map).toEqual({ gateway: { key: 'gatewayId', type: 'string' }, model: { key: 'model', type: 'string' }, status: { key: '$metadata.statusCode', type: 'number' }, ms: { key: 'metrics.durationMs', type: 'number' } });
    expect(logFields('workers_observability', map, { providers: [], models: ['chat'] }).map((f) => f.id)).toEqual(['result', 'model', 'status', 'ms']);
    expect(logFields('workers_observability', {}, { providers: [], models: [] })).toEqual([]);
    expect(logFields('legacy', {}, { providers: [], models: [] }).find((f) => f.id === 'provider')).toMatchObject({ ops: ['is'] });
  });
  it('asks the older storage only for what it understands', () => {
    expect(legacyQuery({ words: 'sales', from: 0, to: 86_400_000, filters: [{ field: 'result', op: 'is', value: '1' }, { field: 'cost', op: 'over', value: '0.5' }, { field: 'tokens', op: 'under', value: '100' }, { field: 'cached', op: 'is', value: '1' }, { field: 'rating', op: 'is', value: '-1' }, { field: 'model', op: 'is', value: 'chat' }] }, 3))
      .toEqual({ page: 3, per_page: 50, order_by: 'created_at', order_by_direction: 'desc', start_date: undefined, end_date: '1970-01-02T00:00:00.000Z', search: 'sales', success: false, min_cost: 0.5, max_total_tokens: 100, cached: true, feedback: -1, model: 'chat' });
  });
  it('asks Workers Observability for one gateway, by its name or its ID', () => {
    const map = fieldMap([{ key: 'gateway', type: 'string' }, { key: 'statusCode', type: 'number' }, { key: 'cached', type: 'boolean' }]), asked = { words: '', from: 1, to: 2, filters: [{ field: 'result', op: 'is', value: '0' }, { field: 'cached', op: 'is', value: '1' }, { field: 'cost', op: 'over', value: '1' }] as never };
    const body = eventQuery(map, gateway, asked, { offset: 'E9' });
    expect(body).toMatchObject({ view: 'events', limit: 50, offset: 'E9', timeframe: { from: 1, to: 2 }, parameters: { datasets: ['ai-gateway'] } });
    expect(body.parameters).not.toHaveProperty('needle');
    expect(body.parameters.filters).toEqual([
      { kind: 'group', filterCombination: 'or', filters: [{ kind: 'filter', key: 'gateway', operation: 'eq', type: 'string', value: 'shop' }, { kind: 'filter', key: 'gateway', operation: 'eq', type: 'string', value: '0f3a' }] },
      { kind: 'filter', key: 'statusCode', operation: 'lt', type: 'number', value: 400 }, { kind: 'filter', key: 'cached', operation: 'eq', type: 'boolean', value: true },
    ]);
    expect(eventQuery({}, gateway, { ...asked, filters: [] }).parameters).toMatchObject({ filters: [], needle: { value: 'shop' } });
    expect(eventQuery({}, gateway, { ...asked, filters: [] }, { one: 'E1', limit: 1 })).toMatchObject({ limit: 1, parameters: { filters: [{ key: '$metadata.id', value: 'E1' }] } });
  });
  it('tells gateways apart if no filter could', () => {
    expect([{ gateway: 'shop' }, { gw: 'shop' }, { meta: { gatewayId: '0f3a' } }, { gateway: 'other', provider: 'shop' }, { prompt: 'about the shop' }, 'shop'].map((s) => isOf(event(s), gateway))).toEqual([true, true, true, false, false, false]);
  });
  it('never answers just "nothing" when requests were counted', () => {
    expect(whyEmpty({ counted: 1480, collects: false, place: 'legacy', narrowed: false })).toMatchObject({ title: 'Logs are off', text: expect.stringContaining('1,480 requests') });
    expect(whyEmpty({ counted: 1480, collects: true, place: 'workers_observability', narrowed: false })).toMatchObject({ title: 'No request was stored', text: expect.stringContaining('older than your plan keeps them') });
    expect(whyEmpty({ counted: 0, collects: true, place: 'legacy', narrowed: false }).title).toBe('No requests in this period');
    expect(whyEmpty({ counted: 5, collects: false, place: 'legacy', narrowed: true }).title).toBe('No request matches');
  });
  it('checks a period', () => {
    const none = { from: '', to: '' }, now = Date.parse('2026-12-20T12:00');
    expect(spanOf('24h', none, 'legacy', now)).toEqual({ from: now - 86_400_000, to: now });
    expect(spanOf('all', none, 'legacy', now)).toEqual({ from: 0, to: now });
    expect(spanOf('own', none, 'legacy', now)).toContain('starts');
    expect(spanOf('own', { from: '2026-12-01T00:00', to: '' }, 'legacy', now)).toEqual({ from: Date.parse('2026-12-01T00:00'), to: now });
    expect(spanOf('own', { from: '2026-12-01T00:00', to: '2026-12-10T00:00' }, 'workers_observability', now)).toContain('7 days');
    expect(spanOf('own', { from: '2026-12-11T00:00', to: '2026-12-10T00:00' }, 'legacy', now)).toContain('before the end');
  });
});

describe('prompts and answers', () => {
  it('reads what apps send', () => {
    expect(readPrompt({ messages: [{ role: 'developer', content: 'Be kind' }, { role: 'user', content: [{ type: 'text', text: 'What is this?' }, { type: 'image_url', image_url: {} }] }, { role: 'assistant', content: null, tool_calls: [{ function: { name: 'search' } }] }] })).toEqual([{ role: 'system', text: 'Be kind' }, { role: 'user', text: 'What is this?', parts: ['Picture'] }, { role: 'assistant', text: '', parts: ['Uses the tool search'] }]);
    expect(readPrompt({ system: [{ type: 'text', text: 'Short' }], messages: [{ role: 'user', content: [{ type: 'tool_result', content: [{ type: 'text', text: '42' }] }] }] })).toEqual([{ role: 'system', text: 'Short' }, { role: 'user', text: '42', parts: ['Result of a tool'] }]);
    expect(readPrompt({ systemInstruction: { parts: [{ text: 'S' }] }, contents: [{ parts: [{ text: 'Hi' }] }, { role: 'model', parts: [{ text: 'Yes' }] }] })).toEqual([{ role: 'system', text: 'S' }, { role: 'user', text: 'Hi' }, { role: 'assistant', text: 'Yes' }]);
    expect(readPrompt({ model: 'a/b', input: { messages: [{ role: 'user', content: 'Hi' }] } })).toEqual([{ role: 'user', text: 'Hi' }]);
    expect(readPrompt({ instructions: 'S', input: [{ role: 'user', content: [{ type: 'input_text', text: 'Hi' }] }] })).toEqual([{ role: 'system', text: 'S' }, { role: 'user', text: 'Hi' }]);
    expect([{ prompt: 'A cat' }, { model: 'x', input: 'A dog' }].map(readPrompt)).toEqual([[{ role: 'user', text: 'A cat' }], [{ role: 'user', text: 'A dog' }]]);
    expect([{ model: 'v', text: ['a', 'b'] }, undefined, 5, [], ''].map(readPrompt)).toEqual([null, null, null, null, null]);
  });
  it('reads what models answer', () => {
    expect(readReply({ choices: [{ message: { content: 'Yes' }, finish_reason: 'length' }] })).toMatchObject({ text: 'Yes', cut: true });
    expect(readReply({ type: 'message', content: [{ type: 'thinking', thinking: 'Hm' }, { type: 'text', text: 'Yes' }, { type: 'tool_use', name: 'search' }], stop_reason: 'end_turn' })).toMatchObject({ text: 'Yes', thinking: 'Hm', cut: false, parts: ['Uses the tool search'] });
    expect(readReply({ candidates: [{ content: { parts: [{ text: 'Yes' }] }, finishReason: 'STOP' }] })).toMatchObject({ text: 'Yes' });
    expect(readReply({ success: true, result: { response: 'Yes' } })).toMatchObject({ text: 'Yes' });
    expect(readReply({ choices: [{ message: { content: null, tool_calls: [{ function: { name: 'search' } }] } }] })).toMatchObject({ parts: ['Uses the tool search'] });
    expect([{ data: [[1, 2]] }, { error: { message: 'no' } }, undefined].map(readReply)).toEqual([null, null, null]);
  });
  it('puts a streamed answer together', () => {
    expect(readReply('data: {"choices":[{"delta":{"content":"He"}}]}\n\ndata: {"choices":[{"delta":{"content":"llo"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n')).toMatchObject({ text: 'Hello', cut: false });
    expect(readReply('event: content_block_delta\ndata: {"type":"content_block_delta","delta":{"type":"text_delta","text":"Hi"}}\n')).toMatchObject({ text: 'Hi' });
    expect(readReply({ streamed_data: [{ response: 'A' }, { response: 'B' }] })).toMatchObject({ text: 'AB' });
  });
  it('shows the words of an error', () => expect([{ error: { message: 'Too many' } }, { errors: [{ message: 'Bad key' }] }, { error: 'plain' }, [{ error: { message: 'G' } }], { choices: [] }].map(readError)).toEqual(['Too many', 'Bad key', 'plain', 'G', null]));
  it('reads labels as an object or as text', () => expect([{ a: 1 }, '{"a":{"b":2}}', 'no', '[1]', null].map(labelsOf)).toEqual([[['a', '1']], [['a', '{"b":2}']], [], [], []]));
});

it('writes code for one gateway, and never a token', () => {
  for (const [way] of WAYS) expect(sample(way, 'ACCOUNT', 'shop')).toContain('shop');
  for (const way of ['openai', 'anthropic', 'curl'] as const) expect(sample(way, 'ACCOUNT', 'shop')).toMatch(/accounts\/ACCOUNT\/ai\/v1[\s\S]*cf-aig-gateway-id|cf-aig-gateway-id[\s\S]*ACCOUNT/);
});

describe('users of a gateway', () => {
  const row = (userId: string, date: string, spend: number, requests: number, topModel = 'm', extra = {}): UserDay => ({ sum: { spend, requests, sessions: 1, totalTokens: 10, abnormalSessionCount: 0, ...extra }, dimensions: { userId, commonName: userId && `${userId}@example.com`, date, topModel, topProvider: 'p', flagAbnormalCost: 0 } });
  const rows = [row('a', '2026-12-01', 1, 10), row('a', '2026-12-03', 5, 10, 'big'), row('b', '2026-12-02', 1, 70), row('c', '2026-12-02', 2, 5, 'm', { abnormalSessionCount: 1 }), row('', '2026-12-02', 9, 5)];
  it('are put together from their days, and requests without a name belong to nobody', () => {
    const users = usersOf(rows);
    expect(users.map((u) => u.id)).toEqual(['a', 'c', 'b']);
    expect(users[0]).toMatchObject({ name: 'a@example.com', named: false, spend: 6, requests: 20, sessions: 2, days: 2, last: '2026-12-03', model: 'big' });
  });
  it('are worth a look if they cost twice the median, or something was unusual', () => {
    const found = insights(usersOf(rows), rows);
    expect(found).toMatchObject({ requests: 100, spend: 18, medianSpend: 2, coverage: 95 });
    expect([...found.review]).toEqual(['a', 'c']);
    expect(found.busiest).toBeCloseTo((70 / 95) * 100);
    expect(insights([], [row('', '2026-12-02', 9, 5)])).toMatchObject({ medianSpend: null, coverage: 0, busiest: null });
    expect(insights([], []).coverage).toBeNull();
  });
  it('have a median', () => expect([[], [3], [4, 1], [9, 1, 5]].map(median)).toEqual([null, 3, 2.5, 5]));
});

describe('settings of a gateway', () => {
  const now = { ...gateway, authentication: true, created_at: 'x', modified_at: 'y', guardrails: { prompt: { P1: 'BLOCK' } }, log_classification: true, cache_ttl: 60, retry_max_attempts: 3, spend_limits: { a: 1 }, zdr: null };
  it('sends everything back, because Cloudflare replaces the gateway', () => {
    expect(withSettings(now, { cache_ttl: 300 }, edit)).toEqual({ collect_logs: true, authentication: true, guardrails: { prompt: { P1: 'BLOCK' } }, log_classification: true, cache_ttl: 300, rate_limiting_interval: 0, rate_limiting_limit: 0, retry_max_attempts: 3, spend_limits: { a: 1 } });
    expect(withSettings({ ...now, cache_ttl: null }, {}, edit)).toMatchObject({ cache_ttl: null });
  });
  it('stops to sort conversations together with the logs', () => expect(withSettings(now, { collect_logs: false }, edit)).toMatchObject({ collect_logs: false, log_classification: false }));
  it('clears retries', () => expect(withSettings(now, FORMS.retries.change({ attempts: '0' }), edit)).toMatchObject({ retry_max_attempts: null }));

  const send = (name: keyof typeof FORMS, g: Partial<Gateway>, values: Record<string, string | boolean>) => {
    const { fields, start, change } = FORMS[name], row = start({ ...gateway, ...g }), form = { ...toForm(fields, row), ...values };
    expect(formProblem(fields, form, 'edit', row)).toBeNull();
    return changesOf({ ...gateway, ...g }, change(form));
  };
  it('has forms that change only what was touched', () => {
    for (const name of Object.keys(FORMS) as (keyof typeof FORMS)[]) expect(send(name, { log_management: 20_000, log_management_strategy: 'DELETE_OLDEST', rate_limiting_technique: 'fixed', retry_backoff: null }, {}), name).toEqual({});
    expect(send('cache', { cache_ttl: 90 }, {})).toEqual({});
    expect(send('cache', { cache_ttl: 90 }, { cache: '3600' })).toEqual({ cache_ttl: 3600 });
    expect(send('cache', {}, { cache: 'own', cache_own: '45' })).toEqual({ cache_ttl: 45 });
    expect(send('limit', {}, { limited: true, requests: '20', window: 'own', window_own: '90' })).toEqual({ rate_limiting_limit: 20, rate_limiting_interval: 90, rate_limiting_technique: 'fixed' });
    expect(send('limit', { rate_limiting_limit: 20, rate_limiting_interval: 60 }, { limited: false })).toEqual({ rate_limiting_limit: 0, rate_limiting_interval: 0 });
    expect(send('retries', {}, { attempts: '2', delay: '250', backoff: 'linear' })).toEqual({ retry_max_attempts: 2, retry_delay: 250, retry_backoff: 'linear' });
  });
  it('sends no limit for logs that nobody chose', () => {
    // A gateway without a limit of its own shows an empty form, and what stays empty is not sent.
    expect(FORMS.storage.start(gateway)).toEqual({ most: '', full: '' });
    expect(send('storage', {}, {})).toEqual({});
    expect(send('storage', {}, { full: 'DELETE_OLDEST' })).toEqual({ log_management_strategy: 'DELETE_OLDEST' });
    expect(send('storage', {}, { most: '20000', full: 'STOP_INSERTING' })).toEqual({ log_management: 20_000, log_management_strategy: 'STOP_INSERTING' });
    expect(send('storage', { log_management: 20_000, log_management_strategy: 'DELETE_OLDEST' }, { most: '' })).toEqual({ log_management: null });
    expect(() => FORMS.storage.change({ most: '20000', full: '' })).toThrow('when it is full');
  });
  it('asks before a new limit deletes logs', () => {
    const ask = (now: Partial<Gateway>, change: Partial<Gateway>, rows?: number | null) => roomQuestion({ ...gateway, ...now }, change, rows);
    const stops = { log_management: 1_000_000, log_management_strategy: 'STOP_INSERTING' as const }, deletes = { ...stops, log_management_strategy: 'DELETE_OLDEST' as const };
    expect(ask(stops, { log_management_strategy: 'DELETE_OLDEST', log_management: 100_000 }, 400_000)).toMatch(/^About 400,000 logs are stored, and there is room for 100,000\. Cloudflare deletes the oldest ones/);
    expect(ask(deletes, { log_management: 100_000 }, null)).toMatch(/^It is not known how many logs are stored\. If there are more than 100,000: Cloudflare deletes/);
    // Nothing is lost if they fit, if new ones are refused, or if the same was deleted before.
    expect([ask(stops, { log_management_strategy: 'DELETE_OLDEST' }, 400_000), ask(stops, { log_management: 100_000 }, 400_000), ask(deletes, { log_management: 2_000_000 }, null), ask({}, { log_management_strategy: 'DELETE_OLDEST' }), ask(deletes, { cache_ttl: 60 }, null)]).toEqual([undefined, undefined, undefined, undefined, undefined]);
  });
  it('refuses numbers that Cloudflare refuses', () => {
    expect(() => FORMS.retries.change({ attempts: '2', delay: '60001', backoff: 'linear' })).toThrow('60,000');
    expect(() => FORMS.storage.change({ most: '9999', full: 'DELETE_OLDEST' })).toThrow('10,000');
    expect(() => FORMS.limit.change({ limited: true, requests: '1.5', window: '60', technique: 'fixed' })).toThrow('whole number');
    expect(() => FORMS.cache.change({ cache: 'own', cache_own: '' })).toThrow('whole number');
  });
  it('says what a gateway does in one line', () => {
    expect(summary(gateway)).toBe('Keeps logs, no cache, no request limit');
    expect(summary({ ...gateway, collect_logs: false, cache_ttl: 3600, rate_limiting_limit: 120, rate_limiting_interval: 60 })).toBe('Keeps no logs, caches answers for 1 hour, at most 120 requests per minute');
    expect(limitText({ rate_limiting_limit: 5, rate_limiting_interval: 600 })).toBe('5 requests every 10 minutes');
  });
  it('reads headers', () => {
    expect(readHeaders('Authorization: Bearer a:b\n\nX-Team: ops ')).toEqual({ Authorization: 'Bearer a:b', 'X-Team': 'ops' });
    for (const wrong of ['no colon', ': value', 'Name:', 'Bad name: x']) expect(() => readHeaders(wrong)).toThrow('Name: value');
  });
  it('knows when the room for logs ends', () => {
    expect(storage(95, { log_management: 100, log_management_strategy: 'STOP_INSERTING' })).toEqual({ limit: 100, full: false, near: true, stops: true });
    expect(storage(100, { log_management: 100, log_management_strategy: 'DELETE_OLDEST' })).toMatchObject({ full: true, stops: false });
    expect(storage(5, {})).toMatchObject({ limit: null, full: false });
  });
});

describe('deleting old logs', () => {
  const day = 86_400_000;
  /** Logs as their times, oldest first. */
  const logs = (list: number[]) => ({ list, count: vi.fn(async () => list.filter((t) => t < 10 * day).length), timeOf: vi.fn(async (n: number) => list[n - 1]), remove: vi.fn(async (n: number) => { list.splice(0, n); }) });
  it('stops at the chosen time', async () => {
    const api = logs([1, 2, 3, 11, 12].map((d) => d * day)), seen: number[] = [];
    expect(await deleteOld(api, 10 * day, (n) => seen.push(n))).toBe(3);
    expect(api.list).toEqual([11 * day, 12 * day]);
    expect(seen).toEqual([3]);
  });
  it('goes on until all are gone', async () => {
    const api = logs(Array.from({ length: 23_000 }, () => day));
    expect(await deleteOld(api, 10 * day, () => {})).toBe(23_000);
    expect(api.remove.mock.calls.map(([n]) => n)).toEqual([10_000, 10_000, 3000]);
  });
  it('deletes nothing if the count does not fit the logs', async () => {
    const api = logs([1, 2, 11, 12].map((d) => d * day));
    api.count.mockResolvedValue(3);
    await expect(deleteOld(api, 10 * day, () => {})).rejects.toThrow('no more were deleted');
    expect(api.remove).not.toHaveBeenCalled();
  });
  it('does not go round in circles', async () => {
    const api = logs([1, 2].map((d) => d * day));
    api.remove.mockResolvedValue(undefined);
    await expect(deleteOld(api, 10 * day, () => {})).rejects.toThrow('still reports 2');
    expect(api.remove).toHaveBeenCalledTimes(1);
  });
});
