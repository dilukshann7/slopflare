/**
 * Statements that read and change single rows of a D1 table. Values are always bound, never written
 * into the SQL, and every change names exactly one row.
 */
import type { Filter } from './filters';
import { quoteIdent, quoteText, type Answer, type TableShape } from './sql';

export interface Statement {
  sql: string;
  /** Cloudflare takes texts only, so the SQL says where a number is meant. */
  params: string[];
}
export type Column = TableShape['columns'][number];

export type Kind = 'null' | 'integer' | 'real' | 'text' | 'blob';
export interface Cell {
  kind: Kind;
  /** Numbers as SQLite writes them, because JavaScript rounds long ones. For binary data its size in bytes. */
  text: string;
  /** A decimal number with every digit that is stored. */
  exact?: string;
  /** Only the beginning of a long text. */
  cut?: boolean;
}
export interface Row { /** The key, in the order of `Key.names`. */ id: Cell[]; cells: Cell[] }

/** The columns for everything below. ANY means no type at all in a strict table, and a number everywhere else. */
export const columnsOf = ({ columns, strict }: TableShape): Column[] => (strict ? columns.map((c) => (/^any$/i.test(c.type) ? { ...c, type: '' } : c)) : columns);

/* ---------- Which row ---------- */

/** What tells one row from all others. */
export interface Key { names: string[]; rowid: boolean }

/** How rows of this table are told apart, or a text that says why they can only be read here. */
export function keyOf({ kind, rowid, columns }: TableShape): Key | string {
  if (kind === 'view') return 'This is a view. Its rows come from other tables, so change them there.';
  if (kind === 'virtual' || kind === 'shadow') return 'A module such as full-text search manages this table, so its rows can only be read here.';
  if (kind !== 'table') return 'Cloudflare does not say what kind of table this is, so its rows can only be read here.';
  if (!rowid) return { names: columns.filter((c) => c.key).map((c) => quoteIdent(c.name)), rowid: false };
  // A column can take one of these names for itself.
  const free = ['rowid', '_rowid_', 'oid'].find((name) => !columns.some((c) => c.name.toLowerCase() === name));
  return free ? { names: [free], rowid: true } : 'Columns of this table hide the number of each row, so its rows can only be read here.';
}

/* ---------- Reading ---------- */

/** D1 answers with at most so many columns, and takes at most so many values. */
const LIMIT = 100;
/** Longer texts are cut in the table. */
export const CUT = 300;

/** Joins without deep nesting, because D1 refuses expressions deeper than 100. */
const joined = (parts: string[], by: string): string => (parts.length < 3 ? parts.join(by) : `(${joined(parts.slice(0, parts.length >> 1), by)})${by}(${joined(parts.slice(parts.length >> 1), by)})`);
const KINDS: Record<string, Kind> = { n: 'null', i: 'integer', r: 'real', t: 'text', b: 'blob' };
const kinds = (names: string[]) => joined(names.map((c) => `substr(typeof(${c}), 1, 1)`), ' || ');
const value = (c: string, cut?: number) => `CASE typeof(${c}) WHEN 'null' THEN NULL WHEN 'blob' THEN length(${c}) WHEN 'text' THEN ${cut ? `substr(${c}, 1, ${cut + 1})` : c} ELSE quote(${c}) END`;

/** The columns that fit into one answer, together with the key and the kinds of values. */
export const fitting = (columns: Column[], key?: Key) => columns.slice(0, LIMIT - 1 - (key?.names.length ?? 0));

const selected = (columns: Column[], key?: Key, cut?: number) => [kinds([...(key?.names ?? []), ...columns.map((c) => quoteIdent(c.name))]), ...(key?.names ?? []).map((c) => value(c)), ...columns.map((c) => value(quoteIdent(c.name), cut))].join(', ');

