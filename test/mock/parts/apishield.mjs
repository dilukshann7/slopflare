// API Shield: endpoints, labels, discovery, schemas, session identifiers and tokens. The first domain has all of it, the others have nothing and no add-on.
import { ago, empty, start, uuid } from '../api-shield.mjs';

const stateOf = (db, zone) => ((db.shield ??= {})[zone] ??= zone === db.zones[0].id ? start() : empty());
const METHODS = ['GET', 'POST', 'HEAD', 'OPTIONS', 'PUT', 'DELETE', 'CONNECT', 'PATCH', 'TRACE'];
const ANSWERS = ['none', 'log', 'block'];
/** Cloudflare counts the variables of a path from left to right. */
const plain = (path) => { let n = 0; return path.replace(/\{[^}]+\}/g, () => `{var${++n}}`); };
const same = (a, b) => a.method === b.method && a.host === b.host && plain(a.endpoint) === plain(b.endpoint);
const wrong = (o) => !METHODS.includes(o.method) || typeof o.host !== 'string' || !/^\/\S*$/.test(o.endpoint ?? '') || Object.keys(o).some((k) => !['method', 'host', 'endpoint'].includes(k));
/** What this server finds in a schema, instead of reading it. */
const inSchema = (schema) => [...schema.source.matchAll(/^ {2}(\/\S+):\n((?: {4}.*\n)*)|"(\/[^"]+)": \{\n?([^]*?)\n {4}\}/gm)].flatMap(([, yaml, below, json, inner]) => [...(below ?? inner).matchAll(/^\s+"?(get|post|put|patch|delete)"?:/gm)].map(([, verb]) => ({ method: verb.toUpperCase(), host: 'api.example.com', endpoint: plain(yaml ?? json) })));
/** A secret is never shown again. */
const shown = (config) => ({ ...config, credentials: { keys: config.credentials.keys.map(({ k, ...key }) => key) } });

