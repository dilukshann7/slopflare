// Domain pages without Security and Rules: settings, cache, certificates, DNS, email routing and traffic.
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const wave = (i, base, seed) => Math.round(base * (1 + 0.45 * Math.sin((i + seed) / 3.8) + 0.18 * Math.sin((i * seed) / 1.7)));

const DEFAULTS = {
  tls_1_3: 'on', tls_client_auth: 'off', ssl_automatic_mode: 'custom', security_header: { strict_transport_security: { enabled: false, max_age: 0, include_subdomains: false, preload: false, nosniff: true } },
  speed_brain: 'on', early_hints: 'off', fonts: 'off', brotli: 'on', polish: 'lossless', webp: 'on', avif: 'off', server_side_exclude: 'on', http2: 'on', h2_prioritization: 'off', opportunistic_onion: 'on',
  max_upload: 100, origin_max_http_version: '2', ip_geolocation: 'on', pseudo_ipv4: 'off', response_buffering: 'off', true_client_ip_header: 'off', sort_query_string_for_cache: 'off',
  transformations: 'off', challenge_ttl: 1800,
};
const ENTERPRISE = ['response_buffering', 'true_client_ip_header', 'sort_query_string_for_cache'];
const PRO = ['polish', 'webp', 'avif', 'h2_prioritization'];

/** A rule that the configuration file of a Worker made. It can only be deleted here. */
const workerRule = (hex) => ({ id: hex(407), tag: hex(407), name: 'tickets', enabled: true, priority: 0, source: 'wrangler', matchers: [{ type: 'literal', field: 'to', value: 'tickets@example.com' }], actions: [{ type: 'worker', value: ['mail-handler'] }] });

const state = (db, hex, daysAgo) => (db.zonePart ??= {
  added: db.emailRules.push(workerRule(hex)),
  headers: {}, shield: { enabled: false, use_cloudflare_reporting_endpoint: true, use_connection_url_path: false },
  universal: true, paths: { 'argo/tiered_caching': 'off', 'argo/smart_routing': 'off' }, fallback: null, clearing: null,
  email: { 0: { enabled: true, status: 'ready', support_subaddress: false } },
  catchAll: { id: hex(405), tag: hex(405), name: 'Everything else', enabled: false, source: 'api', matchers: [{ type: 'all' }], actions: [{ type: 'drop' }] },
  inboxes: [{ id: hex(420), tag: hex(420), email: 'inbox@example.net', verified: daysAgo(10), created: daysAgo(11) }, { id: hex(421), tag: hex(421), email: 'new@example.net', verified: null, created: daysAgo(1) }],
  pending: [], scanned: null,
});

/** Managed Transforms: ID, whether it is on, and what it does not work together with. */
const HEADERS = {
  managed_request_headers: [['add_visitor_location_headers', true], ['add_true_client_ip_headers', false, 'remove_visitor_ip_headers'], ['remove_visitor_ip_headers', true, 'add_true_client_ip_headers'], ['add_client_certificate_headers', false], ['add_something_new_headers', false]],
  managed_response_headers: [['remove_x-powered-by_header', false], ['add_security_headers', false]],
};
const managedHeaders = (s) => {
  const all = Object.values(HEADERS).flat(), on = (id) => s.headers[id] ?? all.find((h) => h[0] === id)[1];
  return Object.fromEntries(Object.entries(HEADERS).map(([part, list]) => [part, list.map(([id, , against]) => ({ id, enabled: on(id), has_conflict: !!against && on(against), ...(against ? { conflicts_with: [against] } : {}) }))]));
};

const MX = (name) => [1, 2, 3].map((n) => ({ type: 'MX', name, content: `route${n}.mx.cloudflare.net`, priority: n * 23, ttl: 1 })).concat({ type: 'TXT', name, content: '"v=spf1 include:_spf.mx.cloudflare.net ~all"', ttl: 1 });

