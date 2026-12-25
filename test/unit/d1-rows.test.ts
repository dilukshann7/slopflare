import { beforeEach, describe, expect, it } from 'vitest';
import * as rows from '../../src/renderer/src/lib/d1-rows';
import { describeTable, readShape, type Answer, type TableShape } from '../../src/renderer/src/lib/sql';
import type { Filter } from '../../src/renderer/src/lib/filters';

// The statements run in a real SQLite, with the limits of D1. Numbers arrive as in JSON, so long ones are rounded there too.
type Db = import('node:sqlite').DatabaseSync;
const { DatabaseSync } = process.getBuiltinModule('node:sqlite');
let db: Db;
beforeEach(() => { db = new DatabaseSync(':memory:'); db.exec('PRAGMA foreign_keys = ON'); });
function run(sql: string, params: string[] = []): Answer {
  expect(params.length).toBeLessThanOrEqual(100);
  const s = db.prepare(sql);
  s.setReturnArrays(true);
  s.setReadBigInts(true);
  const list = s.all(...params) as unknown as unknown[][], columns = s.columns().map((c) => c.name ?? '');
  expect(columns.length).toBeLessThanOrEqual(100);
  return { results: { columns, rows: list.map((r) => r.map((v) => (typeof v === 'bigint' ? Number(v) : v instanceof Uint8Array ? [...v] : v))) } };
}
function shapeOf(table: string): TableShape {
  const shape = readShape(describeTable(table).split('; ').map((s) => run(s)));
  return { ...shape, columns: rows.columnsOf(shape) };
}
const send = ({ sql, params }: rows.Statement) => run(sql, params).results.rows.length;
const raw = (sql: string) => run(sql).results.rows;
const all = { filters: [] as Filter[], page: 0, size: 50 };

function open(table: string, options: Partial<Parameters<typeof rows.pageOfRows>[3]> = {}) {
  const shape = shapeOf(table), found = rows.keyOf(shape), key = typeof found === 'string' ? undefined : found;
  const page = rows.pageOfRows(table, shape.columns, key, { ...all, ...options });
  const list = rows.readRows(run(page.sql, page.params), key, rows.CUT);
  const read = (i: number) => { const s = rows.oneRow(table, shape.columns, key!, list[i].id); return rows.readRows(run(s.sql, s.params), key)[0]; };
  const change = (i: number, column: string, draft: rows.Draft) => { const at = shape.columns.findIndex((c) => c.name === column); return { column: shape.columns[at], draft, was: read(i).cells[at] }; };
  return { shape, key: key!, list, read, change };
}
const text = (value: string): rows.Draft => ({ as: 'text', text: value });
const NIL: rows.Draft = { as: 'null' };

describe('telling rows apart', () => {
  it('uses the number of the row, under a name that no column has taken', () => {
    db.exec('CREATE TABLE a (x); CREATE TABLE b (RowID TEXT, x); CREATE TABLE c (rowid, _rowid_, oid)');
    expect(rows.keyOf(shapeOf('a'))).toEqual({ names: ['rowid'], rowid: true });
    expect(rows.keyOf(shapeOf('b'))).toEqual({ names: ['_rowid_'], rowid: true });
    expect(rows.keyOf(shapeOf('c'))).toMatch(/only be read/);
  });
  it('uses the whole primary key where rows have no number', () => {
    db.exec('CREATE TABLE a (region TEXT, "sort ""of""" INTEGER, v, PRIMARY KEY (region, "sort ""of""")) WITHOUT ROWID');
    expect(rows.keyOf(shapeOf('a'))).toEqual({ names: ['"region"', '"sort ""of"""'], rowid: false });
  });
  it('only reads views and tables of a module', () => {
    db.exec('CREATE TABLE a (x); CREATE VIEW v AS SELECT x FROM a; CREATE VIRTUAL TABLE f USING fts5(body)');
    expect(rows.keyOf(shapeOf('v'))).toMatch(/view/);
    expect(rows.keyOf(shapeOf('f'))).toMatch(/module/);
    expect(rows.keyOf(shapeOf('f_data'))).toMatch(/module/);
    expect(rows.keyOf(shapeOf('nowhere'))).toMatch(/only be read/);
  });
});

