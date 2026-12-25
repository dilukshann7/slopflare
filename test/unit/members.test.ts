import { describe, expect, it } from 'vitest';
import { aroundMember, aroundText, domainGroups, draftProblem, emailProblem, givenBy, groupName, isAdmin, isIn, isOwner, know, lastOwner, listed, lost, placeOf, plan, readRights, samePolicies, savedAs, scopeFor, scopeOfRole, sentences, toDraft, understand, usersOf, wholeAccount, whereText, type Draft, type Member, type Policy, type ResourceGroup } from '../../src/renderer/src/lib/members';

const ACCOUNT = 'a'.repeat(32), OTHER = 'b'.repeat(32), COM = '1'.repeat(32), NET = '2'.repeat(32), ORG = '3'.repeat(32);
const KEY = `com.cloudflare.api.account.${ACCOUNT}`, zoneKey = (z: string) => `com.cloudflare.api.account.zone.${z}`;
const role = (id: string, scopes?: string) => ({ id, name: { super: 'Super Administrator - All Privileges', analytics: 'Analytics', dns: 'Domain DNS', cache: 'Domain Cache Purge', app: 'Access App Admin', zones: 'Domain Administrator', look: 'Domain Administrator Read Only' }[id] ?? id, meta: scopes ? { scopes } : undefined });
const ROLES = [role('super', 'com.cloudflare.api.account'), role('analytics', 'com.cloudflare.api.account'), role('dns', 'com.cloudflare.api.account.zone'), role('cache', 'com.cloudflare.api.account.zone'), role('app', 'com.cloudflare.edge.access.app'), role('silent'), role('zones', 'com.cloudflare.api.account.zone'), role('look', 'com.cloudflare.api.account.zone')];
const place = (id: string, objects: string[], more: Partial<ResourceGroup> = {}): ResourceGroup => ({ id, name: id, meta: { editable: 'true' }, scope: { key: KEY, objects: objects.map((key) => ({ key })) }, ...more });
const ALL = place('all', ['*'], { name: KEY, meta: { editable: 'false' } });
const ONLY_COM = place('only-com', [zoneKey(COM)], { name: zoneKey(COM), meta: { editable: 'false' } });
const PRODUCTION = place('production', [zoneKey(COM), zoneKey(NET)], { name: 'Production' });
const known = know(ACCOUNT, ROLES, [ALL, ONLY_COM, PRODUCTION]);
const policy = (id: string, roles: string[], places: ResourceGroup[], more: Partial<Policy> = {}): Policy => ({ id, access: 'allow', permission_groups: roles.map((r) => ({ id: r })), resource_groups: places, ...more });
const zoneName = (id: string) => ({ [COM]: 'example.com', [NET]: 'example.net' })[id];
const roleName = (id: string) => ROLES.find((r) => r.id === id)!.name;

describe('where a policy counts', () => {
  it('knows the whole account and domains of this account', () => {
    expect(placeOf(ALL, ACCOUNT)).toEqual({ all: true });
    expect(placeOf(PRODUCTION, ACCOUNT)).toEqual({ all: false, zones: [COM, NET] });
  });
  it.each([
    ['nothing', undefined],
    ['no scope', { id: 'x' }],
    ['no objects', place('x', [])],
    ['an object without a key, as in the examples of Cloudflare', { id: 'x', scope: { key: KEY, objects: [{}] } }],
    ['another account', { ...ALL, scope: { ...ALL.scope, key: `com.cloudflare.api.account.${OTHER}` } }],
    ['no account', { ...ALL, scope: { objects: [{ key: '*' }] } }],
    ['every domain in a form that is not documented', place('x', ['com.cloudflare.api.account.zone.*'])],
    ['the whole account next to a domain', place('x', ['*', zoneKey(COM)])],
    ['a single tunnel', place('x', [`com.cloudflare.api.account.tunnel.${COM}`])],
    ['a domain and a tunnel', place('x', [zoneKey(COM), `com.cloudflare.api.account.tunnel.${COM}`])],
    ['something that only starts like a domain', place('x', [`${zoneKey(COM)}.record.1`])],
  ])('does not guess what %s means', (_name, group) => expect(placeOf(group as ResourceGroup, ACCOUNT)).toBeUndefined());
});

