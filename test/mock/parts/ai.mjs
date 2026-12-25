// Workers AI, and the extra cards of the product pages. Tests change `db.ai`: { zeroTrust: false } for an
// account that never set it up, { refuse: 'message' } to refuse the next run, { slow: ms } to delay runs,
// { deny: true } to refuse the figures beside the lists.
import { crc32, deflateSync } from 'node:zlib';
import { SEEDS } from '../seeds.mjs';

const text = (description, extra = {}) => ({ type: 'string', description, ...extra });
const count = (description, extra = {}) => ({ type: 'integer', description, ...extra });
const CHAT_SETTINGS = { max_tokens: count('The maximum number of tokens to generate in the response.', { default: 256 }), temperature: { type: 'number', default: 0.6, minimum: 0, maximum: 5, description: 'Controls the randomness of the output; higher values produce more random results.' }, stream: { type: 'boolean', default: false, description: 'If true, the response will be streamed back incrementally.' } };
const message = { type: 'object', properties: { role: text('Who wrote it.'), content: text('What they wrote.') }, required: ['role', 'content'] };
const STREAM = { type: 'string', contentType: 'text/event-stream', format: 'binary' };
const json = (schema) => ({ contentType: 'application/json', ...schema });
const CHAT = { input: { type: 'object', oneOf: [{ title: 'Prompt', properties: { prompt: text('The input text prompt for the model to generate a response.', { minLength: 1 }), ...CHAT_SETTINGS }, required: ['prompt'] }, { title: 'Messages', properties: { messages: { type: 'array', items: message, description: 'The conversation so far.' }, ...CHAT_SETTINGS }, required: ['messages'] }] }, output: { oneOf: [json({ type: 'object', properties: { response: text('The generated text response from the model') }, required: ['response'] }), STREAM] } };
// Cloudflare publishes only this half for some models, although their examples send messages.
const PROMPT = { input: { type: 'object', ...CHAT.input.oneOf[0] }, output: CHAT.output };
const nullable = (type, extra) => ({ anyOf: [{ type, ...extra }, { type: 'null' }] });
const OPENAI = { input: { type: 'object', oneOf: [{ title: 'Prompt', properties: { prompt: text('The input text prompt.') }, required: ['prompt'] }, { title: 'Messages', properties: { messages: { type: 'array', items: message }, max_completion_tokens: { ...nullable('integer'), description: 'An upper bound for the number of tokens that can be generated.' }, temperature: { ...nullable('number', { minimum: 0, maximum: 2 }), default: 1 } }, required: ['messages'] }] }, output: { oneOf: [json({ type: 'object', properties: { choices: { type: 'array' } } }), STREAM] } };
const EMBED = { input: { type: 'object', properties: { text: { oneOf: [text('The text to embed'), { type: 'array', items: text('The text to embed'), maxItems: 100 }] }, pooling: { type: 'string', enum: ['mean', 'cls'], default: 'mean', description: 'The pooling method used in the embedding process.' } }, required: ['text'] }, output: json({ type: 'object', properties: { data: { type: 'array' }, shape: { type: 'array' } } }) };
const SPEECH_IN = { input: { type: 'object', properties: { audio: { anyOf: [text('Base64 encoded value of the audio data.'), { type: 'object', properties: { body: { type: 'object' }, contentType: { type: 'string' } } }] }, language: text('The language of the audio being transcribed or translated.') }, required: ['audio'] }, output: json({ type: 'object', properties: { text: text('The transcription') } }) };
const SPEECH_OUT = { input: { type: 'object', properties: { text: text('The text content to be converted to speech') }, required: ['text'] }, output: { type: 'string', contentType: 'audio/mpeg', format: 'binary' } };
const PICTURE = { input: { type: 'object', properties: { prompt: text('A text description of the image you want to generate.', { minLength: 1, maxLength: 2048 }), steps: count('The number of diffusion steps; higher values can improve quality but take longer.', { default: 4, maximum: 8 }) }, required: ['prompt'] }, output: json({ type: 'object', properties: { image: text('The generated image in Base64 format.') } }) };
const LUCID = { input: { type: 'object', properties: { prompt: text('A text description of the image you want to generate.'), guidance: { type: 'number', default: 4.5, minimum: 0, maximum: 10 }, seed: count('Random seed', { minimum: 0 }), height: count('The height of the generated image in pixels', { default: 1120, minimum: 0, maximum: 2500 }), width: count('The width of the generated image in pixels', { default: 1120, minimum: 0, maximum: 2500 }), num_steps: count('The number of diffusion steps', { minimum: 1, maximum: 40 }), steps: count('The number of diffusion steps', { minimum: 1, maximum: 40 }) }, required: ['prompt'] }, output: PICTURE.output };
const FLUX2 = { input: { type: 'object', properties: { multipart: { type: 'object', properties: { body: { type: 'object' }, contentType: { type: 'string' } } } }, required: ['multipart'] }, output: { type: 'object', properties: { image: text('Generated image as Base64 string.') } } };
const PHOTO_FILE = { input: LUCID.input, output: { type: 'string', contentType: 'image/jpeg', format: 'binary' } };
const RERANK = { input: { type: 'object', properties: { query: text('A query you wish to perform against the provided contexts.', { minLength: 1 }), top_k: count('Number of returned results starting with the best score.', { minimum: 1 }), contexts: { type: 'array', items: { type: 'object', properties: { text: text('One of the provided context content') } }, description: 'List of provided contexts. The index in this array is important, as the response will refer to it.' } }, required: ['query', 'contexts'] }, output: json({ type: 'object', properties: { response: { type: 'array' } } }) };
const CLASSIFY = { input: { type: 'object', properties: { text: text('The text that you want to classify') }, required: ['text'] }, output: json({ type: 'array' }) };
const TRANSLATE = { input: { type: 'object', properties: { text: text('The text to be translated'), source_lang: text('The language code of the source text', { default: 'en' }), target_lang: text('The language code to translate the text into') }, required: ['text', 'target_lang'] }, output: json({ type: 'object' }) };
const SUMMARY = { input: { type: 'object', properties: { input_text: text('The text that you want the model to summarize'), max_length: count('The maximum length of the generated summary in tokens', { default: 1024 }) }, required: ['input_text'] }, output: json({ type: 'object' }) };

