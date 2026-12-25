// D1 with a real SQLite in memory, and with the limits that Cloudflare names. All rows are made up.
// Loaded when it is needed, because Node prints a warning about it.
const memory = () => new (process.getBuiltinModule('node:sqlite').DatabaseSync)(':memory:');

const PEOPLE = ['ann', 'ben', 'cara', 'dinuk', 'elif', 'femi', 'grace', 'hugo', 'ines', 'jun', 'kofi', 'lena'];
const CITIES = ['Colombo', 'Kandy', 'Galle', 'Jaffna', 'Berlin', 'Lagos', 'Lisbon', 'Osaka'];
const NOTES = [null, 'Prefers email', null, '', 'Asked for an invoice with the address of the company:\nExample Ltd\n12 Harbour Road', null];

function shop() {
  const db = memory();
  db.exec(`PRAGMA foreign_keys = ON;
    CREATE TABLE customers (id INTEGER PRIMARY KEY, email TEXT NOT NULL UNIQUE, city TEXT, notes TEXT);
    CREATE TABLE orders (id INTEGER PRIMARY KEY, customer_id INTEGER NOT NULL REFERENCES customers (id) ON DELETE CASCADE, total_cents INTEGER NOT NULL DEFAULT 0 CHECK (total_cents >= 0), paid_at TEXT, total REAL GENERATED ALWAYS AS (total_cents / 100.0) VIRTUAL);
    CREATE INDEX orders_by_customer ON orders (customer_id);
    CREATE TABLE settings (scope TEXT, name TEXT, value TEXT, PRIMARY KEY (scope, name)) WITHOUT ROWID;
    CREATE TABLE events (id INTEGER PRIMARY KEY, kind TEXT NOT NULL, trace_id INTEGER, picture BLOB, at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
    CREATE VIEW paid_orders AS SELECT orders.id, customers.email, orders.total FROM orders JOIN customers ON customers.id = orders.customer_id WHERE paid_at IS NOT NULL;
    INSERT INTO settings VALUES ('shop', 'currency', 'EUR'), ('shop', 'tax_percent', '19'), ('mail', 'sender', 'shop@example.com');`);
  const customer = db.prepare('INSERT INTO customers VALUES (?, ?, ?, ?)'), order = db.prepare('INSERT INTO orders (id, customer_id, total_cents, paid_at) VALUES (?, ?, ?, ?)'), event = db.prepare('INSERT INTO events (kind, trace_id, picture, at) VALUES (?, ?, ?, ?)');
  PEOPLE.forEach((name, i) => customer.run(i + 1, `${name}@example.com`, CITIES[i % CITIES.length], NOTES[i % NOTES.length]));
  // The first customer has no orders, so that this row can be deleted without anything else.
  for (let i = 0; i < 130; i++) order.run(i + 1, (i % 11) + 2, 1250 + ((i * 731) % 9000), i % 4 ? new Date(Date.UTC(2026, 9, 1) - i * 7_700_000).toISOString() : null);
  ['signup', 'login', 'upload'].forEach((kind, i) => event.run(kind, 9_007_199_254_740_993n + BigInt(i), i === 2 ? new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]) : null, `2026-10-0${i + 1} 08:00:00`));
  return db;
}