describe('understanding a policy', () => {
  it('reads roles and domains', () => {
    expect(understand(policy('p', ['dns', 'cache'], [PRODUCTION]), known)).toEqual({ id: 'p', roles: ['dns', 'cache'], where: { all: false, zones: [COM, NET] }, refs: [{ id: 'production' }] });
    expect(understand(policy('p', ['analytics'], [ALL]), known)?.where).toEqual({ all: true });
  });
  it('joins several groups of domains', () => expect(understand(policy('p', ['dns'], [ONLY_COM, place('org', [zoneKey(ORG)])]), known)).toMatchObject({ where: { all: false, zones: [COM, ORG] }, refs: [{ id: 'only-com' }, { id: 'org' }] }));
  it('looks up a place that is only named', () => expect(understand(policy('p', ['dns'], [{ id: 'production' }]), known)?.where).toEqual({ all: false, zones: [COM, NET] }));
  it('accepts a role for domains in the whole account, as Cloudflare documents it for groups', () => expect(understand(policy('p', ['dns'], [ALL]), known)?.where).toEqual({ all: true }));
  it.each<[string, Policy]>([
    ['it takes something away', policy('p', ['dns'], [ONLY_COM], { access: 'deny' })],
    ['the kind of access is new', policy('p', ['dns'], [ONLY_COM], { access: 'audit' })],
    ['the kind of access is missing', policy('p', ['dns'], [ONLY_COM], { access: undefined })],
    ['it has no ID', policy('', ['dns'], [ONLY_COM])],
    ['it has no role', policy('p', [], [ONLY_COM])],
    ['it has no place', policy('p', ['dns'], [])],
    ['a place is not known', policy('p', ['dns'], [{ id: 'gone' }])],
    ['one of two places is not known', policy('p', ['dns'], [ONLY_COM, { id: 'gone' }])],
    ['a place has no ID', policy('p', ['dns'], [{ ...ONLY_COM, id: undefined }])],
    ['a role is not known', policy('p', ['dns', 'gone'], [ONLY_COM])],
    ['a role does not say where it counts', policy('p', ['silent'], [ONLY_COM])],
    ['a role is for a single application', policy('p', ['app'], [ONLY_COM])],
    ['a role for the whole account is limited to a domain', policy('p', ['analytics'], [ONLY_COM])],
    ['it mixes the whole account with domains', policy('p', ['dns'], [ALL, ONLY_COM])],
  ])('gives up if %s', (_why, p) => expect(understand(p, known)).toBeUndefined());
  it('allows a place without an ID only for groups of people', () => {
    const p = policy('p', ['dns'], [{ scope: ALL.scope }]);
    expect(understand(p, known)).toBeUndefined();
    expect(understand(p, known, true)?.refs).toEqual([{ scope: { key: KEY, objects: [{ key: '*' }] } }]);
  });
  it('trusts only the exact names of the two scopes', () => {
    expect([scopeOfRole(role('a', 'com.cloudflare.api.account')), scopeOfRole(role('a', 'com.cloudflare.api.account.zone')), scopeOfRole(role('a', 'com.cloudflare.api.account,com.cloudflare.api.account.zone')), scopeOfRole(role('a', 'com.cloudflare.api.organization')), scopeOfRole(undefined)]).toEqual(['account', 'zone', undefined, undefined, undefined]);
  });
});