const perM = (input, output) => [{ unit: 'per M input tokens', price: input, currency: 'USD' }, ...(output ? [{ unit: 'per M output tokens', price: output, currency: 'USD' }] : [])];
const MODELS = [
  ['@cf/meta/llama-3.3-70b-instruct-fp8-fast', 'Text Generation', 'Llama 3.3 70B quantized to fp8 precision, optimized to be faster.', PROMPT, { context_window: '24000', price: perM(0.293, 2.253), function_calling: 'true' }],
  ['@cf/openai/gpt-oss-120b', 'Text Generation', 'OpenAI’s open-weight models designed for powerful reasoning, agentic tasks, and versatile developer use cases. This one is for production, general purpose, high reasoning use-cases.', { input: { type: 'object', oneOf: CHAT.input.oneOf }, output: {} }, { context_window: '128000', price: perM(0.35, 0.75), reasoning: 'true' }],
  ['@cf/google/gemma-4-26b-a4b-it', 'Text Generation', 'Gemma is a family of lightweight, state-of-the-art open models from Google, built from the same research and technology used to create the Gemini models.', OPENAI, { context_window: '256000', price: perM(0.1, 0.3), vision: 'true', function_calling: 'true', reasoning: 'true' }],
  ['@cf/meta/llama-4-scout-17b-16e-instruct', 'Text Generation', 'Meta’s Llama 4 Scout is a 17 billion parameter model with 16 experts that is natively multimodal.', CHAT, { context_window: '131000', price: perM(0.27, 0.85), vision: 'true', function_calling: 'true' }],
  ['@cf/qwen/qwen2.5-coder-32b-instruct', 'Text Generation', 'Qwen2.5-Coder is the latest series of Code-Specific Qwen large language models.', CHAT, { context_window: '32768', price: perM(0.66, 1), lora: 'true' }],
  ['@cf/ibm-granite/granite-4.0-h-micro', 'Text Generation', 'Granite 4.0 instruct models deliver strong performance across benchmarks.', null, { context_window: '131000', price: perM(0.017, 0.112), function_calling: 'true' }],
  ['@cf/mistral/mistral-7b-instruct-v0.2-lora', 'Text Generation', 'The Mistral-7B-Instruct-v0.2 Large Language Model (LLM) is an instruct fine-tuned version of the Mistral-7B-v0.2.', CHAT, { context_window: '15000', beta: 'true', lora: 'true', planned_deprecation_date: '2027-03-31' }],
  ['@cf/black-forest-labs/flux-1-schnell', 'Text-to-Image', 'FLUX.1 [schnell] is a 12 billion parameter rectified flow transformer capable of generating images from text descriptions.', PICTURE, { price: [{ unit: 'per 512 by 512 tile', price: 0.0000528, currency: 'USD' }, { unit: 'per step', price: 0.000106, currency: 'USD' }], terms: 'https://bfl.ai/legal/terms-of-service' }],
  ['@cf/black-forest-labs/flux-2-dev', 'Text-to-Image', 'FLUX.2 [dev] is an image model from Black Forest Labs where you can generate highly realistic and detailed images, with multi-reference support.', FLUX2, { terms: 'https://bfl.ai/legal/terms-of-service' }],
  ['@cf/leonardo/lucid-origin', 'Text-to-Image', 'Lucid Origin from Leonardo.AI is their most adaptable and prompt-responsive model to date.', LUCID, { price: [{ unit: 'per 512 by 512 tile', price: 0.007, currency: 'USD' }, { unit: 'per step', price: 0.000132, currency: 'USD' }] }],
  ['@cf/leonardo/phoenix-1.0', 'Text-to-Image', 'Phoenix 1.0 is a model by Leonardo.Ai that generates images with exceptional prompt adherence and coherent text.', PHOTO_FILE, { price: [{ unit: 'per 512 by 512 tile', price: 0.00583, currency: 'USD' }, { unit: 'per step', price: 0.00011, currency: 'USD' }] }],
  ['@cf/baai/bge-m3', 'Text Embeddings', 'Multi-Functionality, Multi-Linguality, and Multi-Granularity embeddings model.', { input: { type: 'object', oneOf: [{ title: 'Query and contexts', properties: RERANK.input.properties, required: ['contexts'] }, { title: 'Embedding', ...EMBED.input }] }, output: EMBED.output }, { context_window: '60000', price: perM(0.0118) }],
  ['@cf/baai/bge-large-en-v1.5', 'Text Embeddings', 'BAAI general embedding (Large) model that transforms any given text into a 1024-dimensional vector', EMBED, { price: perM(0.204), output_dimensions: '1024' }],
  ['@cf/qwen/qwen3-embedding-0.6b', 'Text Embeddings', 'The Qwen3 Embedding model series is the latest proprietary model of the Qwen family, specifically designed for text embedding and ranking tasks.', EMBED, { context_window: '8192', price: perM(0.0118) }],
  ['@cf/openai/whisper-large-v3-turbo', 'Automatic Speech Recognition', 'Whisper is a pre-trained model for automatic speech recognition (ASR) and speech translation.', SPEECH_IN, { price: [{ unit: 'per audio minute', price: 0.000513, currency: 'USD' }] }],
  ['@cf/deepgram/aura-2-en', 'Text-to-Speech', 'Aura-2 is a context-aware text-to-speech (TTS) model that applies natural pacing, expressiveness, and fillers based on the context of the provided text.', SPEECH_OUT, { price: [{ unit: 'per 1k characters', price: 0.03, currency: 'USD' }] }],
  ['@cf/meta/m2m100-1.2b', 'Translation', 'Multilingual encoder-decoder (seq-to-seq) model trained for Many-to-Many multilingual translation', TRANSLATE, { price: perM(0.342, 0.342) }],
  ['@cf/facebook/bart-large-cnn', 'Summarization', 'BART is a transformer encoder-encoder (seq2seq) model with a bidirectional (BERT-like) encoder and an autoregressive (GPT-like) decoder.', SUMMARY, { beta: 'true' }],
  ['@cf/huggingface/distilbert-sst-2-int8', 'Text Classification', 'Distilled BERT model that was finetuned on SST-2 for sentiment classification', CLASSIFY, { price: perM(0.0263) }],
  ['@cf/baai/bge-reranker-base', 'Text Classification', 'Different from embedding model, reranker uses question and document as input and directly output similarity instead of embedding.', RERANK, { price: perM(0.00311) }],
  ['@cf/microsoft/resnet-50', 'Image Classification', '50 layers deep image classification CNN trained on more than 1M images from ImageNet', { input: { oneOf: [{ type: 'string', format: 'binary' }, { type: 'object', properties: { image: { type: 'array', items: { type: 'number' }, description: 'An array of integers that represent the image data' } }, required: ['image'] }] }, output: json({ type: 'array' }) }, { price: [{ unit: 'per inference request', price: 0.00000251, currency: 'USD' }] }],
].map(([name, task, description, schema, properties]) => ({ schema, item: { id: name, source: 1, name, description, task: { id: task, name: task, description: '' }, tags: [], properties: Object.entries(properties).map(([property_id, value]) => ({ property_id, value })) } }));

