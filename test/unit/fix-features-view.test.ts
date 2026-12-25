import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { QueryClient, QueryClientProvider, type QueryFunction } from '@tanstack/react-query';
import { createElement, type FunctionComponent } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { CloudflareClient } from '../../src/main/client';
import { ZONE } from '../../src/renderer/src/data/resources';
import { inUse, switchRequests } from '../../src/renderer/src/lib/redirects';
import { formProblem, toForm, visible, type Form, type Row } from '../../src/renderer/src/lib/resource';
import type { Ruleset } from '../../src/renderer/src/lib/rules';
import { startMock, TOKEN } from '../mock/server.mjs';

// The address of the page is the only part that needs a window.
vi.mock('../../src/renderer/src/lib/route', () => ({ useRoute: () => ['home'], go: () => {} }));

/** Draws the real pages without a window, with answers from the mock server. */
type Mock = Awaited<ReturnType<typeof startMock>>;
let mock: Mock;
let cloudflare: CloudflareClient;
let account: { id: string; name: string };
let show: (page: string, tab?: string, child?: string) => Promise<string>;

beforeAll(async () => {
  mock = await startMock();
  account = mock.db.accounts[0];
  cloudflare = new CloudflareClient(() => TOKEN, mock.base);
  (globalThis as Row).window = { slopflare: { request: (req: Parameters<CloudflareClient['request']>[0]) => cloudflare.request(req), onUpload: () => () => {} } };
  const { Section } = await import('../../src/renderer/src/pages/section');
  const { AccountContext } = await import('../../src/renderer/src/lib/account');
  show = async (page, tab, child) => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, retryOnMount: false, staleTime: Infinity } } });
    const draw = () => renderToStaticMarkup(createElement(QueryClientProvider, { client }, createElement(AccountContext.Provider, { value: account as never }, createElement(Section as FunctionComponent<{ page: string; tab?: string; child?: string }>, { page, tab, child }))));
    let html = draw();
    // An answer can lead to more questions.
    for (let round = 0; round < 6; round++) {
      const waiting = client.getQueryCache().getAll().filter((q) => q.state.status === 'pending' && q.options.queryFn && (q.options as { enabled?: boolean }).enabled !== false);
      if (!waiting.length) return html;
      await Promise.all(waiting.map((q) => client.fetchQuery({ queryKey: q.queryKey, queryFn: q.options.queryFn as QueryFunction }).catch(() => {})));
      html = draw();
    }
    throw new Error('still asking');
  };
});
afterAll(() => mock.close());
beforeEach(() => { mock.db.features = undefined; });

const text = (html: string) => html.replace(/<(svg|style)\b.*?<\/\1>/gs, '').replace(/<[^>]+>/g, ' ').replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/\s+/g, ' ');
const ODD = /\bundefined\b|\bNaN\b|\[object Object\]|Invalid Date|No mock route/;

describe('pages with new products', () => {
  it.each([
    ['queues', 'queues'], ['access', 'login-methods'], ['access', 'sign-ins'], ['firewall', 'lists'], ['registrar', 'registrar'], ['billing', 'bills'], ['members', 'groups'], ['networks', 'hostname-routes'], ['devices', 'profiles'], ['stream', 'watermarks'], ['web-analytics', 'web-analytics'],
  ])('%s/%s shows its items', async (page, tab) => {
    const html = await show(page, tab);
    expect(html).toContain('<table>');
    expect(html).not.toContain('role="alert"');
    expect(text(html)).not.toMatch(ODD);
  });
  it.each([['queues', 'queues', 'queue_id'], ['ai-search', 'ai-search', 'name'], ['stream', 'live', 'uid'], ['members', 'groups', 'id'], ['firewall', 'lists', 'id']])('%s/%s opens the list inside an item', async (page, tab, key) => {
    await show(page, tab);
    const { SECTIONS } = await import('../../src/renderer/src/data/resources');
    const row = mock.db.products.get(SECTIONS[page].find((d) => d.id === tab)!.path)[0];
    const html = await show(page, tab, String(row[key]));
    expect(html).toContain('<table>');
    expect(html).not.toContain('role="alert"');
    expect(text(html)).not.toMatch(ODD);
  });
  it('tells the redirect address for login methods', async () => expect(text(await show('access', 'login-methods'))).toMatch(/https:\/\/[\w.-]+\/cdn-cgi\/access\/callback/));
});

describe('visits in Web Analytics', () => {
  it('shows every card', async () => {
    const words = text(await show('web-analytics'));
    for (const title of ['Visits and page views', 'Main content shown after', 'Page views by page', 'Visits by referring site', 'Visits by country', 'Visits by device', 'Direct or unknown', 'Sri Lanka', 'Add the code to your site']) expect(words).toContain(title);
  });
  it('hides only the cards that Cloudflare does not answer', async () => {
    mock.db.features = { rum: 'partly' };
    const words = text(await show('web-analytics'));
    expect(words).toContain('Visits by country');
    expect(words).not.toContain('Main content shown after');
    expect(words).not.toContain('Visits by referring site');
    expect(words).not.toContain('unknown field');
  });
  it('keeps the list when there are no figures, and says what to do', async () => {
    mock.db.features = { rum: 'unknown' };
    const unknown = await show('web-analytics');
    expect(unknown).toContain('<table>');
    expect(text(unknown)).toContain('Could not load the visits.');
    expect(text(unknown)).not.toContain('unknown field');
    mock.db.features = { rum: 'refused' };
    expect(text(await show('web-analytics'))).toContain('add the permission “Account Analytics Read”');
  });
});

