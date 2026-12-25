// Made-up data for API Shield. Used by seeds.mjs and parts/apishield.mjs.
import { createHash } from 'node:crypto';

export const uuid = (seed) => createHash('md5').update(`shield ${seed}`).digest('hex').replace(/^(.{8})(.{4}).(.{3}).(.{3})(.{12}).*$/, '$1-$2-4$3-8$4-$5');
export const ago = (days) => new Date(Date.now() - days * 86_400_000).toISOString();

const API = 'api.example.com';
/** method, host, path, days since the last change, requests of a day, labels of Cloudflare, described by the schema in use */
const SAVED = [
  ['GET', API, '/v2/orders', 40, 48_210, [], true],
  ['POST', API, '/v2/orders', 40, 6120, ['cf-purchase'], true],
  ['GET', API, '/v2/orders/{var1}', 40, 30_944, ['cf-risk-bola-enumeration'], true],
  ['DELETE', API, '/v2/orders/{var1}', 12, 88, [], true],
  ['POST', API, '/v2/login', 40, 9405, ['cf-log-in', 'cf-risk-errors-anomaly'], true],
  ['POST', API, '/v2/password-reset', 38, 412, ['cf-password-reset'], true],
  ['GET', API, '/v2/customers/{var1}/addresses', 9, 5210, ['cf-risk-missing-auth', 'cf-risk-sensitive', 'cf-api-endpoint'], false],
  ['PATCH', API, '/v2/customers/{var1}', 9, 640, [], false],
  ['PUT', API, '/v2/customers/{var1}/preferences/notifications/channels/{var2}/quiet-hours/by-weekday', 3, 12, [], false],
  ['GET', API, '/v1/orders', 200, undefined, ['cf-risk-zombie'], false],
  ['GET', '{hostVar1}.partner-with-a-long-name.example.com', '/feed/{var1}.json', 60, 1804, ['cf-rss-feed'], false],
  ['POST', 'example.com', '/api/contact', 6, 57, [], false],
];
export const SCHEMAS = [
  {
    schema_id: uuid('schema 1'), name: 'shop-api-v2.yaml', kind: 'openapi_v3', validation_enabled: true, created_at: ago(40),
    source: `openapi: 3.0.3\ninfo:\n  title: Shop API\n  version: "2.4"\nservers:\n  - url: https://${API}\npaths:\n  /v2/orders:\n    get:\n      parameters:\n        - { name: page, in: query, schema: { type: integer, minimum: 1 } }\n      responses:\n        "200": { description: A page of orders }\n    post:\n      requestBody:\n        required: true\n        content:\n          application/json:\n            schema: { $ref: "#/components/schemas/NewOrder" }\n      responses:\n        "201": { description: The new order }\ncomponents:\n  schemas:\n    NewOrder:\n      type: object\n      required: [items]\n      properties:\n        items: { type: array, minItems: 1, items: { type: string } }\n`,
  },
  {
    schema_id: uuid('schema 2'), name: 'customers-draft.json', kind: 'openapi_v3', validation_enabled: false, created_at: ago(2),
    source: JSON.stringify({ openapi: '3.0.0', info: { title: 'Customers', version: 'draft' }, servers: [{ url: `https://${API}` }], paths: { '/v2/customers/{id}': { patch: {}, delete: {} }, '/v2/customers': { get: {}, post: {} } } }, null, 2),
  },
];
const label = (name, source, description, operations, days = 90) => ({ name, source, description, metadata: {}, created_at: ago(days), last_updated: ago(days / 3), mapped_resources: { operations } });
export const LABELS = [
  label('payments', 'user', 'Everything that the payment team looks after', 3), label('mobile-app', 'user', 'Used by the apps for phones', 5, 30), label('to-be-switched-off-after-the-move-to-version-three', 'user', '', 0, 4),
  label('cf-log-in', 'managed', 'Endpoints that accept user credentials', 1), label('cf-purchase', 'managed', 'Endpoints that are the final step of a purchase', 1),
  label('cf-api-endpoint', 'managed', 'Endpoints that serve machine-readable data', 1), label('cf-risk-missing-auth', 'managed', 'Successful requests without a session identifier', 1),
];
export const CONFIGS = [
  {
    id: uuid('config 1'), title: 'Customer sign-in', description: 'Tokens of the web shop and the apps', token_type: 'JWT', created_at: ago(70), last_updated: ago(8), token_sources: ['http.request.headers["authorization"][0]', 'http.request.cookies["Session"][0]'],
    credentials: { keys: [{ kid: '2026-09', kty: 'RSA', alg: 'RS256', n: 'w'.repeat(342), e: 'AQAB' }, { kid: '2026-12', kty: 'EC', alg: 'ES256', crv: 'P-256', x: 'f83OJ3D2xF1Bg8vub9tLe1gHMzV76e8Tus9uPHvRVEU', y: 'x_FEzRu9m36HLN_tue659LNpXW6pCyStikYjKIWI5a0' }] },
  },
  // Cloudflare leaves out the secret of a key like this one.
  { id: uuid('config 2'), title: 'Warehouse scanners', description: '', token_type: 'JWT', created_at: ago(30), last_updated: ago(30), token_sources: ['http.request.headers["x-scanner-token"][0]'], credentials: { keys: [{ kid: 'scanner', kty: 'oct', alg: 'HS256' }] } },
];

