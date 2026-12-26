import { ascii } from './tunnel';
import type { DnsRecord } from './types';

export interface DataField {
  key: string;
  label: string;
  type?: 'number' | 'text';
  options?: string[];
  initial?: string;
  max?: number;
}

const n = (key: string, label: string, initial = '', max = 65535): DataField => ({ key, label, type: 'number', initial, max });
const t = (key: string, label: string): DataField => ({ key, label, type: 'text' });

/** Record types whose value is one string. */
export const SIMPLE: Record<string, { label: string; placeholder: string }> = {
  A: { label: 'IPv4 address', placeholder: '203.0.113.10' },
  AAAA: { label: 'IPv6 address', placeholder: '2001:db8::10' },
  CNAME: { label: 'Target', placeholder: 'target.example.com' },
  TXT: { label: 'Text', placeholder: 'v=spf1 include:_spf.example.com ~all' },
  MX: { label: 'Mail server', placeholder: 'mail.example.com' },
  NS: { label: 'Nameserver', placeholder: 'ns1.example.com' },
  PTR: { label: 'Domain name', placeholder: 'host.example.com' },
};

/** Record types that Cloudflare stores as separate parts. */
export const STRUCTURED: Record<string, DataField[]> = {
  CAA: [n('flags', 'Flags', '0', 255), { key: 'tag', label: 'Tag', options: ['issue', 'issuewild', 'iodef'], initial: 'issue' }, t('value', 'Certificate authority')],
  SRV: [n('priority', 'Priority', '10'), n('weight', 'Weight', '5'), n('port', 'Port'), t('target', 'Target')],
  HTTPS: [n('priority', 'Priority', '1'), t('target', 'Target'), t('value', 'Parameters')],
  SVCB: [n('priority', 'Priority', '1'), t('target', 'Target'), t('value', 'Parameters')],
  URI: [n('weight', 'Weight', '1'), t('target', 'Target')],
  TLSA: [n('usage', 'Usage', '3', 255), n('selector', 'Selector', '1', 255), n('matching_type', 'Matching type', '1', 255), t('certificate', 'Certificate (hex)')],
  SSHFP: [n('algorithm', 'Algorithm', '4', 255), n('type', 'Type', '2', 255), t('fingerprint', 'Fingerprint (hex)')],
  DS: [n('key_tag', 'Key tag'), n('algorithm', 'Algorithm', '13', 255), n('digest_type', 'Digest type', '2', 255), t('digest', 'Digest (hex)')],
};

export const TYPES = [...Object.keys(SIMPLE), ...Object.keys(STRUCTURED)];
export const PROXIABLE = new Set(['A', 'AAAA', 'CNAME']);
export const hasPriority = (type: string) => type === 'MX' || type === 'URI';

export interface RecordForm {
  type: string;
  name: string;
  content: string;
  data: Record<string, string>;
  priority: string;
  ttl: number;
  proxied: boolean;
  comment: string;
  /** Only while somebody can change them: tags as name:value, and whether a CNAME is answered with the address behind it. */
  tags?: string[];
  flatten?: boolean;
}

export function emptyForm(type = 'A'): RecordForm {
  const data = Object.fromEntries((STRUCTURED[type] ?? []).map((f) => [f.key, f.initial ?? '']));
  return { type, name: '', content: '', data, priority: '10', ttl: 1, proxied: PROXIABLE.has(type), comment: '' };
}

export function fromRecord(r: DnsRecord, zone: string): RecordForm {
  return {
    type: r.type,
    name: shortName(r.name, zone),
    content: r.content ?? '',
    data: Object.fromEntries(Object.entries(r.data ?? {}).map(([k, v]) => [k, String(v ?? '')])),
    priority: String(r.priority ?? 10),
    ttl: r.ttl,
    proxied: r.proxied ?? false,
    comment: r.comment ?? '',
  };
}

export function shortName(name: string, zone: string): string {
  // Cloudflare names a domain in its own letters, but its records in ASCII: münchen.de has records at xn--mnchen-3ya.de.
  const own = ascii(zone);
  if (name === own) return '@';
  if (!name.endsWith(`.${own}`)) return name;
  const short = name.slice(0, -own.length - 1);
  // By mistake, a name can contain the domain twice. Shortened, it would read as another name.
  return short === own || short.endsWith(`.${own}`) ? name : short;
}