describe('the rights of a member', () => {
  it('keeps own rights, rights of groups and unclear ones apart', () => {
    const team = { id: 't', name: 'Web team', policies: [policy('of-team', ['dns'], [ALL])] };
    const rights = readRights([policy('own', ['dns'], [ONLY_COM]), team.policies[0], policy('odd', ['app'], [ALL])], known, [team]);
    expect(rights.own.map((r) => r.id)).toEqual(['own']);
    expect(rights.inherited.map((i) => [i.group.name, i.right?.id])).toEqual([['Web team', 'of-team']]);
    expect(rights.unclear.map((p) => p.id)).toEqual(['odd']);
  });
  it('is unclear if Cloudflare does not list any policies', () => {
    expect(readRights(undefined, known).unclear).toHaveLength(1);
    expect(readRights([], known)).toEqual({ own: [], inherited: [], unclear: [] });
  });
  it('notices any change that was made elsewhere', () => {
    const now = [policy('a', ['dns', 'cache'], [ONLY_COM]), policy('b', ['analytics'], [ALL])];
    expect(samePolicies(now, [policy('b', ['analytics'], [ALL]), policy('a', ['cache', 'dns'], [ONLY_COM])])).toBe(true);
    for (const other of [[now[0]], [...now, policy('c', ['dns'], [ALL])], [policy('a', ['dns'], [ONLY_COM]), now[1]], [policy('a', ['dns', 'cache'], [PRODUCTION]), now[1]], [{ ...now[0], access: 'deny' }, now[1]], [policy('a', ['dns', 'cache'], [{ ...ONLY_COM, scope: PRODUCTION.scope }]), now[1]]]) expect(samePolicies(now, other)).toBe(false);
  });
  it('knows who is the only one to manage people', () => {
    const member = (id: string, name: string, status = 'accepted'): Member => ({ id, status, policies: [{ access: 'allow', permission_groups: [{ id: 'x', name }] }] });
    const ana = member('1', 'Super Administrator - All Privileges');
    expect(lastOwner(ana, [ana, member('2', 'Administrator')])).toBe(true);
    expect(lastOwner(ana, [ana, member('2', 'Super Administrator - All Privileges', 'pending')])).toBe(true);
    expect(lastOwner(ana, [ana, member('2', 'Super Administrator - All Privileges')])).toBe(false);
    expect(lastOwner(member('2', 'Administrator'), [ana])).toBe(false);
  });
  it('counts those who manage people through a group, and says if it could not look', () => {
    const member = (id: string, name: string, status = 'accepted'): Member => ({ id, status, policies: [{ access: 'allow', permission_groups: [{ id: 'x', name }] }] });
    const ana = member('1', 'Super Administrator - All Privileges'), vic = member('2', 'Analytics');
    const owners = { id: 'o', name: 'Owners', policies: ana.policies }, web = { id: 'w', name: 'Web team', policies: vic.policies };
    expect(lastOwner(ana, [ana, vic], [owners, web], { o: ['2'], w: [] })).toBe(false);
    expect(lastOwner(ana, [ana, vic], [owners, web], { o: ['1'], w: [] })).toBe(true);
    expect(lastOwner(vic, [vic], [owners], { o: ['2'] })).toBe(true);
    // Only the people of a group with this role matter.
    expect(lastOwner(ana, [ana, vic], [owners, web], { o: [] })).toBe(true);
    expect([lastOwner(ana, [ana, vic], [owners], { w: [] }), lastOwner(vic, [vic], [owners], undefined), lastOwner(ana, undefined)]).toEqual([undefined, undefined, undefined]);
    // Another one is enough, whatever else is not known.
    expect(lastOwner(ana, [ana, { ...ana, id: '3' }], [owners], undefined)).toBe(false);
  });
});

