// Models of all providers, AI Search with its files, runs and settings, and Vectorize with its vectors. All names
// and numbers are made up. Tests change `db.refuse` (a pattern of paths that are refused) and `db.aiMore`:
// { stall: true } keeps files that were uploaded waiting, { failRun: 'message' } refuses the next run of a model.
import { SEEDS } from '../seeds.mjs';

const DAY = 86_400_000;
const iso = (t) => new Date(t).toISOString();
const wave = (i, base, seed) => Math.max(0, Math.round(base * (1 + 0.5 * Math.sin((i + seed) / 2.7) + 0.25 * Math.sin((i * seed) / 1.9))));
const sumOf = (list) => list.reduce((n, v) => n + v, 0);

/* ---------- Models ---------- */

const rate = (key, label, value, unit = 'per 1M tokens') => ({ key, label, unit, value });
const tokens = (input, output, cached) => ({ key: 'standard', label: 'Standard', description: null, rates: [rate('input', 'Input', input), ...(cached ? [rate('cached_input', 'Cached input', cached)] : []), rate('output', 'Output', output)] });
const CHAT_IN = { type: 'object', properties: { messages: { type: 'array', items: { type: 'object', properties: { role: { type: 'string' }, content: { type: 'string' } }, required: ['role', 'content'] } }, max_completion_tokens: { type: 'integer', minimum: 1, description: 'The most tokens that the answer may have.' }, temperature: { type: 'number', minimum: 0, maximum: 2, default: 1, description: 'Higher is more surprising.' } }, required: ['messages'] };
const CHAT_OUT = { type: 'object', properties: { choices: { type: 'array', items: { type: 'object' } }, usage: { type: 'object' } } };
const CLAUDE_IN = { type: 'object', properties: { system: { type: 'string', description: 'What the model should keep to.' }, messages: CHAT_IN.properties.messages, max_tokens: { type: 'integer', minimum: 1, default: 1024 } }, required: ['messages', 'max_tokens'] };
const code = (model, input) => [
  { label: 'TypeScript', language: 'typescript', code: `export default {\n  async fetch(request, env): Promise<Response> {\n    const answer = await env.AI.run('${model}', ${JSON.stringify(input, null, 2).replace(/\n/g, '\n    ')}, { gateway: { id: 'default' } });\n    return Response.json(answer);\n  },\n} satisfies ExportedHandler<Env>;` },
  { label: 'cURL', language: 'bash', code: `curl https://api.cloudflare.com/client/v4/accounts/$CLOUDFLARE_ACCOUNT_ID/ai/run \\\n  --header "Authorization: Bearer $CLOUDFLARE_API_TOKEN" \\\n  --data '${JSON.stringify({ model, input })}'` },
];
const ASK = { messages: [{ role: 'user', content: 'Explain in two sentences what a content delivery network does.' }] };
const listed = (model_id, name, description, modality, provider, rates, extra = {}) => ({
  model_id, name, author: model_id.split('/').at(-2), description, modality, task: modality, context_length: null, max_output_tokens: null, tags: [], terms: null, external_info: null, zdr: false, zdr_comment: null, banner: null, created_at: iso(Date.now() - 60 * DAY),
  model_providers: [{ provider, byok_only: false, pricing: null, rates }], schema: { input: CHAT_IN, output: CHAT_OUT }, examples: [{ name: 'A question', description: 'One question, one answer.', input: ASK, code_snippets: code(model_id, ASK) }], ...extra,
});
const CATALOG = [
  listed('anthropic/writer-5', 'Writer 5', 'Writes and reads long texts with care, and follows instructions closely.', 'text-generation', 'anthropic', [tokens(3, 15, 0.3)], { context_length: 200_000, max_output_tokens: 64_000, zdr: true, zdr_comment: 'Holds for requests that are paid with credits', terms: 'https://example.com/terms', schema: { input: CLAUDE_IN, output: { type: 'object', properties: { content: { type: 'array', items: { type: 'object' } } } } } }),
  listed('google-ai-studio/vision-1', 'Vision 1', 'Understands pictures, sound and film together with text.', 'text-generation', 'google-ai-studio', [{ ...tokens(1.25, 10), key: 'short', label: 'Prompts up to 200,000 tokens' }, { ...tokens(2.5, 15), key: 'long', label: 'Longer prompts' }], { author: 'google', context_length: 1_048_576, max_output_tokens: 65_536, tags: ['Reasoning', 'Vision'] }),
  listed('openai/chat-large-2026-10', 'Chat Large', 'The strongest model of this family, for hard tasks with many steps.', 'text-generation', 'openai', [tokens(2.5, 20, 0.25)], { context_length: 400_000, max_output_tokens: 128_000, zdr: true, external_info: 'https://example.com/chat-large' }),
  listed('openai/chat-next', 'Chat Next', 'A look at what comes next. It can change without notice.', 'text-generation', 'openai', null, { context_length: 400_000, banner: { severity: 'warning', title: 'Preview.', text: 'This model can change or go away at any time.' } }),
  listed('openai/chat-small', 'Chat Small', 'Quick and cheap answers for simple questions.', 'text-generation', 'openai', [tokens(0.15, 0.6, 0.015)], { context_length: 128_000, max_output_tokens: 16_384 }),
  listed('example-labs/picture-pro', 'Picture Pro', 'Paints pictures from a description, with readable text in them.', 'text-to-image', 'example-labs', [{ key: null, label: null, description: null, rates: [rate('image', 'Picture', 0.04, 'image')] }], { schema: { input: { type: 'object', properties: { prompt: { type: 'string', minLength: 1 } }, required: ['prompt'] }, output: { type: 'object', properties: { image: { type: 'string' } } } }, examples: [{ name: 'A lighthouse', input: { prompt: 'A lighthouse in fog, oil painting' }, code_snippets: [] }] }),
  listed('example-labs/voice-2', 'Voice 2', 'Reads texts aloud in twenty languages.', 'text-to-speech', 'example-labs', [{ key: null, label: null, description: null, rates: [rate('characters', 'Text', 0.015, 'per 1,000 characters')] }], { model_providers: [{ provider: 'example-labs', byok_only: true, pricing: null, rates: null }] }),
  ...['@cf/example/chat-tiny', '@cf/example/embeddings-multilingual-base-v2'].map((id) => listed(id, id.split('/').at(-1), '', 'text-generation', 'workers-ai', null)),
];
/** What Cloudflare adds to a model that runs on its own network. */
const HOSTED = (id) => listed(id, id.split('/').at(-1), '', 'text-generation', 'workers-ai', null, id.includes('llama-3.3') ? { examples: [{ name: 'A conversation', input: ASK, code_snippets: code(id, ASK) }, { name: 'Structured answer', description: 'The answer keeps to a JSON schema.', input: ASK, code_snippets: code(id, { ...ASK, response_format: { type: 'json_object' } }).slice(0, 1) }] } : { examples: [] });
const ANSWER = 'A content delivery network keeps copies of a website in many places around the world. Visitors get the pages from the place closest to them, so that everything loads faster and the origin has less to do.';

