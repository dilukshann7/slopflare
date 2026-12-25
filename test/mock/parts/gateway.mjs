// AI Gateway: requests of 60 days, from which the figures, the logs of both storages and the users are worked out.
// All names, models and texts are made up. Change `db.aiGateway.platform` to see the logs of a newer account.
import { createHash } from 'node:crypto';
import { SEEDS } from '../seeds.mjs';
import { parse } from '../graphql.mjs';

const DAY = 86_400_000;
const md5 = (seed) => createHash('md5').update(`gateway ${seed}`).digest('hex');
/** Always the same numbers between 0 and 1. */
const random = (seed) => () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296; };
const pick = (list, r) => { let n = r * list.reduce((sum, [share]) => sum + share, 0); for (const [share, value] of list) { n -= share; if (n < 0) return value; } return list.at(-1)[1]; };

const CHAT = { chat: { provider: 'openai', model: 'chat-large-2026-10', in: 2e-6, out: 8e-6, ms: 2600, type: 'Text Generation' }, small: { provider: 'openai', model: 'chat-small', in: 2e-7, out: 8e-7, ms: 700, type: 'Text Generation' }, writer: { provider: 'anthropic', model: 'writer-5', in: 3e-6, out: 1.5e-5, ms: 3900, type: 'Text Generation' }, vectors: { provider: 'workers-ai', model: '@cf/example/embeddings-multilingual-base-v2', in: 2e-8, out: 0, ms: 90, type: 'Text Embeddings' }, seeing: { provider: 'google-ai-studio', model: 'vision-1', in: 1e-6, out: 4e-6, ms: 5200, type: 'Text Generation' } };
const USERS = [[14, ['u-7f31', 'mara@example.com', 'support']], [7, ['u-22c0', 'jon@example.com', 'support']], [5, ['u-9ab4', 'ines@example.com', 'sales']], [4, ['u-41de', 'tomasz@example.com', 'sales']], [3, ['u-5c08', 'reports-job', 'finance']], [2, ['u-0e77', 'lena@example.com', 'finance']], [1, ['u-b3a9', 'omar@example.com', 'legal']]];
const KINDS = {
  'support-assistant': { perDay: 212, models: [[46, 'chat'], [30, 'small'], [14, 'writer'], [6, 'seeing'], [4, 'vectors']], users: true, agent: 'acme-support/4.2' },
  'search-suggestions': { perDay: 90, models: [[70, 'small'], [30, 'vectors']], agent: 'OpenAI/JS 6.8.1' },
  'internal-experiments-by-the-research-team': { perDay: 31, models: [[50, 'writer'], [50, 'chat']], agent: 'python-httpx/0.28' },
  default: { perDay: 4, models: [[1, 'small']], agent: 'curl/8.11.0' },
};
const FINANCE = [[7, 'writer'], [3, 'chat']];
const QUESTIONS = ['Where is my order? It should have arrived on Tuesday.', 'Can I change the address after I paid?', 'Write a friendly reply to a customer whose parcel is late.', 'What does the warranty cover for a broken screen?', 'Sum up this conversation in two sentences.'];
const ANSWERS = ['Your order left our warehouse on **Monday** and is with the carrier now. The new date is Thursday.\n\nWhat you can do:\n- Follow it with the link in your mail\n- Write back if it is not there on Friday', 'Yes, as long as the parcel has not left the warehouse. Open **Orders**, choose the order and press `Change address`.', 'Of course. Here is a reply:\n\n> Dear customer, I am sorry that your parcel is late. It is on its way and arrives on Thursday.', 'The warranty covers faults of the display, but not damage from a fall.', 'The customer asked about a late parcel. We promised delivery on Thursday.'];

