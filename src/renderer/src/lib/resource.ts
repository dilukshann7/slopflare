/**
 * Describes a Cloudflare product as data: where its items live, which fields to show and which
 * can be changed. One component renders all of them, and scripts/check-resources.mjs compares
 * every path and field in the definitions with Cloudflare's published API schema.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Row = Record<string, any>;

export interface Column {
  label: string;
  /** Dotted path into the item. Numbers index lists, and * collects from every entry. */
  path: string;
  as?: 'mono' | 'badge' | 'date' | 'num' | 'bytes' | 'yesno' | 'list' | 'count' | 'seconds' | 'money' | 'word' | 'span' | 'day' | 'ms';
  /** Words for values that the API writes in code. The choices of a field with the same path are found without this. */
  labels?: Record<string, string>;
  /** Path of a second, quieter line. */
  sub?: string;
  /** Used when `path` is empty. */
  or?: string;
  /** A quiet remark under the value, instead of `sub`. */
  note?: (row: Row) => string | undefined;
  /** For `yesno`: Yes is bad news, shown as a red badge with this word. */
  alarm?: string;
  /** For `date`: the item stops working then, so a time in the past is marked. */
  expires?: true;
}

export interface Source {
  /** List endpoint, relative to the account, or absolute when it starts with a slash. */
  path: string;
  at?: string;
  value: string;
  label: string;
  perPage?: number;
  query?: Record<string, string | number | boolean>;
  /** The answer is an object of lists. */
  grouped?: boolean;
  /** Paths that are removed as soon as the list is loaded, such as secrets. */
  hide?: string[];
}

export interface Field {
  path: string;
  label: string;
  type?: 'text' | 'area' | 'number' | 'select' | 'switch' | 'lines' | 'checks' | 'secret' | 'json';
  options?: [string, string][];
  from?: Source;
  hint?: string;
  placeholder?: string;
  optional?: boolean;
  value?: string | boolean | string[];
  /** For `checks` whose order counts: the chosen ones come first and can be moved. */
  ordered?: true;
  /** For `checks`: shown instead of the boxes when the item has an entry that is not among the choices. */
  unlisted?: string;
  on?: 'create' | 'edit';
  when?: (form: Form) => boolean;
  /** Turns the entered value into what the API expects. `old` is the item's current value. */
  to?: (value: never, old: unknown) => unknown;
  /** The reverse of `to`. Returns null if the form cannot show the value without losing part of it. */
  back?: (value: never) => string | string[] | boolean | null;
}

export type Form = Record<string, string | string[] | boolean | null>;

export interface Write {
  method?: 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  /** Defaults to the list path for new items and to the item path otherwise. */
  path?: string;
  fixed?: Row;
  /** Last change to the body. `picked` holds the items chosen in fields with a source, by field path. */
  prepare?: (body: Row, ctx: { row?: Row; picked: Record<string, Row | undefined>; zone?: Row; parent?: Row }) => unknown;
  /** Send as multipart/form-data. */
  form?: boolean;
  /** Values that Cloudflare shows only once. The last one is the secret, those before it belong to it. With a file name, the value can also be saved to a file. */
  reveal?: [path: string, label: string, fileName?: string][];
  /** Why it did not work, for an answer that says so although it is no error. */
  failed?: (result: any) => string | undefined;
}

/** What has to be shown once from an answer. Nothing if the secret is missing or hidden behind stars, because Cloudflare repeats the rest every time. */
export function revealed(result: unknown, { reveal = [] }: Write) {
  const values = reveal.map(([path, label, fileName]): [label: string, value: string, fileName?: string] => [label, String(getPath(result, path) ?? ''), fileName]);
  return /^\**$/.test(values.at(-1)?.[1] ?? '') ? [] : values.filter(([, value]) => value);
}

interface Asks {
  /** A question asked before the form is sent, if this body needs one. */
  confirm?: (body: Row, row?: Row) => string | undefined;
}

