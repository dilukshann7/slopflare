/**
 * What people may do in an account. Cloudflare keeps this as policies: roles, and where they count.
 * A wrong policy can open the whole account, so everything that is not understood completely is
 * reported as unclear, and whoever has it cannot be changed here.
 */

export interface PermissionGroup {
  id: string;
  name?: string;
  meta?: { scopes?: string; description?: string; deprecated?: string; label?: string };
}

export interface Scope {
  key?: string;
  objects?: { key?: string }[];
}

export interface ResourceGroup {
  id?: string;
  name?: string;
  meta?: { editable?: string };
  scope?: Scope;
}

export interface Policy {
  id?: string;
  access?: string;
  permission_groups?: PermissionGroup[];
  resource_groups?: ResourceGroup[];
}

export interface Member {
  id: string;
  email?: string;
  status?: string;
  user?: { id?: string; email?: string; first_name?: string | null; last_name?: string | null; two_factor_authentication_enabled?: boolean };
  policies?: Policy[];
}

export interface UserGroup {
  id: string;
  name: string;
  policies?: Policy[];
}

/** Where a role counts: in the whole account, or in some domains only. */
export type Where = { all: true } | { all: false; zones: string[] };

/** How a policy names the place. Answers for groups can leave out the ID. */
export type Ref = { id: string } | { scope: Scope };

/** A policy that is understood completely. */
export interface Right {
  id: string;
  roles: string[];
  where: Where;
  refs: Ref[];
}

/** A right as it is being edited. */
export interface Draft {
  /** The policy that it changes. */
  id?: string;
  roles: string[];
  where: Where;
  /** The domain group that names the domains, if one was chosen. */
  group?: string;
}

/** Who is in which group. A group that is missing here was not checked. */
export type People = Record<string, string[]>;

export interface Known {
  account: string;
  roles: Map<string, PermissionGroup>;
  groups: Map<string, ResourceGroup>;
}

const ZONE = 'com.cloudflare.api.account.zone';
const ACCOUNT = 'com.cloudflare.api.account';
const accountKey = (account: string) => `${ACCOUNT}.${account}`;
const zoneOf = (key: string) => key.match(/^com\.cloudflare\.api\.account\.zone\.([0-9a-f]{32})$/)?.[1];

const byId = <T extends { id?: string }>(items: T[]) => new Map(items.filter((i) => i.id).map((i) => [i.id!, i]));
/** `policies` can have roles that Cloudflare no longer lists. */
export const know = (account: string, roles: PermissionGroup[], groups: ResourceGroup[], policies: Policy[] = []): Known => ({
  account, groups: byId(groups), roles: byId([...policies.flatMap((p) => (p.permission_groups ?? []).filter((r) => r?.meta?.scopes)), ...roles]),
});
export const roleIn = (known?: Known) => (id: string) => known?.roles.get(id)?.name ?? 'A role without a name';
export const emailOf = (m: Member) => m.user?.email || m.email || m.id;

/** What a role is made for. Undefined for roles that count somewhere else, such as for a single tunnel. */
export function scopeOfRole(role?: PermissionGroup): 'account' | 'zone' | undefined {
  const scope = role?.meta?.scopes?.trim();
  return scope === ACCOUNT ? 'account' : scope === ZONE ? 'zone' : undefined;
}

/** The place that a resource group stands for, or undefined if it is anything but this account or domains. */
export function placeOf(group: ResourceGroup | undefined, account: string): Where | undefined {
  const { key, objects } = group?.scope ?? {};
  if (key !== accountKey(account) || !Array.isArray(objects) || !objects.length) return undefined;
  const keys = objects.map((o) => o?.key);
  if (keys.length === 1 && keys[0] === '*') return { all: true };
  const zones = keys.map((k) => (typeof k === 'string' ? zoneOf(k) : undefined));
  return zones.every((z) => z !== undefined) ? { all: false, zones: [...new Set(zones)] } : undefined;
}

export const sameSet = (a: string[], b: string[]) => new Set(a).size === new Set(b).size && a.every((x) => b.includes(x));
export const samePlace = (a: Where, b: Where) => (a.all || b.all ? a.all === b.all : sameSet(a.zones, b.zones));

