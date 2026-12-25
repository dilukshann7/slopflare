import { call, CfError, enc, get, getAll } from './api';
import { aroundMember, emailOf, groupName, know, MOST_GROUPS, placeOf, plan, readRights, samePlace, samePolicies, sameSet, savedAs, scopeFor, usersOf, wholeAccount, type Around, type Draft, type Known, type Member, type People, type PermissionGroup, type Planned, type Policy, type Ref, type ResourceGroup, type UserGroup } from './members';
import type { Zone } from './types';

/** The roles, places and groups of the account. Without all three, nobody's rights can be understood. */
export interface Access {
  roles: PermissionGroup[];
  places: ResourceGroup[];
  teams: UserGroup[];
}

const iam = (account: string) => `/accounts/${account}/iam`;

/** Cloudflare documents no pages for this list, but may say that there is more. */
async function loadPlaces(account: string): Promise<ResourceGroup[]> {
  const found = new Map<string, ResourceGroup>();
  for (let page = 1; page <= 50; page++) {
    const res = await call<ResourceGroup[]>({ path: `${iam(account)}/resource_groups`, query: page > 1 ? { page } : undefined });
    const before = found.size;
    for (const g of res.result ?? []) if (g.id) found.set(g.id, g);
    if (found.size === before || found.size >= (res.resultInfo?.total_count ?? 0)) break;
  }
  return [...found.values()];
}

export async function loadAccess(account: string): Promise<Access> {
  const [roles, places, teams] = await Promise.all([getAll<PermissionGroup>(`${iam(account)}/permission_groups`), loadPlaces(account), getAll<UserGroup>(`${iam(account)}/user_groups`, {}, 100)]);
  return { roles, places, teams };
}

/** Who is in which group, for the first groups. */
export async function loadPeople(account: string, teams: string[]): Promise<People> {
  return Object.fromEntries(await Promise.all(teams.slice(0, MOST_GROUPS).map(async (id) => [id, (await getAll<{ id: string }>(`${iam(account)}/user_groups/${enc(id)}/members`, {}, 100)).map((p) => p.id)] as const)));
}

/* A question says who gets what, and others may have changed that since the page was opened. So these are read again right before it. */

export async function aroundNow(account: string, member: Member): Promise<Around> {
  const [{ roles, places, teams }, all] = await Promise.all([loadAccess(account), getAll<Member>(`/accounts/${account}/members`).catch(() => undefined)]);
  const people = await loadPeople(account, teams.map((t) => t.id)).catch(() => undefined);
  return aroundMember(member, know(account, roles, places, [...(member.policies ?? []), ...teams.flatMap((t) => t.policies ?? [])]), teams, people, all, !people);
}

/** Who has rights for a domain group. */
export async function usersNow(account: string, group: string): Promise<string[]> {
  const [people, { teams }] = await Promise.all([getAll<Member>(`/accounts/${account}/members`), loadAccess(account)]);
  return usersOf(group, people, teams);
}

type Sent = Omit<Planned, 'make' | 'resource_groups'> & { resource_groups: Ref[] };

/** Creates the groups of domains that the policies need, and takes them away again if Cloudflare refuses the change. */
async function withPlaces(account: string, planned: Planned[], send: (policies: Sent[]) => Promise<unknown>) {
  const path = `${iam(account)}/resource_groups`;
  const names = planned.some((p) => p.make) ? await getAll<Zone>('/zones', { 'account.id': account }).catch(() => []) : [];
  const made: { id: string; zones: string[] }[] = [];
  const tidy = () => Promise.all(made.map((g) => call({ method: 'DELETE', path: `${path}/${enc(g.id)}` }).catch(() => {})));
  const create = async (zones: string[]) => {
    const name = groupName(zones, (id) => names.find((z) => z.id === id)?.name, new Date()) + (made.length ? ` (${made.length + 1})` : '');
    const { result } = await call<ResourceGroup>({ method: 'POST', path, body: { name, scope: scopeFor(account, zones) } });
    if (!result?.id) throw new Error('Cloudflare did not say which domains it saved, so nobody’s rights were changed.');
    const group = { id: result.id, zones };
    made.push(group);
    const at = placeOf(result.scope ? result : await get<ResourceGroup>(`${path}/${enc(result.id)}`), account);
    if (!at || at.all || !sameSet(at.zones, zones)) throw new Error('Cloudflare saved other domains than you chose, so nobody’s rights were changed.');
    return group;
  };
  const policies: Sent[] = [];
  try {
    for (const { make, resource_groups, ...policy } of planned) policies.push({ ...policy, resource_groups: make ? [{ id: (made.find((g) => sameSet(g.zones, make)) ?? (await create(make))).id }] : resource_groups });
  } catch (error) {
    await tidy();
    throw error;
  }
  try {
    await send(policies);
  } catch (error) {
    // Without a clear refusal the change may have worked, and then it needs these groups.
    if (error instanceof CfError && error.status >= 400 && error.status < 500) await tidy();
    throw error;
  }
}