export interface Sort { column: string; down: boolean }
/** One page of a table. Asks for one row more than it shows, because counting is billed per row. */
export function pageOfRows(table: string, columns: Column[], key: Key | undefined, { filters, sort, page, size }: { filters: Filter[]; sort?: Sort; page: number; size: number }): Statement {
  const where = whereOf(filters, columns);
  // Rows with the same value keep their order from page to page.
  const order = sort ? ` ORDER BY ${[`${quoteIdent(sort.column)}${sort.down ? ' DESC' : ''}`, ...(key?.names ?? [])].join(', ')}` : '';
  return { sql: `SELECT ${selected(columns, key, CUT)} FROM ${quoteIdent(table)}${where.sql}${order} LIMIT ${size + 1}${page ? ` OFFSET ${page * size}` : ''}`, params: where.params };
}
/** How many rows there are. D1 reads all of them for that. */
export function countOf(table: string, columns: Column[], filters: Filter[]): Statement {
  const where = whereOf(filters, columns);
  return { sql: `SELECT count(*) FROM ${quoteIdent(table)}${where.sql}`, params: where.params };
}
/** One row with all of its text. */
export const oneRow = (table: string, columns: Column[], key: Key, id: Cell[]): Statement => {
  const where = isRow(key, id);
  return { sql: `SELECT ${selected(columns, key)} FROM ${quoteIdent(table)} WHERE ${where.sql}`, params: where.params };
};

function cell(kind: Kind, raw: unknown, cut?: number): Cell {
  if (kind === 'null') return { kind, text: '' };
  const text = String(raw ?? '');
  if (kind === 'real') {
    const n = Number(text);
    return { kind, exact: text, text: Number.isInteger(n) && Math.abs(n) < 1e15 ? `${n}.0` : String(n) };
  }
  if (kind !== 'text' || !cut) return { kind, text };
  const letters = [...text];
  return letters.length > cut ? { kind, text: letters.slice(0, cut).join(''), cut: true } : { kind, text };
}
/** Reads the answer to `pageOfRows` or `oneRow`. */
export function readRows({ results }: Answer, key?: Key, cut?: number): Row[] {
  const ids = key?.names.length ?? 0;
  return results.rows.map(([letters, ...values]) => {
    const cells = values.map((v, i) => cell(KINDS[String(letters)[i]] ?? 'text', v, i < ids ? undefined : cut));
    return { id: cells.slice(0, ids), cells: cells.slice(ids) };
  });
}

/* ---------- Values ---------- */

/** What SQLite makes of a value in a column, see https://www.sqlite.org/datatype3.html#determination_of_column_affinity */
export type Affinity = 'text' | 'integer' | 'real' | 'numeric' | 'none';
export function affinityOf(type: string): Affinity {
  const t = type.toUpperCase();
  if (!t) return 'none';
  if (t.includes('INT')) return 'integer';
  if (/CHAR|CLOB|TEXT/.test(t)) return 'text';
  if (t.includes('BLOB')) return 'none';
  return /REAL|FLOA|DOUB/.test(t) ? 'real' : 'numeric';
}
const isBinary = (type: string) => /BLOB/i.test(type) && !/INT|CHAR|CLOB|TEXT/i.test(type);
/** A name that only makes sense for numbers. Dates are texts for most people, although SQLite calls their columns numeric too. */
const wantsNumber = (type: string) => ['integer', 'real'].includes(affinityOf(type)) || /BOOL|DEC|NUM|MONEY/i.test(type);

const WHOLE = /^[+-]?\d+$/, NUMBER = /^[+-]?(\d+(\.\d*)?|\.\d+)(e[+-]?\d+)?$/i;
const whole = (text: string) => BigInt(text.replace('+', ''));
const fits = (text: string) => { const n = whole(text); return n >= -(2n ** 63n) && n < 2n ** 63n; };

/** What a person wants to save in one column. */
export type Draft = { as: 'keep' | 'default' | 'null' } | { as: 'text'; text: string };

/** What is wrong with a value, or null. */
export function valueProblem(c: Column, draft: Draft, old?: Cell): string | null {
  if (draft.as === 'null') return c.required ? `${c.name} needs a value.` : null;
  if (draft.as === 'default') return c.required && c.fallback === null && !c.key ? `${c.name} needs a value.` : null;
  if (draft.as !== 'text') return null;
  const text = draft.text.trim(), affinity = affinityOf(c.type), number = NUMBER.test(text);
  if (isBinary(c.type) && (!old || old.kind === 'blob' || old.kind === 'null')) return `${c.name} holds binary data, which cannot be entered here.`;
  // A text that is there already shows that this column takes texts as well.
  if (wantsNumber(c.type) && !number && old?.kind !== 'text') return /BOOL/i.test(c.type) ? `${c.name} needs 1 for true or 0 for false.` : `${c.name} needs a number.`;
  if ((affinity === 'integer' || affinity === 'numeric' || (affinity === 'none' && old?.kind === 'integer')) && WHOLE.test(text) && !fits(text)) return `The number in ${c.name} is too long. SQLite would round it.`;
  return null;
}