/* ---------- AI Search ---------- */

const TEXTS = [
  ['returns/how-to-return.md', 'You can return an item within 30 days. Open the order, choose “Return”, and print the label. We pay for the parcel if the item was damaged or wrong.\n\nMoney is back on your card within five working days after we have received the parcel.'],
  ['account/reset-password.md', 'To reset your password, choose “Forgot password” on the login page and enter your e-mail address. The link in the message works for one hour.\n\nIf no message arrives, look into the spam folder first.'],
  ['shipping/times.md', 'Orders before 2 pm leave the warehouse on the same day. Parcels inside of the country take one or two days, and up to nine days to other countries.'],
  ['payment/invoices.md', 'You find every invoice in your account under “Orders”. For another address on the invoice, write to us before the parcel leaves the warehouse.'],
];
const NAMES = ['returns/how-to-return.md', 'account/reset-password.md', 'shipping/times.md', 'payment/invoices.md', 'products/shoes/size-guide.html', 'products/tents/care-and-repair.html', 'account/two-factor-login.md', 'legal/terms-of-sale.pdf', 'press/annual-report-2025-with-all-figures-and-appendices-final-version.pdf', 'jobs/index.html'];
const STATUSES = ['queued', 'running', 'completed', 'error', 'skipped', 'outdated'];
const INSTANCE_KEYS = ['ai_gateway_id', 'ai_search_model', 'cache', 'cache_threshold', 'cache_ttl', 'chunk', 'chunk_overlap', 'chunk_size', 'custom_metadata', 'embedding_model', 'fusion_method', 'index_method', 'indexing_options', 'max_num_results', 'metadata', 'paused', 'public_endpoint_params', 'reranking', 'reranking_model', 'retrieval_options', 'rewrite_model', 'rewrite_query', 'score_threshold', 'search_for_agents', 'source', 'source_params', 'sync_interval', 'system_prompt_ai_search', 'system_prompt_rewrite_query', 'token_id'];
const NULLABLE = ['ai_gateway_id', 'ai_search_model', 'embedding_model', 'indexing_options', 'reranking_model', 'retrieval_options', 'rewrite_model', 'search_for_agents', 'source', 'source_params', 'token_id'];
const DEFAULTS = { ai_gateway_id: null, ai_search_model: '', cache: true, cache_threshold: 'close_enough', cache_ttl: 172_800, chunk: true, chunk_overlap: 10, chunk_size: 256, custom_metadata: [], embedding_model: '@cf/qwen/qwen3-embedding-0.6b', enable: true, engine_version: 2, fusion_method: 'rrf', index_method: { vector: true, keyword: true }, indexing_options: null, max_num_results: 10, paused: false, public_endpoint_id: null, public_endpoint_params: { enabled: false }, reranking: false, reranking_model: '@cf/baai/bge-reranker-base', rewrite_model: '', rewrite_query: false, score_threshold: 0.4, source_params: null, sync_interval: 86_400, system_prompt_ai_search: '', system_prompt_rewrite_query: '', token_id: null };

