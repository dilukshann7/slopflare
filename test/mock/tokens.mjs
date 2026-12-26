/** Made-up API tokens and what can be given to one. The IDs of the account and its domains are those of server.mjs. */
import { createHash } from 'node:crypto';

const hex = (seed) => createHash('md5').update(`token ${seed}`).digest('hex');
const mock = (seed) => createHash('md5').update(`mock ${seed}`).digest('hex');
const at = (days) => new Date(Date.now() + days * 86_400_000).toISOString().replace(/\.\d+Z$/, 'Z');

const ACCOUNT = mock(1), COM = mock(3), NET = mock(4);
/** The ID that Cloudflare gives the token of this app when it is asked to check it. */
export const APP_TOKEN = mock(9);

const SCOPES = { a: 'com.cloudflare.api.account', z: 'com.cloudflare.api.account.zone', u: 'com.cloudflare.api.user', b: 'com.cloudflare.edge.r2.bucket' };
const RW = ['Read', 'Write'];
const LIST = [
  ['a', 'account_and_billing', RW, ['Account Settings', 'Account API Tokens', 'Billing', 'Notifications']], ['a', 'account_and_billing', ['Read'], ['Access: Audit Logs']],
  ['a', 'developer_platform', RW, ['Workers Scripts', 'Workers KV Storage', 'Workers R2 Storage', 'D1', 'Queues', 'Pages', 'Hyperdrive', 'Pipelines', 'Workers CI', 'Workers Containers', 'Secrets Store', 'Vectorize']], ['a', 'developer_platform', ['Read'], ['Workers Tail', 'Workers Observability']],
  ['a', 'ai_and_machine_learning', RW, ['Workers AI', 'AI Gateway']], ['a', 'ai_and_machine_learning', ['Read', 'Run', 'Write'], ['AI Search']],
  ['a', 'app_security', RW, ['Account Firewall Access Rules', 'Turnstile Sites', 'Account Security Center Insights']],
  ['a', 'cloudflare_one_and_zero_trust', RW, ['Access: Apps and Policies', 'Access: Service Tokens', 'Cloudflare Tunnel', 'Zero Trust']], ['a', 'cloudflare_one_and_zero_trust', ['Revoke'], ['Access: Apps and Policies']],
  ['a', 'analytics_and_logs', ['Read'], ['Account Analytics']], ['a', 'analytics_and_logs', RW, ['Logs']],
  ['a', 'network_services', RW, ['Load Balancing: Monitors and Pools', 'Magic Transit', 'IP Prefixes: BGP On Demand']],
  ['a', 'media', RW, ['Images', 'Stream', 'Realtime']], ['a', 'email_and_messaging', RW, ['Email Routing Addresses']],
  ['z', 'dns_and_zones', RW, ['DNS', 'Zone', 'Zone Settings', 'SSL and Certificates']],
  ['z', 'cache_and_performance', [], ['Cache Purge']], ['z', 'cache_and_performance', RW, ['Cache Settings']],
  ['z', 'app_security', RW, ['Firewall Services', 'Zone WAF', 'Page Shield', 'Bot Management']],
  ['z', 'rules_and_configuration', RW, ['Page Rules', 'Zone Transform Rules', 'Dynamic URL Redirects', 'Config Settings', 'Origin']],
  ['z', 'developer_platform', RW, ['Workers Routes']], ['z', 'analytics_and_logs', ['Read'], ['Analytics']], ['z', 'analytics_and_logs', RW, ['Logs']],
  ['z', 'network_services', RW, ['Load Balancers', 'Waiting Rooms']], ['z', 'email_and_messaging', RW, ['Email Routing Rules']],
  ['u', 'account_and_billing', RW, ['User Details', 'Memberships', 'API Tokens']],
  ['b', 'developer_platform', RW, ['Workers R2 Storage Bucket Item']],
];
export const GROUPS = LIST.flatMap(([scope, category, levels, names]) => names.flatMap((base) => (levels.length ? levels.map((l) => `${base} ${l}`) : [base]).map((name) => ({ id: hex(`group ${scope} ${name}`), name, category, scopes: [SCOPES[scope]], is_selectable: !/^(IP Prefixes|Magic Transit)/.test(name) }))));
/** Everything for a token of an account. The permissions of a person are not among them. */
export const ACCOUNT_GROUPS = GROUPS.filter((g) => g.scopes[0] !== SCOPES.u);
const group = (scope) => (name) => { const { id, name: n } = GROUPS.find((g) => g.name === name && g.scopes[0] === SCOPES[scope]) ?? {}; if (!id) throw new Error(`No permission ${name}`); return { id, name: n }; };

