// AI Gateway: provider keys, policies, routes, aliases, domains, credits and prices. All names, amounts and keys are made up.
// Bodies are as strict here as Cloudflare describes them, so that a wrong field shows up in a test.
import { createHash } from 'node:crypto';

const DAY = 86_400_000;
const uuid = (seed) => createHash('md5').update(`gateway rules ${seed}`).digest('hex').replace(/^(.{8})(.{4}).(.{3}).(.{3})(.{12}).*$/, '$1-$2-4$3-8$4-$5');
const ago = (days) => new Date(Date.now() - days * DAY).toISOString();
const to = (elementId) => ({ elementId });
const model = (id, provider, name, success, fallback, more = {}) => ({ id, type: 'model', properties: { provider, model: name, timeout: 60_000, retries: 1, ...more }, outputs: { success: to(success), fallback: to(fallback) } });

const support = (large = 'chat-large-2026-10', limit = 5) => [
  { id: 'start', type: 'start', outputs: { next: to('plan') } },
  { id: 'plan', type: 'conditional', properties: { conditions: { 'metadata.plan': { $in: ['pro', 'business'] } } }, outputs: { true: to('budget'), false: to('small') } },
  { id: 'budget', type: 'rate', properties: { limitType: 'cost', key: 'metadata.user_id', limit, window: 86_400 }, outputs: { success: to('try'), fallback: to('small') } },
  { id: 'try', type: 'percentage', outputs: { '90%': to('large'), '10%': to('writer') } },
  model('large', 'openai', large, 'end', 'writer', { timeout: 30_000, retries: 2 }),
  model('writer', 'anthropic', 'writer-5', 'end', 'small'),
  model('small', 'openai', 'chat-small', 'end', 'last'),
  model('last', 'workers-ai', '@cf/example/chat-tiny', 'end', 'end', { retries: 0 }),
  { id: 'end', type: 'end', outputs: {} },
];
const plain = (first, second) => [{ id: 'start', type: 'start', outputs: { next: to('model_1') } }, model('model_1', ...first, 'end', 'model_2'), model('model_2', ...second, 'end', 'end'), { id: 'end', type: 'end', outputs: {} }];
/** Several rules in one condition, which only JSON can show. */
const night = () => [
  { id: 'start', type: 'start', outputs: { next: to('who') } },
  { id: 'who', type: 'conditional', properties: { conditions: { $or: [{ 'metadata.job': { $eq: 'nightly' } }, { $and: [{ 'metadata.team': { $eq: 'finance' } }, { 'metadata.size': { $gt: 5000 } }] }] } }, outputs: { true: to('batch'), false: to('model_1') } },
  model('batch', 'google-ai-studio', 'vision-1', 'end', 'model_1'), model('model_1', 'openai', 'chat-small', 'end', 'end'), { id: 'end', type: 'end', outputs: {} },
];

const version = (route, n, days, elements, extra = {}) => ({ version_id: uuid(`version ${route} ${n}`), created_at: ago(days), data: JSON.stringify(elements), is_valid: true, ...extra });
const route = (name, days, versions, live) => ({ id: uuid(`route ${name}`).slice(0, 13), name, created_at: ago(days), modified_at: ago(versions[0] ? 1 : days), versions, live: versions[live].version_id, since: versions[live].created_at });
/** Its page is looked at in test/e2e/pages.mjs. */
export const ROUTE = uuid('route support').slice(0, 13);
const key = (provider_slug, alias, end, used, changed, extra = {}) => ({ id: uuid(`key ${provider_slug} ${alias}`), alias, provider_slug, default_config: alias === 'default', secret_preview: `****${end}`, secret_id: uuid(`secret ${provider_slug} ${alias}`).replaceAll('-', ''), last_used_at: used === null ? null : ago(used).slice(0, 10), modified_at: ago(changed), rate_limit_period: 60, ...extra });
const policy = (name, actor, resource, condition, action, enabled = true) => ({ id: uuid(`policy ${name}`), name, enabled, actor, resource, condition, action, created_at: ago(80), modified_at: ago(9) });

