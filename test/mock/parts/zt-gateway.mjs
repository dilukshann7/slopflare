// Gateway and devices of Zero Trust: policies, settings, locations, certificates, apps, profiles, checks, figures and logs. All of it is made up.
import { createHash } from 'node:crypto';
import { answer, chance, hours } from '../figures.mjs';
import { SEEDS } from '../seeds.mjs';

const md5 = (seed) => createHash('md5').update(`gateway ${seed}`).digest('hex');
const uuid = (seed) => md5(seed).replace(/^(.{8})(.{4}).(.{3}).(.{3})(.{12}).*$/, '$1-$2-4$3-8$4-$5');
const ago = (days) => new Date(Date.now() - days * 86_400_000).toISOString();
const rows = (db, path, id = path) => { if (!db.products.has(path)) db.products.set(path, structuredClone(SEEDS[id])); return db.products.get(path); };

/* ---------- Kinds of websites and apps ---------- */

const sub = (list) => Object.entries(list).map(([id, name]) => ({ id: Number(id), name, class: name === 'Child Abuse' ? 'blocked' : 'free', beta: false, description: name }));
const category = (id, name, list) => ({ id, name, class: 'free', beta: false, description: name, subcategories: sub(list) });
const CATEGORIES = [
  category(2, 'Adult Themes', { 67: 'Adult Themes', 125: 'Nudity', 133: 'Pornography' }), category(3, 'Business & Economy', { 75: 'Business', 89: 'Economy & Finance', 183: 'Cryptocurrency' }), category(7, 'Entertainment', { 100: 'Gaming', 121: 'Music', 164: 'Video Streaming', 122: 'News & Media' }), category(8, 'Gambling', { 99: 'Gambling' }),
  category(12, 'Internet Communication', { 77: 'Chat', 98: 'Forums', 126: 'P2P', 168: 'Webmail' }), category(17, 'Questionable Content', { 85: 'Deceptive Ads', 87: 'Drugs', 102: 'Hacking', 157: 'Militancy, Hate & Extremism' }), category(22, 'Shopping & Auctions', { 73: 'Auctions & Marketplaces', 88: 'Ecommerce', 148: 'Shopping' }), category(24, 'Society & Lifestyle', { 84: 'Dating & Relationships', 149: 'Social Networks', 158: 'Tobacco' }),
  category(26, 'Technology', { 95: 'File Sharing', 184: 'Artificial Intelligence', 145: 'Search Engines', 192: 'Remote Access' }), category(32, 'Security Risks', { 169: 'New Domains', 177: 'Newly Seen Domains', 128: 'Parked & For Sale Domains' }), category(4, 'Child Abuse', { 182: 'Child Abuse' }),
  category(21, 'Security threats', { 68: 'Anonymizer', 80: 'Command and Control & Botnet', 187: 'Compromised Domain', 83: 'Cryptomining', 117: 'Malware', 131: 'Phishing', 188: 'Potentially unwanted software', 134: 'Private IP Address', 151: 'Spam', 153: 'Spyware', 175: 'DNS Tunneling', 176: 'Domain Generation Algorithm', 178: 'Brand Embedding', 191: 'Scam' }),
];
const TYPES = { 25: 'Artificial Intelligence', 3: 'File Sharing', 4: 'Email', 9: 'Collaboration & Online Meetings', 12: 'Social Networking', 14: 'Development', 17: 'Productivity', 19: 'Video Streaming & Editing' };
const APPS = [[1001, 'Assistant One', 25, 'assistant-one.example.com', 3.4, 2.1], [1002, 'Assistant Two', 25, 'assistant-two.example.net', 4.1, 3.9], [1003, 'Dropfolder', 3, 'dropfolder.example.com', 3.8, -1], [1004, 'Big Send', 3, 'bigsend.example.org', 1.6, -1], [1005, 'Company Mail', 4, 'mail.example.com', 4.6, -1], [1006, 'Private Mail', 4, 'webmail.example.net', 2.9, -1], [1007, 'Team Chat', 9, 'chat.example.com', 4.4, 3.2], [1008, 'Meeting Room', 9, 'meet.example.org', 4.2, -1], [1009, 'Friends', 12, 'friends.example.net', 2.2, 1.4], [1010, 'Code Forge', 14, 'code.example.com', 4.8, 4.1], [1011, 'Notes and Boards', 17, 'boards.example.org', 3.9, -1], [1012, 'Clips', 19, 'clips.example.net', 2.7, -1]];
const MORE = Array.from({ length: 140 }, (_, i) => [2000 + i, `Business tool ${String(i + 1).padStart(3, '0')}`, 17, `tool-${i + 1}.example.org`, i % 4 ? 2 + (i % 30) / 10 : -1, -1]);
const DANGERS = [[117, 5], [131, 4], [151, 3], [153, 2], [80, 1]];

/* ---------- State ---------- */

