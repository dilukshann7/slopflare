import { PHASES } from '../data/phases';
import { SECTIONS, ZONE } from '../data/resources';
import type { Resource } from './resource';
import { itemOf } from '../nav';

export type Access = 'edit' | 'read';

/**
 * What the link to Cloudflare asks for. The keys are documented at
 * developers.cloudflare.com/fundamentals/api/how-to/account-owned-token-template, and any other key
 * is dropped without a message. The second value is what "View and edit" asks for. The third lists
 * the permission groups that a page may name and that are not needed besides this one.
 */
const LINK: [key: string, most: Access, covers: string[]][] = [
  ['account_settings', 'edit', ['Account Settings', 'Turnstile Sites', 'Notifications']],
  ['account_analytics', 'read', ['Account Analytics']],
  ['account_api_tokens', 'read', ['Account API Tokens']],
  ['billing', 'read', ['Billing']],
  ['account_logs', 'edit', ['Logs']],
  ['workers_scripts', 'edit', ['Workers Scripts']],
  ['workers_kv_storage', 'edit', ['Workers KV Storage']],
  ['workers_r2', 'edit', ['Workers R2 Storage']],
  ['d1', 'edit', ['D1']],
  ['queues', 'edit', ['Queues']],
  ['page', 'edit', ['Pages']],
  ['images', 'edit', ['Images']],
  ['stream', 'edit', ['Stream']],
  ['access', 'edit', ['Access: Apps and Policies']],
  ['access_acct', 'edit', ['Access: Organizations, Identity Providers, and Groups']],
  ['access_custom_page', 'edit', ['Access: Custom Pages']],
  ['teams', 'edit', ['Zero Trust', 'Access: Users', 'Access: Service Tokens', 'Access: Audit Logs', 'Access: Mutual TLS Certificates', 'Access: SSH Auditing']],
  ['zone', 'edit', ['Zone']],
  ['zone_settings', 'edit', ['Zone Settings', 'Page Shield']],
  ['analytics', 'read', ['Analytics']],
  ['dns', 'edit', ['DNS']],
  ['ssl_and_certificates', 'edit', ['SSL and Certificates']],
  ['firewall_services', 'edit', ['Firewall Services']],
  ['page_rules', 'edit', ['Page Rules']],
  ['workers_routes', 'edit', ['Workers Routes']],
];

export function tokenUrl(access: Access) {
  const permissions = [
    ...LINK.map(([key, most]) => ({ key, type: access === 'edit' ? most : 'read' })),
    ...(access === 'edit' ? [{ key: 'cache', type: 'purge' }] : []),
  ];
  const url = new URL('https://dash.cloudflare.com/profile/api-tokens');
  url.searchParams.set('permissionGroupKeys', JSON.stringify(permissions));
  url.searchParams.set('accountId', '*');
  url.searchParams.set('zoneId', 'all');
  url.searchParams.set('name', access === 'edit' ? 'Slopflare' : 'Slopflare read-only');
  return url.href;
}

/** Some groups have one name in the API, which the definitions use, and another in the token form. */
const IN_FORM: Record<string, string> = {
  'Cache Settings': 'Cache Rules',
  Calls: 'Cloudflare Realtime',
  'Cloud Email Security:': 'Email Security',
  'Config Settings': 'Config Rules',
  'Custom Errors': 'Custom Error Rules',
  'Domain API Gateway': 'API Gateway',
  'Dynamic URL Redirects': 'Single Redirect',
  Images: 'Cloudflare Images',
  'IP Prefixes:': 'IP Prefixes',
  'Magic Firewall Packet Captures - Read PCAPs API': 'Magic Firewall Packet Captures',
  'Magic Network Monitoring Config': 'Magic Network Monitoring',
  'Managed headers': 'Managed Headers',
  'Mass URL Redirects': 'Bulk URL Redirects',
  Origin: 'Origin Rules',
  'Page Shield': 'Client-side security',
  Pipelines: 'Workers Pipelines',
  Realtime: 'Cloudflare Realtime',
  'Turnstile Sites': 'Turnstile',
  'Waiting Rooms': 'Waiting Room',
  'Workers CI': 'Workers Builds Configuration',
  'Workers R2 Data Catalog': 'Basin Catalog',
  'Workers Containers': 'Containers',
  'Zone Transform Rules': 'Transform Rules',
};
export const nameInForm = (group: string) => IN_FORM[group] ?? group;

/** Groups whose highest level is not called Edit. */
const TOP: Record<string, ByHand['access']> = { 'Registrar Domains': 'Admin', Zaraz: 'Admin', 'Cache Purge': 'Purge', /* Its Edit cannot add or delete rules. */ 'Magic Network Monitoring Config': 'Admin' };
const topOf = (group: string) => TOP[group] ?? 'Edit';

/** A permission as the token form shows it. The API says Write where the form says Edit. `level` is for names that come without one. */
export function permissionName(needs: string, level?: 'Read' | 'Edit'): string {
  const [, group, given = level] = needs.match(/^(.+?)(?: (Read|Write|Edit|Admin))?$/)!;
  return [nameInForm(group), given === 'Write' || given === 'Edit' ? topOf(group) : given].filter(Boolean).join(' ');
}

export interface ByHand {
  scope: 'Account' | 'Zone' | 'User';
  name: string;
  access: 'Read' | 'Edit' | 'Admin' | 'Purge' | 'Edit and Run';
  uses: string[];
}

