import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createElement, type FunctionComponent } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { CloudflareClient } from '../../src/main/client';
import { SEEDS } from '../mock/seeds.mjs';
import { startMock, TOKEN } from '../mock/server.mjs';

vi.mock('../../src/renderer/src/lib/route', () => ({ useRoute: () => ['gateway'], go: () => {} }));

/** Draws the pages of Gateway and devices without a window, with answers from the mock server. */
type Mock = Awaited<ReturnType<typeof startMock>>;
let mock: Mock, draw: (props: object) => Promise<string>, cached: [unknown[], unknown, number][] = [];

beforeAll(async () => {
  mock = await startMock();
  const account = mock.db.accounts[0], cloudflare = new CloudflareClient(() => TOKEN, mock.base);
  Object.assign(globalThis, { window: { slopflare: { request: (req: Parameters<CloudflareClient['request']>[0]) => cloudflare.request(req), onUpload: () => () => {}, onDownload: () => () => {}, data: { onMove: () => () => {} } } } });
  const { Section } = await import('../../src/renderer/src/pages/section'), { AccountContext } = await import('../../src/renderer/src/lib/account');
  draw = async (props) => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, retryOnMount: false, staleTime: Infinity } } });
    const once = () => renderToStaticMarkup(createElement(QueryClientProvider, { client }, createElement(AccountContext.Provider, { value: account as never }, createElement(Section as FunctionComponent<object>, props))));
    let html = once();
    for (let round = 0; round < 8; round++) {
      const waiting = client.getQueryCache().getAll().filter((q) => q.state.status === 'pending' && q.options.queryFn && (q.options as { enabled?: boolean }).enabled !== false);
      if (!waiting.length) break;
      await Promise.all(waiting.map((q) => q.fetch().catch(() => {})));
      html = once();
    }
    cached = client.getQueryCache().getAll().map((q) => [q.queryKey as unknown[], q.state.data, (q.options as { gcTime?: number }).gcTime ?? -1]);
    return html;
  };
}, 60_000);
afterAll(() => mock.close());
beforeEach(() => { Object.assign(mock.db, { refuseGateway: undefined, gatewayQuiet: false, gatewayHidden: false }); });

const text = (html: string) => html.replace(/<(svg|style)\b.*?<\/\1>/gs, '').replace(/<[^>]+>/g, ' ').replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/\s+/g, ' ');
const ODD = /\bundefined\b|\bNaN\b|\[object Object\]|Invalid Date|No mock route|\u2026/;
const show = (...[page, tab, child, sub, more]: (string | undefined)[]) => draw({ page, tab, child, sub, more });
const clean = async (...at: string[]) => { const html = await show(...at); expect(html, at.join('/')).not.toContain('role="alert"'); expect(text(html)).not.toMatch(ODD); return text(html); };
const state = () => (mock.db as unknown as { ztGateway: { config: Record<string, unknown>; device: Record<string, unknown>; stop: object; logging: unknown; lists: Record<string, Record<string, unknown[]>> } }).ztGateway;
const [device] = SEEDS['devices/devices'] as { id: string }[], [profile] = SEEDS['devices/profiles'] as { policy_id: string }[], rules = SEEDS['gateway/rules'] as { id: string; name: string }[], places = SEEDS['gateway/locations'] as { id: string }[];

