// Data on its way to a file and back: D1 as SQL, KV as JSON, and many DNS records at once.
// Follows Wrangler's source and Cloudflare's documentation. Names and numbers are made up.
import { createHash } from 'node:crypto';

const DUMP = `PRAGMA defer_foreign_keys=TRUE;
CREATE TABLE customers (id INTEGER PRIMARY KEY, email TEXT NOT NULL, city TEXT, notes TEXT);
INSERT INTO "customers" VALUES(1,'ann@example.com','Colombo',NULL);
INSERT INTO "customers" VALUES(2,'ben@example.com','Kandy','Prefers email');
CREATE TABLE orders (id INTEGER PRIMARY KEY, customer_id INTEGER NOT NULL, total_cents INTEGER NOT NULL DEFAULT 0, paid_at TEXT);
`;

const state = (db) => (db.dataFiles ??= { files: new Map(), export: 0, imports: 0, polls: 2 });

/** R2 refuses a request that has a signature in its address and also a login. */
export function signed({ method, path, q, headers, raw, res, db }) {
  const s = state(db), name = path.slice('/signed/'.length);
  const answer = (status, more = {}, body = '') => { res.writeHead(status, more); res.end(body); };
  if (headers.authorization || headers.cookie) return answer(400, {}, '<Error><Code>InvalidArgument</Code></Error>');
  if (q.get('X-Amz-Signature') !== 'mock') return answer(403, {}, '<Error><Code>SignatureDoesNotMatch</Code></Error>');
  if (method === 'PUT') {
    if (!headers['content-length']) return answer(411);
    s.files.set(name, raw);
    return answer(200, { etag: `"${createHash('md5').update(raw).digest('hex')}"` });
  }
  const file = s.files.get(name);
  return file ? answer(200, { 'content-type': 'application/sql', 'content-length': file.length }, file) : answer(404);
}