describe('reading', () => {
  it('keeps long numbers, tells an empty text from nothing, and gives binary data as a size', () => {
    db.exec(`CREATE TABLE t (id INTEGER PRIMARY KEY, a); INSERT INTO t VALUES (9007199254740993, ''), (9007199254740994, NULL), (9007199254740995, x'00ff10'), (9007199254740996, 0.1), (9007199254740997, 2.0), (9007199254740998, '5'), (9007199254740999, 5), (9007199254741000, 9e999), (9007199254741001, 0.1 + 0.2)`);
    const { list } = open('t');
    expect(list.map((r) => r.id[0].text)).toEqual(Array.from({ length: 9 }, (_, i) => String(9007199254740993n + BigInt(i))));
    expect(list.map((r) => [r.cells[1].kind, r.cells[1].text])).toEqual([['text', ''], ['null', ''], ['blob', '3'], ['real', '0.1'], ['real', '2.0'], ['text', '5'], ['integer', '5'], ['real', 'Infinity'], ['real', '0.30000000000000004']]);
  });
  it('cuts long texts in the table, but not in the row', () => {
    db.exec(`CREATE TABLE t (a TEXT); INSERT INTO t VALUES (replace(printf('%0400d', 0), '0', '\u{1f600}'))`);
    const { list, read } = open('t');
    expect([list[0].cells[0].cut, [...list[0].cells[0].text].length, [...read(0).cells[0].text].length]).toEqual([true, rows.CUT, 400]);
  });
  it('copes with 98 columns, and leaves out what D1 cannot answer', () => {
    const names = (n: number) => Array.from({ length: n }, (_, i) => `c${i}`).join(', ');
    db.exec(`CREATE TABLE t (${names(98)}); INSERT INTO t (c97) VALUES ('last'); CREATE TABLE u (${names(99)})`);
    const { list, shape, key } = open('t');
    expect(list[0].cells[97].text).toBe('last');
    expect([rows.fitting(shape.columns, key).length, rows.fitting(shapeOf('u').columns, key).length]).toEqual([98, 98]);
    // SQLite calls this "Expression tree is too large" in D1 from 100 on.
    let deep = 0, most = 0;
    for (const c of rows.deleteRow('t', key, list[0], shape.columns).sql) { if (c === '(') most = Math.max(most, ++deep); if (c === ')') deep--; }
    expect(most).toBeLessThan(20);
    expect(send(rows.deleteRow('t', key, list[0], shape.columns))).toBe(1);
  });
  it('sorts, and keeps the order of equal values from page to page', () => {
    db.exec(`CREATE TABLE t (id INTEGER PRIMARY KEY, "a""b" INTEGER); INSERT INTO t WITH n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 9) SELECT i, i % 2 FROM n`);
    const ids = (page: number) => open('t', { sort: { column: 'a"b', down: true }, page, size: 3 }).list.map((r) => r.id[0].text);
    expect([ids(0), ids(1)]).toEqual([['1', '3', '5', '7'], ['7', '9', '2', '4']]);
  });
});

it('copies a row without rounding its numbers', () => {
  db.exec(`CREATE TABLE t (a, b, c, d, e); INSERT INTO t VALUES (9007199254740993, 5, 1.5, NULL, x'00')`);
  const { list, shape } = open('t');
  expect(JSON.parse(rows.toJson(shape.columns, list[0].cells))).toEqual({ a: '9007199254740993', b: 5, c: 1.5, d: null, e: '(1 bytes of binary data)' });
});

describe('filters', () => {
  beforeEach(() => db.exec(`CREATE TABLE t (n INTEGER, s TEXT, x, d DATETIME); INSERT INTO t VALUES (5, 'Ada', 5, '2026-01-02'), (50, 'ada''s', '5', '2026-03-01'), (NULL, NULL, NULL, NULL)`));
  const found = (field: string, op: Filter['op'], value: string) => open('t', { filters: [{ field, op, value }] }).list.length;
  it('find numbers, texts and rows without a value', () => {
    expect([found('n', 'is', '5'), found('n', 'not', '5'), found('n', 'over', '9'), found('n', 'under', '9')]).toEqual([1, 2, 1, 1]);
    expect([found('s', 'is', "ada's"), found('s', 'has', 'ADA'), found('s', 'without', "'s")]).toEqual([1, 2, 2]);
    expect([found('x', 'is', '5'), found('x', 'over', '4'), found('d', 'over', '2026-02-01')]).toEqual([2, 2, 1]);
    expect([found('s', 'is', 'NULL'), found('s', 'not', 'NULL')]).toEqual([1, 2]);
  });
  it('are bound, so that nothing in them becomes SQL', () => {
    const { shape } = open('t'), where = rows.whereOf([{ field: 's', op: 'is', value: "x' OR 1=1 --" }, { field: 'n', op: 'over', value: '1' }], shape.columns);
    expect(where).toEqual({ sql: ' WHERE "s" = ? AND "n" > ?', params: ["x' OR 1=1 --", '1'] });
    const count = rows.countOf('t', shape.columns, []);
    expect(run(count.sql).results.rows).toEqual([[3]]);
  });
});

