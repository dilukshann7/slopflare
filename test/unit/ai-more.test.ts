import { describe, expect, it } from 'vitest';
import { linkOf, pictureIn, pictureOf, plan, readAnswer, soundOf } from '../../src/renderer/src/lib/ai';
import { asModel, authorName, authorsOf, fillAccount, findListed, isHosted, kindsOf, leadPrices, onlyOwnKey, ownSamples, price, pricesOf, samplesOf, type Listed } from '../../src/renderer/src/lib/ai-catalog';
import { beyond, byModel, FREE_NEURONS, lastDays, neuronsOn, untilReset, type Failed, type Use } from '../../src/renderer/src/lib/neurons';

const NOON = Date.parse('2026-12-10T12:00:00Z');
const use = (date: string, modelId: string, totalNeurons: number, count = 1): Use => ({ count, sum: { totalNeurons, totalInputTokens: count * 10, totalOutputTokens: count * 2, totalInferenceTimeMs: count * 500 }, dimensions: { date, modelId } });

describe('neurons of Workers AI', () => {
  it('counts days in UTC, today at the end', () => {
    expect(lastDays(3, NOON)).toEqual(['2026-12-08', '2026-12-09', '2026-12-10']);
    expect(neuronsOn([use('2026-12-10', 'a', 5), use('2026-12-10', 'b', 6), use('2026-12-09', 'a', 100)], '2026-12-10')).toBe(11);
  });
  it('charges each day by itself', () => {
    const rows = [use('2026-12-08', 'a', FREE_NEURONS + 2000), use('2026-12-09', 'a', 10), use('2026-12-10', 'a', 6000), use('2026-12-10', 'b', 5000)];
    const over = beyond(rows, lastDays(3, NOON));
    expect(over).toMatchObject({ neurons: 3000, days: 2 });
    expect(over.cost).toBeCloseTo(0.033);
    expect(beyond(rows, ['2026-12-09'])).toEqual({ neurons: 0, days: 0, cost: 0 });
  });
  it('adds up each model, also one that only failed', () => {
    const failed: Failed[] = [{ count: 3, dimensions: { date: '2026-12-10', modelId: 'c' } }, { count: 1, dimensions: { date: '2026-12-10', modelId: 'a' } }, { count: 9, dimensions: { date: '2026-11-01', modelId: 'a' } }];
    expect(byModel([use('2026-12-09', 'a', 10, 2), use('2026-12-10', 'a', 20, 2), use('2026-12-10', 'b', 90), use('2026-11-01', 'a', 1000)], failed, lastDays(3, NOON))).toEqual([
      { id: 'b', requests: 1, failed: 0, neurons: 90, input: 10, output: 2, time: 500 }, { id: 'a', requests: 4, failed: 1, neurons: 30, input: 40, output: 8, time: 500 }, { id: 'c', requests: 0, failed: 3, neurons: 0, input: 0, output: 0, time: null },
    ]);
  });
  it.each([['2026-12-10T18:48:00Z', '5 h 12 min'], ['2026-12-10T23:00:00Z', '1 h'], ['2026-12-10T23:59:40Z', '1 min']])('at %s the free part starts again in %s', (at, text) => expect(untilReset(Date.parse(at))).toBe(text));
});

const listed = (model_id: string, extra: Partial<Listed> = {}): Listed => ({ model_id, name: model_id.split('/').at(-1)!, author: model_id.split('/')[0], description: '', modality: 'text-generation', task: 'text-generation', ...extra });
const provider = (byok_only: boolean, value?: number) => ({ provider: 'openai', byok_only, rates: value === undefined ? null : [{ key: 'standard', label: 'Standard', description: null, rates: [{ key: 'input', label: 'Input', unit: 'per 1M tokens', value }, { key: 'output', label: 'Output', unit: null, value: value * 4 }] }] });

describe('models of other providers', () => {
  it('shows the price of questions and answers first, not of the cache', () => expect(leadPrices(listed('x/a', { model_providers: [{ provider: 'x', byok_only: false, rates: [{ key: null, label: null, description: null, rates: [{ key: 'input', label: 'Input', unit: null, value: 1 }, { key: 'cached', label: 'Cached input', unit: null, value: 0.1 }, { key: 'output', label: 'Output', unit: null, value: 4 }] }] }] })).map((p) => p.amount)).toEqual(['$1.00', '$4.00']));
  it('tells them from those that run on Cloudflare', () => expect(['@cf/a/b', '@hf/a/b', 'openai/x'].map(isHosted)).toEqual([true, true, false]));
  it('writes prices with every digit', () => expect([price(3), price(0.000015), price(0.15)]).toEqual(['$3.00', '$0.000015', '$0.15']));
  it('reads prices, and says when there are none', () => {
    const model = listed('openai/a', { model_providers: [provider(true), provider(false, 2.5)] });
    expect(leadPrices(model)).toEqual([{ amount: '$2.50', unit: 'input, per 1M tokens' }, { amount: '$10.00', unit: 'output' }]);
    expect(pricesOf(model).map((p) => [p.byok, p.groups.length])).toEqual([[true, 0], [false, 1]]);
    expect(leadPrices(listed('x/a'))).toEqual([]);
    expect([onlyOwnKey(model), onlyOwnKey(listed('x/a')), onlyOwnKey(listed('x/a', { model_providers: [provider(true)] }))]).toEqual([false, false, true]);
  });
  it('finds and counts them', () => {
    const all = [listed('openai/chat', { description: 'Quick answers' }), listed('openai/paint', { modality: 'text-to-image' }), listed('anthropic/writer')];
    expect(findListed(all, { text: 'OPENAI quick', author: '', kind: '' }).map((m) => m.model_id)).toEqual(['openai/chat']);
    expect(findListed(all, { text: '', author: 'openai', kind: 'text-to-image' }).map((m) => m.model_id)).toEqual(['openai/paint']);
    expect(authorsOf(all)[0]).toEqual(['openai', 2]);
    expect(kindsOf(all)).toHaveLength(2);
    expect([authorName(null), authorName('some-lab')]).toEqual(['Other', 'Some lab']);
    expect(asModel(all[0])).toMatchObject({ name: 'openai/chat', task: { name: 'text-generation' } });
  });
});