/** What is wrong with the settings that somebody sends, as the published schema has it. */
function wrongSettings(body, more = []) {
  const unknown = Object.keys(body ?? {}).find((k) => ![...INSTANCE_KEYS, ...more].includes(k));
  if (unknown) return `Unrecognized key: ${unknown}`;
  const none = Object.keys(body).find((k) => body[k] === null && !NULLABLE.includes(k));
  if (none) return `Expected a value, received null at ${none}`;
  const n = (key, from, to, whole = true) => body[key] !== undefined && !(typeof body[key] === 'number' && body[key] >= from && body[key] <= to && (!whole || Number.isInteger(body[key])));
  if (n('chunk_overlap', 0, 30) || n('chunk_size', 64, 1e6) || n('max_num_results', 1, 50) || n('score_threshold', 0, 1, false)) return 'A number is out of range';
  if (body.sync_interval !== undefined && ![900, 1800, 3600, 7200, 14_400, 21_600, 43_200, 86_400].includes(body.sync_interval)) return 'Invalid sync_interval';
  if (body.cache_ttl !== undefined && ![600, 1800, 3600, 7200, 21_600, 43_200, 86_400, 172_800, 259_200, 518_400].includes(body.cache_ttl)) return 'Invalid cache_ttl';
  if (body.index_method && !(body.index_method.vector || body.index_method.keyword)) return 'At least one of vector or keyword must be true';
  if ((body.custom_metadata ?? []).length > 5 || (body.custom_metadata ?? []).some((f) => !f.field_name || !['text', 'number', 'boolean', 'datetime'].includes(f.data_type))) return 'Invalid custom_metadata';
  const p = body.source_params, rules = [...(p?.include_items ?? []), ...(p?.exclude_items ?? [])];
  if (rules.some((r) => !/^[*/\\]?[\w\-/.\\?*:=&%]+$/.test(r)) || Object.values(p ?? {}).includes(null)) return 'Invalid source_params';
  const e = body.public_endpoint_params, limit = e?.rate_limit;
  if (e && Object.values(e).includes(null)) return 'Invalid public_endpoint_params';
  if (limit && !(limit.requests >= 1 && limit.period_ms >= 60_000 && limit.period_ms <= 3_600_000 && ['fixed', 'sliding'].includes(limit.technique))) return 'Invalid rate_limit';
  return null;
}

function setup(db, uuid) {
  if (db.aiSearch) return db.aiSearch;
  const now = Date.now(), seeds = SEEDS['ai-search/ai-search/child'] ?? [];
  const extra = {
    'help-pages': { source_params: { include_items: ['**/help.example.com/**'], exclude_items: ['**/press/**', '**/jobs/**'], web_crawler: { parse_type: 'sitemap', parse_options: { use_browser_rendering: false } } }, ai_gateway_id: 'support-assistant', system_prompt_ai_search: 'Answer in a friendly tone, in at most three sentences.', reranking: true, public_endpoint_id: 'c1a2b3d4-5e6f-4a7b-8c9d-0e1f2a3b4c5d', public_endpoint_params: { enabled: true, authorized_hosts: ['www.example.com'], custom_domains: null, default_domain_enabled: true, search_endpoint: { disabled: false }, chat_completions_endpoint: { disabled: true }, mcp: { disabled: false, description: 'Search the help pages of our shop for orders, returns and payments.' }, rate_limit: { requests: 120, period_ms: 60_000, technique: 'fixed' } }, custom_metadata: [{ field_name: 'category', data_type: 'text' }, { field_name: 'version', data_type: 'number' }] },
    'support-articles': { source_params: { d1: { query: 'SELECT id, title, body AS content, updated_at AS last_modified FROM articles', template: 'labelled' } }, token_id: '6f1c2d3e-0a1b-4c2d-8e3f-5a6b7c8d9e0f', ai_search_model: 'openai/chat-small' },
    'old-handbook': { source_params: { prefix: '2024/' } },
  };
  const make = (row, namespace) => ({ ...DEFAULTS, ...structuredClone(row), ...structuredClone(extra[row.id] ?? {}), namespace });
  const files = { id: 'team-files', type: null, source: null, status: 'completed', last_activity: iso(now - 3 * 3_600_000), created_at: iso(now - 12 * DAY), modified_at: iso(now - 2 * DAY), indexing_options: { use_ocr: true } };
  const empty = { id: 'new-project', type: null, source: null, status: 'waiting', last_activity: null, created_at: iso(now - 3_600_000), modified_at: iso(now - 3_600_000) };
  const s = db.aiSearch = { n: 0, of: { default: [...seeds, files, empty].map((r) => make(r, 'default')), 'help-centre': seeds.map((r) => make(r, 'help-centre')) }, items: new Map(), jobs: new Map() };
  s.id = (what) => uuid(`${what} ${++s.n}`);
  return s;
}
const file = (uuid, key, status, size, extra = {}) => ({ id: uuid(`file ${key} ${size}`), key, status, chunks_count: status === 'completed' || status === 'outdated' ? Math.max(1, Math.round(size / 900)) : null, file_size: size, created_at: iso(Date.now() - 20 * DAY), last_seen_at: iso(Date.now() - 2 * 3_600_000), metadata: {}, next_action: null, checksum: null, source_id: 'builtin', namespace: 'default', ...extra });
/** Made in the app a moment ago. */
const isNew = (i) => Date.parse(i.created_at) > Date.now() - 3_600_000;
function itemsOf(s, i, uuid) {
  const key = `${i.namespace}/${i.id}`;
  if (!s.items.has(key)) {
    const web = i.type === 'web-crawler', source_id = i.type ? `${i.type}:${i.source}` : 'builtin', at = web ? `${i.source}/` : '';
    const status = (n) => (i.id === 'support-articles' ? (n % 3 ? 'error' : 'completed') : i.id.startsWith('product-manuals') ? (n % 4 === 1 ? 'queued' : n % 9 === 2 ? 'running' : 'completed') : n % 23 === 8 ? 'error' : n % 29 === 9 ? 'skipped' : 'completed');
    const error = (st, n) => (st === 'error' ? { error: i.type === 'd1' ? 'The row has no text in the columns title and content.' : n % 2 ? 'The page answered with status 404.' : 'The file is larger than 4 MiB.' } : {});
    const many = isNew(i) || i.id === 'new-project' || i.id === 'old-handbook' ? 0 : i.id === 'team-files' ? 4 : i.type === 'd1' ? 9 : 64;
    s.items.set(key, Array.from({ length: many }, (_, n) => { const st = status(n), name = n < NAMES.length ? NAMES[n] : `guides/part-${n - NAMES.length + 1}.${n % 5 ? 'html' : 'md'}`; return file(uuid, `${at}${i.type === 'd1' ? `${1000 + n}.md` : name}`, st, 900 + ((n * 7919) % 48_000), { source_id, metadata: n % 2 ? { category: 'help', version: 3 } : {}, ...error(st, n) }); }));
  }
  return s.items.get(key);
}
function jobsOf(s, i, uuid) {
  const key = `${i.namespace}/${i.id}`;
  if (!s.jobs.has(key)) {
    const now = Date.now(), job = (n, source, hours, took, end_reason, more = {}) => ({ id: uuid(`run ${key} ${n}`), source, description: null, started_at: iso(now - hours * 3_600_000), ended_at: took === null ? null : iso(now - hours * 3_600_000 + took * 1000), end_reason, last_seen_at: iso(now - 60_000), ...more });
    s.jobs.set(key, isNew(i) || !i.type || i.id === 'old-handbook' ? [] : [
      ...(i.status === 'running' ? [job(1, 'user', 0.05, null, null)] : []), job(2, 'schedule', 2.4, 41, i.status === 'errored' ? 'failed' : 'completed'), job(3, 'schedule', 26.4, 38, 'completed'), job(4, 'user', 31, 212, 'completed', { description: 'After the new return policy' }), job(5, 'user', 32, 9, 'cancelled'), job(6, 'schedule', 50.4, 5402, 'completed'),
    ]);
  }
  return s.jobs.get(key);
}
const statsOf = (i, items) => {
  const n = Object.fromEntries(STATUSES.map((st) => [st, items.filter((f) => f.status === st).length])), pieces = sumOf(items.map((f) => f.chunks_count ?? 0));
  return { ...n, last_activity: i.last_activity ?? undefined, engine: { r2: { payloadSizeBytes: sumOf(items.map((f) => f.file_size ?? 0)), metadataSizeBytes: items.length * 310, objectCount: items.length }, vectorize: { vectorsCount: pieces, dimensions: 1024 } }, file_embed_errors: n.error ? { file_too_large: Math.floor(n.error / 2) } : {}, index_source_errors: n.error ? { page_not_found: Math.ceil(n.error / 2) } : {} };
};
function hits(query, options, i) {
  const { retrieval = {} } = options ?? {}, most = retrieval.max_num_results ?? i.max_num_results, least = retrieval.match_threshold ?? i.score_threshold, web = i.type === 'web-crawler' ? `${i.source}/` : '';
  const words = query.toLowerCase().split(/\W+/).filter((w) => w.length > 3);
  return TEXTS.flatMap(([key, text], t) => text.split('\n\n').map((part, n) => ({ key, part, t, n, score: Math.min(0.97, 0.31 + 0.16 * words.filter((w) => part.toLowerCase().includes(w)).length + 0.13 * words.filter((w) => key.includes(w)).length) })))
    .filter((x) => x.score >= least).sort((a, b) => b.score - a.score).slice(0, most)
    .map((x) => ({ id: `piece-${x.t}-${x.n}`, type: 'text', text: x.part, score: x.score, item: { key: `${web}${x.key}`, metadata: { category: 'help' }, timestamp: Date.now() - DAY }, scoring_details: { vector_score: x.score, keyword_score: x.score * 9, ...(i.reranking && { reranking_score: x.score }) } }));
}

