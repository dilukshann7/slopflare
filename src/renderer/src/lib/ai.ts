/** Reads what Workers AI says about its models, and what the models answer. */

export interface Model {
  name: string;
  description?: string;
  task?: { name: string; description?: string } | null;
  properties?: { property_id: string; value: unknown }[];
}

export interface Schema {
  type?: string | string[];
  title?: string;
  description?: string;
  contentType?: string;
  format?: string;
  properties?: Record<string, Schema>;
  required?: string[];
  items?: Schema;
  oneOf?: Schema[];
  anyOf?: Schema[];
  enum?: unknown[];
  default?: unknown;
  minimum?: number;
  maximum?: number;
}

export interface ModelSchema {
  input?: Schema;
  output?: Schema;
}

/* ---------- The catalogue ---------- */

export const shortName = (name: string) => name.split('/').pop()!;
export const author = (name: string) => name.split('/').at(-2) ?? '';
/** Model names contain slashes and "@", and Cloudflare documents both unescaped in the path. */
export const modelPath = (name: string) => name.split('/').map((part) => encodeURIComponent(part).replace(/%40/g, '@')).join('/');

const FEATURES: [id: string, label: string][] = [['function_calling', 'Function calling'], ['reasoning', 'Reasoning'], ['vision', 'Sees pictures'], ['lora', 'LoRA']];

export function facts(model: Model) {
  const all = new Map((Array.isArray(model.properties) ? model.properties : []).map((p) => [p.property_id, p.value]));
  const yes = (id: string) => all.has(id) && all.get(id) !== false && all.get(id) !== 'false';
  const context = Number(all.get('context_window') ?? all.get('max_input_tokens'));
  const price = all.get('price');
  const ends = all.get('planned_deprecation_date');
  const terms = all.get('terms');
  return {
    context: context > 0 ? context : undefined,
    prices: (Array.isArray(price) ? price : []).filter((p) => typeof p?.price === 'number' && p.unit).map((p) => ({ amount: money(p.price, p.currency), unit: String(p.unit) })),
    features: FEATURES.filter(([id]) => yes(id)).map(([, label]) => label),
    beta: yes('beta'),
    ends: typeof ends === 'string' && !Number.isNaN(Date.parse(ends)) ? ends : undefined,
    terms: typeof terms === 'string' && terms.startsWith('https://') ? terms : undefined,
  };
}

/** Prices per token are tiny, so they keep every digit that Cloudflare returned. */
const money = (value: number, currency = 'USD') => new Intl.NumberFormat('en-US', { style: 'currency', currency, minimumFractionDigits: 2, maximumFractionDigits: 10 }).format(value);

export const tokens = (n: number) => (n >= 999_500 ? `${Math.round(n / 100_000) / 10}M` : n >= 1000 ? `${Math.round(n / 1000)}k` : String(n));

/** Tasks with their number of models, the largest first. */
export function tasksOf(models: Model[]): [task: string, count: number][] {
  const count = new Map<string, number>();
  for (const m of models) if (m.task?.name) count.set(m.task.name, (count.get(m.task.name) ?? 0) + 1);
  return [...count].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
}

export function findModels(models: Model[], text: string, task: string): Model[] {
  const words = text.toLowerCase().split(/\s+/).filter(Boolean);
  return models.filter((m) => {
    if (task && m.task?.name !== task) return false;
    const all = `${m.name} ${m.description ?? ''} ${m.task?.name ?? ''}`.toLowerCase();
    return words.every((w) => all.includes(w));
  });
}

/* ---------- What a model accepts ---------- */

/** The alternatives of a schema, each complete with the properties that all of them share. */
export function variants(schema?: Schema): Schema[] {
  if (!schema) return [];
  const { oneOf, anyOf, ...own } = schema;
  const nested = [...(oneOf ?? []), ...(anyOf ?? [])].flatMap(variants);
  if (!nested.length) return [own];
  return nested.map((v) => ({ ...own, ...v, ...(own.properties || v.properties ? { properties: { ...own.properties, ...v.properties } } : {}), required: [...new Set([...(own.required ?? []), ...(v.required ?? [])])] }));
}

