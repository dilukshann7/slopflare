import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { QueryClient, QueryClientProvider, type QueryFunction } from '@tanstack/react-query';
import { createElement, isValidElement, type FunctionComponent, type Provider, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { CloudflareClient } from '../../src/main/client';
import type { ApiRequest } from '../../src/shared/types';
import type { Row } from '../../src/renderer/src/lib/resource';
import { startMock, TOKEN } from '../mock/server.mjs';

/** Draws the pages about email and DNS settings without a window, with answers from the mock server, and uses their buttons. */
const ui = vi.hoisted(() => {
  const buttons: Record<string, never>[] = [];
  const watch = async (original: () => Promise<unknown>) => {
    const out = { ...(await original() as Record<string, (type: unknown, ...rest: never[]) => unknown>) };
    for (const name of ['jsx', 'jsxs', 'jsxDEV']) {
      const make = out[name];
      if (make) out[name] = (type, ...rest) => { if (type === 'button') buttons.push(rest[0]); return make(type, ...rest); };
    }
    return out;
  };
  return { ask: vi.fn(), ok: vi.fn(), error: vi.fn(), buttons, watch };
});
vi.mock('../../src/renderer/src/lib/route', () => ({ useRoute: () => ['zones'], go: () => {} }));
vi.mock('../../src/renderer/src/ui/toast', () => ({ toast: { ok: ui.ok, error: ui.error } }));
vi.mock('../../src/renderer/src/ui/kit', async (original) => ({ ...(await original<object>()), ask: ui.ask }));
vi.mock('react/jsx-runtime', ui.watch);
vi.mock('react/jsx-dev-runtime', ui.watch);

let mock: Awaited<ReturnType<typeof startMock>>;
let cloudflare: CloudflareClient;
let client: QueryClient;
let zones: Row[];
let pages: Record<'DmarcAndSpf' | 'DomainDialog' | 'TestEmail' | 'EmailSending' | 'DnsTab', FunctionComponent<Row>> & { AccountContext: { Provider: Provider<Row> }; addSuppression: (path: string, body: Row) => Promise<unknown> };

vi.stubGlobal('window', { slopflare: { request: (req: ApiRequest) => cloudflare.request(req as never) } });
beforeAll(async () => {
  const from = '../../src/renderer/src';
  pages = Object.assign({}, ...await Promise.all(['pages/email-dmarc', 'pages/email-domain', 'pages/email-parts', 'pages/email', 'pages/zone-dns-parts', 'lib/account'].map((file) => import(/* @vite-ignore */ `${from}/${file}`))));
});
beforeEach(async () => {
  vi.clearAllMocks();
  mock = await startMock();
  zones = mock.db.zones;
  cloudflare = new CloudflareClient(() => TOKEN, mock.base);
  client = new QueryClient({ defaultOptions: { queries: { retry: false, retryOnMount: false, staleTime: Infinity } } });
});
afterEach(() => mock.close());

type Page = 'DmarcAndSpf' | 'DomainDialog' | 'TestEmail' | 'EmailSending' | 'DnsTab';
const words = (node: ReactNode): string => (Array.isArray(node) ? node.map(words).join('') : isValidElement<Row>(node) ? words(node.props.children) : typeof node === 'string' || typeof node === 'number' ? String(node) : '');
const text = (html: string) => html.replace(/<(svg|style)\b.*?<\/\1>/gs, '').replace(/<[^>]+>/g, ' ').replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/\s+/g, ' ');
const draw = (page: Page, props: Row) => {
  ui.buttons.length = 0;
  return text(renderToStaticMarkup(createElement(QueryClientProvider, { client }, createElement(pages.AccountContext.Provider, { value: mock.db.accounts[0] }, createElement(pages[page], props)))));
};
/** Draws a page once everything is loaded. */
async function show(page: Page, props: Row) {
  for (let round = 0; round < 8; round++) {
    const out = draw(page, props);
    const waiting = client.getQueryCache().getAll().filter((q) => q.state.status === 'pending' && (q.options as { enabled?: boolean }).enabled !== false);
    if (!waiting.length) return out;
    await Promise.all(waiting.map((q) => client.fetchQuery({ queryKey: q.queryKey, queryFn: q.options.queryFn as QueryFunction }).catch(() => {})));
  }
  throw new Error('still asking');
}
const button = (name: string) => ui.buttons.findLast((c: Row) => (c['aria-label'] ?? words(c.children)).trim() === name) as Row | undefined;
const writes = () => mock.log.filter((r) => r.method !== 'GET' && r.path !== '/graphql').map((r) => `${r.method} ${r.path.replace(/^\/\w+\/\w+\//, '')}`);

