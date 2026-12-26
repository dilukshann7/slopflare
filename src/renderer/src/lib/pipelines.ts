import type { Row } from './resource.ts';

/** The rule of Cloudflare's own tool, because the SQL uses these names for tables. */
export const nameProblem = (name: string): string | null => (!name.trim() ? 'Name is required.' : !/^\w{1,128}$/.test(name.trim()) ? 'The name can have letters, numbers and underscores only, because the SQL uses it.' : null);

/** Several can be deleted, so each of them needs a name of its own. */
export const nameIn = (rows: Row[] | undefined, id: string, noun: string): string => rows?.find((r) => r.id === id)?.name ?? `${rows ? `A deleted ${noun}` : noun.replace(/^./, (c) => c.toUpperCase())} (${id.slice(0, 6)})`;

/* ---------- Streams ---------- */

/** Types that an event sent as JSON usually needs. Lists and nested objects are kept as JSON. */
export const FIELD_TYPES: [string, string][] = [
  ['string', 'Text'], ['int64', 'Whole number'], ['float64', 'Decimal number'], ['bool', 'True or false'],
  ['timestamp:millisecond', 'Time (text or milliseconds)'], ['timestamp:second', 'Time (text or seconds)'], ['json', 'Object or list (JSON)'],
];
const OTHER_TYPES: Record<string, string> = { int32: 'Whole number, 32 bit', float32: 'Decimal number, 32 bit', binary: 'Binary, as Base64', list: 'List', struct: 'Object', timestamp: 'Time' };
export const typeName = ({ type, unit }: { type: string; unit?: string }) => FIELD_TYPES.find(([id]) => id === (unit ? `${type}:${unit}` : type))?.[1] ?? OTHER_TYPES[type] ?? type;

export interface SchemaField { name: string; type: string; unit?: string; required?: boolean; items?: SchemaField; fields?: SchemaField[] }
export interface FieldDraft { name: string; type: string; required: boolean }

const TIME = /^\d{4}-\d\d-\d\d[T ]\d\d:\d\d(:\d\d(\.\d+)?)?(Z|[+-]\d\d:?\d\d)$/;
const typeOf = (value: unknown): string => (typeof value === 'boolean' ? 'bool' : typeof value === 'number' ? (Number.isInteger(value) ? 'int64' : 'float64') : typeof value === 'string' ? (TIME.test(value) ? 'timestamp:millisecond' : 'string') : 'json');

/** Fields that fit example events: one object, or a list of them. Throws an explanation. */
export function fieldsFrom(text: string): FieldDraft[] {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch (e) {
    throw new Error(`This is not valid JSON. ${(e as Error).message}`);
  }
  const events = Array.isArray(value) ? value : [value];
  if (!events.length || events.some((e) => e === null || typeof e !== 'object' || Array.isArray(e))) throw new Error('Paste one event such as {"user": "mia"}, or a list of them.');
  const names = [...new Set(events.flatMap((e) => Object.keys(e)))];
  if (!names.length) throw new Error('This event has no fields.');
  return names.map((name) => {
    const values = events.map((e) => e[name]).filter((v) => v !== null && v !== undefined);
    const types = [...new Set(values.map(typeOf))];
    // Whole and decimal numbers fit into one field, anything else that is mixed does not.
    const type = types.length === 1 ? types[0] : types.length && types.every((t) => t === 'int64' || t === 'float64') ? 'float64' : types.length ? 'json' : 'string';
    return { name, type, required: values.length === events.length };
  });
}

export interface StreamDraft { name: string; fixed: boolean; fields: FieldDraft[]; http: boolean; login: boolean; origins: string }

/** Websites that may send events from the browser: an address without a path, or * for all. */
export function originsOf(text: string): string[] {
  return [...new Set(text.split(/[\n,]/).map((s) => s.trim().replace(/\/$/, '')).filter(Boolean))];
}
export function originsProblem(text: string): string | null {
  const list = originsOf(text), wrong = list.find((o) => o !== '*' && !/^https?:\/\/[^/\s]+$/i.test(o));
  if (wrong) return `“${wrong}” is not the address of a website, such as https://example.com.`;
  if (list.includes('*') && list.length > 1) return 'With *, every website may send events, so leave out the others.';
  if (list.length > 5) return 'At most 5 websites can be listed.';
  return null;
}

export function streamProblem(d: StreamDraft): string | null {
  const name = nameProblem(d.name);
  if (name) return name;
  if (d.fixed) {
    if (!d.fields.length) return 'Add at least one field.';
    if (d.fields.some((f) => !f.name.trim())) return 'Every field needs a name.';
    const twice = d.fields.find((f, i) => d.fields.findIndex((x) => x.name.trim() === f.name.trim()) !== i);
    if (twice) return `The field “${twice.name.trim()}” is there twice.`;
  }
  return d.http ? originsProblem(d.origins) : null;
}