/** Numbers lose zeros at the start and other details of how they were written. Says what is stored then. */
export function storedAs(c: Column, text: string): string | null {
  const t = text.trim();
  if (!['integer', 'numeric'].includes(affinityOf(c.type)) || !NUMBER.test(t)) return null;
  const now = WHOLE.test(t) ? String(whole(t)) : String(Number(t));
  return now === t ? null : now;
}

/** The part of a statement that stands for a value. Columns turn a bound text into their own type by themselves, except for those without one. */
function written(c: Column, draft: Draft, old?: Cell): Statement {
  if (draft.as !== 'text') return { sql: 'NULL', params: [] };
  const { text } = draft, number = NUMBER.test(text.trim());
  if (affinityOf(c.type) !== 'none') return { sql: '?', params: [wantsNumber(c.type) && number ? text.trim() : text] };
  if (old?.kind === 'integer' && WHOLE.test(text.trim())) return { sql: 'CAST(? AS INTEGER)', params: [text.trim()] };
  if ((old?.kind === 'integer' || old?.kind === 'real') && number) return { sql: 'CAST(? AS REAL)', params: [text.trim()] };
  return { sql: '?', params: [text] };
}

/* ---------- Conditions ---------- */

const all = (parts: Statement[]): Statement => ({ sql: joined(parts.map((p) => p.sql), ' AND '), params: parts.flatMap((p) => p.params) });

/** Finds one row by its key, with the help of the index of the table. */
function isRow({ names, rowid }: Key, id: Cell[]): Statement {
  return all(id.flatMap((cell, i): Statement[] => {
    if (rowid) return [{ sql: `${names[i]} = CAST(? AS INTEGER)`, params: [cell.text] }];
    if (cell.kind === 'text') return [{ sql: `${names[i]} = ?`, params: [cell.text] }];
    if (cell.kind === 'integer' || cell.kind === 'real') return [{ sql: `${names[i]} = CAST(? AS ${cell.kind.toUpperCase()})`, params: [cell.exact ?? cell.text] }, isStill(names[i], cell)];
    throw new Error('The key of this row is binary, so it can only be read here.');
  }));
}
/** Whether the key of a row can be sent back. */
export const isReachable = (row: Row) => row.id.every((c) => c.kind !== 'blob' && c.kind !== 'null');

/** True as long as nobody else changed the value. */
function isStill(name: string, { kind, text, exact }: Cell): Statement {
  if (kind === 'null') return { sql: `${name} IS NULL`, params: [] };
  if (kind === 'text') return { sql: `${name} = ? COLLATE BINARY`, params: [text] };
  if (kind === 'blob') return { sql: `(typeof(${name}) = 'blob' AND length(${name}) = CAST(? AS INTEGER))`, params: [text] };
  return { sql: `quote(${name}) = ?`, params: [exact ?? text] };
}

const plain = (type: string) => affinityOf(type) === 'none';
function condition({ field, op, value: v }: Filter, columns: Column[]): Statement {
  const c = quoteIdent(field), type = columns.find((x) => x.name === field)?.type ?? '';
  const nothing = v === 'NULL';
  // Without a type, 5 and '5' are different, and nobody can see which of them is stored.
  const text = plain(type) ? `CAST(${c} AS TEXT)` : c;
  if (op === 'is') return nothing ? { sql: `${c} IS NULL`, params: [] } : { sql: `${text} = ?`, params: [v] };
  if (op === 'not') return nothing ? { sql: `${c} IS NOT NULL`, params: [] } : { sql: `${text} IS NOT ?`, params: [v] };
  // LIKE takes only 50 bytes in D1.
  if (op === 'has') return { sql: `instr(lower(${c}), lower(?)) > 0`, params: [v] };
  if (op === 'without') return { sql: `ifnull(instr(lower(${c}), lower(?)), 0) = 0`, params: [v] };
  return { sql: `${c} ${op === 'over' ? '>' : '<'} ${plain(type) && NUMBER.test(v) ? 'CAST(? AS NUMERIC)' : '?'}`, params: [v] };
}
export function whereOf(filters: Filter[], columns: Column[]): Statement {
  if (!filters.length) return { sql: '', params: [] };
  const { sql, params } = all(filters.map((f) => condition(f, columns)));
  return { sql: ` WHERE ${sql}`, params };
}

/* ---------- Changing ---------- */

export interface Change { column: Column; draft: Draft; /** What the column held when the row was opened. */ was: Cell }