function requests() {
  const all = [], now = Date.now();
  let seed = 7;
  for (const [gateway, kind] of Object.entries(KINDS)) {
    const next = random(seed += 31), many = Math.round(kind.perDay * 60);
    for (let i = 0; i < many; i++) {
      // More in the last weeks and during the day.
      const t = now - 20_000 - Math.pow(next(), 1.25) * 60 * DAY * 0.999, hour = new Date(t).getUTCHours();
      if (next() > 0.45 + 0.55 * Math.sin((hour / 24) * Math.PI)) { next(); continue; }
      const user = kind.users && next() > 0.12 ? pick(USERS, next()) : undefined, m = CHAT[pick(user?.[2] === 'finance' ? FINANCE : kind.models, next())], fate = next();
      const status = fate > 0.985 ? 429 : fate > 0.97 ? 500 : fate > 0.962 ? 400 : 200, cached = status === 200 && gateway !== 'internal-experiments-by-the-research-team' && next() > 0.82;
      const tokensIn = Math.round(120 + next() * 2600), tokensOut = status !== 200 || !m.out ? 0 : Math.round(40 + next() * 900);
      all.push({
        id: `01MOCK${md5(`${gateway} ${i}`).slice(0, 20).toUpperCase()}`, t: Math.round(t), gateway, provider: m.provider, model: m.model, type: m.type, status, error: status >= 400 ? 1 : 0, cached: cached ? 1 : 0, limited: status === 429 ? 1 : 0,
        in: tokensIn, out: tokensOut, cost: cached || status !== 200 ? 0 : tokensIn * m.in + tokensOut * m.out, ms: cached ? 9 + next() * 20 : status === 429 ? 40 : m.ms * (0.4 + next() * 1.9), agent: kind.agent, user, session: user && `${user[0]}-${Math.floor(t / DAY)}-${Math.floor(next() * 3)}`,
        labels: user ? { team: user[2], feature: next() > 0.4 ? 'chat' : 'draft' } : {}, n: i, feedback: next() > 0.96 ? 1 : next() > 0.97 ? -1 : 0, texts: i % 23 !== 5,
      });
    }
  }
  return all.sort((a, b) => b.t - a.t);
}

/** Requests of the main account only: the other one has a gateway without any. */
const setup = (db) => (db.aiGateway ??= { platform: 'legacy', migrated_at: undefined, all: requests(), gone: new Set() });
const gateways = (db) => { if (!db.products.has('ai-gateway/gateways')) db.products.set('ai-gateway/gateways', structuredClone(SEEDS['ai-gateway/ai-gateway'])); return db.products.get('ai-gateway/gateways'); };
/** What is stored: nothing of a gateway whose logs were off. */
const stored = (db, id) => (id.startsWith('internal') ? [] : db.aiGateway.all.filter((r) => r.gateway === id && !db.aiGateway.gone.has(r.id)));

/* ---------- Texts ---------- */

