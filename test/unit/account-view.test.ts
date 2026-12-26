import { QueryClient, QueryClientProvider, type QueryFunction } from '@tanstack/react-query';
import { createElement, type FunctionComponent } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { CloudflareClient } from '../../src/main/client';
import type { Row } from '../../src/renderer/src/lib/resource';
import { startMock, TOKEN } from '../mock/server.mjs';
import { ACCOUNT_TOKENS, APP_TOKEN, OWN_TOKENS } from '../mock/tokens.mjs';

vi.mock('../../src/renderer/src/lib/route', () => ({ useRoute: () => ['billing'], go: () => {} }));

/** Draws a page without a window, with answers from the mock server. */
let mock: Awaited<ReturnType<typeof startMock>>, client: QueryClient;
let show: (page: string, tab?: string, child?: string, second?: boolean) => Promise<string>;

beforeAll(async () => {
  mock = await startMock();
  const cloudflare = new CloudflareClient(() => TOKEN, mock.base);
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {}, removeItem: () => {} });
  vi.stubGlobal('window', { slopflare: { request: (req: Parameters<CloudflareClient['request']>[0]) => cloudflare.request(req), onUpload: () => () => {}, onDownload: () => () => {} }, addEventListener: () => {} });
  const [{ Section }, { AccountContext }, { AccountSettings }, { OwnTokenPage }, { Spending }] = await Promise.all([import('../../src/renderer/src/pages/section'), import('../../src/renderer/src/lib/account'), import('../../src/renderer/src/pages/account-settings'), import('../../src/renderer/src/pages/token-page'), import('../../src/renderer/src/pages/spending')]);
  show = async (page, tab, child, second) => {
    client = new QueryClient({ defaultOptions: { queries: { retry: false, retryOnMount: false, staleTime: Infinity } } });
    const what = page === 'account' ? createElement(AccountSettings, { tab }) : tab === 'spending' ? createElement(Spending, {}) : page === 'tokens' && tab === 'own' && child ? createElement(OwnTokenPage, { id: child }) : createElement(Section as FunctionComponent<{ page: string; tab?: string; child?: string }>, { page, tab, child });
    const draw = () => renderToStaticMarkup(createElement(QueryClientProvider, { client }, createElement(AccountContext.Provider, { value: mock.db.accounts[second ? 1 : 0] }, what)));
    for (let round = 0; round < 8; round++) {
      const html = draw(), waiting = client.getQueryCache().getAll().filter((q) => q.state.status === 'pending' && q.options.queryFn && (q.options as { enabled?: boolean }).enabled !== false);
      if (!waiting.length) return html.replace(/<(svg|style)\b.*?<\/\1>/gs, '').replace(/<[^>]+>/g, ' ').replace(/&#x27;/g, "'").replace(/&amp;/g, '&').replace(/\s+/g, ' ');
      await Promise.all(waiting.map((q) => client.fetchQuery({ queryKey: q.queryKey, queryFn: q.options.queryFn as QueryFunction }).catch(() => {})));
    }
    throw new Error('still asking');
  };
});
afterAll(() => { mock.close(); vi.unstubAllGlobals(); });
beforeEach(async () => { mock.db.account = undefined; await show('billing', 'bills'); });
const kept = () => JSON.stringify(client.getQueryCache().getAll().map((q) => q.state.data));
const ODD = /\bundefined\b|\bNaN\b|\[object Object\]|Invalid Date|No mock route/;

describe('billing', () => {
  it('opens with what the period costs so far, and what is not paid', async () => {
    const page = await show('billing');
    for (const text of ['Cost of usage', 'The period ends on', 'Workers Standard Requests', 'Argo Smart Routing', 'Cost by domain', '$15.00 is not paid yet.', '$45.00 a month']) expect(page).toContain(text);
    expect(page).toMatch(/Images Transformations Images [\d,.]+K? transformations All of it/);
    expect(page).not.toMatch(ODD);
    expect(mock.log.some((r) => r.path.endsWith('/billable-usage') && !r.query.from)).toBe(true);
  });
  it('asks for earlier periods with the day on which they start', async () => {
    mock.log.length = 0;
    await show('billing');
    const { from, to } = mock.log.find((r) => r.path.endsWith('/billable-usage') && r.query.from)!.query, info = (await (await fetch(`${mock.base}/accounts/${mock.db.accounts[0].id}/billable-usage/info`, { headers: { authorization: `Bearer ${TOKEN}` } })).json()) as Row;
    expect(from.slice(8)).toBe(info.result.subscriptions[0].billing_cycle_anchor_timestamp.slice(8, 10));
    expect(Date.parse(to)).toBeGreaterThan(Date.parse(from));
  });
  it('explains accounts with a contract instead of calling them free', async () => {
    const page = await show('billing', undefined, undefined, true);
    expect(page).toContain('Cloudflare shows no daily costs for this account');
    expect(page).not.toContain('Nothing costs by usage');
  });
  it('says it when nothing was used', async () => {
    mock.db.account.unused = true;
    expect(await show('billing')).toContain('Nothing costs by usage so far');
  });
  it('warns before the next payment fails', async () => {
    mock.db.account.cardEnds = -40;
    expect(await show('billing')).toContain('The Card ending 4242 has expired. The next payment will fail.');
  });
  it('names an old debt too', async () => {
    mock.db.account.debt = { total_debt_amount: 40, invoices: [{ id: 'old', amount: 40, amount_to_pay: 40, currency: 'USD', occurred_at: '2026-01-02T00:00:00Z', description: 'Pro Website' }] };
    expect(await show('billing')).toContain('$55.00 in 2 bills is not paid yet.');
  });
  it('shows how it is paid, and forgets the rest of the answer', async () => {
    const page = await show('billing', 'payment');
    for (const text of ['Card ending 4242', 'Pays the bills', 'PayPal', '12 Sample Street', 'Sri Lanka', 'LK000000000', '$182.40']) expect(page).toContain(text);
    expect(page).not.toMatch(ODD);
    expect(kept()).not.toMatch(/0000 0000 0000 0000|validation_code|made-up-nonce/);
  });
  it('offers the receipt of what was paid', async () => {
    const page = await show('billing', 'bills');
    expect(page.match(/ PDF /g)).toHaveLength(4);
    expect(page).toContain('Load Balancing for example.net');
  });
  it('lists the parts of a subscription, and what cancelling means', async () => {
    const list = mock.db.products.get('subscriptions') ?? (await show('billing', 'subscriptions'), mock.db.products.get('subscriptions'));
    const page = await show('billing', 'subscriptions', list[0].id);
    for (const text of ['Page rules 25, 20 of them included', 'Proxied wildcards On', 'Argo Smart Routing By usage', 'Pro Website for example.com would work until', 'Cancel in Cloudflare']) expect(page).toContain(text);
    expect(await show('billing', 'subscriptions', list.find((s: Row) => s.state === 'Cancelled').id)).toContain('This subscription does not renew');
  });
  it('has budget alerts beside the limits', async () => {
    const page = await show('billing', 'spending');
    expect(page).toMatch(/Budget alerts 2 .*More than in a normal month Look at Workers first \$50\.00 billing@example\.com, 1 other service/);
    expect(page).toContain('Spending limits');
  });
});

