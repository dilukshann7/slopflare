import { CACHE_TIMES, CLOSENESS, INTERVALS, rulesProblem, waysOf, type Instance } from './ai-search.ts';
import { lines } from './format.ts';
import type { Field, Form, Row } from './resource.ts';

/** The models of Workers AI that AI Search can write answers with. */
export const WRITERS = ['@cf/meta/llama-3.3-70b-instruct-fp8-fast', '@cf/meta/llama-3.1-8b-instruct-fast', '@cf/meta/llama-3.1-8b-instruct-fp8', '@cf/meta/llama-4-scout-17b-16e-instruct', '@cf/deepseek-ai/deepseek-v4-flash-0731', '@cf/deepseek-ai/deepseek-v4-pro-0813', '@cf/openai/gpt-oss-120b', '@cf/openai/gpt-oss-20b', '@cf/qwen/qwen3.8-27b', '@cf/qwen/qwen3-30b-a3b-fp8', '@cf/moonshotai/kimi-k2.7-code', '@cf/zai-org/glm-4.7-flash', '@cf/zai-org/glm-5.3-flash', '@cf/zai-org/glm-5.3'];
/** Models that turn text into numbers. It cannot be changed later. */
export const MEANING_MODELS: [string, string][] = [['@cf/qwen/qwen3-embedding-0.6b', 'Qwen3 Embedding, for text'], ['@cf/qwen/qwen3-vl-embedding-2b', 'Qwen3 VL Embedding, for text and pictures'], ['@cf/baai/bge-m3', 'BGE M3, for many languages'], ['@cf/baai/bge-large-en-v1.5', 'BGE Large, for English'], ['@cf/google/embeddinggemma-300m', 'EmbeddingGemma, small and quick'], ['openai/text-embedding-3-small', 'OpenAI Text Embedding 3 Small'], ['openai/text-embedding-3-large', 'OpenAI Text Embedding 3 Large'], ['google-ai-studio/gemini-embedding-001', 'Gemini Embedding 001'], ['google-ai-studio/gemini-embedding-2', 'Gemini Embedding 2, for text and pictures']];