describe('changing a row', () => {
  it('changes only what was changed, in one row, and says so in the SQL', () => {
    db.exec(`CREATE TABLE t (id INTEGER PRIMARY KEY, email TEXT, n INTEGER); INSERT INTO t VALUES (1, 'a@example.com', 1), (2, 'a@example.com', 1)`);
    const { key, list, change } = open('t'), s = rows.updateRow('t', key, list[0].id, [change(0, 'email', text("o'neil@example.com"))]);
    expect(s).toEqual({ sql: 'UPDATE "t" SET "email" = ? WHERE rowid = CAST(? AS INTEGER) AND "email" = ? COLLATE BINARY RETURNING 1', params: ["o'neil@example.com", '1', 'a@example.com'] });
    expect(send(s)).toBe(1);
    expect(raw('SELECT * FROM t')).toEqual([[1, "o'neil@example.com", 1], [2, 'a@example.com', 1]]);
    // The same again finds nothing, because the row is not as it was.
    expect(send(s)).toBe(0);
    expect(() => rows.mustBeOne(0, 'saved')).toThrow(/changed or deleted elsewhere/);
    expect(() => rows.mustBeOne(2, 'saved')).toThrow(/Time Travel/);
  });
  it('tells an empty text from nothing, both ways', () => {
    db.exec(`CREATE TABLE t (a TEXT); INSERT INTO t VALUES ('')`);
    const first = open('t');
    expect(send(rows.updateRow('t', first.key, first.list[0].id, [first.change(0, 'a', NIL)]))).toBe(1);
    expect(raw('SELECT typeof(a) FROM t')).toEqual([['null']]);
    const second = open('t');
    expect(send(rows.updateRow('t', second.key, second.list[0].id, [second.change(0, 'a', text(''))]))).toBe(1);
    expect(raw('SELECT typeof(a) FROM t')).toEqual([['text']]);
  });
  it('finds rows with numbers that JavaScript would round', () => {
    db.exec(`CREATE TABLE t (id INTEGER PRIMARY KEY, a INTEGER, r REAL); INSERT INTO t VALUES (9007199254740993, 9223372036854775807, 0.1), (9007199254740992, 1, 1e300)`);
    const { key, list, change } = open('t'), at = list.findIndex((r) => r.id[0].text === '9007199254740993');
    expect(send(rows.updateRow('t', key, list[at].id, [change(at, 'a', text('-9223372036854775808')), change(at, 'r', text('0.30000000000000004'))]))).toBe(1);
    expect(raw('SELECT CAST(id AS TEXT), CAST(a AS TEXT), r FROM t ORDER BY id')).toEqual([['9007199254740992', '1', 1e300], ['9007199254740993', '-9223372036854775808', 0.30000000000000004]]);
    const other = open('t'), one = other.list.findIndex((r) => r.id[0].text === '9007199254740992');
    expect(send(rows.updateRow('t', other.key, other.list[one].id, [other.change(one, 'r', text('2'))]))).toBe(1);
  });
  it('keeps the kind of value in columns without a type', () => {
    db.exec(`CREATE TABLE t (x); INSERT INTO t VALUES (5), ('5'), (1.5), (NULL), (x'01')`);
    const { key, list, change } = open('t');
    for (let i = 0; i < 5; i++) expect(send(rows.updateRow('t', key, list[i].id, [change(i, 'x', text('7'))]))).toBe(1);
    expect(raw('SELECT typeof(x) FROM t')).toEqual([['integer'], ['text'], ['real'], ['text'], ['text']]);
  });
  it('works with keys of several columns, also where 5 and the text 5 are different keys', () => {
    db.exec(`CREATE TABLE t (a, b TEXT COLLATE NOCASE, v TEXT, PRIMARY KEY (a, b)) WITHOUT ROWID; INSERT INTO t VALUES (5, 'x', 'number'), ('5', 'X', 'text'), (0.1, 'y', 'real'), (x'01', 'z', 'blob')`);
    const { key, list, change, shape } = open('t');
    for (const [kind, now] of [['number', 'A'], ['text', 'B'], ['real', 'C']]) {
      const i = list.findIndex((r) => r.cells[2].text === kind);
      expect(send(rows.updateRow('t', key, list[i].id, [change(i, 'v', text(now))]))).toBe(1);
    }
    expect(raw('SELECT v FROM t ORDER BY v')).toEqual([['A'], ['B'], ['C'], ['blob']]);
    const blob = list.find((r) => r.cells[2].text === 'blob')!;
    expect(rows.isReachable(blob)).toBe(false);
    expect(() => rows.deleteRow('t', key, blob, shape.columns)).toThrow(/binary/);
  });
  it('changes strict tables, and leaves generated columns to SQLite', () => {
    db.exec(`CREATE TABLE t (id INTEGER PRIMARY KEY, n INT NOT NULL, any ANY, twice INT AS (n * 2) STORED) STRICT; INSERT INTO t (n, any) VALUES (1, 5)`);
    const { key, list, change, shape } = open('t');
    expect(shape.columns.map((c) => c.generated)).toEqual([false, false, false, true]);
    expect(send(rows.updateRow('t', key, list[0].id, [change(0, 'n', text(' 21 ')), change(0, 'any', text('6'))]))).toBe(1);
    expect(raw('SELECT n, any, typeof(any), twice FROM t')).toEqual([[21, 6, 'integer', 42]]);
  });
  it('refuses more values than D1 takes', () => {
    const columns = Array.from({ length: 60 }, (_, i) => ({ name: `c${i}`, type: 'TEXT', required: false, fallback: null, key: false, generated: false }));
    expect(() => rows.updateRow('t', { names: ['rowid'], rowid: true }, [{ kind: 'integer', text: '1' }], columns.map((column) => ({ column, draft: text('x'), was: { kind: 'text', text: 'y' } })))).toThrow(/fewer/);
  });
});