function aiSearch({ is, A, q, body, raw, headers, db, ok, fail, paged, bytes, send, hex }) {
  const uuid = (what) => hex(what).replace(/^(.{8})(.{4}).(.{3}).(.{3})(.{12}).*/, '$1-$2-4$3-8$4-$5'), s = setup(db, uuid);
  const N = `${A}/ai-search/namespaces/([\\w-]+)/instances`, I = `${N}/([\\w-]+)`;
  let m;
  const mine = (account) => account === db.accounts[0].id;
  // `support` is a name that the bindings of Workers know.
  if ((m = is(`GET ${A}/ai-search/namespaces`))) { const rows = db.products.get('ai-search/namespaces') ?? SEEDS['ai-search/ai-search']; return paged(mine(m[1]) ? [...rows, ...(rows.some((r) => r.name === 'support') ? [] : [{ name: 'support', description: '', created_at: iso(Date.now() - 3 * DAY) }])] : [{ name: 'default', description: '' }]); }
  if ((m = is(`DELETE ${A}/ai-search/namespaces/([\\w-]+)`)) && (m[2] === 'default' || (mine(m[1]) && s.of[m[2]]?.length))) return fail(400, 7003, m[2] === 'default' ? 'The default namespace cannot be deleted' : 'Namespace not empty');
  if ((m = is(`GET ${N}`))) { const words = q.get('search') ?? ''; return paged((mine(m[1]) ? (s.of[m[2]] ?? []) : []).filter((i) => i.id.includes(words))); }
  if ((m = is(`POST ${N}`))) {
    const { id, type, ...rest } = body ?? {}, wrong = wrongSettings(rest);
    if (!/^[a-z0-9_]+(?:-[a-z0-9_]+)*$/.test(id ?? '') || id.length > 64) return fail(400, 7001, 'Invalid id');
    if (wrong) return fail(400, 7001, wrong);
    if (type !== undefined && (!['r2', 'web-crawler', 'd1'].includes(type) || !rest.source)) return fail(400, 7001, 'Invalid type or source');
    if (!type && rest.source) return fail(400, 7001, 'A source needs a type');
    const list = (s.of[m[2]] ??= []);
    if (list.some((i) => i.id === id)) return fail(409, 7022, 'An instance with this name already exists');
    const now = iso(Date.now()), made = { ...DEFAULTS, ...rest, id, type: type ?? null, source: rest.source ?? null, namespace: m[2], status: 'waiting', last_activity: null, created_at: now, modified_at: now };
    list.unshift(made);
    return ok(made);
  }
  m = is(`(?:GET|POST|PUT|PATCH|DELETE) ${I}(?:/.*)?`);
  if (!m) return false;
  const i = s.of[m[2]]?.find((x) => x.id === m[3]), at = (rest) => is(`${rest.replace(' ', ` ${I}`)}`);
  if (!i || !mine(m[1])) return fail(404, 7002, 'AI Search instance not found');
  const items = itemsOf(s, i, uuid), jobs = jobsOf(s, i, uuid);
  if (at('GET ')) return ok({ ...i, public_endpoint_params: { ...i.public_endpoint_params } });
  if (at('PUT ')) {
    const wrong = wrongSettings(body);
    if (wrong) return fail(400, 7001, wrong);
    const { public_endpoint_params: pub, ...rest } = body;
    Object.assign(i, rest, { modified_at: iso(Date.now()) });
    // Domains stay when the request does not name them.
    if (pub) { i.public_endpoint_params = { custom_domains: i.public_endpoint_params?.custom_domains ?? null, ...pub }; if (pub.enabled) i.public_endpoint_id ??= uuid(`public ${i.id}`); }
    if (['index_method', 'indexing_options', 'custom_metadata'].some((k) => k in body)) for (const f of items) f.status = 'queued';
    return ok(i);
  }
  if (at('DELETE ')) { s.of[m[2]].splice(s.of[m[2]].indexOf(i), 1); return ok(i); }
  if (at('GET /stats')) return ok(statsOf(i, items));
  if (at('POST /purge_cache')) return ok({});

  if (at('GET /items')) {
    if (Number(q.get('per_page') ?? 20) > 50) return fail(400, 7001, 'per_page must be at most 50');
    const words = (q.get('search') ?? '').toLowerCase();
    return paged(items.filter((f) => (!q.get('status') || f.status === q.get('status')) && (!q.get('source') || f.source_id === q.get('source')) && (!q.get('key') || f.key === q.get('key')) && f.key.toLowerCase().includes(words)));
  }
  if (at('POST /items')) return new Response(raw, { headers: { 'content-type': headers['content-type'] } }).formData().then(async (form) => {
    const sent = form.get('file');
    if (!sent?.name) return fail(400, 7001, 'file is required');
    if (i.paused) return fail(400, 7032, 'ai_search_is_paused');
    if (items.some((f) => f.key === sent.name && f.source_id === 'builtin')) return fail(409, 7042, 'item_key_already_exist');
    const made = file(uuid, sent.name, db.aiMore?.stall ? 'queued' : 'completed', sent.size, { id: s.id('upload'), created_at: iso(Date.now()), last_seen_at: iso(Date.now()) });
    items.unshift(made);
    return ok(made);
  });
  let f;
  if ((f = at('(?:GET|PATCH|DELETE) /items/([\\w-]+)(?:/\\w+)?'))) {
    const item = items.find((x) => x.id === f[4]);
    if (!item) return fail(404, 7041, 'item_not_found');
    if (at('PATCH /items/[\\w-]+')) { if (body?.next_action !== 'INDEX') return fail(400, 7001, 'Invalid next_action'); delete item.error; item.status = 'queued'; return ok(item); }
    if (at('DELETE /items/[\\w-]+')) { if (i.paused) return fail(400, 7032, 'ai_search_is_paused'); if (item.source_id !== 'builtin') return fail(400, 7051, 'Only files in the built-in storage can be deleted'); items.splice(items.indexOf(item), 1); return ok({ key: item.key }); }
    if (at('GET /items/[\\w-]+/download')) return bytes(Buffer.from('made-up words'), 'text/plain');
    if (at('GET /items/[\\w-]+/chunks')) {
      const text = TEXTS.find(([key]) => item.key.endsWith(key))?.[1] ?? 'Welcome to this guide. It explains step by step what you need, what you can leave out, and whom you can ask.\n\nRead the first part before you begin. The second part is for people who have done this before.';
      const all = Array.from({ length: item.chunks_count ?? 0 }, (_, n) => ({ id: `${item.id}-${n}`, text: text.split('\n\n')[n % text.split('\n\n').length], start_byte: n * 820, end_byte: n * 820 + 900, item: { key: item.key } })), offset = Number(q.get('offset') ?? 0), limit = Number(q.get('limit') ?? 20);
      return ok(all.slice(offset, offset + limit), { count: limit, limit, offset, total: all.length });
    }
    if (at('GET /items/[\\w-]+/logs')) {
      const step = (action, message, ms, more = {}) => ({ action, message, errorType: null, chunkCount: null, fileKey: item.key, processingTimeMs: ms, timestamp: iso(Date.now() - 7_200_000 + ms), ...more });
      return ok([step('queued', null, 0), step('conversion_started', 'text/html', 140), ...(item.status === 'error' ? [step('failed', item.error, 612, { errorType: 'source_error' })] : item.status === 'completed' ? [step('embedded', null, 903, { chunkCount: item.chunks_count }), step('completed', null, 1184)] : [])], { count: 4, per_page: 100, cursor: null, truncated: false });
    }
  }

  if (at('GET /jobs')) return paged(jobs);
  if (at('POST /jobs')) {
    if (!i.type) return fail(400, 7001, 'This instance has no source');
    if (jobs.some((j) => Date.now() - Date.parse(j.started_at) < 30_000)) return fail(429, 7020, 'sync_in_cooldown');
    const made = { id: s.id('run'), source: 'user', description: body?.description ?? null, started_at: iso(Date.now()), ended_at: null, end_reason: null, last_seen_at: iso(Date.now()) };
    jobs.unshift(made);
    return ok(made);
  }
  if ((f = at('(?:GET|PATCH) /jobs/([\\w-]+)(?:/logs)?'))) {
    const job = jobs.find((j) => j.id === f[4]);
    if (!job) return fail(404, 7021, 'job_not_found');
    if (at('PATCH /jobs/[\\w-]+')) { if (body?.action !== 'cancel') return fail(400, 7001, 'Invalid action'); Object.assign(job, { ended_at: iso(Date.now()), end_reason: 'cancelled' }); return ok(job); }
    if (at('GET /jobs/[\\w-]+/logs')) return paged(['Looking for the sitemap of help.example.com', 'Found 64 pages', ...NAMES.map((name, n) => (n === 8 ? `Skipped by rule: **/press/** (${name})` : `Queued ${name}`)), '3 pages could not be read', 'Finished'].map((message, n) => ({ id: n + 1, message, message_type: n === 12 ? 1 : 0, created_at: Date.parse(job.started_at) / 1000 + n })));
    return ok(job);
  }

  if (at('POST /search')) {
    if (typeof body?.query !== 'string' || !body.query) return fail(400, 7001, 'query or messages is required');
    const way = body.ai_search_options?.retrieval?.retrieval_type;
    if (way && !(way === 'hybrid' ? i.index_method.vector && i.index_method.keyword : i.index_method[way])) return fail(400, 7070, 'retrieval_type does not fit the index method');
    return ok({ query_kind: 'search', search_query: body.query, chunks: hits(body.query, body.ai_search_options, i) });
  }
  if (at('POST /chat/completions')) {
    const last = body?.messages?.at(-1);
    if (last?.role !== 'user' || !last.content) return fail(400, 7001, 'messages is required');
    const chunks = hits(last.content, body.ai_search_options, i);
    return send(200, { id: 'answer-1', object: 'chat.completion', model: body.model || i.ai_search_model || '@cf/zai-org/glm-4.7-flash', choices: [{ index: 0, message: { role: 'assistant', content: chunks.length ? `${body.messages.length > 1 ? 'As I said before: ' : ''}**In short:** ${chunks[0].text.split('\n')[0]}\n\n- Everything else stands in the files below.\n- Write to us if something is missing.` : 'The files do not contain an answer to this.' } }], chunks });
  }
  return false;
}