export default async function ({ is, Z, q, body, method, db, ok, fail, paged, hex, daysAgo, A }) {
  const s = state(db, hex, daysAgo);
  let m;
  const done = (answer) => { void answer; return true; };
  const zoneAt = (id) => db.zones.findIndex((z) => z.id === id);

  if ((m = is(`PATCH ${Z}`))) return done(ok(Object.assign(db.zones[zoneAt(m[1])], body)));
  if ((m = is(`DELETE ${Z}`))) { db.zones.splice(zoneAt(m[1]), 1); return done(ok({ id: m[1] })); }

  if ((m = is(`(GET|PATCH) ${Z}/settings/(\\w+)`))) {
    const [, , zoneId, id] = m;
    if (db.settings[id] === undefined) { if (DEFAULTS[id] === undefined) return false; db.settings[id] = structuredClone(DEFAULTS[id]); }
    const free = db.zones[zoneAt(zoneId)]?.plan.name.startsWith('Free');
    const editable = !ENTERPRISE.includes(id) && !(free && PRO.includes(id)) && id !== 'always_online';
    if (method === 'PATCH') {
      if (!editable) return done(fail(400, 1015, 'Not allowed to edit setting for this plan'));
      db.settings[id] = body.value;
      if (id === 'tls_1_3') db.settings['0rtt'] = 'off';
      if (id === '0rtt' && db.settings.tls_1_3 !== 'off') db.settings.tls_1_3 = body.value === 'on' ? 'zrt' : 'on';
    }
    return done(ok({ id, value: db.settings[id], editable, modified_on: null, ...(id === 'development_mode' && db.settings[id] === 'on' ? { time_remaining: 9000 } : {}), ...(id === 'ssl_automatic_mode' && db.settings[id] === 'auto' ? { next_scheduled_scan: new Date(Date.now() + 12 * DAY).toISOString() } : {}) }));
  }

  if (is(`GET ${Z}/ssl/universal/settings`)) return done(ok({ enabled: s.universal }));
  if (is(`PATCH ${Z}/ssl/universal/settings`)) { s.universal = body.enabled; return done(ok({ enabled: s.universal })); }
  if (is(`GET ${Z}/cache/cache_reserve_clear`)) return done(s.clearing ? ok(s.clearing) : fail(404, 1142, 'Unable to retrieve cache_reserve_clear setting value. The zone setting does not exist because you never performed a Cache Reserve Clear operation.'));
  if (is(`POST ${Z}/cache/cache_reserve_clear`)) { s.clearing = { id: 'cache_reserve_clear', start_ts: daysAgo(0.01), state: 'In-progress' }; return done(ok(s.clearing)); }
  if ((m = is(`(GET|PATCH) ${Z}/((?:argo|cache)/(\\w+))`))) {
    if (!['tiered_caching', 'smart_routing', 'cache_reserve', 'tiered_cache_smart_topology_enable'].includes(m[4])) return false;
    if (method === 'PATCH') { s.paths[m[3]] = body.value; s.changed = true; }
    if (s.paths[m[3]] === undefined) return done(fail(404, 1142, `Unable to retrieve ${m[4]} setting value. The zone setting does not exist because you have never written to it.`));
    return done(ok({ id: m[4], value: s.paths[m[3]], editable: true, modified_on: s.changed ? daysAgo(0) : null }));
  }

  if (is(`GET ${Z}/custom_hostnames/fallback_origin`)) return done(s.fallback ? ok(s.fallback) : fail(404, 1551, 'Resource not found'));
  if (is(`PUT ${Z}/custom_hostnames/fallback_origin`)) { s.fallback = { origin: body.origin, status: 'pending_deployment', errors: [], created_at: daysAgo(0), updated_at: daysAgo(0) }; return done(ok(s.fallback)); }

  if (is(`GET ${Z}/managed_headers`)) return done(ok(managedHeaders(s)));
  if (is(`PATCH ${Z}/managed_headers`)) {
    for (const [part, list] of Object.entries(body)) for (const { id, enabled } of list) {
      const now = managedHeaders(s)[part]?.find((h) => h.id === id);
      if (!now) return done(fail(400, 10_001, 'unknown managed transform'));
      if (enabled && now.has_conflict) return done(fail(400, 10_002, 'conflicts with another managed transform'));
      s.headers[id] = enabled;
    }
    return done(ok(managedHeaders(s)));
  }
  if (is(`GET ${Z}/page_shield`)) return done(ok({ ...s.shield, updated_at: daysAgo(3) }));
  // PUT replaces the configuration, so a property that the app forgets to send goes back to its default.
  if (is(`PUT ${Z}/page_shield`)) { s.shield = { use_cloudflare_reporting_endpoint: false, use_connection_url_path: true, ...body }; return done(ok({ ...s.shield, updated_at: daysAgo(0) })); }

  if (is(`GET ${Z}/dnssec`)) return done(ok(db.dnssec));
  if (is(`PATCH ${Z}/dnssec`)) {
    db.dnssec = body.status === 'active' ? { status: 'pending', flags: 257, algorithm: '13', key_type: 'ECDSAP256SHA256', digest_type: '2', digest_algorithm: 'SHA256', digest: 'ABCDEF0123456789ABCDEF0123456789ABCDEF0123456789ABCDEF0123456789', ds: 'example.com. 3600 IN DS 2371 13 2 ABCDEF0123456789ABCDEF0123456789ABCDEF0123456789ABCDEF0123456789', key_tag: 2371, public_key: 'oXiGYrSTO+LSCJ3mohc8EP+CzF9KxBj8/ydXJ22pKuZP3VAC3/Md/k7xZfz470CoRyZJ6gV6vml07IC3d8xqhA==' } : { status: 'disabled', ds: null };
    return done(ok(db.dnssec));
  }
  if ((m = is(`(?:GET|POST) ${Z}/dns_records(/.*)?`))) {
    const fresh = zoneAt(m[1]) === 3;
    const one = method === 'GET' && db.records.find((r) => m[2] === `/${r.id}`);
    if (one) return done(ok(one));
    if (m[2] === '/usage') return done(ok({ record_quota: 1000, record_usage: fresh ? s.pending.length : db.records.length }));
    if (m[2] === '/scan/trigger') { s.scanned = [['A', 'pending.example', '192.0.2.44'], ['CNAME', 'www.pending.example', 'pending.example'], ['MX', 'pending.example', 'mail.pending.example'], ['TXT', 'pending.example', '"v=spf1 mx ~all"']].map(([type, name, content], i) => ({ id: hex(`scan ${i}`), type, name, content, ttl: 1, proxied: false, proxiable: i < 2, ...(type === 'MX' ? { priority: 10 } : {}) })); return done(ok({})); }
    if (m[2] === '/scan/review' && method === 'GET') return done(ok(s.scanned ?? []));
    if (m[2] === '/scan/review') { s.pending.push(...body.accepts); s.scanned = null; return done(ok({ accepts: body.accepts, rejects: body.rejects })); }
    if (m[2] === '/batch') {
      const gone = (body.deletes ?? []).map((d) => d.id);
      db.records = db.records.filter((r) => !gone.includes(r.id));
      for (const p of body.patches ?? []) Object.assign(db.records.find((r) => r.id === p.id), p);
      const posts = (body.posts ?? []).map((r, i) => ({ id: hex(`batch ${db.records.length} ${i}`), proxiable: ['A', 'AAAA', 'CNAME'].includes(r.type), modified_on: daysAgo(0), ...r, content: r.content ?? Object.values(r.data).join(' ') }));
      if (posts.some((p) => db.records.some((r) => r.name === p.name && r.type === p.type && r.content === p.content))) return done(fail(400, 81058, 'An identical record already exists.'));
      db.records.unshift(...posts);
      return done(ok({ deletes: body.deletes ?? [], patches: body.patches ?? [], posts }));
    }
    if (!m[2] && method === 'GET') { const list = fresh ? s.pending : db.records; return done(paged(q.get('type') ? list.filter((r) => r.type === q.get('type')) : list)); }
    return false;
  }

  if ((m = is(`(\\w+) ${Z}/email/routing(/dns)?`))) {
    const at = zoneAt(m[2]), name = db.zones[at].name;
    const mail = (s.email[at] ??= { enabled: false, status: 'unconfigured', support_subaddress: false });
    if (m[3] && method === 'GET') return done(ok(MX(name)));
    if (m[3] && method === 'POST') Object.assign(mail, { enabled: true, status: 'ready' });
    if (m[3] && method === 'DELETE') Object.assign(mail, { enabled: false, status: 'unconfigured' });
    if (!m[3] && method === 'PATCH') Object.assign(mail, body);
    return done(ok({ id: hex(406), name, ...mail }));
  }
  if (is(`GET ${Z}/email/routing/rules/catch_all`)) return done(ok(s.catchAll));
  const allowed = (rule) => !rule.actions.some((a) => a.type === 'forward' && !s.inboxes.some((i) => i.verified && i.email === a.value[0]));
  // PUT replaces the rule, so a property that the app forgets to send really disappears.
  if (is(`PUT ${Z}/email/routing/rules/catch_all`)) { if (!allowed(body)) return done(fail(400, 2027, 'Destination address is not verified')); s.catchAll = { id: s.catchAll.id, tag: s.catchAll.tag, ...body }; return done(ok(s.catchAll)); }
  if (is(`POST ${Z}/email/routing/rules`)) { const rule = { id: hex(`rule ${db.emailRules.length}`), source: 'api', ...body }; db.emailRules.push(rule); return done(ok(rule)); }
  if ((m = is(`(GET|PUT|DELETE) ${Z}/email/routing/rules/(\\w+)`))) {
    const at = db.emailRules.findIndex((r) => r.id === m[3]);
    if (at < 0) return done(fail(404, 2020, 'Invalid rule operation: rule not found'));
    if (method === 'GET') return done(ok(db.emailRules[at]));
    if (method === 'DELETE') return done(ok(db.emailRules.splice(at, 1)[0]));
    if (!allowed(body)) return done(fail(400, 2027, 'Destination address is not verified'));
    db.emailRules[at] = { id: m[3], ...body };
    return done(ok(db.emailRules[at]));
  }
  if (is(`GET ${A}/email/routing/addresses`)) return done(paged(s.inboxes));
  if (is(`POST ${A}/email/routing/addresses`)) { const inbox = { id: hex(`inbox ${s.inboxes.length}`), email: body.email, verified: null, created: daysAgo(0) }; s.inboxes.push(inbox); return done(ok(inbox)); }
  if ((m = is(`DELETE ${A}/email/routing/addresses/(\\w+)`))) { s.inboxes = s.inboxes.filter((i) => i.id !== m[2]); return done(ok({ id: m[2] })); }
  return false;
}

