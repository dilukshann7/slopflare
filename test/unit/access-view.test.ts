import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createElement, type FunctionComponent } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { CloudflareClient } from '../../src/main/client';
import { startMock, TOKEN } from '../mock/server.mjs';

vi.mock('../../src/renderer/src/lib/route', () => ({ useRoute: () => ['access'], go: () => {} }));

/** Draws the pages of Access without a window, with answers from the mock server. */
type Mock = Awaited<ReturnType<typeof startMock>>;
let mock: Mock, draw: (component: string, props: object) => Promise<string>, cached = '';
const rows = (path: string) => mock.db.products.get(path) as { id: string; name?: string; email?: string }[];
const idOf = (path: string, name: string) => rows(path).find((r) => r.name === name || r.email === name)!.id;

beforeAll(async () => {
  mock = await startMock();
  const account = mock.db.accounts[0], cloudflare = new CloudflareClient(() => TOKEN, mock.base);
  Object.assign(globalThis, { window: { slopflare: { request: (req: Parameters<CloudflareClient['request']>[0]) => cloudflare.request(req), onUpload: () => () => {}, onDownload: () => () => {}, data: { onMove: () => () => {} } } } });
  const { Section } = await import('../../src/renderer/src/pages/section'), { ZeroTrust } = await import('../../src/renderer/src/pages/zero-trust'), { AccountContext } = await import('../../src/renderer/src/lib/account');
  draw = async (component, props) => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, retryOnMount: false, staleTime: Infinity } } });
    const once = () => renderToStaticMarkup(createElement(QueryClientProvider, { client }, createElement(AccountContext.Provider, { value: account as never }, createElement((component === 'overview' ? ZeroTrust : Section) as FunctionComponent<object>, props))));
    let html = once();
    for (let round = 0; round < 8; round++) {
      const waiting = client.getQueryCache().getAll().filter((q) => q.state.status === 'pending' && q.options.queryFn && (q.options as { enabled?: boolean }).enabled !== false);
      if (!waiting.length) break;
      await Promise.all(waiting.map((q) => q.fetch().catch(() => {})));
      html = once();
    }
    cached = JSON.stringify(client.getQueryCache().getAll().map((q) => [q.queryKey, q.state.data]));
    return html;
  };
  // The first request makes up the applications that the seeds do not have.
  await cloudflare.request({ path: `/accounts/${account.id}/access/apps` });
}, 60_000);
afterAll(() => mock.close());
beforeEach(() => { mock.db.refuseAccess = undefined; });

const text = (html: string) => html.replace(/<(svg|style)\b.*?<\/\1>/gs, '').replace(/<[^>]+>/g, ' ').replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/\s+/g, ' ');
const ODD = /\bundefined\b|\bNaN\b|\[object Object\]|Invalid Date|No mock route|…/;
const show = (tab?: string, child?: string, sub?: string) => draw('section', { page: 'access', tab, child, sub });
const clean = async (...at: Parameters<typeof show>) => { const html = await show(...at); expect(html).not.toContain('role="alert"'); expect(text(html)).not.toMatch(ODD); return text(html); };
const app = (name: string, tab?: string) => clean('apps', idOf('access/apps', name), tab);

describe('an application', () => {
  it('says first who can open it, and how often it was opened', async () => {
    const words = await app('Admin panel');
    expect(words).toContain('Everyone at example.com can open it after signing in.');
    expect(words).toContain('sam@example.net and kit@example.net, but only if they sign in with a hardware key, except former@example.net, can open it after signing in.');
    for (const part of ['Limited', 'Let in', 'Refused', 'People', 'Who got in', 'Who was refused', 'Countries', 'Login methods', 'Sri Lanka', 'Google Workspace']) expect(words).toContain(part);
  });
  it.each([
    ['Unprotected test', 'Nobody can open it, because no policy lets anybody in.'], ['Status page', 'Everybody on the internet can open it without signing in.'], ['Company calendar', 'Everybody who can open your app launcher sees this link.'], ['Production servers', 'Everyone in the group “On-call engineers” can open it after signing in.'],
    ['Staging environment for the new checkout and payments flow', 'Programs with the service token “Deployment pipeline” can open it without signing in.'],
  ])('%s: %s', async (name, sentence) => expect(await app(name)).toContain(sentence));
  it('shows its policies in their order, with how many people each one let in', async () => {
    const words = await app('Admin panel', 'policies');
    expect(words.indexOf('Everyone at Acme')).toBeLessThan(words.indexOf('Contractors with a hardware key'));
    expect(words).toMatch(/[\d.,K]+ let in, 30 days/);
    expect(words).toContain('the first one that matches decides');
  });
  it.each(['policies', 'sign-ins', 'login', 'appearance', 'settings'])('of every type has the tab %s where it belongs', async (tab) => {
    for (const { id, name } of rows('access/apps')) expect((await clean('apps', id, tab)).length, name).toBeGreaterThan(100);
  });
  it('keeps out of an application that has secrets for provisioning', async () => {
    const words = await app('Time sheets', 'login');
    expect(words).toContain('An update from here would lose the secret');
    expect(words).not.toMatch(/\bChange\b(?! it)/);
    expect(cached).not.toContain('made-up-scim-token');
  });
  it('tells the other service what it needs', async () => {
    const words = await app('Ticket system', 'connection');
    expect(words).toMatch(/Client ID [\da-f]{64}/);
    expect(words).toMatch(/https:\/\/acme-lab\.cloudflareaccess\.com\/cdn-cgi\/access\/sso\/oidc\/[\da-f]{64}\/token/);
    expect(await app('Build server', 'connection')).toContain('Create the key');
  });
  it('names its paths that are open, and the servers it is for', async () => {
    expect(await app('Old intranet', 'settings')).toContain('One path is open without sign-in');
    expect(await app('Production servers', 'settings')).toContain('SSH on port 22 production-database');
    expect(await app('Office printer', 'settings')).toContain('10.0.4.0/24');
  });
  it('that is gone says so', async () => expect(text(await show('apps', '00000000-0000-4000-8000-000000000000'))).toContain('This application no longer exists'));
});