export interface Edit extends Write, Asks {
  /** For endpoints that replace the item: every property that must be sent back to keep it. */
  keep?: string[];
  /** Lists of items that exist on their own. A change inside one of them is no change of this item. */
  refs?: string[];
  /** False for items that cannot be edited here. */
  when?: (row: Row) => boolean;
  /** Shown in the details of those items. {account} in the address is filled in. */
  closed?: { text: string; url?: string };
}

export interface Action extends Write {
  label: string;
  icon: 'play' | 'pause' | 'stop' | 'restart' | 'key' | 'send' | 'clear' | 'dismiss' | 'refresh' | 'signout' | 'copy';
  fields?: Field[];
  /** Fields that start with what the item has. */
  takes?: string[];
  /** Asked before running. */
  confirm?: string;
  done?: string;
  when?: (row: Row) => boolean;
}

export interface Resource {
  id: string;
  title: string;
  /** Singular, lower case: used in buttons and questions. */
  noun: string;
  about: string;
  /** Relative to the account or zone, or absolute when it starts with a slash. */
  path: string;
  /** When the list lives somewhere else than the items. */
  listPath?: string;
  /** Paths that are removed from every item as soon as it is loaded, for secrets that nobody needs to see. */
  hide?: string[];
  /** Puts an item right as soon as it is loaded, where Cloudflare's answers name something differently than its requests. */
  tidy?: (row: Row) => void;
  scope?: 'account' | 'zone';
  /** Path within the result that holds the items. */
  at?: string;
  /** With `offset`, Cloudflare takes `limit` and `offset`, and says the `total` next to the items. */
  paging?: 'page' | 'cursor' | 'offset' | 'none';
  /** Cloudflare answers 404 until there is a first item. */
  missing?: true;
  perPage?: number;
  /** Stop after this many items. */
  max?: number;
  query?: Record<string, string | number | boolean>;
  key: string;
  name: string;
  /** Permission group that the token needs, as Cloudflare names it. */
  needs?: string;
  columns: Column[];
  fields?: Field[];
  create?: Write & Asks & { label?: string; note?: string };
  edit?: Edit;
  remove?: Write & { warning: string | ((row: Row) => string); typed?: boolean; verb?: string; /** False for items that have to stay. */ when?: (row: Row) => boolean };
  /** `warnOff` is asked before switching off, or what it returns before switching either way. */
  toggle?: { path: string; label: string; on: unknown; off: unknown; warnOff?: string | ((row: Row, turningOn: boolean) => string | undefined); /** What switching on and off is called, if that says it better. */ verbs?: [on: string, off: string]; /** The name has to be typed before switching. */ typed?: true; /** False for items that only show their state. */ when?: (row: Row) => boolean };
  actions?: Action[];
  child?: (row: Row) => Resource;
  /** Its items have a page of their own, although there is no list inside them. */
  opens?: true;
  /** Address to open in the browser. */
  link?: string;
  /** For products that only some accounts have: shown calmly instead of an error. */
  offer?: { title: string; text: string };
  /** Where the dashboard has more than the app, below the account, or below the domain for a product of a domain. */
  dashboard?: string;
}

export function getPath(value: unknown, path: string): unknown {
  let at = value as Row | undefined;
  const parts = path.split('.');
  for (const [i, part] of parts.entries()) {
    if (part === '*') return Array.isArray(at) ? at.map((item) => getPath(item, parts.slice(i + 1).join('.'))) : undefined;
    if (at === null || typeof at !== 'object') return undefined;
    at = at[part];
  }
  return at;
}

export function setPath(target: Row, path: string, value: unknown): void {
  const parts = path.split('.');
  const last = parts.pop()!;
  let at = target;
  for (const part of parts) at = at[part] !== null && typeof at[part] === 'object' ? at[part] : (at[part] = {});
  if (value === undefined) delete at[last];
  else at[last] = value;
}

/** Removes a value. The path may contain * for every entry of a list. */
export function dropPath(target: unknown, path: string): void {
  if (target === null || typeof target !== 'object') return;
  const [part, ...rest] = path.split('.');
  if (part === '*') for (const entry of Object.values(target)) dropPath(entry, rest.join('.'));
  else if (rest.length) dropPath((target as Row)[part], rest.join('.'));
  else delete (target as Row)[part];
}