/** The API stores full names. "@", "www" and "www.example.com" all have to end up right. */
export function fullName(name: string, zone: string): string {
  const own = ascii(zone), clean = name.trim().replace(/\.$/, ''), lower = ascii(clean);
  if (clean === '' || clean === '@' || lower === own) return own;
  // Capital letters stay as they were typed.
  const plain = lower === clean.toLowerCase() ? clean : lower;
  return lower.endsWith(`.${own}`) ? plain : `${plain}.${own}`;
}

export function toBody(form: RecordForm, zone: string): Record<string, unknown> {
  const proxied = PROXIABLE.has(form.type) && form.proxied;
  const body: Record<string, unknown> = {
    type: form.type,
    name: fullName(form.name, zone),
    // Proxied records always use an automatic TTL.
    ttl: proxied ? 1 : form.ttl,
    comment: form.comment.trim(),
  };
  if (PROXIABLE.has(form.type)) body.proxied = proxied;
  if (hasPriority(form.type)) body.priority = Number(form.priority);
  if (form.tags?.length) body.tags = form.tags;
  if (form.type === 'CNAME' && form.flatten && !proxied) body.settings = { flatten_cname: true };
  const fields = STRUCTURED[form.type];
  if (fields) body.data = Object.fromEntries(fields.map((f) => [f.key, f.type === 'number' ? Number(form.data[f.key]) : (form.data[f.key] ?? '').trim()]));
  else if (SIMPLE[form.type]) body.content = form.content.trim();
  return body;
}

/** What a form changes in a record, or null. Everything else stays as it is at Cloudflare. */
export function changeOf(record: DnsRecord, form: RecordForm, zone: string): Record<string, unknown> | null {
  const flat = record.settings?.flatten_cname === true, before = toBody({ ...fromRecord(record, zone), tags: record.tags ?? [], flatten: flat }, zone);
  const changed = Object.fromEntries(Object.entries(toBody(form, zone)).filter(([key, value]) => JSON.stringify(value) !== JSON.stringify(before[key])));
  // The type says how to read the parts of a value.
  if (changed.data) changed.type = record.type;
  if (form.tags && !form.tags.length && record.tags?.length) changed.tags = [];
  // Nobody says whether settings are replaced as a whole, so the others go with it.
  if (changed.settings || (form.flatten === false && flat)) changed.settings = { ...record.settings, flatten_cname: form.flatten };
  return Object.keys(changed).length ? changed : null;
}

export function formError(form: RecordForm): string | null {
  const isInt = (v: string, max: number) => /^\d+$/.test(v) && Number(v) <= max;
  if (hasPriority(form.type) && !isInt(form.priority, 65535)) return 'Priority must be a whole number from 0 to 65535.';
  const fields = STRUCTURED[form.type];
  if (fields) {
    for (const f of fields) {
      const value = (form.data[f.key] ?? '').trim();
      if (f.type === 'number' && !isInt(value, f.max!)) return `${f.label} must be a whole number from 0 to ${f.max}.`;
      // Parameters of HTTPS and SVCB records may be left out.
      if (f.type !== 'number' && !value && f.label !== 'Parameters') return `${f.label} is required.`;
    }
    return null;
  }
  if (!SIMPLE[form.type]) return null;
  const content = form.content.trim();
  if (!content) return `${SIMPLE[form.type].label} is required.`;
  if (form.type === 'A' && !(/^\d{1,3}(\.\d{1,3}){3}$/.test(content) && content.split('.').every((p) => Number(p) <= 255))) return 'Enter an IPv4 address, such as 203.0.113.10.';
  if (form.type === 'AAAA' && !(/^[0-9a-f:.]+$/i.test(content) && content.includes(':'))) return 'Enter an IPv6 address, such as 2001:db8::10.';
  return null;
}

/* ---------- CSV ---------- */

export const CSV_COLUMNS = ['type', 'name', 'content', 'priority', 'ttl', 'proxied', 'comment', 'id'];