describe('records of a sending domain', () => {
  const FIX = 'Add the missing records', LOST = 'Mail that other services send as news.example.com may no longer arrive';
  const isDmarc = (r: Row) => r.name === '_dmarc.news.example.com';
  const open = async () => {
    // The mock sets up its domains with the first question about them.
    await cloudflare.request({ path: `/zones/${zones[0].id}/email/sending/subdomains` });
    return { zone: zones[0], domain: mock.db.mail.domains[0][1], onClose: () => {} };
  };
  it('are added without a warning while there is a DMARC record', async () => {
    expect(await show('DomainDialog', await open())).not.toContain(LOST);
    button(FIX)!.onClick({});
    await vi.waitFor(() => expect(ui.ok).toHaveBeenCalledWith('DNS records added'));
    expect(writes()).toEqual([expect.stringMatching(/^POST email\/sending\/subdomains\/\w+\/dns$/)]);
  });
  it('warn before they put back a DMARC record that refuses mail', async () => {
    const props = await open();
    mock.db.records = mock.db.records.filter((r: Row) => !isDmarc(r));
    const page = await show('DomainDialog', props);
    expect(page).toContain(LOST);
    expect(page).toContain('If you add the missing records, Cloudflare adds one with p=reject. Other mail servers then refuse messages from @news.example.com');
    expect(page).toContain('add the DMARC record with p=none, which loses no mail');
    expect(page).toMatch(/_dmarc\.news\.example\.com "v=DMARC1; p=reject;" Missing/);
  });
  it('are not added if the DMARC record went away after the window was opened', async () => {
    await show('DomainDialog', await open());
    mock.db.records = mock.db.records.filter((r: Row) => !isDmarc(r));
    button(FIX)!.onClick({});
    await vi.waitFor(() => expect(mock.log.filter((r) => r.path.endsWith('/dns/status'))).toHaveLength(2));
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect([writes(), ui.ok.mock.calls]).toEqual([[], []]);
  });
  it('are not added if the second look at the DNS fails', async () => {
    await show('DomainDialog', await open());
    mock.db.records = mock.db.records.filter((r: Row) => !isDmarc(r));
    const request = (globalThis as Row).window.slopflare.request;
    (globalThis as Row).window.slopflare.request = async (req: Row) => (String(req.path).endsWith('/dns/status') ? { ok: false, status: 500, errors: [{ code: 9500, message: 'Internal error' }], result: null } : request(req));
    try {
      button(FIX)!.onClick({});
      await new Promise((resolve) => setTimeout(resolve, 100));
    } finally {
      (globalThis as Row).window.slopflare.request = request;
    }
    expect([writes(), ui.ok.mock.calls]).toEqual([[], []]);
  });
  it('cannot be added while something is in the way, and say what', async () => {
    const props = await open(), have = mock.db.records as Row[];
    have.push({ ...have.find(isDmarc)!, id: 'second', content: '"v=DMARC1; p=none;"' }, { id: 'mx', type: 'MX', name: 'cf-bounce.news.example.com', content: 'mail.example.net', priority: 5, ttl: 1 });
    const page = await show('DomainDialog', props);
    expect(page).toContain('Another mail server uses the same name. Delete its MX records. MX cf-bounce.news.example.com mail.example.net');
    expect(page).toContain('There is more than one DMARC record, so mail servers ignore all of them. Keep one and delete the others. TXT _dmarc.news.example.com v=DMARC1; p=reject; TXT _dmarc.news.example.com v=DMARC1; p=none;');
    expect([button(FIX), !!button('Open DNS')]).toEqual([undefined, true]);
  });
});

describe('DMARC and SPF', () => {
  const NONE = 'There is no DMARC record', ADD = 'Add DMARC record';
  it('are found for a domain with other letters', async () => {
    zones.push({ ...zones[1], id: 'e'.repeat(32), name: 'münchen.de' });
    mock.db.records.push(...[['_dmarc.xn--mnchen-3ya.de', '"v=DMARC1; p=reject;"'], ['xn--mnchen-3ya.de', '"v=spf1 -all"']].map(([name, content], i) => ({ id: `letters${i}`, type: 'TXT', name, content, ttl: 1 })));
    const page = await show('DmarcAndSpf', { zone: zones.at(-1) });
    expect(page).toContain('p=reject.');
    expect(page).not.toMatch(/There is no (DMARC|SPF) record/);
    expect([button(ADD), !!button('Change policy')]).toEqual([undefined, true]);
  });
  it('add a DMARC record only if Cloudflare finds none anywhere', async () => {
    expect(await show('DmarcAndSpf', { zone: zones[1] })).toContain(NONE);
    expect(button(ADD)).toBeTruthy();
    client.clear();
    mock.db.mail.elsewhere[zones[1].id] = 'v=DMARC1; p=quarantine; rua=mailto:reports@example.org';
    const page = await show('DmarcAndSpf', { zone: zones[1] });
    expect(page).not.toContain(NONE);
    expect(page).toContain('There is a DMARC record for example.net, but not in this DNS. Change it where _dmarc.example.net is managed, for example at a DMARC service.');
    expect(page).toMatch(/p=quarantine\..*reports@example\.org/);
    expect(button(ADD)).toBeUndefined();
  });
  it('point to the other DNS provider if that one answers for the domain', async () => {
    const zone = { ...zones[1], type: 'partial' };
    const page = await show('DmarcAndSpf', { zone });
    expect(page).toContain('Another DNS provider answers for example.net, and only its records count. To start, add a TXT record with the name _dmarc.example.net');
    expect(page).not.toContain('There is no SPF record');
    expect(button(ADD)).toBeUndefined();
  });
  it('do not take a record at Cloudflare for the policy if another DNS provider answers', async () => {
    const page = await show('DmarcAndSpf', { zone: { ...zones[0], type: 'partial' } });
    expect(page).toContain('The DMARC record at Cloudflare does not count');
    expect(page).not.toMatch(/p=\w+\. /);
    expect(button('Change policy')).toBeUndefined();
  });
});