const PEOPLE = ['ana@example.com', 'noor@example.com', 'sam@example.net', 'kit@example.net', 'reception@example.com', 'maximiliane.von-und-zu-beispielhausen@consulting.example.net'];
const ENTRIES = () => [{ address: '10.0.0.0/8' }, { address: '100.64.0.0/10' }, { address: '169.254.0.0/16', description: 'DHCP Unspecified' }, { address: '172.16.0.0/12' }, { address: '192.0.0.0/24' }, { address: '192.168.0.0/16' }, { address: '224.0.0.0/24' }, { address: '240.0.0.0/4' }, { address: '255.255.255.255/32', description: 'DHCP Broadcast' }, { address: 'fe80::/10', description: 'IPv6 Link Local' }, { address: 'fd00::/8' }, { address: 'ff01::/16' }, { address: 'ff02::/16' }, { address: 'ff03::/16' }, { address: 'ff04::/16' }, { address: 'ff05::/16' }];
const DOMAINS = () => ['intranet', 'internal', 'private', 'localdomain', 'domain', 'lan', 'home', 'host', 'corp', 'local', 'localhost', 'home.arpa', 'invalid', 'test'].map((suffix) => ({ suffix }));
const settings = (more = {}) => ({ allow_mode_switch: false, allow_updates: true, allowed_to_leave: true, auto_connect: 0, captive_portal: 180, disable_auto_fallback: false, dns_search_suffixes: [], enabled: true, exclude_office_ips: false, register_interface_ip_with_dns: true, sccm_vpn_boundary_support: false, service_mode_v2: { mode: 'warp' }, support_url: '', switch_locked: false, tunnel_protocol: 'masque', uninstall_protection: false, gateway_unique_id: md5('account'), ...more });

function setup(db) {
  if (db.ztGateway) return db.ztGateway;
  const mine = SEEDS['devices/profiles'][0].policy_id;
  return (db.ztGateway = {
    config: {
      activity_log: { enabled: true }, antivirus: { enabled_download_phase: true, enabled_upload_phase: false, fail_closed: false, notification_settings: null }, body_scanning: { inspection_mode: 'deep' }, tls_decrypt: { enabled: true }, protocol_detection: { enabled: true }, inspection: { mode: 'static' }, fips: { tls: false },
      block_page: { enabled: true, mode: 'customized_block_page', name: 'Acme', header_text: 'This website is not safe', footer_text: 'Ask the support team if you need it.', background_color: '#1f3b2d', logo_path: '', mailto_address: 'support@example.com', mailto_subject: 'Blocked website', suppress_footer: false, read_only: false, source_account: null, version: 4 },
      extended_email_matching: { enabled: false, read_only: false, version: 1 }, certificate: { id: rows(db, 'gateway/certificates', 'gateway/inspection')[0].id }, custom_certificate: null, sandbox: null, max_ttl_secs: null,
    },
    logging: { redact_pii: false, settings_by_rule_type: { dns: { log_all: true, log_blocks: false }, http: { log_all: true, log_blocks: false }, l4: { log_all: false, log_blocks: true } } },
    reviews: { approved_apps: [1005, 1007, 1010], in_review_apps: [1002], unapproved_apps: [1004], created_at: ago(200), updated_at: ago(3) },
    device: { disable_for_time: 10_800, gateway_proxy_enabled: true, gateway_udp_proxy_enabled: false, root_certificate_installation_enabled: true, use_zt_virtual_ip: true },
    stop: { disconnect: false, timestamp: '1970-01-01T00:00:00.000Z' },
    profiles: { default: settings({ default: true }), [mine]: settings({ switch_locked: true, auto_connect: 600, allowed_to_leave: false, support_url: 'https://support.example.com', dns_search_suffixes: [{ suffix: 'corp.example.com' }], lan_allow_minutes: 30, lan_allow_subnet_size: 24 }) },
    lists: { default: { exclude: ENTRIES(), include: [], fallback: [...DOMAINS(), { suffix: 'corp.example.com', dns_server: ['10.0.0.53', '10.0.0.54'], description: 'Names of the head office' }] }, [mine]: { exclude: [], include: [{ address: '10.0.0.0/16', description: 'Office network' }, { host: 'acme-lab.cloudflareaccess.com' }], fallback: DOMAINS() } },
    tags: { [SEEDS['devices/devices'][0].id]: { location: 'head-office', team: 'finance' } },
    gone: new Set(),
  });
}

/* ---------- Devices ---------- */

