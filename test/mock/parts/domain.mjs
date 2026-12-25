// Snippets, URL normalization, security.txt, leaked password checks, APO, DNS settings and zone
// transfers. As strict as Cloudflare's documentation, so that a wrong request does not go unnoticed.
import { SEEDS } from '../seeds.mjs';

const CODE = {
  add_security_headers: `export default {
  async fetch(request) {
    const response = await fetch(request);
    const changed = new Response(response.body, response);

    changed.headers.set('content-security-policy', "frame-ancestors 'self'");
    changed.headers.set('referrer-policy', 'strict-origin-when-cross-origin');
    changed.headers.set('permissions-policy', 'camera=(), microphone=(), geolocation=()');
    changed.headers.delete('x-powered-by');
    return changed;
  },
};
`,
  redirect_old_blog: `const MOVED = {
  '/blog/hello-world': '/journal/first-post',
  '/blog/our-new-office': '/journal/office',
};

export default {
  async fetch(request) {
    const url = new URL(request.url);
    const target = MOVED[url.pathname] ?? '/journal';
    return Response.redirect(new URL(target, url).href, 301);
  },
};
`,
};
const DEFAULT = `export default {
  async fetch(request) {
    const url = new URL(request.url);
    for (const name of [...url.searchParams.keys()]) {
      if (name.startsWith('utm_')) url.searchParams.delete(name);
    }
    return fetch(new Request(url, request));
  },
};
`;
const RULES = [
  ['add_security_headers', '(http.request.uri.path.extension in {"html" "htm"}) or (ends_with(http.request.uri.path, "/"))', 'Agreed with the security team', true],
  ['redirect_old_blog', '(starts_with(http.request.uri.path, "/blog/"))', '', true],
  ['ab_test_checkout_button_colour_for_returning_visitors', '(http.cookie contains "returning=1" and lower(http.request.uri.path) contains "/checkout" and cf.bot_management.score gt 30)', 'Until the end of the month', false],
];
const clone = (v) => structuredClone(v);

function store(db, hex, daysAgo) {
  const zone = (id) => (db.extra[id] ??= {
    snippets: new Map(), rules: [], normalization: { type: 'rfc3986', scope: 'incoming' }, security: null, leaked: true, forms: [], apo: 'off',
    dns: { flatten_all_cnames: false, foundation_dns: false, multi_provider: false, secondary_overrides: false, nameservers: { type: 'cloudflare.standard' }, ns_ttl: 86_400, soa: { mname: 'ada.ns.example.net', rname: 'dns.example.net', refresh: 10_000, retry: 2400, expire: 604_800, min_ttl: 1800, ttl: 3600 }, zone_mode: 'standard' },
    outgoing: null, transfers: 'Disabled', incoming: null,
  });
  if (!db.extra) {
    db.extra = {};
    db.transfers = { peers: clone(SEEDS['transfers/peers']), acls: clone(SEEDS['transfers/acls']), tsigs: clone(SEEDS['transfers/tsigs']) };
    const main = zone(db.zones[0].id);
    main.snippets = new Map(SEEDS['snippets/snippets'].map((s) => [s.snippet_name, { ...s, file: 'main.js', code: CODE[s.snippet_name] ?? DEFAULT }]));
    main.rules = RULES.map(([snippet_name, expression, description, enabled], i) => ({ id: hex(`snippet rule ${i}`), snippet_name, expression, description, enabled, last_updated: daysAgo(i * 9 + 1) }));
    main.normalization = { type: 'cloudflare', scope: 'incoming' };
    main.security = { enabled: true, contact: ['mailto:security@example.com', 'https://example.com/report'], expires: daysAgo(-140), policy: ['https://example.com/security-policy'], preferred_languages: 'en, de', encryption: null, acknowledgments: null, canonical: ['https://example.com/.well-known/security.txt'], hiring: null };
    main.forms = clone(SEEDS['logins/detections']);
    main.apo = { enabled: true, cf: true, wordpress: true, wp_plugin: true, hostnames: ['example.com', 'www.example.com'], cache_by_device_type: false };
    main.outgoing = { id: db.zones[0].id, name: 'example.com.', peers: [db.transfers.peers[0].id], checked_time: daysAgo(0.1), last_transferred_time: daysAgo(1.4), created_time: daysAgo(80), soa_serial: 2_384_019_442 };
    main.transfers = 'Enabled';
  }
  return zone;
}