describe('adding and deleting a row', () => {
  it('leaves what was not entered to the table', () => {
    db.exec(`CREATE TABLE t (id INTEGER PRIMARY KEY, name TEXT DEFAULT 'new', n INTEGER DEFAULT 3)`);
    const [id, name, n] = shapeOf('t').columns, auto: rows.Draft = { as: 'default' };
    expect(rows.insertRow('t', [{ column: id, draft: auto }, { column: name, draft: auto }]).sql).toBe('INSERT INTO "t" DEFAULT VALUES RETURNING 1');
    expect(send(rows.insertRow('t', [{ column: id, draft: auto }, { column: name, draft: auto }]))).toBe(1);
    expect(send(rows.insertRow('t', [{ column: id, draft: auto }, { column: name, draft: NIL }, { column: n, draft: text('007') }]))).toBe(1);
    expect(raw('SELECT * FROM t')).toEqual([[1, 'new', 3], [2, null, 7]]);
  });
  it('deletes the row that was shown, and not another one with its number', () => {
    db.exec(`CREATE TABLE t (id INTEGER PRIMARY KEY, a TEXT, b BLOB, r REAL); INSERT INTO t VALUES (1, 'old', x'0102', 0.1), (2, NULL, NULL, NULL)`);
    const { key, shape, read } = open('t'), s = rows.deleteRow('t', key, read(0), shape.columns);
    db.exec(`DELETE FROM t WHERE id = 1; INSERT INTO t VALUES (1, 'new', x'0102', 0.1)`);
    expect(send(s)).toBe(0);
    db.exec(`UPDATE t SET a = 'old' WHERE id = 1`);
    expect(send(s)).toBe(1);
    expect(send(rows.deleteRow('t', key, open('t').read(0), shape.columns))).toBe(1);
    expect(raw('SELECT count(*) FROM t')).toEqual([[0]]);
  });
  it('knows what happens to rows elsewhere', () => {
    db.exec('CREATE TABLE a (id INTEGER PRIMARY KEY); CREATE TABLE b (a REFERENCES A(id) ON DELETE CASCADE); CREATE TABLE c (a REFERENCES a(id) ON DELETE SET NULL, z REFERENCES b(rowid)); CREATE TABLE d (a REFERENCES a(id))');
    const tables = ['b', 'c', 'd'], links = rows.readLinks(rows.linksOf(tables).split('; ').map((s) => run(s)), tables, 'a');
    expect(links.map((l) => [l.table, l.onDelete])).toEqual([['b', 'CASCADE'], ['c', 'SET NULL'], ['d', 'NO ACTION']]);
    expect(rows.linkEffects(links)).toHaveLength(3);
    expect(rows.linkEffects([])).toEqual([]);
  });
});