const operation = ([method, host, endpoint, days, , , described]) => ({
  operation_id: uuid(`${method} ${host}${endpoint}`), method, host, endpoint, last_updated: ago(days),
  features: described ? { schema_info: { active_schema: { id: SCHEMAS[0].schema_id, name: SCHEMAS[0].name, created_at: SCHEMAS[0].created_at }, mitigation_action: null } } : {},
});
export const OPERATIONS = SAVED.map(operation);
const idOf = (n) => OPERATIONS[n].operation_id;
export const RULES = [
  { id: uuid('rule 1'), title: 'Signed-in customers only', description: 'Everything except sign-in', action: 'block', enabled: true, created_at: ago(60), last_updated: ago(8), expression: `(is_jwt_valid("${CONFIGS[0].id}") or is_jwt_valid("${CONFIGS[1].id}") or http.request.method eq "OPTIONS")`, selector: { include: [{ host: [API] }], exclude: [{ operation_ids: [idOf(4), idOf(5)] }] } },
  { id: uuid('rule 2'), title: 'Feeds of partners', description: '', action: 'log', enabled: false, created_at: ago(20), last_updated: ago(20), expression: `is_jwt_valid("${CONFIGS[0].id}") and http.host ne "old.example.com"`, selector: { include: [{ host: [OPERATIONS[10].host] }], exclude: null } },
];

const FOUND = [
  ['GET', API, '/v2/products/{var1}/reviews', ['ML', 'SessionIdentifier'], 2410, 'review'], ['POST', API, '/v2/cart', ['SessionIdentifier'], 902, 'review'], ['GET', API, '/v2/cart', ['SessionIdentifier'], 1755, 'review'],
  ['POST', 'example.com', '/graphql', ['ML'], 318, 'review'], ['GET', API, '/internal/health', ['ML'], 60, 'review'], ['GET', 'example.com', '/wp-json/wp/v2/posts', ['LabelDiscovery'], 14.5, 'review'], ['OPTIONS', API, '/v2/cart', ['ML'], 3, 'ignored'],
];
/** Everything that a domain with the add-on has. */
export const start = () => structuredClone({
  operations: OPERATIONS, labels: LABELS, schemas: SCHEMAS, configs: CONFIGS, rules: RULES,
  labelled: { [idOf(1)]: ['payments'], [idOf(4)]: ['mobile-app'] },
  traffic: SAVED.flatMap((s, i) => (s[4] ? [{ count: s[4], dimensions: { webAssetsOperationId: idOf(i), webAssetsLabelsManaged: s[5] } }] : [])),
  checks: { validation_default_mitigation_action: 'log', validation_override_mitigation_action: null }, own: { [idOf(1)]: 'block', [idOf(3)]: 'none' },
  found: FOUND.map(([method, host, endpoint, origin, requests, state], i) => ({ id: uuid(`found ${i}`), method, host, endpoint, origin, state, last_updated: ago(i / 3 + 0.05), features: { traffic_stats: { requests, period_seconds: 3600, last_updated: ago(0.1) } } })),
  sessions: [{ type: 'header', name: 'authorization' }, { type: 'jwt', name: `${CONFIGS[0].id}:$.sub` }],
});
/** A domain without the add-on, that never used the rest. */
export const empty = () => ({ operations: [], labels: [], schemas: [], configs: [], rules: [], labelled: {}, traffic: [], checks: { validation_default_mitigation_action: 'none', validation_override_mitigation_action: null }, own: {}, found: [], sessions: [], noAddOn: true });