const checksOf = (device) => (SEEDS['devices/posture'] ?? []).filter((c) => !c.match?.length || c.match.some((m) => m.platform === device.device_type)).map((c, i) => {
  const success = chance(`${device.id} ${c.id}`) > 0.3, outside = ['intune', 'sentinelone_s2s'].includes(c.type);
  const found = { disk_encryption: { encrypted: success, disks: ['C'] }, firewall: { enabled: success }, os_version: { version: success ? '10.0.26200' : '10.0.19045' }, application: { running: success, path: c.input?.path }, serial_number: { serial_number: device.serial_number }, intune: { compliance_status: success ? 'compliant' : 'noncompliant' }, sentinelone_s2s: { active_threats: success ? 0 : 2, infected: !success } }[c.type];
  return { outside, rule_id: c.id, rule_name: c.name, description: c.description, type: c.type, success, error: success ? '' : 'The value does not match', schedule: c.schedule, input: c.input, check: found, device_id: device.id, registration_id: uuid(`registration ${device.id} 0`), timestamp: ago(0.01 + i * 0.02), user_email: device.last_seen_user.email, access: success ? [] : [uuid('app')], gateway: [] };
});
const registrationsOf = (s, device) => Array.from({ length: device.active_registrations ?? 0 }, (_, i) => ({ id: uuid(`registration ${device.id} ${i}`), key: 'made-up-key', key_type: 'secp256r1', registration_type: 'warp', tunnel_type: i ? 'wireguard' : 'masque', created_at: ago(120 - i * 60), updated_at: ago(1), last_seen_at: ago(0.01 + i), revoked_at: null, deleted_at: null, virtual_ipv4: `100.96.0.${10 + i + Math.floor(chance(device.id) * 200)}`, virtual_ipv6: '2606:4700:cf1:1000::a', device: { id: device.id, name: device.name, client_version: device.client_version }, user: i ? { id: uuid('second'), email: 'kit@example.net', name: 'Kit' } : device.last_seen_user, policy: profileOf(device) })).filter((r) => !s.gone.has(r.id));
const profileOf = (device) => (device.device_type === 'windows' && device.name.startsWith('OLD') ? { id: SEEDS['devices/profiles'][2].policy_id, name: SEEDS['devices/profiles'][2].name, default: false, deleted: false, updated_at: ago(9) } : { id: uuid('default profile'), name: 'Default', default: true, deleted: false, updated_at: ago(30) });

const NULLS = (value, path = '') => (value === null ? path : typeof value === 'object' ? Object.entries(value).map(([k, v]) => NULLS(v, path ? `${path}.${k}` : k)).find(Boolean) : undefined);
const ADDRESS = /^[\d.]+\/\d{1,2}$|^[\da-f:]+\/\d{1,3}$/i;