/** The value of a record in one line. Values with separate parts list them in the order of STRUCTURED. */
export function oneLine(r: DnsRecord): string {
  const fields = STRUCTURED[r.type];
  return fields && r.data ? fields.map((f) => String(r.data![f.key] ?? '')).join(' ').trim() : (r.content ?? '');
}

export const csvRow = (r: DnsRecord): unknown[] => [r.type, r.name, oneLine(r), hasPriority(r.type) ? r.priority : '', r.ttl === 1 ? 'auto' : r.ttl, PROXIABLE.has(r.type) ? r.proxied === true : '', r.comment ?? '', r.id];

/** Reads comma, semicolon or tab separated text, whichever its first line uses. */
export function parseCsv(text: string): string[][] {
  const source = text.replace(/^\uFEFF/, '');
  const head = source.split('\n', 1)[0];
  const separator = [',', ';', '\t'].reduce((best, c) => (head.split(c).length > head.split(best).length ? c : best));
  const rows: string[][] = [[]];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < source.length; i++) {
    const c = source[i];
    if (quoted) {
      if (c !== '"') cell += c;
      else if (source[i + 1] === '"') cell += source[++i];
      else quoted = false;
    } else if (c === '"' && cell === '') quoted = true;
    else if (c === separator || c === '\n') {
      rows.at(-1)!.push(cell.trim());
      cell = '';
      if (c === '\n') rows.push([]);
    } else cell += c;
  }
  rows.at(-1)!.push(cell.trim());
  return rows;
}