/** Pages that are not described in data/resources.ts. */
const OTHER: [ByHand['scope'], group: string, use: string, level?: Access][] = [
  ['Account', 'Workers AI', 'Workers AI'],
  ['Account', 'Workers Observability', 'Logs, traces and issues of Workers'],
  ['Account', 'Workers Observability', 'Logs of AI Gateway', 'read'],
  ['Account', 'Workers Observability', 'Runs and conversations of AI agents'],
  ['Account', 'MCP Portals', 'MCP portals'],
  ['Account', 'Workers Observability', 'Logs of containers', 'read'],
  ['Account', 'Secrets Store', 'Provider keys of AI Gateway'],
  ['Account', 'Workers AI', 'Names of models for AI Gateway', 'read'],
  ['Account', 'Workers CI', 'Builds of Workers from Git'],
  ['Account', 'Workers R2 Data Catalog', 'Data catalog of R2 buckets'],
  ['Account', 'Connectivity Directory', 'Private services for Hyperdrive', 'read'],
  ['Account', 'Mass URL Redirects', 'Turning on lists of redirects'],
  ['Account', 'Cloudflare Tunnel', 'Tunnels, with their live logs, and private networks'],
  ['Account', 'Cloudflare One Connectors', 'Mesh nodes'],
  ['Account', 'Access: Policy Test', 'Testing the policies of Access'],
  ['Account', 'Allow Request Tracer', 'Trace', 'read'],
  ['Account', 'URL Scanner', 'URL Scanner'],
  ['Account', 'Intel', 'Domain and IP lookup', 'read'],
  ['Account', 'Browser Run', 'Browser Run'],
  ['Account', 'Zero Trust: PII', 'Choosing Zero Trust logs in Logpush', 'read'],
  ['Account', 'Zero Trust: PII', 'Names of people in the logs of Gateway', 'read'],
  ['Account', 'Zero Trust Resilience', 'Disconnecting all devices in an emergency'],
  ['Account', 'Email Routing Addresses', 'Email routing'],
  ['User', 'User Details', 'Your profile'],
  ['User', 'Memberships', 'Your accounts and invitations'],
  ['Zone', 'Email Routing Rules', 'Email routing'],
  ['Zone', 'Bot Management', 'Bots'],
  ['Zone', 'Domain API Gateway', 'API Shield'],
  ...PHASES.map((p): [ByHand['scope'], string, string] => ['Zone', p.needs, p.title]),
  ['Zone', 'Zone WAF', 'Managed rules'],
  ['Zone', 'Managed headers', 'Managed headers'],
  ['Zone', 'Sanitize', 'URL normalization'],
  ['Zone', 'Zone WAF', 'Leaked passwords'],
  ['Zone', 'Zone WAF', 'Blocking AI crawlers'],
  ['Zone', 'Zaraz', 'Zaraz'],
  ['Zone', 'HTTP DDoS Managed Ruleset', 'DDoS protection'],
  ['Zone', 'Cloud Connector', 'Cloud Connector rules'],
];

const writes = (def: Resource) => !!(def.create || def.edit || def.remove || def.toggle || def.actions);

/** The permissions that have no key for the link, so they have to be chosen in the form. */
export function byHand(access: Access): ByHand[] {
  const covered = new Set(LINK.flatMap(([, , groups]) => groups));
  const list = new Map<string, ByHand>();
  const add = (scope: ByHand['scope'], group: string, use: string, level: Access = access) => {
    const name = nameInForm(group), id = `${scope} ${name}`;
    const entry = list.get(id) ?? { scope, name, access: 'Read', uses: [] };
    if (level === 'edit') entry.access = topOf(group);
    if (!entry.uses.includes(use)) entry.uses.push(use);
    list.set(id, entry);
  };
  const product = (scope: ByHand['scope'], def: Resource, use: string) => {
    if (def.needs && !covered.has(def.needs)) add(scope, def.needs, use, writes(def) ? access : 'read');
  };
  for (const [scope, group, use, level] of OTHER) add(scope, group, use, level);
  for (const [page, defs] of Object.entries(SECTIONS)) for (const def of defs) product('Account', def, itemOf(page)?.label ?? def.title);
  for (const def of Object.values(ZONE).flat()) product('Zone', def, def.title);
  // The link asks for these too, but with less access.
  add('Zone', 'Logs', access === 'edit' ? 'Logpush of a domain' : 'Logpush of a domain, which Cloudflare shows only with Edit', 'edit');
  if (access === 'edit') add('Account', 'Billing', 'Only for spending limits here, not for looking at costs. With it, a token can also change what the account pays for, so leave it out if you do not need this.');
  if (access === 'edit') add('Account', 'Account API Tokens', 'Only for creating, changing and deleting API tokens here. Whoever has a token with it can make new ones, so leave it out if you do not need this.');
  else {
    add('Account', 'Logs', 'Logpush, which Cloudflare shows only with Edit', 'edit');
    add('Account', 'Workers Tail', 'Live logs of Workers');
  }
  // Searching and asking have a level of their own there, beside Edit.
  if (access === 'edit') Object.assign(list.get('Account AI Search')!, { access: 'Edit and Run', uses: ['AI Search, with Run for trying searches and answers'] });
  return [...list.values()].sort((a, b) => a.scope.localeCompare(b.scope) || a.name.localeCompare(b.name));
}