/* ---------- Vectorize ---------- */

const WORDS = ['trail-shoe', 'rain-jacket', 'two-person-tent', 'head-lamp', 'water-bottle', 'climbing-rope', 'wool-socks', 'camping-stove'];
const numbers = (seed, n) => Array.from({ length: n }, (_, i) => Math.round(Math.sin(i * 1.3 + seed) * 0.05 * 1e6) / 1e6);
function vectorsOf(db, index) {
  const all = (db.vectors ??= new Map());
  if (!all.has(index.name)) {
    const many = index.name === 'faces' ? 0 : index.name === 'support-articles' ? 1284 : 312;
    all.set(index.name, {
      filters: index.name === 'product-search' ? [{ propertyName: 'category', indexType: 'String' }, { propertyName: 'price', indexType: 'Number' }, { propertyName: 'in_stock', indexType: 'Boolean' }].map((f) => ({ ...f, indexType: f.indexType.toLowerCase() })) : [],
      rows: Array.from({ length: many }, (_, n) => ({ id: `${WORDS[n % WORDS.length]}-${1000 + n}`, namespace: n % 3 ? null : 'summer', metadata: { title: `${WORDS[n % WORDS.length].replace(/-/g, ' ')} no. ${n + 1}`, category: n % 2 ? 'clothes' : 'camping', price: 12 + (n % 40), in_stock: n % 5 !== 0 } })),
    });
  }
  return all.get(index.name);
}
const fits = (row, filter) => Object.entries(filter ?? {}).every(([name, want]) => { const v = row.metadata?.[name]; return want && typeof want === 'object' ? Object.entries(want).every(([op, x]) => ({ $eq: v === x, $ne: v !== x, $gt: v > x, $gte: v >= x, $lt: v < x, $lte: v <= x, $in: [x].flat().includes(v), $nin: ![x].flat().includes(v) })[op]) : v === want; });

