// R2, KV, D1 and Pages. Names and numbers are made up.
import { etagOf, list, store, storedAs } from '../s3.mjs';

const DAY = 86_400_000;

function setup(db, daysAgo, hex) {
  if (db.storage) return db.storage;
  const rules = [
    { id: 'Default Multipart Abort Rule', enabled: true, conditions: { prefix: '' }, abortMultipartUploadsTransition: { condition: { type: 'Age', maxAge: 604_800 } } },
    { id: 'Old logs', enabled: true, conditions: { prefix: 'logs/' }, deleteObjectsTransition: { condition: { type: 'Age', maxAge: 2_592_000 } }, storageClassTransitions: [{ condition: { type: 'Age', maxAge: 604_800 }, storageClass: 'InfrequentAccess' }] },
  ];
  const [docs, landing] = db.projects;
  const config = (vars) => ({ env_vars: vars, fail_open: true, always_use_latest_compatibility_date: false, compatibility_date: '2026-09-01', compatibility_flags: ['nodejs_compat'], build_image_major_version: 3, usage_model: 'standard', kv_namespaces: { SESSIONS: { namespace_id: hex(710) } }, d1_databases: { DB: { id: db.databases[0].uuid } } });
  Object.assign(docs, {
    production_branch: 'main', framework: 'astro', domains: ['acme-docs.pages.dev', 'docs.example.com'],
    build_config: { build_command: 'npm run build', destination_dir: 'dist', root_dir: '', build_caching: true, web_analytics_tag: 'tag-1', web_analytics_token: 'token-1' },
    deployment_configs: { production: { ...config({ NODE_VERSION: { type: 'plain_text', value: '22' }, SITE_URL: { type: 'plain_text', value: 'https://docs.example.com' }, SEARCH_KEY: { type: 'secret_text', value: '' } }), wrangler_config_hash: 'hash-1' }, preview: config({ NODE_VERSION: { type: 'plain_text', value: '22' } }) },
    source: { type: 'github', config: { owner: 'acme', repo_name: 'docs', production_branch: 'main', preview_deployment_setting: 'all', production_deployments_enabled: true, deployments_enabled: true, pr_comments_enabled: true } },
  });
  Object.assign(landing, { production_branch: 'main', build_config: null, deployment_configs: { production: config({}), preview: config({}) }, source: null });
  db.deployments[1].aliases = ['https://new-nav.acme-docs.pages.dev'];
  db.objects.set('images/team/readme.txt', 'Team photos, June');
  return (db.storage = {
    lifecycle: rules, lock: [], cors: null, jobs: [],
    custom: [{ domain: 'media.example.com', enabled: true, minTLS: '1.2', ciphers: ['ECDHE-RSA-AES128-GCM-SHA256'], zoneId: db.zones[0].id, zoneName: 'example.com', status: { ownership: 'active', ssl: 'active' } }],
    domains: [
      { id: 'x', name: 'docs.example.com', status: 'active', created_on: daysAgo(90), validation_data: { method: 'http', status: 'active' }, verification_data: { status: 'active' } },
      { id: 'y', name: 'help.example.org', status: 'pending', created_on: daysAgo(1), validation_data: { method: 'txt', status: 'pending', txt_name: '_acme-challenge.help.example.org', txt_value: 'mock-value' }, verification_data: { status: 'pending', error_message: 'CNAME record not set' } },
    ],
    bookmark: '00000085-0000024c-00004c6d-8e61117bf38d7adb71b934ebbf891683',
  });
}

const COLUMNS = {
  customers: [['id', 'INTEGER', 0, null, 1], ['email', 'TEXT', 1, null, 0], ['city', 'TEXT', 0, null, 0], ['notes', 'TEXT', 0, null, 0]],
  orders: [['id', 'INTEGER', 0, null, 1], ['customer_id', 'INTEGER', 1, null, 0], ['total_cents', 'INTEGER', 1, '0', 0], ['paid_at', 'TEXT', 0, null, 0]],
};

