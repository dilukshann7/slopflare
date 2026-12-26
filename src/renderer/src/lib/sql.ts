/** Removes comments and quoted text, so that keywords inside them are not mistaken for statements. */
function strip(sql: string): string {
  return sql.replace(/--[^\n]*|\/\*[\s\S]*?(?:\*\/|$)|'(?:[^']|'')*'|"(?:[^"]|"")*"|`(?:[^`]|``)*`|\[[^\]]*\]/g, ' ');
}

/** "PRAGMA x(y)" sets x to y, except for these, where y is the thing to look up. */
const LOOKUPS = /^pragma\s+(?:\w+\s*\.\s*)?(table_list|table_x?info|index_list|index_x?info|foreign_key_list|foreign_key_check|quick_check|integrity_check)\b/i;

/** Those that say something when they stand alone. Others can do something, such as optimize, which writes statistics into the database. */
const READS = /^pragma\s+(?:\w+\s*\.\s*)?(table_list|quick_check|integrity_check|foreign_key_check|database_list|function_list|module_list|pragma_list|collation_list|compile_options|foreign_keys|defer_foreign_keys|case_sensitive_like|ignore_check_constraints|legacy_alter_table|recursive_triggers|reverse_unordered_selects|page_count|page_size|freelist_count|user_version|schema_version|application_id|encoding|journal_mode|synchronous|auto_vacuum|cache_size)$/i;

/**
 * True unless every statement clearly only reads. This decides whether to ask first,
 * so anything unrecognised counts as a change.
 */
export function changesData(sql: string): boolean {
  return strip(sql)
    .split(';')
    .map((s) => s.trim())
    .filter(Boolean)
    .some((s) => {
      if (/^(select|values|explain)\b/i.test(s)) return false;
      if (/^with\b/i.test(s)) return /\b(insert|update|delete|replace)\b/i.test(s);
      if (/^pragma\b/i.test(s)) return s.includes('=') || !(s.includes('(') ? LOOKUPS : READS).test(s);
      return true;
    });
}

export const quoteIdent = (name: string) => `"${name.replace(/"/g, '""')}"`;
export const quoteText = (text: string) => `'${text.replace(/'/g, "''")}'`;

/** Tables and views, without the ones that SQLite and Cloudflare keep for themselves. */
export const LIST_TABLES = "SELECT name, type FROM sqlite_master WHERE type IN ('table', 'view') AND substr(name, 1, 7) <> 'sqlite_' AND substr(name, 1, 4) <> '_cf_' ORDER BY name";

/** Tables that a module such as FTS5 makes up. Cloudflare cannot export a database that has some. */
export const VIRTUAL_TABLES = "SELECT name FROM sqlite_master WHERE type = 'table' AND sql LIKE 'CREATE VIRTUAL TABLE%' ORDER BY name";

/** Everything about the shape of a table, as one request with five answers. */
export const describeTable = (table: string) =>
  [`PRAGMA table_xinfo(${quoteIdent(table)})`, `PRAGMA index_list(${quoteIdent(table)})`, `PRAGMA foreign_key_list(${quoteIdent(table)})`, `SELECT type, name, sql FROM sqlite_master WHERE tbl_name = ${quoteText(table)} ORDER BY type NOT IN ('table', 'view'), name`, `PRAGMA table_list(${quoteIdent(table)})`].join('; ');

export interface Answer {
  results: { columns: string[]; rows: unknown[][] };
}

export interface TableShape {
  /** "table", "view", "virtual" or "shadow". Empty if Cloudflare did not say. */
  kind: string;
  /** Every row has a number that SQLite gave it. Tables made WITHOUT ROWID have none. */
  rowid: boolean;
  /** Columns only take values of their type. */
  strict: boolean;
  triggers: string[];
  columns: { name: string; type: string; required: boolean; fallback: string | null; key: boolean; generated: boolean }[];
  indexes: { name: string; unique: boolean; from: 'index' | 'unique' | 'key' }[];
  references: { column: string; table: string; target: string; onDelete: string }[];
  sql: string;
}

const records = (a?: Answer) => (a?.results.rows ?? []).map((row) => Object.fromEntries(a!.results.columns.map((c, i) => [c, row[i]])));
const str = (v: unknown) => (v === null || v === undefined ? '' : String(v));

export function readShape([info, indexes, keys, master, list]: Answer[]): TableShape {
  const about = records(list).find((r) => r.schema === 'main') ?? {};
  return {
    kind: str(about.type), rowid: about.type === 'table' && Number(about.wr) === 0, strict: Number(about.strict) === 1,
    triggers: records(master).filter((r) => r.type === 'trigger').map((r) => str(r.name)),
    // "hidden" is 1 for the internal columns of virtual tables, and 2 or 3 for generated ones.
    columns: records(info).filter((r) => Number(r.hidden) !== 1).map((r) => ({ name: str(r.name), type: str(r.type), required: Number(r.notnull) === 1, fallback: r.dflt_value === null || r.dflt_value === undefined ? null : str(r.dflt_value), key: Number(r.pk) > 0, generated: Number(r.hidden) > 1 })),
    indexes: records(indexes).map((r) => ({ name: str(r.name), unique: Number(r.unique) === 1, from: r.origin === 'pk' ? 'key' : r.origin === 'u' ? 'unique' : 'index' })),
    references: records(keys).map((r) => ({ column: str(r.from), table: str(r.table), target: str(r.to), onDelete: str(r.on_delete) })),
    sql: records(master).map((r) => str(r.sql)).filter(Boolean).map((s) => `${s.trim()};`).join('\n\n'),
  };
}