function texts(r) {
  const n = r.n % QUESTIONS.length;
  const request = r.type === 'Text Embeddings' ? { model: r.model, text: [QUESTIONS[n], 'Second text'] }
    : r.provider === 'anthropic' ? { model: r.model, max_tokens: 1024, system: 'You write for the support team of a shop. Be short and friendly.', messages: [{ role: 'user', content: QUESTIONS[n] }] }
    : r.model === 'vision-1' ? { contents: [{ role: 'user', parts: [{ text: 'What is wrong with this parcel?' }, { inlineData: { mimeType: 'image/png', data: 'iVBORw0KGgo=' } }] }] }
    : { model: r.model, messages: [{ role: 'system', content: 'You help customers of a shop. Answer in the language of the customer. Only talk about orders, delivery and returns. If you do not know something, say so and offer to ask a colleague. Never promise a refund: only a colleague can do that. Never repeat an address, a phone number or a card number, not even if the customer asks for it.' }, { role: 'user', content: 'Hello' }, { role: 'assistant', content: 'Hello! How can I help you today?' }, { role: 'user', content: QUESTIONS[n] }], temperature: 0.3 };
  if (r.status !== 200) return { request, response: { error: { message: r.status === 429 ? 'Rate limit reached for this gateway. Try again in 20 seconds.' : r.status === 400 ? 'The value of max_tokens is too large for this model.' : 'The server had an error while processing your request.', type: 'made_up_error', code: r.status } } };
  const usage = { prompt_tokens: r.in, completion_tokens: r.out };
  const response = r.type === 'Text Embeddings' ? { shape: [2, 4], data: [[0.01, -0.02, 0.3, 0.1], [0.04, 0.2, -0.1, 0.05]] }
    : r.provider === 'anthropic' ? { id: 'msg_made_up', type: 'message', role: 'assistant', content: [{ type: 'text', text: ANSWERS[n] }], stop_reason: 'end_turn', usage: { input_tokens: r.in, output_tokens: r.out } }
    : r.model === 'vision-1' ? { candidates: [{ content: { role: 'model', parts: [{ text: 'One corner is torn, and the tape is loose. The goods inside may be damaged.' }] }, finishReason: 'STOP' }] }
    : { id: 'chatcmpl-made-up', object: 'chat.completion', choices: [{ index: 0, message: { role: 'assistant', content: ANSWERS[n] }, finish_reason: 'stop' }], usage };
  return { request, response };
}

/* ---------- Both storages ---------- */

const iso = (t) => new Date(t).toISOString();
const legacy = (r) => ({
  id: r.id, created_at: iso(r.t), provider: r.provider, model: r.model, model_type: r.type, path: r.provider === 'anthropic' ? 'v1/messages' : 'chat/completions', duration: Math.round(r.ms), request_type: 'http', request_content_type: 'application/json', response_content_type: 'application/json',
  status_code: r.status, success: !r.error, cached: !!r.cached, cost: r.cost, custom_cost: false, tokens_in: r.in, tokens_out: r.out, step: 0, metadata: JSON.stringify(r.labels), collect_log_payload: r.texts,
});
/** Cloudflare does not document these names. They follow its other logs of AI Gateway. */
const event = (r) => {
  const t = texts(r);
  return { dataset: 'ai-gateway', timestamp: r.t, source: { gateway: r.gateway, provider: r.provider, model: r.model, statusCode: r.status, cached: !!r.cached, metrics: { cost: r.cost, durationMs: Math.round(r.ms), tokensIn: r.in, tokensOut: r.out }, userAgent: r.agent, metadata: r.labels, ...(r.texts ? { requestBody: JSON.stringify(t.request), responseBody: JSON.stringify(t.response) } : {}) }, $metadata: { id: r.id, requestId: r.id, service: 'ai-gateway' } };
};
const KEYS = [['gateway', 'string'], ['provider', 'string'], ['model', 'string'], ['statusCode', 'number'], ['cached', 'boolean'], ['metrics.cost', 'number'], ['metrics.durationMs', 'number'], ['metrics.tokensIn', 'number'], ['metrics.tokensOut', 'number'], ['userAgent', 'string'], ['metadata.team', 'string'], ['requestBody', 'string'], ['responseBody', 'string'], ['$metadata.id', 'string'], ['$metadata.service', 'string']].map(([key, type]) => ({ key, type, lastSeenAt: Date.now() }));
const passes = (e, f) => {
  if (f.kind === 'group') return f.filterCombination === 'or' ? f.filters.some((x) => passes(e, x)) : f.filters.every((x) => passes(e, x));
  const v = f.key.split('.').reduce((o, k) => o?.[k], f.key.startsWith('$') ? e : e.source);
  return { eq: v === f.value, neq: v !== f.value, includes: String(v).includes(f.value), gt: v > f.value, gte: v >= f.value, lt: v < f.value, lte: v <= f.value }[f.operation];
};

/* ---------- Requests ---------- */