describe('rights through groups', () => {
  const kit: Member = { id: 'kit', status: 'accepted', policies: [policy('own', ['dns'], [ONLY_COM])] };
  const web = { id: 'web', name: 'Web team', policies: [policy('w1', ['dns'], [PRODUCTION]), policy('w2', ['analytics'], [ALL])] }, empty = { id: 'empty', name: 'Partners' };
  const around = (...rest: [people?: Record<string, string[]>, failed?: boolean]) => aroundMember(kit, known, [web, empty], rest[0], [kit], rest[1]);
  it('says what comes on top of the own rights', () => {
    const all = around({ web: ['kit'], empty: ['kit'] });
    expect(all.groups).toEqual([web, empty]);
    expect(aroundText(all, zoneName)).toEqual(['In addition, through the group Web team: Analytics in the whole account and in all its domains, also in those that are added later. Domain DNS only for example.com and example.net.']);
    expect(aroundText(around({ web: [], empty: [] }), zoneName)).toEqual([]);
  });
  it.each<[string, string, Parameters<typeof around>]>([
    ['is still loading', 'Slopflare is still checking the groups of this account.', []],
    ['failed', 'Slopflare could not check who is in the groups of this account.', [undefined, true]],
    ['failed after it worked once', 'Slopflare could not check who is in the groups of this account.', [{ web: [], empty: [] }, true]],
    ['left out some groups', 'Only the first 25 groups were checked.', [{ web: [] }]],
  ])('says that there may be more if the check %s', (_when, text, args) => expect(aroundText(around(...args), zoneName)).toEqual([`${text} This person may have more rights through a group.`]));
  it('finds a group by its policies, even if its people are not known', () => {
    const member = { ...kit, policies: [...kit.policies!, ...web.policies] };
    expect(aroundMember(member, known, [web, empty], undefined, undefined).groups).toEqual([web]);
  });
  it('does not hide what it does not understand', () => {
    const odd = { ...web, policies: [web.policies[0], policy('no', ['analytics'], [ALL], { access: 'deny' })] };
    expect(aroundText(aroundMember(kit, known, [odd], { web: ['kit'] }, []), zoneName)).toEqual(['In addition, through the group Web team: Domain DNS only for example.com and example.net. Something that Slopflare does not understand. It may give more, or take something away.']);
    expect(givenBy([odd], known).map((r) => r.id)).toEqual(['w1']);
  });
  it('never takes a group that was not checked for one that somebody is not in', () => expect([isIn(kit, ['kit']), isIn(kit, ['noor']), isIn(kit, undefined), isIn(undefined, ['kit'])]).toEqual(['yes', 'no', 'unknown', 'unknown']));
});

describe('what is sent', () => {
  const before = [understand(policy('one', ['cache', 'dns'], [ONLY_COM]), known)!, understand(policy('two', ['dns'], [PRODUCTION]), known)!, understand(policy('three', ['analytics'], [ALL]), known)!];
  const same = before.map((r) => toDraft(r, known));
  const refs = (list: ReturnType<typeof plan>) => list.map((p) => p.resource_groups ?? { make: p.make });
  it('is exactly what was there if nothing was changed', () => {
    expect(plan(before, same, known)).toEqual([
      { id: 'one', access: 'allow', permission_groups: [{ id: 'cache' }, { id: 'dns' }], resource_groups: [{ id: 'only-com' }] },
      { id: 'two', access: 'allow', permission_groups: [{ id: 'dns' }], resource_groups: [{ id: 'production' }] },
      { id: 'three', access: 'allow', permission_groups: [{ id: 'analytics' }], resource_groups: [{ id: 'all' }] },
    ]);
  });
  it('keeps the place if only a role changed', () => {
    const [one] = plan(before, [{ ...same[0], roles: ['dns'] }], known);
    expect(one).toEqual({ id: 'one', access: 'allow', permission_groups: [{ id: 'dns' }], resource_groups: [{ id: 'only-com' }] });
  });
  it('makes a new group for new domains, and never changes one that others may use', () => {
    const [two] = plan(before, [{ ...same[1], where: { all: false, zones: [COM, ORG] }, group: undefined }], known);
    expect(two).toEqual({ id: 'two', access: 'allow', permission_groups: [{ id: 'dns' }], make: [COM, ORG] });
  });
  it('does not use a shared group just because it has the same domains', () => {
    const chosen: Draft = { roles: ['dns'], where: { all: false, zones: [NET, COM] } };
    expect(refs(plan([], [chosen], known))).toEqual([{ make: [NET, COM] }]);
    expect(refs(plan([], [{ ...chosen, group: 'production' }], known))).toEqual([[{ id: 'production' }]]);
    // The person had the group and wants fixed domains now.
    expect(refs(plan(before, [{ ...same[1], group: undefined }], known))).toEqual([{ make: [COM, NET] }]);
  });
  it('uses a group that nobody can change', () => expect(refs(plan([], [{ roles: ['dns'], where: { all: false, zones: [COM] } }], known))).toEqual([[{ id: 'only-com' }]]));
  it('names the whole account only if that was chosen', () => {
    const all: Draft = { roles: ['analytics'], where: { all: true } };
    expect(refs(plan([], [all], known))).toEqual([[{ id: 'all' }]]);
    const without = know(ACCOUNT, ROLES, [place('mine', ['*']), PRODUCTION]);
    expect(wholeAccount(without)).toBeUndefined();
    expect(() => plan([], [all], without)).toThrow('Make this change in Cloudflare');
    expect(refs(plan([], [all], without, true))).toEqual([[{ scope: { key: KEY, objects: [{ key: '*' }] } }]]);
  });
  it('never turns domains into the whole account', () => {
    for (const zones of [[COM], [NET], [COM, NET], [ORG, COM]]) for (const old of [undefined, 'one', 'two', 'three']) {
      const [p] = plan(before, [{ id: old, roles: ['dns'], where: { all: false, zones } }], known);
      const used = p.make ?? (p.resource_groups as { id: string }[]).flatMap((r) => { const at = placeOf(known.groups.get(r.id), ACCOUNT); return !at || at.all ? ['*'] : at.zones; });
      expect([...used].sort(), `${zones} from ${old}`).toEqual([...zones].sort());
    }
  });
  it('writes the domains of a new group as Cloudflare documents them', () => expect(scopeFor(ACCOUNT, [COM, NET])).toEqual({ key: KEY, objects: [{ key: zoneKey(COM) }, { key: zoneKey(NET) }] }));
  it('gives new groups a name that says where they come from', () => {
    const now = new Date('2026-12-25T10:31:05Z');
    expect([groupName([NET], zoneName, now), groupName([NET, COM, ORG], zoneName, now)]).toEqual(['Slopflare: example.net, 2026-12-25 10:31:05', `Slopflare: ${ORG} and 2 more, 2026-12-25 10:31:05`]);
  });
});