const unquote = (value: string) => value.replace(/^"([^"]*)"$/, '$1');
const bare = (value: string) => value.replace(/"/g, '').trim();
export const identity = (type: string, name: string, value: string) => `${type} ${name} ${bare(value)}`.toLowerCase();

export interface CsvImport {
  /** New records. */
  records: Record<string, unknown>[];
  /** Only what the file changes in a record that is there already, with its ID. */
  changes: Record<string, unknown>[];
  /** Lines that match a record and change nothing. */
  known: number;
  problems: string[];
  /** Names of new records that have such a record already, so that both are used. */
  beside: string[];
  /** Names that would have a CNAME record and another one, or two of them. */
  clash: string[];
}

/**
 * Compares a CSV file with the records of a domain. A line with the ID of a record changes that record,
 * all others are new. Lines that exist already are left out, because Cloudflare refuses a whole batch
 * if one of its records is there already.
 */
export function fromCsv(text: string, zone: string, existing: DnsRecord[]): CsvImport {
  const [head, ...rows] = parseCsv(text);
  const at = (name: string) => head.findIndex((h) => h.toLowerCase() === name);
  const missing = ['type', 'name', 'content'].filter((c) => at(c) < 0);
  if (missing.length) return { records: [], changes: [], known: 0, problems: [`The first line must name the columns. Missing: ${missing.join(', ')}.`], beside: [], clash: [] };
  // toCsv puts an apostrophe before values that a spreadsheet would run as a formula.
  const read = (row: string[], name: string) => (row[at(name)] ?? '').replace(/^'(?=[=+\-@])/, '');
  const byId = new Map(existing.map((r) => [r.id, r]));
  const uses = new Map<string, number>();
  for (const row of rows) uses.set(read(row, 'id'), (uses.get(read(row, 'id')) ?? 0) + 1);

  const problems: [line: number, text: string][] = [];
  const lines: { line: number; form: RecordForm; value: string; old?: DnsRecord; change?: Record<string, unknown> | null }[] = [];
  rows.forEach((row, i) => {
    if (row.every((c) => !c)) return;
    const cell = (name: string) => read(row, name);
    const line = i + 2;
    const fail = (message: string) => void problems.push([line, message]);
    const type = cell('type').toUpperCase(), old = byId.get(cell('id'));
    const same = !!old && bare(cell('content')) === bare(oneLine(old));
    if (!type) return fail('The type is missing.');
    if (old && old.type !== type) return fail('The type of a record cannot be changed. Remove the ID to add a new record.');
    if (!TYPES.includes(type) && !same) return fail(`${type} records can only be imported from a zone file.`);
    if (!cell('name')) return fail('The name is missing. Use @ for the domain itself.');
    // What the file does not say about a record stays as it is.
    const form = old ? fromRecord(old, zone) : { ...emptyForm(type), proxied: false };
    form.name = cell('name');
    if (!old || at('comment') >= 0) form.comment = cell('comment');
    if (cell('priority')) form.priority = cell('priority');
    const proxied = cell('proxied').toLowerCase();
    if (PROXIABLE.has(type) && proxied) {
      if (!/^(true|yes|on|1|false|no|off|0)$/.test(proxied)) return fail('Proxied must be true or false.');
      form.proxied = /^(true|yes|on|1)$/.test(proxied);
    }
    const ttl = cell('ttl');
    if (ttl) form.ttl = /^auto$/i.test(ttl) ? 1 : Number(ttl);
    if (form.ttl !== 1 && form.ttl !== old?.ttl && !(Number.isInteger(form.ttl) && form.ttl >= 30 && form.ttl <= 86_400)) return fail('The TTL must be auto or a number of seconds from 30 to 86400.');
    if (!same) {
      form.content = cell('content');
      const fields = STRUCTURED[type], parts = form.content.split(/\s+/);
      // The last part may contain spaces.
      if (fields) form.data = Object.fromEntries(fields.map((f, n) => [f.key, n === fields.length - 1 ? unquote(parts.slice(n).join(' ')) : (parts[n] ?? '')]));
    }
    const change = old && changeOf(old, form, zone);
    const problem = old && !change ? null : formError(form);
    if (problem) return fail(problem);
    // The line of a record was probably copied to add another one. Nobody can tell which of the two is new.
    if (change && uses.get(old!.id)! > 1) return fail('Another line has the same ID. Remove the ID to add a new record.');
    lines.push({ line, form, value: same ? oneLine(old!) : form.content, old, change });
  });

  const out: CsvImport = { records: [], changes: [], known: 0, problems: [], beside: [], clash: [] };
  const seen = new Set(existing.map((r) => identity(r.type, r.name, oneLine(r))));
  const names = new Map(existing.map((r) => [r.id, r.name]));
  // Changes come first, as in Cloudflare's batch: they can free a value for a new record.
  for (const { line, form, value, old, change } of lines) {
    if (!old) continue;
    const name = fullName(form.name, zone), before = identity(old.type, old.name, oneLine(old)), after = identity(old.type, name, value);
    if (!change) out.known++;
    else if (after !== before && seen.has(after)) problems.push([line, 'Another record is like this already.']);
    else {
      seen.delete(before);
      seen.add(after);
      names.set(old.id, name);
      out.changes.push({ id: old.id, ...change });
    }
  }
  /** Types of the address records with a name. */
  const there = new Map<string, Set<string>>();
  const note = (name: string, type: string) => { if (PROXIABLE.has(type)) there.set(name, (there.get(name) ?? new Set()).add(type)); };
  for (const r of existing) note(names.get(r.id)!.toLowerCase(), r.type);
  const before = new Map([...there].map(([name, types]) => [name, new Set(types)]));
  const add = (list: string[], name: string) => { if (!list.includes(name)) list.push(name); };
  for (const { form, value, old } of lines) {
    if (old) continue;
    const { type } = form, name = fullName(form.name, zone), id = identity(type, name, value);
    if (seen.has(id)) { out.known++; continue; }
    seen.add(id);
    out.records.push(toBody(form, zone));
    const others = there.get(name.toLowerCase());
    if (PROXIABLE.has(type) && (type === 'CNAME' ? others?.size : others?.has('CNAME'))) add(out.clash, name);
    else if (PROXIABLE.has(type) && before.get(name.toLowerCase())?.has(type)) add(out.beside, name);
    note(name.toLowerCase(), type);
  }
  out.problems = problems.sort(([a], [b]) => a - b).map(([line, message]) => `Line ${line}: ${message}`);
  return out;
}

/** Changes that Cloudflare accepts in one batch on every plan. */
const BATCH = 200;
export const batches = <T>(items: T[]): T[][] => Array.from({ length: Math.ceil(items.length / BATCH) }, (_, i) => items.slice(i * BATCH, (i + 1) * BATCH));