export default async function (request) {
  const { is, A, path, q, body, db, ok, fail, paged, send } = request;
  if (!/\/ai-gateway\/|\/telemetry\/|graphql/.test(path)) return false;
  setup(db);
  if (path.includes('/ai-gateway/') || body?.parameters?.datasets?.includes('ai-gateway') || body?.datasets?.includes('ai-gateway')) {
    // Tests set this to see how the app explains a missing permission.
    if (db.refuse?.test(path)) { fail(403, 10000, 'Authentication error'); return true; }
  }
  if (path === '/graphql' && db.refuse?.test(path) && body.query.includes('aiGateway')) { send(200, { data: null, errors: [{ message: 'not authorized for that account' }] }); return true; }
  let m;
  const G = `${A}/ai-gateway/gateways/([\\w-]+)`;
  if (is(`GET ${A}/ai-gateway/logging-state`)) { ok({ platform: db.aiGateway.platform, migration_available: db.aiGateway.platform === 'legacy', ...(db.aiGateway.migrated_at ? { migrated_at: db.aiGateway.migrated_at } : {}) }); return true; }
  if (is(`PATCH ${A}/ai-gateway/logging-state`)) { if (db.aiGateway.platform !== 'legacy') { fail(400, 7000, 'This account is already migrated'); return true; } Object.assign(db.aiGateway, { platform: 'workers_observability', migrated_at: Date.now() }); ok({ platform: db.aiGateway.platform, migration_available: false, migrated_at: db.aiGateway.migrated_at }); return true; }
  if ((m = is(`GET ${G}`)) && !gateways(db).some((g) => g.id === m[2])) { fail(404, 7002, 'Gateway not found'); return true; }
  if ((m = is(`PUT ${G}`))) {
    const list = gateways(db), at = list.findIndex((g) => g.id === m[2]), old = list[at];
    if (!old) { fail(404, 7002, 'Gateway not found'); return true; }
    const missing = ['cache_invalidate_on_update', 'cache_ttl', 'collect_logs', 'rate_limiting_interval', 'rate_limiting_limit'].filter((k) => body[k] === undefined), foreign = ['id', 'internal_id', 'created_at', 'modified_at'].filter((k) => k in body);
    if (missing.length || foreign.length) { fail(400, 7001, missing.length ? `Required: ${missing.join(', ')}` : `Unrecognized key: ${foreign.join(', ')}`); return true; }
    if (old.authentication && body.authentication === false) { fail(400, 7001, 'Authentication cannot be disabled once enabled.'); return true; }
    if (body.log_classification && !body.collect_logs) { fail(400, 7001, 'log_classification requires collect_logs'); return true; }
    // A replaced gateway loses what is not sent, apart from what nobody can change.
    list[at] = { id: old.id, internal_id: old.internal_id, created_at: old.created_at, authentication: old.authentication, ...body, modified_at: iso(Date.now()) };
    ok(list[at]); return true;
  }

  const L = `${G}/logs`;
  if ((m = is(`GET ${L}`))) {
    if (Number(q.get('per_page') ?? 20) > 50) { fail(400, 7001, 'per_page: Number must be less than or equal to 50'); return true; }
    const n = (name) => (q.has(name) ? Number(q.get(name)) : undefined), between = (v, name) => v >= (n(`min_${name}`) ?? -Infinity) && v <= (n(`max_${name}`) ?? Infinity);
    const list = stored(db, m[2]).filter((r) => r.t >= Date.parse(q.get('start_date') ?? iso(0)) && r.t <= Date.parse(q.get('end_date') ?? iso(8e12)) && (!q.has('success') || q.get('success') === String(!r.error)) && (!q.has('cached') || q.get('cached') === String(!!r.cached))
      && ['provider', 'model'].every((k) => !q.has(k) || q.get(k) === r[k]) && (!q.has('feedback') || n('feedback') === r.feedback) && between(r.cost, 'cost') && between(r.ms, 'duration') && between(r.in, 'tokens_in') && between(r.out, 'tokens_out') && between(r.in + r.out, 'total_tokens') && (!q.get('search') || JSON.stringify(r.labels).toLowerCase().includes(q.get('search').toLowerCase())));
    paged((q.get('order_by_direction') === 'asc' ? list.toReversed() : list).map(legacy)); return true;
  }
  if ((m = is(`DELETE ${L}`))) {
    const list = stored(db, m[2]);
    for (const r of (q.get('order_by_direction') === 'desc' ? list : list.toReversed()).slice(0, Number(q.get('limit') ?? 10_000))) db.aiGateway.gone.add(r.id);
    ok({}); return true;
  }
  if ((m = is(`(GET|PATCH) ${L}/(\\w+)(/request|/response)?`))) {
    const r = stored(db, m[3]).find((x) => x.id === m[4]);
    if (!r) { fail(404, 7002, 'Log not found'); return true; }
    if (m[1] === 'PATCH') { r.feedback = body.feedback ?? r.feedback; ok({}); return true; }
    const t = texts(r), sent = JSON.stringify(t.request), answer = JSON.stringify(t.response);
    // Only the beginning stands beside the figures of a long request.
    if (!m[5]) ok({ ...legacy(r), ...(r.texts ? { request_head: sent.slice(0, 200), request_head_complete: sent.length <= 200, request_size: sent.length, response_head: answer.slice(0, 200), response_head_complete: answer.length <= 200, response_size: answer.length } : {}) });
    else if (!r.texts) fail(404, 7002, 'Log not found');
    else { raw(request, m[5] === '/request' ? sent : answer); }
    return true;
  }

  if (is(`POST ${A}/workers/observability/telemetry/keys`) && body.datasets?.includes('ai-gateway')) { ok(db.aiGateway.platform === 'legacy' ? [] : KEYS); return true; }
  if (is(`POST ${A}/workers/observability/telemetry/query`) && body.parameters.datasets?.includes('ai-gateway')) {
    const { timeframe: { from, to }, parameters: { filters = [], needle }, limit, offset } = body;
    if (to - from > 7 * DAY) { fail(400, 1000, 'The time range is longer than 7 days.'); return true; }
    const found = db.aiGateway.platform === 'legacy' ? [] : db.aiGateway.all.filter((r) => r.t >= from && r.t <= to && !r.gateway.startsWith('internal')).map(event).filter((e) => filters.every((f) => passes(e, f)) && (!needle || JSON.stringify(e).toLowerCase().includes(needle.value.toLowerCase())));
    const at = offset ? found.findIndex((e) => e.$metadata.id === offset) + 1 : 0;
    ok({ run: { status: 'COMPLETED' }, events: { count: found.length, events: found.slice(at, at + limit), fields: KEYS } }); return true;
  }
  return false;
}
/** The two texts come as they are, without the usual envelope. */
const raw = ({ res }, text) => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(text); };