export type Mode = 'chat' | 'image' | 'translate' | 'summarize' | 'classify' | 'embed' | 'json' | 'file';

/**
 * What each form sends: `needs` always, `may` when the person fills it in. Cloudflare publishes only one
 * of the inputs of some models. If that one has `or`, its own examples still use what the form sends.
 */
const FORMS: Record<string, { mode: Mode; needs: string[]; may?: string[]; or?: string }> = {
  'text generation': { mode: 'chat', needs: ['messages'], may: ['max_tokens', 'max_completion_tokens'], or: 'prompt' },
  'text to image': { mode: 'image', needs: ['prompt'] },
  translation: { mode: 'translate', needs: ['text', 'target_lang'], may: ['source_lang'] },
  summarization: { mode: 'summarize', needs: ['input_text'], may: ['max_length'] },
  'text classification': { mode: 'classify', needs: ['text'] },
  'text embeddings': { mode: 'embed', needs: ['text'], or: 'contexts' },
};

const isFile = (s: Schema) => s.format === 'binary' || (!!s.contentType && !/json/.test(s.contentType));
/** Pictures arrive as they are, and other files do not. */
const isPicture = (s: Schema) => isFile(s) && /^image\//.test(s.contentType ?? '');

/**
 * How to work with a model: with one of the forms, by writing JSON, or not at all because it only
 * answers with a file. `input` is the alternative of its schema that the form fills. A model without
 * a schema is trusted to work like others with the same task.
 */
export function plan(task: string | undefined, schema?: ModelSchema): { mode: Mode; input?: Schema; multipart?: boolean } {
  const outputs = variants(schema?.output).filter((s) => s.type && !s.contentType?.includes('event-stream'));
  if (outputs.length && outputs.every(isFile) && !outputs.every(isPicture)) return { mode: 'file' };
  const form = FORMS[(task ?? '').toLowerCase().replace(/[^a-z]+/g, ' ')];
  const inputs = variants(schema?.input).filter((s) => s.properties && Object.keys(s.properties).length);
  if (!form) return { mode: 'json' };
  if (!inputs.length) return { mode: form.mode };
  // FLUX.2 takes form data, which its schema describes only as "multipart".
  if (form.mode === 'image' && inputs[0].properties!.multipart) return { mode: 'image', multipart: true };
  const known = [...form.needs, ...(form.may ?? [])];
  const input = inputs.find((s) => form.needs.every((name) => s.properties![name]) && (s.required ?? []).every((name) => known.includes(name))) ?? inputs.find((s) => form.or && s.properties![form.or]);
  return input ? { mode: form.mode, input } : { mode: 'json' };
}

/** A property that may also be null counts as its other type. */
function solid(schema: Schema): Schema {
  const others = [...(schema.anyOf ?? []), ...(schema.oneOf ?? [])].filter((s) => s.type !== 'null');
  return others.length === 1 ? { ...schema, ...others[0], description: schema.description ?? others[0].description, default: schema.default } : schema;
}

export const property = (input: Schema | undefined, name: string): Schema | undefined => (input?.properties?.[name] ? solid(input.properties[name]) : undefined);

function typeOf(schema: Schema, depth = 0): string {
  const s = solid(schema);
  if (s.enum) return s.enum.length > 6 ? `one of ${s.enum.length} values` : s.enum.join(' or ');
  const options = [...(s.oneOf ?? []), ...(s.anyOf ?? [])];
  if (options.length) return [...new Set(options.map((o) => typeOf(o, depth + 1)))].join(' or ');
  if (s.format === 'binary') return 'file';
  if (s.type === 'array') return `list of ${depth || !s.items ? 'values' : { string: 'texts', number: 'numbers', integer: 'numbers', object: 'objects' }[String(solid(s.items).type)] ?? 'values'}`;
  const names: Record<string, string> = { string: 'text', integer: 'whole number', number: 'number', boolean: 'true or false', object: 'object' };
  return [s.type].flat().map((t) => names[t ?? ''] ?? 'any value').join(' or ');
}