/** A small painted landscape as PNG, in colours that depend on the prompt. */
function picture(prompt) {
  const size = 384, tint = [...prompt].reduce((n, c) => (n * 31 + c.charCodeAt(0)) % 360, 7);
  const rgb = (h, s, l) => [0, 8, 4].map((n) => { const k = (n + h / 30) % 12; return Math.round(255 * (l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k - 3, 9 - k, 1)))); });
  const rows = Buffer.alloc(size * (size * 3 + 1));
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const hill = [0.55, 0.7, 0.84].findLastIndex((base, i) => y / size > base + 0.07 * Math.sin(x / (46 - i * 9) + i * 2 + tint));
    const sun = Math.hypot(x - size * 0.7, y - size * 0.3) < size * 0.09;
    rows.set(sun ? [255, 240, 205] : hill < 0 ? rgb((tint + 20 + (y / size) * 50) % 360, 0.6, 0.45 + (y / size) * 0.5) : rgb((tint + 170) % 360, 0.35, 0.42 - hill * 0.12), y * (size * 3 + 1) + 1 + x * 3);
  }
  const chunk = (type, data) => { const body = Buffer.concat([Buffer.from(type), data]), out = Buffer.alloc(body.length + 8); out.writeUInt32BE(data.length); body.copy(out, 4); out.writeUInt32BE(crc32(body), body.length + 4); return out; };
  const head = Buffer.alloc(13); head.writeUInt32BE(size, 0); head.writeUInt32BE(size, 4); head.set([8, 2, 0, 0, 0], 8);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', deflateSync(rows)), chunk('IEND', Buffer.alloc(0))]);
}

