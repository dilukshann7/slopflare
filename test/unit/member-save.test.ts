import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { CloudflareClient } from '../../src/main/client';
import type { Draft, Member, ResourceGroup, UserGroup } from '../../src/renderer/src/lib/members';
import type { Row } from '../../src/renderer/src/lib/resource';
import { DOMAINS, PERMISSION_GROUPS, PLACES } from '../mock/members.mjs';
import { startMock, TOKEN } from '../mock/server.mjs';

/** Saves rights against the mock server, which refuses what Cloudflare documents as wrong. */
let mock: Awaited<ReturnType<typeof startMock>>;
let account: string;
let save: typeof import('../../src/renderer/src/lib/member-save');
let get: <T>(path: string) => Promise<T>;

beforeAll(async () => {
  mock = await startMock();
  account = mock.db.accounts[0].id;
  const cloudflare = new CloudflareClient(() => TOKEN, mock.base);
  (globalThis as Row).window = { slopflare: { request: (req: Parameters<CloudflareClient['request']>[0]) => cloudflare.request(req) } };
  save = await import('../../src/renderer/src/lib/member-save');
  ({ get } = await import('../../src/renderer/src/lib/api'));
});
afterAll(() => mock.close());
beforeEach(() => {
  mock.db.iam = undefined;
  mock.db.products.delete('members');
  mock.db.products.delete('iam/user_groups');
  mock.log.length = 0;
});

const role = (name: string) => PERMISSION_GROUPS.find((r) => r.name === name)!.id;
const place = (name: string) => PLACES.find((p) => p.name === name)!;
const ALL = PLACES[0];
const list = () => get<Member[]>(`/accounts/${account}/members`);
const member = async (email: string) => (await list()).find((m) => m.email === email)!;
const team = async (name: string) => (await get<UserGroup[]>(`/accounts/${account}/iam/user_groups`)).find((t) => t.name === name)!;
const writes = () => mock.log.filter((r) => r.method !== 'GET').map((r) => [r.method, r.path.replace(/^\/accounts\/\w+/, ''), r.body] as [string, string, Row]);
const zones = (...ids: string[]): Draft['where'] => ({ all: false, zones: ids });
const key = (zone: string) => ({ key: `com.cloudflare.api.account.zone.${zone}` });
const drafts = (m: Member): Draft[] => m.policies!.map((p) => ({ id: p.id, roles: p.permission_groups!.map((g) => g.id), where: p.resource_groups![0].scope!.objects![0].key === '*' ? { all: true } : zones(...p.resource_groups![0].scope!.objects!.map((o) => o.key!.slice(-32))) }));

/** Somebody else changes a domain group while a window is open. */
const elsewhere = (name: string, change: (group: ResourceGroup, all: ResourceGroup[]) => void) => { const all: ResourceGroup[] = mock.db.iam.places; change(all.find((p) => p.name === name)!, all); };
const widened = (group: ResourceGroup) => { group.scope!.objects!.push(key(DOMAINS.org)); };

describe('a domain group that was changed while the window was open', () => {
  const chosen = (): Draft => ({ roles: [role('Domain DNS')], where: zones(DOMAINS.com, DOMAINS.net), group: place('Production').id });
  it.each<[string, Parameters<typeof elsewhere>[1], string]>([
    ['holds more', widened, 'The domain group Production was changed elsewhere'],
    ['holds less', (g) => { g.scope!.objects!.pop(); }, 'The domain group Production was changed elsewhere'],
    ['is the whole account', (g) => { g.scope!.objects = [{ key: '*' }]; }, 'The domain group Production was changed elsewhere'],
    ['is gone', (g, all) => { all.splice(all.indexOf(g), 1); }, 'A domain group that you chose was deleted elsewhere'],
  ])('is not given to anybody if it %s now', async (_what, change, why) => {
    const kit = await member('kit@example.net'), partners = await team('Partners who maintain the shop and its campaign pages');
    elsewhere('Production', change);
    await expect(save.invite(account, 'new@example.com', [chosen()])).rejects.toThrow(why);
    await expect(save.saveMember(account, kit, [...drafts(kit), chosen()])).rejects.toThrow(why);
    await expect(save.saveTeam(account, partners, [chosen()])).rejects.toThrow(why);
    expect(writes()).toEqual([]);
  });
  it('is given if only its name or the order of its domains changed', async () => {
    await list();
    elsewhere('Production', (g) => { g.name = 'Shops'; g.scope!.objects!.reverse(); });
    await save.invite(account, 'new@example.com', [chosen()]);
    expect(writes()).toHaveLength(1);
  });
});

