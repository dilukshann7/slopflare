import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createElement, isValidElement, type FunctionComponent, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { CloudflareClient } from '../../src/main/client';
import { MAIN, OWASP, OWASP_SCORE } from '../../src/renderer/src/lib/managed-rules';
import type { Row } from '../../src/renderer/src/lib/resource';
import { startMock, TOKEN } from '../mock/server.mjs';

/** Draws the settings of a domain without a window, with answers from the mock server, and uses their buttons and lists. */
const ui = vi.hoisted(() => {
  const controls: Record<string, never>[] = [];
  const watch = async (original: () => Promise<unknown>) => {
    const out = { ...(await original() as Record<string, (type: unknown, ...rest: never[]) => unknown>) };
    for (const name of ['jsx', 'jsxs', 'jsxDEV']) {
      const make = out[name];
      if (make) out[name] = (type, ...rest) => { if (type === 'button' || type === 'select') controls.push(rest[0]); return make(type, ...rest); };
    }
    return out;
  };
  return { ask: vi.fn(), go: vi.fn(), ok: vi.fn(), error: vi.fn(), route: { at: ['zones'] as string[] }, controls, watch };
});
vi.mock('../../src/renderer/src/lib/route', () => ({ useRoute: () => ui.route.at, go: ui.go }));
vi.mock('../../src/renderer/src/ui/toast', () => ({ toast: { ok: ui.ok, error: ui.error } }));
vi.mock('../../src/renderer/src/ui/kit', async (original) => ({ ...(await original<object>()), ask: ui.ask }));
vi.mock('react/jsx-runtime', ui.watch);
vi.mock('react/jsx-dev-runtime', ui.watch);

let mock: Awaited<ReturnType<typeof startMock>>, client: QueryClient;
let show: (part: string, zone?: number) => Promise<string>;
const refused = vi.spyOn(console, 'error').mockImplementation(() => {});

beforeAll(async () => {
  mock = await startMock();
  const account = mock.db.accounts[0], cloudflare = new CloudflareClient(() => TOKEN, mock.base);
  Object.assign(globalThis, { localStorage: { getItem: () => null, setItem: () => {} }, window: { slopflare: { request: (req: Parameters<CloudflareClient['request']>[0]) => cloudflare.request(req) } } });
  // Alone and first: it is still being replaced while the pages below load side by side.
  await import('../../src/renderer/src/ui/kit');
  const [{ DnsTab }, { EmailTab }, { Security }, { Rules }, { Caching }, { AccountContext }] = await Promise.all([import('../../src/renderer/src/pages/zone-dns-parts'), import('../../src/renderer/src/pages/email-domain'), import('../../src/renderer/src/pages/zone-security'), import('../../src/renderer/src/pages/zone-rules'), import('../../src/renderer/src/pages/zone-settings'), import('../../src/renderer/src/lib/account')]);
  const pages: Record<string, FunctionComponent<never>> = { dns: DnsTab as never, email: EmailTab as never, security: Security as never, rules: Rules as never, caching: Caching as never };
  show = async (at, zone = 0) => {
    const [page, part, item] = at.split('/');
    ui.route.at = ['zones', mock.db.zones[zone].id, page, part, item].filter(Boolean);
    const draw = () => { ui.controls.length = 0; return renderToStaticMarkup(createElement(QueryClientProvider, { client }, createElement(AccountContext.Provider, { value: account as never }, createElement(pages[page] as FunctionComponent<Record<string, unknown>>, { zone: mock.db.zones[zone], part, onPart: () => {} })))); };
    let html = draw();
    for (let round = 0; round < 8; round++) {
      const waiting = client.getQueryCache().getAll().filter((q) => q.state.status === 'pending' && typeof q.options.queryFn === 'function' && (q.options as { enabled?: boolean }).enabled !== false);
      if (!waiting.length) break;
      await Promise.all(waiting.map((q) => q.fetch().catch(() => {})));
      html = draw();
    }
    return html;
  };
});
afterAll(() => mock.close());
beforeEach(() => {
  vi.clearAllMocks();
  client = new QueryClient({ defaultOptions: { queries: { retry: false, retryOnMount: false, staleTime: Infinity } } });
  mock.db.refuseRules = undefined;
  ui.ask.mockResolvedValue(true);
  mock.log.length = 0;
});

