/**
 * Made-up rows by product, as "<section>/<product>", or "<section>/<product>/child" for nested lists.
 * People, companies and hosts are invented: only names and addresses that are reserved for examples.
 */
import { createHash } from 'node:crypto';
import { PAGE, PAGES, TAGS } from './access.mjs';
import * as shield from './api-shield.mjs';
import { LISTS } from './email-security.mjs';
import { MCP_PORTALS, MCP_SERVERS } from './mcp.mjs';
import { MEMBERS, PEOPLE, PERMISSION_GROUPS, TEAMS } from './members.mjs';
import { ACCOUNT_TOKENS } from './tokens.mjs';
import { RARE } from './rare.mjs';
import { start as zeroTrust } from './zerotrust.mjs';

const DAY = 86_400_000;
const ZERO_TRUST = zeroTrust();
const hex = (seed) => createHash('md5').update(`seed ${seed}`).digest('hex');
/** The same IDs that server.mjs gives to its domains, tunnels and Workers. */
const mock = (seed) => createHash('md5').update(`mock ${seed}`).digest('hex');
const uuid = (seed) => hex(seed).replace(/^(.{8})(.{4}).(.{3}).(.{3})(.{12}).*$/, '$1-$2-4$3-8$4-$5');
const ago = (days) => new Date(Date.now() - days * DAY).toISOString();
const ahead = (days) => ago(-days);
const dated = (created, changed) => ({ created_at: ago(created), updated_at: ago(changed) });
const on = (created, changed) => ({ created_on: ago(created), modified_on: ago(changed) });

const COM = mock(3), NET = mock(4), ORG = mock(5);
const PEM = '-----BEGIN CERTIFICATE-----\nMIIBszCCAVmgAwIBAgIUMadeUpForTestsOnlyNotARealCertificate0wCgYIKoZI\n-----END CERTIFICATE-----';

/* ---------- Compute ---------- */

const queue = (name, producers, consumers, days, settings = {}) => ({
  queue_id: hex(`queue ${name}`), queue_name: name, ...on(days, days / 3), producers_total_count: producers, consumers_total_count: consumers,
  producers: Array.from({ length: Math.min(producers, 2) }, (_, i) => ({ type: 'worker', script: ['api-gateway', 'image-resizer'][i] })),
  consumers: consumers ? [{ consumer_id: hex(`consumer ${name}`), type: 'worker', script: 'nightly-report', settings: { batch_size: 10, max_retries: 3 } }] : [],
  settings: { delivery_delay: 0, delivery_paused: false, message_retention_period: 345_600, ...settings },
});

// The published schema says script_name, but Cloudflare answers with script.
const consumer = (n, script, days, settings = {}, dead_letter_queue = '') => ({ consumer_id: hex(`consumer ${n}`), queue_name: 'emails', type: script ? 'worker' : 'http_pull', ...(script ? { script } : {}), dead_letter_queue, created_on: ago(days), settings: { batch_size: 10, max_retries: 3, retry_delay: 0, ...(script ? { max_concurrency: null, max_wait_time_ms: 5000 } : { visibility_timeout_ms: 30_000 }), ...settings } });
const searcher = (id, type, source, status, days, seen, extra = {}) => ({ id, type, source, status, paused: false, enable: true, namespace: 'help-centre', last_activity: seen === null ? null : ago(seen), created_at: ago(days), modified_at: ago(days / 2), cache: true, chunk: true, chunk_size: 256, chunk_overlap: 10, max_num_results: 10, embedding_model: '@cf/qwen/qwen3-embedding-0.6b', ai_search_model: null, source_params: null, ...extra });

const customerWorker = (id, tags, from, created, changed) => ({ dispatch_namespace: 'production', ...on(created, changed), script: { id, tag: hex(`customer worker ${id}`), tags, handlers: ['fetch'], has_modules: true, has_assets: false, compatibility_date: '2026-10-01', compatibility_flags: ['nodejs_compat'], last_deployed_from: from, usage_model: 'standard', logpush: false, ...on(created, changed) } });
const placementEvent = (n, name, message, hours) => ({ instance_id: uuid(`instance ${n}`), event: { id: uuid(`event ${n}`), name, message, time: ago(hours / 24), type: 'Error', details: {}, statusChange: {} } });

const workflow = (name, script_name, class_name, started, counts) => ({
  id: uuid(`workflow ${name}`), name, script_name, class_name, ...on(started === null ? 1 : started + 90, 12), triggered_on: started === null ? null : ago(started),
  instances: { complete: 0, errored: 0, paused: 0, queued: 0, running: 0, terminated: 0, waiting: 0, ...counts },
});
const run = (n, status, trigger_source, started, took) => ({
  id: uuid(`run ${n}`), workflow_id: uuid('workflow order-fulfilment'), version_id: uuid('version 4'), status, trigger_source,
  ...on(started, started), started_on: status === 'queued' ? null : ago(started), ended_on: took === null ? null : ago(started - took),
});

/* ---------- Storage ---------- */

const database = (name, scheme, host, port, db, user, days, extra = {}) => ({
  id: hex(`hyperdrive ${name}`), name, ...on(days, days / 4), origin: { scheme, host, port, database: db, user }, caching: { disabled: false, max_age: 60, stale_while_revalidate: 15 },
  mtls: {}, origin_connection_limit: 60, ...extra,
});
const secret = (name, status, scopes, comment, days) => ({ id: hex(`secret ${name}`), store_id: hex('store default'), name, status, scopes, comment, created: ago(days + 30), modified: ago(days) });

/* ---------- AI ---------- */

const gateway = (id, days, extra = {}) => ({
  id, internal_id: hex(`gateway ${id}`), created_at: ago(days), modified_at: ago(days / 2), collect_logs: true, authentication: false, cache_invalidate_on_update: false, cache_ttl: 0, rate_limiting_interval: 0, rate_limiting_limit: 0,
  rate_limiting_technique: 'fixed', logpush: false, log_management: 10_000_000, log_management_strategy: 'DELETE_OLDEST', zdr: false, ...extra,
});

/* ---------- Media ---------- */

const image = (id, filename, days, requireSignedURLs = false, names = ['public', 'thumbnail']) => ({ id, filename, uploaded: ago(days), requireSignedURLs, meta: {}, variants: names.map((v) => `https://imagedelivery.example.com/acme/${id}/${v}`) });
const variant = (id, fit, width, height, metadata = 'none', neverRequireSignedURLs = false) => ({ id, neverRequireSignedURLs, options: { fit, width, height, metadata } });
const PLAYER = 'https://customer-acme.stream.example.com';
const video = (n, name, state, duration, size, days, extra = {}) => ({
  uid: hex(`video ${n}`), meta: name ? { name } : {}, status: { state, pctComplete: state === 'ready' ? '100.000000' : state === 'inprogress' ? '43.000000' : '', ...(state === 'error' ? { errorReasonCode: 'ERR_NON_VIDEO', errorReasonText: 'The file was not recognized as a valid video file.' } : {}) },
  readyToStream: state === 'ready', duration, size, created: ago(days), modified: ago(days), uploaded: ago(days), requireSignedURLs: false, allowedOrigins: [], preview: `${PLAYER}/${hex(`video ${n}`)}/watch`, thumbnail: `${PLAYER}/${hex(`video ${n}`)}/thumbnails/thumbnail.jpg`, playback: { hls: `${PLAYER}/${hex(`video ${n}`)}/manifest/video.m3u8`, dash: `${PLAYER}/${hex(`video ${n}`)}/manifest/video.mpd` }, input: state === 'error' ? { width: -1, height: -1 } : { width: 1920, height: 1080 }, ...extra,
});
const live = (name, days, changed, mode = 'automatic') => ({ uid: hex(`live ${name}`), meta: name ? { name } : {}, created: ago(days), modified: ago(changed), recording: { mode, requireSignedURLs: false, allowedOrigins: null, timeoutSeconds: 0 }, deleteRecordingAfterDays: null });
const output = (n, url, enabled = true) => ({ uid: hex(`output ${n}`), url, streamKey: `made-up-stream-key-${n}`, enabled });
const watermark = (n, name, position, size, days) => ({ uid: hex(`watermark ${n}`), name, position, size, width: 480, height: 160, opacity: 0.8, padding: 0.05, scale: 0.15, downloadedFrom: `https://example.com/logos/${n}.png`, created: ago(days) });
const named = (kind, name, days, changed = days) => ({ uid: hex(`${kind} ${name}`), name, created: ago(days), modified: ago(changed) });

/* ---------- Zero Trust ---------- */

const POLICY = { staff: uuid('policy staff'), contractors: uuid('policy contractors'), robots: uuid('policy robots'), office: uuid('policy office'), blocked: uuid('policy blocked') };
const policy = (key, name, decision, include, count, extra = {}) => ({ id: POLICY[key], name, decision, include, exclude: [], require: [], app_count: count, reusable: true, session_duration: '24h', ...dated(200, 9), ...extra });
const POLICIES = [
  policy('staff', 'Everyone at Acme', 'allow', [{ email_domain: { domain: 'example.com' } }], 3),
  policy('contractors', 'Contractors with a hardware key, during the migration project only', 'allow', [{ email: { email: 'sam@example.net' } }, { email: { email: 'kit@example.net' } }], 1, { exclude: [{ email: { email: 'former@example.net' } }], require: [{ auth_method: { auth_method: 'hwk' } }], session_duration: '6h', purpose_justification_required: true, purpose_justification_prompt: 'What are you working on?' }),
  policy('robots', 'Deployment scripts', 'non_identity', [{ service_token: { token_id: uuid('service deploy') } }], 1),
  policy('office', 'Office network skips sign-in', 'bypass', [{ ip: { ip: '203.0.113.0/28' } }, { ip: { ip: '2001:db8:10::/48' } }], 1),
  policy('blocked', 'Block old partners', 'deny', [{ email_domain: { domain: 'example.org' } }], 0),
];
const attached = (...keys) => keys.map((key, i) => ({ ...POLICIES.find((p) => p.id === POLICY[key]), precedence: i + 1 }));
const app = (name, domain, extra = {}) => ({
  id: uuid(`app ${name}`), aud: hex(`aud ${name}`) + hex(`aud2 ${name}`), name, domain, type: 'self_hosted', session_duration: '24h', app_launcher_visible: true, allowed_idps: [], tags: [], auto_redirect_to_identity: false,
  self_hosted_domains: domain ? [domain] : [], destinations: domain ? [{ type: 'public', uri: domain }] : [], http_only_cookie_attribute: true, enable_binding_cookie: false, policies: attached('staff'), ...dated(160, 14), ...extra,
});
const group = (name, include, extra = {}) => ({ id: uuid(`group ${name}`), name, include, exclude: [], require: [], is_default: [], ...dated(210, 30), ...extra });
const token = (key, name, expires, seen, extra = {}) => ({ id: uuid(`service ${key}`), name, client_id: `${hex(`client ${key}`)}.access`, duration: '8760h', enabled: true, expires_at: expires === null ? null : ahead(expires), last_seen_at: seen === null ? null : ago(seen), ...dated(120, 40), ...extra });
const person = (email, name, seat, gatewaySeat, days) => ({ id: uuid(`user ${email}`), uid: uuid(`uid ${email}`), email, name, access_seat: seat, gateway_seat: gatewaySeat, active_device_count: gatewaySeat ? 1 : 0, last_successful_login: days === null ? null : ago(days), ...dated(300, 2) });