function vectorize({ is, A, q, body, db, ok, fail, hex, daysAgo }) {
  const V = `${A}/vectorize/v2/indexes/([\\w-]+)`;
  const m = is(`(?:GET|POST) ${V}/([\\w/]+)`);
  if (!m) return false;
  const index = (db.products.get('vectorize/v2/indexes') ?? SEEDS['vectorize/vectorize']).find((i) => i.name === m[2]), what = m[3];
  if (!index) return fail(404, 3000, 'vectorize.index.not_found');
  const { rows, filters } = vectorsOf(db, index), size = index.config.dimensions ?? 768, full = (v) => ({ ...v, values: numbers(rows.indexOf(v), size) }), done = () => ok({ mutationId: hex(`change ${rows.length}`) });
  if (is(`GET ${V}/info`)) return ok({ dimensions: size, vectorCount: rows.length, processedUpToDatetime: rows.length ? daysAgo(0.1) : null, processedUpToMutation: rows.length ? hex('mutation') : null });
  if (is(`GET ${V}/list`)) {
    const from = Number(q.get('cursor') ?? 0), count = Number(q.get('count') ?? 100);
    return ok({ count: Math.min(count, rows.length - from), totalCount: rows.length, isTruncated: from + count < rows.length, nextCursor: from + count < rows.length ? String(from + count) : null, vectors: rows.slice(from, from + count).map(({ id }) => ({ id })) });
  }
  if (is(`GET ${V}/metadata_index/list`)) return ok({ metadataIndexes: filters });
  if (!is(`POST ${V}/.*`)) return false;
  if (what === 'metadata_index/create') {
    if (!body?.propertyName || !['string', 'number', 'boolean'].includes(body.indexType)) return fail(400, 40_013, 'Invalid metadata index');
    if (filters.length >= 10 || filters.some((f) => f.propertyName === body.propertyName)) return fail(400, 40_014, 'This property has an index already, or there are ten');
    filters.push({ propertyName: body.propertyName, indexType: body.indexType });
    return done();
  }
  if (what === 'metadata_index/delete') { const at = filters.findIndex((f) => f.propertyName === body?.propertyName); if (at < 0) return fail(404, 40_015, 'No such metadata index'); filters.splice(at, 1); return done(); }
  // Not in the documentation, but this is what it answers.
  if (what === 'delete_by_ids' && body.ids.length > 100) return fail(400, 40_007, `too many ids; max 100, got ${body.ids.length}`);
  if (what === 'get_by_ids') return ok(rows.filter((r) => body.ids.includes(r.id)).map(full));
  if (what === 'delete_by_ids') { for (const id of body.ids) { const at = rows.findIndex((r) => r.id === id); if (at >= 0) rows.splice(at, 1); } return done(); }
  if (what === 'query') {
    if (body?.vector?.length !== size) return fail(400, 40_006, `invalid query vector, expected ${size} dimensions, and got ${body?.vector?.length}`);
    if (!(body.topK >= 1 && body.topK <= (body.returnMetadata === 'all' || body.returnValues ? 50 : 100))) return fail(400, 40_025, 'topK is too large');
    const covered = Object.keys(body.filter ?? {}).every((name) => filters.some((f) => f.propertyName === name)), found = covered ? rows.filter((r) => fits(r, body.filter)) : [];
    const seed = Math.abs(Math.round((body.vector[0] ?? 0) * 1e6)) % Math.max(1, found.length), self = rows.findIndex((r, n) => numbers(n, 3).every((v, k) => v === body.vector[k]));
    const near = [...(self >= 0 && covered ? [rows[self]] : []), ...Array.from({ length: Math.min(body.topK, found.length) }, (_, n) => found[(seed + n * 8) % found.length]).filter((r, n, all) => all.indexOf(r) === n && r !== rows[self])].slice(0, body.topK);
    return ok({ count: near.length, matches: near.map((r, n) => ({ id: r.id, score: Math.round((index.config.metric === 'euclidean' ? n * 0.21 : (self >= 0 && !n ? 1 : 0.83) - n * 0.037) * 1e6) / 1e6, ...(r.namespace && { namespace: r.namespace }), ...(body.returnMetadata !== 'none' && { metadata: r.metadata }) })) });
  }
  return false;
}