describe('API tokens', () => {
  const [terraform, , old] = ACCOUNT_TOKENS;
  it('are listed with what they may do, also those that ended', async () => {
    const page = await show('tokens');
    for (const text of ['Terraform', 'Old backup script', 'Ends', 'DNS Edit, Zone Edit and 6 more', 'Create token']) expect(page).toContain(text);
    expect(page).not.toMatch(ODD);
    expect(page).not.toContain('Used by Slopflare');
    expect(mock.log.find((r) => r.path.endsWith('/tokens') && r.method === 'GET')!.query.include_expired).toBe('true');
  });
  it('of the person are listed too, with the one that this app uses', async () => {
    const page = await show('tokens', 'own');
    expect(page).toMatch(/Slopflare Used by Slopflare, cfut_/);
    expect(page.match(/Used by Slopflare/g)).toHaveLength(1);
  });
  it('of the person cannot be seen with a token of the account, which is explained', async () => {
    mock.db.account.shared = true;
    mock.log.length = 0;
    const page = await show('tokens', 'own');
    expect(page).toContain('Slopflare may not see your own tokens It uses a token of the account now');
    expect(page).not.toContain('no longer accepts');
    expect(mock.log.some((r) => r.path === '/user/tokens')).toBe(false);
    // Then the app itself is in the other list.
    expect(await show('tokens')).toMatch(/Terraform Used by Slopflare/);
  });
  it('of the person need a permission that few tokens have', async () => {
    mock.db.account.noOwn = true;
    const page = await show('tokens', 'own');
    expect(page).toContain('Slopflare may not see your own tokens Only a token with the permission API Tokens can.');
  });
  it('have a page with everything about them', async () => {
    const page = await show('tokens', 'tokens', terraform.id);
    for (const text of ['All domains of this account, also those that are added later', 'This account', 'Workers Scripts Edit', '198.51.100.0/24', 'But not from', '198.51.100.13/32', 'by ana@example.com', `cfat_\u2026${terraform.token_suffix}`]) expect(page).toContain(text);
    expect(page).not.toMatch(ODD);
    expect(page).not.toContain('Slopflare uses this token itself');
  });
  it('that ended have no secret to renew', async () => {
    const page = await show('tokens', 'tokens', old.id);
    expect(page).toContain('Made before Cloudflare showed its last characters');
    expect(page).not.toContain('New secret');
  });
  it('say it when this app uses them', async () => expect(await show('tokens', 'own', APP_TOKEN)).toContain('Slopflare uses this token itself. It loses access'));
  it('that nobody uses are pointed out', async () => expect(await show('tokens', 'own', OWN_TOKENS[2].id)).toMatch(/It was last used \d+mo ago\. If nobody needs it any more, delete it\./));
});

describe('account settings', () => {
  it('show the account, and who has no second factor', async () => {
    const page = await show('account');
    for (const text of ['Acme Test Lab', 'Standard, created on', 'Require two-factor sign-in', '1 member does not have it yet', 'Not set. Cloudflare writes to one of the Super Administrators']) expect(page).toContain(text);
    expect(page).not.toMatch(ODD);
  });
  it('show the person, with an open invitation first', async () => {
    const page = await show('account', 'profile');
    expect(page).toMatch(/You are invited to an account\..*Your accounts 3 .*Partner Shop .*Invited .*Acme Test Lab .*Second Account/);
    expect(page).toMatch(/Ana Example .*Sri Lanka, 00100/);
    expect(page).not.toMatch(ODD);
  });
  it('explain why a token of the account sees no person', async () => {
    mock.db.account.shared = true;
    expect(await show('account', 'profile')).toContain('Such a token belongs to nobody');
  });
});