/** Reads a policy, or returns undefined if any part of it is new to this app. `inline` is for groups of people, whose policies may spell out the place instead of naming it. */
export function understand(policy: Policy, known: Known, inline = false): Right | undefined {
  const { id, access, permission_groups: roles, resource_groups: places } = policy;
  if (!id || access !== 'allow' || !roles?.length || !places?.length) return undefined;
  const scopes = roles.map((r) => (r?.id ? scopeOfRole(r.meta?.scopes ? r : known.roles.get(r.id)) : undefined));
  if (scopes.includes(undefined)) return undefined;
  const refs: Ref[] = [];
  let where: Where | undefined;
  for (const place of places) {
    const full = place?.scope ? place : known.groups.get(place?.id ?? '');
    const at = placeOf(full, known.account);
    if (!at || (!place.id && !inline)) return undefined;
    refs.push(place.id ? { id: place.id } : { scope: { key: full!.scope!.key, objects: full!.scope!.objects!.map((o) => ({ key: o.key })) } });
    if (!where) where = at;
    else if (where.all || at.all) return undefined;
    else where = { all: false, zones: [...new Set([...where.zones, ...at.zones])] };
  }
  // A role for the whole account cannot count for a domain only, so this would be something else.
  if (!where!.all && scopes.includes('account')) return undefined;
  return { id, roles: [...new Set(roles.map((r) => r.id))], where: where!, refs };
}

export interface Rights {
  own: Right[];
  /** Policies that belong to a group of people. */
  inherited: { group: UserGroup; right?: Right }[];
  /** Policies that this app does not understand. As long as there is one, nothing can be changed. */
  unclear: Policy[];
}

/** Sorts the policies of a member. Without `policies` in the answer nothing is known, so that is unclear as well. */
export function readRights(policies: Policy[] | undefined, known: Known, groups: UserGroup[] = [], inline = false): Rights {
  const rights: Rights = { own: [], inherited: [], unclear: policies ? [] : [{}] };
  const owner = new Map(groups.flatMap((g) => (g.policies ?? []).filter((p) => p.id).map((p) => [p.id!, g])));
  for (const policy of policies ?? []) {
    const group = owner.get(policy.id ?? ''), right = understand(policy, known, inline || !!group);
    if (group) rights.inherited.push({ group, right });
    else if (right) rights.own.push(right);
    else rights.unclear.push(policy);
  }
  return rights;
}

/** Every group needs a request of its own to say who is in it, so only the first ones are asked. */
export const MOST_GROUPS = 25;

/** What has to be said about a member beside the own rights. */
export interface Around {
  /** The groups that this person is in, as far as they are known. */
  groups: UserGroup[];
  /** Why there may be more groups than these, or nothing if all were checked. */
  gap: string;
  /** See `lastOwner`. */
  only?: boolean;
  known: Known;
}

export function aroundMember(member: Member, known: Known, teams: UserGroup[], people: People | undefined, all: Member[] | undefined, failed = false): Around {
  const own = new Set(member.policies?.map((p) => p.id));
  const gap = failed ? 'Slopflare could not check who is in the groups of this account.' : !people ? 'Slopflare is still checking the groups of this account.' : teams.some((t) => !people[t.id]) ? `Only the first ${MOST_GROUPS} groups were checked.` : '';
  return {
    groups: teams.filter((t) => people?.[t.id]?.includes(member.id) || t.policies?.some((p) => p.id && own.has(p.id))),
    gap: gap && `${gap} This person may have more rights through a group.`, only: lastOwner(member, all, teams, people), known,
  };
}

/** Whether somebody is in a group. Without a list of its people, that is not known. */
export const isIn = (member: Member | undefined, people: string[] | undefined) => (!member || !people ? 'unknown' : people.includes(member.id) ? 'yes' : 'no');

/* ---------- In words ---------- */

export const listed = (items: string[]) => (items.length < 2 ? (items[0] ?? '') : `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`);

type RoleName = (id: string) => string;
type ZoneName = (id: string) => string | undefined;
type Given = { roles: string[]; where: Where };

/** The names can be missing because the token does not see a domain, or because the list of domains was not loaded. */
function zonesText(zones: string[], zoneName: ZoneName): string {
  const names = zones.map(zoneName), seen = names.filter((n): n is string => !!n).sort(), hidden = names.length - seen.length;
  return listed([...seen, ...(hidden ? [hidden === 1 ? 'one domain whose name is not known' : `${hidden} domains whose names are not known`] : [])]);
}

/** Where a right counts, for the end of a sentence. */
export const whereText = (where: Where, zoneName: ZoneName) => (where.all ? 'in the whole account and in all its domains, also in those that are added later' : `only for ${zonesText(where.zones, zoneName)}`);

/** One entry for every place, with the names of the roles there. The widest place comes first. */
function byPlace(rights: Given[], roleName: RoleName): { where: Where; names: string[] }[] {
  const places: Given[] = [];
  for (const { where, roles } of rights) {
    const place = places.find((p) => samePlace(p.where, where));
    if (place) place.roles.push(...roles);
    else places.push({ where, roles: [...roles] });
  }
  return places.sort((a, b) => Number(b.where.all) - Number(a.where.all)).map(({ where, roles }) => ({ where, names: [...new Set(roles.map(roleName))].sort() }));
}