export interface Accepts {
  title?: string;
  fields: { name: string; type: string; required: boolean; about: string }[];
}

export function accepts(schema?: Schema): Accepts[] {
  return variants(schema).filter((s) => s.properties).map((s) => ({
    title: s.title,
    fields: Object.entries(s.properties!)
      .map(([name, p]) => ({ name, type: typeOf(p), required: !!s.required?.includes(name), about: [p.description, p.default !== undefined && p.default !== null && `Default: ${JSON.stringify(p.default)}`].filter(Boolean).join(' ') }))
      .sort((a, b) => Number(b.required) - Number(a.required)),
  }));
}

/** A request to start from: the required properties, still empty. */
export function sample(schema?: Schema): unknown {
  const all = variants(schema);
  const s = all.find((v) => v.properties) ?? all[0];
  if (!s) return {};
  if (s.default !== undefined && s.default !== null) return s.default;
  if (s.enum) return s.enum[0];
  if (s.properties) {
    const names = s.required?.length ? s.required : Object.keys(s.properties).slice(0, 1);
    return Object.fromEntries(names.map((n) => [n, sample(s.properties![n])]));
  }
  if (s.type === 'array') return s.items?.properties ? [sample(s.items)] : [];
  if (s.type === 'number' || s.type === 'integer') return s.minimum ?? 0;
  if (s.type === 'boolean') return false;
  return s.type === 'string' ? '' : {};
}

/** The property of a request that takes a file, and how its bytes are written there. */
export interface FileInput {
  name: 'audio' | 'image';
  as: 'numbers' | 'base64';
}

/** Null for a model that takes no file, "other" for one that needs a file in a way that JSON cannot carry. */
export function fileInput(schema?: Schema): FileInput | 'other' | null {
  const all = variants(schema);
  let stuck = 0;
  for (const v of all) {
    const found = (['audio', 'image'] as const).flatMap((name) => (v.properties?.[name] ? [{ name, kinds: variants(v.properties[name]) }] : []));
    for (const { name, kinds } of found) {
      if (kinds.some((k) => k.type === 'array' && k.items && ['number', 'integer'].includes(String(solid(k.items).type)))) return { name, as: 'numbers' };
      if (kinds.some((k) => k.type === 'string' && /base64/i.test(k.description ?? ''))) return { name, as: 'base64' };
    }
    if (isFile(v) || found.some(({ name, kinds }) => v.required?.includes(name) && kinds.every((k) => k.type === 'object' || isFile(k)))) stuck++;
  }
  return all.length && stuck === all.length ? 'other' : null;
}

/** The request as JSON, with a file in it. It is put together as text, because lists of millions of numbers are slow to pass on. */
export function withFile(body: Record<string, unknown>, { name, as }: FileInput, file: Uint8Array): string {
  let value: string;
  if (as === 'numbers') value = `[${file.join(',')}]`;
  else {
    let binary = '';
    for (let i = 0; i < file.length; i += 0x8000) binary += String.fromCharCode(...file.subarray(i, i + 0x8000));
    value = `"${btoa(binary)}"`;
  }
  const rest = JSON.stringify({ ...body, [name]: undefined }).slice(1, -1);
  return `{${rest}${rest && ','}"${name}":${value}}`;
}

/* ---------- What a model answers ---------- */

export interface Usage {
  input?: number;
  output?: number;
}