/* ---------- Answers ---------- */

export default async function (ctx) {
  const { is, A, path, body, db, fail, ok, paged } = ctx;
  if (!/\/(ai|ai-search|vectorize)\//.test(path)) return false;
  if (db.refuse?.test(path)) { fail(403, 10000, 'Authentication error'); return true; }
  let m;
  if (path.includes('/ai-search/')) return (await aiSearch(ctx)) !== false;
  if (path.includes('/vectorize/')) { if (db.ai?.deny && path.endsWith('/info')) return false; return vectorize(ctx) !== false; }
  if ((m = is(`GET ${A}/ai/models`))) { paged(m[1] === db.accounts[0].id ? CATALOG.map(({ examples, ...row }) => (ctx.q.get('examples') === 'true' ? { ...row, examples } : row)) : []); return true; }
  if ((m = is(`GET ${A}/ai/models/((?:@cf/)?[\\w.-]+/[\\w.-]+)`)) && !m[2].endsWith('/schema')) { const hit = CATALOG.find((x) => x.model_id === m[2]); if (hit || m[2].startsWith('@cf/')) ok(hit ?? HOSTED(m[2])); else fail(404, 7502, 'Model not found'); return true; }
  if (is(`POST ${A}/ai/run/(@cf/baai/bge-(?:small|base)-en-v1.5)`)) { const size = path.includes('small') ? 384 : 768, list = [body.text].flat(); ok({ shape: [list.length, size], data: list.map((t) => numbers(t.length + 0.5, size)), pooling: 'mean' }); return true; }
  if (is(`POST ${A}/ai/run`)) {
    const model = CATALOG.find((x) => x.model_id === body?.model), why = db.aiMore?.failRun;
    if (why) { delete db.aiMore.failRun; fail(402, 2021, why); return true; }
    if (!model || !body.input || typeof body.input !== 'object') { fail(400, 7001, 'model and input are required'); return true; }
    if (!body.options?.gateway?.id) { fail(400, 7001, 'gateway is required'); return true; }
    if (model.model_id.startsWith('anthropic/')) ok({ id: 'msg_1', type: 'message', role: 'assistant', content: [{ type: 'text', text: ANSWER }], usage: { input_tokens: 21, output_tokens: 46 } });
    else if (model.modality === 'text-to-image') ok({ image: 'https://example.com/made-up-picture.png' });
    else ok({ id: 'c1', object: 'chat.completion', choices: [{ index: 0, message: { role: 'assistant', content: ANSWER } }], usage: { prompt_tokens: 21, completion_tokens: 46 } });
    return true;
  }
  return false;
}

/** Figures of the first account. The others never used any of it. */
export function graphql(query, variables, db) {
  const name = query.match(/query (\w+)/)?.[1];
  if (!['AiUsage', 'AiSearchMonth', 'AiSearchInstance', 'AiSearchQuestions', 'VectorizeMonth', 'VectorizeIndex'].includes(name)) return undefined;
  const mine = variables.account === db.accounts[0].id, answer = (row) => ({ viewer: { accounts: [row] } });
  const days = (from, to = Date.now()) => { const list = []; for (let t = Date.parse(String(from).slice(0, 10)); t <= to; t += DAY) list.push(iso(t).slice(0, 10)); return list; };
  if (name === 'AiUsage') {
    const models = [['@cf/meta/llama-3.3-70b-instruct-fp8-fast', 5200, 26, 210], ['@cf/openai/gpt-oss-120b', 2100, 18, 60], ['@cf/baai/bge-m3', 190, 0.4, 640], ['@cf/black-forest-labs/flux-1-schnell', 900, 43, 21]];
    const list = mine ? days(variables.first, Date.parse(variables.last)) : [], today = iso(Date.now()).slice(0, 10), part = (d) => (d === today ? 0.62 : 1);
    return answer({
      used: list.flatMap((date, d) => models.filter((_, i) => (d + i) % 7 !== 5).map(([modelId, neurons,, calls], i) => { const count = Math.round(wave(d, calls, i + 2) * part(date)); return { count, sum: { totalNeurons: wave(d, neurons, i + 2) * part(date), totalInputTokens: count * 412, totalOutputTokens: modelId.includes('bge') || modelId.includes('flux') ? 0 : count * 168, totalInferenceTimeMs: count * (i ? 640 : 2310) }, dimensions: { date, modelId } }; })),
      failed: list.filter((_, d) => d % 6 === 1).map((date) => ({ count: 7, dimensions: { date, modelId: models[1][0] } })),
    });
  }
  if (name === 'AiSearchMonth') return answer(mine ? { tokens: [{ sum: { tokens: 1_840_000 } }], images: [{ sum: { tokens: 62_000 } }], storage: [{ sum: { byteHours: 0.9e9 * 24 * 26 } }], semantic: [{ count: 1312 }], words: [{ count: 214 }] } : { tokens: [], images: [], storage: [], semantic: [], words: [] });
  if (name === 'VectorizeMonth') {
    const today = iso(Date.now()).slice(0, 10), row = (indexName, dims, vectorCount) => ({ max: { storedVectorDimensions: dims * vectorCount, vectorCount }, dimensions: { indexName, date: today } });
    return answer(mine ? { searched: [['product-search', 18_240, 14_250_000], ['support-articles', 932, 2_270_000]].map(([indexName, count, queriedVectorDimensions]) => ({ count, sum: { queriedVectorDimensions }, dimensions: { indexName } })), stored: [row('product-search', 768, 312), row('support-articles', 1024, 1284), row('image-similarity-experimental', 512, 312)] } : { searched: [], stored: [] });
  }
  if (name === 'AiSearchQuestions') return answer({ rows: mine ? [['how do i return shoes', 214, 131, 8], ['reset password', 188, 97, 5], ['when does my parcel arrive', 141, 60, 9], ['gift card balance', 77, 0, 0], ['student discount', 41, 3, 1]].map(([inputQuery, searchCount, clickCount, totalResult]) => ({ sum: { searchCount, clickCount }, avg: { totalResult }, dimensions: { inputQuery } })) : [] });
  // One index or one instance over time.
  const until = Date.parse(variables.until), since = Date.parse(variables.since), short = query.includes('time: datetimeHour'), step = query.match(/time: datetime(\w+)Minutes/) ? 900_000 : short ? 3_600_000 : DAY, times = [];
  for (let t = Math.ceil(since / step) * step; t < until; t += step) times.push(step === DAY ? iso(t).slice(0, 10) : iso(t).replace('.000', ''));
  if (name === 'VectorizeIndex') {
    const busy = mine && ['product-search', 'support-articles'].includes(variables.name), base = step === DAY ? 620 : 26, list = busy ? times : [];
    const counts = list.map((_, i) => wave(i, base, 3)), all = sumOf(counts);
    return answer({ all: busy ? [{ count: all, sum: { queriedVectorDimensions: all * 768 }, quantiles: { requestDurationMsP50: 31.4, requestDurationMsP95: 88.2 } }] : [], searches: list.map((time, i) => ({ count: counts[i], sum: { queriedVectorDimensions: counts[i] * 768 }, quantiles: { requestDurationMsP50: 28 + (i % 5), requestDurationMsP95: 80 + (i % 9) * 3 }, dimensions: { time } })), failed: busy ? [{ count: 14 }] : [], stored: list.map((time, i) => ({ max: { vectorCount: 240 + Math.round((i / Math.max(1, list.length - 1)) * 72) }, dimensions: { time } })) });
  }
  const busy = mine && ['help-pages', 'team-files'].includes(variables.id), list = busy ? times : [], group = (base, seed) => list.map((time, i) => ({ count: wave(i, base, seed), dimensions: { time, namespaceId: 'default' } }));
  return answer({ meaning: group(step === DAY ? 38 : 2, 2), words: group(step === DAY ? 7 : 1, 4), tokens: list.map((time, i) => ({ sum: { tokens: i % 4 ? 0 : wave(i, 61_000, 3) }, dimensions: { time, namespaceId: 'default' } })) });
}