const whole = (value: unknown, name: string, from: number, to: number) => {
  const n = Number(value);
  if (String(value).trim() === '' || !Number.isInteger(n) || n < from || n > to) throw new Error(`${name} has to be a whole number from ${from} to ${to.toLocaleString('en-US')}.`);
  return n;
};
const modelFields = (path: string, label: string, when?: (form: Form) => boolean): Field[] => [
  { path, label, type: 'select', options: [['', 'Chosen by Cloudflare'], ...WRITERS.map((id): [string, string] => [id, id.replace(/^@cf\//, '')]), ['own', 'Another model']], ...(when && { when }) },
  { path: `${path}_own`, label: 'Its name at AI Gateway', placeholder: 'openai/gpt-5-mini', hint: 'It is paid as AI Gateway pays for it.', when: (form) => form[path] === 'own' && (!when || when(form)) },
];
const modelStart = (path: string, value?: unknown) => { const id = String(value ?? ''), known = !id || WRITERS.includes(id); return { [path]: known ? id : 'own', [`${path}_own`]: known ? '' : id }; };
const modelOf = (form: Form, path: string) => {
  if (form[path] !== 'own') return String(form[path] ?? '');
  const own = String(form[`${path}_own`] ?? '').trim();
  if (!/^[^\s/]+\/\S+$/.test(own)) throw new Error('Write the model as provider/model, such as openai/gpt-5-mini.');
  return own;
};

export interface SearchForm {
  title: string;
  note?: string;
  fields: Field[];
  /** What the form shows for an instance. */
  start: (i: Instance) => Row;
  /** What the instance should have. Throws what is wrong. */
  change: (form: Form, i: Instance) => Row;
}
export type FormName = 'interval' | 'rules' | 'query' | 'ways' | 'pieces' | 'results' | 'rewrite' | 'answer' | 'cache' | 'gateway';

const REREAD = 'All files are read again after this, which counts towards your free tokens.';
export const FORMS: Record<FormName, SearchForm> = {
  interval: {
    title: 'Look for changes', note: 'Only new and changed files are read, so a short time costs little.',
    fields: [{ path: 'every', label: 'Every', type: 'select', options: INTERVALS }],
    start: (i) => ({ every: String(i.sync_interval ?? 86_400) }), change: (form) => ({ sync_interval: Number(form.every) }),
  },
  rules: {
    title: 'Which files are read', note: 'One rule per line. A star stands for any text, and two stars also for folders. Capital letters count.',
    fields: [
      { path: 'only', label: 'Only these', type: 'lines', optional: true, placeholder: '**/docs/**', hint: 'Empty: everything' },
      { path: 'not', label: 'But not these', type: 'lines', optional: true, placeholder: '**/drafts/**', hint: 'This wins over the first list' },
    ],
    start: (i) => ({ only: i.source_params?.include_items ?? [], not: i.source_params?.exclude_items ?? [] }),
    change: (form) => {
      const only = lines(String(form.only ?? '')), not = lines(String(form.not ?? '')), wrong = rulesProblem(only) ?? rulesProblem(not);
      if (wrong) throw new Error(wrong);
      return { source_params: { include_items: only, exclude_items: not } };
    },
  },
  query: {
    title: 'What is read from the database', note: 'Every row becomes a file. A column id is needed, and title and content are used as they are called.',
    fields: [{ path: 'query', label: 'SELECT query', type: 'area' }],
    start: (i) => ({ query: i.source_params?.d1?.query ?? '' }),
    change: (form, i) => {
      const query = String(form.query ?? '').trim();
      if (!/^(select|with)\b/i.test(query)) throw new Error('The query has to begin with SELECT.');
      if (query.length > 10_000) throw new Error('The query can have at most 10,000 characters.');
      return { source_params: { d1: { ...i.source_params?.d1, query } } };
    },
  },
  ways: {
    title: 'Find by', note: REREAD,
    fields: [
      { path: 'way', label: 'Searches look at', type: 'select', options: [['hybrid', 'Meaning and words'], ['vector', 'Only the meaning'], ['keyword', 'Only the words']], hint: 'Words are best for names and codes, meaning for questions.' },
      { path: 'cut', label: 'Compare words', type: 'select', options: [['porter', 'By their root, best for texts'], ['trigram', 'By parts of them, best for code and for Chinese, Japanese or Korean']], when: (form) => form.way !== 'vector' },
    ],
    start: (i) => ({ way: waysOf(i)[0], cut: i.indexing_options?.keyword_tokenizer ?? 'porter' }),
    change: (form) => ({ index_method: { vector: form.way !== 'keyword', keyword: form.way !== 'vector' }, ...(form.way !== 'vector' && { indexing_options: { keyword_tokenizer: form.cut } }) }),
  },
  pieces: {
    title: 'Size of the pieces', note: 'Files are cut into pieces before they are indexed. New values are used for files that are indexed from then on.',
    fields: [
      { path: 'size', label: 'Tokens in a piece', type: 'number', hint: 'From 64. Small pieces are found more exactly, large ones say more.' },
      { path: 'overlap', label: 'Shared with the next one, in percent', type: 'number', hint: 'From 0 to 30. Shared text is billed twice.' },
    ],
    start: (i) => ({ size: i.chunk_size ?? '', overlap: i.chunk_overlap ?? 10 }),
    change: (form) => ({ chunk_size: whole(form.size, 'The size', 64, 100_000), chunk_overlap: whole(form.overlap, 'The shared part', 0, 30) }),
  },
  results: {
    title: 'Results', note: 'An app can ask for something else in its request.',
    fields: [
      { path: 'most', label: 'At most', type: 'number', hint: 'From 1 to 50 pieces' },
      { path: 'score', label: 'Smallest score', type: 'number', hint: 'From 0 to 1. Pieces below it are left out.' },
    ],
    start: (i) => ({ most: i.max_num_results ?? 10, score: i.score_threshold ?? 0.4 }),
    change: (form) => {
      const score = Number(form.score);
      if (String(form.score).trim() === '' || !(score >= 0 && score <= 1)) throw new Error('The smallest score has to be from 0 to 1.');
      return { max_num_results: whole(form.most, 'The number of results', 1, 50), score_threshold: score };
    },
  },
  rewrite: {
    title: 'Rewrite follow-up questions', note: 'A model turns “and how much is it?” into a question that can be searched for. The first question of a conversation stays as it is.',
    fields: [
      { path: 'on', label: 'Rewrite follow-up questions', type: 'switch' },
      ...modelFields('model', 'Model', (form) => form.on === true),
      { path: 'prompt', label: 'Instructions', type: 'area', optional: true, hint: 'Empty: those of Cloudflare', when: (form) => form.on === true },
    ],
    start: (i) => ({ on: !!i.rewrite_query, ...modelStart('model', i.rewrite_model), prompt: i.system_prompt_rewrite_query ?? '' }),
    change: (form) => (form.on ? { rewrite_query: true, rewrite_model: modelOf(form, 'model'), system_prompt_rewrite_query: String(form.prompt ?? '').trim() } : { rewrite_query: false }),
  },
  answer: {
    title: 'Answers', note: 'The model is billed for every answer, apart from the search.',
    fields: [
      ...modelFields('model', 'Model that writes them'),
      { path: 'prompt', label: 'Instructions', type: 'area', optional: true, placeholder: 'Answer in one short paragraph. Say so if the files do not contain the answer.', hint: 'Empty: those of Cloudflare' },
    ],
    start: (i) => ({ ...modelStart('model', i.ai_search_model), prompt: i.system_prompt_ai_search ?? '' }),
    change: (form) => ({ ai_search_model: modelOf(form, 'model'), system_prompt_ai_search: String(form.prompt ?? '').trim() }),
  },
  cache: {
    title: 'Use answers again', note: 'A question that is like an earlier one gets the same answer. It is quicker and saves the cost of the model.',
    fields: [
      { path: 'on', label: 'Use answers again', type: 'switch' },
      { path: 'like', label: 'If it is', type: 'select', options: CLOSENESS, when: (form) => form.on === true },
      { path: 'time', label: 'For', type: 'select', options: CACHE_TIMES, when: (form) => form.on === true },
    ],
    start: (i) => ({ on: i.cache !== false, like: i.cache_threshold ?? 'close_enough', time: String(i.cache_ttl ?? 172_800) }),
    change: (form) => (form.on ? { cache: true, cache_threshold: form.like, cache_ttl: Number(form.time) } : { cache: false }),
  },
  gateway: {
    title: 'AI Gateway', note: 'Requests to models then go through this gateway, so its logs and limits count for them.',
    fields: [{ path: 'gateway', label: 'Gateway', type: 'select', optional: true, from: { path: 'ai-gateway/gateways', value: 'id', label: 'id', perPage: 100 } }],
    start: (i) => ({ gateway: i.ai_gateway_id ?? '' }), change: (form) => ({ ai_gateway_id: form.gateway || null }),
  },
};

/** What the ways of searching are called in a sentence. */
export const wayText = (i: Instance) => ({ hybrid: 'the meaning and the words', vector: 'the meaning', keyword: 'the words' })[waysOf(i)[0]];

/* ---------- Fields of files ---------- */

export type FieldType = 'text' | 'number' | 'boolean' | 'datetime';
export interface FileField { field_name: string; data_type: FieldType }
export const FIELD_TYPES: [FieldType, string][] = [['text', 'Text'], ['number', 'Number'], ['boolean', 'Yes or no'], ['datetime', 'Date and time']];
const RESERVED = ['timestamp', 'folder', 'filename', 'file'];
export const MOST_FIELDS = 5;
export function fieldsProblem(fields: FileField[]): string | null {
  const names = fields.map((f) => f.field_name.toLowerCase());
  if (names.some((n) => !n)) return 'Give every field a name, or take it away.';
  const long = names.find((n) => n.length > 64);
  if (long) return `The name ${long.slice(0, 30)}… is longer than 64 characters.`;
  const taken = names.find((n) => RESERVED.includes(n));
  if (taken) return `The name ${taken} is used by AI Search itself. Choose another one.`;
  const twice = names.find((n, at) => names.indexOf(n) !== at);
  return twice ? `The field ${twice} is there twice.` : null;
}
/** Names of the fields that an app sent together with a file. AI Search makes the others itself, for every file. */
export const ownFields = (metadata: Row | null | undefined) => Object.keys(metadata ?? {}).filter((name) => !RESERVED.includes(name.toLowerCase()));
/** How a file gets a value for a field, by where it comes from. */
const FROM: Record<string, string> = { r2: 'Set them as custom metadata of the objects in the bucket.', 'web-crawler': 'Write them as <meta> tags in your pages.', d1: 'Return them from the query as columns, such as meta_category.' };
export const fieldsFrom = (type: Instance['type']) => FROM[type ?? ''] ?? 'Send them with the file when an app uploads it.';