/** HTTP settings. Cloudflare wants both switches in every change, and replaces the list of websites. */
export function httpBody({ http, login, origins }: Pick<StreamDraft, 'http' | 'login' | 'origins'>) {
  const list = originsOf(origins);
  return { enabled: http, authentication: login, ...(http && list.length && { cors: { origins: list } }) };
}

export function streamBody(d: StreamDraft) {
  return {
    name: d.name.trim(),
    // Without fields, everything goes into one column called value.
    format: d.fixed ? { type: 'json' } : { type: 'json', unstructured: true },
    http: httpBody(d),
    worker_binding: { enabled: true },
    ...(d.fixed && { schema: { fields: d.fields.map(({ name, type, required }) => { const [kind, unit] = type.split(':'); return { name: name.trim(), type: kind, ...(unit && { unit }), required }; }) } }),
  };
}

const example = (f: SchemaField): unknown => {
  switch (f.type) {
    case 'int32': case 'int64': return 42;
    case 'float32': case 'float64': return 29.99;
    case 'bool': return true;
    case 'timestamp': return '2026-01-31T12:00:00Z';
    case 'binary': return 'aGVsbG8=';
    case 'json': return { any: 'JSON' };
    case 'list': return f.items ? [example(f.items)] : [];
    case 'struct': return Object.fromEntries((f.fields ?? []).map((x) => [x.name, example(x)]));
    default: return 'text';
  }
};
/** An event that fits the fields of a stream. */
export const exampleEvent = (fields?: SchemaField[] | null): Row => (fields?.length ? Object.fromEntries(fields.map((f) => [f.name, example(f)])) : { user: 'mia', action: 'sign_up' });

/** The command for one event. A quote inside of the text would end it, so it is written in the way that a shell needs. */
export function curlFor(endpoint: string, login: boolean, event: Row): string {
  return [`curl -X POST ${endpoint} \\`, '  -H "Content-Type: application/json" \\', ...(login ? ['  -H "Authorization: Bearer YOUR_API_TOKEN" \\'] : []), `  -d '${JSON.stringify([event]).replace(/'/g, "'\\''")}'`].join('\n');
}
export const bindingFor = (id: string) => `"pipelines": [\n  { "binding": "STREAM", "stream": "${id}" }\n]`;
export const workerFor = (event: Row) => `await env.STREAM.send([\n  ${JSON.stringify(event)}\n]);`;

/* ---------- Sinks ---------- */

export const SINK_TYPES: Record<string, string> = { r2: 'Files in R2', basin_catalog: 'Table in the data catalog', r2_data_catalog: 'Table in the data catalog' };
export const isTable = (type: string) => type !== 'r2';
export const COMPRESSION: Record<'json' | 'parquet', [string, string][]> = {
  json: [['uncompressed', 'None'], ['gzip', 'Gzip']],
  parquet: [['zstd', 'Zstandard, the smallest files'], ['snappy', 'Snappy, the fastest'], ['gzip', 'Gzip'], ['lz4', 'LZ4'], ['uncompressed', 'None']],
};
export const compressionName = (id?: string) => COMPRESSION.parquet.find(([c]) => c === id)?.[1].split(',')[0] ?? id;
const MB = 1024 * 1024;
export const megabytes = (bytes?: number) => (bytes ? Math.round(bytes / MB) : 0);
export const LEAST_SECONDS = { r2: 10, table: 60 };

export interface SinkDraft {
  name: string; type: 'r2' | 'basin_catalog'; bucket: string; jurisdiction: string; path: string; pattern: string; namespace: string; table: string;
  keyId: string; secret: string; token: string; format: 'json' | 'parquet'; compression: string; seconds: string; size: string;
}
export const EMPTY_SINK: SinkDraft = { name: '', type: 'r2', bucket: '', jurisdiction: 'default', path: '', pattern: 'day', namespace: '', table: '', keyId: '', secret: '', token: '', format: 'parquet', compression: 'zstd', seconds: '300', size: '100' };
/** Folders by time. The first one is what Cloudflare does by itself. */
export const PATTERNS: [id: string, label: string, pattern: string][] = [['day', 'One for every day', 'year=%Y/month=%m/day=%d'], ['hour', 'One for every hour', 'year=%Y/month=%m/day=%d/hour=%H'], ['month', 'One for every month', 'year=%Y/month=%m']];