export interface Answer {
  text: string;
  /** What a reasoning model wrote before its answer. */
  thinking?: string;
  usage?: Usage;
  /** The answer stopped because it reached the token limit. */
  cut?: boolean;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any;
const joined = (content: Json): string => (typeof content === 'string' ? content : Array.isArray(content) ? content.map((c) => (typeof c === 'string' ? c : c?.text ?? '')).join('') : '');
const count = (...values: unknown[]) => values.find((v): v is number => typeof v === 'number');

export function usageOf(result: Json): Usage | undefined {
  const u = result?.usage ?? result?.usageMetadata;
  const usage = { input: count(u?.prompt_tokens, u?.input_tokens, u?.promptTokenCount), output: count(u?.completion_tokens, u?.output_tokens, u?.candidatesTokenCount) };
  return usage.input === undefined && usage.output === undefined ? undefined : usage;
}

/** Text models answer in one of five shapes, depending on whose model it is. Returns null for anything else. */
export function readAnswer(result: Json, limit?: number): Answer | null {
  let text: string;
  let thinking = '';
  let cut: boolean | undefined;
  if (typeof result === 'string') text = result;
  else if (Array.isArray(result?.choices) && result.choices.length) {
    const { message, text: plain, finish_reason } = result.choices[0];
    text = joined(message?.content) || plain || '';
    thinking = joined(message?.reasoning_content ?? message?.reasoning);
    cut = finish_reason === 'length';
  } else if (Array.isArray(result?.output)) {
    const of = (type: string) => result.output.filter((o: Json) => o?.type === type);
    text = of('message').map((o: Json) => joined(o.content)).join('\n\n');
    thinking = of('reasoning').map((o: Json) => joined(o.content) || joined(o.summary)).join('\n\n');
    cut = result.status === 'incomplete';
  } else if (Array.isArray(result?.content)) {
    text = joined(result.content);
    thinking = result.content.map((c: Json) => c?.thinking ?? '').join('');
    cut = result.stop_reason === 'max_tokens';
  } else if (Array.isArray(result?.candidates) && result.candidates.length) {
    text = joined(result.candidates[0].content?.parts);
    cut = result.candidates[0].finishReason === 'MAX_TOKENS';
  } else if (result?.response !== undefined && result.response !== null) text = typeof result.response === 'string' ? result.response : JSON.stringify(result.response, null, 2);
  else return null;

  // Some models write their thoughts into the answer, and some leave out the opening tag.
  const marked = /^\s*(?:<think>)?([\s\S]*?)<\/think>/.exec(text);
  if (marked) {
    thinking ||= marked[1];
    text = text.slice(marked[0].length);
  } else if (/^\s*<think>/.test(text)) {
    thinking ||= text.replace(/^\s*<think>/, '');
    text = '';
  }
  const usage = usageOf(result);
  return { text: text.trim(), thinking: thinking.trim() || undefined, usage, cut: cut ?? (!!limit && usage?.output !== undefined && usage.output >= limit) };
}

/** Data address of the picture in an answer. */
export function pictureOf(result: Json): { src: string; type: string } | null {
  const data = result?.image;
  if (typeof data !== 'string' || !data || /^https?:/.test(data)) return null;
  if (data.startsWith('data:image/')) return { src: data, type: data.slice(11, data.indexOf(';')).replace('jpeg', 'jpg') };
  const type = data.startsWith('/9j/') ? 'jpeg' : data.startsWith('UklGR') ? 'webp' : 'png';
  return { src: `data:image/${type};base64,${data}`, type: type.replace('jpeg', 'jpg') };
}

/** The address of a file, for models that keep their answer somewhere else for a while. */
export const linkOf = (result: Json): string | null => [result?.image, result?.video, result?.audio, result?.images?.[0], result?.url].map((v) => v?.url ?? v).find((v) => typeof v === 'string' && v.startsWith('https://')) ?? null;

/** The picture that a model sent as a file. */
export const pictureIn = (file?: { contentType: string; base64?: string }) => (file?.base64 && /^image\//.test(file.contentType) ? pictureOf({ image: `data:${file.contentType.split(';')[0]};base64,${file.base64}` }) : null);

/** Data address of the sound in an answer, for models that write it as text. */
export function soundOf(result: Json): { src: string; type: string } | null {
  const data = result?.audio;
  if (typeof data !== 'string' || data.length < 200 || /[^\w+/=]/.test(data.slice(0, 200))) return null;
  const type = data.startsWith('UklGR') ? 'wav' : data.startsWith('T2dn') ? 'ogg' : data.startsWith('ZkxhQ') ? 'flac' : 'mp3';
  return { src: `data:audio/${type === 'mp3' ? 'mpeg' : type};base64,${data}`, type };
}

export function labelsOf(result: Json): { label: string; value: number }[] | null {
  if (!Array.isArray(result) || !result.length || !result.every((r) => typeof r?.label === 'string' && typeof r.score === 'number')) return null;
  return result.map((r) => ({ label: r.label, value: r.score })).sort((a, b) => b.value - a.value);
}

export function vectorsOf(result: Json): number[][] | null {
  if (!Array.isArray(result?.data) || !result.data.length) return null;
  const list = result.data.map((v: Json) => (Array.isArray(v) ? v : v?.embedding));
  return list.every((v: Json) => Array.isArray(v) && typeof v[0] === 'number') ? list : null;
}

/** Cosine similarity: 1 for texts that mean the same, about 0 for unrelated ones. */
export function similarity(a: number[], b: number[]): number {
  let dot = 0, x = 0, y = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    x += a[i] ** 2;
    y += b[i] ** 2;
  }
  return x && y ? dot / Math.sqrt(x * y) : 0;
}

/** A copy for reading, without the bulk of encoded files and long number lists. */
export function shorten(value: unknown): unknown {
  if (typeof value === 'string') return value.length > 4000 ? `${value.slice(0, 120)}… (${value.length.toLocaleString('en-US')} characters)` : value;
  if (Array.isArray(value)) return value.length > 16 && value.every((v) => typeof v === 'number') ? [...value.slice(0, 8), `… ${(value.length - 8).toLocaleString('en-US')} more`] : value.map(shorten);
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, shorten(v)]));
  return value;
}