/* ---------- Figures ---------- */

const OP = /_(geq|gt|leq|lt|neq|in|notin|like|notlike|has|nothas)$/;
const day = (t) => iso(t).slice(0, 10), floor = (t, ms) => iso(Math.floor(t / ms) * ms).replace('.000', '');
const VALUES = {
  gateway: (r) => r.gateway, provider: (r) => r.provider, model: (r) => r.model, statusCode: (r) => r.status, error: (r) => r.error, cached: (r) => r.cached, rateLimited: (r) => r.limited, userAgent: (r) => r.agent, date: (r) => day(r.t), datetime: (r) => iso(r.t),
  datetimeHour: (r) => floor(r.t, DAY / 24), datetimeFiveMinutes: (r) => floor(r.t, DAY / 288), metadataKeys: (r) => Object.keys(r.labels), metadataValues: (r) => Object.values(r.labels), userId: (r) => r.user?.[0] ?? '', commonName: (r) => r.user?.[1] ?? '',
};
function fits(r, filter, variables) {
  return Object.entries(filter).every(([key, given]) => {
    if (key === 'AND') return given.every((f) => fits(r, f, variables));
    const op = OP.exec(key)?.[1], want = typeof given === 'string' ? (given.startsWith('$') ? variables[given.slice(1)] : given.startsWith('"') ? JSON.parse(given) : Number(given)) : given;
    let is = VALUES[key.replace(OP, '')]?.(r), to = want;
    if (key.startsWith('datetime')) { is = Date.parse(is); to = Date.parse(want); }
    const like = () => String(is).toLowerCase().includes(String(want).slice(1, -1).replace(/\\(.)/g, '$1').toLowerCase());
    return op === undefined ? is === to : { geq: () => is >= to, gt: () => is > to, leq: () => is <= to, lt: () => is < to, neq: () => is !== to, like, notlike: () => !like(), has: () => is.includes(to), nothas: () => !is.includes(to) }[op]();
  });
}
const sum = (rows, f) => rows.reduce((n, r) => n + f(r), 0);
const at = (rows, p) => rows.map((r) => r.ms).sort((a, b) => a - b)[Math.min(rows.length - 1, Math.floor(rows.length * p))];
const SUMS = { cost: (rs) => sum(rs, (r) => r.cost), tokensIn: (rs) => sum(rs, (r) => r.in), tokensOut: (rs) => sum(rs, (r) => r.out), cachedRequests: (rs) => sum(rs, (r) => r.cached), erroredRequests: (rs) => sum(rs, (r) => r.error) };
const mostUsed = (rows, of) => { const n = new Map(); for (const r of rows) n.set(of(r), (n.get(of(r)) ?? 0) + r.cost); return [...n].sort((a, b) => b[1] - a[1])[0]?.[0] ?? ''; };
const sessions = (rows) => new Set(rows.map((r) => r.session).filter(Boolean)).size;
/** One user and day costs unusually much. */
const odd = (rows) => rows[0].user?.[0] === 'u-5c08' && Math.floor((Date.now() - rows[0].t) / DAY) === 3;