/** Replaces {name} with the URL-encoded value from the parameters. */
export function fillPath(template: string, params: Row): string {
  return template.replace(/\{([\w.]+)\}/g, (_, name: string) => encodeURIComponent(String(getPath(params, name) ?? '')));
}

/** One entry per line. Commas separate too, except in a line with a web address, where they can belong to it. */
const lines = (text: string) => [...new Set(text.split('\n').flatMap((line) => (line.includes('://') ? [line] : line.split(','))).map((s) => s.trim()).filter(Boolean))];

export const visible = (fields: Field[], form: Form, mode: 'create' | 'edit') => fields.filter((f) => (!f.on || f.on === mode) && (!f.when || f.when(form)));

/** Starting values of a form: the item's own, or the defaults. */
export function toForm(fields: Field[], row?: Row): Form {
  const form: Form = {};
  for (const f of fields) {
    const raw = row && getPath(row, f.path);
    if (row && raw !== undefined && raw !== null && raw !== '') {
      if (f.back) form[f.path] = f.back(raw as never);
      else if (f.type === 'switch') form[f.path] = raw === true;
      else if (f.type === 'checks') form[f.path] = (raw as unknown[]).map(String);
      else if (f.type === 'lines') form[f.path] = (raw as unknown[]).join('\n');
      else if (f.type === 'json') form[f.path] = JSON.stringify(raw, null, 2);
      else form[f.path] = String(raw);
    } else if (row) {
      form[f.path] = f.type === 'switch' ? false : f.type === 'checks' ? [] : '';
    } else {
      form[f.path] = f.value ?? (f.type === 'switch' ? false : f.type === 'checks' ? [] : '');
    }
  }
  return form;
}

/** What one field sends. Undefined means that it was left empty. */
function encode(field: Field, value: Form[string], old: unknown): unknown {
  let out: unknown = value;
  if (field.type === 'lines') out = lines(value as string);
  else if (field.type === 'number') out = String(value).trim() === '' ? undefined : Number(value);
  else if (field.type === 'json') out = String(value).trim() === '' ? undefined : JSON.parse(value as string);
  else if (typeof value === 'string') out = field.type === 'secret' || field.type === 'area' ? value : value.trim();
  if (out === '' || (Array.isArray(out) && !out.length)) out = undefined;
  return out !== undefined && field.to ? field.to(out as never, old) : out;
}

/** The label in a sentence. One that can stand for several things is marked as a name, because "Hostnames is required" is no English. */
const named = ({ label, type }: Field) => (type === 'lines' || type === 'checks' || /^\w+s\b/.test(label) ? `\u201c${label}\u201d` : label);

/** The first problem with the entered values, or null. A field that was already empty in `row` may stay empty, because Cloudflare allows more than new items need. */
export function formProblem(fields: Field[], form: Form, mode: 'create' | 'edit', row?: Row): string | null {
  const before = mode === 'edit' && row ? toForm(fields, row) : undefined;
  const wasEmpty = new Set(before && visible(fields, before, mode).filter((f) => !before[f.path]?.toString().trim()));
  for (const f of visible(fields, form, mode)) {
    const value = form[f.path];
    if (value === null || f.type === 'switch') continue;
    const empty = Array.isArray(value) ? !value.length : !String(value).trim();
    // Cloudflare never returns secrets, so an empty one means "unchanged" when editing.
    if (empty && !f.optional && !wasEmpty.has(f) && !(mode === 'edit' && f.type === 'secret')) return `${named(f)} is required.`;
    if (!empty && f.type === 'number' && !Number.isFinite(Number(value))) return `${f.label} must be a number.`;
    if (!empty && f.type === 'json') {
      try {
        JSON.parse(value as string);
      } catch {
        return `${f.label} is not valid JSON.`;
      }
    }
  }
  return null;
}