describe('certificates with a new key', () => {
  const [origin, client] = ['origin', 'client'].map((id) => ZONE.ssl.find((d) => d.id === id)!);
  const ask = async (def: typeof origin, change: Form) => {
    const { certificateFields, issue } = await import('../../src/renderer/src/pages/certificates');
    const fields = certificateFields(def), form = { ...toForm(fields), ...change }, sent: Row[] = [];
    return { problem: formProblem(fields, form, 'create'), shown: visible(fields, form, 'create').map((f) => f.path), make: () => issue(def, form, async (body) => { sent.push(body); return { certificate: 'CERT' }; }), sent };
  };
  it('sends the signing request and never the key', async () => {
    const { problem, shown, make, sent } = await ask(origin, { hostnames: '*.example.com\nexample.com', request_type: 'origin-ecc' });
    expect(problem).toBeNull();
    expect(shown).toEqual(['key', 'hostnames', 'request_type', 'requested_validity']);
    const values = await make();
    expect(values.map(([label, , file]) => [label, file])).toEqual([['Certificate', 'example.com.pem'], ['Private key', 'example.com.key']]);
    expect(sent).toEqual([{ csr: expect.stringMatching(/^-----BEGIN CERTIFICATE REQUEST-----/), hostnames: ['*.example.com', 'example.com'], request_type: 'origin-ecc', requested_validity: 5475 }]);
    expect(JSON.stringify(sent)).not.toMatch(/PRIVATE KEY|"key"/);
    expect(values[1][1]).toMatch(/^-----BEGIN PRIVATE KEY-----/);
  });
  it('makes a client certificate with a name', async () => {
    const { problem, shown, make, sent } = await ask(client, { name: 'Scanner 1' });
    expect([problem, shown]).toEqual([null, ['key', 'name', 'validity_days']]);
    expect((await make())[1][2]).toBe('Scanner 1.key');
    expect(Object.keys(sent[0]).sort()).toEqual(['csr', 'validity_days']);
  });
  it('shows the list with a button of its own', async () => {
    const { CertificateList } = await import('../../src/renderer/src/pages/certificates');
    const html = renderToStaticMarkup(createElement(QueryClientProvider, { client: new QueryClient() }, createElement(CertificateList, { def: origin, zone: mock.db.zones[0] })));
    expect(html.match(/Add certificate/g)).toHaveLength(1);
  });
  it('still takes a signing request', async () => {
    expect((await ask(origin, { key: 'own', hostnames: 'example.com' })).problem).toBe('Certificate signing request is required.');
    const { make, sent } = await ask(origin, { key: 'own', csr: 'MINE', hostnames: 'example.com' });
    expect(await make()).toEqual([['Certificate', 'CERT', 'certificate.pem']]);
    expect(sent[0].csr).toBe('MINE');
  });
});

describe('lists of redirects', () => {
  const lists = async () => text(await show('firewall', 'lists')).split('A list of redirects does nothing until you turn it on here.')[1] ?? '';
  const change = async (name: string, on: boolean) => {
    const res = await cloudflare.request<Ruleset>({ path: `/accounts/${account.id}/rulesets/phases/http_request_redirect/entrypoint` });
    const sent = switchRequests(account.id, res.status === 404 ? null : res.result!, name, on);
    for (const req of sent) expect((await cloudflare.request(req)).ok).toBe(true);
    return sent.map((r) => r.method);
  };
  it('says which ones are in use', async () => {
    expect(await lists()).toMatch(/marketing_redirects On .*old_shop_addresses Not in use .*brochure_2027 Not in use/);
    expect(await lists()).not.toContain('office_addresses');
  });
  it('turns them on and off without touching the others', async () => {
    const before = structuredClone(mock.db.redirectRules.rules);
    expect(await change('old_shop_addresses', true)).toEqual(['PATCH']);
    expect(await change('brochure_2027', true)).toEqual(['POST']);
    expect(await change('marketing_redirects', false)).toEqual(['PATCH']);
    expect(await lists()).toMatch(/marketing_redirects Not in use .*old_shop_addresses On .*brochure_2027 On/);
    expect(mock.db.redirectRules.rules.map((r: Row) => r.id).slice(0, 2)).toEqual(before.map((r: Row) => r.id));
    expect(mock.db.redirectRules.rules[0].expression).toBe(before[0].expression);
  });
  it('starts the set of rules in an account that has none', async () => {
    mock.db.redirectRules = null;
    expect(await lists()).not.toContain(' On ');
    expect(await change('brochure_2027', true)).toEqual(['PUT']);
    expect(inUse(mock.db.redirectRules, 'brochure_2027')).toBe(true);
  });
  it('does not guess when the rules cannot be read', async () => {
    for (const redirects of ['refused', 'broken']) {
      mock.db.features = { redirects };
      const shown = await lists();
      expect(shown).not.toContain('Not in use');
      expect(shown).not.toMatch(/Turn (on|off)\b/);
    }
    mock.db.features = { redirects: 'refused' };
    expect(await lists()).toContain('Bulk URL Redirects');
  });
});