/** What a selection such as `sum { cost }` says about some requests. */
function figures(rows, name, fields) {
  const read = {
    sum: (f) => SUMS[f]?.(rows) ?? { spend: SUMS.cost(rows), requests: rows.length, requestCount: rows.length, sessions: sessions(rows), totalTokens: SUMS.tokensIn(rows) + SUMS.tokensOut(rows), premiumModelSpend: SUMS.cost(rows.filter((r) => r.model === 'writer-5')), abnormalSessionCount: odd(rows) ? 1 : 0, abnormalCostSessions: odd(rows) && rows[0].session?.endsWith('1') ? 1 : 0 }[f],
    quantiles: (f) => at(rows, Number(f.slice(-2)) / 100),
    max: (f) => ({ costMultiplier: odd(rows) ? 4.2 : 1.1, durationMs: Math.max(...rows.map((r) => r.t)) - Math.min(...rows.map((r) => r.t)) + 60_000, sessionStart: iso(Math.min(...rows.map((r) => r.t))) })[f],
  }[name];
  return Object.fromEntries(fields.map((f) => [f.alias, read(f.name)]));
}
/** Attributes that belong to a user and day, or to a session. */
const TOPS = { topModel: (rs) => mostUsed(rs, (r) => r.model), topProvider: (rs) => mostUsed(rs, (r) => r.provider), primaryModel: (rs) => mostUsed(rs, (r) => r.model), sessionId: (rs) => rs[0].session ?? '', flagAbnormalCost: (rs) => (odd(rs) ? 1 : 0) };