/* ---------- Showing text ---------- */

export type Block = { kind: 'text' | 'heading'; text: string } | { kind: 'code'; text: string; lang: string };

/** Splits an answer into code, headings and other text. The rest of Markdown reads well as it is. */
export function blocks(text: string): Block[] {
  const out: Block[] = [];
  let code: { kind: 'code'; text: string; lang: string } | null = null;
  let plain: string[] = [];
  const flush = () => {
    const joinedText = plain.join('\n').replace(/^\n+|\s+$/g, '');
    if (joinedText) out.push({ kind: 'text', text: joinedText });
    plain = [];
  };
  for (const line of text.split('\n')) {
    const fence = /^\s*```\s*([\w+#.-]*)\s*$/.exec(line);
    if (code) {
      if (fence && !fence[1]) code = null;
      else code.text += (code.text ? '\n' : '') + line;
    } else if (fence) {
      flush();
      code = { kind: 'code', text: '', lang: fence[1] };
      out.push(code);
    } else if (/^#{1,6} /.test(line)) {
      flush();
      out.push({ kind: 'heading', text: line.replace(/^#+ /, '').replace(/\*\*/g, '') });
    } else plain.push(line.replace(/^(\s*)[*-] /, '$1• '));
  }
  flush();
  return out;
}

/** Splits text into plain, bold and code pieces. */
export function spans(text: string): { kind: 'plain' | 'bold' | 'code'; text: string }[] {
  return text.split(/(`[^`\n]+`|\*\*[^*\n]+\*\*)/).filter(Boolean).map((part) => (/^`[^`]+`$/.test(part) ? { kind: 'code', text: part.slice(1, -1) } : /^\*\*[^*]+\*\*$/.test(part) ? { kind: 'bold', text: part.slice(2, -2) } : { kind: 'plain', text: part }));
}

/** Languages of M2M100, Cloudflare's translation model. */
export const LANGUAGES = 'af am ar ast az ba be bg bn br bs ca ceb cs cy da de el en es et fa ff fi fr fy ga gd gl gu ha he hi hr ht hu hy id ig ilo is it ja jv ka kk km kn ko lb lg ln lo lt lv mg mk ml mn mr ms my ne nl no ns oc or pa pl ps pt ro ru sd si sk sl so sq sr ss su sv sw ta th tl tn tr uk ur uz vi wo xh yi yo zh zu'.split(' ');