/** Every statement returns one line per row that it changed, so that the app can check it was one. */
const DONE = ' RETURNING 1';
const enough = (s: Statement) => {
  if (s.params.length > LIMIT) throw new Error(`D1 takes at most ${LIMIT} values at once. Change fewer columns.`);
  return s;
};

/** Changes one row, unless somebody else changed the same columns meanwhile. */
export function updateRow(table: string, key: Key, id: Cell[], changes: Change[]): Statement {
  const sets = changes.map((c) => ({ name: quoteIdent(c.column.name), ...written(c.column, c.draft, c.was) }));
  const where = all([isRow(key, id), ...changes.map((c) => isStill(quoteIdent(c.column.name), c.was))]);
  return enough({ sql: `UPDATE ${quoteIdent(table)} SET ${sets.map((s) => `${s.name} = ${s.sql}`).join(', ')} WHERE ${where.sql}${DONE}`, params: [...sets.flatMap((s) => s.params), ...where.params] });
}

export function insertRow(table: string, values: { column: Column; draft: Draft }[]): Statement {
  const given = values.filter((v) => v.draft.as === 'text' || v.draft.as === 'null').map((v) => ({ name: quoteIdent(v.column.name), ...written(v.column, v.draft) }));
  const into = `INSERT INTO ${quoteIdent(table)}`;
  if (!given.length) return { sql: `${into} DEFAULT VALUES${DONE}`, params: [] };
  return enough({ sql: `${into} (${given.map((g) => g.name).join(', ')}) VALUES (${given.map((g) => g.sql).join(', ')})${DONE}`, params: given.flatMap((g) => g.params) });
}

/** Deletes one row, unless it changed since it was read. SQLite can give the number of a deleted row to a new one. */
export function deleteRow(table: string, key: Key, { id, cells }: Row, columns: Column[]): Statement {
  const row = isRow(key, id), still = columns.map((c, i) => isStill(quoteIdent(c.name), cells[i])).slice(0, LIMIT - row.params.length);
  const where = all([row, ...still]);
  return { sql: `DELETE FROM ${quoteIdent(table)} WHERE ${where.sql}${DONE}`, params: where.params };
}

/** Checks the answer to one of these three statements. */
export function mustBeOne(rows: number, what: 'saved' | 'deleted' | 'added') {
  if (rows === 1) return;
  if (rows > 1) throw new Error(`${rows} rows were ${what} instead of one. Use Time Travel in the tab Backups to undo that.`);
  throw new Error(what === 'added' ? 'The row was not added. A trigger of this table may have prevented it.' : `This row was changed or deleted elsewhere after you opened it, so nothing was ${what}. Close it and open it again.`);
}

/** Words for what SQLite says when a table does not allow a change. */
export function sqliteProblem(message: string): string {
  const [, kind, what = ''] = /\b(UNIQUE|NOT NULL|CHECK|FOREIGN KEY) constraint failed(?:: ([^:]+))?/i.exec(message) ?? [];
  const columns = what.split(',').map((c) => c.trim().split('.').pop()).join(' and ');
  if (kind === 'UNIQUE') return `Another row already has this value in ${columns}.`;
  if (kind === 'NOT NULL') return `${columns} needs a value.`;
  if (kind === 'CHECK') return `The table does not allow these values. Its rule: ${what.trim()}`;
  if (kind === 'FOREIGN KEY') return 'This would break a link between two tables: a value points to a row that does not exist, or other rows still point to this one.';
  return message;
}

/** A row for the clipboard. Numbers that JavaScript would round stay texts, and binary data is left out. */
export const toJson = (columns: Column[], cells: Cell[]) => JSON.stringify(Object.fromEntries(columns.map((c, i) => {
  const { kind, text } = cells[i], n = Number(text);
  return [c.name, kind === 'null' ? null : kind === 'blob' ? `(${text} bytes of binary data)` : kind === 'integer' && Number.isSafeInteger(n) ? n : kind === 'real' && Number.isFinite(n) ? n : text];
})), null, 2);

/** The statement as a person can read it, with the bound values below. */
export const shown = ({ sql, params }: Statement) => [sql, ...params.map((p, i) => `-- value ${i + 1}: ${p.length > 120 ? `${p.slice(0, 120)}… (${p.length} characters)` : p.replace(/\r?\n/g, '↵') || '(empty text)'}`)].join('\n');

/* ---------- Tables ---------- */