export default async function ({ is, A, q, body, db, ok, fail }) {
  if (!db.accounts?.length) return false;
  let m;
  const s = setup(db), yes = (v, info) => { ok(v, info); return true; }, no = (...a) => { fail(...a); return true; };
  if (db.refuseGateway?.test(is('.*')?.[0] ?? '')) return no(403, 10000, 'Authentication error');
  const paged = (list) => { const per = Number(q.get('per_page') ?? 25), page = Number(q.get('page') ?? 1); return yes(list.slice((page - 1) * per, page * per), { page, per_page: per, count: list.length }); };

  /* ---------- Settings ---------- */
  if (is(`GET ${A}/gateway/categories`)) return yes(CATEGORIES);
  if (is(`GET ${A}/gateway/app_types`)) return yes([...Object.entries(TYPES).map(([id, name]) => ({ id: Number(id), name, description: name, created_at: ago(900) })), ...[...APPS, ...MORE].map(([id, name, type]) => ({ id, name, application_type_id: type, created_at: ago(400) }))]);
  if (is(`GET ${A}/gateway/configuration`)) return yes({ settings: s.config, created_at: ago(500), updated_at: ago(2) });
  if (is(`PATCH ${A}/gateway/configuration`)) {
    const odd = NULLS({ ...body.settings, max_ttl_secs: 1 });
    if (odd || 'version' in (body.settings.block_page ?? {})) return no(400, 2009, `invalid settings: ${odd ?? 'block_page.version is read only'}`);
    // A group is replaced as a whole.
    Object.assign(s.config, body.settings);
    return yes({ settings: s.config });
  }
  if (is(`GET ${A}/gateway/logging`)) return yes(s.logging);
  if (is(`PUT ${A}/gateway/logging`)) { s.logging = { redact_pii: false, settings_by_rule_type: { dns: { log_all: false, log_blocks: false }, http: { log_all: false, log_blocks: false }, l4: { log_all: false, log_blocks: false } }, ...body }; return yes(s.logging); }
  if (is(`GET ${A}/gateway/apps/review_status`)) return yes(s.reviews);
  if (is(`PUT ${A}/gateway/apps/review_status`)) { if (!body.approved_apps || !body.in_review_apps || !body.unapproved_apps) return no(400, 2010, 'all three lists are required'); Object.assign(s.reviews, body, { updated_at: ago(0) }); return yes(s.reviews); }
  if (is(`GET ${A}/resource-library/applications`)) {
    const words = (q.get('search') ?? '').toLowerCase(), limit = Number(q.get('limit') ?? 25), at = Number(q.get('cursor') ?? 0), status = (id) => (s.reviews.approved_apps.includes(id) ? 'approved' : s.reviews.in_review_apps.includes(id) ? 'in_review' : s.reviews.unapproved_apps.includes(id) ? 'unapproved' : 'unreviewed');
    const found = [...APPS, ...MORE].filter(([, name, , host]) => `${name} ${host}`.toLowerCase().includes(words)).sort(([, a], [, b]) => a.localeCompare(b));
    return yes(found.slice(at, at + limit).map(([id, name, type, host, score, ai]) => ({ id, name, human_id: name.toUpperCase().replaceAll(' ', '_'), application_type: TYPES[type], hostnames: [host, `cdn.${host}`, `login.${host}`], support_domains: [], supported: ['GATEWAY'], application_confidence_score: score, gen_ai_score: ai, review_status: status(id) })), { count: limit, page: 0, per_page: limit, total_count: found.length, ...(at + limit < found.length ? { cursor: String(at + limit) } : {}) });
  }

  /* ---------- Policies ---------- */
  const rules = rows(db, 'gateway/rules'), wrong = (r) => (!r.name || !r.action || r.filters?.length !== 1 ? 'name, action and one filter are required' : NULLS({ ...r, schedule: r.schedule ?? {}, expiration: r.expiration ?? {} }) ? 'a value must not be null' : r.expiration && ('expired' in r.expiration || !r.expiration.expires_at) ? 'expiration is not valid' : r.schedule && !['dns', 'dns_resolver'].includes(r.filters[0]) ? 'schedule is only for dns' : r.rule_settings?.block_page_enabled !== undefined && !(r.filters[0] === 'dns' && r.action === 'block') ? 'block_page_enabled is only for dns block rules' : rules.some((x) => x.precedence === r.precedence && x.id !== r.id) ? 'precedence is already in use' : /unknown_field/.test(r.traffic) ? 'the expression has an unknown field: unknown_field' : undefined);
  if (is(`POST ${A}/gateway/rules`)) {
    const made = { id: uuid(`rule ${body.name} ${rules.length}`), description: '', traffic: '', identity: '', device_posture: '', enabled: false, rule_settings: {}, version: 1, created_at: ago(0), updated_at: ago(0), ...body };
    if (wrong(made)) return no(400, 2019, wrong(made));
    rules.push(made);
    return yes(made);
  }
  if (is(`PATCH ${A}/gateway/rules`)) {
    if (!Array.isArray(body) || body.some((b) => !rules.some((r) => r.id === b.id))) return no(400, 2020, 'unknown rule');
    for (const b of body) Object.assign(rules.find((r) => r.id === b.id), b, { updated_at: ago(0) });
    if (new Set(rules.map((r) => r.precedence)).size !== rules.length) return no(400, 2021, 'precedence is already in use');
    return yes(rules);
  }
  if ((m = is(`(PUT|PATCH) ${A}/gateway/rules/([\\w-]+)`))) {
    const at = rules.findIndex((r) => r.id === m[3]), old = rules[at];
    if (at < 0) return no(404, 2022, 'rule not found');
    if (m[1] === 'PATCH' && Object.keys(body).some((k) => !['name', 'description', 'precedence', 'enabled'].includes(k))) return no(400, 2023, 'only name, description, precedence and enabled can be patched');
    const next = m[1] === 'PATCH' ? { ...old, ...body } : { ...body, id: old.id, created_at: old.created_at, version: old.version + 1 };
    if (m[1] === 'PUT' && wrong(next)) return no(400, 2019, wrong(next));
    rules[at] = { ...next, updated_at: ago(0) };
    return yes(rules[at]);
  }
  if ((m = is(`POST ${A}/gateway/rules/([\\w-]+)/reset_expiration`))) { const r = rules.find((x) => x.id === m[2]); if (!r?.expiration?.duration) return no(400, 2024, 'the rule has no duration'); r.expiration = { ...r.expiration, expired: false, expires_at: new Date(Date.now() + r.expiration.duration * 60_000).toISOString() }; r.enabled = true; return yes(r); }

  /* ---------- Locations and certificates ---------- */
  const places = rows(db, 'gateway/locations');
  if ((m = is(`GET ${A}/gateway/locations/([\\w-]+)`))) { const l = places.find((x) => x.id === m[2]); return l ? yes(l) : no(404, 2030, 'location not found'); }
  if (is(`POST ${A}/gateway/locations`)) { const made = { id: md5(`place ${body.name} ${places.length}`), client_default: false, ecs_support: false, dns64_enabled: false, doh_subdomain: md5(body.name).slice(0, 10), ip: `2001:db8:53::${md5(body.name).slice(0, 4)}`, ipv4_destination: '192.0.2.36', ipv4_destination_backup: '192.0.2.46', dns_destination_ips_id: '0e4a32c6-6fb8-4858-9296-98f51631e8e6', max_ttl: { mode: 'inherit' }, created_at: ago(0), updated_at: ago(0), ...body }; places.unshift(made); return yes(made); }
  if ((m = is(`PUT ${A}/gateway/locations/([\\w-]+)`))) {
    const at = places.findIndex((l) => l.id === m[2]), old = places[at];
    if (at < 0) return no(404, 2030, 'location not found');
    if (body.client_default) for (const l of places) l.client_default = false;
    const { doh_subdomain, ip, ipv4_destination, ipv4_destination_backup, created_at } = old;
    places[at] = { client_default: false, dns64_enabled: false, ecs_support: false, max_ttl: { mode: 'inherit' }, networks: [], endpoints: old.endpoints, ...body, id: old.id, doh_subdomain, ip, ipv4_destination, ipv4_destination_backup, created_at, updated_at: ago(0) };
    return yes(places[at]);
  }
  const certificates = rows(db, 'gateway/certificates', 'gateway/inspection');
  if (is(`GET ${A}/gateway/certificates`)) { for (const c of certificates) { if (c.binding_status === 'pending_deployment' && Date.now() > c.ready) c.binding_status = 'available'; if (c.binding_status === 'pending_deletion' && Date.now() > c.ready) c.binding_status = 'inactive'; c.in_use = c.id === s.config.certificate?.id && c.binding_status === 'available'; } return yes(certificates); }
  if (is(`POST ${A}/gateway/certificates`)) { const made = { id: uuid(`certificate ${certificates.length} ${body.validity_period_days}`), type: 'gateway_managed', binding_status: 'inactive', in_use: false, issuer_org: 'Cloudflare, Inc.', fingerprint: md5(`print ${certificates.length}`), expires_on: ago(-body.validity_period_days), created_at: ago(0), updated_at: ago(0), uploaded_on: ago(0) }; certificates.unshift(made); return yes(made); }
  if ((m = is(`(GET|DELETE) ${A}/gateway/certificates/([\\w-]+)`))) {
    const at = certificates.findIndex((c) => c.id === m[3]);
    if (at < 0) return no(404, 2040, 'certificate not found');
    if (m[1] === 'GET') return yes({ ...certificates[at], certificate: '-----BEGIN CERTIFICATE-----\nbWFkZSB1cA==\n-----END CERTIFICATE-----\n' });
    if (certificates[at].binding_status !== 'inactive') return no(400, 2041, 'deactivate the certificate first');
    return yes(certificates.splice(at, 1)[0]);
  }
  if ((m = is(`POST ${A}/gateway/certificates/([\\w-]+)/(activate|deactivate)`))) { const c = certificates.find((x) => x.id === m[2]); c.binding_status = m[3] === 'activate' ? 'pending_deployment' : 'pending_deletion'; c.ready = Date.now() + 3000; return yes(c); }

  /* ---------- Settings and profiles of devices ---------- */
  if (is(`GET ${A}/devices/settings`)) return yes(s.device);
  if (is(`PATCH ${A}/devices/settings`)) { Object.assign(s.device, body); return yes(s.device); }
  if (is(`GET ${A}/devices/resilience/disconnect`)) return yes(s.stop);
  if (is(`POST ${A}/devices/resilience/disconnect`)) { s.stop = { disconnect: body.disconnect, timestamp: new Date().toISOString() }; return yes(s.stop); }
  const profiles = rows(db, 'devices/policy', 'devices/profiles'), own = (id) => { const row = profiles.find((p) => p.policy_id === id); return row && { ...settings(), ...s.profiles[id], ...row, ...(s.profiles[id] ?? {}) }; }, lists = (id) => (s.lists[id] ??= { exclude: ENTRIES(), include: [], fallback: DOMAINS() });
  if ((m = is(`(GET|PATCH) ${A}/devices/policy(?:/([\\w-]{36}))?`))) {
    const id = m[3] ?? 'default', now = id === 'default' ? s.profiles.default : own(id);
    if (!now) return no(404, 2050, 'device settings policy not found');
    if (m[1] === 'PATCH') {
      if (id === 'default' && ['name', 'match', 'enabled', 'precedence'].some((k) => k in body)) return no(400, 2051, 'the default policy has no such field');
      s.profiles[id] = { ...(s.profiles[id] ?? {}), ...body };
      if (id !== 'default') Object.assign(profiles.find((p) => p.policy_id === id), Object.fromEntries(['name', 'description', 'match', 'precedence', 'enabled'].filter((k) => k in body).map((k) => [k, body[k]])));
      for (const k of ['lan_allow_minutes', 'lan_allow_subnet_size']) if (s.profiles[id][k] === null) delete s.profiles[id][k];
    }
    const next = id === 'default' ? s.profiles.default : own(id), l = lists(id);
    return yes({ ...next, ...(l.include.length ? { include: l.include } : { exclude: l.exclude }), fallback_domains: l.fallback });
  }
  if ((m = is(`(GET|PUT|DELETE) ${A}/devices/policy(?:/([\\w-]{36}))?/(exclude|include|fallback_domains)`))) {
    const l = lists(m[3] ?? 'default'), name = m[4] === 'fallback_domains' ? 'fallback' : m[4];
    if (m[1] === 'PUT') {
      if (!Array.isArray(body) || (name !== 'fallback' && body.some((e) => !!e.address === !!e.host || (e.address && !ADDRESS.test(e.address))))) return no(400, 2052, 'every entry needs an address in CIDR format or a host');
      l[name] = body;
      // A profile has only one of the two lists.
      if (name === 'include' && body.length) l.exclude = [];
      if (name === 'exclude') l.include = [];
    }
    if (m[1] === 'DELETE') { if (name === 'fallback') l.fallback = DOMAINS(); else { l.exclude = ENTRIES(); l.include = []; } }
    return yes(l[name]);
  }

  /* ---------- Single devices ---------- */
  const devices = rows(db, 'devices/physical-devices', 'devices/devices');
  if ((m = is(`(GET|PATCH) ${A}/devices/physical-devices/([\\w-]+)`))) {
    const d = devices.find((x) => x.id === m[3]);
    if (!d) return no(404, 2060, 'device not found');
    if (m[1] === 'PATCH') s.tags[d.id] = body.tags;
    return yes({ ...d, active_registrations: registrationsOf(s, d).length, tags: s.tags[d.id] ?? {}, last_seen_registration: { policy: profileOf(d) } });
  }
  if ((m = is(`GET ${A}/devices/physical-devices/([\\w-]+)/posture/check`))) { const d = devices.find((x) => x.id === m[2]); return paged(d ? checksOf(d).filter((c) => c.outside === (q.get('posture_category') === 'integration')).map(({ outside: _outside, ...c }) => c) : []); }
  if (is(`GET ${A}/devices/registrations`) && q.get('device.id')) { const d = devices.find((x) => x.id === q.get('device.id')); return yes(d ? registrationsOf(s, d) : [], { count: 1, cursor: '' }); }
  if ((m = is(`DELETE ${A}/devices/registrations/([\\w-]+)`))) { s.gone.add(m[2]); return yes(null); }
  if (is(`GET ${A}/devices/registrations/([\\w-]+)/override_codes`)) return yes(s.device.disable_for_time ? { disable_for_time: { 1: '4821903', 3: '7715260' } } : { disable_for_time: {} });
  if (is(`POST ${A}/devices/override_codes`)) return yes({ code: 'made-up-uninstall-code' });
  if (is(`GET ${A}/devices/logs/posture`)) {
    if (!q.get('since') || !q.get('until')) return no(400, 2070, 'since and until are required');
    const all = devices.flatMap((d) => [0, 1, 2].flatMap((day) => checksOf(d).map((c, i) => ({ id: uuid(`log ${d.id} ${c.rule_id} ${day}`), timestamp: ago(day + 0.02 + i * 0.05 + chance(d.id) * 0.3), registration_id: c.registration_id, device: { id: d.id, name: d.name, device_type: d.device_type, manufacturer: d.manufacturer, model: d.model, os_version: d.os_version, serial_number: d.serial_number, version: d.client_version }, posture: { id: c.rule_id, name: c.rule_name, type: c.type, success: c.success, check: c.check, input: c.input, access_apps: c.type === 'disk_encryption' ? { [uuid('app wiki')]: [uuid('policy staff'), uuid('policy contractors')], [uuid('app mail')]: [uuid('policy staff')] } : {}, gateway_policies: [] }, user: d.last_seen_user }))));
    return paged(all.filter((e) => e.timestamp >= q.get('since') && e.timestamp <= q.get('until') && (!q.get('device_id') || e.device.id === q.get('device_id')) && (!q.get('rule_id') || e.posture.id === q.get('rule_id')) && (!q.get('os') || e.device.device_type === q.get('os')) && (!q.get('result') || String(e.posture.success) === q.get('result'))).sort((a, b) => (a.timestamp < b.timestamp ? 1 : -1)));
  }

  /* ---------- Device tests ---------- */
  const near = (p50, k) => ({ p50, p90: Math.round(p50 * (1.4 + k)), p95: Math.round(p50 * (1.9 + k)), p99: Math.round(p50 * (3.2 + k)) });
  if ((m = is(`GET ${A}/dex/(http|traceroute)-tests/(\\w+)/percentiles`))) return yes(m[2] === 'http' ? { resourceFetchTimeMs: near(420, 0), serverResponseTimeMs: near(180, 0.2), dnsResponseTimeMs: near(24, 0.4) } : { roundTripTimeMs: near(38, 0), packetLossPct: { p50: 0, p90: 0.4, p95: 1.2, p99: 6 }, hopsCount: near(9, 0) });
  if (is(`GET ${A}/dex/fleet-status/over-time`)) {
    const from = Date.parse(q.get('from')), to = Date.parse(q.get('to')), step = Math.max(300_000, Math.round((to - from) / 24)), at = Array.from({ length: Math.floor((to - from) / step) }, (_, i) => from + i * step), stamp = (t) => new Date(t).toISOString().replace('T', ' ').replace(/\.\d+Z$/, '+00');
    return yes({ deviceStats: { uniqueDevicesTotal: 71, byMode: [], byStatus: at.flatMap((t, i) => [['connected', 44 + Math.round(12 * Math.sin(i / 4))], ['disconnected', 12 - Math.round(5 * Math.sin(i / 4))], ...(i % 5 ? [['paused', 1 + (i % 3)]] : [])].map(([value, uniqueDevicesTotal]) => ({ timestamp: stamp(t), value, uniqueDevicesTotal }))) } });
  }
  if (is(`GET ${A}/dex/warp-change-events`)) return yes(q.get('page') === '1' ? PEOPLE.slice(1, 4).map((user_email, i) => ({ device_id: devices[i].id, hostname: devices[i].name, user_email, toggle: 'off', timestamp: ago(0.05 + i * 0.2) })) : [], { page: 1, per_page: 50, count: 3, total_count: 3, total_pages: 1 });
  return false;
}

