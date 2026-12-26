// The rules that turn lists of redirects on, and what the products cannot answer from their definition alone.
// Tests set `db.features` to { redirects: 'refused' | 'broken' }, or `db.redirectRules` to null for an account without any rule.
const REDIRECTS = 'http_request_redirect';

export default async function ({ is, A, path, body, method, db, ok, fail, send, hex }) {
  const state = db.features ?? {};
  let m;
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