describe('sending', () => {
  it('offers the sending domain of every domain, also in a large account', async () => {
    const [main] = zones;
    zones.unshift(...Array.from({ length: 60 }, (_, i) => ({ ...main, id: String(i).padStart(32, '0'), name: `a${i}.example.org` })));
    // The first domain of the mock is the one that sends.
    const zone = { ...zones[0], name: 'z.example.org' };
    zones.push(zones.shift()!);
    await cloudflare.request({ path: `/zones/${main.id}/email/sending/subdomains` });
    mock.db.mail.domains = { 60: [], [zones.length - 1]: [{ tag: 'z', name: 'mail.z.example.org', enabled: true }] };
    const page = await show('TestEmail', { zone, onClose: () => {} });
    expect(page).toContain('@mail.z.example.org');
    expect(page).not.toContain('has no sending domain yet');
    client.clear();
    const all = await show('TestEmail', { onClose: () => {} });
    expect(all).toContain('Only the first 50 domains of the account were checked.');
    expect(all).not.toContain('No domain of this account can send yet');
  });
  it('does not promise that there is no limit', async () => {
    await cloudflare.request({ path: `/accounts/${mock.db.accounts[0].id}/email/sending/limits` });
    mock.db.mail.quota = null;
    const page = await show('EmailSending', {});
    expect(page).toContain('New accounts start with a small daily limit.');
    expect(page).not.toContain('no limit for this account');
  });
  it('adds no address that is on the list already', async () => {
    const path = `/accounts/${mock.db.accounts[0].id}/email/sending/suppressions`;
    await cloudflare.request({ path });
    const old = mock.db.mail.list.find((r: Row) => r.scope.type === 'account');
    await expect(pages.addSuppression(path, { email: old.email.toUpperCase() })).rejects.toThrow('is on the list already');
    await expect(pages.addSuppression(path, { email: 'no address' })).rejects.toThrow('Enter a complete address');
    expect(writes()).toEqual([]);
    await pages.addSuppression(path, { email: 'new.person@example.net' });
    await pages.addSuppression(path, { email: old.email, scope: { type: 'sending_domain', value: 'other.example.com' } });
    expect(writes()).toEqual(Array(2).fill('POST email/sending/suppressions'));
  });
  it('can add an address while a filter hides the list', async () => {
    await show('EmailSending', { part: 'suppressions' });
    expect(button('Add suppression')).toBeTruthy();
  });
});

describe('DNS settings', () => {
  it('ask before transferred records can no longer be changed', async () => {
    const zone = { ...zones[1], type: 'secondary' }, props = { zone, part: 'dns-settings', onPart: () => {} }, NAME = 'Change transferred records here';
    /** What is sent after a click. If nothing should be, this waits a moment to be sure. */
    const press = async (sent: number) => {
      await show('DnsTab', props);
      const before = writes().length;
      button(NAME)!.onClick({});
      if (sent) await vi.waitFor(() => expect(writes().length).toBeGreaterThan(before));
      else await new Promise((resolve) => setTimeout(resolve, 50));
      await vi.waitFor(() => expect(client.isMutating()).toBe(0));
      client.clear();
      return writes().length - before;
    };
    expect([await press(1), ui.ask.mock.calls]).toEqual([1, []]);
    ui.ask.mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    expect(await press(0)).toBe(0);
    expect(ui.ask.mock.calls[0][0].body).toContain('A CNAME at example.net itself may stop working.');
    expect(await press(1)).toBe(1);
    expect(mock.log.filter((r) => r.method === 'PATCH').map((r) => r.body)).toEqual([{ secondary_overrides: true }, { secondary_overrides: false }]);
  });
});