const REPLY = `You can keep a value for an hour by passing \`expirationTtl\` when you write it:

\`\`\`js
export default {
  async fetch(request, env) {
    await env.CACHE.put('greeting', 'Hello', { expirationTtl: 3600 });
    return new Response(await env.CACHE.get('greeting'));
  },
};
\`\`\`

**Good to know**
- The shortest time is 60 seconds.
- Other places may still see the old value for up to a minute.`;
const about = (messages) => ({ prompt_tokens: Math.round(JSON.stringify(messages).length / 4), completion_tokens: 118 });
const vector = (seed, n) => Array.from({ length: n }, (_, i) => Math.round((Math.sin(i * 1.7 + 1) + 0.45 * Math.sin(i * (seed + 2.3))) * 0.05 * 1e6) / 1e6);

const PRICES = { com: '10.44', net: '11.84', org: '10.13', dev: '12.18', app: '14.18', xyz: '12.18', shop: '30.18' };
const domain = (name, i) => ({ name, registrable: true, tier: i === 4 ? 'premium' : 'standard', pricing: { currency: 'USD', registration_cost: i === 4 ? '2750.00' : PRICES[name.split('.').pop()] ?? '20.00', renewal_cost: i === 6 ? '45.18' : PRICES[name.split('.').pop()] ?? '20.00' } });