const policy = (seed, scope, names, resources, effect = 'allow') => ({ id: hex(`policy ${seed}`), effect, permission_groups: names.map(group(scope)), resources });
const here = { [`${SCOPES.a}.${ACCOUNT}`]: '*' }, allZones = { [`${SCOPES.a}.${ACCOUNT}`]: { [`${SCOPES.z}.*`]: '*' } }, zone = (...ids) => Object.fromEntries(ids.map((id) => [`${SCOPES.z}.${id}`, '*']));
const token = (name, status, used, ends, made, policies, more = {}) => ({ id: hex(name), name, status, ...(used !== null && { last_used_on: at(-used) }), ...(ends !== null && { expires_on: at(ends) }), issued_on: at(-made), modified_on: at(-made / 2), policies, creator_email_at_creation: 'ana@example.com', token_prefix: 'cfat', token_suffix: hex(`end ${name}`).slice(0, 4), ...more });

export const ACCOUNT_TOKENS = [
  token('Terraform', 'active', 0.02, 80, 285, [policy('tf zones', 'z', ['DNS Write', 'Zone Write', 'Zone Settings Write', 'Page Rules Write'], allZones), policy('tf account', 'a', ['Account Settings Read', 'Workers Scripts Write', 'Workers KV Storage Write', 'Load Balancing: Monitors and Pools Write'], here)], { condition: { request_ip: { in: ['198.51.100.0/24', '2001:db8:40::/48'], not_in: ['198.51.100.13/32'] } } }),
  token('Deploy Workers from the continuous integration server of the web team', 'active', 1.5, null, 130, [policy('ci', 'a', ['Workers Scripts Write', 'Workers Tail Read'], here), policy('ci routes', 'z', ['Workers Routes Write'], zone(COM, NET))]),
  token('Old backup script', 'expired', 390, -30, 760, [policy('backup', 'a', ['D1 Read', 'Workers R2 Storage Write'], here)], { token_prefix: undefined, token_suffix: undefined, creator_email_at_creation: undefined }),
  token('Read-only dashboard', 'disabled', 45, 320, 45, [policy('board', 'z', ['Analytics Read'], { [`${SCOPES.z}.*`]: '*' }), policy('board account', 'a', ['Account Analytics Read', 'Billing Read'], here)]),
  // The policy that takes something away cannot be shown in the form of the app.
  token('Just created', 'active', null, 7, 0.01, [policy('new', 'z', ['DNS Write'], allZones), policy('not net', 'z', ['DNS Write'], zone(NET), 'deny')]),
];
export const OWN_TOKENS = [
  token('Slopflare', 'active', 0, null, 60, [policy('app zones', 'z', ['DNS Write', 'Zone Write', 'Analytics Read'], { [`${SCOPES.z}.*`]: '*' }), policy('app account', 'a', ['Account Settings Write', 'Workers Scripts Write', 'Billing Read', 'Account Analytics Read'], { [`${SCOPES.a}.*`]: '*' }), policy('app user', 'u', ['API Tokens Write', 'User Details Write', 'Memberships Write'], { [`${SCOPES.u}.ana`]: '*' })], { id: APP_TOKEN, token_prefix: 'cfut' }),
  token('Certificates on the home server', 'active', 0.4, 200, 165, [policy('acme', 'z', ['DNS Write', 'Zone Read'], zone(COM))], { token_prefix: 'cfut', condition: { 'request.ip': { in: ['203.0.113.22/32'] } } }),
  token('A test from last year', 'active', 340, null, 380, [policy('test', 'z', ['Cache Purge'], zone(COM, mock('hidden zone')))], { token_prefix: 'cfut' }),
];