describe('what a question says', () => {
  const rows = (path: string): Row[] => mock.db.products.get(path);
  const add = (name: string, roleName: string, ...people: string[]) => { rows('iam/user_groups').push({ id: name, name, policies: [{ id: `of ${name}`, access: 'allow', permission_groups: [PERMISSION_GROUPS.find((r) => r.name === roleName)], resource_groups: [ALL] }] }); mock.db.iam.people[name] = people; };
  it('knows the groups of a member as they are now', async () => {
    const kit = await member('kit@example.net'), noor = await member('noor@example.com');
    await list();
    await team('Web team');
    expect(await save.aroundNow(account, kit)).toMatchObject({ groups: [{ name: 'Web team' }], gap: '', only: false });
    add('Finance', 'Billing', 'kit@example.net');
    expect((await save.aroundNow(account, kit)).groups.map((g) => g.name)).toEqual(['Web team', 'Finance']);
    expect((await save.aroundNow(account, noor)).groups.map((g) => g.name)).toEqual(['Web team']);
  });
  it('says so if there are more groups than it asks for, or none could be read', async () => {
    const ana = await member('ana@example.com');
    await team('Web team');
    expect((await save.aroundNow(account, ana)).only).toBe(true);
    for (let i = 0; i < 26; i++) add(`Team ${i}`, 'Analytics');
    add('Owners', 'Super Administrator - All Privileges', 'noor@example.com');
    expect(await save.aroundNow(account, ana)).toMatchObject({ groups: [], gap: expect.stringContaining('Only the first 25 groups were checked.'), only: undefined });
    mock.db.iam.noPeople = true;
    expect((await save.aroundNow(account, ana)).gap).toContain('could not check who is in the groups');
  });
  it('knows who has a domain group now', async () => {
    await team('Web team');
    const { id } = place('Old campaign sites');
    expect(await save.usersNow(account, id!)).toEqual([]);
    add('Campaigns', 'Domain DNS');
    rows('iam/user_groups').at(-1)!.policies[0].resource_groups = [place('Old campaign sites')];
    expect(await save.usersNow(account, id!)).toEqual(['the group Campaigns']);
  });
});

describe('inviting', () => {
  it('gives the chosen roles for the chosen domains, and nothing else', async () => {
    await save.invite(account, 'new@example.com', [{ roles: [role('Domain DNS')], where: zones(DOMAINS.net, DOMAINS.org) }]);
    const [group, invited] = writes();
    expect(group).toEqual(['POST', '/iam/resource_groups', { name: expect.stringMatching(/^Slopflare: example\.net and 1 more, \d{4}-/), scope: { key: `com.cloudflare.api.account.${account}`, objects: [key(DOMAINS.net), key(DOMAINS.org)] } }]);
    const made = mock.db.iam.places.at(-1);
    expect(invited).toEqual(['POST', '/members', { email: 'new@example.com', policies: [{ access: 'allow', permission_groups: [{ id: role('Domain DNS') }], resource_groups: [{ id: made.id }] }] }]);
    expect(writes()).toHaveLength(2);
  });
  it('makes one group for two rights in the same domains, and none for a domain that has its own', async () => {
    await save.invite(account, 'new@example.com', [{ roles: [role('Domain DNS')], where: zones(DOMAINS.net, DOMAINS.org) }, { roles: [role('Cache Domain Purge')], where: zones(DOMAINS.org, DOMAINS.net) }, { roles: [role('Domain DNS')], where: zones(DOMAINS.com) }]);
    expect(writes().map(([method, path]) => `${method} ${path}`)).toEqual(['POST /iam/resource_groups', 'POST /members']);
    expect(writes()[1][2].policies[2].resource_groups).toEqual([{ id: PLACES[1].id }]);
  });
  it('refuses somebody who is already a member, whatever the spelling', async () => {
    await expect(save.invite(account, 'Noor@Example.com', [{ roles: [role('Analytics')], where: { all: true } }])).rejects.toThrow('already a member');
    expect(writes()).toEqual([]);
  });
  it('uses the older form only if the whole account has no name', async () => {
    await save.invite(account, 'a@example.com', [{ roles: [role('Analytics')], where: { all: true } }]);
    expect(writes()[0][2]).toEqual({ email: 'a@example.com', policies: [{ access: 'allow', permission_groups: [{ id: role('Analytics') }], resource_groups: [{ id: ALL.id }] }] });
    mock.db.iam.places[0].name = 'Something';
    mock.db.iam.places[0].meta = {};
    mock.log.length = 0;
    await save.invite(account, 'b@example.com', [{ roles: [role('Analytics')], where: { all: true } }]);
    expect(writes()).toEqual([['POST', '/members', { email: 'b@example.com', roles: [role('Analytics')] }]]);
    await expect(save.invite(account, 'c@example.com', [{ roles: [role('Analytics')], where: { all: true } }, { roles: [role('Domain DNS')], where: zones(DOMAINS.com) }])).rejects.toThrow('Make this change in Cloudflare');
    expect(writes()).toHaveLength(1);
  });
});

