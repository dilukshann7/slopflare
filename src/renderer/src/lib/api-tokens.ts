/**
 * What an API token may do. Cloudflare keeps this as policies: permissions, and where they count. A policy
 * that this app does not understand completely is shown and sent back as it is, and never changed.
 */
import { isIp } from './zerotrust';
import { ago } from './format';
import { nameInForm, permissionName } from './token';

/** Who a token belongs to: the account, or the person who made it. */
export type Owner = 'account' | 'user';

const ACCOUNT = 'com.cloudflare.api.account', ZONE = 'com.cloudflare.api.account.zone', USER = 'com.cloudflare.api.user';

export interface PermissionGroup {
  id: string;
  name: string;
  category?: string;
  scopes?: string[];
  /** False if the person, or the token of this app, may not give it to a token. */
  is_selectable?: boolean;
}
export interface TokenPolicy {
  id?: string;
  effect?: string;
  permission_groups?: { id: string; name?: string }[];
  resources?: Record<string, unknown>;
}
interface Addresses { in?: string[]; not_in?: string[] }
export interface ApiToken {
  id: string;
  name: string;
  status?: string;
  policies?: TokenPolicy[];
  /** The schema names it `request_ip`, and the documentation `request.ip`. */
  condition?: { request_ip?: Addresses; 'request.ip'?: Addresses } & Record<string, unknown>;
  not_before?: string | null;
  expires_on?: string | null;
  issued_on?: string | null;
  modified_on?: string | null;
  last_used_on?: string | null;
  creator_email_at_creation?: string;
  provisioner_type?: string;
  token_prefix?: string;
  token_suffix?: string;
}

/* ---------- Where permissions count ---------- */

export type Kind = 'zones' | 'all-zones' | 'account' | 'user' | 'every-zone' | 'every-account';
/** `every-` stands for all accounts that a person can open. This app shows it, and does not offer it for new tokens. */
export interface Where { kind: Kind; zones: string[]; /** For `user`: whose login. */ user?: string }

const WIDE: Record<Kind, string> = { zones: ZONE, 'all-zones': ZONE, 'every-zone': ZONE, account: ACCOUNT, 'every-account': ACCOUNT, user: USER };
export const scopeOf = (kind: Kind) => WIDE[kind];

/** The place that the resources of a policy name, or undefined if any part of them is something else. */
export function whereOf(resources: TokenPolicy['resources'], account: string): Where | undefined {
  const entries = Object.entries(resources ?? {});
  if (!entries.length) return undefined;
  const zones = entries.map(([key, value]) => (value === '*' ? /^com\.cloudflare\.api\.account\.zone\.([0-9a-f]{32})$/.exec(key)?.[1] : undefined));
  if (zones.every((z) => z !== undefined)) return { kind: 'zones', zones };
  if (entries.length > 1) return undefined;
  const [[key, value]] = entries, user = /^com\.cloudflare\.api\.user\.(\w+)$/.exec(key)?.[1];
  if (key === `${ACCOUNT}.${account}`) {
    if (value === '*') return { kind: 'account', zones: [] };
    return value && typeof value === 'object' && JSON.stringify(value) === JSON.stringify({ [`${ZONE}.*`]: '*' }) ? { kind: 'all-zones', zones: [] } : undefined;
  }
  if (value !== '*') return undefined;
  return key === `${ZONE}.*` ? { kind: 'every-zone', zones: [] } : key === `${ACCOUNT}.*` ? { kind: 'every-account', zones: [] } : user ? { kind: 'user', zones: [], user } : undefined;
}

export function resourcesOf({ kind, zones, user }: Where, account: string): Record<string, unknown> {
  switch (kind) {
    case 'zones': return Object.fromEntries(zones.map((z) => [`${ZONE}.${z}`, '*']));
    case 'all-zones': return { [`${ACCOUNT}.${account}`]: { [`${ZONE}.*`]: '*' } };
    case 'account': return { [`${ACCOUNT}.${account}`]: '*' };
    case 'every-zone': return { [`${ZONE}.*`]: '*' };
    case 'every-account': return { [`${ACCOUNT}.*`]: '*' };
    case 'user': return { [`${USER}.${user}`]: '*' };
  }
}