export default async function ({ is, A, Z, path, q, body, raw, headers, method, db, ok, fail, paged, res, hex, daysAgo }) {
  const s = setup(db, daysAgo, hex);
  const main = db.accounts[0].id;
  let m;

  /* ---------- R2 ---------- */
  const B = `${A}/r2/buckets/([\\w-]+)`;
  const juris = headers['cf-r2-jurisdiction'] ?? 'default';
  if ((m = is(`GET ${A}/r2/metrics`))) {
    const part = (payloadSize, objects) => ({ published: { payloadSize, metadataSize: objects * 40, objects }, uploaded: { payloadSize: 0, metadataSize: 0, objects: 0 } });
    return ok(m[1] === main ? { standard: part(41_800_000_000, 128_400), infrequentAccess: part(212_000_000_000, 6200) } : { standard: part(0, 0), infrequentAccess: part(0, 0) }), true;
  }
  if ((m = is(`GET ${A}/r2/buckets`))) return ok({ buckets: m[1] === main ? db.buckets.filter((b) => (b.jurisdiction ?? 'default') === juris) : [] }, { per_page: 1000 }), true;
  if (is(`POST ${A}/r2/buckets`)) {
    if (db.buckets.some((b) => b.name === body.name)) return fail(409, 10073, 'The bucket you tried to create already exists, and you own it.'), true;
    const bucket = { name: body.name, creation_date: daysAgo(0), location: body.locationHint ?? 'apac', storage_class: body.storageClass, jurisdiction: juris };
    db.buckets.push(bucket);
    return ok(bucket), true;
  }
  if ((m = is(`GET ${B}`))) { const b = db.buckets.find((x) => x.name === m[2]); return b ? ok(b) : fail(404, 10006, 'The specified bucket does not exist.'), true; }
  if ((m = is(`DELETE ${B}`))) {
    if (db.objects.size) return fail(409, 10008, 'The bucket you tried to delete is not empty'), true;
    db.buckets = db.buckets.filter((b) => b.name !== m[2]);
    return ok({}), true;
  }
  if (is(`GET ${B}/objects`)) {
    const { keys, folders } = list(db.objects, q.get('prefix') ?? '', q.has('delimiter')), at = Number(q.get('cursor') ?? 0), end = at + Number(q.get('per_page') ?? 20);
    const describe = (key) => {
      const contentEncoding = db.s3.encodings.get(key);
      return { key, size: Buffer.byteLength(db.objects.get(key)), last_modified: daysAgo(5), etag: etagOf(db.objects.get(key)), http_metadata: { contentType: key.endsWith('.svg') ? 'image/svg+xml' : 'application/octet-stream', ...(contentEncoding && { contentEncoding }) }, storage_class: 'Standard' };
    };
    return ok(keys.slice(at, end).map(describe), { delimited: at ? [] : folders, is_truncated: end < keys.length, cursor: end < keys.length ? String(end) : '', per_page: end - at }), true;
  }
  if ((m = is(`(GET|PUT|DELETE) ${B}/objects/([^/]+)`))) {
    const key = decodeURIComponent(m[4]), name = storedAs(db.objects, key);
    if (m[1] === 'PUT') { store(db.objects, key, raw); return ok({ key, size: String(raw.length), etag: etagOf(raw) }), true; }
    if (!db.objects.has(name)) return fail(404, 10007, 'The specified key does not exist.'), true;
    if (m[1] === 'DELETE') { db.objects.delete(name); return ok({ key }), true; }
    const encoding = db.s3.encodings.get(name);
    res.writeHead(200, { 'content-type': 'application/octet-stream', ...(encoding && { 'content-encoding': encoding }) });
    res.end(db.objects.get(name));
    return true;
  }
  if (is(`DELETE ${B}/objects`)) {
    const missing = body.filter((k) => !db.objects.delete(storedAs(db.objects, k)));
    if (!missing.length) return ok(body.map((key) => ({ key }))), true;
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ success: false, errors: missing.map(() => ({ code: 10007, message: 'The specified key does not exist.' })), messages: [], result: null }));
    return true;
  }
  if (is(`GET ${B}/jobs`)) {
    // A job ends after it has been looked at twice.
    for (const j of s.jobs) if (j.status === 'RUNNING' && ++j.seen > 2) {
      for (const k of [...db.objects.keys()]) if (k.normalize().startsWith(j.prefixDelete.prefix.normalize())) { db.objects.delete(k); j.prefixDelete.deletedObjects++; }
      j.status = 'COMPLETED';
    }
    return ok({ jobs: s.jobs.map(({ seen: _s, ...j }) => j) }), true;
  }
  if (is(`POST ${B}/jobs`)) {
    if (body.prefix && !body.prefix.endsWith('/')) return fail(400, 10030, 'prefix must end in /'), true;
    const job = { id: `job-${s.jobs.length + 1}`, jobType: body.jobType, status: 'RUNNING', startTime: daysAgo(0), prefixDelete: { prefix: body.prefix, deletedObjects: 0 }, seen: 0 };
    s.jobs.push(job);
    return ok(job), true;
  }
  if (is(`GET ${B}/domains/custom`)) return ok({ domains: s.custom }), true;
  if (is(`POST ${B}/domains/custom`)) { s.custom.push({ ...body, zoneName: db.zones.find((z) => z.id === body.zoneId).name, status: { ownership: 'pending', ssl: 'initializing' } }); return ok(body), true; }
  if ((m = is(`(PUT|DELETE) ${B}/domains/custom/([\\w.-]+)`))) {
    if (m[1] === 'DELETE') s.custom = s.custom.filter((d) => d.domain !== m[4]);
    else Object.assign(s.custom.find((d) => d.domain === m[4]), body);
    return ok({ domain: m[4] }), true;
  }
  if ((m = is(`GET ${B}/(lifecycle|lock)`))) return ok({ rules: s[m[3]] }), true;
  if ((m = is(`PUT ${B}/(lifecycle|lock)`))) { s[m[3]] = body.rules; return ok({}), true; }
  if (is(`GET ${B}/cors`)) return s.cors ? ok({ rules: s.cors }) : fail(404, 10059, 'The CORS configuration does not exist.'), true;
  if (is(`PUT ${B}/cors`)) { s.cors = body.rules; return ok({}), true; }
  if (is(`DELETE ${B}/cors`)) { s.cors = null; return ok({}), true; }
  if (is(`GET ${A}/event_notifications/r2/media/configuration`)) return ok({ bucketName: 'media', queues: [{ queueId: hex(720), queueName: 'emails', rules: [{ ruleId: 'r1', actions: ['PutObject', 'CompleteMultipartUpload', 'CopyObject'], prefix: 'images/', suffix: '.jpg', createdAt: daysAgo(12) }] }] }), true;
  if (is(`GET ${A}/event_notifications/r2/([\\w-]+)/configuration`)) return fail(404, 11015, 'No event notification configuration found'), true;

  /* ---------- KV ---------- */
  const N = `${A}/storage/kv/namespaces`;
  if (is(`POST ${N}`)) {
    if (db.namespaces.some((n) => n.title === body.title)) return fail(400, 10014, 'a namespace with this account ID and title already exists'), true;
    const n = { id: hex(`namespace ${body.title}`), supports_url_encoding: true, ...body };
    db.namespaces.push(n);
    return ok(n), true;
  }
  if ((m = is(`PUT ${N}/(\\w+)`))) { const n = db.namespaces.find((x) => x.id === m[2]); n.title = body.title; return ok(n), true; }
  if ((m = is(`DELETE ${N}/(\\w+)`))) { db.namespaces = db.namespaces.filter((x) => x.id !== m[2]); return ok(null), true; }
  if (is(`PUT ${N}/(\\w+)/bulk`)) {
    for (const { key, value, metadata, expiration, expiration_ttl } of body) {
      const expires = expiration_ttl ? Math.floor(Date.now() / 1000) + expiration_ttl : expiration;
      db.kv.set(key, { value, ...(metadata === undefined ? {} : { metadata }), ...(expires ? { expiration: expires } : {}) });
    }
    return ok({ successful_key_count: body.length, unsuccessful_keys: [] }), true;
  }
  if (is(`POST ${N}/(\\w+)/bulk/delete`)) { for (const k of body) db.kv.delete(k); return ok({ successful_key_count: body.length, unsuccessful_keys: [] }), true; }

  /* ---------- D1 ---------- */
  const D = `${A}/d1/database`;
  if ((m = is(`POST ${D}`))) {
    const d = { uuid: `${hex(body.name).slice(0, 8)}-2222-4333-8444-555555555555`, name: body.name, created_at: daysAgo(0), file_size: 12_288, num_tables: 0, version: 'production', jurisdiction: body.jurisdiction ?? null };
    db.databases.push(d);
    return ok(d), true;
  }
  if ((m = is(`(GET|PATCH|DELETE) ${D}/([\\w-]+)`))) {
    const d = db.databases.find((x) => x.uuid === m[3]);
    if (!d) return fail(404, 7404, 'The database could not be found'), true;
    if (m[1] === 'PATCH') Object.assign(d, body);
    if (m[1] === 'DELETE') { db.databases = db.databases.filter((x) => x !== d); s.deleted = d; return ok(null), true; }
    return ok({ running_in_region: 'APAC', read_replication: { mode: 'disabled' }, ...d }), true;
  }
  if (is(`POST ${D}/([\\w-]+)/undelete`)) { db.databases.push(s.deleted); return ok(s.deleted), true; }
  if (is(`GET ${D}/([\\w-]+)/time_travel/bookmark`)) {
    const t = q.get('timestamp');
    if (t && Date.parse(t) < Date.now() - 30 * DAY) return fail(400, 7500, 'The timestamp is outside of the retention period'), true;
    return ok({ bookmark: t ? '00000080-ffffffff-00004c60-390376cb1c4dd679b74a19d19f5ca5be' : s.bookmark }), true;
  }
  if (is(`POST ${D}/([\\w-]+)/time_travel/restore`)) {
    const previous = s.bookmark;
    s.bookmark = q.get('bookmark') ?? 'from-timestamp';
    return ok({ bookmark: s.bookmark, previous_bookmark: previous, message: 'Database restored successfully' }), true;
  }
  if (is(`POST ${D}/([\\w-]+)/raw`)) {
    const meta = { duration: 0.42, rows_read: 3, rows_written: 0, changes: 0 };
    const answer = (columns, rows) => ({ success: true, results: { columns, rows }, meta });
    const [, table] = body.sql.match(/^PRAGMA table_xinfo\("(\w+)"\)/) ?? [];
    if (table) {
      const columns = COLUMNS[table] ?? [];
      const sql = `CREATE TABLE ${table} (\n${columns.map(([n, t, r, d, k]) => `  ${n} ${t}${k ? ' PRIMARY KEY' : ''}${r ? ' NOT NULL' : ''}${d ? ` DEFAULT ${d}` : ''}`).join(',\n')}\n)`;
      return ok([
        answer(['cid', 'name', 'type', 'notnull', 'dflt_value', 'pk', 'hidden'], columns.map(([n, t, r, d, k], i) => [i, n, t, r, d, k, 0])),
        answer(['seq', 'name', 'unique', 'origin', 'partial'], table === 'orders' ? [[0, 'orders_by_customer', 0, 'c', 0]] : [[0, 'sqlite_autoindex_customers_1', 1, 'u', 0]]),
        answer(['id', 'seq', 'table', 'from', 'to', 'on_update', 'on_delete', 'match'], table === 'orders' ? [[0, 0, 'customers', 'customer_id', 'id', 'NO ACTION', 'CASCADE', 'NONE']] : []),
        answer(['type', 'name', 'sql'], [['table', table, sql], ...(table === 'orders' ? [['index', 'orders_by_customer', 'CREATE INDEX orders_by_customer ON orders (customer_id)']] : [])]),
      ]), true;
    }
    if (/^SELECT \* FROM "orders"/.test(body.sql)) {
      const [, limit, offset = 0] = body.sql.match(/LIMIT (\d+)(?: OFFSET (\d+))?/).map(Number);
      const rows = Array.from({ length: 130 }, (_, i) => [i + 1, (i % 3) + 1, 1250 + ((i * 731) % 9000), i % 4 ? daysAgo(i / 3) : null]);
      return ok([answer(COLUMNS.orders.map(([n]) => n), rows.slice(offset || 0, (offset || 0) + limit))]), true;
    }
  }

  /* ---------- Pages ---------- */
  const P = `${A}/pages/projects`;
  const DEP = `${P}/([\\w-]+)/deployments`;
  if (is(`POST ${P}`)) {
    if (db.projects.some((p) => p.name === body.name)) return fail(409, 8000002, 'A project with this name already exists. Choose a different project name.'), true;
    const p = { id: hex(`project ${body.name}`), subdomain: `${body.name}.pages.dev`, domains: [`${body.name}.pages.dev`], created_on: daysAgo(0), latest_deployment: null, canonical_deployment: null, build_config: null, deployment_configs: { production: { env_vars: {} }, preview: { env_vars: {} } }, source: null, ...body };
    db.projects.push(p);
    return ok(p), true;
  }
  if ((m = is(`GET ${DEP}`))) {
    const env = q.get('env');
    return paged(m[2] === 'acme-docs' ? db.deployments.filter((d) => !env || d.environment === env) : []), true;
  }
  if ((m = is(`POST ${DEP}`))) {
    const d = { ...db.deployments[0], id: 'new-0000-4000-8000-000000000001', short_id: 'new', created_on: daysAgo(0), latest_stage: { name: 'build', status: 'active' } };
    db.deployments.unshift(d);
    return ok(d), true;
  }
  if ((m = is(`DELETE ${DEP}/([\\w-]+)`))) {
    const d = db.deployments.find((x) => x.id === m[3]);
    if (d.aliases?.length && q.get('force') !== 'true') return fail(400, 8000035, 'Cannot delete an aliased deployment without `force`.'), true;
    db.deployments = db.deployments.filter((x) => x !== d);
    return ok(null), true;
  }
  if (is(`GET ${P}/([\\w-]+)/domains`)) return paged(is(`GET ${P}/acme-docs/domains`) ? s.domains : []), true;
  if (is(`POST ${P}/([\\w-]+)/domains`)) {
    const d = { id: hex(body.name), name: body.name, status: 'initializing', created_on: daysAgo(0), validation_data: { method: 'http', status: 'initializing' }, verification_data: { status: 'pending' } };
    s.domains.push(d);
    return ok(d), true;
  }
  if ((m = is(`(PATCH|DELETE) ${P}/([\\w-]+)/domains/([\\w.-]+)`))) {
    if (m[1] === 'DELETE') s.domains = s.domains.filter((d) => d.name !== m[4]);
    else Object.assign(s.domains.find((d) => d.name === m[4]), { status: 'active', validation_data: { status: 'active' }, verification_data: { status: 'active' } });
    return ok(s.domains.find((d) => d.name === m[4]) ?? null), true;
  }
  if (is(`POST ${P}/([\\w-]+)/purge_build_cache`)) return ok(null), true;
  if ((m = is(`(PATCH|DELETE) ${P}/([\\w-]+)`))) {
    const p = db.projects.find((x) => x.name === m[3]);
    if (m[1] === 'DELETE') { db.projects = db.projects.filter((x) => x !== p); return ok(null), true; }
    // Merges like Cloudflare: null removes a variable, and secrets are never returned.
    for (const [env, c] of Object.entries(body.deployment_configs ?? {})) {
      const { env_vars, ...rest } = c, into = p.deployment_configs[env];
      for (const [key, v] of Object.entries(rest)) into[key] = v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries({ ...into[key], ...v }).filter(([, b]) => b !== null)) : v;
      for (const [name, v] of Object.entries(env_vars ?? {})) if (v === null) delete into.env_vars[name]; else into.env_vars[name] = v.type === 'secret_text' ? { type: v.type, value: '' } : v;
    }
    const { deployment_configs: _d, ...rest } = body;
    Object.assign(p, rest);
    return ok(p), true;
  }
  return false;
}