export default async function ({ is, Z, q, body, method, db, ok, fail, paged }) {
  if (db.down || (db.readOnly && method !== 'GET')) return false;
  let m = is(`\\w+ ${Z}/(?:api_gateway|schema_validation|token_validation)/.*`);
  if (!m) return false;
  const s = stateOf(db, m[1]);
  const G = `${Z}/api_gateway`, S = `${Z}/schema_validation`, T = `${Z}/token_validation`;
  const done = () => true;
  const invalid = (text) => done(fail(400, 10400, text));
  // The answer of the real API for this is not documented.
  if (s.noAddOn && (is(`\\w+ ${G}/(?:discovery/operations|configuration)`) || is(`\\w+ ${T}/.*`))) return done(fail(403, 10403, 'This zone is not entitled to use this feature.'));
  const per = q.get('per_page');
  if (per && (Number(per) < 5 || Number(per) > 50)) return invalid('per_page has to be between 5 and 50');

  if (is(`GET ${G}/operations`)) return done(paged([...s.operations].sort((a, b) => (a.endpoint < b.endpoint ? -1 : 1))));
  if (is(`POST ${G}/operations`)) {
    if (!Array.isArray(body) || !body.length || body.some(wrong)) return invalid('invalid operation');
    return done(ok(body.map((o) => {
      const old = s.operations.find((x) => same(x, o));
      if (old) return old;
      const made = { operation_id: uuid(`${o.method} ${o.host}${o.endpoint} ${s.operations.length}`), ...o, endpoint: plain(o.endpoint), last_updated: ago(0), features: {} };
      s.operations.push(made);
      const found = s.found.find((f) => same(f, o));
      if (found) found.state = 'saved';
      return made;
    })));
  }
  if (is(`DELETE ${G}/operations`)) { const ids = body.map((o) => o.operation_id); s.operations = s.operations.filter((o) => !ids.includes(o.operation_id)); for (const id of ids) delete s.own[id]; return done(ok({})); }
  if (is(`(POST|DELETE) ${G}/operations/labels`)) {
    const ids = body.selector.include.operation_ids, names = [...(body.user?.labels ?? []), ...(body.managed?.labels ?? [])];
    if (!ids.length || !names.length || names.some((n) => !s.labels.some((l) => l.name === n))) return invalid('unknown label');
    for (const id of ids) {
      const old = s.labelled[id] ?? [];
      s.labelled[id] = method === 'POST' ? [...new Set([...old, ...names])] : old.filter((n) => !names.includes(n));
      for (const n of names) s.labels.find((l) => l.name === n).mapped_resources.operations += Math.sign(s.labelled[id].length - old.length);
    }
    return done(ok(s.operations.filter((o) => ids.includes(o.operation_id)).map((o) => ({ ...o, labels: s.labelled[o.operation_id].map((name) => ({ name })) }))));
  }
  if ((m = is(`GET ${G}/operations/([\\w-]{36})`))) {
    const o = s.operations.find((x) => x.operation_id === m[2]);
    if (!o) return done(fail(404, 10404, 'operation not found'));
    const busy = s.traffic.find((t) => t.dimensions.webAssetsOperationId === m[2]);
    return done(ok({
      ...o, features: busy ? { thresholds: { auth_id_tokens: 210, data_points: 40, last_updated: ago(1), p50: 4, p90: 19, p99: 41, period_seconds: 600, requests: busy.count, suggested_threshold: 62 } } : {},
      ...(q.get('with_schemas') === 'true' && { schemas: { uploaded: o.features.schema_info ? { parameters: [{ name: 'page', in: 'query', schema: { type: 'integer', minimum: 1 } }] } : null, learned: busy ? { parameters: [{ name: 'page', in: 'query', schema: { type: 'integer' } }, { name: 'sort', in: 'query', schema: { type: 'string', enum: ['newest', 'oldest'] } }] } : null } }),
    }));
  }

  if (is(`GET ${G}/labels`)) return done(paged(s.labels));
  if (is(`POST ${G}/labels/user`)) {
    if (!Array.isArray(body) || body.some((l) => !l.name)) return invalid('a list of labels is needed');
    if (body.some((l) => s.labels.some((x) => x.name === l.name))) return done(fail(409, 10409, 'label already exists'));
    const made = body.map((l) => ({ description: '', metadata: {}, ...l, source: 'user', created_at: ago(0), last_updated: ago(0), mapped_resources: { operations: 0 } }));
    s.labels.unshift(...made);
    return done(ok(made));
  }
  if ((m = is(`(PATCH|DELETE) ${G}/labels/user/([^/]+)`))) {
    const at = s.labels.findIndex((l) => l.name === decodeURIComponent(m[3]) && l.source === 'user');
    if (at < 0) return done(fail(404, 10404, 'label not found'));
    return done(ok(method === 'DELETE' ? s.labels.splice(at, 1)[0] : Object.assign(s.labels[at], body, { last_updated: ago(0) })));
  }

  if (is(`GET ${G}/discovery/operations`)) return done(paged(s.found.filter((f) => !q.get('state') || f.state === q.get('state')).sort((a, b) => b.features.traffic_stats.requests - a.features.traffic_stats.requests)));
  if (is(`PATCH ${G}/discovery/operations`)) {
    for (const [id, { state }] of Object.entries(body)) { if (!['review', 'ignored'].includes(state)) return invalid('invalid state'); s.found.find((f) => f.id === id).state = state; }
    return done(ok(body));
  }
  if (is(`GET ${G}/configuration`)) return done(ok({ auth_id_characteristics: s.sessions }));
  if (is(`PUT ${G}/configuration`)) { if (body.auth_id_characteristics.length > 10) return invalid('too many characteristics'); s.sessions = body.auth_id_characteristics; return done(ok(body)); }

  if (is(`GET ${S}/settings`)) return done(ok(s.checks));
  if (is(`PATCH ${S}/settings`)) { if (body.validation_default_mitigation_action && !ANSWERS.includes(body.validation_default_mitigation_action)) return invalid('invalid action'); return done(ok(Object.assign(s.checks, body))); }
  if (is(`GET ${S}/settings/operations`)) return done(paged(Object.entries(s.own).map(([operation_id, mitigation_action]) => ({ operation_id, mitigation_action }))));
  if (is(`PATCH ${S}/settings/operations`)) {
    for (const [id, { mitigation_action: to }] of Object.entries(body)) { if (to === null) delete s.own[id]; else if (ANSWERS.includes(to)) s.own[id] = to; else return invalid('invalid action'); }
    return done(ok(body));
  }
  if (is(`GET ${S}/schemas`)) return done(paged(s.schemas.map(({ source, ...x }) => (q.get('omit_source') === 'true' ? x : { ...x, source }))));
  if (is(`POST ${S}/schemas`)) {
    if (body.kind !== 'openapi_v3' || !body.name || !body.source || typeof body.validation_enabled !== 'boolean') return invalid('kind, name, source and validation_enabled are needed');
    const made = { schema_id: uuid(`schema ${s.schemas.length + 5}`), ...body, created_at: ago(0) };
    s.schemas.unshift(made);
    return done(ok(made));
  }
  if ((m = is(`GET ${S}/schemas/([\\w-]{36})/operations`))) {
    const schema = s.schemas.find((x) => x.schema_id === m[2]);
    const all = inSchema(schema).map((o) => s.operations.find((x) => same(x, o)) ?? o);
    return done(paged(all.filter((o) => (q.get('operation_status') === 'new' ? !o.operation_id : q.get('operation_status') === 'existing' ? !!o.operation_id : true))));
  }
  if ((m = is(`(GET|PATCH|DELETE) ${S}/schemas/([\\w-]{36})`))) {
    const at = s.schemas.findIndex((x) => x.schema_id === m[3]);
    if (at < 0) return done(fail(404, 10404, 'schema not found'));
    return done(ok(method === 'DELETE' ? s.schemas.splice(at, 1)[0] : method === 'PATCH' ? Object.assign(s.schemas[at], body) : s.schemas[at]));
  }

  if (is(`GET ${T}/config`)) return done(paged(s.configs.map(shown)));
  if (is(`POST ${T}/config`)) {
    if (body.token_type !== 'JWT' || !body.credentials?.keys?.length || !body.token_sources?.length || body.description === undefined) return invalid('incomplete configuration');
    const made = { id: uuid(`config ${s.configs.length + 5}`), ...body, created_at: ago(0), last_updated: ago(0) };
    s.configs.push(made);
    return done(ok(shown(made)));
  }
  if ((m = is(`(PATCH|DELETE) ${T}/config/([\\w-]{36})(/credentials)?`))) {
    const at = s.configs.findIndex((c) => c.id === m[3]), now = s.configs[at];
    if (at < 0) return done(fail(404, 10404, 'configuration not found'));
    if (method === 'DELETE') return done(ok(shown(s.configs.splice(at, 1)[0])));
    if (m[4]) {
      const keys = body.keys.map((k) => ({ ...now.credentials.keys.find((x) => x.kid === k.kid && x.alg === k.alg), ...k }));
      now.credentials.keys = keys;
    } else Object.assign(now, body);
    now.last_updated = ago(0);
    return done(ok(shown(now)));
  }
  if (is(`GET ${T}/rules`)) return done(paged(s.rules));
  if (is(`POST ${T}/rules`)) { const made = { id: uuid(`rule ${s.rules.length + 5}`), ...body, created_at: ago(0), last_updated: ago(0) }; s.rules.push(made); return done(ok(made)); }
  if ((m = is(`(PATCH|DELETE) ${T}/rules/([\\w-]{36})`))) {
    const at = s.rules.findIndex((r) => r.id === m[3]);
    if (at < 0) return done(fail(404, 10404, 'rule not found'));
    return done(ok(method === 'DELETE' ? s.rules.splice(at, 1)[0] : Object.assign(s.rules[at], body, { last_updated: ago(0) })));
  }
  return false;
}

export function graphql(query, { zone }, db) {
  if (!query.includes('EndpointTraffic')) return undefined;
  return { viewer: { zones: [{ groups: stateOf(db, zone).traffic }] } };
}