describe('Gateway', () => {
  it('opens with what it saw, what it blocked, and why', async () => {
    const words = await clean('gateway');
    for (const part of ['DNS lookups', 'Web requests', 'Network connections', 'Gateway blocked', 'Domains that were blocked login-check.phishing.example.net', 'Policies that decide most', 'Block malware and phishing', 'People who were blocked most', 'Kinds that were blocked Malware', 'Countries that it came from', 'Sri Lanka']) expect(words).toContain(part);
  });
  it.each([['http', ['Websites that were blocked', 'Customer data stays here', 'Most data', 'files and found', 'opened in an isolated browser']], ['l4', ['Servers that were blocked 10.0.8.14, port 22', 'Protocols', 'No SSH to production', 'Countries of the servers']]])('has figures for %s', async (kind, parts) => { const words = await clean('gateway', 'overview', kind); for (const part of parts) expect(words).toContain(part); });
  it('says how to begin when nothing arrives', async () => {
    mock.db.gatewayQuiet = true;
    expect(await clean('gateway', 'overview', 'dns')).toMatch(/What stands out.*Nothing was blocked/);
  });
  it('warns about what makes policies useless', async () => {
    const { config, device: settings } = state();
    expect(await clean('gateway')).not.toContain('Worth a look');
    Object.assign(config, { tls_decrypt: { enabled: false } });
    Object.assign(settings, { gateway_proxy_enabled: false });
    const words = await clean('gateway');
    expect(words).toMatch(/Worth a look 2 .*web policies see almost nothing.*Devices send only DNS lookups to Gateway/);
    expect(await clean('gateway', 'rules', rules[2].id)).toMatch(/does not inspect HTTPS now.*only send DNS lookups/);
    Object.assign(config, { tls_decrypt: { enabled: true } });
    Object.assign(settings, { gateway_proxy_enabled: true });
  });
  it('lists its policies in their order and in plain words', async () => {
    const words = await clean('gateway', 'rules');
    expect(words).toContain('Blocks DNS lookups if the danger is');
    expect(words.indexOf('Block malware and phishing')).toBeLessThan(words.indexOf('Use the office resolver for internal names'));
    expect(words).toMatch(/[\d.]+[KM]? in 7 days/);
    expect(words).toContain('DNS 3');
    expect(words).toContain('the first policy that fits decides');
  });
  it('shows one policy with how often it fitted', async () => {
    const words = await clean('gateway', 'rules', rules[0].id);
    for (const part of ['Decided by this policy in', 'Websites', 'login-check.phishing.example.net', 'any(dns.security_category[*] in {68 80 83 117 131 153 175 176 178})']) expect(words).toContain(part);
    expect(await clean('gateway', 'rules', rules[3].id)).toContain('on Monday from 08:00 to 18:00 (Asia/Colombo)');
    expect(text(await show('gateway', 'rules', '00000000-0000-4000-8000-000000000000'))).toContain('This policy no longer exists');
  });
  it('shows the logs only when they are opened, and does not keep them', async () => {
    await clean('gateway');
    expect(cached.some(([key]) => key[0] === 'gateway-log')).toBe(false);
    for (const [kind, parts] of [['dns', ['ads.tracker.example.net', 'Blocked', 'Answered differently', 'Nobody signed in']], ['http', ['POST /news/today', 'Isolated', 'Isolate web mail']], ['l4', ['10.0.8.14:22', 'SSH', 'only writes down what is blocked here']]] as const) {
      const words = await clean('gateway', 'logs', kind);
      for (const part of parts) expect(words, kind).toContain(part);
      expect(words).toContain('not kept on this computer');
      expect(cached.filter(([key]) => key[0] === 'gateway-log').map(([, , gc]) => gc)).toEqual([0]);
    }
    expect(await clean('gateway', 'rules', rules[0].id, 'log')).toMatch(/Time Domain Result Person .*tracker\.example\.net/);
  });
  it('says so when the token may not see who it was', async () => {
    mock.db.gatewayHidden = true;
    const words = await clean('gateway', 'logs', 'dns');
    expect(words).toContain('add the permission \u201cZero Trust: PII Read\u201d');
    expect(words).not.toContain('REDACTED');
    expect(await clean('gateway')).toContain('The names are hidden.');
  });
  it('has settings, apps, certificates and locations', async () => {
    const settings = await clean('gateway', 'settings');
    for (const part of ['Inspect HTTPS On', 'In downloads. Files that cannot be looked into', 'Your own page: \u201cThis website is not safe\u201d', 'As long as each domain says', 'Only what is blocked', 'Leave out who it was']) expect(settings).toContain(part);
    const apps = await clean('gateway', 'apps');
    for (const part of ['Apps in use', 'Assistant One', 'Big Send', 'Your decision', 'Not approved 1']) expect(apps).toContain(part);
    expect(await clean('gateway', 'apps', 'all')).toMatch(/All known apps 152 .*Assistant One.*Showing 50 of 152/);
    const certificates = await clean('gateway', 'inspection');
    for (const part of ['In use', 'Get it ready', 'New certificate']) expect(certificates).toContain(part);
    const place = await clean('gateway', 'locations', places[0].id);
    for (const part of ['192.0.2.36', '192.0.2.46', 'cloudflare-gateway.com', '/dns-query', 'DNS lookups from here', 'Default location Yes']) expect(place).toContain(part);
    expect(await clean('gateway', 'locations', places[2].id)).toContain('These addresses do not work for this location yet');
  });
  it('explains a missing permission, and leaves the rest of the page alone', async () => {
    mock.db.refuseGateway = /gateway\/configuration/;
    const words = text(await show('gateway', 'settings'));
    expect(words).toContain('Add the permission Zero Trust');
    expect(words).toContain('What is written down');
    expect(await clean('gateway')).toContain('What stands out');
  });
});