describe('checks', () => {
  it('refuses a right without a place, without a role, or with a role that does not fit', () => {
    const zones = { all: false as const, zones: [COM] };
    expect(draftProblem([{ roles: ['dns'], where: { all: false, zones: [] } }], known)).toBe('Choose at least one domain.');
    expect(draftProblem([{ roles: [], where: zones }], known)).toBe('Choose at least one role.');
    expect(draftProblem([{ roles: ['dns', 'analytics'], where: zones }], known)).toContain('does not fit');
    expect(draftProblem([{ roles: ['app'], where: { all: true } }], known)).toContain('does not fit');
    expect(draftProblem([{ roles: ['dns'], where: zones }, { roles: ['analytics'], where: { all: true } }], known)).toBeNull();
  });
  it('compares what was saved with what was chosen', () => {
    const saved = (...policies: Policy[]) => readRights(policies, known);
    const wanted = [{ roles: ['cache', 'dns'], where: { all: false as const, zones: [COM] } }];
    expect(savedAs(saved(policy('p', ['dns', 'cache'], [ONLY_COM])), wanted)).toBe(true);
    expect(savedAs(saved(policy('p', ['dns', 'cache'], [ALL])), wanted)).toBe(false);
    expect(savedAs(saved(policy('p', ['dns', 'cache'], [PRODUCTION])), wanted)).toBe(false);
    expect(savedAs(saved(policy('p', ['dns'], [ONLY_COM])), wanted)).toBe(false);
    expect(savedAs(saved(policy('p', ['dns', 'cache'], [ONLY_COM]), policy('q', ['analytics'], [ALL])), wanted)).toBe(false);
    expect(savedAs(saved(policy('p', ['dns', 'cache'], [ONLY_COM]), policy('q', ['app'], [ALL])), wanted)).toBe(false);
    expect(savedAs(saved(), wanted)).toBe(false);
  });
  it('takes one address', () => {
    expect([emailProblem('ana@example.com'), emailProblem('')]).toEqual([null, 'Enter an email address.']);
    for (const bad of ['ana', 'ana@example', 'ana@example.com, noor@example.com', 'ana @example.com']) expect(emailProblem(bad)).toContain('one email address');
    expect(emailProblem(`${'a'.repeat(90)}@example.com`)).toContain('90 characters');
  });
  it('knows the roles that can do nearly everything', () => {
    expect(['Super Administrator - All Privileges', 'Administrator', 'Administrator Read Only', 'Domain Administrator'].map((n) => [isOwner(n), isAdmin(n)])).toEqual([[true, true], [false, true], [false, false], [false, false]]);
  });
});

