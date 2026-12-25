import { describe, expect, it } from 'vitest';
import { accepts, blocks, facts, findModels, labelsOf, modelPath, pictureOf, plan, property, readAnswer, sample, shorten, similarity, spans, tasksOf, tokens, variants, vectorsOf, type Model, type Schema } from '../../src/renderer/src/lib/ai';
import { buildUrl } from '../../src/main/client';

const model = (name: string, task?: string, properties: [string, unknown][] = []): Model => ({ name, description: 'Made for tests', task: task ? { name: task } : null, properties: properties.map(([property_id, value]) => ({ property_id, value })) });

describe('the catalogue', () => {
  it('reads context, prices and features from the properties', () => {
    const f = facts(model('@cf/a/b', 'Text Generation', [['context_window', '24000'], ['function_calling', 'true'], ['beta', 'false'], ['price', [{ unit: 'per M input tokens', price: 0.0118, currency: 'USD' }, { unit: 'per tile', price: 0.0000528, currency: 'USD' }]]]));
    expect(f).toMatchObject({ context: 24000, features: ['Function calling'], beta: false });
    expect(f.prices).toEqual([{ amount: '$0.0118', unit: 'per M input tokens' }, { amount: '$0.0000528', unit: 'per tile' }]);
  });
  it('shows nothing that is missing or has another shape', () => {
    expect(facts(model('@cf/a/b', undefined, [['context_window', ''], ['price', 'free'], ['terms', 'javascript:alert(1)'], ['planned_deprecation_date', 'soon']]))).toEqual({ context: undefined, prices: [], features: [], beta: false, ends: undefined, terms: undefined });
    expect(facts({ name: 'x' }).prices).toEqual([]);
  });
  it('counts tasks and finds models by every word', () => {
    const all = [model('@cf/meta/llama', 'Text Generation'), model('@cf/qwen/coder', 'Text Generation'), model('@cf/baai/bge', 'Text Embeddings'), model('@cf/x/y')];
    expect(tasksOf(all)).toEqual([['Text Generation', 2], ['Text Embeddings', 1]]);
    expect(findModels(all, 'LLAMA generation', '').map((m) => m.name)).toEqual(['@cf/meta/llama']);
    expect(findModels(all, '', 'Text Embeddings')).toHaveLength(1);
  });
  it.each([[512, '512'], [32768, '33k'], [999_999, '1M'], [1_048_576, '1M'], [1_500_000, '1.5M']])('writes %i tokens as %s', (n, text) => expect(tokens(n)).toBe(text));
  it('gives a path that the bridge accepts and leaves as it is', () => {
    const path = `/accounts/${'a'.repeat(32)}/ai/run/${modelPath('@cf/meta/llama-3.3-70b-instruct-fp8-fast')}`;
    expect(buildUrl('https://api.example.com/client/v4', path).pathname.endsWith('/ai/run/@cf/meta/llama-3.3-70b-instruct-fp8-fast')).toBe(true);
    expect(modelPath('@cf/a/b?c#d')).toBe('@cf/a/b%3Fc%23d');
  });
});

const text: Schema = { type: 'string' };
const prompt: Schema = { title: 'Prompt', properties: { prompt: text, max_tokens: { type: 'integer', default: 256 } }, required: ['prompt'] };
const messages: Schema = { title: 'Messages', properties: { messages: { type: 'array', items: { properties: { role: text, content: text }, required: ['role', 'content'] } }, temperature: { anyOf: [{ type: 'number', minimum: 0, maximum: 2 }, { type: 'null' }], default: 1 } }, required: ['messages'] };
const object: Schema = { type: 'object', contentType: 'application/json' };

describe('choosing the form', () => {
  it('uses the input with messages for a chat', () => {
    const p = plan('Text Generation', { input: { type: 'object', oneOf: [prompt, messages] }, output: { oneOf: [object, { type: 'string', contentType: 'text/event-stream', format: 'binary' }] } });
    expect(p.mode).toBe('chat');
    expect(property(p.input, 'temperature')).toMatchObject({ type: 'number', maximum: 2, default: 1 });
  });
  // As published for Llama 3.3, Mistral and bge-m3, whose examples use the other input.
  it('still offers the form when only the other half of the schema is published', () => {
    expect(plan('Text Generation', { input: prompt })).toMatchObject({ mode: 'chat', input: { title: 'Prompt' } });
    expect(plan('Text Embeddings', { input: { properties: { query: text, contexts: { type: 'array' } }, required: ['contexts'] } }).mode).toBe('embed');
  });
  it('asks for JSON when the model needs something else', () => {
    expect(plan('Text Generation', { input: { properties: { model: text, state: {}, questions: {} }, required: ['model', 'state', 'questions'] } }).mode).toBe('json');
    expect(plan('Text Classification', { input: { properties: { query: text, contexts: { type: 'array' } }, required: ['query', 'contexts'] } }).mode).toBe('json');
    expect(plan('Dumb Pipe', undefined).mode).toBe('json');
  });
  it('trusts the task when there is no schema', () => {
    expect(plan('Text-to-Image', {}).mode).toBe('image');
    expect(plan('Translation').mode).toBe('translate');
  });
  it('recognises models that only answer with a file, and those that want form data', () => {
    expect(plan('Text-to-Speech', { input: { properties: { text } }, output: { type: 'string', contentType: 'audio/mpeg', format: 'binary' } }).mode).toBe('file');
    // A picture that comes as a file can be shown all the same.
    expect(plan('Text-to-Image', { input: { properties: { prompt: text } }, output: { type: 'string', contentType: 'image/jpeg', format: 'binary' } }).mode).toBe('image');
    expect(plan('Text-to-Image', { input: { properties: { multipart: { type: 'object' } }, required: ['multipart'] }, output: { type: 'object', properties: { image: text } } })).toMatchObject({ mode: 'image', multipart: true });
  });
  it('gives every alternative the shared properties', () => {
    expect(variants({ properties: { a: text }, required: ['a'], oneOf: [{ properties: { b: text }, required: ['b'] }, { properties: { c: text } }] }).map((v) => [Object.keys(v.properties!), v.required])).toEqual([[['a', 'b'], ['a', 'b']], [['a', 'c'], ['a']]]);
  });
  it('writes a request to start from', () => {
    expect(sample(messages)).toEqual({ messages: [{ role: '', content: '' }] });
    expect(sample({ oneOf: [{ type: 'string', format: 'binary' }, { properties: { image: { type: 'array', items: { type: 'number' } } }, required: ['image'] }] })).toEqual({ image: [] });
    expect(sample(undefined)).toEqual({});
  });
  it('describes the fields, required ones first', () => {
    expect(accepts({ properties: { steps: { type: 'integer', default: 4, description: 'How many.' }, texts: { type: 'array', items: text }, size: { enum: ['s', 'l'] } }, required: ['texts'] })[0].fields).toEqual([
      { name: 'texts', type: 'list of texts', required: true, about: '' },
      { name: 'steps', type: 'whole number', required: false, about: 'How many. Default: 4' },
      { name: 'size', type: 's or l', required: false, about: '' },
    ]);
  });
});