const text = (html: string) => html.replace(/<(svg|style)\b.*?<\/\1>/gs, '').replace(/<option[^>]*>.*?<\/option>/gs, '').replace(/<[^>]+>/g, ' ').replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/\s+/g, ' ');
const ODD = /\bundefined\b|\bNaN\b|\[object Object\]|Invalid Date|No mock route/;
const clean = async (...at: Parameters<typeof show>) => { const html = await show(...at); expect(html).not.toContain('role="alert"'); expect(text(html)).not.toMatch(ODD); expect(refused.mock.calls).toEqual([]); return text(html); };
const words = (node: ReactNode): string => (Array.isArray(node) ? node.map(words).join('') : isValidElement<Row>(node) ? words(node.props.children) : typeof node === 'string' || typeof node === 'number' ? String(node) : '');
const control = (name: string | RegExp) => ui.controls.findLast((c: Row) => { const own = (c['aria-label'] ?? words(c.children)).trim(); return typeof name === 'string' ? own === name : name.test(own); }) as Row | undefined;
const writes = () => mock.log.filter((r) => r.method !== 'GET' && r.path !== '/graphql');
const saved = async () => { await vi.waitFor(() => expect(ui.ok.mock.calls.length + ui.error.mock.calls.length).toBeGreaterThan(0)); expect(ui.error.mock.calls).toEqual([]); };
const choose = async (name: string, value: string) => { control(name)!.onChange({ target: { value } }); await saved(); ui.ok.mockClear(); };
const phaseOf = (phase: string) => mock.db.rules.get(`${mock.db.zones[0].id} ${phase}`).rules as Row[];

describe('the parts of a domain', () => {
  it.each([
    ['dns/records', ['Not used', 'Hides 1 record', 'is with other nameservers', 'owner:lab', 'The lab has its own DNS']], ['dns/analytics', ['DNS queries', 'per second', 'Time for an answer', 'Names that do not exist', 'autodiscover', 'Data centers', 'CMB', 'Answered']],
    ['email/received', ['Mails received', 'reached an inbox or a Worker', 'Refused or not delivered', 'hello@example.com', 'tickets@example.com', 'DMARC', 'Show mails']], ['email/routing', ['Did a mail not arrive?']],
    ['security/insights', ['Mistakes in the setup of this domain', 'Dangling CNAME record', 'www-old.example.com', 'Critical 1', 'Moderate 2', 'Fix', 'left in 24 hours for the whole account']], ['security/settings', ['Under attack mode', 'Challenge passage', 'Hotlink protection', 'Replace insecure JavaScript libraries', '1 ruleset on', 'Leaked passwords']],
    ['security/managed', ['Cloudflare Managed Ruleset', '1 rule changed, 1 tag changed', 'Exceptions', 'The editor may send HTML', 'SQLi - Comment and quote in the query', 'so it does nothing there']], [`security/managed/${MAIN}`, ['All managed rules', 'Runs for', 'Every request', 'Action for all rules', 'SQLi - Comment and quote in the query', '181', 'Changed by the tag joomla']],
    ['security/bots', ['Agents of OpenAI', 'Muse']], ['security/waf', ['Templates']], ['rules/overview', ['All rules', 'Old shop', 'Runs the Worker api-gateway', 'Remove Set-Cookie', 'example.com/static/*']], ['rules/cache-responses', ['No cookies on pictures', 'Set s-maxage to 1 day, Remove private']],
    ['rules/cache', ['1 day at Cloudflare, 1 time by status code, any order of the query string']], ['rules/custom-pages', ['Your server fails', 'https://example.com/errors/500.html', 'Too many requests', 'Checks before a visitor may go on']], ['caching', ['Delete copies', 'Check them again']],
  ])('shows %s', async (at, parts) => { const page = await clean(at); for (const one of parts) expect(page).toContain(one); });
  it.each(['dns/records', 'dns/analytics', 'email/received', 'security/insights', 'security/settings', 'security/managed', 'rules/overview', 'rules/custom-pages'])('shows %s on the free plan too', async (at) => { await clean(at, 1); });
  it('says calmly what a plan or an empty domain does not have', async () => {
    expect(await clean('rules/custom-pages', 1)).toContain('Part of the Pro plan and higher');
    expect(await clean('security/insights', 1)).toContain('It found none that is open');
    expect(await clean('email/received', 1)).toContain('No mail in the last');
    expect(await clean('dns/analytics', 3)).toContain('Nobody asked in the last');
    expect(await clean('security/managed', 1)).toContain('No managed rulesets to choose from');
  });
  it('names the permission if the token may not read the rules, and shows the others', async () => {
    mock.db.refuseRules = true;
    expect(text(await show('security/managed'))).toContain('Zone WAF');
    const all = text(await show('rules/overview'));
    expect(all).toContain('Runs the Worker api-gateway');
    expect(all).toContain('Not in this list');
  });
  it('loads senders and subjects only when somebody asks for them', async () => {
    await clean('email/received');
    expect(mock.log.some((r) => (r.body as Row | undefined)?.query?.includes('ZoneMailLog'))).toBe(false);
  });
  it('shows how many rules each part has', async () => expect(await show('rules/overview')).toMatch(/title="Redirects: 2" data-count="2">Redirects</));
});