const rule = (n, name, filters, action, traffic, extra = {}) => ({
  id: uuid(`rule ${n}`), name, description: '', filters: [filters], action, traffic, identity: '', device_posture: '', precedence: n * 1000, enabled: true, version: 1, rule_settings: {}, ...dated(90 + n, n * 3), ...extra,
});
const gatewayList = (name, type, count, description = '') => ({ id: uuid(`list ${name}`), name, type, count, description, ...dated(140, 6) });
const location = (name, networks, extra = {}) => ({
  id: hex(`location ${name}`), name, networks: networks.map((network) => ({ network, id: hex(network) })), client_default: false, ecs_support: false, dns64_enabled: false, doh_subdomain: hex(`doh ${name}`).slice(0, 10), ip: `2001:db8:53::${hex(name).slice(0, 4)}`, ipv4_destination: '192.0.2.36', ipv4_destination_backup: '192.0.2.46', dns_destination_ips_id: '0e4a32c6-6fb8-4858-9296-98f51631e8e6',
  endpoints: { doh: { enabled: true, networks: [], require_token: false }, dot: { enabled: false, networks: [] }, ipv4: { enabled: true }, ipv6: { enabled: false, networks: [] } }, ...dated(180, 20), ...extra,
});
const VNET = { main: uuid('vnet main'), lab: uuid('vnet lab') };
const route = (network, tunnel, tunnel_name, vnet, vnetName, comment, days) => ({ id: uuid(`route ${network} ${vnetName}`), network, tunnel_id: mock(tunnel), tunnel_name, tun_type: 'cfd_tunnel', virtual_network_id: vnet, virtual_network_name: vnetName, comment, created_at: ago(days), deleted_at: null });
const hostnameRoute = (host, match_type, tunnel, tunnel_name, comment, days) => ({ id: uuid(`hostname route ${host}`), hostname: host, match_type, tunnel_id: mock(tunnel), tunnel_name, tun_type: 'cfd_tunnel', comment, created_at: ago(days), deleted_at: null });
const profile = (n, name, description, match, precedence, enabled = true) => ({ policy_id: uuid(`profile ${n}`), name, description, match, precedence, enabled, default: false, profile_type: 'warp', allowed_to_leave: n !== 1, switch_locked: n === 1, auto_connect: 0, captive_portal: 180, support_url: '', tunnel_protocol: 'masque', service_mode_v2: { mode: 'warp' }, gateway_unique_id: hex('gateway') });
const signIn = (n, user_email, app_domain, connection, allowed, days, ip_address = '203.0.113.7') => ({ ray_id: hex(`sign-in ${n}`).slice(0, 16), action: 'login', allowed, app_domain, app_uid: uuid(`app ${app_domain}`), connection, created_at: ago(days), ip_address, user_email });
const device = (name, device_type, os_version, client_version, who, seen, active = 1, extra = {}) => ({
  id: uuid(`device ${name}`), name, device_type, os_version, client_version, active_registrations: active, last_seen_at: ago(seen), last_seen_user: { id: uuid(`user ${who}`), email: who, name: who.split('@')[0] }, manufacturer: 'Example Computers', model: 'Model 14', serial_number: hex(name).slice(0, 10).toUpperCase(), mac_address: '00-00-5E-00-53-01', public_ip: '203.0.113.99', created_at: ago(seen + 200), updated_at: ago(seen), deleted_at: null, ...extra,
});
const check = (name, type, description, schedule, input, platform) => ({ id: uuid(`check ${name}`), name, type, description, schedule, expiration: schedule === '1h' ? '2h' : '', match: platform ? [{ platform }] : [], input });

/* ---------- Security ---------- */

const widget = (n, name, mode, domains, days, extra = {}) => ({ sitekey: `0x4AAAAAAA${hex(`widget ${n}`).slice(0, 14)}`, name, mode, domains, ...on(days, days / 2), bot_fight_mode: false, clearance_level: 'no_clearance', ephemeral_id: false, offlabel: false, region: 'world', ...extra });
const visitor = (n, target, value, mode, notes, days) => ({ id: hex(`ip rule ${n}`), configuration: { target, value }, mode, notes, allowed_modes: ['whitelist', 'block', 'challenge', 'js_challenge', 'managed_challenge'], ...on(days, days / 2) });
const ruleList = (name, kind, num_items, num_referencing_filters, description, days) => ({ id: hex(`rule list ${name}`), name, kind, num_items, num_referencing_filters, description, ...on(days + 60, days) });
/** One mock list serves every kind of list, so each entry has a value for all of them. */
const entry = (n, ip, host, asn, to, comment, days) => ({ id: hex(`entry ${n}`), ip, hostname: { url_hostname: host }, asn, redirect: { source_url: `${host}/old-${n}`, target_url: to, status_code: n % 2 ? 301 : 302 }, comment, ...on(days, days) });
const insight = (n, subject, issue_class, issue_type, severity, days) => ({ id: uuid(`insight ${n}`), subject, issue_class, issue_type, severity, since: ago(days), timestamp: ago(0.4), status: 'active', dismissed: false, source: 'cloudflare', resolve_text: 'Review this setting', resolve_link: 'https://dash.example.com/review' });

const MONITOR = { web: hex('monitor web'), api: hex('monitor api'), tcp: hex('monitor tcp'), ping: hex('monitor ping') };
const monitor = (key, description, type, extra = {}) => ({ id: MONITOR[key], description, type, interval: 60, timeout: 5, retries: 2, consecutive_up: 0, consecutive_down: 0, ...on(220, 18), ...(type.startsWith('http') ? { method: 'GET', path: '/', expected_codes: '200', expected_body: '', follow_redirects: false, allow_insecure: false, header: {} } : {}), ...extra });
const origin = (name, address, extra = {}) => ({ name, address, enabled: true, weight: 1, header: {}, ...extra });
const POOL = { eu: hex('pool eu'), us: hex('pool us'), ap: hex('pool ap'), old: hex('pool old'), west: hex('pool west') };
const pool = (key, name, origins, extra = {}) => ({ id: POOL[key], name, description: '', origins, enabled: true, minimum_origins: 1, monitor: MONITOR.web, notification_email: '', check_regions: ['WEU'], ...on(200, 8), ...extra });

/* ---------- Account ---------- */

/** What GET /accounts/{id}/roles answers. */
export const ROLES = PERMISSION_GROUPS.map(({ id, name, meta }) => ({ id, name, description: meta.description }));
const HOOK = { chat: hex('hook chat'), pager: hex('hook pager') };
const alert = (n, name, alert_type, description, extra = {}) => ({ id: hex(`alert ${n}`), name, alert_type, description, enabled: true, mechanisms: { email: [{ id: 'ops@example.com' }] }, filters: {}, created: ago(200 - n), modified: ago(n * 6), ...extra });
const sent = (n, name, alert_type, description, mechanism, mechanism_type, days, policy, alert_body) => ({ id: hex(`sent ${n}`), name, alert_type, description, mechanism, mechanism_type, sent: ago(days), policy_id: hex(`alert ${policy}`), alert_body });
const plan = (n, id, public_name, state, price, frequency, days, zone, component_values = []) => ({ id: hex(`plan ${n}`), rate_plan: { id, public_name, currency: 'USD', scope: zone ? 'zone' : 'account', externally_managed: false, is_contract: false }, state, price, currency: 'USD', frequency, component_values, current_period_start: ago(20), current_period_end: ahead(days), ...(zone ? { zone } : {}) });
const part = (name, display_name, kind, value, included, price) => ({ name, display_name, kind, value, default: included, price });
const bill = (n, description, type, amount, status, days) => ({ id: hex(`bill ${n}`), action: 'subscription', type, description, amount, amount_to_pay: status === 'unpaid' ? amount : 0, currency: 'USD', status, occurred_at: ago(days), invoice_id: `IN-${10_400 + n}`, ...(status === 'paid' ? { receipt_id: hex(`receipt ${n}`) } : {}), ...(type === 'charge' ? { hosted_invoice_url: `https://invoices.example.com/IN-${10_400 + n}` } : {}) });
const registration = (domain_name, status, expires, auto_renew = true, locked = true) => ({ domain_name, status, auto_renew, locked, privacy_mode: 'redaction', created_at: ago(800), expires_at: ahead(expires) });
const site = (n, zone_name, auto_install, days, host, zone_tag = COM) => ({ site_tag: hex(`site ${n}`), site_token: hex(`site token ${n}`), auto_install, created: ago(days), snippet: `<script defer src="https://static.example.com/beacon.min.js" data-cf-beacon='{"token": "${hex(`site token ${n}`)}"}'></script>`, rules: host ? [{ id: uuid(`site rule ${n}`), host, paths: ['*'], inclusive: true, is_paused: false }] : [], ...(zone_name ? { ruleset: { id: uuid(`ruleset ${n}`), zone_name, zone_tag, enabled: true } } : {}) });

/* ---------- One domain ---------- */

