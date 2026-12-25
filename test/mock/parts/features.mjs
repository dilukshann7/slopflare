// Figures of Web Analytics, the rules that turn lists of redirects on, and what the products cannot answer from their definition alone.
// Tests set `db.features` to { rum: 'refused' | 'unknown' | 'partly', redirects: 'refused' | 'broken' }, or `db.redirectRules` to null for an account without any rule.
const REDIRECTS = 'http_request_redirect';
const wave = (i, base, seed) => Math.round(base * (1 + 0.35 * Math.sin((i + seed) / 2.1) + 0.12 * Math.sin((i * (seed + 3)) / 1.7)));

export default async function ({ is, A, path, body, method, db, ok, fail, send, hex }) {
  const state = db.features ?? {};
  let m;
  if (is('POST /graphql') && body.query.includes('SiteFigures')) {
    const refuse = (message) => { send(200, { data: null, errors: [{ message, path: ['viewer'] }] }); return true; };
    if (state.rum === 'refused') return refuse('not authorized for that account');
    if (state.rum === 'unknown' || (state.rum === 'partly' && /WebVitals|refererHost/.test(body.query))) return refuse('unknown field "groups"');
    return false;
  }

  // The marketing list is in use, and the one for the old shop was turned off.
  const rule = (n, name, enabled) => ({ id: hex(`redirect rule ${n}`), version: '1', action: 'redirect', expression: `http.request.full_uri in $${name}`, description: name, enabled, ref: hex(`redirect rule ${n}`), last_updated: '2026-11-02T09:00:00Z', action_parameters: { from_list: { name, key: 'http.request.full_uri' } } });
  if (db.redirectRules === undefined) db.redirectRules = { id: hex('redirect set'), name: 'default', kind: 'root', phase: REDIRECTS, version: '3', rules: [rule(1, 'marketing_redirects', true), rule(2, 'old_shop_addresses', false)] };
  if (path.includes('/rulesets') && is(`\\w+ ${A}/rulesets/.*`)) {
    if (state.redirects === 'refused') return fail(403, 10_000, 'Authentication error'), true;
    if (state.redirects === 'broken') return fail(400, 7003, 'This is a made-up outage.'), true;
    if (is(`GET ${A}/rulesets/phases/${REDIRECTS}/entrypoint`)) return db.redirectRules ? ok(db.redirectRules) : fail(404, 10_003, 'could not find entrypoint ruleset in the http_request_redirect phase'), true;
    // Like Cloudflare, this replaces every rule.
    if (is(`PUT ${A}/rulesets/phases/${REDIRECTS}/entrypoint`)) { db.redirectRules = { id: hex('redirect set'), kind: 'root', phase: REDIRECTS, version: '1', rules: body.rules.map((r, i) => ({ id: hex(`new redirect rule ${i}`), ...r })) }; return ok(db.redirectRules), true; }
    if (is(`POST ${A}/rulesets/(\\w+)/rules`)) { db.redirectRules.rules.push({ id: hex(`added redirect rule ${db.redirectRules.rules.length}`), ...body }); return ok(db.redirectRules), true; }
    if ((m = is(`PATCH ${A}/rulesets/(\\w+)/rules/(\\w+)`))) {
      const at = db.redirectRules.rules.findIndex((r) => r.id === m[3]);
      if (at < 0) return fail(404, 10_001, 'could not find rule'), true;
      db.redirectRules.rules[at] = { id: m[3], ...body };
      return ok(db.redirectRules), true;
    }
  }

  // This PUT takes only the switch and keeps the rest, unlike the others.
  if ((m = is(`PUT ${A}/stream/live_inputs/(\\w+)/outputs/(\\w+)`))) {
    const row = db.products.get(`stream/live_inputs/${m[2]}/outputs`)?.find((r) => r.uid === m[3]);
    return row ? ok(Object.assign(row, { enabled: body.enabled })) : fail(404, 10_003, 'Output not found'), true;
  }
  if (method === 'GET' && is(`GET ${A}/ai-search/tokens`)) return ok([{ id: '6f1c2d3e-0a1b-4c2d-8e3f-5a6b7c8d9e0f', name: 'AI Search service token', enabled: true, legacy: false }], { page: 1, per_page: 100, count: 1, total_count: 1 }), true;
  return false;
}

const TOP = {
  requestPath: [['/', 0.31], ['/pricing', 0.17], ['/blog/how-we-moved-our-whole-shop-in-one-weekend', 0.12], ['/docs/getting-started', 0.09], ['/contact', 0.05], ['/careers', 0.03]],
  refererHost: [['', 0.46], ['www.google.com', 0.27], ['news.example.org', 0.11], ['social.example.net', 0.08], ['partner-with-a-long-name.example.com', 0.03]],
  countryName: [['LK', 0.34], ['IN', 0.22], ['US', 0.2], ['DE', 0.1], ['GB', 0.08], ['XX', 0.02]],
  deviceType: [['desktop', 0.55], ['mobile', 0.41], ['tablet', 0.04]],
};

export function graphql(query, v) {
  if (!query.includes('SiteFigures')) return undefined;
  const answer = (groups) => ({ viewer: { accounts: [{ groups }] } });
  // Every site has its own size, and example.net has no visits yet.
  const size = parseInt(v.site.slice(0, 2), 16);
  if (size % 4 === 3) return answer([]);
  const base = 60 + size * 3;
  if (query.includes('rumWebVitals')) return answer([{ quantiles: { largestContentfulPaintP75: 1_840_000 + size * 4000, interactionToNextPaintP75: 264_000, cumulativeLayoutShiftP75: 0.043 } }]);
  const from = Date.parse(v.start), days = (Date.parse(v.end) - from) / 86_400_000;
  const by = Object.keys(TOP).find((name) => query.includes(`value: ${name}`));
  if (by) return answer(TOP[by].map(([value, share]) => ({ count: Math.round(base * days * 24 * share), sum: { visits: Math.round(base * days * 11 * share) }, dimensions: { value } })));
  const hourly = query.includes('datetimeHour'), step = hourly ? 3_600_000 : 86_400_000;
  // Leaves some out on purpose, as Cloudflare does when nobody came.
  const slots = Array.from({ length: Math.ceil((Date.parse(v.end) - from) / step) }, (_, i) => i).filter((i) => !hourly || i % 9 !== 4);
  return answer(slots.map((i) => { const count = wave(i, hourly ? base : base * 24, 4); return { count, sum: { visits: Math.round(count * 0.46) }, dimensions: { value: new Date(from + i * step).toISOString().replace('.000', '').slice(0, hourly ? undefined : 10) } }; }));
}