const listed = (names: string[]) => (names.length < 2 ? (names[0] ?? '') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`);
/** The place in words. A token of an account cannot reach another account, whatever its policy says. */
export function whereText({ kind, zones }: Where, owner: Owner, zoneName: (id: string) => string | undefined): string {
  switch (kind) {
    case 'zones': {
      const names = zones.map((z) => zoneName(z)).filter((n) => n !== undefined).sort(), strange = zones.length - names.length;
      // All of them, because this is what somebody reads to check a token.
      return listed([...names, ...(strange ? [strange === 1 ? 'a domain whose name is not known' : `${strange} domains whose names are not known`] : [])]);
    }
    case 'all-zones': return 'All domains of this account, also those that are added later';
    case 'every-zone': return owner === 'account' ? 'All domains of this account, also those that are added later' : 'All domains of all accounts that you can open';
    case 'account': return 'This account';
    case 'every-account': return owner === 'account' ? 'This account' : 'All accounts that you can open';
    case 'user': return 'Your own Cloudflare login';
  }
}

/* ---------- Permissions ---------- */

const CATEGORIES: Record<string, string> = {
  account_and_billing: 'Account and billing', dns_and_zones: 'DNS and domains', developer_platform: 'Workers and storage', app_security: 'Security', cache_and_performance: 'Cache and speed', rules_and_configuration: 'Rules', analytics_and_logs: 'Analytics and logs',
  ai_and_machine_learning: 'AI', media: 'Media', email_and_messaging: 'Email', cloudflare_one_and_zero_trust: 'Zero Trust', network_services: 'Networks', other: 'Other',
};
export const categoryName = (id?: string) => CATEGORIES[id ?? 'other'] ?? 'Other';
const LEVELS = ['Read', 'Read-Only', 'Run', 'Evaluate', 'Report', 'Revoke', 'Purge', 'Bind', 'Send', 'Consume', 'Produce', 'Write', 'Edit', 'Editor', 'Admin'];
const WRITES = new Set(['Write', 'Edit', 'Editor', 'Admin']);
const split = (name: string) => { const [, base, level] = new RegExp(`^(.+?) (${LEVELS.join('|')})$`).exec(name) ?? [undefined, name, '']; return { base, level }; };

export interface Level { id: string; word: string; name: string; /** It cannot be given here. */ locked: boolean }
/** One product with the levels that it has, such as Read and Edit. */
export interface Permission { base: string; label: string; category: string; levels: Level[] }

/** What can be chosen for one kind of place. */
export function permissionsFor(groups: PermissionGroup[], kind: Kind): Permission[] {
  const scope = scopeOf(kind), found = new Map<string, Permission>();
  for (const g of groups) {
    if (!g.scopes?.includes(scope)) continue;
    const { base, level } = split(g.name);
    const p = found.get(base) ?? { base, label: nameInForm(base), category: categoryName(g.category), levels: [] };
    p.levels.push({ id: g.id, name: g.name, word: level === 'Write' ? 'Edit' : level === 'Editor' ? 'Edit' : level === 'Read-Only' ? 'Read' : level || 'Allow', locked: g.is_selectable === false });
    found.set(base, p);
  }
  for (const p of found.values()) p.levels.sort((a, b) => LEVELS.indexOf(split(a.name).level) - LEVELS.indexOf(split(b.name).level));
  return [...found.values()].sort((a, b) => a.label.localeCompare(b.label));
}

const LADDER = new Set(['Read', 'Read-Only', 'Write', 'Edit', 'Editor', 'Admin']);
/** Chooses a level or takes it away. Edit includes reading, so only one of those is ever needed. Others, such as Run, stand for themselves. */
export function toggleLevel(chosen: string[], { levels }: Permission, id: string): string[] {
  if (chosen.includes(id)) return chosen.filter((x) => x !== id);
  const steps = levels.filter((l) => LADDER.has(split(l.name).level)).map((l) => l.id);
  return [...(steps.includes(id) ? chosen.filter((x) => !steps.includes(x)) : chosen), id];
}

/** What a permission is called in Cloudflare's own form. */
export const nameFor = (name?: string) => (name ? permissionName(name) : 'A permission without a name');
const canWrite = (name = '') => { const { level } = split(name); return WRITES.has(level) || level === 'Purge' || level === 'Revoke'; };

/** Permissions that reach further than their name says. */
const RISKS: [RegExp, string][] = [
  [/^(Account )?API Tokens (Write|Edit)$/, 'It can make new tokens and change others, so whoever has it can get more rights.'],
  [/^Account Settings (Write|Edit)$/, 'It can invite and remove members of the account.'],
  [/^Billing (Write|Edit)$/, 'It can change what the account pays for.'],
  [/^Memberships (Write|Edit)$/, 'It can leave accounts and accept invitations for you.'],
];
export const risksOf = (names: string[]) => RISKS.filter(([test]) => names.some((n) => test.test(n))).map(([, text]) => text);

/* ---------- A token as it is being edited ---------- */

export interface Block {
  key: number;
  /** The policy that it changes. */
  id?: string;
  where: Where;
  groups: string[];
  /** A policy that this app does not understand. It stays as it is. */
  kept?: TokenPolicy;
}
export type Ending = 'never' | '7' | '30' | '90' | '365' | 'date' | 'same';
export interface Draft { name: string; blocks: Block[]; ending: Ending; /** For `date`, as the field gives it. */ date: string; from: string; allowed: string; blocked: string }

export const EMPTY: Draft = { name: '', blocks: [], ending: '90', date: '', from: '', allowed: '', blocked: '' };
export const addressesOf = (t: Pick<ApiToken, 'condition'>): Addresses => t.condition?.request_ip ?? t.condition?.['request.ip'] ?? {};

/** The form for a token that exists. */
export function draftOf(token: ApiToken, groups: PermissionGroup[], account: string): Draft {
  const known = new Map(groups.map((g) => [g.id, g])), { in: allowed = [], not_in: blocked = [] } = addressesOf(token);
  return {
    name: token.name, ending: token.expires_on ? 'same' : 'never', date: '', from: '', allowed: allowed.join('\n'), blocked: blocked.join('\n'),
    blocks: (token.policies ?? []).map((p, key): Block => {
      const where = p.effect === 'allow' ? whereOf(p.resources, account) : undefined, ids = p.permission_groups?.map((g) => g.id) ?? [];
      const clear = where && ids.length > 0 && ids.every((id) => known.get(id)?.scopes?.includes(scopeOf(where.kind)));
      return clear ? { key, id: p.id, where, groups: [...new Set(ids)] } : { key, id: p.id, where: { kind: 'account', zones: [] }, groups: [], kept: p };
    }),
  };
}

/** Only permissions that fit the place count, so that nothing hidden is given after the place was changed. */
export const chosenIn = (b: Block, groups: PermissionGroup[]) => b.groups.filter((id) => groups.find((g) => g.id === id)?.scopes?.includes(scopeOf(b.where.kind)));

const lines = (text: string) => [...new Set(text.split(/[\n,\s]+/).map((s) => s.trim()).filter(Boolean))];
/** Cloudflare takes ranges only, so a single address becomes a range of one. Null if it is neither. */
export function rangeText(text: string): string | null {
  const [address, size, more] = text.split('/');
  if (more !== undefined || address.endsWith('.') || !isIp(address)) return null;
  const most = address.includes(':') ? 128 : 32;
  if (size === undefined) return `${address}/${most}`;
  return /^\d{1,3}$/.test(size) && Number(size) <= most ? text : null;
}

const DAY = 86_400_000;
const dayStart = (date: string) => Date.parse(`${date}T00:00:00Z`);
const iso = (t: number) => new Date(t).toISOString().replace(/\.\d+Z$/, 'Z');
/** When the token ends. Undefined if it never does. */
export function endOf(d: Pick<Draft, 'ending' | 'date'>, old?: Pick<ApiToken, 'expires_on'>, now = Date.now()): string | undefined {
  if (d.ending === 'never') return undefined;
  if (d.ending === 'same') return old?.expires_on ?? undefined;
  return d.ending === 'date' ? iso(dayStart(d.date)) : iso(now + Number(d.ending) * DAY);
}

export function permissionsProblem(d: Draft, groups: PermissionGroup[]): string | null {
  if (!d.blocks.length) return 'Choose at least one permission.';
  for (const b of d.blocks) {
    if (b.kept) continue;
    if (b.where.kind === 'zones' && !b.where.zones.length) return 'Choose at least one domain, or choose all domains.';
    if (!chosenIn(b, groups).length) return d.blocks.length > 1 ? 'Every part needs at least one permission. Remove the parts that you do not need.' : 'Choose at least one permission.';
  }
  return null;
}
export function limitsProblem(d: Draft, now = Date.now(), old?: Pick<ApiToken, 'expires_on'>): string | null {
  if (d.ending === 'same' && Date.parse(old?.expires_on ?? '') <= now) return 'This token has ended already. Choose a later day, so that it works again.';
  if (d.ending === 'date') {
    if (Number.isNaN(dayStart(d.date))) return 'Choose the day on which the token ends.';
    if (dayStart(d.date) <= now) return 'The token has to end on a later day than today.';
  }
  const wrong = [...lines(d.allowed), ...lines(d.blocked)].find((a) => rangeText(a) === null);
  return wrong ? `“${wrong}” is not an IP address or range. Examples are 192.0.2.10 and 198.51.100.0/24.` : null;
}
export const nameProblem = (name: string) => (!name.trim() ? 'Enter a name.' : name.trim().length > 120 ? 'Cloudflare allows 120 characters for the name.' : null);

const plain = ({ id, effect, permission_groups, resources }: TokenPolicy): TokenPolicy => ({ ...(id && { id }), effect, permission_groups: (permission_groups ?? []).map((g) => ({ id: g.id })), resources });

export interface TokenBody { name: string; policies: TokenPolicy[]; condition?: Record<string, unknown>; not_before?: string; expires_on?: string; status?: string }
/** The whole token, because Cloudflare replaces it. */
export function tokenBody(d: Draft, groups: PermissionGroup[], account: string, old?: ApiToken, now = Date.now()): TokenBody {
  const { request_ip, 'request.ip': dotted, ...others } = old?.condition ?? {};
  const allowed = lines(d.allowed).map((a) => rangeText(a)!), blocked = lines(d.blocked).map((a) => rangeText(a)!);
  // The name that this token has already is the one that works.
  const limits = (allowed.length || blocked.length) && { [dotted && !request_ip ? 'request.ip' : 'request_ip']: { ...(allowed.length && { in: allowed }), ...(blocked.length && { not_in: blocked }) } };
  const end = endOf(d, old, now), condition = { ...others, ...(limits || {}) };
  return {
    name: d.name.trim(),
    policies: d.blocks.map((b) => (b.kept ? plain(b.kept) : { ...(b.id && { id: b.id }), effect: 'allow', permission_groups: chosenIn(b, groups).map((id) => ({ id })), resources: resourcesOf(b.where, account) })),
    ...(Object.keys(condition).length && { condition }),
    ...(old?.not_before && { not_before: old.not_before }),
    ...(end && { expires_on: end }),
    // A token that has ended works again with a later end.
    ...(old?.status && { status: old.status === 'expired' && (!end || Date.parse(end) > now) ? 'active' : old.status }),
  };
}
/** The token as it is, only turned on or off. */
export const switchedBody = (t: ApiToken, on: boolean): TokenBody => ({
  name: t.name, policies: (t.policies ?? []).map(plain), ...(t.condition && Object.keys(t.condition).length && { condition: t.condition }), ...(t.not_before && { not_before: t.not_before }), ...(t.expires_on && { expires_on: t.expires_on }), status: on ? 'active' : 'disabled',
});

const canonical = (v: unknown): string => (v && typeof v === 'object' && !Array.isArray(v) ? `{${Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, x]) => `${k}:${canonical(x)}`).join()}}` : JSON.stringify(v));
const mark = (p: TokenPolicy) => `${p.effect} ${(p.permission_groups ?? []).map((g) => g.id).sort().join()} ${canonical(p.resources ?? {})}`;
/** Everything about a token that a person can change. Being used changes nothing. */
export const sameToken = (a: ApiToken, b: ApiToken) => { const text = (t: ApiToken) => canonical({ name: t.name, status: t.status ?? '', from: t.not_before ?? '', to: t.expires_on ?? '', condition: t.condition ?? {}, policies: (t.policies ?? []).map(mark).sort() }); return text(a) === text(b); };

/** What Cloudflare saved in another way than it was asked to. Empty if everything is right. */
export function differences(asked: TokenBody, saved: ApiToken): string[] {
  const out: string[] = [], want = addressesOf(asked as ApiToken), have = addressesOf(saved);
  if (saved.policies && asked.policies.map(mark).sort().join('\n') !== saved.policies.map(mark).sort().join('\n')) out.push('its permissions');
  if ((want.in?.length ?? 0) !== (have.in?.length ?? 0) || (want.not_in?.length ?? 0) !== (have.not_in?.length ?? 0)) out.push('the IP addresses from which it works');
  if (Boolean(asked.expires_on) !== Boolean(saved.expires_on) || (asked.expires_on && Math.abs(Date.parse(asked.expires_on) - Date.parse(saved.expires_on!)) > 60_000)) out.push('the day on which it ends');
  return out;
}

/* ---------- In words ---------- */

export interface Grant { text: string; names: string[]; /** The domains by their ID, if it counts for some of them only. */ zones?: Record<string, string>; /** It takes something away. */ denies?: boolean; /** This app does not understand it. */ unclear?: boolean }
/** What a token may do, one entry for each policy. */
export function grantsOf(policies: TokenPolicy[], owner: Owner, account: string, zoneName: (id: string) => string | undefined, groups: PermissionGroup[] = []): Grant[] {
  return policies.map((p) => {
    const where = whereOf(p.resources, account), denies = p.effect !== 'allow';
    const names = (p.permission_groups ?? []).map((g) => nameFor(g.name ?? groups.find((x) => x.id === g.id)?.name)).sort((a, b) => a.localeCompare(b));
    return { text: where ? whereText(where, owner, zoneName) : `Something else in Cloudflare: ${Object.keys(p.resources ?? {}).join(', ') || 'not named'}`, names, ...(where?.kind === 'zones' && { zones: Object.fromEntries(where.zones.map((z) => [z, zoneName(z) ?? `the domain with the ID ${z}, whose name is not known`])) }), ...(denies && { denies }), ...(!where && { unclear: true }) };
  });
}
/** What a change gives and takes, as "permission: places". Domains are compared one by one, so that an exchanged one is seen. */
export function changesOf(before: Grant[], after: Grant[]) {
  const list = (grants: Grant[]) => new Map(grants.flatMap((g) => g.names.flatMap((n) => Object.entries(g.zones ?? { '': `${g.text.charAt(0).toLowerCase()}${g.text.slice(1)}` }).map(([zone, place]) => [`${g.denies ? 'Not ' : ''}${n}\n${zone || place}`, place] as const))));
  const a = list(before), b = list(after);
  const only = (some: Map<string, string>, others: Map<string, string>) => {
    const out = new Map<string, string[]>();
    for (const [key, place] of some) if (!others.has(key)) { const [name] = key.split('\n'); out.set(name, [...(out.get(name) ?? []), place]); }
    return [...out].map(([name, places]) => `${name}: ${listed(places.sort())}`);
  };
  return { gained: only(b, a), lost: only(a, b) };
}
/** Its first and last characters, to tell tokens apart. Older tokens do not have them. */
export const recognise = ({ token_prefix, token_suffix }: ApiToken) => (token_suffix ? `${token_prefix ? `${token_prefix}_` : ''}\u2026${token_suffix}` : undefined);

const LONG = 90 * DAY;
/** What somebody who looks after tokens would notice about this one, or null. */
export function adviceFor(t: ApiToken, now = Date.now()): string | null {
  const used = Date.parse(t.last_used_on ?? ''), made = Date.parse(t.issued_on ?? '');
  if (t.status !== 'active') return null;
  if (used < now - LONG) return `It was last used ${ago(t.last_used_on, now)}. If nobody needs it any more, delete it.`;
  if (Number.isNaN(used) && made < now - LONG) return `It was made ${ago(t.issued_on, now)} and never used. If nobody needs it, delete it.`;
  const names = (t.policies ?? []).flatMap((p) => (p.effect === 'allow' ? (p.permission_groups ?? []).map((g) => g.name) : [])), { in: allowed } = addressesOf(t);
  return !t.expires_on && !allowed?.length && names.some(canWrite) ? 'It never ends and works from every IP address. A limit makes it less useful to somebody who finds it.' : null;
}

/* ---------- Templates ---------- */

export interface Template { id: string; name: string; about: string; /** Permission names as Cloudflare lists them, by where they count. */ zone?: string[]; account?: string[]; user?: string[]; /** Everything that only reads. */ reads?: true; where?: 'zones' | 'all-zones' }
/** Mostly those of the dashboard: developers.cloudflare.com/fundamentals/api/reference/template */
export const TEMPLATES: Template[] = [
  { id: 'dns', name: 'Edit DNS', about: 'For certificates, dynamic addresses and scripts that change records.', zone: ['DNS Write'] },
  { id: 'workers', name: 'Deploy Workers', about: 'What Wrangler needs, also on a build server.', zone: ['Workers Routes Write'], account: ['Workers Scripts Write', 'Workers KV Storage Write', 'Workers Tail Read', 'Workers R2 Storage Write', 'Account Settings Read'], user: ['User Details Read', 'Memberships Read'] },
  { id: 'cache', name: 'Purge the cache', about: 'For a build that publishes a new version of a website.', zone: ['Cache Purge'] },
  { id: 'analytics', name: 'Read analytics and logs', about: 'For reports and monitoring.', zone: ['Analytics Read', 'Logs Read'], where: 'all-zones' },
  { id: 'billing', name: 'Read billing', about: 'For a tool that watches costs.', account: ['Billing Read'] },
  { id: 'wordpress', name: 'WordPress', about: 'What the Cloudflare plugin for WordPress uses.', zone: ['Analytics Read', 'Zone Read', 'Zone Settings Write', 'DNS Read', 'Cache Purge'], account: ['Account Settings Read'] },
  { id: 'balancing', name: 'Edit load balancing', about: 'Load balancers with their pools and monitors.', zone: ['Load Balancers Write'], account: ['Load Balancing: Monitors and Pools Write'] },
  { id: 'read', name: 'Read everything', about: 'Everything that you can see, without changing it.', reads: true, where: 'all-zones' },
  { id: 'own', name: 'Choose myself', about: 'Start without any permission.' },
];

/** The parts that a template starts with. `missing` names what cannot be given here. */
export function startWith(t: Template, groups: PermissionGroup[], owner: Owner, user?: string): { blocks: Block[]; missing: string[] } {
  const missing: string[] = [], blocks: Block[] = [];
  const add = (kind: Kind, names: string[] | undefined) => {
    const scope = scopeOf(kind), fits = groups.filter((g) => g.scopes?.includes(scope));
    const wanted = t.reads ? fits.filter((g) => /^Read(-Only)?$/.test(split(g.name).level)).map((g) => g.name) : (names ?? []);
    const found = fits.filter((g) => wanted.includes(g.name) && g.is_selectable !== false);
    if (!t.reads) missing.push(...wanted.filter((n) => !found.some((g) => g.name === n)).map(nameFor));
    if (found.length) blocks.push({ key: blocks.length, where: { kind, zones: [], ...(kind === 'user' && { user }) }, groups: found.map((g) => g.id) });
  };
  add(t.where ?? 'zones', t.zone);
  add('account', t.account);
  if (owner === 'user' && user) add('user', t.user);
  return { blocks: blocks.length ? blocks : [{ key: 0, where: { kind: 'zones', zones: [] }, groups: [] }], missing };
}