const pack = (n, hosts, type, status, certificate_authority, expires) => ({ id: uuid(`pack ${n}`), hosts, type, status, certificate_authority, validation_method: 'txt', validity_days: 90, cloudflare_branding: false, ...(expires === null ? { validation_records: hosts.map((h, i) => ({ status: 'pending', txt_name: `_acme-challenge.${h.replace('*.', '')}`, txt_value: `${uuid(`proof ${n} ${i}`)}_made-up` })), dcv_delegation_records: hosts.map((h) => ({ cname: `_acme-challenge.${h}`, cname_target: `${h}.${hex('delegation').slice(0, 16)}.dcv.cloudflare.com` })), validation_errors: [{ message: 'SERVFAIL looking up CAA for internal-reporting-dashboard.eu-west.example.com' }] } : {}), certificates: expires === null ? [] : [{ id: hex(`cert ${n}`), hosts, issuer: 'Example CA', status: 'active', expires_on: ahead(expires), uploaded_on: ago(90 - expires > 0 ? 90 - expires : 1) }] });
const originCert = (n, hostnames, request_type, expires) => ({ id: String(1000 + n) + '3'.repeat(20), hostnames, request_type, requested_validity: 5475, expires_on: ahead(expires), certificate: PEM, csr: '' });
const custom = (n, hosts, issuer, status, expires, extra = {}) => ({ id: hex(`custom ${n}`), hosts, issuer, status, bundle_method: 'ubiquitous', signature: 'ECDSAWithSHA256', expires_on: ahead(expires), uploaded_on: ago(40), modified_on: ago(40), priority: n, zone_id: COM, ...extra });
const client = (n, common_name, status, issued, expires) => ({ id: uuid(`client ${n}`), common_name, status, issued_on: ago(issued), expires_on: ahead(expires), validity_days: issued + expires, organization: 'Acme Test Lab', country: 'LK', fingerprint_sha256: hex(`print ${n}`) + hex(`print2 ${n}`), certificate: PEM, certificate_authority: { id: uuid('ca'), name: 'Managed CA for account' } });
const agent = (n, value, mode, description, paused = false) => ({ id: hex(`ua ${n}`), configuration: { target: 'ua', value }, mode, description, paused });
const lockdown = (n, urls, values, description, days, paused = false) => ({ id: hex(`lockdown ${n}`), urls, configurations: values.map((value) => ({ target: value.includes('/') ? 'ip_range' : 'ip', value })), description, paused, ...on(days, days / 2) });
const script = (n, url, first, last, bad = false) => ({ id: hex(`script ${n}`), url, host: new URL(url).hostname, first_seen_at: ago(first), last_seen_at: ago(last), first_page_url: 'https://example.com/', page_urls: ['https://example.com/'], url_reported_malicious: bad, domain_reported_malicious: bad, added_at: ago(first) });
const balancer = (n, name, pools, steering_policy, extra = {}) => ({ id: hex(`balancer ${n}`), name, description: '', enabled: true, proxied: true, ttl: 30, default_pools: pools.map((p) => POOL[p]), fallback_pool: POOL[pools.at(-1)], steering_policy, session_affinity: 'none', region_pools: {}, pop_pools: {}, ...on(150, 11), ...extra });
const health = (n, name, address, type, status, failure_reason, extra = {}) => ({ id: hex(`health ${n}`), name, address, type, status, failure_reason, description: '', interval: 60, retries: 2, timeout: 5, suspended: false, consecutive_fails: 1, consecutive_successes: 1, check_regions: ['WNAM'], ...(type === 'TCP' ? { tcp_config: { method: 'connection_established', port: 22 } } : { http_config: { method: 'GET', path: '/health', port: 443, expected_codes: ['200'], follow_redirects: false, allow_insecure: false } }), ...on(80, 4), ...extra });
const room = (n, name, host, path, total, perMinute, extra = {}) => ({ id: hex(`room ${n}`), name, host, path, total_active_users: total, new_users_per_minute: perMinute, session_duration: 5, description: '', suspended: false, queue_all: false, queueing_method: 'fifo', default_template_language: 'en-US', custom_page_html: '', ...on(60, 5), ...extra });
const hostname = (n, name, status, ssl, method, days, custom_origin_server) => ({ id: uuid(`hostname ${n}`), hostname: name, status, created_at: ago(days), ssl: { id: uuid(`ssl ${n}`), type: 'dv', method, status: ssl, wildcard: false, certificate_authority: 'google', bundle_method: 'ubiquitous', settings: { min_tls_version: '1.2', http2: 'on' }, ...(ssl === 'active' ? { issuer: 'Example CA', expires_on: ahead(61), hosts: [name] } : ssl === 'pending_validation' ? { validation_records: [{ status: 'pending', txt_name: `_acme-challenge.${name}`, txt_value: `${uuid(`token ${n}`)}_made-up` }], dcv_delegation_records: [{ cname: `_acme-challenge.${name}`, cname_target: `${name}.${hex('delegation').slice(0, 16)}.dcv.cloudflare.com` }], validation_errors: [{ message: `no TXT record found for _acme-challenge.${name}` }] } : {}) }, ...(custom_origin_server ? { custom_origin_server } : {}), ...(status === 'pending' ? { ownership_verification: { type: 'txt', name: `_cf-custom-hostname.${name}`, value: uuid(`proof ${n}`) }, ownership_verification_http: { http_url: `http://${name}/.well-known/cf-custom-hostname-challenge/${uuid(`hostname ${n}`)}`, http_body: uuid(`proof ${n}`) }, verification_errors: ['custom hostname does not CNAME to this zone.'] } : {}) });
const spectrum = (n, name, protocol, origin_direct, days) => ({ id: hex(`spectrum ${n}`), dns: { type: 'CNAME', name }, protocol, origin_direct, ip_firewall: true, proxy_protocol: 'off', tls: 'off', traffic_type: 'direct', argo_smart_routing: false, edge_ips: { type: 'dynamic', connectivity: 'all' }, ...on(days + 30, days) });
const asset = (name, description, size_bytes, days) => ({ name, description, url: `https://example.com/errors/${name.replace(/_/g, '-')}.html`, size_bytes, last_updated: ago(days) });
const snippet = (snippet_name, created, changed) => ({ snippet_name, ...on(created, changed) });

const suppression = (n, email, reason, days, ends, domain, note = '', read_only = false) => ({ id: uuid(`suppression ${n}`), email, reason, note: note || null, created_at: ago(days), expires_at: ends === null ? null : ahead(ends), read_only, scope: domain ? { type: 'sending_domain', value: domain } : { type: 'account' } });

const spendPolicy = (n, name, action, product_id, threshold_cents, balance_cents, status, extra = {}) => ({
  id: `policy-${n}`, name, action, product_id, threshold_cents, enabled: true, notification_email: 'dev@example.com', version: n, account_id: hex('account'), created_at: ago(90 - n), updated_at: ago(n * 3),
  current_state: { status, balance_cents, billing_period_start: ago(19), billing_period_end: ago(-11), evaluated_at: ago(0.01), enforcement: status === 'limit_reached' ? { desired_state: 'active', delivery_status: 'succeeded', desired_generation: 1, applied_generation: 1, expires_at: ago(-11) } : null },
  ...extra,
});

