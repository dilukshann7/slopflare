// Network, Brand protection, pay per crawl, certificate alerts, and the parts of small products that the generic answers do not know.
import { LOGOS, MAP_IPS, matches, PICTURES, REGIONS, WATCHED } from '../rare.mjs';

export default async function ({ is, A, Z, method, path, q, body, db, ok, fail, send, hex, daysAgo }) {
  if (!/\/(magic|pcaps|rulesets\/phases\/magic_transit|addressing|brand-protection|pay-per-crawl|ct|web3|keyless_certificates|custom_ns|regional_tiered_cache)\b/.test(path)) return false;
  const done = () => true;
  // Only the first account and the domain example.com have these products.
  const mine = path.includes(db.accounts[0].id), first = path.includes(db.zones[0].id);
  const s = (db.rare ??= {
    watched: structuredClone(WATCHED), matches: { 4101: matches(4101), 4102: [] }, logos: structuredClone(LOGOS), pictures: { 71: structuredClone(PICTURES) }, next: 4103,
    crawl: null, signature: null, stripe: null, ct: {}, regionalCache: 'off', terms: 'Terms of pay per crawl\n\n1. These terms are made up for tests.\n2. Cloudflare collects the money and pays it out every month.',
  });
  let m;

  if (path.startsWith('/accounts/') && !mine) {
    if (/\/(magic|pcaps|rulesets)\b/.test(path)) return done(fail(400, 1012, 'This account is not entitled to use this product'));
    if (/\/addressing\/(prefixes|address_maps)/.test(path)) return done(ok([]));
    if (/\/brand-protection\//.test(path)) return done(fail(403, 10000, 'Authentication error'));
    if (/\/custom_ns/.test(path)) return done(fail(400, 1005, 'Custom nameservers are not available on your plan'));
  }
  if (path.startsWith('/zones/') && !first) {
    if (/\/(web3|keyless_certificates|addressing)\b/.test(path)) return done(fail(400, 1012, 'This domain is not entitled to use this product'));
    if (/\/pay-per-crawl\/can_be_enabled/.test(path)) return done(ok({ can_be_enabled: false, enabled: false, id: db.zones[1].id }));
  }

  // Cloudflare asks for hostnames and ports here. Its exact words are not documented, so these are made up.
  const named = /\/custom_ns$/.test(path) ? 'ns_name' : /\/regional_hostnames$/.test(path) ? 'hostname' : /\/web3\/hostnames$/.test(path) ? 'name' : /\/keyless_certificates(\/\w+)?$/.test(path) ? 'host' : undefined;
  if (named && (method === 'POST' || method === 'PATCH')) {
    const problem = (body[named] !== undefined || method === 'POST') && !/^(\*\.)?([a-z0-9_]([a-z0-9_-]*[a-z0-9_])?\.)+[a-z][a-z0-9-]*[a-z0-9]$/i.test(body[named]) ? named : body.port !== undefined && !(Number.isInteger(body.port) && body.port >= 1 && body.port <= 65_535) ? 'port' : undefined;
    if (problem) return done(fail(400, 1001, `Invalid request: ${problem} is not valid`));
  }

  /* ---------- Networks ---------- */

  const rows = (list) => db.products.get(list) ?? [];
  // Cloudflare answers 404 until there is a first rule.
  if (is(`GET ${A}/rulesets/phases/magic_transit/entrypoint`) && db.products.get('rulesets/phases/magic_transit/entrypoint')?.length === 0) return done(fail(404, 10003, 'could not find entrypoint ruleset in the "magic_transit" phase'));
  if ((m = is(`(PUT) ${A}/magic/ipsec_tunnels/(\\w+)`))) {
    // Cloudflare keeps the key if the request has none.
    const row = rows('magic/ipsec_tunnels').find((r) => r.id === m[3]);
    if (!row) return done(fail(404, 1002, 'Tunnel not found'));
    const { psk, ...rest } = body;
    for (const k of Object.keys(row)) if (!['id', 'psk_metadata', 'created_on', 'allow_null_cipher'].includes(k)) delete row[k];
    Object.assign(row, rest, { modified_on: daysAgo(0) }, psk ? { psk_metadata: { last_generated_on: daysAgo(0) } } : {});
    return done(ok({ modified: true, modified_ipsec_tunnel: row }));
  }
  if ((m = is(`POST ${A}/magic/ipsec_tunnels/(\\w+)/psk_generate`))) {
    const row = rows('magic/ipsec_tunnels').find((r) => r.id === m[2]);
    if (row) row.psk_metadata = { last_generated_on: daysAgo(0) };
    return done(ok({ ipsec_tunnel_id: m[2], psk: 'made-up-pre-shared-key', psk_metadata: { last_generated_on: daysAgo(0) } }));
  }
  if ((m = is(`PATCH ${A}/addressing/prefixes/(\\w+)/bgp/prefixes/(\\w+)`))) {
    const row = rows(`addressing/prefixes/${m[2]}/bgp/prefixes`).find((r) => r.id === m[3]);
    if (!row || Object.keys(body).join() !== 'on_demand' || Object.keys(body.on_demand).join() !== 'advertised') return done(fail(400, 1100, 'Only the advertisement can be changed here'));
    Object.assign(row.on_demand, { advertised: body.on_demand.advertised, advertised_modified_at: daysAgo(0) });
    return done(ok(row));
  }
  if ((m = is(`GET ${A}/addressing/address_maps/(\\w+)`))) return done(ok({ ...rows('addressing/address_maps').find((r) => r.id === m[2]), ips: MAP_IPS, memberships: [] }));
  if (is(`GET ${A}/addressing/regional_hostnames/regions`)) return done(ok(REGIONS));

  /* ---------- Brand protection, whose newer endpoints answer without the usual wrapper ---------- */

  const B = `${A}/cloudforce-one/v2/brand-protection`;
  if (is(`GET ${B}/domain/queries`)) return done(ok(s.watched));
  const unknown = (list) => (body.string_matches === undefined || !body.tag ? 'tag and string_matches are required' : list.some((w) => w.query_tag === body.tag) ? 'A query with this tag already exists' : undefined);
  if (is(`POST ${B}/domain/queries`)) {
    const problem = unknown(s.watched);
    if (problem) return done(fail(400, 1000, problem));
    const query_id = s.next++;
    s.watched.unshift({ query_id, query_tag: body.tag, parameters: { string_matches: body.string_matches }, scan: body.scan_matches ?? false, created: daysAgo(0), updated: daysAgo(0) });
    s.matches[query_id] = [];
    return done(send(200, { success: true, message: 'Query created', query_id }));
  }
  if ((m = is(`(PATCH|DELETE) ${B}/domain/queries/(\\d+)`))) {
    const found = s.watched.find((w) => String(w.query_id) === m[3]);
    if (!found) return done(fail(404, 1001, 'Query not found'));
    if (m[1] === 'DELETE') s.watched = s.watched.filter((w) => w !== found);
    else {
      const problem = unknown(s.watched.filter((w) => w !== found));
      if (problem) return done(fail(400, 1000, problem));
      if (JSON.stringify(body.string_matches) !== JSON.stringify(found.parameters.string_matches)) s.matches[found.query_id] = [];
      // Leaving scan_matches out sets it back.
      Object.assign(found, { query_tag: body.tag, parameters: { string_matches: body.string_matches }, scan: body.scan_matches ?? false, updated: daysAgo(0) });
    }
    return done(send(200, { success: true, message: 'Done', query_id: found.query_id }));
  }
  const part = (list) => { const from = Number(q.get('offset') ?? 0); return { matches: list.slice(from, from + Number(q.get('limit') ?? 50)), total: list.length }; };
  if (is(`GET ${B}/domain/matches`)) {
    const answer = part(s.matches[q.get('query_id')] ?? []);
    if (q.get('include_domain_id') !== 'true') answer.matches = answer.matches.map(({ domain_id: _id, ...r }) => r);
    return done(send(200, { ...answer, daily_limit: null }));
  }
  if ((m = is(`POST ${B}/queries/(\\d+)/matches/(\\d+)/(dismiss|undismiss)`))) {
    const found = s.matches[m[2]]?.find((r) => String(r.domain_id) === m[3]);
    if (!found) return done(fail(404, 1001, 'Match not found'));
    found.dismissed = m[4] === 'dismiss';
    return done(send(200, { success: true, result: { dismissed: found.dismissed, domain_id: found.domain_id, query_id: Number(m[2]) } }));
  }
  if (is(`GET ${B}/logo/queries`)) return done(send(200, s.logos));
  if (is(`POST ${B}/logo/queries`)) {
    if (!body.tag || !/^data:image\/(png|jpeg);base64,/.test(body.image_data ?? '') || !(body.similarity_threshold >= 0 && body.similarity_threshold <= 1)) return done(fail(400, 1000, 'Invalid logo query'));
    const id = s.next++;
    s.logos.unshift({ id, tag: body.tag, similarity_threshold: body.similarity_threshold, uploaded_at: daysAgo(0), r2_path: 'made/up/new.png' });
    return done(send(200, { success: true, message: 'Logo query created', query_id: id }));
  }
  if ((m = is(`DELETE ${B}/logo/queries/(\\d+)`))) { s.logos = s.logos.filter((l) => String(l.id) !== m[2]); return done(send(200, { success: true, message: 'Deleted' })); }
  if (is(`GET ${B}/logo/matches`)) return done(send(200, part(s.pictures[q.get('query_id')] ?? [])));

  /* ---------- Pay per crawl ---------- */

  if (is(`GET ${Z}/pay-per-crawl/can_be_enabled`)) return done(ok({ can_be_enabled: true, enabled: !!s.crawl?.enabled, id: db.zones[0].id }));
  if ((m = is(`(GET|POST|PATCH) ${Z}/pay-per-crawl/configuration`))) {
    if (m[1] === 'GET') return done(s.crawl ? ok(s.crawl) : fail(404, 1001, 'No configuration found'));
    if (m[1] === 'POST' && (s.crawl || ['enabled', 'price_usd_microcents', 'bot_overrides'].some((k) => body[k] === undefined))) return done(fail(400, 1000, 'Invalid configuration'));
    if (m[1] === 'PATCH' && !s.crawl) return done(fail(404, 1001, 'No configuration found'));
    if ((body.price_usd_microcents ?? 0) % 100_000) return done(fail(400, 1000, 'Invalid price'));
    s.crawl = { ...s.crawl, ...body };
    return done(ok(s.crawl));
  }
  if (is(`GET ${A}/pay-per-crawl/publisher/stripe`)) return done(s.stripe ? ok(s.stripe) : fail(404, 1001, 'No Stripe account'));
  if (is(`GET ${A}/pay-per-crawl/terms/signature`)) return done(ok(s.signature));
  if (is(`GET ${A}/pay-per-crawl/terms`)) return done(ok({ id: hex('terms'), body: s.terms }));

  /* ---------- Small settings ---------- */

  if ((m = is(`(GET|PATCH) ${Z}/ct/alerting`))) {
    const now = (s.ct[m[2]] ??= { enabled: false });
    if (m[1] === 'PATCH') { if (typeof body.enabled !== 'boolean') return done(fail(400, 1000, 'enabled is required')); Object.assign(now, body); }
    return done(ok(now));
  }
  if ((m = is(`(GET|PATCH) ${Z}/cache/regional_tiered_cache`))) { if (m[1] === 'PATCH') s.regionalCache = body.value; return done(ok({ id: 'tc_regional', value: s.regionalCache, editable: true, modified_on: daysAgo(4) })); }
  return false;
}

export function graphql(query) {
  if (!query.includes('magicTransitTunnelHealthChecksAdaptiveGroups')) return undefined;
  const state = { office_1: 1, office_2: 0.62, frankfurt_dc: 1, warehouse_bgp: 1, branch_oslo: 0.999, branch_lisbon: 0 };
  return { viewer: { accounts: [{ magicTransitTunnelHealthChecksAdaptiveGroups: Object.entries(state).map(([tunnelName, tunnelState]) => ({ avg: { tunnelState }, dimensions: { tunnelName } })) }] } };
}