function setup(db) {
  if (db.gatewayRules) return db.gatewayRules;
  const role = { role_arn: 'arn:aws:iam::123456789012:role/ai-gateway', sts_region: 'eu-central-1', identity_tracking: false, source_identity: 'uuid', oidc_issuer: 'https://oidc.example.com/acme', oidc_audience: 'sts.example.com', oidc_subject: 'ai-gateway:support-assistant', role_session_name: 'support-assistant' };
  return (db.gatewayRules = {
    n: 0,
    keys: { 'support-assistant': [key('openai', 'default', '9f2a', 0.01, 40), key('openai', 'finance-team', 'c71e', 3, 12, { rate_limit: 600, rate_limit_period: 60 }), key('anthropic', 'default', '04bd', 0.4, 88), key('aws-bedrock', 'default', '', null, 2, { aws_role: role }), key(`custom-our-models`, 'default', '77aa', null, 1)], 'search-suggestions': [key('openai', 'default', '1c0d', 0.1, 48)] },
    policies: {
      'support-assistant': [
        policy('Budget of everyone', 'company:all', {}, 'true', { type: 'limit', amount: 400, technique: 'named-interval', period: 'monthly', alerts: [{ percentage: 50 }, { percentage: 80 }] }),
        policy('Each person', 'user:{cf.user.email}', {}, 'true', { type: 'limit', amount: 5, technique: 'named-interval', period: 'daily' }),
        policy('Finance may write long texts', 'team:{metadata.team}', { models: ['anthropic/writer-*'] }, 'metadata.team == "finance"', { type: 'limit', amount: 60, technique: 'sliding', window: 604_800 }),
        policy('No image models for contractors', 'company:all', { models: ['google-ai-studio/vision-*'], providers: ['google-ai-studio'] }, '"contractors" in cf.user.groups', { type: 'block' }),
        policy('Only small models in tests', 'company:all', { models: ['openai/chat-small'] }, 'metadata.environment == "test"', { type: 'block', except: true }, false),
      ],
    },
    drafts: { 'support-assistant': [{ ...policy('Each person', 'user:{cf.user.email}', {}, 'true', { type: 'limit', amount: 8, technique: 'named-interval', period: 'daily' }), modified_at: ago(0.2) }] },
    routes: {
      'support-assistant': [
        route('support', 120, [version('support', 3, 1, support('chat-next', 8)), version('support', 2, 21, support()), version('support', 1, 120, plain(['openai', 'chat-large-2026-10'], ['openai', 'chat-small'])), version('support', 0, 121, [{ id: 'start', type: 'start', outputs: { next: to('gone') } }], { is_valid: false })], 1),
        route('nightly-reports', 30, [version('nightly', 1, 30, night())], 0),
      ],
    },
    aliases: { 'support-assistant': [{ id: uuid('alias fast'), name: 'support-fast', models: [{ model: 'openai/chat-small', providers: ['openai', 'azure-openai'] }, { model: '@cf/example/chat-tiny' }], routing: null, created_at: Date.now() - 40 * DAY, updated_at: Date.now() - 4 * DAY }, { id: uuid('alias best'), name: 'writing', models: [{ model: 'anthropic/writer-5' }, { model: 'openai/chat-large-2026-10' }, { model: 'google-ai-studio/vision-1' }], routing: { algorithm: 'smart', mode: 'cost' }, created_at: Date.now() - 12 * DAY, updated_at: Date.now() - 12 * DAY }] },
    domains: { 'support-assistant': [{ hostname: 'ai.example.com', status: 'active', created_at: Date.now() - 60 * DAY, modified_at: Date.now() - 60 * DAY }, { hostname: 'ai-test.example.net', status: 'pending_dcv', created_at: Date.now() - 0.05 * DAY, modified_at: Date.now() - 0.05 * DAY }] },
    prices: [
      { model: 'ours-large', model_rule: 'equals', cost_in: 2.5e-7, cost_out: 1.5e-6 }, { model: 'ours-embed', model_rule: 'starts-with', cost_in: 2e-8, cost_out: 0, token_pricing: '{"input_cached_tokens":1e-8}' }, { model: 'preview', model_rule: 'contains', cost_in: 1e-6, cost_out: 4e-6, enable: false },
    ].map((p) => ({ id: uuid(`price ${p.model}`), slug: 'our-models', cost_type: 'tokens', enable: true, modified_at: ago(6), ...p })),
  });
}

/** Fields that Cloudflare does not know, or that are missing. */
const wrong = (body, known, needed = []) => [...Object.keys(body ?? {}).filter((k) => !known.includes(k)).map((k) => `Unrecognized key: ${k}`), ...needed.filter((k) => body?.[k] === undefined).map((k) => `Required: ${k}`)][0];
const POLICY = ['name', 'enabled', 'actor', 'resource', 'condition', 'action'];
const target = (hostname) => `${createHash('md5').update(hostname).digest('hex').slice(0, 12)}.gateways.example.net`;