/** Reads the rights again after saving, because only this shows what Cloudflare really gave. */
async function check(account: string, path: string, drafts: Draft[], whom: string, team = false) {
  const now = async () => {
    const [{ roles, places, teams }, { policies }] = await Promise.all([loadAccess(account), get<{ policies?: Policy[] }>(path)]);
    return readRights(team ? (policies ?? []) : policies, know(account, roles, places, policies), team ? [] : teams, team);
  };
  const saved = await now().catch(() => { throw new Error(`The change was sent, but Slopflare could not check the result. Look in Cloudflare at what ${whom} can do now.`); });
  if (!savedAs(saved, drafts)) throw new Error(`Cloudflare saved something else than you chose. Look in Cloudflare at what ${whom} can do now.`);
}

/** A domain group gives the domains that it holds now, so these must still be the ones that the person saw. */
function sameGroups(drafts: Draft[], known: Known) {
  for (const { group, where } of drafts) {
    const found = group ? known.groups.get(group) : undefined, at = placeOf(found, known.account);
    if (group && (!at || !samePlace(at, where))) throw new Error(`${found ? `The domain group ${found.name ?? group} was changed` : 'A domain group that you chose was deleted'} elsewhere after you opened this, so nothing was saved. Close this window and open it again.`);
  }
}

/** Replaces the rights of a member or of a group. `opened` holds the policies that the person saw while choosing. */
async function save(account: string, path: string, opened: Policy[] | undefined, drafts: Draft[], whom: string, team: boolean) {
  const [{ policies }, { roles, places, teams }] = await Promise.all([get<{ policies?: Policy[] }>(path), loadAccess(account)]);
  if (!samePolicies(opened, policies)) throw new Error(`The rights of ${whom} were changed elsewhere after you opened this. Close this window and open it again, so that the other change is not lost.`);
  const known = know(account, roles, places, policies);
  const rights = readRights(team ? (policies ?? []) : policies, known, team ? [] : teams, team);
  if (rights.unclear.length) throw new Error(`Slopflare does not understand every right of ${whom}. Change the rights in Cloudflare.`);
  sameGroups(drafts, known);
  await withPlaces(account, plan(rights.own, drafts, known, team), (policies) => call({ method: 'PUT', path, body: { policies } }));
  await check(account, path, drafts, whom, team);
}

export const saveMember = (account: string, member: Member, drafts: Draft[]) => save(account, `/accounts/${account}/members/${enc(member.id)}`, member.policies, drafts, emailOf(member), false);
export const saveTeam = (account: string, team: UserGroup, drafts: Draft[]) => save(account, `${iam(account)}/user_groups/${enc(team.id)}`, team.policies, drafts, `the group ${team.name}`, true);

export async function invite(account: string, email: string, drafts: Draft[]) {
  const path = `/accounts/${account}/members`;
  const [members, { roles, places }] = await Promise.all([getAll<Member>(path), loadAccess(account)]);
  if (members.some((m) => emailOf(m).toLowerCase() === email.toLowerCase())) throw new Error(`${email} is already a member. Close this window, then open this person in the list to change what they can do.`);
  const known = know(account, roles, places);
  sameGroups(drafts, known);
  let made: Member | undefined;
  const post = async (body: unknown) => { made = (await call<Member>({ method: 'POST', path, body })).result; };
  // Without a name for the whole account, the older form of the request says the same.
  if (!wholeAccount(known) && drafts.every((d) => d.where.all)) await post({ email, roles: [...new Set(drafts.flatMap((d) => d.roles))] });
  else await withPlaces(account, plan([], drafts, known), (policies) => post({ email, policies }));
  if (!made?.id) throw new Error(`The invitation was sent, but Slopflare could not check the result. Look in Cloudflare at what ${email} can do now.`);
  await check(account, `${path}/${enc(made.id)}`, drafts, email);
}