/** The only roles for domains that also reach something outside of them, as Cloudflare's list of roles says. */
const readsMore = (name: string) => /^domain administrator\b/i.test(name);

/** What somebody can do with these rights, one text for every place. */
export function sentences(rights: Given[], roleName: RoleName, zoneName: ZoneName): string[] {
  return byPlace(rights, roleName).map(({ where, names }) => {
    const more = where.all ? [] : names.filter(readsMore);
    return `${listed(names)} ${whereText(where, zoneName)}.${more.length ? ` ${listed(more)} can also read the Workers, Access and firewall settings of the whole account.` : ''}`;
  });
}

/** The roles that are gone afterwards, and where. What another right still gives is not gone. */
export function lost(before: Given[], after: Given[], roleName: RoleName, zoneName: ZoneName): string[] {
  const gone = before.flatMap(({ roles, where }) => roles.flatMap((role): Given[] => {
    const kept = after.filter((r) => r.roles.includes(role)).map((r) => r.where);
    if (kept.some((w) => w.all)) return [];
    if (where.all) return [{ roles: [role], where }];
    const zones = where.zones.filter((z) => !kept.some((w) => !w.all && w.zones.includes(z)));
    return zones.length ? [{ roles: [role], where: { all: false, zones } }] : [];
  }));
  return byPlace(gone, roleName).map(({ where, names }) => `${listed(names)} ${where.all ? 'in the whole account' : `for ${zonesText(where.zones, zoneName)}`}.`);
}

/** The rights of groups that are understood. */
export const givenBy = (groups: UserGroup[], known: Known) => groups.flatMap((g) => g.policies ?? []).flatMap((p) => understand(p, known, true) ?? []);

/** What comes through groups, one text for every group, and what is not known about it. */
export function aroundText({ groups, gap, known }: Around, zoneName: ZoneName): string[] {
  const texts = groups.filter((g) => g.policies?.length).map((g) => {
    const rights = givenBy([g], known), clear = rights.length === g.policies!.length;
    return `In addition, through the group ${g.name}: ${[...sentences(rights, roleIn(known), zoneName), ...(clear ? [] : ['Something that Slopflare does not understand. It may give more, or take something away.'])].join(' ')}`;
  });
  return gap ? [...texts, gap] : texts;
}

/** Roles that can do nearly everything. The first can also invite and remove people. */
export const isOwner = (name: string) => /^super administrator\b/i.test(name);
export const isAdmin = (name: string) => isOwner(name) || /^administrator$/i.test(name);

/* ---------- Saving ---------- */

/** Names a group of domains that this app makes for a policy. */
export const MADE = 'Slopflare: ';
export function groupName(zones: string[], zoneName: (id: string) => string | undefined, now: Date): string {
  const [first, ...more] = zones.map((z) => zoneName(z) ?? z).sort();
  return `${MADE}${first}${more.length ? ` and ${more.length} more` : ''}, ${now.toISOString().slice(0, 19).replace('T', ' ')}`;
}

/** Groups that come with the account. Nobody can change them, so using one gives away nothing more later. */
const builtIn = (g: ResourceGroup) => g.meta?.editable === 'false';
export const wholeAccount = (known: Known) => [...known.groups.values()].filter((g) => { const at = placeOf(g, known.account); return at?.all && (builtIn(g) || g.name === accountKey(known.account)); })[0];
/** Groups of domains that people made. */
export const domainGroups = (known: Known) => [...known.groups.values()].flatMap((group) => {
  const where = placeOf(group, known.account);
  return where && !where.all && !builtIn(group) && !group.name?.startsWith(ACCOUNT) ? [{ ...group, id: group.id!, name: group.name || group.id!, zones: where.zones }] : [];
});

export const scopeFor = (account: string, zones: string[]): Required<Scope> => ({ key: accountKey(account), objects: zones.map((z) => ({ key: `${ZONE}.${z}` })) });

/** The first problem with what was entered. */
export function draftProblem(drafts: Draft[], known: Known): string | null {
  for (const d of drafts) {
    if (!d.where.all && !d.where.zones.length) return 'Choose at least one domain.';
    if (!d.roles.length) return 'Choose at least one role.';
    const scopes = d.roles.map((r) => scopeOfRole(known.roles.get(r)));
    if (scopes.includes(undefined) || (!d.where.all && scopes.includes('account'))) return 'One of these roles does not fit the place where it should count. Choose the roles again.';
  }
  return null;
}

/** What has to be sent for one right. `make` holds the domains of a group that has to be created first. */
export type Planned = { id?: string; access: 'allow'; permission_groups: { id: string }[] } & ({ resource_groups: Ref[]; make?: undefined } | { resource_groups?: undefined; make: string[] });