const whole = (text: string) => (/^\d{1,9}$/.test(text.trim()) ? Number(text) : NaN);
export function rollingProblem({ seconds, size }: { seconds: string; size: string }, table: boolean): string | null {
  const least = table ? LEAST_SECONDS.table : LEAST_SECONDS.r2;
  if (!(whole(seconds) >= least)) return `The time must be a whole number of at least ${least} seconds.`;
  if (size.trim() && !(whole(size) >= 5)) return 'The size must be a whole number of at least 5 MB.';
  return null;
}
/** When a file is finished. `old` holds what the form does not show, such as the exact size, which it rounds. */
export const rollingBody = ({ seconds, size }: { seconds: string; size: string }, old?: Row) => { const { file_size_bytes: bytes, ...rest } = old ?? {}; return { ...rest, interval_seconds: whole(seconds), ...(size.trim() && { file_size_bytes: whole(size) === megabytes(bytes) ? bytes : whole(size) * MB }) }; };

export function sinkProblem(d: SinkDraft): string | null {
  const name = nameProblem(d.name);
  if (name) return name;
  if (!d.bucket) return 'Choose a bucket.';
  if (d.type === 'r2') {
    if (d.path.trim().startsWith('/') || /[\n\r]/.test(d.path)) return 'Write the folder without a slash at the start, such as events/clicks.';
    if (!d.keyId.trim() || !d.secret.trim()) return 'Both parts of the R2 key are required.';
  } else {
    if (!/^\w+$/.test(d.namespace.trim())) return 'The namespace can have letters, numbers and underscores only.';
    if (!/^\w+$/.test(d.table.trim())) return 'The table name can have letters, numbers and underscores only.';
    if (!d.token.trim()) return 'The API token is required.';
  }
  return rollingProblem(d, d.type !== 'r2');
}

export function sinkBody(d: SinkDraft, accountId: string) {
  const files = d.type === 'r2', format = files ? d.format : 'parquet', path = d.path.trim().replace(/\/+$/, '');
  return {
    name: d.name.trim(),
    type: d.type,
    config: {
      account_id: accountId,
      bucket: d.bucket,
      ...(files
        ? { credentials: { access_key_id: d.keyId.trim(), secret_access_key: d.secret.trim() }, ...(d.jurisdiction !== 'default' && { jurisdiction: d.jurisdiction }), ...(path && { path }), partitioning: { time_pattern: PATTERNS.find(([id]) => id === d.pattern)![2] } }
        : { token: d.token.trim(), namespace: d.namespace.trim(), table_name: d.table.trim() }),
      rolling_policy: rollingBody(d),
    },
    format: { type: format, compression: COMPRESSION[format].some(([c]) => c === d.compression) ? d.compression : COMPRESSION[format][0][0] },
  };
}

/* ---------- Pipelines ---------- */

export interface Table { id: string; name: string; type: string; version: number; latest?: number }
export const STATUS: Record<string, string> = { running: 'Running', failed: 'Failed', initializing: 'Starting' };
/** False while Cloudflare still works on it, so that the page looks again. */
export const isSettled = (status = '') => !/^(initiali|start|restart|creat|updat|pend)/i.test(status);

export const basicSql = (stream: string, sink: string) => `INSERT INTO ${sink || 'my_sink'}\nSELECT * FROM ${stream || 'my_stream'}`;

/** Whether an SQL text names this stream or sink. Text in quotes and comments does not count. */
export function mentions(sql: string | undefined, name: string): boolean {
  const code = (sql ?? '').replace(/--.*$/gm, ' ').replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/'(?:[^']|'')*'/g, ' ');
  return new RegExp(`(?<![\\w$])${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\w$])`, 'i').test(code);
}
/** What a checked SQL reads and writes. */
export function flowOf(tables: Record<string, Table> | Table[] | undefined | null) {
  const list = Object.values(tables ?? {});
  return { reads: list.filter((t) => t.type === 'stream'), writes: list.filter((t) => t.type === 'sink') };
}
/** Says that a checked SQL leaves out the stream or the sink that was chosen beside it. It may use more than these. */
export function otherTables(tables: Record<string, Table>, stream: string, sink: string): string | null {
  const { reads, writes } = flowOf(tables), names = (list: Table[]) => list.map((t) => t.name).join(' and ');
  const wrong = [sink && !writes.some((t) => t.name === sink) && `writes to ${names(writes)}, not to ${sink}`, stream && !reads.some((t) => t.name === stream) && `reads from ${names(reads)}, not from ${stream}`].filter(Boolean);
  return wrong.length ? `The SQL ${wrong.join(', and it ')}. Change the SQL or the choice above.` : null;
}