describe('changing a member', () => {
  it('sends the other rights back as they were', async () => {
    const kit = await member('kit@example.net'), [workers, dns] = drafts(kit);
    await save.saveMember(account, kit, [workers, { ...dns, roles: [...dns.roles, role('Cache Domain Purge')] }]);
    expect(writes()).toEqual([['PUT', `/members/${kit.id}`, { policies: [
      { id: workers.id, access: 'allow', permission_groups: [{ id: role('Workers Platform Admin') }], resource_groups: [{ id: ALL.id }] },
      { id: dns.id, access: 'allow', permission_groups: [{ id: role('Domain DNS') }, { id: role('Cache Domain Purge') }], resource_groups: [{ id: PLACES[1].id }] },
    ] }]]);
  });
  it('never sends roles alone, which would count for the whole account', async () => {
    const noor = await member('noor@example.com');
    await save.saveMember(account, noor, [{ ...drafts(noor)[0], roles: [role('Analytics')] }]);
    expect(writes().filter(([, , body]) => 'roles' in (body ?? {}))).toEqual([]);
    expect((await member('noor@example.com')).policies).toMatchObject([{ permission_groups: [{ name: 'Analytics' }], resource_groups: [{ id: ALL.id }] }]);
  });
  it('leaves a shared group of domains alone', async () => {
    const sam = await member('sam@example.net'), [right] = drafts(sam);
    await save.saveMember(account, sam, [{ ...right, where: zones(DOMAINS.com) }]);
    expect(writes().map(([method, path]) => `${method} ${path}`)).toEqual([`PUT /members/${sam.id}`]);
    expect(mock.db.iam.places.find((p: Row) => p.name === 'Production').scope).toEqual(place('Production').scope);
    expect((await member('sam@example.net')).policies![0].resource_groups![0].scope!.objects).toEqual([key(DOMAINS.com)]);
  });
  it('stops if the rights were changed elsewhere', async () => {
    const sam = await member('sam@example.net');
    mock.db.products.get('members').find((m: Row) => m.id === sam.id).policies[0].permission_groups.pop();
    await expect(save.saveMember(account, sam, drafts(sam))).rejects.toThrow('changed elsewhere');
    expect(writes()).toEqual([]);
  });
  it('does not touch somebody whose rights are not clear', async () => {
    const lee = await member('lee@example.org');
    await expect(save.saveMember(account, lee, [{ roles: [role('Domain DNS')], where: zones(DOMAINS.com) }])).rejects.toThrow('does not understand every right');
    expect(writes()).toEqual([]);
  });
  it('takes the new group away again if Cloudflare refuses, and says why', async () => {
    const sam = await member('sam@example.net'), before = structuredClone(sam.policies);
    mock.db.iam.refuse = true;
    await expect(save.saveMember(account, sam, [{ ...drafts(sam)[0], where: zones(DOMAINS.net, DOMAINS.org) }])).rejects.toThrow('made-up refusal');
    expect(writes().map(([method]) => method)).toEqual(['POST', 'PUT', 'DELETE']);
    expect(mock.db.iam.places).toHaveLength(PLACES.length);
    expect((await member('sam@example.net')).policies).toEqual(before);
  });
  it('says so if Cloudflare gave more than was chosen', async () => {
    const sam = await member('sam@example.net');
    mock.db.iam.widen = true;
    await expect(save.saveMember(account, sam, [{ ...drafts(sam)[0], where: zones(DOMAINS.net) }])).rejects.toThrow('saved something else than you chose');
  });
});

describe('changing a group of people', () => {
  it('sends a place that has no ID as it came', async () => {
    const accounting = await team('Accounting'), [right] = drafts(accounting as never);
    await save.saveTeam(account, accounting, [{ ...right, roles: [role('Billing'), role('Analytics')] }]);
    expect(writes()).toEqual([['PUT', `/iam/user_groups/${accounting.id}`, { policies: [{ id: right.id, access: 'allow', permission_groups: [{ id: role('Billing') }, { id: role('Analytics') }], resource_groups: [{ scope: { key: `com.cloudflare.api.account.${account}`, objects: [{ key: '*' }] } }] }] }]]);
  });
  it('gives first rights to a new group, and can take all of them away', async () => {
    const partners = await team('Partners who maintain the shop and its campaign pages');
    await save.saveTeam(account, partners, [{ roles: [role('Domain DNS')], where: zones(DOMAINS.com, DOMAINS.net), group: place('Production').id }]);
    expect(writes()[0][2].policies).toEqual([{ access: 'allow', permission_groups: [{ id: role('Domain DNS') }], resource_groups: [{ id: place('Production').id }] }]);
    await save.saveTeam(account, await team(partners.name), []);
    expect(writes()[1][2]).toEqual({ policies: [] });
  });
});
