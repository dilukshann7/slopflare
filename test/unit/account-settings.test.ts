import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { CloudflareClient } from '../../src/main/client';
import { accountBody, accountNameProblem, accountSaved, changedMeanwhile, contactProblem, emailsIn, emailsProblem, profileBody, profileOf, sortMemberships, withoutSecondFactor, type AccountDetails } from '../../src/renderer/src/lib/account-settings';
import type { Row } from '../../src/renderer/src/lib/resource';
import { startMock, TOKEN } from '../mock/server.mjs';

const account: AccountDetails = { id: 'a', name: 'Acme', type: 'standard', settings: { enforce_twofactor: false, abuse_contact_email: null, later: 1 } };

describe('the settings of an account', () => {
  it('are sent back as a whole, without null', () => {
    expect(accountBody(account, { enforce_twofactor: true })).toEqual({ id: 'a', name: 'Acme', type: 'standard', settings: { enforce_twofactor: true, later: 1 } });
    expect(accountBody(account, { name: ' New ' })).toEqual({ id: 'a', name: 'New', type: 'standard', settings: { enforce_twofactor: false, later: 1 } });
    expect(accountBody({ id: 'a', name: 'Acme' }, { abuse_contact_email: 'x@example.com' }).settings).toEqual({ abuse_contact_email: 'x@example.com' });
  });
  it('are not overwritten if somebody else changed the same thing', () => {
    expect(changedMeanwhile(account, { ...account, name: 'Other' }, { name: 'New' })).toBe(true);
    expect(changedMeanwhile(account, { ...account, name: 'Other' }, { enforce_twofactor: true })).toBe(false);
    expect(changedMeanwhile(account, { ...account, settings: { enforce_twofactor: true } }, { enforce_twofactor: true })).toBe(true);
  });
  it('count as saved only if Cloudflare says so', () => {
    expect(accountSaved({ ...account, name: 'New' }, { name: ' New ' })).toBe(true);
    expect(accountSaved(account, { enforce_twofactor: true })).toBe(false);
    expect(accountSaved({ id: 'a', name: 'Acme' }, { enforce_twofactor: true })).toBe(true);
  });
  it('allow 65 bytes for a name', () => {
    expect(accountNameProblem('a'.repeat(65))).toBeNull();
    expect(accountNameProblem('\u00e9'.repeat(33))).toMatch(/Leave out about 1 letter\./);
    expect(accountNameProblem(' ')).toBe('Enter a name.');
  });
  it('take an address or none', () => expect(['', 'abuse@example.com', 'nobody'].map((e) => contactProblem(e) === null)).toEqual([true, true, false]));
  it('would lock out members without a second factor', () => expect(withoutSecondFactor([{ id: '1', status: 'accepted', user: { two_factor_authentication_enabled: false } }, { id: '2', status: 'pending', user: { two_factor_authentication_enabled: false } }, { id: '3', status: 'accepted', user: {} }, { id: '4', status: 'accepted', user: { two_factor_authentication_enabled: true } }]).map((m) => m.id)).toEqual(['1']));
});

describe('the profile of a person', () => {
  const old = profileOf({ first_name: 'Ana', last_name: null, country: 'LK' });
  it('sends only what was changed', () => {
    expect(profileBody({ ...old, last_name: ' Example ', country: '' }, old)).toEqual({ last_name: 'Example', country: null });
    expect(profileBody({ ...old }, old)).toBeNull();
  });
  it('shows invitations first, and nothing that was turned down', () => expect(sortMemberships([{ id: '1', status: 'accepted', account: { id: 'z', name: 'Z' } }, { id: '2', status: 'rejected' }, { id: '3', status: 'pending', account: { id: 'x', name: 'X' } }, { id: '4', status: 'accepted', account: { id: 'b', name: 'B' } }]).map((m) => m.id)).toEqual(['3', '4', '1']));
});

describe('several addresses', () => {
  it('are taken apart, each once', () => expect(emailsIn('ana@example.com, Kit@example.com;\nana@example.com  KIT@example.com')).toEqual(['ana@example.com', 'KIT@example.com']));
  it.each([['', /at least one/], ['ana@example.com, kit', /“kit”/], [Array.from({ length: 26 }, (_, i) => `p${i}@example.com`).join(), /25 people/], ['ana@example.com', null]])('are checked: %s', (text, problem) => { const found = emailsProblem(text); if (problem) expect(found).toMatch(problem); else expect(found).toBeNull(); });
});