export default async function ({ is, A, Z, path, body, headers, db, ok, fail, bytes, hex, daysAgo }) {
  const s = state(db);
  // Cloudflare adds this one for the custom domain of a Worker, and nobody can change it here.
  if (path.includes('/dns_records') && !s.worker) db.records.push((s.worker = { id: hex('worker record'), type: 'AAAA', name: 'api.example.com', content: '100::', ttl: 1, proxied: true, proxiable: true, comment: null, tags: [], created_on: daysAgo(80), modified_on: daysAgo(80), meta: {} }));
  const address = (name) => `http://${headers.host}/signed/${name}?X-Amz-Expires=3600&X-Amz-Signature=mock`;
  const done = (answered) => (answered, true);
  let m;

  /* ---------- D1 ---------- */
  const D = `${A}/d1/database/([\\w-]+)`;
  if (is(`POST ${D}/export`)) {
    if (body.output_format !== 'polling') return done(fail(400, 7400, 'output_format must be polling'));
    if (!body.current_bookmark) { s.export = 0; s.dump = body.dump_options; return done(ok({ success: true, type: 'export', at_bookmark: 'export-1', messages: ['Starting export'] })); }
    if (++s.export < s.polls) return done(ok({ success: true, type: 'export', status: 'active', at_bookmark: 'export-1', messages: [`Uploaded part ${s.export}`] }));
    s.files.set('shop-export.sql', Buffer.from(DUMP));
    return done(ok({ success: true, type: 'export', status: 'complete', at_bookmark: 'export-1', messages: [], result: { filename: 'shop-export.sql', signed_url: address('shop-export.sql') } }));
  }
  if (is(`POST ${D}/import`)) {
    const working = { success: true, type: 'import', status: 'active', at_bookmark: 'import-1', messages: [] };
    if (body.action === 'init') {
      s.imports = 0;
      return done(ok({ filename: `${body.etag}.sql`, upload_url: address(`${body.etag}.sql`) }));
    }
    if (body.action === 'ingest') {
      const file = s.files.get(body.filename);
      if (!file || createHash('md5').update(file).digest('hex') !== body.etag) return done(ok({ success: false, error: 'The uploaded file was not found' }));
      s.sql = file.toString();
      return done(ok(working));
    }
    if (body.action === 'poll') {
      if (++s.imports < s.polls) return done(ok(working));
      if (/CREATE TABLE "?customers/i.test(s.sql) && !/DROP TABLE/i.test(s.sql)) return done(ok({ success: false, type: 'import', status: 'error', error: 'table customers already exists: SQLITE_ERROR', messages: [] }));
      const queries = s.sql.split(';').filter((t) => t.trim()).length;
      return done(ok({ ...working, status: 'complete', result: { final_bookmark: 'import-2', num_queries: queries, meta: { duration: 3.1, rows_read: 4, rows_written: queries * 2, changes: queries, size_after: 1_851_392 } } }));
    }
    return done(fail(400, 7400, 'Unknown action'));
  }
  if (is(`POST ${D}/raw`) && /CREATE VIRTUAL TABLE/.test(body.sql)) return done(ok([{ success: true, results: { columns: ['name'], rows: db.virtual ?? [] }, meta: { duration: 0.1, rows_read: 2, rows_written: 0 } }]));

  /* ---------- KV ---------- */
  const N = `${A}/storage/kv/namespaces/(\\w+)`;
  const isText = (value) => !Buffer.from(value).includes(0xff);
  if (is(`POST ${N}/bulk/get`)) {
    if (body.keys.length > 100) return done(fail(400, 10029, 'You can request at most 100 keys'));
    // Binary values are not supported by this address.
    if (body.keys.some((k) => db.kv.has(k) && !isText(db.kv.get(k).value))) return done(fail(400, 10033, 'A value is not text'));
    return done(ok({ values: Object.fromEntries(body.keys.map((k) => { const e = db.kv.get(k); return [k, e ? { value: String(e.value), metadata: e.metadata ?? null, ...(e.expiration ? { expiration: e.expiration } : {}) } : null]; })) }));
  }
  if (is(`PUT ${N}/bulk`) && body.some((p) => p.base64)) {
    for (const { key, value, base64, metadata, expiration, expiration_ttl } of body) {
      const expires = expiration_ttl ? Math.floor(Date.now() / 1000) + expiration_ttl : expiration;
      db.kv.set(key, { value: base64 ? Buffer.from(value, 'base64') : value, ...(metadata === undefined ? {} : { metadata }), ...(expires ? { expiration: expires } : {}) });
    }
    return done(ok({ successful_key_count: body.length, unsuccessful_keys: [] }));
  }
  if ((m = is(`GET ${N}/values/(.+)`)) && Buffer.isBuffer(db.kv.get(decodeURIComponent(m[3]))?.value)) return done(bytes(db.kv.get(decodeURIComponent(m[3])).value));

  /* ---------- Many DNS records ---------- */
  // Deletes come first, then patches. If one of them fails, nothing is changed.
  if ((m = is(`POST ${Z}/dns_records/batch`)) && !body.posts?.length && !body.puts?.length) {
    const plan = db.zones.find((z) => z.id === m[1]).plan.name, all = [...(body.deletes ?? []), ...(body.patches ?? [])];
    if (all.length > (plan.startsWith('Free') ? 200 : 3500)) return done(fail(400, 81045, 'The batch has more records than your plan allows.'));
    const locked = new Set(db.workerDomains?.map((d) => d.hostname));
    for (const { id } of all) {
      const record = db.records.find((r) => r.id === id);
      if (!record) return done(fail(404, 81044, 'Record does not exist.'));
      if (locked.has(record.name)) return done(fail(400, 1043, 'This record is read only.'));
    }
    const gone = new Set((body.deletes ?? []).map((d) => d.id));
    db.records = db.records.filter((r) => !gone.has(r.id));
    for (const { id, ...patch } of body.patches ?? []) {
      const record = db.records.find((r) => r.id === id);
      Object.assign(record, patch, { modified_on: new Date().toISOString() });
      if (patch.data) record.content = Object.values(record.data).join(' ');
      if (record.proxied) record.ttl = 1;
    }
    return done(ok({ deletes: body.deletes ?? [], patches: body.patches ?? [], puts: [], posts: [] }));
  }
  return false;
}