export default async function ({ is, A, q, body, raw, headers, db, ok, fail, paged, bytes, send, daysAgo, hex }) {
  const state = (db.ai ??= {});
  let m;
  if (is(`GET ${A}/ai/models/search`)) { paged(MODELS.map((x) => x.item)); return true; }
  if (is(`GET ${A}/ai/models/schema`)) { const hit = MODELS.find((x) => x.item.name === q.get('model')); if (hit?.schema) ok(hit.schema); else fail(404, 7502, 'Model schema not found'); return true; }
  if ((m = is(`POST ${A}/ai/run/(@cf/[\\w./-]+)`))) {
    if (state.slow) await new Promise((r) => setTimeout(r, state.slow));
    if (state.refuse) { const why = state.refuse; delete state.refuse; fail(429, 4006, why); return true; }
    const name = m[2], task = MODELS.find((x) => x.item.name === name)?.item.task.name;
    if (!task) { fail(400, 7000, `No route for that URI: ${name}`); return true; }
    if (task === 'Text Generation') {
      if (!Array.isArray(body?.messages)) { fail(400, 5006, 'Error: oneOf at \'/\' not met, 0 matches: required properties at \'/\' are \'messages\''); return true; }
      const usage = about(body.messages);
      if (name.includes('gemma')) ok({ id: 'c1', object: 'chat.completion', choices: [{ index: 0, message: { role: 'assistant', content: REPLY, reasoning: 'The user wants a value to disappear after some time. Workers KV supports expirationTtl in seconds, with a minimum of 60.' }, finish_reason: 'length' }], usage });
      else if (name.includes('gpt-oss')) ok({ id: 'r1', object: 'response', status: 'completed', output: [{ type: 'reasoning', content: [{ type: 'reasoning_text', text: 'Short question, short answer.' }] }, { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'It comes from a 1978 book about the C programming language.' }] }], usage: { input_tokens: 64, output_tokens: 21 } });
      else ok({ response: REPLY, usage });
    } else if (task === 'Text-to-Image') {
      if (name.includes('phoenix')) { bytes(picture('x'), 'image/jpeg'); return true; }
      const form = name.includes('flux-2') ? await new Response(raw, { headers: { 'content-type': headers['content-type'] } }).formData().catch(() => null) : null;
      if (name.includes('flux-2') && !form) { fail(400, 5006, 'Error: required properties at \'/\' are \'multipart\''); return true; }
      ok({ image: picture(form?.get('prompt') ?? body.prompt).toString('base64') });
    } else if (task === 'Text Embeddings') { const list = [body.text].flat(); ok({ shape: [list.length, 1024], data: list.map((_, i) => vector(i, 1024)), pooling: 'mean' }); }
    else if (task === 'Translation') ok({ translated_text: `[${body.target_lang}] ¿Dónde está la biblioteca más cercana?` });
    else if (task === 'Summarization') ok({ summary: 'Cloudflare runs small programs close to visitors, so that pages answer quickly wherever people are.' });
    else if (task === 'Automatic Speech Recognition') { if (typeof body?.audio === 'string' && body.audio) ok({ text: 'Good morning. The meeting starts at ten.', word_count: 7 }); else fail(400, 5006, 'Error: required properties at \'/\' are \'audio\''); }
    else if (task === 'Image Classification') { if (body?.image?.length && body.image.every(Number.isInteger)) ok([{ label: 'LIGHTHOUSE', score: 0.8312 }, { label: 'BEACON', score: 0.1204 }]); else fail(400, 5006, 'Error: required properties at \'/\' are \'image\''); }
    else if (name.includes('distilbert')) ok([{ label: 'NEGATIVE', score: 0.0131 }, { label: 'POSITIVE', score: 0.9869 }]);
    else ok({ response: (body.contexts ?? []).map((_, id) => ({ id, score: 0.9 / (id + 1) })) });
    return true;
  }

  if (state.deny && [`GET ${A}/images/v1/stats`, `GET ${A}/stream/storage-usage`, `GET ${A}/vectorize/v2/indexes/[\\w-]+/info`, `GET ${A}/security-center/insights/severity`].some(is)) { fail(403, 10000, 'Authentication error'); return true; }
  if (state.deny && is('POST /graphql') && body.query.includes('AiGatewayRequests')) { send(200, { data: null, errors: [{ message: 'not authorized for that account' }] }); return true; }
  if (is(`GET ${A}/images/v1/stats`)) { ok({ count: { current: 41_280, allowed: 100_000 } }); return true; }
  if (is(`GET ${A}/stream/storage-usage`)) { ok({ totalStorageMinutes: 612.4, totalStorageMinutesLimit: 1000, videoCount: 7 }); return true; }
  if ((m = is(`GET ${A}/vectorize/v2/indexes/([\\w-]+)/info`))) { const n = [...m[2]].reduce((a, c) => a + c.charCodeAt(0), 0); ok({ dimensions: 768, vectorCount: n * 137, processedUpToDatetime: daysAgo(0.1), processedUpToMutation: hex(9) }); return true; }
  if ((m = is(`GET ${A}/challenges/widgets/([\\w-]+)`))) { // Only this answer has the secret, the list does not.
    const widget = (db.products.get('challenges/widgets') ?? SEEDS['turnstile/turnstile']).find((w) => w.sitekey === m[2]);
    if (widget) ok({ ...widget, secret: `0x4AAAAAAA${hex(61)}` }); else fail(404, 10404, 'Widget not found'); return true;
  }
  if (is(`GET ${A}/registrar/domain-search`)) {
    const word = q.get('q').toLowerCase().split('.')[0].replace(/[^a-z0-9]+/g, '');
    ok({ domains: word === 'zzz' ? [] : [`${word}.com`, `${word}.net`, `${word}.dev`, `${word}.org`, `${word}.app`, `get${word}.com`, `${word}.xyz`, `${word}.shop`].slice(0, Number(q.get('limit') ?? 20)).map(domain) }); return true;
  }
  if (is(`POST ${A}/registrar/domain-check`)) {
    ok({ domains: body.domains.map((name, i) => name.endsWith('.uk') ? { name, registrable: false, reason: 'extension_not_supported_via_api' } : name.endsWith('.horse') ? { name, registrable: false, reason: 'extension_not_supported' } : i === 0 || !name.includes('.') ? { name, registrable: false, reason: 'domain_unavailable' } : domain(name, i).tier === 'premium' ? { name, registrable: false, reason: 'domain_premium', tier: 'premium' } : domain(name, i)) }); return true;
  }
  if (is(`GET ${A}/access/organizations`)) { if (state.zeroTrust === false) fail(403, 9999, 'access.api.error.not_enabled: Access is not enabled. Visit the Access dashboard at https://one.dash.cloudflare.com and click the \'Enable Access\' button.'); else ok({ name: 'Acme', auth_domain: 'acme-lab.cloudflareaccess.com', created_at: daysAgo(300) }); return true; }
  if (state.zeroTrust === false && is(`GET ${A}/access/.*`)) { fail(403, 9999, 'access.api.error.not_enabled: Access is not enabled.'); return true; }
  if ((m = is(`PUT ${A}/security-center/insights/([\\w-]+)/dismiss`))) { const rows = db.products.get('security-center/insights') ?? [], at = rows.findIndex((r) => r.id === m[2]); if (at >= 0) rows.splice(at, 1); ok(null); return true; }
  if (is(`GET ${A}/security-center/insights/severity`)) {
    const open = db.products.get('security-center/insights') ?? SEEDS['insights/insights'] ?? [];
    ok(['low', 'critical', 'moderate'].map((value) => ({ value, count: open.filter((i) => String(i.severity).toLowerCase() === value && !i.dismissed).length }))); return true;
  }
  const scans = (state.scans ??= [{ scan_id: hex(50), started_at: daysAgo(0.6), status: 'completed' }]);
  if (is(`GET ${A}/security-center/insights/scans`)) { ok({ scans, quota: { used: scans.length, available: 5 - scans.length } }); return true; }
  if (is(`POST ${A}/security-center/insights/scans`)) { scans.unshift({ scan_id: hex(51), started_at: daysAgo(0), status: 'in_progress' }); ok({ scan_id: hex(51) }); return true; }
  return false;
}

export function graphql(query) {
  if (!query.includes('AiGatewayRequests')) return undefined;
  const of = (gateway, model, count, cost) => ({ count, sum: { cost }, dimensions: { gateway, model } });
  return { viewer: { accounts: [{ aiGatewayRequestsAdaptiveGroups: [of('support-bot', 'gpt-5.5-mini', 18_240, 21.7), of('support-bot', 'claude-haiku-5', 6_410, 9.12), of('docs-search', '@cf/meta/llama-3.3-70b-instruct-fp8-fast', 3_975, 1.04), of('docs-search', '', 12, 0)] }] } };
}