/**
 * Turns the edited rights into policies. What was not changed goes back exactly as it came.
 * A shared group of domains is only used if it was chosen, because its domains can change later.
 * Policies of a group of people may spell out the place, see `understand`.
 */
export function plan(before: Right[], drafts: Draft[], known: Known, inline = false): Planned[] {
  return drafts.map((d): Planned => {
    const old = before.find((r) => r.id === d.id);
    const roles = old && sameSet(old.roles, d.roles) ? old.roles : d.roles;
    const base = { ...(old ? { id: old.id } : {}), access: 'allow' as const, permission_groups: roles.map((id) => ({ id })) };
    if (d.group) return { ...base, resource_groups: [{ id: d.group }] };
    if (old && samePlace(old.where, d.where) && !usesGroup(old, known)) return { ...base, resource_groups: old.refs };
    if (d.where.all) {
      const group = wholeAccount(known);
      if (!group && !inline) throw new Error('Cloudflare did not say how to name the whole account. Make this change in Cloudflare.');
      return { ...base, resource_groups: [group ? { id: group.id! } : { scope: { key: accountKey(known.account), objects: [{ key: '*' }] } }] };
    }
    const { zones } = d.where;
    const ready = [...known.groups.values()].find((g) => { const at = placeOf(g, known.account); return builtIn(g) && at && !at.all && sameSet(at.zones, zones); });
    return ready ? { ...base, resource_groups: [{ id: ready.id! }] } : { ...base, make: zones };
  });
}

/** The domain group that a right was given for, if somebody made one by hand. */
export function usesGroup(right: Right, known: Known): string | undefined {
  if (right.refs.length !== 1 || !('id' in right.refs[0])) return undefined;
  const { id } = right.refs[0];
  return domainGroups(known).find((g) => g.id === id && !g.name.startsWith(MADE))?.id;
}

export const toDraft = (right: Right, known: Known): Draft => ({ id: right.id, roles: right.roles, where: right.where, group: usesGroup(right, known) });

/** Whether two lists of policies say the same, whatever their order. */
export function samePolicies(a: Policy[] | undefined, b: Policy[] | undefined): boolean {
  const text = (list?: Policy[]) => JSON.stringify((list ?? []).map((p) => [p.id, p.access, (p.permission_groups ?? []).map((g) => g.id).sort(), (p.resource_groups ?? []).map((g) => [g.id ?? '', g.scope?.key ?? '', (g.scope?.objects ?? []).map((o) => o.key ?? '').sort()].join()).sort()].join('|')).sort());
  return text(a) === text(b);
}

const mark = (roles: string[], where: Where) => JSON.stringify([[...new Set(roles)].sort(), where.all ? '*' : [...where.zones].sort()]);
/** Whether Cloudflare saved exactly the rights that were chosen: nothing more, nothing less, nothing unclear. */
export function savedAs(saved: Rights, wanted: { roles: string[]; where: Where }[]): boolean {
  const have = saved.own.map((r) => mark(r.roles, r.where)).sort(), want = wanted.map((r) => mark(r.roles, r.where)).sort();
  return !saved.unclear.length && JSON.stringify(have) === JSON.stringify(want);
}

/** Who gets more or less when a group of domains changes. */
export function usersOf(group: string, members: Member[], groups: UserGroup[]): string[] {
  const uses = (policies?: Policy[]) => !!policies?.some((p) => p.resource_groups?.some((g) => g.id === group));
  const teams = groups.filter((g) => uses(g.policies));
  const own = new Set(teams.flatMap((g) => (g.policies ?? []).map((p) => p.id)));
  return [...teams.map((g) => `the group ${g.name}`), ...members.filter((m) => uses(m.policies?.filter((p) => !own.has(p.id)))).map(emailOf)];
}

/** Whether these policies allow to manage people. */
export const givesOwner = (policies?: Policy[]) => !!policies?.some((p) => p.access === 'allow' && p.permission_groups?.some((g) => isOwner(g.name ?? '')));

/** Whether this is the only person who can manage people, also through a group. Undefined if that could not be checked. */
export function lastOwner(member: Member, all: Member[] | undefined, teams: UserGroup[] = [], people: People = {}): boolean | undefined {
  const strong = teams.filter((t) => givesOwner(t.policies)), checked = strong.every((t) => people[t.id]);
  const owns = (m: Member) => m.status === 'accepted' && (givesOwner(m.policies) || strong.some((t) => people[t.id]?.includes(m.id)));
  if ((checked && !owns(member)) || all?.some((m) => m.id !== member.id && owns(m))) return false;
  return checked && all ? true : undefined;
}

export const emailProblem = (email: string) => (!email ? 'Enter an email address.' : !/^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/.test(email) ? 'Enter one email address, for example ana@example.com.' : email.length > 90 ? 'Cloudflare allows 90 characters at most.' : null);