describe('answers', () => {
  it('reads the three shapes of a text answer', () => {
    expect(readAnswer({ response: ' Hi ', usage: { prompt_tokens: 3, completion_tokens: 2 } })).toMatchObject({ text: 'Hi', usage: { input: 3, output: 2 }, cut: false });
    expect(readAnswer({ choices: [{ message: { content: 'Hi', reasoning_content: 'Greet.' }, finish_reason: 'length' }] })).toMatchObject({ text: 'Hi', thinking: 'Greet.', cut: true });
    expect(readAnswer({ output: [{ type: 'reasoning', content: [{ text: 'Greet.' }] }, { type: 'message', content: [{ type: 'output_text', text: 'Hi' }] }], usage: { input_tokens: 3, output_tokens: 2 } })).toMatchObject({ text: 'Hi', thinking: 'Greet.', usage: { input: 3, output: 2 } });
    expect(readAnswer({ response: { ok: true } })!.text).toBe('{\n  "ok": true\n}');
    expect(readAnswer({ data: [] })).toBeNull();
    expect(readAnswer(null)).toBeNull();
  });
  it.each([['<think>Greet.</think>\n\nHi', 'Hi', 'Greet.'], ['Greet.</think>Hi', 'Hi', 'Greet.'], ['<think>Still thinking', '', 'Still thinking'], ['Hi', 'Hi', undefined]])('separates the thoughts in %j', (response, answer, thinking) => expect(readAnswer({ response })).toMatchObject({ text: answer, thinking }));
  it('notices an answer that used up its tokens', () => {
    expect(readAnswer({ response: 'a', usage: { completion_tokens: 64 } }, 64)!.cut).toBe(true);
    expect(readAnswer({ response: 'a' }, 64)!.cut).toBe(false);
  });
  it('recognises the format of a picture', () => {
    expect(pictureOf({ image: '/9j/4AAQ' })).toEqual({ src: 'data:image/jpeg;base64,/9j/4AAQ', type: 'jpg' });
    expect(pictureOf({ image: 'iVBORw0K' })!.type).toBe('png');
    expect(pictureOf({ image: '' })).toBeNull();
    expect(pictureOf('text')).toBeNull();
  });
  it('reads labels and vectors, and refuses other lists', () => {
    expect(labelsOf([{ label: 'NEGATIVE', score: 0.1 }, { label: 'POSITIVE', score: 0.9 }])![0]).toEqual({ label: 'POSITIVE', value: 0.9 });
    expect(labelsOf([{ id: 1, score: 1 }])).toBeNull();
    expect(vectorsOf({ data: [[1, 2]] })).toEqual([[1, 2]]);
    expect(vectorsOf({ data: [{ embedding: [1, 2] }] })).toEqual([[1, 2]]);
    expect(vectorsOf({ data: ['a'] })).toBeNull();
    expect(similarity([1, 0], [2, 0])).toBeCloseTo(1);
    expect(similarity([1, 0], [0, 3])).toBe(0);
    expect(similarity([0, 0], [1, 1])).toBe(0);
  });
  it('shortens files and long number lists only', () => {
    expect(shorten({ a: 'x'.repeat(5000), b: Array(20).fill(1), c: 'short' })).toEqual({ a: `${'x'.repeat(120)}… (5,000 characters)`, b: [...Array(8).fill(1), '… 12 more'], c: 'short' });
  });
});

describe('showing text', () => {
  it('splits code, headings and lists', () => {
    expect(blocks('# Plan\nFirst\n- one\n\n```js\nlet a;\n\nlet b;\n```\nDone')).toEqual([{ kind: 'heading', text: 'Plan' }, { kind: 'text', text: 'First\n• one' }, { kind: 'code', text: 'let a;\n\nlet b;', lang: 'js' }, { kind: 'text', text: 'Done' }]);
  });
  it('shows code that was cut off before its end', () => expect(blocks('```\nlet a;')).toEqual([{ kind: 'code', text: 'let a;', lang: '' }]));
  it('finds bold and code inside a line', () => expect(spans('Use `a*b*c` and **this** now')).toEqual([{ kind: 'plain', text: 'Use ' }, { kind: 'code', text: 'a*b*c' }, { kind: 'plain', text: ' and ' }, { kind: 'bold', text: 'this' }, { kind: 'plain', text: ' now' }]));
});