/* ---------- Figures and logs ---------- */

const [MALWARE, FINANCE, WEBMAIL, SSH, , INSIDE, CUSTOMERS] = SEEDS['gateway/rules'], PLACES = SEEDS['gateway/locations'];
const BAD = [['login-check.phishing.example.net', 9], ['cdn.malware.example.org', 6], ['ads.tracker.example.net', 4], ['free-prizes.example.org', 2], ['update.spyware.example.net', 1]], GOOD = [['www.example.com', 40], ['api.example.com', 31], ['mail.example.com', 22], ['fonts.example.net', 17], ['code.example.com', 9], ['news.example.org', 6]];
const LANDS = [['LK', 60], ['SG', 18], ['DE', 9], ['US', 5]];
/** Shares out a number, the same way every time. */
const spread = (n, list) => { const all = list.reduce((x, [, w]) => x + w, 0); return list.map(([name, w]) => [name, Math.round((n * w) / all)]).filter(([, x]) => x); };

let counted;
const figures = () => (counted ??= hours().flatMap(({ t, busy }) => {
  const n = (what, base) => Math.max(1, Math.round(base * busy * (0.8 + 0.4 * chance(`${what} ${t}`)))), place = LANDS[Math.floor(chance(`land ${t}`) * 4)][0], at = PLACES[Math.floor(chance(`place ${t}`) * PLACES.length)], who = PEOPLE[Math.floor(chance(`who ${t}`) * PEOPLE.length)], out = [], put = (set, count, d, v = {}) => out.push({ set, t, n: count, d, v });
  for (const [name, x] of spread(n('dns good', 6500), GOOD)) put('dns', x, { queryName: name, resolverDecision: name === 'mail.example.com' ? 10 : 5, policyId: name === 'mail.example.com' ? INSIDE.id : '', policyName: name === 'mail.example.com' ? INSIDE.name : '', srcIpCountry: place, locationId: at.id, locationName: at.name });
  for (const [name, x] of spread(n('dns bad', 306), BAD)) put('dns', x, { queryName: name, resolverDecision: chance(name) > 0.4 ? 3 : 9, policyId: MALWARE.id, policyName: MALWARE.name, srcIpCountry: place, locationId: at.id, locationName: at.name });
  for (const [id, x] of spread(n('kind', 306), DANGERS)) put('kinds', x, { categoryId: id, resolverDecision: 3 });
  put('people', 1, { email: who, resolverDecision: 'blockedByCategory' }, { queries: n('people', 40) });
  for (const [name, x] of spread(n('web good', 2600), GOOD)) put('web', x, { httpHost: name, action: 'allow', ruleId: name === 'code.example.com' ? FINANCE.id : '', email: who, srcIpCountry: place });
  put('web', n('web block', 74), { httpHost: BAD[Math.floor(chance(`bad ${t}`) * 3)][0], action: 'block', ruleId: CUSTOMERS.id, email: who, srcIpCountry: place });
  put('web', n('web isolate', 31), { httpHost: 'webmail.example.net', action: 'isolate', ruleId: WEBMAIL.id, email: who, srcIpCountry: place });
  for (const [name, x] of spread(n('data', 900), GOOD)) put('data', x, { httpHost: name }, { bodyBytesRcvd: x * 48_000, bodyBytesSent: x * 6100, filesScanned: Math.round(x / 9), avBlockedFiles: chance(`virus ${name} ${t}`) > 0.995 ? 1 : 0, isolatedRequests: name === 'www.example.com' ? n('isolated', 31) : 0 });
  put('network', n('net good', 940), { action: 'allow', ruleId: '', destinationIp: '192.0.2.10', destinationPort: 443, detectedProtocol: 'tls', email: who, dstIpCountry: place });
  put('network', n('net bad', 12), { action: 'block', ruleId: SSH.id, destinationIp: '10.0.8.14', destinationPort: 22, detectedProtocol: 'ssh', email: who, dstIpCountry: 'LK' });
  for (const [id, , type] of APPS.slice(0, 11)) if (chance(`app ${id} ${t}`) > 0.5) put('apps', 1, { applicationId: id, applicationTypeId: type }, { requests: n(`app ${id}`, 900 / (id - 1000)), bodyBytesSent: n(`sent ${id}`, 4e7 / (id - 1000)), bodyBytesRcvd: n(`got ${id}`, 9e7 / (id - 1000)), users: 0 });
  return out;
}));
// People cannot be added up over the hours, so each app says it once.
const apps = () => { const last = new Set(); return figures().filter((f) => f.set === 'apps').map((f) => { const first = !last.has(f.d.applicationId); last.add(f.d.applicationId); return { ...f, v: { ...f.v, users: first ? 26 - (f.d.applicationId - 1000) * 2 : 0 } }; }); };