describe('invitations', () => {
  let mock: Awaited<ReturnType<typeof startMock>>, save: typeof import('../../src/renderer/src/lib/member-save'), id: string;
  beforeAll(async () => {
    mock = await startMock();
    id = mock.db.accounts[0].id;
    const cloudflare = new CloudflareClient(() => TOKEN, mock.base);
    (globalThis as Row).window = { slopflare: { request: (req: Parameters<CloudflareClient['request']>[0]) => cloudflare.request(req) } };
    save = await import('../../src/renderer/src/lib/member-save');
  });
  afterAll(() => mock.close());
  const people = async (): Promise<Row[]> => ((await (await fetch(`${mock.base}/accounts/${id}/members?per_page=50`, { headers: { authorization: `Bearer ${TOKEN}` } })).json()) as Row).result;
  beforeEach(async () => { mock.db.iam = undefined; mock.db.products.delete('members'); mock.log.length = 0; await people(); });
  const role = async () => (await save.loadAccess(id)).roles.find((r) => r.name === 'DNS')!.id;
  const rights = (p: Row[]) => p.map((x) => [x.access, x.permission_groups.map((g: Row) => g.name), x.resource_groups.map((g: Row) => g.id)]);

  it('go to each person', async () => {
    await save.inviteAll(id, ['one@example.com', 'two@example.com'], [{ roles: [await role()], where: { all: true } }], 'Account Settings');
    expect((await people()).filter((m) => m.status === 'pending').map((m) => m.email)).toEqual(['sam@example.net', 'one@example.com', 'two@example.com']);
  });
  it('that fail do not stop the others, and only they can be tried again', async () => {
    const work = save.inviteAll(id, ['one@example.com', 'noor@example.com', 'two@example.com'], [{ roles: [await role()], where: { all: true } }], 'Account Settings');
    const error = await work.then(() => undefined, (e) => e);
    expect(error).toBeInstanceOf(save.PartlyInvited);
    expect(error.left).toEqual(['noor@example.com']);
    expect(error.message).toMatch(/2 of 3 people were invited.*\nnoor@example\.com is already a member/s);
  });
  it('are sent again with the same rights', async () => {
    const before = (await people()).find((m) => m.status === 'pending')!, had = rights(before.policies);
    await save.inviteAgain(id, before.id, 'Account Settings');
    const after = (await people()).filter((m) => m.email === before.email);
    expect(after).toHaveLength(1);
    expect(rights(after[0].policies)).toEqual(had);
    expect(mock.log.filter((r) => r.method !== 'GET').map((r) => [r.method, r.path.replace(/^.*\/(members|user_groups)\/\w+/, '$1')])).toEqual([['DELETE', 'members'], ['POST', expect.stringMatching(/members$/)], ['POST', 'user_groups/members']]);
  });
  it('are sent again into the same groups, however many there are', async () => {
    const open = (await people()).find((m) => m.status === 'pending')!, state = mock.db.iam, groups = mock.db.products.get('iam/user_groups');
    // More groups than the page looks through, and the person is in the first and in the last one.
    for (let i = 0; i < 30; i++) groups.push({ id: `${i}`.padStart(32, 'e'), name: `Team ${i}` });
    const [first, last] = [groups[0], groups.at(-1)], inside = (group: Row): string[] => state.people[group.id];
    state.people[first.id] = [...(state.people[first.id] ?? []), open.email];
    state.people[last.id] = [open.email];
    await save.inviteAgain(id, open.id, 'Account Settings');
    expect([inside(first).includes(open.email), inside(last)]).toEqual([true, [open.email]]);
    // A group that refuses the new invitation is named, because nobody would notice otherwise.
    state.closed = last.id;
    await expect(save.inviteAgain(id, (await people()).find((m) => m.email === open.email)!.id, 'Account Settings')).rejects.toThrow(`is no longer in the group ${last.name}. Add`);
    expect([inside(first).includes(open.email), inside(last)]).toEqual([true, []]);
    state.noPeople = true;
    mock.log.length = 0;
    await expect(save.inviteAgain(id, (await people()).find((m) => m.email === open.email)!.id, 'Account Settings')).rejects.toThrow('nothing was changed');
    expect(mock.log.some((r) => r.method !== 'GET')).toBe(false);
  });
  it('are not taken back from somebody who has joined, or whose rights cannot be read', async () => {
    const list = mock.db.products.get('members'), member = list.find((m: Row) => m.status === 'accepted'), open = list.find((m: Row) => m.status === 'pending');
    await expect(save.inviteAgain(id, member.id, 'Account Settings')).rejects.toThrow('has answered');
    open.policies[0].resource_groups = [{ scope: {} }];
    await expect(save.inviteAgain(id, open.id, 'Account Settings')).rejects.toThrow('nothing was changed');
    expect(mock.log.some((r) => r.method !== 'GET')).toBe(false);
  });
  it('say it when the old one is gone and the new one failed', async () => {
    const open = mock.db.products.get('members').find((m: Row) => m.status === 'pending');
    mock.db.iam.refuse = true;
    await expect(save.inviteAgain(id, open.id, 'Account Settings')).rejects.toThrow(/was taken back, but the new one could not be sent\. Invite sam@example\.net once more, and add this person to Web team\..*made-up refusal/);
  });
});