/** Single statements. A semicolon inside of a text, a comment or a trigger does not end one. */
export function split(sql) {
  const out = [];
  let from = 0, depth = 0, trigger = false, started = false;
  for (const m of sql.matchAll(/'(?:[^']|'')*'|"(?:[^"]|"")*"|`[^`]*`|\[[^\]]*\]|--[^\n]*|\/\*[\s\S]*?(?:\*\/|$)|\b\w+\b|;/g)) {
    const word = m[0].toUpperCase();
    if (word === ';') {
      if (trigger && depth > 0) continue;
      out.push(sql.slice(from, m.index));
      from = m.index + 1;
      depth = 0;
      trigger = started = false;
    } else if (/^\w/.test(word)) {
      if (!started) started = word === 'CREATE' ? 'create' : 'other';
      if (started === 'create' && word === 'TRIGGER') trigger = true;
      if (word === 'BEGIN' || word === 'CASE') depth++;
      if (word === 'END') depth--;
    }
  }
  return [...out, sql.slice(from)].map((s) => s.trim()).filter((s) => s.replace(/--[^\n]*|\/\*[\s\S]*?\*\//g, '').trim());
}

const NAMES = { 1: 'SQLITE_ERROR', 19: 'SQLITE_CONSTRAINT' };
const plain = (v) => (typeof v === 'bigint' ? Number(v) : v instanceof Uint8Array ? [...v] : v);

/** Runs statements like the endpoint /raw. Throws the message that Cloudflare would answer with. */
export function raw(state, id, { sql, params = [] }) {
  const databases = (state.sqlite ??= new Map());
  if (!databases.has(id)) databases.set(id, id === state.databases[0]?.uuid ? shop() : memory());
  const db = databases.get(id), parts = split(sql);
  if (!parts.length) throw new Error('No SQL statements detected.');
  if (Buffer.byteLength(sql) > 100_000) throw new Error('statement too long: SQLITE_TOOBIG');
  if (params.length > 100) throw new Error('too many SQL variables at offset 0: SQLITE_ERROR');
  if (/\bLIKE\b/i.test(sql) && params.some((p) => /[%_]/.test(p) && Buffer.byteLength(p) > 50)) throw new Error('LIKE or GLOB pattern too complex: SQLITE_ERROR');
  if (parts.some((s) => /^(BEGIN|COMMIT|ROLLBACK|SAVEPOINT|ATTACH|VACUUM)\b/i.test(s))) throw new Error('not authorized: SQLITE_AUTH');
  let free = params;
  const once = (text) => {
    const s = db.prepare(text), wants = (text.replace(/'(?:[^']|'')*'|"(?:[^"]|"")*"/g, '').match(/\?/g) ?? []).length, given = free.slice(0, wants);
    free = free.slice(wants);
    s.setReturnArrays(true);
    s.setReadBigInts(true);
    const before = db.prepare('SELECT total_changes() AS n').get().n, started = performance.now(), rows = s.all(...given), changes = db.prepare('SELECT total_changes() AS n').get().n - before;
    const columns = s.columns().map((c) => c.name);
    if (columns.length > 100) throw new Error('too many columns in result set: SQLITE_ERROR');
    const scans = /^\s*(SELECT|WITH|UPDATE|DELETE)/i.test(text) && db.prepare(`EXPLAIN QUERY PLAN ${text}`).all(...given).find((p) => /^SCAN (?!CONSTANT)/.test(p.detail));
    const table = scans && /^SCAN "?([\w-]+)/.exec(scans.detail)?.[1];
    let read = rows.length + changes;
    if (table && !/\bLIMIT\b/i.test(text)) try { read = Math.max(read, db.prepare(`SELECT count(*) AS n FROM "${table}"`).get().n); } catch { /* A table of the statement itself. */ }
    return { success: true, results: { columns, rows: rows.map((r) => r.map(plain)) }, meta: { served_by: 'mock', served_by_region: 'APAC', served_by_primary: true, duration: Math.max(0.01, performance.now() - started), changes: /^\s*(INSERT|UPDATE|DELETE|REPLACE|WITH)/i.test(text) ? changes : 0, last_row_id: 0, changed_db: changes > 0, size_after: 1_843_200, rows_read: read, rows_written: changes } };
  };
  try {
    db.exec('SAVEPOINT request');
    const out = parts.map(once);
    db.exec('RELEASE request');
    return out;
  } catch (e) {
    db.exec('ROLLBACK TO request; RELEASE request');
    const name = NAMES[(e.errcode ?? 1) & 255] ?? 'SQLITE_ERROR';
    throw new Error(e.errcode === undefined ? e.message : `${e.message}${name === 'SQLITE_ERROR' ? ' at offset 0' : ''}: ${name}`, { cause: e });
  }
}