/** The fields of a multipart body: metadata, and the files by name. */
function parts(raw, type) {
  const boundary = /boundary=(.+)$/.exec(type)?.[1];
  const list = raw.toString('utf8').split(`--${boundary}`).slice(1, -1).map((p) => { const at = p.indexOf('\r\n\r\n'); return [p.slice(0, at), p.slice(at + 4, -2)]; });
  const metadata = list.find(([head]) => head.includes('name="metadata"'))?.[1];
  return { metadata: metadata && JSON.parse(metadata), files: list.filter(([head]) => head.includes('name="files"')).map(([head, text]) => [/filename="([^"]*)"/.exec(head)?.[1], text]) };
}

export default async function ({ is, A, Z, body, raw, headers, db, ok, fail, paged, res, hex, daysAgo }) {
  const zoneOf = store(db, hex, daysAgo);
  let m;
  const no = (status, code, message) => { fail(status, code, message); return true; };
  const yes = (result) => { ok(result); return true; };
  const free = (id) => db.zones.find((z) => z.id === id)?.plan.name.startsWith('Free');
  const extra = (value, allowed) => Object.keys(value ?? {}).find((k) => !allowed.includes(k));

  /* Snippets */
  if ((m = is(`GET ${Z}/snippets`))) { paged([...zoneOf(m[1]).snippets.values()].map(({ file: _f, code: _c, ...s }) => s)); return true; }
  if ((m = is(`(GET|PUT) ${Z}/snippets/snippet_rules`))) {
    const z = zoneOf(m[2]);
    if (m[1] === 'GET') return yes(z.rules);
    const strange = body?.rules?.map((r) => extra(r, ['snippet_name', 'expression', 'description', 'enabled'])).find(Boolean);
    if (!Array.isArray(body?.rules) || strange) return no(400, 1001, `could not parse snippet rules: unknown field "${strange}"`);
    if (body.rules.some((r) => !r.expression || r.description === null)) return no(400, 1001, 'a rule needs an expression');
    if (body.rules.some((r) => !z.snippets.has(r.snippet_name))) return no(400, 1002, 'a rule refers to a snippet that does not exist');
    if (new Set(body.rules.map((r) => r.snippet_name)).size !== body.rules.length) return no(400, 1003, 'a snippet can only be used by one rule');
    z.rules = body.rules.map((r) => { const old = z.rules.find((x) => ['snippet_name', 'expression', 'description', 'enabled'].every((k) => x[k] === r[k])); return old ?? { id: hex(`rule ${Math.random()}`), description: '', enabled: false, ...r, last_updated: new Date().toISOString() }; });
    return yes(z.rules);
  }
  if ((m = is(`GET ${Z}/snippets/(\\w+)/content`))) {
    const s = zoneOf(m[1]).snippets.get(m[2]);
    if (!s) return no(404, 1004, 'snippet not found');
    res.writeHead(200, { 'content-type': 'multipart/form-data; boundary=mock-snippet', 'cf-entrypoint': s.file });
    res.end(`--mock-snippet\r\nContent-Disposition: form-data; name="files"; filename="${s.file}"\r\nContent-Type: application/javascript+module\r\n\r\n${s.code}\r\n--mock-snippet--\r\n`);
    return true;
  }
  if ((m = is(`(PUT|DELETE) ${Z}/snippets/(\\w+)`))) {
    const z = zoneOf(m[2]), old = z.snippets.get(m[3]);
    if (m[1] === 'DELETE') {
      if (!old) return no(404, 1004, 'snippet not found');
      if (z.rules.some((r) => r.snippet_name === m[3])) return no(400, 1005, 'snippet is still used by a rule');
      z.snippets.delete(m[3]);
      return yes('');
    }
    if (free(m[2])) return no(403, 1006, 'snippets are not available on the plan of this zone');
    const { metadata, files } = parts(raw, headers['content-type'] ?? '');
    const main = files.find(([name]) => name === metadata?.main_module);
    if (!main) return no(400, 1007, 'main module is missing in files');
    if (Buffer.byteLength(main[1]) > 32 * 1024) return no(413, 1008, 'snippet is too large');
    const wrong = main[1].split('\n').findIndex((line) => line.includes('let let'));
    if (wrong >= 0) return no(400, 1009, `Uncaught SyntaxError: let is disallowed as a lexically bound name\n  at ${main[0]}:${wrong + 1}:9\n`);
    const now = new Date().toISOString();
    z.snippets.set(m[3], { snippet_name: m[3], created_on: old?.created_on ?? now, modified_on: now, file: main[0], code: main[1] });
    return yes({ snippet_name: m[3], created_on: old?.created_on ?? now, modified_on: now });
  }

  /* Small settings */
  if ((m = is(`(GET|PUT) ${Z}/url_normalization`))) {
    const z = zoneOf(m[2]);
    if (m[1] === 'GET') return yes(z.normalization);
    if (!['cloudflare', 'rfc3986'].includes(body?.type) || !['incoming', 'both', 'none'].includes(body?.scope)) return no(400, 10_015, 'type and scope are required');
    return yes((z.normalization = { type: body.type, scope: body.scope }));
  }
  if ((m = is(`(GET|PUT|DELETE) ${Z}/security-center/securitytxt`))) {
    const z = zoneOf(m[2]);
    if (m[1] === 'GET') return yes(z.security ?? {});
    if (m[1] === 'DELETE') { z.security = null; return yes(null); }
    if (raw.length > 2048) return no(413, 1101, 'request body too large');
    if (extra(body, ['enabled', 'contact', 'expires', 'encryption', 'acknowledgments', 'canonical', 'hiring', 'policy', 'preferred_languages'])) return no(400, 1102, 'unknown field');
    if (!body.contact?.length || !(Date.parse(body.expires) > Date.now())) return no(400, 1103, 'contact and an expiry in the future are required');
    z.security = { encryption: null, acknowledgments: null, canonical: null, hiring: null, policy: null, preferred_languages: '', ...body };
    return yes(null);
  }
  if ((m = is(`(GET|POST) ${Z}/leaked-credential-checks`))) {
    const z = zoneOf(m[2]);
    if (m[1] === 'POST') z.leaked = body.enabled === true;
    return yes({ enabled: z.leaked });
  }
  if ((m = is(`(GET|POST) ${Z}/leaked-credential-checks/detections`))) {
    const z = zoneOf(m[2]);
    if (db.noForms) return no(400, 10_020, 'custom detection locations are not available on the plan of this zone');
    if (m[1] === 'GET') return yes(z.forms.length ? z.forms : null);
    if (!body?.username) return no(400, 10_021, 'username is required');
    z.forms.push({ id: hex(`form ${Math.random()}`), ...body });
    return yes(z.forms.at(-1));
  }
  if ((m = is(`(PUT|DELETE) ${Z}/leaked-credential-checks/detections/(\\w+)`))) {
    const z = zoneOf(m[2]), at = z.forms.findIndex((f) => f.id === m[3]);
    if (at < 0) return no(404, 10_022, 'detection not found');
    if (m[1] === 'DELETE') { z.forms.splice(at, 1); return yes({}); }
    return yes((z.forms[at] = { id: m[3], ...body }));
  }
  if ((m = is(`(GET|PATCH) ${Z}/settings/automatic_platform_optimization`))) {
    const z = zoneOf(m[2]), known = typeof z.apo === 'object';
    if (m[1] === 'PATCH') {
      const { value } = body;
      if (value === 'off') { if (known) z.apo.enabled = false; }
      else if (!known && ['enabled', 'cf', 'wordpress', 'wp_plugin'].some((k) => value[k] === undefined)) return no(400, 1023, 'automatic platform optimization needs enabled, cf, wordpress and wp_plugin');
      else { const { recheck, ...rest } = value; z.apo = { ...(known ? z.apo : {}), ...rest, ...(recheck ? { wordpress: true, wp_plugin: true } : {}) }; }
    }
    return yes({ id: 'automatic_platform_optimization', value: z.apo, editable: !free(m[2]), modified_on: null });
  }

  /* DNS settings */
  if ((m = is(`(GET|PATCH) ${Z}/dns_settings`))) {
    const z = zoneOf(m[2]);
    if (m[1] === 'GET') return yes(z.dns);
    if ('flatten_all_cnames' in body && free(m[2])) return no(400, 1201, 'flattening all CNAME records is not available on the free plan');
    if (('soa' in body || 'ns_ttl' in body) && !db.enterprise) return no(400, 1202, 'changing the SOA record or the TTL of nameservers needs an Enterprise plan');
    z.dns = { ...z.dns, ...body };
    return yes(z.dns);
  }

  /* Zone transfers */
  if (db.noTransfers && is(`\\w+ (${A}|${Z})/secondary_dns/.*`)) return no(400, 1301, 'secondary DNS is not enabled for this account');
  if ((m = is(`(GET|POST) ${A}/secondary_dns/(peers|acls|tsigs)`))) {
    const list = db.transfers[m[3]];
    if (m[1] === 'GET') return yes(list);
    const allowed = { peers: ['name'], acls: ['name', 'ip_range'], tsigs: ['name', 'algo', 'secret'] }[m[3]];
    if (extra(body, allowed) || allowed.some((k) => !body?.[k])) return no(400, 1302, `${allowed.join(', ')} expected`);
    list.push({ id: hex(`${m[3]} ${Math.random()}`), ...body });
    return yes(list.at(-1));
  }
  if ((m = is(`(PUT|DELETE) ${A}/secondary_dns/(peers|acls|tsigs)/(\\w+)`))) {
    const list = db.transfers[m[3]], at = list.findIndex((x) => x.id === m[4]);
    if (at < 0) return no(404, 1303, 'not found');
    if (db.refusePut) return no(400, 1304, 'ip address is not allowed');
    if (m[1] === 'DELETE') { list.splice(at, 1); return yes({ id: m[4] }); }
    return yes((list[at] = { id: m[4], ...body }));
  }
  if ((m = is(`GET ${Z}/secondary_dns/outgoing/status`))) return yes(zoneOf(m[1]).transfers);
  if ((m = is(`POST ${Z}/secondary_dns/outgoing/(enable|disable|force_notify)`))) {
    const z = zoneOf(m[1]);
    if (m[2] === 'force_notify') return z.outgoing ? yes('OK') : no(400, 1305, 'no peers are linked');
    return yes((z.transfers = m[2] === 'enable' ? 'Enabled' : 'Disabled'));
  }
  if ((m = is(`POST ${Z}/secondary_dns/force_axfr`))) {
    const z = zoneOf(m[1]);
    if (!z.incoming) return no(400, 1306, 'no incoming transfer is set up');
    z.incoming = { ...z.incoming, checked_time: new Date().toISOString(), modified_time: new Date().toISOString(), soa_serial: z.incoming.soa_serial + 1 };
    return yes('OK');
  }
  if ((m = is(`(GET|POST|PUT|DELETE) ${Z}/secondary_dns/(incoming|outgoing)`))) {
    const z = zoneOf(m[2]), kind = m[3], now = z[kind];
    if (m[1] === 'POST' ? now : !now) return no(m[1] === 'POST' ? 409 : 404, 1307, now ? 'exists already' : 'zone transfer configuration not found');
    if (m[1] === 'GET') return yes(now);
    if (m[1] === 'DELETE') { z[kind] = null; return yes({ id: m[2] }); }
    const allowed = ['name', 'peers', ...(kind === 'incoming' ? ['auto_refresh_seconds'] : [])];
    if (extra(body, allowed) || allowed.some((k) => body[k] === undefined) || !body.name.endsWith('.')) return no(400, 1308, 'name, peers and the refresh time are required');
    return yes((z[kind] = { created_time: daysAgo(0), checked_time: null, soa_serial: 0, ...now, id: m[2], ...body }));
  }
  return false;
}