describe('in words', () => {
  const words = (...rights: { roles: string[]; where: Draft['where'] }[]) => sentences(rights, roleName, zoneName);
  it('says where each role counts', () => {
    expect(words({ roles: ['dns', 'cache'], where: { all: false, zones: [NET, COM] } })).toEqual(['Domain Cache Purge and Domain DNS only for example.com and example.net.']);
    expect(words({ roles: ['analytics'], where: { all: true } })).toEqual(['Analytics in the whole account and in all its domains, also in those that are added later.']);
  });
  it('says the widest right first, and joins rights for the same place', () => {
    expect(words({ roles: ['dns'], where: { all: false, zones: [COM] } }, { roles: ['analytics'], where: { all: true } }, { roles: ['cache'], where: { all: false, zones: [COM] } })).toEqual(['Analytics in the whole account and in all its domains, also in those that are added later.', 'Domain Cache Purge and Domain DNS only for example.com.']);
  });
  it('does not hide domains that it cannot name', () => expect([whereText({ all: false, zones: [COM, ORG] }, zoneName), whereText({ all: false, zones: [ORG, OTHER] }, zoneName)]).toEqual(['only for example.com and one domain whose name is not known', 'only for 2 domains whose names are not known']));
  it('says what a Domain Administrator can read outside of the chosen domains', () => {
    const only = { all: false as const, zones: [COM] };
    expect(words({ roles: ['zones', 'dns'], where: only })).toEqual(['Domain Administrator and Domain DNS only for example.com. Domain Administrator can also read the Workers, Access and firewall settings of the whole account.']);
    expect(words({ roles: ['zones', 'look'], where: only })[0]).toContain('. Domain Administrator and Domain Administrator Read Only can also read the Workers,');
    expect(words({ roles: ['zones'], where: { all: true } })).toEqual(['Domain Administrator in the whole account and in all its domains, also in those that are added later.']);
    expect(words({ roles: ['dns'], where: only })[0]).not.toContain('also read');
  });
  it('says what is taken away, but not what another right still gives', () => {
    const at = (...zones: string[]) => ({ all: false as const, zones }), all = { all: true as const };
    const gone = (before: Parameters<typeof lost>[0], after: Parameters<typeof lost>[0]) => lost(before, after, roleName, zoneName);
    expect(gone([{ roles: ['analytics', 'super'], where: all }, { roles: ['dns'], where: at(COM, NET) }], [{ roles: ['dns'], where: at(COM) }])).toEqual(['Analytics and Super Administrator - All Privileges in the whole account.', 'Domain DNS for example.net.']);
    expect(gone([{ roles: ['dns'], where: all }], [{ roles: ['dns'], where: at(COM) }])).toEqual(['Domain DNS in the whole account.']);
    expect(gone([{ roles: ['zones'], where: at(COM) }], [])).toEqual(['Domain Administrator for example.com.']);
    for (const after of [[{ roles: ['dns', 'cache'], where: at(COM, NET) }], [{ roles: ['dns'], where: all }], [{ roles: ['dns'], where: at(NET) }, { roles: ['dns'], where: at(COM) }]]) expect(gone([{ roles: ['dns'], where: at(COM, NET) }], after)).toEqual([]);
  });
  it('lists names', () => expect([listed([]), listed(['a']), listed(['a', 'b']), listed(['a', 'b', 'c'])]).toEqual(['', 'a', 'a and b', 'a, b and c']));
});

describe('domain groups', () => {
  it('lists what people made, and not what comes with the account', () => expect(domainGroups(know(ACCOUNT, ROLES, [ALL, ONLY_COM, PRODUCTION, place('mine', ['*']), place('tunnels', ['com.cloudflare.api.account.tunnel.1'])])).map((g) => g.name)).toEqual(['Production']));
  it('says who uses one', () => {
    const team = { id: 't', name: 'Web team', policies: [policy('of-team', ['dns'], [PRODUCTION])] };
    const members: Member[] = [{ id: '1', email: 'ana@example.com', policies: [policy('a', ['dns'], [PRODUCTION])] }, { id: '2', email: 'noor@example.com', policies: [policy('b', ['dns'], [ONLY_COM])] }, { id: '3', email: 'kit@example.com', policies: team.policies }];
    expect(usersOf('production', members, [team])).toEqual(['the group Web team', 'ana@example.com']);
    expect(usersOf('unused', members, [team])).toEqual([]);
  });
});