describe('devices', () => {
  it('are listed with what they add up to', async () => {
    const words = await clean('devices');
    for (const part of ['Devices 6', 'Quiet for a month', 'ANA-LAPTOP']) expect(words).toContain(part);
    expect(words).not.toContain('Sign out');
  });
  it('have a page with facts, checks and sign-ins', async () => {
    const words = await clean('devices', 'devices', device.id);
    for (const part of ['Model 14', 'Serial number', 'Default profile', 'location=head-office', 'Checks 4 of 6']) expect(words).toContain(part);
    const checks = await clean('devices', 'devices', device.id, 'checks');
    for (const part of ['Disk is encrypted', 'Intune says the laptop is fine', 'Company laptop']) expect(checks).toContain(part);
    expect(checks).not.toContain('Firewall is on');
    expect(await clean('devices', 'devices', device.id, 'sign-ins')).toMatch(/ana@example\.com .*100\.96\.0\.\d+ .*MASQUE/);
    expect(text(await show('devices', 'devices', 'gone'))).toContain('This device no longer exists');
  });
  it('have results that can be looked through', async () => { const words = await clean('devices', 'results'); for (const part of ['Failed', 'Passed', 'noors-laptop.local', 'Disk']) expect(words).toContain(part); });
  it('have settings for all, with a switch for an emergency', async () => {
    const words = await clean('devices', 'settings');
    for (const part of ['Emergency switch', 'Web and network policies count for your devices', 'Browsers can use HTTP/3 past your web policies', 'for up to 3 hours']) expect(words).toContain(part);
    Object.assign(state().stop, { disconnect: true, timestamp: new Date().toISOString() });
    expect(await clean('devices', 'settings')).toContain('Connect all again');
    expect(await clean('gateway')).toContain('Somebody turned the Cloudflare client off on every device');
    Object.assign(state().stop, { disconnect: false });
  });
  it('have profiles, and the default one first', async () => {
    const words = await clean('devices', 'profiles');
    expect(words.indexOf('For every device that none of the profiles below fits')).toBeLessThan(words.indexOf('Contractors'));
    expect(await clean('devices', 'profiles', 'default')).toMatch(/Everything goes through Cloudflare\. All policies count\..*Yes, whenever they want.*3 minutes/);
    const own = await clean('devices', 'profiles', profile.policy_id);
    for (const part of ['Contractors', 'any(identity.groups.name[*] in {"Contractors"})', 'No. The client always runs', '10 minutes after somebody has turned it off', 'wiki.corp.example.com']) expect(own).toContain(part);
  });
  it('have split tunnels that name the private networks nobody reaches', async () => {
    const words = await clean('devices', 'profiles', 'default', 'split-tunnels');
    for (const part of ['Everything, except the list below', 'Goes past Cloudflare 16', 'private networks cannot be reached', '10.0.0.0/16 (kept out by 10.0.0.0/8)', 'DHCP Unspecified']) expect(words).toContain(part);
    expect(words).not.toContain('Start over');
    const own = await clean('devices', 'profiles', profile.policy_id, 'split-tunnels');
    for (const part of ['Only the list below', 'Goes through Cloudflare 2', 'Office network']) expect(own).toContain(part);
    expect(await clean('devices', 'profiles', 'default', 'local-domains')).toMatch(/corp\.example\.com 10\.0\.0\.53, 10\.0\.0\.54 Names of the head office/);
  });
});