export function graphql(query, variables, db) {
  const day = (ago) => new Date(Date.now() - ago * DAY).toISOString().slice(0, 10);
  if (query.includes('DomainsTraffic')) {
    return { viewer: { zones: variables.zones.map((zoneTag) => {
      const z = db.zones.findIndex((x) => x.id === zoneTag);
      return { zoneTag, days: z === 3 ? [] : Array.from({ length: 7 }, (_, i) => ({ dimensions: { date: day(6 - i) }, sum: { requests: wave(i * 3, 42_000 / (z + 1) ** 3, z + 2) } })) };
    }) } };
  }
  if (query.includes('ZoneRetention')) {
    const limit = (days) => ({ enabled: true, maxDuration: days * 86_400, notOlderThan: days * 86_400, maxPageSize: 10_000 });
    return { viewer: { zones: [{ settings: { hourly: limit(3), daily: limit(365) } }] } };
  }
  if (!query.includes('ZoneTraffic')) return undefined;
  if (db.zones.findIndex((z) => z.id === variables.zone) === 3) return { viewer: { zones: [{ groups: [] }] } };
  const hourly = query.includes('httpRequests1hGroups');
  const count = Number(query.match(/limit: (\d+)/)[1]);
  const share = (total, key, value, list) => list.map(([name, part]) => ({ [key]: name, [value]: Math.round(total * part) }));
  // The third hour is missing, as Cloudflare leaves out hours without requests.
  return { viewer: { zones: [{ groups: Array.from({ length: count }, (_, i) => {
    const requests = wave(i, hourly ? 5200 : 96_000, 2), pageViews = Math.round(requests / 9);
    const slot = hourly ? new Date(Math.floor(Date.now() / HOUR - (count - 1 - i)) * HOUR).toISOString().replace('.000', '') : day(count - 1 - i);
    return { dimensions: { slot }, uniq: { uniques: Math.round(requests / 14) }, sum: {
      requests, cachedRequests: Math.round(requests * 0.68), encryptedRequests: Math.round(requests * 0.97), bytes: requests * 31_000, cachedBytes: requests * 24_000, threats: i % 6, pageViews,
      countryMap: share(requests, 'clientCountryName', 'requests', [['LK', 0.34], ['IN', 0.22], ['US', 0.2], ['DE', 0.1], ['GB', 0.08], ['T1', 0.03], ['XX', 0.03]]),
      responseStatusMap: share(requests, 'edgeResponseStatus', 'requests', [[200, 0.82], [304, 0.09], [404, 0.05], [301, 0.03], [522, 0.01]]),
      contentTypeMap: share(requests, 'edgeResponseContentTypeName', 'requests', [['html', 0.21], ['js', 0.24], ['css', 0.12], ['png', 0.18], ['webp', 0.14], ['json', 0.08], ['empty', 0.03]]),
      browserMap: share(pageViews, 'uaBrowserFamily', 'pageViews', [['Chrome', 0.48], ['ChromeMobile', 0.21], ['MobileSafari', 0.17], ['Firefox', 0.08], ['Edge', 0.06]]),
    } };
  }).filter((_, i) => !hourly || i !== 2) }] } };
}