export default async function ({ is, A, path, q, body, db, ok, fail, paged, send, hex }) {
  if (!path.includes('/ai-gateway/') && !path.endsWith('/ai/models')) return false;
  let m;
  const s = setup(db), mine = path.startsWith(`/accounts/${db.accounts[0].id}/`), G = `${A}/ai-gateway/gateways/([\\w-]+)`;
  const own = /\/(provider_configs|policies|policy_drafts|routes|model_aliases|custom-domains|billing|custom-providers|models)(\/|$)/.test(path);
  if (!own) return false;
  if (db.refuse?.test(path)) { fail(403, 10000, 'Authentication error'); return true; }
  const answer = (value) => { ok(value); return true; }, no = (status, code, message) => { fail(status, code, message); return true; };
  const list = (store, gateway) => (mine ? (s[store][gateway] ??= []) : []);
  const next = (what) => uuid(`${what} new ${++s.n}`);

  if (is(`GET ${A}/ai/models`)) { paged(mine ? ['openai/chat-large-2026-10', 'openai/chat-next', 'openai/chat-small', 'anthropic/writer-5', 'google-ai-studio/vision-1', '@cf/example/chat-tiny', '@cf/example/embeddings-multilingual-base-v2'].map((model_id) => ({ model_id, name: model_id.split('/').at(-1) })) : []); return true; }

  /* Provider keys */
  if ((m = is(`GET ${G}/provider_configs`))) { paged(list('keys', m[2])); return true; }
  if ((m = is(`POST ${G}/provider_configs`))) {
    const bad = wrong(body, ['alias', 'default_config', 'provider_slug', 'secret', 'secret_id', 'rate_limit', 'rate_limit_period', 'aws_role'], ['alias', 'default_config', 'provider_slug']);
    if (bad || (!body.secret && !body.aws_role)) return no(400, 7001, bad ?? 'Required: secret');
    const made = key(body.provider_slug, body.alias, String(body.secret ?? '').slice(-4), null, 0, { rate_limit: body.rate_limit, rate_limit_period: body.rate_limit_period ?? 60, id: next('key') });
    if (body.aws_role) made.aws_role = { ...s.keys['support-assistant'].find((k) => k.aws_role)?.aws_role, ...body.aws_role };
    list('keys', m[2]).push(made);
    return answer(made);
  }
  if ((m = is(`POST ${G}/provider_configs/([\\w-]+)/test`))) {
    const k = list('keys', m[2]).find((x) => x.id === m[3]);
    return k ? answer(k.alias === 'finance-team' ? { httpStatus: 401, providerSlug: k.provider_slug, status: 'invalid' } : k.provider_slug.startsWith('custom-') ? { httpStatus: null, providerSlug: k.provider_slug, reason: 'unsupported_provider', status: 'error' } : { httpStatus: 200, providerSlug: k.provider_slug, status: 'valid' }) : no(404, 7002, 'Provider config not found');
  }
  if ((m = is(`(PUT|DELETE) ${G}/provider_configs/([\\w-]+)`))) {
    const all = list('keys', m[3]), k = all.find((x) => x.id === m[4]);
    if (!k) return no(404, 7002, 'Provider config not found');
    if (m[1] === 'DELETE') { s.keys[m[3]] = all.filter((x) => x !== k); return answer(k); }
    const bad = wrong(body, ['secret', 'aws_role']);
    if (bad) return no(400, 7001, bad);
    return answer(Object.assign(k, { secret_preview: `****${body.secret.slice(-4)}`, modified_at: ago(0), last_used_at: null }));
  }

  /* Policies */
  if ((m = is(`GET ${G}/policies`))) { paged(list('policies', m[2])); return true; }
  if ((m = is(`GET ${G}/policy_drafts`))) { paged(list('drafts', m[2]).map((d) => ({ ...d, id: list('policies', m[2]).find((p) => p.name === d.name)?.id ?? d.id }))); return true; }
  if ((m = is(`GET ${G}/policies/([\\w-]+)/usage`))) {
    const p = list('policies', m[2]).find((x) => x.id === m[3]);
    if (!p) return no(404, 7002, 'Policy not found');
    const mail = { 'cf.user.email': [['mara@example.com', 5.02, 214], ['jon@example.com', 1.9, 96], ['ines@example.com', 0.61, 40], ['', 0.2, 9]] }, team = { 'metadata.team': [['finance', 41.37, 512]] };
    const dims = p.actor.includes('cf.user') ? mail : p.actor.includes('metadata') ? team : {}, rows = Object.values(dims).flat(), cost = rows.length ? rows.reduce((n, r) => n + r[1], 0) : p.action.type === 'limit' ? 318.4 : 0;
    return answer({ start: p.action.period === 'monthly' ? new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), 1)).toISOString() : ago(p.action.period === 'daily' ? 0.4 : 7), end: ago(0), total_cost: cost, total_requests: rows.length ? rows.reduce((n, r) => n + r[2], 0) : p.action.type === 'limit' ? 5120 : 37, usage_by_dimension: Object.fromEntries(Object.entries(dims).map(([d, v]) => [d, v.map(([value, c, requests]) => ({ value, cost: c, requests }))])) });
  }
  if ((m = is(`POST ${G}/policies/simulate`))) {
    const bad = wrong(body, ['identity', 'model', 'provider', 'spent', 'draft_ids'], ['identity', 'model', 'provider']) ?? wrong(body.identity, ['cf', 'metadata']) ?? (body.identity.cf?.user && wrong(body.identity.cf.user, ['id', 'email', 'groups'], ['id']));
    if (bad) return no(400, 7001, bad);
    const on = list('policies', m[2]).filter((p) => p.enabled), blocked = body.identity.cf?.user?.groups?.includes('contractors') && body.model.includes('vision'), limits = on.filter((p) => p.action.type === 'limit' && !p.resource.models && (p.actor === 'company:all' || body.identity.cf?.user));
    return answer(blocked || (on.length && !limits.length) ? { allowed: false, reason: 'blocked', budgets: [] } : { allowed: true, budgets: limits.map((p) => ({ actor: p.actor, exceeded: false, limit: p.action.amount, policy_name: p.name, spent: 0 })) });
  }
  if ((m = is(`POST ${G}/policies`))) {
    const bad = wrong(body, POLICY, ['name', 'actor', 'resource', 'condition', 'action']);
    if (bad) return no(400, 7001, bad);
    const made = { enabled: true, ...body, id: next('policy'), created_at: ago(0), modified_at: ago(0) };
    list('policies', m[2]).push(made);
    return answer(made);
  }
  if ((m = is(`(PATCH|DELETE) ${G}/policies/([\\w-]+)`))) {
    const all = list('policies', m[3]), p = all.find((x) => x.id === m[4]);
    if (!p) return no(404, 7002, 'Policy not found');
    s.drafts[m[3]] = list('drafts', m[3]).filter((d) => d.name !== p.name);
    if (m[1] === 'DELETE') { s.policies[m[3]] = all.filter((x) => x !== p); return answer(p); }
    const bad = wrong(body, POLICY);
    return bad ? no(400, 7001, bad) : answer(Object.assign(p, body, { modified_at: ago(0) }));
  }

  /* Dynamic routes. Their lists are inside of "data", as Cloudflare sends them. */
  const shown = (r) => { const live = r.versions.find((v) => v.version_id === r.live); return { id: r.id, name: r.name, account_tag: hex(1), gateway_id: 'g', created_at: r.created_at, modified_at: r.modified_at, elements: JSON.parse(live.data), version: { version_id: live.version_id, active: 'true', created_at: live.created_at, data: live.data, is_valid: true }, deployment: { deployment_id: uuid(`deployment ${live.version_id}`), version_id: live.version_id, created_at: r.since } }; };
  const inside = (name, rows) => { const per = Number(q.get('per_page') ?? 20), page = Number(q.get('page') ?? 1); send(200, { success: true, data: { [name]: rows.slice((page - 1) * per, page * per), page, per_page: per, order_by: 'created_at', order_by_direction: 'desc' } }); return true; };
  const badSteps = (elements) => { if (!Array.isArray(elements)) return 'Required: elements'; const ids = new Set(elements.map((e) => e.id)); for (const e of elements) for (const o of Object.values(e.outputs)) if (!ids.has(o.elementId)) return `Unknown element: ${o.elementId}`; return undefined; };
  if ((m = is(`GET ${G}/routes`))) return inside('routes', list('routes', m[2]).map(shown));
  if ((m = is(`POST ${G}/routes`))) {
    const bad = wrong(body, ['name', 'elements'], ['name']) ?? badSteps(body.elements);
    if (bad) return no(400, 7001, bad);
    const made = route(body.name, 0, [{ version_id: next('version'), created_at: ago(0), data: JSON.stringify(body.elements), is_valid: true }], 0);
    list('routes', m[2]).unshift(made);
    return answer(shown(made));
  }
  if ((m = is(`(GET|PATCH|DELETE|POST) ${G}/routes/([\\w-]+)(/versions|/deployments)?`))) {
    const all = list('routes', m[3]), r = all.find((x) => x.id === m[4]);
    if (!r) return no(404, 7002, 'Route not found');
    const what = `${m[1]} ${m[5] ?? ''}`.trim();
    if (what === 'GET') return answer(shown(r));
    if (what === 'GET /versions') return inside('versions', r.versions.map((v) => ({ ...v, active: String(v.version_id === r.live) })));
    if (what === 'DELETE') { s.routes[m[3]] = all.filter((x) => x !== r); send(200, { success: true }); return true; }
    if (what === 'PATCH') { r.name = body.name; send(200, { success: true, route: shown(r) }); return true; }
    if (what === 'POST /versions') { const bad = wrong(body, ['elements'], ['elements']) ?? badSteps(body.elements); if (bad) return no(400, 7001, bad); r.versions.unshift({ version_id: next('version'), created_at: ago(0), data: JSON.stringify(body.elements), is_valid: true }); return answer(shown(r)); }
    if (what === 'POST /deployments') { if (!r.versions.some((v) => v.version_id === body.version_id)) return no(404, 7002, 'Version not found'); Object.assign(r, { live: body.version_id, since: ago(0) }); return answer(shown(r)); }
  }

  /* Aliases */
  if ((m = is(`GET ${G}/model_aliases`))) { paged(list('aliases', m[2])); return true; }
  if ((m = is(`(POST|PUT|DELETE) ${G}/model_aliases(?:/([\\w-]+))?`))) {
    const all = list('aliases', m[3]), a = all.find((x) => x.id === m[4]);
    if (m[1] !== 'POST' && !a) return no(404, 7002, 'Alias not found');
    if (m[1] === 'DELETE') { s.aliases[m[3]] = all.filter((x) => x !== a); return answer(a); }
    const bad = wrong(body, ['name', 'models', 'routing'], ['name', 'models']) ?? body.models.map((x) => wrong(x, ['model', 'providers'], ['model'])).find(Boolean) ?? (body.routing && wrong(body.routing, ['algorithm', 'mode']));
    if (bad) return no(400, 7001, bad);
    const made = { created_at: Date.now(), id: next('alias'), ...a, routing: null, ...body, updated_at: Date.now() };
    if (a) Object.assign(a, made); else all.push(made);
    return answer(made);
  }

  /* Domains */
  if ((m = is(`GET ${G}/custom-domains`))) { paged(list('domains', m[2])); return true; }
  if ((m = is(`POST ${G}/custom-domains`))) {
    const bad = wrong(body, ['domain', 'zone_id', 'minTLS'], ['domain', 'zone_id']);
    if (bad) return no(400, 7001, bad);
    const made = { hostname: body.domain, status: 'pending_dcv', created_at: Date.now(), modified_at: Date.now() };
    list('domains', m[2]).push(made);
    return answer({ ...made, cname_target: target(body.domain) });
  }
  if ((m = is(`(GET|DELETE) ${G}/custom-domains/([\\w.-]+)`))) {
    const all = list('domains', m[3]), d = all.find((x) => x.hostname === m[4]);
    if (!d) return no(404, 7002, 'Custom domain not found');
    if (m[1] === 'DELETE') s.domains[m[3]] = all.filter((x) => x !== d);
    return answer({ ...d, ...(m[1] === 'GET' ? { cname_target: target(d.hostname) } : {}) });
  }

  /* Credits */
  if (is(`GET ${A}/ai-gateway/billing/credit-balance`)) return answer(mine ? { balance: 8_412.37, first_topup_success: true, has_default_payment_method: true, payment_method: { brand: 'visa', last4: '4242' }, topup_config: { amount: 10_000, threshold: 2_500 } } : { balance: 0, first_topup_success: false, has_default_payment_method: false, payment_method: null, topup_config: { amount: 0, threshold: 0 } });
  if (is(`GET ${A}/ai-gateway/billing/usage-history`)) {
    const step = q.get('value_grouping_window') === 'day' ? DAY : DAY / 24, from = Math.floor(Number(q.get('start_time')) / step) * step, until = Number(q.get('end_time')), history = [];
    for (let t = from; mine && t < until; t += step) { const busy = 0.4 + Math.abs(Math.sin(t / DAY)) + (step === DAY ? 0 : Math.max(0, Math.sin(((t % DAY) / DAY) * Math.PI))); if (Math.sin(t / 7e6) > -0.7) history.push({ id: String(t), aggregated_value: Number((busy * (step === DAY ? 3.1 : 0.14)).toFixed(4)), start_time: t / 1000, end_time: (t + step) / 1000 }); }
    return answer({ history });
  }
  if (is(`GET ${A}/ai-gateway/billing/invoice-history`)) {
    const invoice = (n, days, amount, status, extra = {}) => ({ id: `ACME-${1000 + n}`, status, amount_due: amount, amount_paid: status === 'paid' ? amount : 0, amount_remaining: status === 'paid' ? 0 : amount, currency: 'usd', created: Math.floor((Date.now() - days * DAY) / 1000), description: 'AI Gateway credits', created_by: 'AI_GATEWAY', invoice_origin: 'auto', invoice_pdf: `https://invoices.example.com/ACME-${1000 + n}.pdf`, ...extra });
    const invoices = mine ? [invoice(6, 2, 10_500, 'open'), invoice(5, 19, 10_500, 'paid'), invoice(4, 47, 10_500, 'paid'), invoice(3, 83, 5_250, 'uncollectible'), invoice(2, 84, 21_000, 'paid', { invoice_origin: 'manual' }), invoice(1, 120, 5_250, 'draft', { id: null, invoice_pdf: null, invoice_origin: 'manual' })] : [];
    return answer({ invoices, pagination: { has_more: false, page: 1, per_page: 100, total_count: invoices.length } });
  }
  if (is(`GET ${A}/ai-gateway/billing/invoice-preview`)) return mine ? answer({ id: '', amount_due: 1_240, amount_paid: 0, amount_remaining: 1_240, currency: 'usd', status: 'draft', period_start: Math.floor((Date.now() - 12 * DAY) / 1000), period_end: Math.floor((Date.now() + 18 * DAY) / 1000), invoice_lines: [{ amount: 1_240, currency: 'usd', description: 'Usage above the credits', quantity: 1, period: { start: 0, end: 0 }, pricing: { unit_amount_decimal: '1240' } }] }) : no(404, 7002, 'No upcoming invoice');

  /* Prices of custom providers. The providers themselves are answered from the seeds. */
  const provider = (id) => db.products.get('ai-gateway/custom-providers')?.find((p) => p.id === id);
  if (is(`GET ${A}/ai-gateway/custom-providers/costs`)) { paged(mine ? s.prices.filter((p) => (p.account_provider_id ?? (p.slug === provider(q.get('account_provider_id'))?.slug && q.get('account_provider_id'))) === q.get('account_provider_id') && p.model_rule === (q.get('model_rule') ?? 'equals')).map(({ slug, ...p }) => ({ ...p, account_provider_id: q.get('account_provider_id') })) : []); return true; }
  if (is(`POST ${A}/ai-gateway/custom-providers/costs`)) {
    const bad = wrong(body, ['account_provider_id', 'model', 'model_rule', 'cost_in', 'cost_out', 'cost_type', 'enable', 'token_pricing'], ['account_provider_id', 'model']);
    if (bad) return no(400, 7001, bad);
    const made = { id: next('price'), model_rule: 'equals', cost_type: 'tokens', modified_at: ago(0), ...body };
    s.prices.push(made);
    return answer(made);
  }
  if ((m = is(`(GET|PATCH|DELETE) ${A}/ai-gateway/custom-providers/costs/([\\w-]+)`))) {
    const p = s.prices.find((x) => x.id === m[3]);
    if (!p) return no(404, 7002, 'Price not found');
    if (m[1] === 'GET') return answer(p);
    if (m[1] === 'DELETE') { s.prices = s.prices.filter((x) => x !== p); return answer(p); }
    // As Cloudflare describes it: a rule or a kind of cost that is left out becomes the default.
    return answer(Object.assign(p, { model_rule: 'equals', cost_type: 'tokens' }, body, { modified_at: ago(0) }));
  }
  return false;
}