export const SEEDS = {
  'queues/queues': [
    queue('emails', 2, 1, 34),
    queue('image-resize-jobs', 1, 1, 120, { message_retention_period: 86_400 }),
    queue('webhook-deliveries-to-partner-systems-europe', 1, 1, 61, { delivery_delay: 30 }),
    queue('audit-events', 3, 0, 9, { message_retention_period: 1_209_600 }),
    queue('invoices', 1, 1, 210, { delivery_paused: true }),
    queue('dead-letters', 0, 0, 0.3),
  ],
  'queues/queues/child': [
    consumer(1, 'nightly-report', 33, {}, 'dead-letters'),
    consumer(2, '', 5, { batch_size: 100, max_retries: 10 }),
  ],
  'workflows/workflows': [
    workflow('order-fulfilment', 'api-gateway', 'OrderFulfilment', 0.02, { complete: 1204, running: 2, errored: 3 }),
    { ...workflow('nightly-export', 'nightly-report', 'NightlyExport', 0.6, { complete: 88 }), schedules: [{ cron: '0 3 * * *', next_instance: ahead(0.4) }] },
    workflow('customer-onboarding-with-manual-approval', 'api-gateway', 'CustomerOnboardingWorkflow', 4, { waiting: 5 }),
    { ...workflow('thumbnail-backfill', 'thumbnails', 'ThumbnailBackfill', 71, { terminated: 1 }), script_deleted: true },
    workflow('refunds', 'api-gateway', 'RefundWorkflow', null, {}),
  ],
  'workflows/workflows/child': [
    run(1, 'running', 'api', 0.01, null),
    run(2, 'queued', 'binding', 0.004, null),
    run(3, 'waiting', 'event', 1.2, null),
    run(4, 'paused', 'api', 2.4, null),
    run(5, 'complete', 'cron', 3, 0.01),
    run(6, 'errored', 'cron', 4, 0.2),
    run(7, 'terminated', 'api', 12, 0.5),
    run(8, 'complete', 'unknown', 45, 0.02),
  ],
  'durable-objects/durable-objects': [
    { id: hex('do 1'), name: 'api-gateway_RateLimiter', class: 'RateLimiter', script: 'api-gateway', use_sqlite: true },
    { id: hex('do 2'), name: 'api-gateway_ChatRoom', class: 'ChatRoom', script: 'api-gateway', use_sqlite: true },
    { id: hex('do 3'), name: 'image-resizer_JobCoordinatorForLargeUploads', class: 'JobCoordinatorForLargeUploads', script: 'image-resizer', use_sqlite: false },
    { id: hex('do 4'), name: '', class: '', script: '', use_sqlite: false },
  ],
  'durable-objects/durable-objects/child': Array.from({ length: 7 }, (_, i) => ({ id: hex(`object ${i}`) + hex(`object end ${i}`), hasStoredData: i % 3 !== 1 })),
  'containers/containers': [
    { id: uuid('container 1'), name: 'video-transcoder', configuration: { image: 'registry.example.com/acme/video-transcoder:2.4.1', instance_type: 'standard-2', environment_variables: [{ name: 'QUEUE_PASSWORD', value: 'made-up-container-password' }] }, observability: { logs: { enabled: true }, target_instance_percentage: 10 }, health: { summary: 'healthy', instances: { active: 4, assigned: 0 }, errors: [] }, instances: 0, max_instances: 20, rollout_active_grace_period: 300, active_rollout_id: uuid('rollout 1'), scheduling_policy: 'default', version: 12, ...dated(80, 0.5) },
    { id: uuid('container 2'), name: 'pdf-renderer', configuration: { image: 'registry.example.com/acme/pdf-renderer:1.0.9', instance_type: 'basic' }, health: { summary: 'degraded', instances: { active: 1, assigned: 1 }, errors: [placementEvent(1, 'RuntimeStartFailed', 'exec /app/render: no such file or directory', 3), placementEvent(2, 'ImagePullError', 'registry.example.com/acme/pdf-renderer:1.0.9 could not be loaded: connection reset by peer', 20)] }, instances: 0, max_instances: 5, scheduling_policy: 'default', version: 3, ...dated(41, 6) },
    { id: uuid('container 3'), name: 'code-sandbox-for-support-engineers', configuration: { image: 'registry.example.com/acme/tools/code-sandbox-for-support-engineers:2026-12-01-nightly', instance_type: 'lite' }, health: { summary: 'pending', instances: { active: 0, starting: 0 } }, durable_objects: { namespace_id: hex('do 2') }, scheduling_policy: 'durable_object', version: 1, ...dated(2, 1) },
    { id: uuid('container 4'), name: 'legacy-importer', configuration: { image: 'registry.example.com/acme/legacy-importer:0.3' }, health: { summary: 'unhealthy', instances: { active: 0, assigned: 1 }, errors: [placementEvent(3, 'VMFailedToStart', 'The program ended with exit code 137 before it was ready.', 0.4)] }, instances: 0, max_instances: 1, scheduling_policy: 'default', version: 7, ...dated(400, 190) },
  ],
  'containers/registries': [
    { domain: 'registry.cloudflare.com', kind: 'default', public_key: 'made-up-public-key', created_at: ago(300) },
    { domain: 'docker.io', kind: 'DockerHub', public_key: 'acme-builds', created_at: ago(44) },
    { domain: '123456789012.dkr.ecr.us-east-1.amazonaws.com', kind: 'ECR', public_key: 'MADEUPACCESSKEYID000', created_at: ago(6) },
  ],
  'platforms/platforms': [
    { namespace_id: uuid('namespace production'), namespace_name: 'production', script_count: 4, trusted_workers: false, ...on(210, 1) },
    { namespace_id: uuid('namespace staging'), namespace_name: 'staging-for-all-customers-in-europe', script_count: 4, trusted_workers: true, ...on(90, 12) },
    { namespace_id: uuid('namespace old'), namespace_name: 'first-try', script_count: 0, trusted_workers: false, ...on(400, 400) },
  ],
  'platforms/platforms/child': [
    customerWorker('customer-1024-storefront', ['customer-1024', 'pro-plan', 'production'], 'wrangler', 200, 0.1),
    customerWorker('customer-1187-checkout-with-local-payment-methods', ['customer-1187', 'free-plan'], 'api', 120, 3),
    customerWorker('customer-2001', ['customer-2001'], 'api', 31, 31),
    customerWorker('demo', null, 'dash', 8, 8),
  ],
  'email/suppressions': [
    suppression(1, 'lee@example.org', 'complaint', 2, null, 'mail.example.com'),
    suppression(2, 'old.address.of.a.former.customer@mail.partner-with-a-long-name.example.net', 'hard_bounce', 1, 6, 'mail.example.com', '550 5.1.1 The email account that you tried to reach does not exist'),
    suppression(3, 'mia@example.net', 'manual', 12, null, undefined, 'Unsubscribed by phone'),
    suppression(4, 'full-inbox@example.net', 'soft_bounce', 0.3, 0.7, 'mail.example.com'),
    suppression(5, 'abuse-report@example.org', 'policy', 40, null, undefined, '', true),
    suppression(6, 'pause@example.net', 'manual', 3, 27, 'news.example.com', 'On holiday until next month'),
  ],
  'worker-domains/domains': [
    { id: hex('worker domain 1'), hostname: 'api.example.com', service: 'api-gateway', zone_id: COM, zone_name: 'example.com', enabled: true, previews_enabled: false },
    { id: hex('worker domain 2'), hostname: 'img.example.com', service: 'image-resizer', zone_id: COM, zone_name: 'example.com', enabled: true, previews_enabled: false },
    { id: hex('worker domain 3'), hostname: 'internal-reporting-dashboard.eu-west.example.net', service: 'nightly-report', zone_id: NET, zone_name: 'example.net', enabled: true, previews_enabled: true },
    { id: hex('worker domain 4'), hostname: 'example.org', service: 'api-gateway', zone_id: ORG, zone_name: 'example.org', enabled: true, previews_enabled: false },
  ],

  'hyperdrive/hyperdrive': [
    database('shop-primary', 'postgres', 'db.example.com', 5432, 'shop', 'app', 140),
    database('shop-reporting-replica-read-only', 'postgres', 'replica-2.eu-west.db.example.com', 5433, 'shop', 'reporting', 90, { caching: { disabled: true } }),
    database('legacy-crm', 'mysql', '203.0.113.40', 3306, 'crm', 'crm_ro', 380),
    { id: hex('hyperdrive private'), name: 'warehouse', ...on(12, 1), origin: { scheme: 'postgres', host: 'warehouse.internal.example.net', database: 'warehouse', user: 'etl', access_client_id: `${hex('access')}.access` }, caching: { disabled: false }, mtls: {} },
  ],
  'secrets/secrets': [
    { id: hex('store default'), name: 'default_secrets_store', created: ago(260), modified: ago(3) },
    { id: hex('store payments'), name: 'payments', created: ago(75), modified: ago(75) },
    { id: hex('store staging'), name: 'staging-environment-shared-between-teams', created: ago(8), modified: ago(0.2) },
    { id: hex('store old'), name: 'old-store', created: ago(900), modified: ago(640) },
  ],
  'secrets/secrets/child': [
    secret('PAYMENTS_API_KEY', 'active', ['workers'], 'Rotated every quarter', 12),
    secret('MODEL_PROVIDER_KEY', 'active', ['workers', 'ai_gateway'], '', 45),
    secret('CUSTOMER_EXPORT_WEBHOOK_SIGNING_SECRET_2026', 'pending', ['workers', 'containers', 'access'], 'For the nightly export', 0.01),
    secret('MAIL_PASSWORD', 'active', ['containers'], '', 300),
    secret('OLD_TOKEN', 'deleted', ['workers'], 'Remove after the migration', 410),
  ],
  'pipelines/pipelines': [
    { id: hex('pipeline 1'), name: 'clickstream', status: 'running', sql: 'INSERT INTO clicks_iceberg SELECT * FROM clicks', created_at: ago(66), modified_at: ago(2) },
    { id: hex('pipeline 2'), name: 'orders_by_country', status: 'running', sql: "INSERT INTO orders_archive SELECT id, country, total, created_at FROM orders WHERE status = 'paid'", created_at: ago(31), modified_at: ago(31) },
    { id: hex('pipeline 3'), name: 'sensor_readings', status: 'failed', failure_reason: 'The sink "readings" refused the credentials: 403 InvalidAccessKeyId', sql: 'INSERT INTO readings SELECT * FROM sensors', created_at: ago(9), modified_at: ago(1) },
    { id: hex('pipeline 4'), name: 'new_pipeline', status: 'initializing', sql: 'INSERT INTO audit_lake SELECT * FROM audit', created_at: ago(0.005), modified_at: ago(0.005) },
  ],
  'pipelines/streams': [
    { id: hex('stream 1'), name: 'clicks', endpoint: `https://${hex('stream 1')}.ingest.example.com`, http: { enabled: true, authentication: true, cors: { origins: ['https://example.com'] } }, worker_binding: { enabled: true }, version: 2, format: { type: 'json' }, created_at: ago(66), modified_at: ago(12),
      schema: { fields: [{ name: 'user_id', type: 'string', required: true }, { name: 'page', type: 'string', required: true }, { name: 'duration_ms', type: 'int64', required: false }, { name: 'at', type: 'timestamp', unit: 'millisecond', required: true }, { name: 'tags', type: 'list', items: { name: 'tag', type: 'string' }, required: false }] } },
    { id: hex('stream 2'), name: 'orders', endpoint: `https://${hex('stream 2')}.ingest.example.com`, http: { enabled: true, authentication: false }, worker_binding: { enabled: true }, version: 1, format: { type: 'json' }, schema: { fields: [{ name: 'id', type: 'string', required: true }, { name: 'country', type: 'string', required: false }, { name: 'total', type: 'float64', required: true }] }, created_at: ago(33), modified_at: ago(33) },
    { id: hex('stream 3'), name: 'sensors', endpoint: `https://${hex('stream 3')}.ingest.example.com`, http: { enabled: false, authentication: false }, worker_binding: { enabled: true }, version: 1, format: { type: 'json', unstructured: true }, created_at: ago(9), modified_at: ago(9) },
    { id: hex('stream 4'), name: 'audit', endpoint: '', http: { enabled: false, authentication: false }, worker_binding: { enabled: true }, version: 1, format: { type: 'json', unstructured: true }, created_at: ago(0.01), modified_at: ago(0.01) },
  ],
  'pipelines/sinks': [
    { id: hex('sink 1'), name: 'clicks_iceberg', type: 'basin_catalog', config: { bucket: 'media', namespace: 'web', table_name: 'clicks' }, format: { type: 'parquet', compression: 'zstd' }, version: 1, created_at: ago(66), modified_at: ago(66) },
    // Cloudflare says that it never returns the key. The app has to drop it if it ever does.
    { id: hex('sink 2'), name: 'orders_archive', type: 'r2', config: { bucket: 'backups', path: 'orders/by-country', partitioning: { time_pattern: 'year=%Y/month=%m/day=%d' }, rolling_policy: { interval_seconds: 300, file_size_bytes: 104857600 }, credentials: { access_key_id: 'made-up', secret_access_key: 'made-up-sink-key' } }, format: { type: 'json', compression: 'gzip' }, version: 2, created_at: ago(31), modified_at: ago(3) },
    { id: hex('sink 3'), name: 'readings', type: 'r2', config: { bucket: 'backups', path: 'sensors' }, format: { type: 'parquet', compression: 'zstd' }, version: 1, created_at: ago(9), modified_at: ago(9) },
    { id: hex('sink 4'), name: 'audit_lake', type: 'r2_data_catalog', config: { bucket: 'backups', namespace: 'security', table_name: 'audit' }, format: { type: 'parquet' }, version: 1, created_at: ago(0.01), modified_at: ago(0.01) },
  ],

  'ai-gateway/ai-gateway': [
    gateway('support-assistant', 130, { cache_ttl: 3600, rate_limiting_interval: 60, rate_limiting_limit: 120, rate_limiting_technique: 'sliding', authentication: true, guardrails: { prompt: { P1: 'BLOCK' }, response: {} }, retry_max_attempts: 3, retry_delay: 500, retry_backoff: 'exponential', log_management: 12_000, log_management_strategy: 'STOP_INSERTING', log_classification: true, otel: [{ url: 'https://otel.example.com/v1/traces', headers: { 'X-Team': 'made-up-key' }, content_type: 'json' }] }),
    gateway('search-suggestions', 48, { cache_ttl: 86_400, dlp: { enabled: true, policies: [{ id: 'secrets', enabled: true, action: 'BLOCK', check: ['REQUEST'], profiles: [ZERO_TRUST.profiles.find((p) => p.name === 'Credentials and Secrets').id] }, { id: 'customers', enabled: true, action: 'FLAG', check: ['REQUEST', 'RESPONSE'], profiles: ZERO_TRUST.profiles.filter((p) => /^(Customer|Financial)/.test(p.name)).map((p) => p.id) }] } }),
    gateway('internal-experiments-by-the-research-team', 20, { collect_logs: false, dlp: { enabled: false, action: 'FLAG', profiles: [ZERO_TRUST.profiles[0].id] }, spend_limits: { enabled: true, rules: [{ id: 'monthly', enabled: true, limit: 50, limitType: 'cost', window: 2_592_000 }] } }),
    gateway('batch-summaries', 3, { rate_limiting_interval: 3600, rate_limiting_limit: 25_000 }),
    gateway('default', 402),
  ],
  'mcp/portals': MCP_PORTALS, 'mcp/servers': MCP_SERVERS,
  'ai-gateway/custom-providers': [
    { id: uuid('provider ours'), name: 'Our own models', slug: 'our-models', base_url: 'https://models.example.com/v1', description: 'Runs on our own machines', enable: true, beta: false, position: 1, headers: '{"X-Team":"made-up-key"}', logo: 'PHN2Zy8+', created_at: ago(31), modified_at: ago(6) },
    { id: uuid('provider regional'), name: 'Regional provider for customers in Europe', slug: 'europe', base_url: 'https://api.provider.example', description: '', enable: false, beta: false, position: 2, created_at: ago(8), modified_at: ago(8) },
  ],
  'vectorize/vectorize': [
    { name: 'product-search', description: 'Titles and descriptions of all products', config: { dimensions: 768, metric: 'cosine' }, ...on(210, 1) },
    { name: 'support-articles', description: '', config: { dimensions: 1024, metric: 'cosine' }, ...on(44, 12) },
    { name: 'image-similarity-experimental', description: 'Used by the “more like this” row on the shop page, which only a few visitors see for now', config: { dimensions: 512, metric: 'euclidean' }, ...on(15, 15) },
    { name: 'faces', description: '', config: { dimensions: 1536, metric: 'dot-product' }, ...on(2, 2) },
  ],
  'ai-search/ai-search': [
    { name: 'help-centre', description: 'Answers questions from the public help pages', created_at: ago(58) },
    { name: 'handbook', description: '', created_at: ago(24) },
    { name: 'product-manuals-in-every-language-we-ship', description: 'PDF manuals from the media bucket', created_at: ago(6) },
    { name: 'default', description: '', created_at: ago(190) },
  ],
  'ai-search/ai-search/child': [
    searcher('help-pages', 'web-crawler', 'https://help.example.com', 'completed', 58, 0.1),
    searcher('product-manuals-in-every-language', 'r2', 'media-originals', 'running', 6, 0.01),
    searcher('support-articles', 'd1', uuid('database articles'), 'errored', 3, 1.2),
    searcher('old-handbook', 'r2', 'handbook-2024', 'completed', 190, null, { paused: true }),
  ],

  'images/images': [
    { ...image(uuid('image 1'), 'team-photo.jpg', 2), meta: { title: 'The team in June', photographer: 'Ann Example', year: 2026, released: true }, creator: 'press-office' },
    image(uuid('image 2'), 'spring-campaign-hero-banner-final-version-3-really-final@2x.png', 11, false, ['public', 'thumbnail', 'hero']),
    image('brand/logo-mark', 'logo-mark.svg', 300),
    image(uuid('image 4'), 'passport-scan.jpeg', 0.1, true),
    image(uuid('image 5'), '', 33),
    image(uuid('image 6'), 'office.webp', 140, false, ['public']),
    image(uuid('image 7'), 'chart-2025.png', 410),
  ],
  'images/variants': [variant('public', 'scale-down', 1366, 768), variant('thumbnail', 'cover', 160, 160, 'none', true), variant('hero', 'crop', 2400, 900, 'copyright'), variant('productcardretinalarge', 'pad', 1200, 1200, 'keep'), variant('avatar', 'contain', 96, 96, 'none', true)],
  'stream/videos': [
    video(1, 'Welcome tour', 'ready', 94.2, 48_213_004, 12, { creator: 'tour-team', thumbnailTimestampPct: 0.25, publicDetails: { title: 'Welcome to Acme', share_link: 'https://www.example.com/tour', channel_link: null, logo: null } }),
    video(2, 'All-hands recording, third quarter, with questions from the regional offices.mp4', 'ready', 4380, 1_904_220_117, 40, { requireSignedURLs: true, allowedOrigins: ['intranet.example.com'] }),
    video(3, 'New product teaser', 'inprogress', -1, 220_400_100, 0.01),
    video(4, 'broken-upload.mov', 'error', -1, 1204, 3),
    video(5, 'Launch day live', 'live-inprogress', 0, 0, 0.05),
    video(6, '', 'queued', -1, 80_100_000, 0.004),
    video(7, 'How to change a filter', 'ready', 61, 22_100_000, 510),
    video(8, 'Main stage, 3 December', 'ready', 5210, 2_100_000_000, 23, { liveInput: hex('live Main stage') }),
    video(9, 'Main stage, 26 November', 'ready', 4980, 1_980_000_000, 30, { liveInput: hex('live Main stage'), scheduledDeletion: ago(-60) }),
  ],
  'stream/live': [live('Main stage', 90, 1), live('Weekly town hall for the whole company', 200, 6), live('', 14, 14, 'off'), live('Lobby camera', 420, 380, 'off')],
  'stream/live/child': [output(1, 'rtmp://a.rtmp.youtube.example/live2'), output(2, 'rtmps://live.twitch.example:443/app', false), output(3, 'srt://relay-for-the-regional-broadcasters.example.net:9999?mode=caller')],
  'stream/watermarks': [watermark(1, 'Company logo', 'upperRight', 29_472, 160), watermark(2, 'Preview, not for publication', 'center', 81_020, 41), watermark(3, '', 'lowerLeft', 5120, 3)],
  'realtime/realtime': [named('call', 'support-calls', 88, 10), named('call', 'classroom', 31), named('call', 'interactive-product-demos-staging', 5, 1), named('call', 'old-prototype', 610)],
  'realtime/kit': [['Online classroom', 63], ['Support desk', 21], ['', 2]].map(([name, days]) => ({ id: uuid(`kit ${name}`), name, created_at: ago(days) })),
  'realtime/turn': [named('turn', 'support-calls', 88), named('turn', 'classroom-behind-school-firewalls', 31, 3), named('turn', 'load-test', 1), named('turn', 'mobile-apps', 240, 100)],

  'access/apps': [
    app('Admin panel', 'admin.example.com', { policies: attached('staff', 'contractors'), session_duration: '6h', tags: ['Engineering'], custom_pages: [PAGE.staff] }),
    app('Internal wiki', 'wiki.example.com', { tags: ['Engineering', 'Human Resources'], custom_pages: [PAGE.old, PAGE.login] }),
    app('Staging environment for the new checkout and payments flow', 'staging.example.com/checkout', { policies: attached('staff', 'robots'), session_duration: '168h', custom_deny_message: 'Ask in the platform channel for access.', cors_headers: { allowed_origins: ['https://example.com'], allow_credentials: true } }),
    app('Office printer', 'printer.example.net', { policies: attached('office'), session_duration: '30m', destinations: [{ type: 'public', uri: 'printer.example.net' }, { type: 'private', cidr: '10.0.4.0/24' }] }),
    app('Company calendar', 'calendar.example.com', { type: 'bookmark', session_duration: undefined, policies: undefined, destinations: undefined, self_hosted_domains: undefined }),
    app('App Launcher', 'acme.access.example.com', { type: 'app_launcher', policies: attached('staff'), destinations: undefined, self_hosted_domains: undefined }),
    app('Unprotected test', 'test.example.org', { policies: [], app_launcher_visible: false }),
    // From before policies could be shared, with a path that stays public.
    app('Old intranet', 'intranet.example.com', { policies: [{ ...POLICIES[0], id: uuid('policy of the old intranet'), name: 'Staff', reusable: false, precedence: 1 }], destinations: [{ type: 'public', uri: 'intranet.example.com', overrides: [{ path_pattern: '/webhook', behavior: 'bypass' }] }] }),
    app('Time sheets', 'time.example.net', { type: 'saas', destinations: undefined, self_hosted_domains: undefined, saas_app: { auth_type: 'saml', sp_entity_id: 'https://time.example.net' }, scim_config: { enabled: true, remote_uri: 'https://time.example.net/scim', idp_uid: uuid('idp google'), authentication: { scheme: 'oauthbearertoken', token: 'made-up-scim-token' } } }),
  ],
  'access/policies': POLICIES,
  'access/tags': TAGS.map((t, i) => ({ ...t, app_count: [2, 1, 0, 0][i] })),
  'access/block-pages': PAGES.map((p) => ({ ...p, app_count: p.uid === PAGE.country ? 0 : 1 })),
  'access/groups': [
    group('Employees', [{ email_domain: { domain: 'example.com' } }], { is_default: [{ everyone: {} }] }),
    group('On-call engineers', [{ email: { email: 'ana@example.com' } }, { email: { email: 'noor@example.com' } }], { exclude: [{ email: { email: 'former@example.com' } }] }),
    group('Members of the platform organisation', [{ 'github-organization': { name: 'acme-test-lab', identity_provider_id: uuid('idp github') } }], { require: [{ geo: { country_code: 'LK' } }] }),
    group('Office networks', [{ ip: { ip: '203.0.113.0/28' } }, { ip: { ip: '198.51.100.7/32' } }]),
  ],
  'access/service-tokens': [
    token('deploy', 'Deployment pipeline', 240, 0.1),
    token('monitoring', 'Uptime monitoring', 21, 0.002, { duration: '2190h' }),
    token('partner', 'Partner integration that sends orders from the old warehouse', -14, 15),
    token('forever', 'Backup job', null, 6, { duration: 'forever' }),
    token('unused', 'Never used', 364, null),
  ],
  'access/certificates': [
    { id: uuid('ca devices'), name: 'Company devices', fingerprint: 'MD5 Fingerprint=1E:80:0F:7A:FD:31:55:96:DE:D5:CB:E2:F0:91:F6:91', associated_hostnames: ['api.example.com', 'warehouse.example.com'], expires_on: ahead(410), ...dated(320, 20) },
    { id: uuid('ca scanners'), name: 'Scanners in the old warehouse', fingerprint: 'MD5 Fingerprint=3C:11:70:A2:9B:5E:42:01:77:6D:0F:C8:55:E9:1A:B4', associated_hostnames: [], expires_on: ago(9), ...dated(740, 60) },
  ],
  'access/login-methods': [
    { id: uuid('idp pin'), name: '', type: 'onetimepin', config: {}, scim_config: { enabled: false } },
    { id: uuid('idp google'), name: 'Company sign-in', type: 'google-apps', config: { apps_domain: 'example.com', client_id: '402155-example.apps.googleusercontent.com', prompt: 'select_account', redirect_url: 'https://acme.cloudflareaccess.com/cdn-cgi/access/callback' }, scim_config: { enabled: false } },
    { id: uuid('idp saml'), name: 'Partner directory with certificate rollover', type: 'saml', config: { issuer_url: 'https://sso.example.net', sso_target_url: 'https://sso.example.net/saml', idp_public_certs: ['-----BEGIN CERTIFICATE-----\nTUFERSBVUA==\n-----END CERTIFICATE-----'], attributes: ['department'], sign_request: true }, scim_config: { enabled: true, user_deprovision: true, seat_deprovision: false, scim_base_url: 'https://acme.cloudflareaccess.com/scim' } },
    { id: uuid('idp adfs'), name: 'Head office, set up years ago', type: 'saml', config: { issuer_url: 'https://adfs.example.net/adfs/services/trust', sso_target_url: 'https://adfs.example.net/adfs/ls/', idp_public_cert: 'MIICTUFERSBVUA==', sign_request: false }, scim_config: { enabled: false } },
    { id: uuid('idp oidc'), name: 'Suppliers', type: 'oidc', config: { client_id: 'cloudflare-access', auth_url: 'https://login.example.org/authorize', token_url: 'https://login.example.org/token', certs_url: 'https://login.example.org/keys', claims: ['department'], pkce_enabled: true }, scim_config: { enabled: false } },
    { id: uuid('idp github'), name: 'Developers', type: 'github', config: { client_id: 'Iv1.0123456789abcdef' }, scim_config: {} },
  ],
  'access/users': [
    person('ana@example.com', 'Ana Example', true, true, 0.1),
    person('noor@example.com', 'Noor Sample', true, true, 1),
    person('sam@example.net', '', true, false, 9),
    person('maximiliane.von-und-zu-beispielhausen@consulting.example.net', 'Maximiliane von und zu Beispielhausen', true, false, 33),
    person('former@example.net', 'Former Contractor', false, false, 402),
    person('new@example.com', 'New Starter', false, false, null),
  ],
  'access/sign-ins': [
    signIn(1, 'ana@example.com', 'admin.example.com', 'google-apps', true, 0.02),
    signIn(2, 'sam@example.net', 'admin.example.com', 'onetimepin', false, 0.05, '198.51.100.23'),
    signIn(3, 'sam@example.net', 'admin.example.com', 'onetimepin', false, 0.052, '198.51.100.23'),
    signIn(4, 'noor@example.com', 'wiki.example.com', 'google-apps', true, 0.4, '2001:db8:10::4d'),
    signIn(5, 'maximiliane.von-und-zu-beispielhausen@consulting.example.net', 'staging.example.com/checkout', 'saml', true, 1.3, '192.0.2.77'),
    signIn(6, 'former@example.net', 'intranet.example.com', 'github', false, 6, '198.51.100.200'),
    signIn(7, 'ana@example.com', 'wiki.example.com', 'google-apps', true, 7.1),
  ],
  'gateway/rules': [
    rule(1, 'Block malware and phishing', 'dns', 'block', 'any(dns.security_category[*] in {68 80 83 117 131 153 175 176 178})', { description: 'Security categories that Cloudflare recommends', rule_settings: { block_page_enabled: true, block_reason: 'This site is not safe.' } }),
    rule(2, 'Allow the finance tools', 'http', 'allow', `any(http.request.uri.content_category[*] in {9}) and http.request.domains[0] in $${uuid('list Finance tools').replace(/-/g, '')}`, { identity: 'any(identity.groups.name[*] in {"finance"})' }),
    rule(3, 'Isolate web mail that is not ours, because attachments could otherwise reach managed laptops', 'http', 'isolate', 'any(app.type.ids[*] in {4})', { rule_settings: { biso_admin_controls: { version: 'v2', copy: 'remote_only' } } }),
    rule(4, 'No SSH to production', 'l4', 'block', 'net.dst.port == 22 and net.dst.ip in {10.0.8.0/24}', { schedule: { mon: '08:00-18:00', time_zone: 'Asia/Colombo' } }),
    rule(5, 'Safe search on guest Wi-Fi', 'dns', 'safesearch', '', { enabled: false }),
    rule(6, 'Use the office resolver for internal names', 'dns', 'override', 'any(dns.domains[*] == "corp.example.net")', { rule_settings: { override_ips: ['10.0.0.53'] } }),
    rule(7, 'Customer data stays here', 'http', 'block', `any(dlp.profiles[*] in {"${ZERO_TRUST.profiles[0].id}"})`, { description: 'Uploads with customer numbers' }),
  ],
  'gateway/lists': [gatewayList('Blocked sites', 'DOMAIN', 1204, 'Reported by the support team'), gatewayList('Finance tools', 'DOMAIN', 6), gatewayList('Office addresses', 'IP', 4, 'Every branch, including the two that open next year'), gatewayList('Company laptops, bought before the change to the new supplier', 'SERIAL', 88), gatewayList('Download links to scan', 'URL', 0), gatewayList('Contractors', 'EMAIL', 17)],
  'gateway/lists/child': ['bad.example.net', 'phishing.example.org', 'a-very-long-subdomain-that-was-reported-by-a-customer.login.example.net', 'tracker.example.com', 'ads.example.net', 'old-portal.example.org'].map((value, i) => ({ value, description: ['', 'Ticket 1042', '', '', 'Reported twice', ''][i], created_at: ago(i * 21 + 0.5) })),
  'gateway/locations': [location('Head office', ['203.0.113.1/32'], { client_default: true }), location('Colombo branch', ['198.51.100.0/28', '198.51.100.64/28']), location('Home offices without a fixed address', []), location('Guest Wi-Fi', ['203.0.113.200/32'], { ecs_support: true })],
  'networks/routes': [
    route('10.0.0.0/16', 730, 'home-server', VNET.main, 'default', 'Office network', 200),
    route('10.8.0.0/24', 730, 'home-server', VNET.lab, 'lab', '', 64),
    route('10.8.0.0/24', 731, 'old-laptop', VNET.main, 'default', 'Same range as the lab, kept apart by the virtual network while both exist', 64),
    route('2001:db8:10::/48', 730, 'home-server', VNET.main, 'default', 'IPv6 for the new building', 3),
    route('192.168.40.12/32', 731, 'old-laptop', VNET.lab, 'lab', 'Printer', 380),
  ],
  'networks/hostname-routes': [
    hostnameRoute('wiki.internal.example.com', 'suffix', 730, 'home-server', 'For the whole team', 80),
    hostnameRoute('build-server.development.internal.example.com', 'exact', 730, 'home-server', '', 21),
    hostnameRoute('payroll.internal.example.com', 'exact', 731, 'old-laptop', 'Only from managed laptops', 2),
  ],
  'networks/virtual-networks': [
    { id: VNET.main, name: 'default', is_default_network: true, comment: 'Created automatically', created_at: ago(500), deleted_at: null },
    { id: VNET.lab, name: 'lab', is_default_network: false, comment: '', created_at: ago(66), deleted_at: null },
    { id: uuid('vnet acquired'), name: 'acquired-company-with-overlapping-ranges', is_default_network: false, comment: 'Until both networks are renumbered', created_at: ago(18), deleted_at: null },
    { id: uuid('vnet test'), name: 'test', is_default_network: false, comment: '', created_at: ago(2), deleted_at: null },
  ],
  'devices/devices': [
    device('ANA-LAPTOP', 'windows', '10.0.26200', '2026.9.1204.0', 'ana@example.com', 0.01),
    device('noors-laptop.local', 'mac', '15.6.1', '2026.9.1204.0', 'noor@example.com', 0.3, 2),
    device('build-server-03.datacentre.example.net', 'linux', '6.12.0', '2026.4.950.0', 'non_identity@example.com', 0.002),
    device('Pixel', 'android', '16', '2.5.3', 'sam@example.net', 26),
    device('Reception tablet', 'ios', '19.1', '1.11.2', 'reception@example.com', 130, 0),
    device('OLD-DESKTOP', 'windows', '10.0.19045', '2024.6.415.0', 'former@example.net', 402, 0),
  ],
  'devices/posture': [
    check('Disk is encrypted', 'disk_encryption', 'BitLocker or FileVault on every drive', '1h', { requireAll: true }, 'windows'),
    check('Firewall is on', 'firewall', '', '5m', { enabled: true }, 'mac'),
    check('Windows is up to date', 'os_version', 'At least the autumn release', '1h', { operating_system: 'windows', version: '10.0.26100', operator: '>=' }, 'windows'),
    check('Endpoint protection from our own management server is installed and running', 'application', '', '30m', { path: 'C:\\Program Files\\Example\\agent.exe', running: true }, 'windows'),
    check('Intune says the laptop is fine', 'intune', '', '', { connection_id: uuid('connection intune'), compliance_status: 'compliant' }),
    check('No active threats', 'sentinelone_s2s', 'From the security team', '', { connection_id: uuid('connection sentinel'), active_threats: 0, operator: '==' }),
    check('Company laptop', 'serial_number', 'Serial number is in our list', '', { id: uuid('list Company laptops, bought before the change to the new supplier') }),
  ],

  'devices/connections': [
    { id: uuid('connection intune'), name: 'Company Intune', type: 'intune', interval: '1h', config: { client_id: '5c1f0c5e-0000-4000-8000-000000000001', client_secret: 'made-up-intune-secret', customer_id: '9a7b0000-0000-4000-8000-000000000002' } },
    { id: uuid('connection sentinel'), name: 'SentinelOne of the security team', type: 'sentinelone_s2s', interval: '10m', config: { api_url: 'https://acme.sentinelone.example.net', client_secret: 'made-up-sentinel-token' } },
    { id: uuid('connection tanium'), name: 'Tanium behind Access', type: 'tanium_s2s', interval: '1h', config: { api_url: 'https://tanium.example.com/plugin/products/gateway/graphql', access_client_id: 'made-up-tanium.access', access_client_secret: 'made-up-tanium-secret', client_secret: 'made-up-tanium-token' } },
    { id: uuid('connection uptycs'), name: 'Uptycs', type: 'uptycs', interval: '1h', config: { api_url: 'acme.uptycs.example.net', customer_id: 'acme', client_key: 'made-up-uptycs-key', client_secret: 'made-up-uptycs-secret' } },
    { id: uuid('connection own'), name: 'Laptop score', type: 'custom_s2s', interval: '30m', config: { api_url: 'https://posture.example.com/score', access_client_id: 'made-up.access', access_client_secret: 'made-up-access-secret' } },
  ],
  'device-tests/tests': ZERO_TRUST.tests, 'device-tests/rules': ZERO_TRUST.rules, 'dlp/profiles': ZERO_TRUST.profiles, 'dlp/datasets': ZERO_TRUST.datasets,
  'devices/profiles': [
    profile(1, 'Contractors', 'Cannot turn the client off', 'any(identity.groups.name[*] in {"Contractors"})', 10),
    profile(2, 'Office network', '', 'network == "Head office"', 20),
    profile(3, 'Old laptops until the replacement in spring', 'Keeps the older tunnel protocol', 'os.name == "windows" and os.version == "10.0.19045"', 300, false),
  ],

  'turnstile/turnstile': [
    widget(1, 'Sign-up form', 'managed', ['example.com'], 210),
    widget(2, 'Contact page', 'non-interactive', ['example.com', 'www.example.com', 'example.net', 'example.org'], 88, { clearance_level: 'managed' }),
    widget(3, 'Checkout on all regional shops, including the ones that share a backend', 'invisible', ['shop.example.com', 'shop.example.net'], 12, { bot_fight_mode: true, ephemeral_id: true }),
    widget(4, 'localhost', 'managed', ['localhost'], 0.5),
    widget(5, 'Newsletter', 'managed', ['news.example.org'], 700),
  ],
  'firewall/ip-rules': [
    visitor(1, 'ip', '203.0.113.7', 'block', 'Password guessing', 3),
    visitor(2, 'ip_range', '198.51.100.0/24', 'managed_challenge', '', 48),
    visitor(3, 'asn', 'AS64496', 'js_challenge', 'Hosting company with many scrapers, reviewed every quarter by the platform team', 130),
    visitor(4, 'ip6', '2001:db8::7', 'whitelist', 'Monitoring', 300),
    visitor(5, 'country', 'T1', 'challenge', 'Tor', 410),
  ],
  'firewall/lists': [
    ruleList('office_addresses', 'ip', 6, 3, 'Every branch', 4),
    ruleList('blocked_networks', 'asn', 21, 1, '', 40),
    ruleList('marketing_redirects', 'redirect', 640, 1, 'Short links from printed brochures. Do not delete: they stay in print for years.', 1),
    ruleList('old_shop_addresses', 'redirect', 212, 0, 'From before the move to the new shop', 30),
    ruleList('brochure_2027', 'redirect', 0, 0, '', 0.5),
    ruleList('partner_hostnames', 'hostname', 0, 0, '', 88),
    ruleList('allowed_monitoring_and_uptime_services', 'ip', 118, 0, '', 260),
  ],
  'firewall/lists/child': [
    entry(1, '203.0.113.0/28', 'example.com', 64496, 'https://example.com/new', 'Head office', 200),
    entry(2, '198.51.100.7', 'shop.example.com', 64497, 'https://shop.example.com/spring-sale?utm_source=print&utm_campaign=brochure-2026', '', 91),
    entry(3, '2001:db8:10::/48', '*.example.net', 64500, 'https://example.net/', 'New building', 12),
    entry(4, '203.0.113.99', 'a-rather-long-hostname-used-by-a-partner.example.org', 65550, 'https://example.org/welcome', 'Remove once the partner has moved to its own network', 3),
    entry(5, '192.0.2.14', 'docs.example.com', 65551, 'https://docs.example.com/start', '', 0.2),
  ],
  'insights/insights': [
    insight(1, 'example.com', 'exposed_infrastructure', 'exposed_infrastructure', 'Critical', 2),
    insight(2, 'old-portal.example.net', 'dangling_a_record', 'exposed_infrastructure', 'Moderate', 33),
    insight(3, 'example.org', 'dmarc_record_missing', 'email_security', 'Moderate', 90),
    insight(4, 'noor@example.com', 'users_without_mfa', 'weak_authentication', 'Critical', 14),
    insight(5, 'internal-reporting-dashboard.eu-west.example.net', 'always_use_https_not_enabled', 'insecure_configuration', 'Low', 210),
    insight(6, 'example.net', 'bot_fight_mode_not_enabled', 'configuration_suggestion', 'Low', 400),
  ],
  'load-balancing/pools': [
    pool('eu', 'europe', [origin('fra-1', '203.0.113.10', { weight: 0.7, header: { Host: ['origin.example.com'] } }), origin('fra-2', '203.0.113.11', { weight: 0.3 }), origin('ams-1', '203.0.113.12', { enabled: false })], { description: 'Main servers', notification_email: 'ops@example.com', check_regions: ['WEU', 'EEU', 'ENAM'] }),
    pool('us', 'north-america', [origin('iad-1', 'iad.origin.example.com')], { monitor: MONITOR.api }),
    pool('ap', 'asia-pacific-including-the-new-colombo-location', [origin('cmb-1', '2001:db8::21'), origin('sin-1', '198.51.100.21')], { description: 'Opens to visitors next month', enabled: false }),
    pool('old', 'maintenance', [origin('static-page', 'acme-docs.pages.example.com')], { monitor: null }),
    pool('west', 'oregon', [origin('pdx-1', '192.0.2.31', { port: 8443 }), origin('pdx-2', '192.0.2.32', { port: 8443, weight: 0.5 })], { monitor: MONITOR.api, minimum_origins: 1, check_regions: ['WNAM'], origin_steering: { policy: 'least_outstanding_requests' } }),
  ],
  'load-balancing/monitors': [
    monitor('web', 'Home page', 'https'),
    monitor('api', 'API health endpoint with a database check behind it', 'https', { path: '/v2/internal/health?deep=true', expected_codes: '2xx', interval: 30, header: { Host: ['api.example.com'] }, port: 8443 }),
    monitor('tcp', 'Mail server', 'tcp', { port: 25, interval: 300 }),
    monitor('ping', '', 'icmp_ping', { interval: 3600 }),
  ],

  'email-security/allowed': LISTS.allowed,
  'email-security/blocked': LISTS.blocked,
  'email-security/domains': LISTS.domains,
  'email-security/names': LISTS.names,

  'members/members': MEMBERS,
  'members/groups': TEAMS,
  'members/groups/child': MEMBERS.filter((m) => PEOPLE[TEAMS[0].id].includes(m.email)).map(({ id, email, status }) => ({ id, email, status })),
  'notifications/alerts': [
    alert(1, 'Certificate problems', 'universal_ssl_event_type', 'Someone has to act before visitors see an error', { mechanisms: { email: [{ id: 'ops@example.com' }, { id: 'security@example.com' }], webhooks: [{ id: HOOK.chat }] } }),
    alert(2, 'Origin is unreachable', 'load_balancing_health_alert', '', { filters: { pool_id: [POOL.eu], new_health: ['Unhealthy'] }, mechanisms: { webhooks: [{ id: HOOK.pager }] } }),
    alert(3, 'Weekly summary of everything that changed on any of our production domains', 'weekly_account_overview', '', { alert_interval: '24h' }),
    alert(4, 'Attack alerts', 'dos_attack_l7', 'Paused during the load test', { enabled: false }),
    alert(5, 'Usage above budget', 'billing_usage_alert', '', { filters: { limit: ['100000000'], product: ['worker_requests'] } }),
    alert(6, 'More than in a normal month', 'billing_budget_alert', 'Look at Workers first', { filters: { total_spend_dollars: ['50'] }, mechanisms: { email: [{ id: 'billing@example.com' }], webhooks: [{ id: HOOK.chat }] } }),
    alert(7, 'Far too much', 'billing_budget_alert', '', { filters: { total_spend_dollars: ['200'] }, enabled: false }),
  ],
  'notifications/webhooks': [
    { id: HOOK.chat, name: 'Team chat', type: 'slack', url: 'https://hooks.example.com/services/T000/B000/made-up', created_at: ago(200), last_success: ago(0.4), last_failure: null },
    { id: HOOK.pager, name: 'On-call pager', type: 'generic', url: 'https://pager.example.net/v2/enqueue?team=platform&severity=critical&source=cloudflare', created_at: ago(90), last_success: ago(12), last_failure: ago(3), headers: [{ name: 'X-Team', value: 'platform', secret: false }, { name: 'Authorization', secret: true }] },
    { id: hex('hook test'), name: 'Test receiver', type: 'generic', url: 'https://test.example.org/hook', created_at: ago(1), last_success: null, last_failure: ago(1) },
    { id: hex('hook discord'), name: 'Community server', type: 'discord', url: 'https://discord.example.com/api/webhooks/1', created_at: ago(300), last_success: ago(290), last_failure: null },
  ],
  'notifications/history': [
    sent(1, 'Origin is unreachable', 'load_balancing_health_alert', '', HOOK.pager, 'webhook', 0.2, 2, '{"name":"Origin is unreachable","text":"Pool europe is unhealthy.\\nServer eu-1 answered with 503.","data":{"pool":"europe"},"ts":1766640000}'),
    sent(6, 'Origin is unreachable', 'load_balancing_health_alert', '', HOOK.pager, 'webhook', 0.21, 2, '{"name":"Origin is unreachable","text":"Pool europe is healthy again.","ts":1766639000}'),
    sent(2, 'Certificate problems', 'universal_ssl_event_type', 'Someone has to act before visitors see an error', 'ops@example.com', 'email', 3, 1, '<html><head><title>Mail</title><style>p { margin: 0 }</style></head><body><h1>Certificate renewed</h1><p>The certificate for example.net &amp; *.example.net was renewed. It is valid for 90 days.</p><p>Nobody has to do anything.</p></body></html>'),
    sent(3, 'Weekly summary of everything that changed on any of our production domains', 'weekly_account_overview', '', 'ops@example.com', 'email', 6, 3, 'Your domains answered 2.1 million requests this week, 4% more than in the week before. 68% of them came from the cache, and 312 threats were stopped.'),
    sent(4, 'Attack alerts', 'dos_attack_l7', 'Paused during the load test', 'security@example.com', 'email', 40, 4, 'An attack of 41,000 requests per second on example.com was stopped after 90 seconds.'),
    sent(5, 'Certificate problems', 'universal_ssl_event_type', '', HOOK.chat, 'webhook', 61, 1, ''),
  ],
  'tokens/tokens': ACCOUNT_TOKENS,
  'billing/subscriptions': [
    plan(1, 'pro', 'Pro Website', 'Paid', 25, 'monthly', 11, { id: COM, name: 'example.com' }, [part('page_rules', 'Page rules', 'sum', 25, 20, 1), part('wildcard_dns', 'Proxied wildcards', 'enum', 1, 1, 0), part('waf', 'Managed rules', 'enum', 1, 1, 0), part('argo', 'Argo Smart Routing', 'usage', 0, 0, 0.1), part('polish', 'Polish', 'enum', 0, 0, 0)]),
    plan(2, 'workers_paid', 'Workers Paid', 'Paid', 5, 'monthly', 6),
    plan(3, 'advanced_certificate_manager', 'Advanced Certificate Manager', 'Trial', 0, 'monthly', 14, { id: COM, name: 'example.com' }),
    plan(4, 'load_balancing', 'Load Balancing', 'AwaitingPayment', 15, 'monthly', -2, { id: NET, name: 'example.net' }),
    plan(5, 'free', '', 'Provisioned', 0, 'yearly', 200, { id: ORG, name: 'example.org' }),
    plan(6, 'teams_standard', 'Zero Trust Standard', 'Cancelled', 84, 'yearly', 41),
  ],
  'billing/bills': [
    bill(7, 'Load Balancing for example.net', 'charge', 15, 'unpaid', 2),
    bill(6, 'Pro Website for example.com and Workers Paid', 'charge', 47.03, 'paid', 12),
    bill(5, 'Pro Website for example.com and Workers Paid', 'charge', 44.18, 'paid', 42),
    bill(4, 'Refund for Load Balancing, cancelled within the first week of the billing period', 'refund', -15, 'refunded', 55),
    bill(3, 'Pro Website for example.com, Workers Paid and Load Balancing', 'charge', 61.2, 'paid', 72),
    bill(2, 'Pro Website for example.com', 'charge', 25, 'failed', 103),
    bill(1, '', 'charge', 25, 'paid', 133),
  ],
  'registrar/registrar': [registration('example.com', 'active', 311), registration('example.net', 'active', 24, false), registration('example.org', 'transfer_pending', 140, true, false), registration('a-long-name-that-marketing-once-asked-for.example', 'expired', -9, false), registration('new-brand.example', 'registration_pending', 365), registration('lapsed.example', 'redemption_period', -38, false, false)],
  'web-analytics/web-analytics': [site(1, 'example.com', true, 400), site(2, 'example.net', false, 120, undefined, NET), site(3, '', false, 33, 'help.partner-with-a-long-name.example.org'), site(4, 'example.org', true, 2, undefined, ORG)],
  'web-analytics/web-analytics/child': [{ id: uuid('count rule 1'), host: 'example.com', paths: ['*'], inclusive: true, is_paused: false, priority: 1, created: ago(400) }, { id: uuid('count rule 2'), host: 'example.com', paths: ['/admin/*', '/internal/*'], inclusive: false, is_paused: false, priority: 2, created: ago(60) }, { id: uuid('count rule 3'), host: 'preview.example.com', paths: ['*'], inclusive: false, is_paused: true, priority: 3, created: ago(8) }],
  'logpush/logpush': [
    { id: 101, name: 'requests-to-r2', dataset: 'http_requests', enabled: true, destination_conf: 'r2://logs/http/{DATE}?account-id=made-up&access-key-id=made-up&secret-access-key=made-up-storage-key', destination_name: 'r2://logs/http/{DATE}', output_options: { field_names: ['ClientIP', 'ClientRequestHost', 'EdgeResponseStatus', 'EdgeStartTimestamp', 'RayID'], timestamp_format: 'rfc3339', sample_rate: 0.1, 'CVE-2021-44228': true, record_prefix: '{' }, max_upload_interval_seconds: 60, max_upload_bytes: 0, max_upload_records: null, last_complete: ago(0.003), last_error: null, error_message: null },
    { id: 102, name: '', dataset: 'firewall_events', enabled: false, destination_conf: 's3://example-logs/firewall?region=eu-west-1', destination_name: 's3://example-logs/firewall', last_complete: ago(60), last_error: ago(59), error_message: 'Access denied' },
  ],
  'logs/logpush': [
    { id: 201, name: 'visitors', dataset: 'http_requests', enabled: true, destination_conf: 'https://logs.example.com/cloudflare?header_Authorization=Bearer%20made-up-storage-key', destination_name: 'logs.example.com/cloudflare', output_options: { field_names: ['ClientCountry', 'ClientRequestURI', 'EdgeResponseStatus', 'EdgeStartTimestamp'], timestamp_format: 'rfc3339', sample_rate: 1 }, last_complete: ago(0.002), last_error: null, error_message: null },
    { id: 202, name: 'errors', dataset: 'http_requests', enabled: true, destination_conf: 's3://example-logs/errors?region=eu-west-1', destination_name: 's3://example-logs/errors', output_options: { field_names: ['ClientRequestURI', 'EdgeResponseStatus', 'RayID'], timestamp_format: 'unixnano' }, last_complete: ago(2), last_error: ago(0.01), error_message: 'error writing to the destination: AccessDenied, status code 403' },
    { id: 203, name: '', dataset: 'dns_logs', enabled: true, destination_conf: 'r2://logs/dns/{DATE}?account-id=made-up&access-key-id=made-up&secret-access-key=made-up-storage-key', destination_name: 'r2://logs/dns/{DATE}', output_options: { field_names: ['QueryName', 'QueryType', 'Timestamp'], timestamp_format: 'rfc3339' }, last_complete: null, last_error: null, error_message: null },
  ],
  'billing/spending': [
    spendPolicy(1, 'Stop Workers at 50 dollars', 'usage_block', 'workers', 5000, 3120, 'below_limit'),
    spendPolicy(2, 'Mail about Durable Objects', 'notification', 'durable_objects', 2000, 1804, 'below_limit'),
    spendPolicy(3, 'Old limit from the launch week', 'usage_block', 'workers', 12_000, null, 'disabled', { enabled: false, notification_email: '' }),
    spendPolicy(4, 'Durable Objects never above 15 dollars', 'usage_block', 'durable_objects', 1500, 1512, 'limit_reached'),
  ],

  'ssl/edge': [
    pack(1, ['example.com', '*.example.com'], 'universal', 'active', 'google', 61),
    pack(2, ['example.com', 'shop.example.com', '*.shop.example.com', 'api.example.com'], 'advanced', 'active', 'lets_encrypt', 12),
    pack(3, ['example.com', 'internal-reporting-dashboard.eu-west.example.com'], 'advanced', 'pending_validation', 'ssl_com', null),
    pack(4, ['old.example.com'], 'advanced', 'expired', 'google', -20),
  ],
  'ssl/origin': [originCert(1, ['*.example.com', 'example.com'], 'origin-rsa', 5100), originCert(2, ['api.example.com'], 'origin-ecc', 40), originCert(3, ['staging.example.com', '*.staging.example.com', 'preview.staging.example.com'], 'origin-ecc', 900), originCert(4, ['old-server.example.com'], 'origin-rsa', -3)],
  'ssl/custom': [custom(1, ['example.com', 'www.example.com'], 'ExampleTrust', 'active', 200), custom(2, ['pay.example.com'], 'Example Extended Validation Certificate Authority G2', 'active', 18), custom(3, ['legacy.example.com'], 'ExampleTrust', 'expired', -44), custom(4, ['new.example.com'], 'ExampleTrust', 'initializing', 360)],
  'ssl/client': [client(1, 'Warehouse scanner 1', 'active', 100, 3550), client(2, 'Mobile app, production build for both stores', 'active', 30, 335), client(3, 'Partner API', 'pending_revocation', 400, 700), client(4, 'Lost phone', 'revoked', 500, 90)],
  'security/ip-rules': [
    visitor(11, 'ip', '203.0.113.66', 'block', 'Comment spam', 6),
    visitor(12, 'country', 'XX', 'managed_challenge', '', 30),
    visitor(13, 'ip_range', '198.51.100.0/24', 'whitelist', 'Our own office, so that nobody has to solve a challenge before the morning meeting', 200),
    visitor(14, 'asn', 'AS64500', 'js_challenge', '', 75),
  ],
  'security/user-agents': [
    agent(1, 'BadBot/1.0', 'block', 'Ignores robots.txt'),
    agent(2, 'Mozilla/5.0 (compatible; ExampleScraper/2.7; +https://scraper.example.net/about-our-very-polite-robot)', 'managed_challenge', ''),
    agent(3, 'curl/8.4.0', 'js_challenge', 'Only while the campaign runs', true),
    agent(4, 'OldFeedReader/0.9', 'challenge', ''),
  ],
  'security/lockdown': [
    lockdown(1, ['example.com/admin*'], ['203.0.113.0/28', '203.0.113.99'], 'Administration only from the office', 120),
    lockdown(2, ['staging.example.com/*', 'preview.example.com/*', 'internal-reporting-dashboard.example.com/*'], ['198.51.100.7', '2001:db8::7', '192.0.2.0/24'], '', 44),
    lockdown(3, ['example.com/wp-login.php'], ['203.0.113.99'], 'Paused while a contractor works from home', 300, true),
    lockdown(4, ['api.example.com/internal/*'], ['10.0.0.1'], '', 8),
  ],
  'security/scripts': [
    script(1, 'https://example.com/assets/app-4f9a21.js', 90, 0.01),
    script(2, 'https://cdn.example.net/analytics/v4/collect.min.js?site=example.com&consent=required&region=ap-south', 300, 0.02),
    script(3, 'https://evil.example.org/skimmer.js', 2, 0.5, true),
    script(4, 'https://widgets.example.net/chat.js', 41, 40),
    script(5, 'https://example.com/legacy/jquery.js', 420, 66),
  ],
  'balancing/balancers': [
    balancer(1, 'www.example.com', ['eu', 'us', 'ap'], 'dynamic_latency', { description: 'Main website', session_affinity: 'cookie' }),
    balancer(2, 'api.example.com', ['us', 'eu'], 'geo', { region_pools: { WEU: [POOL.eu], ENAM: [POOL.us] } }),
    balancer(3, 'uploads-for-large-files-from-partners.example.com', ['eu'], 'off', { proxied: false, enabled: false }),
    balancer(4, 'status.example.com', ['old'], 'random'),
    balancer(5, 'shop.example.com', ['west', 'eu', 'us'], 'off', { description: 'Fails over from Oregon to Europe', fallback_pool: POOL.old, session_affinity: 'ip_cookie', session_affinity_ttl: 7200, session_affinity_attributes: { drain_duration: 600, samesite: 'Auto', secure: 'Auto', zero_downtime_failover: 'temporary' }, adaptive_routing: { failover_across_pools: true }, rules: [{ name: 'API to its own servers', condition: 'starts_with(http.request.uri.path, "/api/")', overrides: { default_pools: [POOL.us], session_affinity: 'none' }, priority: 0, disabled: false, terminates: true }, { name: 'Closed on public holidays', condition: 'http.request.uri.path eq "/orders"', fixed_response: { status_code: 503, content_type: 'text/plain', message_body: 'Orders are closed today.' }, priority: 1, disabled: true }] }),
    balancer(6, 'app.example.com', ['eu', 'us'], 'random', { random_steering: { default_weight: 1, pool_weights: { [POOL.eu]: 0.75, [POOL.us]: 0.25 } } }),
  ],
  'balancing/health': [
    health(1, 'Web server', 'origin.example.com', 'HTTPS', 'healthy', ''),
    health(2, 'Checkout service behind the old firewall', '203.0.113.40', 'HTTPS', 'unhealthy', 'Response code mismatch: expected 200, received 503', { consecutive_fails: 14 }),
    health(3, 'SSH bastion', '2001:db8::22', 'TCP', 'unknown', '', { interval: 300 }),
    health(4, 'Old API', 'old-api.example.com', 'HTTP', 'suspended', '', { suspended: true, interval: 3600 }),
  ],
  'balancing/waiting': [
    room(1, 'ticket_sale', 'shop.example.com', '/tickets', 2000, 500, { description: 'Opens every Friday at noon' }),
    room(2, 'login', 'example.com', '/login', 200, 200, { suspended: true }),
    room(3, 'spring_campaign_with_television_advertisement', 'www.example.com', '/campaigns/spring-2027/landing-page', 50_000, 12_000, { session_duration: 15, queueing_method: 'random' }),
    room(4, 'api', 'api.example.com', '/', 400, 200),
  ],
  'hostnames/hostnames': [
    hostname(1, 'app.customer-one.example.net', 'active', 'active', 'http', 210),
    hostname(2, 'shop.customer-two.example.org', 'pending', 'pending_validation', 'txt', 0.4),
    hostname(3, 'bookings.the-longest-hotel-name-in-the-region.example.org', 'active', 'pending_deployment', 'http', 1, 'eu.origin.example.com'),
    hostname(4, 'old.customer-three.example.net', 'moved', 'expired', 'email', 600),
    hostname(5, 'portal.customer-four.example.net', 'blocked', 'initializing', 'http', 9),
    hostname(6, 'club.example.org', 'pending', 'pending_validation', 'txt', 0.1),
  ],
  'hostnames/spectrum': [spectrum(1, 'ssh.example.com', 'tcp/22', ['tcp://203.0.113.22:22'], 40), spectrum(2, 'game.example.com', 'udp/27015', ['udp://198.51.100.8:27015', 'udp://198.51.100.9:27015', 'udp://198.51.100.10:27015'], 3), spectrum(3, 'mqtt-devices-europe.example.com', 'tcp/8883', ['tcp://mqtt.example.net:8883'], 200), spectrum(4, 'mail.example.com', 'tcp/25-26', ['tcp://203.0.113.25:25-26'], 420)],
  'snippets/snippets': [snippet('add_security_headers', 200, 14), snippet('redirect_old_blog', 90, 90), snippet('ab_test_checkout_button_colour_for_returning_visitors', 12, 0.2), snippet('strip_tracking_parameters', 40, 33)],
  'logins/detections': [
    { id: hex('login 1'), username: 'lookup_json_string(http.request.body.raw, "user")', password: 'lookup_json_string(http.request.body.raw, "secret")' },
    { id: hex('login 2'), username: 'url_decode(http.request.body.form["customer_number_or_email_address"][0])' },
  ],
  'transfers/peers': [
    { id: hex('peer 1'), name: 'Second provider, Frankfurt', ip: '192.0.2.53', port: 53, ixfr_enable: true, tsig_id: hex('tsig 1') },
    { id: hex('peer 2'), name: 'Second provider, Singapore', ip: '2001:db8:53::1', port: 5353, ixfr_enable: false, tsig_id: hex('tsig 1') },
    { id: hex('peer 3'), name: 'Old nameserver in the office', ip: null, port: null, ixfr_enable: null, tsig_id: null },
  ],
  'transfers/acls': [{ id: hex('acl 1'), name: 'Second provider', ip_range: '192.0.2.0/28' }, { id: hex('acl 2'), name: 'Second provider, IPv6', ip_range: '2001:db8:53::/64' }],
  'transfers/tsigs': [{ id: hex('tsig 1'), name: 'tsig.example.com.', algo: 'hmac-sha512.', secret: 'made-up-secret-1' }, { id: hex('tsig 2'), name: 'old-key.example.com.', algo: 'hmac-sha512.', secret: 'made-up-secret-2' }],
  ...RARE,
  'apishield/labels': shield.LABELS, 'apishield/schemas': shield.SCHEMAS, 'apishield/token-configs': shield.CONFIGS, 'apishield/token-rules': shield.RULES,
  'snippets/error-pages': [asset('500_error_template', 'Shown when the server fails', 18_440, 60), asset('maintenance', 'Planned work, with a link to the status page', 7210, 9), asset('blocked_visitors_from_regions_that_the_shop_does_not_serve', 'Shown instead of the shop', 25_900, 210)],
};