export function graphql(query, variables, db) {
  const wave = (i, base) => Math.round(base * (1 + i * 0.012 + 0.05 * Math.sin(i / 2)));
  if (query.includes('query BucketStorage')) {
    if (variables.account !== db.accounts[0].id) return { viewer: { accounts: [{ rows: [] }] } };
    const names = variables.bucket ? [variables.bucket] : db.buckets.map((b) => b.name);
    const days = Math.round((Date.parse(variables.until) - Date.parse(variables.since)) / DAY);
    const sizes = { media: [38_400_000_000, 121_800], backups: [212_000_000_000, 6200] };
    return { viewer: { accounts: [{ rows: names.filter((n) => sizes[n]).flatMap((bucketName) => Array.from({ length: days }, (_, i) => ({ max: { payloadSize: wave(-i, sizes[bucketName][0]), metadataSize: 4_100_000, objectCount: wave(-i, sizes[bucketName][1]), uploadCount: 2 }, dimensions: { bucketName, datetime: new Date(Date.now() - i * DAY).toISOString() } }))) }] } };
  }
  if (query.includes('query BucketRequests')) {
    const types = { GetObject: 1_840_000, HeadObject: 212_000, ListObjects: 46_300, PutObject: 18_900, DeleteObject: 2100, CompleteMultipartUpload: 340 };
    return { viewer: { accounts: [{ rows: variables.account === db.accounts[0].id && variables.bucket !== 'backups' ? Object.entries(types).map(([actionType, requests]) => ({ sum: { requests }, dimensions: { actionType } })) : [] }] } };
  }
  return undefined;
}
