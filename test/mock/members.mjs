/** Made-up people of an account, what they may do, and where. The IDs of the account and its domains are those of server.mjs. */
import { createHash } from 'node:crypto';

const hex = (seed) => createHash('md5').update(`seed ${seed}`).digest('hex');
const mock = (seed) => createHash('md5').update(`mock ${seed}`).digest('hex');
const ago = (days) => new Date(Date.now() - days * 86_400_000).toISOString();

export const ACCOUNT = mock(1);
export const DOMAINS = { com: mock(3), net: mock(4), org: mock(5) };
const KEY = `com.cloudflare.api.account.${ACCOUNT}`;
const ZONE = 'com.cloudflare.api.account.zone';

const role = (key, name, description, scopes = 'com.cloudflare.api.account', more = {}) => [key, { id: hex(`role ${key}`), name, meta: { description, editable: 'false', label: key.replace(/-/g, '_'), scopes, ...more } }];
const ROLE = Object.fromEntries([
  role('admin', 'Super Administrator - All Privileges', 'Can edit any Cloudflare setting, make purchases, update billing, and manage memberships.'),
  role('administrator', 'Administrator', 'Can access the full account, except for membership management and billing.'),
  role('read-only', 'Administrator Read Only', 'Can access the full account in read-only mode.'),
  role('dns', 'DNS', 'Can edit DNS records.'),
  role('analytics', 'Analytics', 'Can read Analytics.'),
  role('billing', 'Billing', 'Can edit the account’s billing profile and subscriptions.'),
  role('workers', 'Workers Platform Admin', 'Can edit Workers and everything that they use.'),
  role('cache', 'Cache Purge', 'Can purge the edge cache.'),
  role('old', 'Legacy Reader', 'Was replaced by Administrator Read Only.', undefined, { deprecated: 'true' }),
  role('zone-admin', 'Domain Administrator', 'Grants full access to domains in an account, and read-only access to account-wide Firewall, Access, and Worker resources.', ZONE),
  role('zone-read', 'Domain Administrator Read Only', 'Grants read-only access to domains in an account, as well as account-wide Firewall, Access, and Worker resources.', ZONE),
  role('zone-dns', 'Domain DNS', 'Grants access to edit DNS settings for domains.', ZONE),
  role('zone-cache', 'Cache Domain Purge', 'Grants access to purge the edge cache of a domain.', ZONE),
  role('zone-shield', 'Domain Page Shield', 'Grants write access to Page Shield for domains.', ZONE),
  role('tunnel', 'Cloudflare Tunnel Instance Admin', 'Can edit a single tunnel.', 'com.cloudflare.api.account.tunnel'),
]);
export const PERMISSION_GROUPS = Object.values(ROLE);

const place = (seed, name, objects, editable) => ({ id: hex(`place ${seed}`), name, meta: { editable: String(editable) }, scope: { key: KEY, objects: objects.map((key) => ({ key })) } });
const PLACE = {
  all: place('all', KEY, ['*'], false),
  com: place('com', `${ZONE}.${DOMAINS.com}`, [`${ZONE}.${DOMAINS.com}`], false),
  production: place('production', 'Production', [`${ZONE}.${DOMAINS.com}`, `${ZONE}.${DOMAINS.net}`], true),
  archive: place('archive', 'Old campaign sites', [`${ZONE}.${DOMAINS.org}`, `${ZONE}.${mock('hidden zone')}`], true),
  tunnel: place('tunnel', 'Home server', ['com.cloudflare.api.account.tunnel.00000000-0000-4000-8000-000000000001'], true),
};
export const PLACES = Object.values(PLACE);

const policy = (seed, roles, places) => ({ id: hex(`grant ${seed}`), access: 'allow', permission_groups: roles.map((r) => ROLE[r]), resource_groups: places.map((p) => PLACE[p]) });
/** Cloudflare lists the roles of a member once for every policy. */
export const rolesOf = (policies) => policies.flatMap((p) => p.permission_groups).map(({ id, name, meta }) => ({ id, name, description: meta?.description ?? '' }));
const member = (email, first_name, last_name, status, mfa, policies) => ({ id: hex(`member ${email}`), email, status, roles: rolesOf(policies), policies, user: status === 'pending' ? { email } : { id: hex(`person ${email}`), email, first_name, last_name, two_factor_authentication_enabled: mfa } });

/** The person that the token belongs to. */
export const ME = { id: hex('person ana@example.com'), email: 'ana@example.com', first_name: 'Ana', last_name: 'Example' };
export const MEMBERS = [
  member('ana@example.com', 'Ana', 'Example', 'accepted', true, [policy('ana', ['admin'], ['all'])]),
  member('noor@example.com', 'Noor', 'Sample', 'accepted', false, [policy('noor', ['dns', 'analytics', 'workers'], ['all'])]),
  member('accounts-payable-shared-mailbox@finance.example.com', '', '', 'accepted', true, [policy('payable', ['billing'], ['all'])]),
  member('sam@example.net', '', '', 'pending', false, [policy('sam', ['zone-dns', 'zone-cache'], ['production'])]),
  member('kit@example.net', 'Kit', 'Placeholder', 'accepted', true, [policy('kit workers', ['workers'], ['all']), policy('kit dns', ['zone-dns'], ['com'])]),
  // The role of this member is for one tunnel, which this app does not understand.
  member('lee@example.org', 'Lee', 'Partner', 'accepted', true, [policy('lee', ['zone-dns'], ['com']), policy('lee tunnel', ['tunnel'], ['tunnel'])]),
];

const team = (name, days, policies) => ({ id: hex(`team ${name}`), name, created_on: ago(days), modified_on: ago(days / 3), policies });
export const TEAMS = [
  team('Web team', 210, [policy('web dns', ['zone-dns'], ['production']), policy('web analytics', ['analytics'], ['all'])]),
  // Cloudflare leaves out the ID of the place if a policy was made with the API.
  team('Accounting', 90, [{ ...policy('accounting', ['billing'], ['all']), resource_groups: [{ scope: PLACE.all.scope }] }]),
  team('Partners who maintain the shop and its campaign pages', 14, []),
];
/** Who is in which group. */
export const PEOPLE = { [TEAMS[0].id]: ['noor@example.com', 'kit@example.net', 'sam@example.net'], [TEAMS[1].id]: ['accounts-payable-shared-mailbox@finance.example.com'], [TEAMS[2].id]: [] };
