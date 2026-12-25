import { QueryClient, QueryClientProvider, type QueryFunction } from '@tanstack/react-query';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { CloudflareClient } from '../../src/main/client';
import type { Row } from '../../src/renderer/src/lib/resource';
import { DOMAINS, PERMISSION_GROUPS, PLACES } from '../mock/members.mjs';
import { startMock, TOKEN } from '../mock/server.mjs';

// The address of the page is the only part that needs a window.
vi.mock('../../src/renderer/src/lib/route', () => ({ useRoute: () => ['members'], go: () => {} }));

/** Draws the page of a member without a window, with answers from the mock server. */
let mock: Awaited<ReturnType<typeof startMock>>;
let show: (email: string, wait?: string) => Promise<string>;

beforeAll(async () => {
  mock = await startMock();
  const account = mock.db.accounts[0], cloudflare = new CloudflareClient(() => TOKEN, mock.base);
  (globalThis as Row).window = { slopflare: { request: (req: Parameters<CloudflareClient['request']>[0]) => cloudflare.request(req) } };
  const { Members } = await import('../../src/renderer/src/pages/members');
  const { AccountContext } = await import('../../src/renderer/src/lib/account');
  /** `wait` is a part of the key of the answers that never arrive. */
  show = async (email, wait) => {
    const { id } = mock.db.products.get('members').find((m: Row) => m.email === email);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, retryOnMount: false, staleTime: Infinity } } });
    const draw = () => renderToStaticMarkup(createElement(QueryClientProvider, { client }, createElement(AccountContext.Provider, { value: account }, createElement(Members, { tab: 'members', id }))));
    for (let round = 0; round < 6; round++) {
      const html = draw();
      const missing = client.getQueryCache().getAll().filter((q) => q.state.status === 'pending' && (q.options as { enabled?: boolean }).enabled !== false && !q.queryKey.includes(wait));
      if (!missing.length) return html.replace(/<svg\b.*?<\/svg>/gs, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
      await Promise.all(missing.map((q) => client.fetchQuery({ queryKey: q.queryKey, queryFn: q.options.queryFn as QueryFunction }).catch(() => {})));
    }
    throw new Error('still asking');
  };
});
afterAll(() => mock.close());
beforeEach(async () => {
  mock.db.iam = undefined;
  for (const path of ['members', 'iam/user_groups']) {
    mock.db.products.delete(path);
    await fetch(`${mock.base}/accounts/${mock.db.accounts[0].id}/${path}`, { headers: { authorization: `Bearer ${TOKEN}` } });
  }
  mock.db.products.get('members').push({ id: 'vic', email: 'vic@example.com', status: 'accepted', roles: [], policies: [], user: { email: 'vic@example.com' } });
});

const NOTHING = 'cannot do anything in this account', role = (name: string) => PERMISSION_GROUPS.find((r) => r.name === name)!;
/** Puts Vic into the last of so many groups. */
const lastOf = (count: number) => {
  const teams: Row[] = mock.db.products.get('iam/user_groups');
  for (let i = teams.length + 1; i <= count; i++) teams.push({ id: `t${i}`, name: `Team ${i}`, policies: [] });
  teams.at(-1)!.policies = [{ id: 'owners', access: 'allow', permission_groups: [role('Super Administrator - All Privileges')], resource_groups: [PLACES[0]] }];
  mock.db.iam.people[teams.at(-1)!.id] = ['vic@example.com'];
};

describe('a member without rights of their own', () => {
  it('can do nothing only if every group was checked', async () => expect(await show('vic@example.com')).toMatch(new RegExp(`No rights yet .*${NOTHING}`)));
  it('is shown with the rights of a group', async () => {
    lastOf(25);
    expect(await show('vic@example.com')).toMatch(/Super Administrator - All Privileges .*Through the group Team 25/);
  });
  it.each<[string, () => void, string, string?]>([
    ['there are more groups than are checked', () => lastOf(30), 'Only the first 25 groups were checked.'],
    ['the groups are still loading', () => lastOf(5), 'Slopflare is still checking the groups of this account.', 'people'],
    ['the groups cannot be read', () => { mock.db.iam.noPeople = true; }, 'Slopflare could not check who is in the groups of this account.'],
  ])('may have more if %s', async (_why, prepare, note, wait) => {
    prepare();
    const page = await show('vic@example.com', wait);
    expect(page).not.toContain(NOTHING);
    expect(page).toContain(`No rights of their own ${note} This person may have more rights through a group.`);
  });
});

it('says so as well next to rights of their own', async () => {
  const page = await show('kit@example.net', 'people');
  expect(page).toContain('Workers Platform Admin');
  expect(page).toContain('Slopflare is still checking the groups of this account. This person may have more rights through a group.');
  expect(await show('kit@example.net')).not.toContain('may have more rights');
});

it('says what a Domain Administrator can read in the whole account', async () => {
  mock.db.products.get('members').at(-1).policies = [{ id: 'agency', access: 'allow', permission_groups: [role('Domain Administrator')], resource_groups: [PLACES.find((p) => p.scope.objects[0].key.endsWith(DOMAINS.com))] }];
  expect(await show('vic@example.com')).toMatch(/Only for [\w.-]+\. Domain Administrator can also read the Workers, Access and firewall settings of the whole account\./);
});