describe('values', () => {
  const column = (type: string, extra = {}) => ({ name: 'c', type, required: false, fallback: null, key: false, generated: false, ...extra });
  it('are checked before they are sent', () => {
    expect(rows.valueProblem(column('INTEGER'), text('abc'))).toMatch(/number/);
    expect(rows.valueProblem(column('INTEGER'), text('abc'), { kind: 'text', text: 'x' })).toBeNull();
    expect(rows.valueProblem(column('BIGINT'), text('9223372036854775808'))).toMatch(/too long/);
    expect(rows.valueProblem(column('BIGINT'), text('-9223372036854775808'))).toBeNull();
    expect(rows.valueProblem(column('BOOLEAN'), text('true'))).toMatch(/1 for true/);
    expect(rows.valueProblem(column('DATETIME'), text('2026-01-02'))).toBeNull();
    expect(rows.valueProblem(column('BLOB'), text('x'))).toMatch(/binary/);
    expect(rows.valueProblem(column('TEXT', { required: true }), NIL)).toMatch(/needs a value/);
    expect(rows.valueProblem(column('TEXT', { required: true }), text(''))).toBeNull();
    expect(rows.valueProblem(column('INTEGER', { required: true, key: true }), { as: 'default' })).toBeNull();
  });
  it('that SQLite would rewrite are shown as they are stored', () => {
    db.exec('CREATE TABLE t (c STRING, i INTEGER)');
    const [c, i] = shapeOf('t').columns;
    expect([rows.storedAs(c, '007'), rows.storedAs(i, '1.0'), rows.storedAs(c, 'abc'), rows.storedAs(i, '42')]).toEqual(['7', '1', null, null]);
    send(rows.insertRow('t', [{ column: c, draft: text('007') }, { column: i, draft: text('1.0') }]));
    expect(raw('SELECT CAST(c AS TEXT), CAST(i AS TEXT) FROM t')).toEqual([['7', '1']]);
  });
  it('follow the rules of SQLite for types', () => {
    expect(['INT', 'VARCHAR(20)', 'CHARINT', '', 'BLOB', 'DOUBLE', 'DATETIME', 'ANY'].map((t) => rows.affinityOf(t))).toEqual(['integer', 'text', 'integer', 'none', 'none', 'real', 'numeric', 'numeric']);
    db.exec('CREATE TABLE a (x ANY) STRICT; CREATE TABLE b (x ANY)');
    expect([shapeOf('a').columns[0].type, shapeOf('b').columns[0].type]).toEqual(['', 'ANY']);
  });
  it('get words for a refusal', () => {
    expect(rows.sqliteProblem('UNIQUE constraint failed: t.email: SQLITE_CONSTRAINT')).toBe('Another row already has this value in email.');
    expect(rows.sqliteProblem('NOT NULL constraint failed: t.a')).toBe('a needs a value.');
    expect(rows.sqliteProblem('no such table: x')).toBe('no such table: x');
  });
});

describe('tables', () => {
  const c = (extra: Partial<rows.NewColumn>) => ({ ...rows.NEW_COLUMN, ...extra });
  it('are created as described', () => {
    const sql = rows.createTable('odd "name"', [c({ name: 'id', type: 'INTEGER', key: true }), c({ name: 'e mail', required: true, unique: true, fallback: "o'neil" }), c({ name: 'at', fallback: 'CURRENT_TIMESTAMP' }), c({ name: 'n', type: 'REAL', fallback: '-1.5' })]);
    expect(sql).toBe(`CREATE TABLE "odd ""name""" (\n  "id" INTEGER PRIMARY KEY,\n  "e mail" TEXT NOT NULL UNIQUE DEFAULT 'o''neil',\n  "at" TEXT DEFAULT CURRENT_TIMESTAMP,\n  "n" REAL DEFAULT -1.5\n)`);
    db.exec(sql);
    expect(send(rows.insertRow('odd "name"', []))).toBe(1);
    db.exec(rows.dropTable('odd "name"', false));
    expect(shapeOf('odd "name"').kind).toBe('');
  });
  it('are checked before', () => {
    const id = [c({ name: 'id' })];
    expect(rows.tableProblem('', id, [])).toMatch(/name/);
    expect(rows.tableProblem('SQLITE_x', id, [])).toMatch(/taken/);
    expect(rows.tableProblem('Orders', id, ['orders'])).toMatch(/already/);
    expect(rows.tableProblem('a', [c({ name: 'A' }), c({ name: 'a ' })], [])).toMatch(/twice/);
    expect(rows.tableProblem('a', [c({ name: 'n', type: 'INTEGER', fallback: '1); DROP TABLE x' })], [])).toMatch(/whole number/);
    expect(rows.tableProblem('a', id, ['b'])).toBeNull();
  });
});