describe('code for a model', () => {
  it('fills in the account, and never a token', () => {
    const code = fillAccount('curl https://api.cloudflare.com/client/v4/accounts/$CLOUDFLARE_ACCOUNT_ID/ai/run/x -H "Bearer $CLOUDFLARE_API_TOKEN" /accounts/{account_id}/ ${ACCOUNT_ID}', 'abc');
    expect(code).toBe('curl https://api.cloudflare.com/client/v4/accounts/abc/ai/run/x -H "Bearer $CLOUDFLARE_API_TOKEN" /accounts/abc/ abc');
  });
  it('leaves out examples without code', () => {
    const samples = samplesOf({ examples: [{ name: 'None', code_snippets: [] }, { name: 'One', input: {}, code_snippets: [{ label: 'cURL', code: 'accounts/$ACCOUNT_ID' }] }] }, 'abc');
    expect(samples).toHaveLength(1);
    expect(samples[0].snippets[0].code).toBe('accounts/abc');
    expect(samplesOf(null, 'abc')).toEqual([]);
  });
  it('writes its own if there is none, for both kinds of models', () => {
    const [{ snippets: own }] = ownSamples('@cf/a/b', { prompt: "It's" }, 'abc'), [{ snippets: other }] = ownSamples('openai/x', { prompt: 'Hi' }, 'abc');
    expect(own[1].code).toContain('/accounts/abc/ai/run/@cf/a/b');
    expect(own[1].code).toContain("It'\\''s");
    expect(own[0].code).not.toContain('gateway');
    expect(other[1].code).toMatch(/\/accounts\/abc\/ai\/run \\/);
    expect(JSON.parse(other[1].code.match(/--data '([\s\S]*)'$/)![1])).toEqual({ model: 'openai/x', input: { prompt: 'Hi' } });
    expect(other[0].code).toContain("{ gateway: { id: 'default' } }");
  });
});

describe('answers of other providers', () => {
  it('reads those of Anthropic and Google', () => {
    expect(readAnswer({ content: [{ type: 'thinking', thinking: 'Hm.' }, { type: 'text', text: 'Hello' }], stop_reason: 'max_tokens', usage: { input_tokens: 3, output_tokens: 1 } })).toMatchObject({ text: 'Hello', thinking: 'Hm.', cut: true });
    expect(readAnswer({ candidates: [{ content: { parts: [{ text: 'Hel' }, { text: 'lo' }] }, finishReason: 'STOP' }] })).toMatchObject({ text: 'Hello', cut: false });
  });
  it('knows where a file is that a model keeps elsewhere', () => {
    expect(linkOf({ image: 'https://example.com/a.png' })).toBe('https://example.com/a.png');
    expect(linkOf({ images: [{ url: 'https://example.com/b.png' }] })).toBe('https://example.com/b.png');
    for (const none of [{ image: 'AAAA' }, { url: 'http://example.com' }, { url: 'javascript:alert(1)' }, null]) expect(linkOf(none)).toBeNull();
  });
  it('never loads a picture from another address', () => expect(pictureOf({ image: 'https://example.com/a.png' })).toBeNull());
  it('shows a picture that came as a file, and offers sound that came as text', () => {
    expect(pictureIn({ contentType: 'image/jpeg; charset=binary', base64: 'AAAA' })).toEqual({ src: 'data:image/jpeg;base64,AAAA', type: 'jpg' });
    expect(pictureIn({ contentType: 'audio/mpeg', base64: 'AAAA' })).toBeNull();
    expect(soundOf({ audio: `UklGR${'A'.repeat(300)}` })?.type).toBe('wav');
    expect(soundOf({ audio: 'https://example.com/a.mp3' })).toBeNull();
    expect(soundOf({ text: 'x' })).toBeNull();
  });
  it('keeps to the longest answer that the form allows', () => expect(plan('Text Generation', { input: { properties: { messages: { type: 'array' }, max_tokens: { type: 'integer' } }, required: ['messages', 'max_tokens'] } }).mode).toBe('chat'));
});