describe('changes to managed rules', () => {
  const run = () => phaseOf('http_request_firewall_managed').find((r) => r.action_parameters?.id === MAIN)!;
  it('turn one rule off and keep all other choices', async () => {
    const before = structuredClone(run());
    await clean(`security/managed/${MAIN}`);
    control('SQLi - Comment and quote in the query')!.onClick();
    await saved();
    expect(ui.ask).toHaveBeenCalled();
    expect(writes().map((r) => r.method)).toEqual(['PATCH']);
    expect(run().action_parameters).toEqual({ ...before.action_parameters, overrides: { ...before.action_parameters.overrides, rules: [...before.action_parameters.overrides.rules, { id: 'c1a2b3d4e5f60718293a4b5c6d7e8f90', enabled: false }] } });
    expect([run().expression, run().description]).toEqual([before.expression, before.description]);
  });
  it('start from what is at Cloudflare, not from what is on screen', async () => {
    await clean(`security/managed/${MAIN}`);
    run().action_parameters.overrides.rules.push({ id: 'made-elsewhere', action: 'log' });
    await choose('Action for all rules', 'managed_challenge');
    expect(run().action_parameters.overrides).toMatchObject({ action: 'managed_challenge', rules: expect.arrayContaining([{ id: 'made-elsewhere', action: 'log' }]) });
  });
  it('ask before nothing is stopped any more', async () => {
    await clean(`security/managed/${MAIN}`);
    ui.ask.mockResolvedValue(false);
    control('Action for all rules')!.onChange({ target: { value: 'log' } });
    await vi.waitFor(() => expect(ui.ask).toHaveBeenCalled());
    expect(writes()).toEqual([]);
  });
  it('turn OWASP on with level 1, and set its level and points', async () => {
    await clean('security/managed');
    control('Cloudflare OWASP Core Ruleset')!.onClick();
    await saved();
    const owasp = () => phaseOf('http_request_firewall_managed').find((r) => r.action_parameters?.id === OWASP)!;
    expect(owasp()).toMatchObject({ action: 'execute', expression: 'true', enabled: true, action_parameters: { overrides: { categories: [2, 3, 4].map((l) => ({ category: `paranoia-level-${l}`, enabled: false })) } } });
    client.clear();
    ui.ok.mockClear();
    expect(await clean(`security/managed/${OWASP}`)).toContain('Sensitivity');
    await choose('Level', '3');
    await choose('Sensitivity', '60');
    expect(owasp().action_parameters.overrides).toEqual({ categories: [{ category: 'paranoia-level-4', enabled: false }], rules: [{ id: OWASP_SCORE, score_threshold: 60 }] });
  });
  it('move an exception before the rulesets', async () => {
    await clean('security/managed');
    control('Move Our load test to the top')!.onClick();
    await saved();
    expect(writes()[0].body).toEqual({ position: { before: '' } });
    expect(phaseOf('http_request_firewall_managed')[0].description).toBe('Our load test');
  });
});

describe('other changes', () => {
  it('decide for one AI agent and send everything else back', async () => {
    const before = structuredClone(mock.db.bots);
    await clean('security/bots');
    await choose('Agents of OpenAI', 'block');
    expect(mock.db.bots.ai_agents).toEqual({ ...before.ai_agents, openai_agent: 'block' });
    expect(mock.db.bots.fight_mode).toBe(before.fight_mode);
    await choose('AI agents', 'only_on_ad_pages');
    expect(new Set(Object.values(mock.db.bots.ai_agents))).toEqual(new Set(['only_on_ad_pages']));
  });
  it('copy an own page again from the address that is at Cloudflare now', async () => {
    await clean('rules/custom-pages');
    mock.db.domainMore.pages.find((p: Row) => p.id === '500_errors').url = 'https://example.com/errors/new.html';
    control('Copy the page for “Your server fails” again')!.onClick();
    await saved();
    expect(writes()).toMatchObject([{ method: 'PUT', body: { state: 'customized', url: 'https://example.com/errors/new.html' } }]);
  });
});