export function createBody(fields: Field[], form: Form, fixed?: Row): Row {
  const body: Row = structuredClone(fixed ?? {});
  for (const f of visible(fields, form, 'create')) {
    const value = encode(f, form[f.path], undefined);
    if (value !== undefined) setPath(body, f.path, value);
  }
  return body;
}

/**
 * Body for changing an item. Endpoints with `keep` replace the whole item, so everything that is
 * listed there is sent back. The others get only what changed, with nested objects complete.
 */
export function editBody(fields: Field[], form: Form, row: Row, edit: Edit): Row {
  const before = toForm(fields, row);
  const body: Row = structuredClone(edit.fixed ?? {});
  for (const name of edit.keep ?? []) if (row[name] !== undefined && row[name] !== null) body[name] = structuredClone(row[name]);
  for (const f of visible(fields, form, 'edit')) {
    const value = form[f.path];
    if (value === null || JSON.stringify(value) === JSON.stringify(before[f.path])) continue;
    const next = encode(f, value, getPath(row, f.path));
    if (next === undefined && f.type === 'secret') continue;
    const top = f.path.split('.')[0];
    if (body[top] === undefined && top !== f.path && row[top]) body[top] = structuredClone(row[top]);
    // Without `keep` the item is merged, so clearing a field has to be said explicitly.
    setPath(body, f.path, next === undefined && !edit.keep ? (f.type === 'lines' || f.type === 'checks' ? [] : f.type === 'number' ? null : '') : next);
  }
  return body;
}

/** The whole item with one property changed, or only that property if the endpoint merges. */
export function toggleBody(row: Row, resource: Resource, on: boolean): Row {
  const { toggle, edit } = resource;
  const body: Row = {};
  const top = toggle!.path.split('.')[0];
  for (const name of edit?.keep ?? (top !== toggle!.path ? [top] : [])) if (row[name] !== undefined && row[name] !== null) body[name] = structuredClone(row[name]);
  setPath(body, toggle!.path, on ? toggle!.on : toggle!.off);
  return body;
}

/** The question to ask before switching, if there is one. */
export function toggleWarning(row: Row, { toggle }: Resource, on: boolean): string | undefined {
  const { warnOff } = toggle!;
  return typeof warnOff === 'function' ? warnOff(row, on) : on ? undefined : warnOff;
}

/** Whether a request carries more than single values, which means that it also sends back parts of the old item. */
export const sendsBack = (body: unknown, edit: Edit) => !!edit.keep || Array.isArray(body) || Object.values((body ?? {}) as Row).some((v) => v !== null && typeof v === 'object');

/** Whether something that this request replaces was changed at Cloudflare after `row` was loaded. */
export function changedSince(row: Row, now: Row, body: unknown, { keep = [], refs = [] }: Edit): boolean {
  // Cloudflare does not promise an order of properties, and leaves out what is empty.
  const plain = (v: unknown): unknown => (Array.isArray(v) ? v.map(plain) : v !== null && typeof v === 'object' ? Object.entries(v).filter(([, x]) => x !== null && x !== undefined).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, x]) => [k, plain(x)]) : (v ?? null));
  const value = (item: Row, name: string) => JSON.stringify(plain(refs.includes(name) && Array.isArray(item[name]) ? item[name].map((x: Row) => x?.id ?? x) : item[name]));
  const names = new Set([...keep, ...(Array.isArray(body) ? [] : Object.keys((body ?? {}) as Row))]);
  return [...names].some((name) => value(row, name) !== value(now, name));
}

/** Spreadsheets run cells that start with these characters as formulas. */
export function toCsv(rows: unknown[][]): string {
  const cell = (v: unknown) => {
    let text = v === null || v === undefined ? '' : String(v);
    // A plain number with a sign, such as a phone number, is no formula.
    if (typeof v === 'string' && /^[=+\-@\t\r]/.test(text) && !/^[+-][\d\s().-]+$/.test(text)) text = `'${text}`;
    return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  };
  return rows.map((r) => r.map(cell).join(',')).join('\r\n');
}