const VIRTUAL = SEEDS['networks/virtual-networks'][0].id, ENDPOINT = '203.0.113.7';
let entries;
/** Single entries of the last three days, closer together the newer they are. */
const logs = () => (entries ??= Array.from({ length: 340 }, (_, i) => {
  const t = Date.now() - 40_000 - Math.round((i / 340) ** 2 * 3 * 86_400_000), who = i % 7 === 3 ? 'non_identity@acme-lab.cloudflareaccess.com' : PEOPLE[i % PEOPLE.length], device = SEEDS['devices/devices'][i % 4].id, bad = i % 6 === 2, common = { email: who, deviceId: who.startsWith('non_') ? '' : device, sourceIp: ENDPOINT, sourceInternalIp: '', coloName: i % 3 ? 'CMB' : 'SIN' };
  const name = (bad ? BAD[Math.floor(i / 6) % 3] : GOOD[i % GOOD.length])[0], entry = (set, d) => ({ set, t, n: 1, v: {}, d: { ...common, ...d } }), odd = i % 20 === 7;
  return [
    entry('dns-log', { queryId: uuid(`query ${i}`), queryName: odd ? 'nas.corp.example.net' : name, queryTypeName: ['A', 'AAAA', 'HTTPS'][i % 3], resolverDecision: odd ? 'overrideApplied' : bad ? 'blockedByCategory' : 'allowedOnNoPolicyMatch', blocked: bad || odd ? 1 : 0, overridden: odd ? 1 : 0, policyId: odd ? INSIDE.id : bad ? MALWARE.id : '', location: PLACES[i % PLACES.length].id, sourceCountryCode: 'LK', resolvedIps: bad ? ['0.0.0.0'] : [`192.0.2.${i % 200}`], cnames: i % 5 ? [] : [`edge.${name}`], responseCode: i % 31 === 5 ? 3 : 0, responseTimeMs: 4 + (i % 40), isResponseCached: i % 2, queryCategoryIds: bad ? [131, 151] : [75], matchedCategoryIds: bad ? [131] : [], queryApplicationNames: name === 'mail.example.com' ? ['Company Mail'] : [], protocol: i % 3 ? 'https' : 'udp', customResolverAddress: '' }),
    entry('web-log', { requestId: md5(`request ${i}`), sessionId: md5(`session ${i}`), action: bad ? 'block' : i % 9 === 4 ? 'isolate' : 'allow', ruleId: bad ? CUSTOMERS.id : i % 9 === 4 ? WEBMAIL.id : '', httpMethod: i % 4 ? 'GET' : 'POST', httpHost: name, url: `https://${name}/${bad ? 'upload?folder=customers-2026' : 'news/today'}`, httpStatusCode: bad ? 403 : 200, referer: i % 4 ? '' : `https://${name}/`, userAgent: 'Mozilla/5.0 (made up)', categoryIds: bad ? [131] : [75], applicationIds: name === 'mail.example.com' ? [1005] : [], isIsolated: 0, blockedFileName: i % 24 === 2 ? 'invoice.zip' : '', blockedFileReason: i % 24 === 2 ? 'avScan' : 'none', uploadMatchedDlpProfiles: bad ? [SEEDS['dlp/profiles'][0].id] : [], downloadMatchedDlpProfiles: [], uploadedFileNames: bad ? ['customers.xlsx'] : [], downloadedFileNames: [], sourceCountry: 'LK', destinationIp: '192.0.2.10', destinationCountry: 'SG', untrustedCertificateAction: 'none', redirectTargetUri: '' }),
    entry('net-log', { sessionId: md5(`connection ${i}`), action: bad ? 'block' : 'allow', ruleId: bad ? SSH.id : '', transport: 'tcp', detectedProtocol: bad ? 'ssh' : 'tls', sni: bad ? '' : name, destinationIp: bad ? '10.0.8.14' : `192.0.2.${i % 200}`, destinationPort: bad ? 22 : 443, destinationCountry: bad ? '' : 'SG', overrideIp: '', overridePort: 0, sourcePort: 50_000 + i, sourceCountry: 'LK', categoryIds: [], applicationIds: [], virtualNetworkId: VIRTUAL }),
  ];
}).flat());