export interface Link { table: string; column: string; onDelete: string }
export const linksOf = (tables: string[]) => tables.map((t) => `PRAGMA foreign_key_list(${quoteIdent(t)})`).join('; ');
/** Columns of other tables that point to this one. `tables` are those that `linksOf` asked about, in the same order. */
export function readLinks(answers: Answer[], tables: string[], to: string): Link[] {
  return answers.flatMap(({ results: { columns, rows } }, i) => rows.map((r) => Object.fromEntries(columns.map((c, n) => [c, r[n]])))
    .filter((r) => String(r.table).toLowerCase() === to.toLowerCase()).map((r) => ({ table: tables[i], column: String(r.from), onDelete: String(r.on_delete).toUpperCase() })));
}
/** What deleting rows does to other tables. */
export function linkEffects(links: Link[]): string[] {
  const names = (test: (l: Link) => boolean) => [...new Set(links.filter(test).map((l) => l.table))].join(', ');
  const gone = names((l) => l.onDelete === 'CASCADE'), cut = names((l) => l.onDelete.startsWith('SET')), kept = names((l) => l.onDelete !== 'CASCADE' && !l.onDelete.startsWith('SET'));
  return [
    ...(gone ? [`Rows that point to it are deleted too, in ${gone}.`] : []),
    ...(cut ? [`Rows that point to it lose their link, in ${cut}.`] : []),
    ...(kept ? [`SQLite refuses this while rows still point to it, in ${kept}.`] : []),
  ];
}

export const COLUMN_TYPES: [string, string][] = [['INTEGER', 'Whole number'], ['TEXT', 'Text'], ['REAL', 'Decimal number'], ['BLOB', 'Binary data']];
export interface NewColumn { name: string; type: string; key: boolean; required: boolean; unique: boolean; fallback: string }
export const NEW_COLUMN: NewColumn = { name: '', type: 'TEXT', key: false, required: false, unique: false, fallback: '' };
const NOW = /^CURRENT_(TIMESTAMP|DATE|TIME)$/i;

const twice = (names: string[]) => names.find((n, i) => names.findIndex((x) => x.toLowerCase() === n.toLowerCase()) !== i);
export function tableProblem(name: string, columns: NewColumn[], taken: string[]): string | null {
  const table = name.trim(), names = columns.map((c) => c.name.trim());
  if (!table) return 'Enter a name for the table.';
  if (/^(sqlite_|_cf_)/i.test(table)) return 'Names that start with sqlite_ or _cf_ are taken.';
  if (taken.some((t) => t.toLowerCase() === table.toLowerCase())) return `There is already a table called ${table}.`;
  if (!columns.length) return 'Add at least one column.';
  if (columns.length > LIMIT) return `D1 allows at most ${LIMIT} columns.`;
  if (names.some((n) => !n)) return 'Every column needs a name.';
  if (twice(names)) return `The column ${twice(names)} is there twice.`;
  const wrong = columns.find((c) => c.fallback.trim() && (c.type === 'BLOB' || (c.type === 'INTEGER' && !WHOLE.test(c.fallback.trim())) || (c.type === 'REAL' && !NUMBER.test(c.fallback.trim()))));
  if (wrong) return wrong.type === 'BLOB' ? `${wrong.name.trim()} holds binary data, so it cannot have a default here.` : `The default of ${wrong.name.trim()} must be a ${wrong.type === 'INTEGER' ? 'whole ' : ''}number.`;
  return null;
}
/** A definition cannot have bound values, so defaults are quoted. */
export function createTable(name: string, columns: NewColumn[]): string {
  const line = (c: NewColumn) => {
    const given = c.fallback.trim(), number = c.type === 'INTEGER' || c.type === 'REAL';
    return ['  ' + quoteIdent(c.name.trim()), c.type, c.key && 'PRIMARY KEY',
      // SQLite allows NULL in every key that is not a whole number.
      (c.key ? c.type !== 'INTEGER' : c.required) && 'NOT NULL', c.unique && !c.key && 'UNIQUE', given && `DEFAULT ${number || NOW.test(given) ? given : quoteText(c.fallback)}`].filter(Boolean).join(' ');
  };
  return `CREATE TABLE ${quoteIdent(name.trim())} (\n${columns.map(line).join(',\n')}\n)`;
}
export const dropTable = (name: string, view: boolean) => `DROP ${view ? 'VIEW' : 'TABLE'} ${quoteIdent(name)}`;