describe('policies and groups', () => {
  it('stand in plain words with where they are used', async () => {
    const words = await clean('policies', idOf('access/policies', 'Contractors with a hardware key, during the migration project only'));
    for (const part of ['One of these', 'And all of these', 'But not', 'They must sign in with a hardware key', 'They have to say why', 'Admin panel', 'Build server']) expect(words).toContain(part);
    expect(words).not.toContain('Delete');
    expect(await clean('policies', idOf('access/policies', 'Block old partners'))).toContain('No application uses it yet');
  });
  it('that let programs or a network in are explained', async () => expect(await clean('policies', idOf('access/policies', 'Office network skips sign-in'))).toContain('Everyone on the network 203.0.113.0/28 or 2001:db8:10::/48 can open it without signing in.'));
  it('of people say who is in them', async () => {
    expect(await clean('groups', idOf('access/groups', 'Members of the platform organisation'))).toContain('Everyone in the GitHub organization acme-test-lab who is in Sri Lanka.');
    expect(await clean('groups', idOf('access/groups', 'On-call engineers'))).toMatch(/ana@example\.com and noor@example\.com.*But not former@example\.com.*Where it is used.*Production servers Policy of one application/);
  });
});

describe('people', () => {
  it('are listed with the seats that they use', async () => expect(await clean('users')).toMatch(/\d+ Seats? in use , \d+ without a sign-in for 30 days and without a device .*Free seats.*Ana Example/));
  it('have a page with seat, sessions, devices and identity', async () => {
    const id = idOf('access/users', 'ana@example.com');
    expect(await clean('users', id)).toMatch(/For Access and Gateway.*Signed in now 2.*Admin panel, Internal wiki/);
    expect(await clean('users', id, 'identity')).toMatch(/laptop.*Google Workspace.*Engineering.*Passkeys.*Old phone/);
    expect(await clean('users', id, 'sign-ins')).toMatch(/Showing [\d.K]+, newest first/);
    expect(await clean('users', idOf('access/users', 'new@example.com'), 'identity')).toContain('Nothing is known yet');
  });
});

describe('the parts of Access', () => {
  it.each([['apps', 'Add application'], ['policies', 'Add policy'], ['groups', 'Add group'], ['certificates', 'api.example.com'], ['analytics', 'Applications'], ['login-methods', 'Look of the sign-in page'], ['tags', 'Engineering'], ['block-pages', 'Ask the platform team']])('%s shows %s', async (tab, part) => expect(await clean(tab)).toContain(part));
  it('marks applications that need a look in the list', async () => {
    const words = await clean('apps');
    for (const part of ['Nobody can open it', 'Open without sign-in']) expect(words).toContain(part);
  });
  it('settings say what counts for all applications', async () => {
    const words = await clean('settings');
    for (const part of ['1 day. During this time', 'Off. Access asks for nothing besides the login method.', 'Seats stay in use', 'All others are open', 'Signing keys']) expect(words).toContain(part);
  });
});

describe('without a permission', () => {
  it('for figures, the rest of the application stays', async () => {
    mock.db.refuseAccess = /accessLoginRequests/;
    const words = text(await show('apps', idOf('access/apps', 'Admin panel')));
    expect(words).toContain('Everyone at example.com can open it after signing in.');
    expect(words).toContain('Account Analytics Read');
  });
  it('for groups, the rules keep their IDs', async () => {
    mock.db.refuseAccess = /access\/groups/;
    const words = text(await show('apps', idOf('access/apps', 'Production servers')));
    expect(words).toMatch(/Everyone in the group “[\da-f-]{36}” can open it/);
  });
  it('for the log, it names the permission', async () => {
    mock.db.refuseAccess = /logs\/access_requests/;
    expect(text(await show('sign-ins'))).toContain('Access: Audit Logs');
  });
});

describe('the overview of Zero Trust', () => {
  it('starts with what needs a look, then the figures', async () => {
    const html = await draw('overview', {}), words = text(html);
    expect(html).not.toContain('role="alert"');
    expect(words).not.toMatch(ODD);
    expect(words).toMatch(/Worth a look.*Status page is public.*Seats in use \d+.*Sign-ins to your applications.*DNS queries.*Web requests.*Network connections.*Applications that are opened most/);
  });
  it('says what to do before Zero Trust is set up', async () => {
    const ai = mock.db.ai;
    mock.db.ai = { ...ai, zeroTrust: false };
    const words = text(await draw('overview', {}));
    mock.db.ai = ai;
    expect(words).toContain('Zero Trust is not set up yet');
    expect(words).not.toContain('Seats in use');
  });
  it('goes on without Gateway', async () => {
    mock.db.refuseAccess = /ZeroTrustTraffic/;
    const words = text(await draw('overview', {}));
    expect(words).toContain('Could not load what Gateway saw');
    expect(words).toContain('Sign-ins to your applications');
  });
});