function groups(rows, field, variables) {
  const { filter, limit, orderBy } = field.args, wanted = field.fields.find((f) => f.name === 'dimensions')?.fields ?? [];
  let found = rows.filter((r) => fits(r, filter, variables));
  const explode = wanted.find((f) => f.name === 'metadataKey');
  if (explode) found = found.flatMap((r) => Object.keys(r.labels).map((key) => ({ ...r, key })));
  const value = (f, r) => { if (f.name === 'metadataKey') return r.key; if (f.name === 'metadataValue') { const k = f.args.key; return r.labels[k.startsWith('$') ? variables[k.slice(1)] : JSON.parse(k)] ?? ''; } return VALUES[f.name](r); };
  // A user and day, or a session, is one entry before anything is grouped.
  const whole = field.name.includes('UserDaily') ? (r) => `${VALUES.userId(r)} ${day(r.t)}` : field.name.includes('Sessions') ? (r) => r.session ?? '' : undefined;
  const base = whole ? [...Map.groupBy(found, whole).values()].filter((rs) => !field.name.includes('Sessions') || rs[0].session) : [];
  const plain = wanted.filter((f) => !TOPS[f.name]), tops = wanted.filter((f) => TOPS[f.name]), key = (r, own) => JSON.stringify([...plain.map((f) => value(f, r)), ...tops.map((f) => TOPS[f.name](own))]);
  const made = new Map(), put = (id, rs) => made.set(id, [...(made.get(id) ?? []), ...rs]);
  if (whole) for (const rs of base) put(key(rs[0], rs), rs); else for (const [id, rs] of Map.groupBy(found, (r) => key(r))) made.set(id, rs);
  const out = [...made].map(([id, rs]) => {
    const values = JSON.parse(id), entry = {};
    for (const f of field.fields) entry[f.alias] = f.name === 'count' ? rs.length : f.name === 'dimensions' ? Object.fromEntries([...plain, ...tops].map((d, i) => [d.alias, values[i]])) : figures(rs, f.name, f.fields);
    return { entry, rs };
  });
  const [, by, way] = /^(\w+)_(ASC|DESC)$/.exec(orderBy?.[0] ?? 'count_DESC');
  const rank = ({ rs }) => (by === 'count' ? rs.length : /cost|spend/i.test(by) ? SUMS.cost(rs) : Math.min(...rs.map((r) => r.t)));
  return out.sort((a, b) => (way === 'ASC' ? rank(a) - rank(b) : rank(b) - rank(a))).slice(0, Number(limit)).map((o) => o.entry);
}

const TASKS = [['answer_question', 'openai/chat-large-2026-10', 'overkill', 412, 2.44, 1.74], ['draft_text', 'anthropic/writer-5', 'appropriate', 133, 1.92, 0], ['summarize', 'openai/chat-large-2026-10', 'overkill', 96, 0.57, 0.4], ['code_question', 'openai/chat-small', 'underpowered', 21, 0.016, 0], ['answer_question', 'openai/chat-small', 'appropriate', 388, 0.21, 0]];

export function graphql(query, variables, db) {
  if (!/aiGateway(Requests|Spend|Size|Conversation)/.test(query)) return undefined;
  setup(db);
  const accounts = parse(query).root[0].fields[0], mine = variables.account === db.accounts[0].id, rows = mine ? db.aiGateway.all : [];
  return { viewer: { accounts: [Object.fromEntries(accounts.fields.map((f) => [f.alias,
    f.name.includes('Size') ? (mine && db.aiGateway.platform === 'legacy' ? [{ max: { rows: stored(db, variables.gateway).length }, dimensions: { datetimeHour: floor(Date.now(), DAY / 24) } }] : [])
      : f.name.includes('Conversation') ? (mine && variables.gateway === 'support-assistant' ? TASKS.map(([taskLabel, servedModel, verdict, conversationId, costEstimate, savingEstimate]) => ({ sum: { costEstimate, savingEstimate }, uniq: { conversationId }, dimensions: { taskLabel, servedModel, verdict } })) : [])
        : groups(rows, f, variables)]))] } };
}