export function graphql(query, variables, db) {
  if (!/^\s*query Gateway(Details|Extra|Hits|Policy|Place|Apps|Log)\b/.test(query)) return undefined;
  const mine = variables.account === db.accounts[0].id && !db.gatewayQuiet, of = (set) => () => figures().filter((f) => f.set === set);
  const log = (set) => () => logs().filter((f) => f.set === set).map((f) => (db.gatewayHidden ? { ...f, d: { ...f.d, email: 'REDACTED', deviceId: 'REDACTED', sourceIp: 'REDACTED' } } : f)), people = () => of('people')().map((f) => (db.gatewayHidden ? { ...f, d: { ...f.d, email: 'REDACTED' } } : f));
  return answer(query, variables, {
    gatewayResolverQueriesAdaptiveGroups: of('dns'), gatewayResolverByCategoryAdaptiveGroups: of('kinds'), gatewayL7RequestsAdaptiveGroups: of('web'), gatewayL4SessionsAdaptiveGroups: of('network'), cf1GatewayDns1hGroups: people, cf1GatewayDns1dGroups: people, cf1GatewayHttpRawGroups: of('data'), shadowIt1hGroups: apps,
    cf1GatewayDnsLogs: log('dns-log'), cf1GatewayRequestLogs: log('web-log'), cf1GatewaySessionLogs: log('net-log'),
  }, mine);
}
