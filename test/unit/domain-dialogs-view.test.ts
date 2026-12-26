import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { QueryClient, QueryClientProvider, type QueryFunction } from '@tanstack/react-query';
import { createElement, Fragment, isValidElement, type FunctionComponent, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { CloudflareClient } from '../../src/main/client';
import type { Row } from '../../src/renderer/src/lib/resource';
import { startMock, TOKEN } from '../mock/server.mjs';

/** Draws the forms of a domain and of load balancing without a window, fills them in and saves them, with answers from the mock server. */
const ui = vi.hoisted(() => {
  const drawn: { type: unknown; props: Record<string, unknown> }[] = [];
  /** Remembers everything that is drawn, with what it does. */
  const watch = async (original: () => Promise<unknown>) => {
    const out = { ...(await original() as Record<string, (type: unknown, ...rest: never[]) => unknown>) };
    for (const name of ['jsx', 'jsxs', 'jsxDEV']) {
      const make = out[name];
      if (make) out[name] = (type, ...rest) => { drawn.push({ type, props: rest[0] }); return make(type, ...rest); };
    }
    return out;
  };
  /** Nothing is kept from one drawing to the next, so it is kept here by the place in the code that uses it. */
  const state = { values: new Map<string, unknown>(), used: new Map<string, number>() };
  const keep = <T,>(first: () => T): string => {
    const site = new Error().stack!.split('react-dom')[0], n = state.used.get(site) ?? 0, at = `${site} ${n}`;
    state.used.set(site, n + 1);
    if (!state.values.has(at)) state.values.set(at, first());
    return at;
  };
  return { ask: vi.fn(), go: vi.fn(), ok: vi.fn(), error: vi.fn(), route: ['zones'] as string[], drawn, watch, state, keep };
});
vi.mock('../../src/renderer/src/lib/route', () => ({ useRoute: () => ui.route, go: ui.go }));
vi.mock('../../src/renderer/src/ui/toast', () => ({ toast: { ok: ui.ok, error: ui.error } }));
// The buttons of a page are drawn into the header of the window, which does not exist here.
vi.mock('../../src/renderer/src/ui/kit', async (original) => ({ ...(await original<object>()), ask: ui.ask, Page: ({ title, actions, children }: Record<string, ReactNode>) => createElement(Fragment, null, title, actions, children) }));
vi.mock('react/jsx-runtime', ui.watch);
vi.mock('react/jsx-dev-runtime', ui.watch);
vi.mock('react', async (original) => ({
  ...(await original<object>()),
  useState: (first: unknown) => {
    const { values } = ui.state, at = ui.keep(() => (typeof first === 'function' ? first() : first));
    return [values.get(at), (next: unknown) => { values.set(at, typeof next === 'function' ? next(values.get(at)) : next); }];
  },
  useRef: (current: unknown) => ui.state.values.get(ui.keep(() => ({ current }))),
}));
vi.mock('@tanstack/react-query', async (original) => {
  const real = await original<typeof import('@tanstack/react-query')>();
  return {
    ...real,
    useMutation: (options: never) => {
      const client = real.useQueryClient(), observer = ui.state.values.get(ui.keep(() => new real.MutationObserver(client, options))) as InstanceType<typeof real.MutationObserver>;
      observer.setOptions(options);
      return { ...observer.getCurrentResult(), mutate: (vars: never) => void observer.mutate(vars).catch(() => {}), mutateAsync: (vars: never) => observer.mutate(vars) };
    },
  };
});

let mock: Awaited<ReturnType<typeof startMock>>;
let client: QueryClient;
/** Requests that Cloudflare refuses while a test runs. */
let refused: (req: Row) => boolean;
let pages: Record<string, FunctionComponent<Row>>;
let page: [name: string, props: Row];

beforeAll(async () => {
  mock = await startMock();
  const cloudflare = new CloudflareClient(() => TOKEN, mock.base);
  (globalThis as Row).window = { slopflare: { onUpload: () => () => {}, request: async (req: Row) => (refused(req) ? { ok: false, status: 403, errors: [{ code: 10000, message: 'Authentication error' }], result: null } : cloudflare.request(req as never)) } };
  // Alone and first: it is still being replaced while the pages below load side by side.
  await import('../../src/renderer/src/ui/kit');
  const [{ AccountContext }, ...rest] = await Promise.all([import('../../src/renderer/src/lib/account'), import('../../src/renderer/src/pages/balancing-pool'), import('../../src/renderer/src/pages/balancing-balancer'), import('../../src/renderer/src/pages/balancing-monitor'), import('../../src/renderer/src/pages/waiting-room'), import('../../src/renderer/src/pages/custom-hostname'), import('../../src/renderer/src/pages/health-check'), import('../../src/renderer/src/pages/zaraz-google'), import('../../src/renderer/src/pages/zone-ddos'), import('../../src/renderer/src/pages/zone-managed'), import('../../src/renderer/src/pages/ssl-origin-pulls'), import('../../src/renderer/src/pages/ssl-client')]);
  pages = Object.assign({ Account: AccountContext.Provider }, ...rest);
}, 60_000);
afterAll(() => mock.close());
beforeEach(() => {
  vi.clearAllMocks();
  ui.ask.mockResolvedValue(true);
  ui.route = ['zones'];
  refused = () => false;
  client = new QueryClient({ defaultOptions: { queries: { retry: false, retryOnMount: false, staleTime: Infinity } } });
});

const text = (html: string) => html.replace(/<(svg|style)\b.*?<\/\1>/gs, '').replace(/<[^>]+>/g, ' ').replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/\s+/g, ' ');
const words = (node: ReactNode): string => (Array.isArray(node) ? node.map(words).join('') : isValidElement<Row>(node) ? words(node.props.children) : typeof node === 'string' || typeof node === 'number' ? String(node) : '');
function draw() {
  ui.drawn.length = 0;
  ui.state.used.clear();
  return text(renderToStaticMarkup(createElement(QueryClientProvider, { client }, createElement(pages.Account, { value: mock.db.accounts[0] }, createElement(pages[page[0]], page[1])))));
}
const soon = <T,>(check: () => T) => vi.waitFor(check, 10_000);
/** Draws again until nothing is on its way any more. */
async function show() {
  for (let round = 0; round < 8; round++) {
    const out = draw(), waiting = client.getQueryCache().getAll().filter((q) => q.state.status === 'pending' && typeof q.options.queryFn === 'function' && (q.options as { enabled?: boolean }).enabled !== false);
    if (!waiting.length) return out;
    await Promise.all(waiting.map((q) => client.fetchQuery({ queryKey: q.queryKey, queryFn: q.options.queryFn as QueryFunction }).catch(() => {})));
  }
  throw new Error('still asking');
}
async function open(name: string, props: Row = {}) {
  page = [name, { zone: mock.db.zones[0], ...props }];
  // A new one: what is still on its way for the page before must not change this page.
  ui.state.values = new Map();
  await show();
  mock.log.length = 0;
  return draw();
}
const named = (name: string) => ui.drawn.findLast(({ type, props }) => type === 'button' && ((props['aria-label'] as string) ?? words(props.children as ReactNode)).trim().startsWith(name))?.props as Row | undefined;
const press = async (name: string) => { await named(name)!.onClick({}); return show(); };
/** Enters a value into the field with this label. */
const fill = (label: string, value: string) => { const field = ui.drawn.findLast(({ props }) => typeof props?.label === 'string' && props.label.startsWith(label) && isValidElement(props.children))!; (field.props.children as { props: Row }).props.onChange({ target: { value } }); return show(); };
const submit = () => (ui.drawn.findLast(({ type }) => type === 'form')!.props as Row).onSubmit({ preventDefault() {}, stopPropagation() {} });
const OVERTAKEN = /changed elsewhere/;
/** Presses the main button of the open form, and waits until it is closed or says why not. */
async function save() {
  const asked = mock.log.length;
  submit();
  return soon(() => {
    if (mock.log.length === asked || client.isMutating()) throw new Error('still saving');
    const out = draw();
    if (ui.drawn.some(({ type, props }) => type === 'form' && props.onSubmit) && !OVERTAKEN.test(out)) throw new Error('still open');
    return out;
  });
}
const writes = () => mock.log.filter((r) => r.method !== 'GET' && r.path !== '/graphql').map((r) => ({ [r.method]: r.body }));

/** The mock makes its data for a product with the first question about it. */
const listOf = async (product: string, path = `zones/${mock.db.zones[0].id}/${product}`): Promise<Row[]> => { await fetch(`${mock.base}/${path}`, { headers: { authorization: `Bearer ${TOKEN}` } }); return mock.db.products.get(product); };
const balancing = (product: string) => listOf(`load_balancers/${product}`, `accounts/${mock.db.accounts[0].id}/load_balancers/${product}`);
/** What a colleague changes while a form is open. */
let item: Row;
const openPool = async (tab?: string) => { item = (await balancing('pools')).find((p) => p.name === 'europe')!; return open('PoolPage', { id: item.id, tab }); };
const openBalancer = async (name: string, tab: string) => { item = (await listOf('load_balancers')).find((b) => b.name === name)!; return open('BalancerPage', { id: item.id, tab }); };
const openMonitor = async () => { item = (await balancing('monitors')).find((m) => m.type === 'https' && m.header)!; return open('MonitorPage', { id: item.id }); };
const openRoom = async () => { item = (await listOf('waiting_rooms')).find((r) => r.name === 'ticket_sale')!; return open('RoomPage', { id: item.id, tab: 'settings' }); };
const openHostname = async () => { item = (await listOf('custom_hostnames')).find((h) => h.hostname === 'app.customer-one.example.net')!; return open('HostnamePage', { id: item.id }); };
const openHealth = async () => { item = (await listOf('healthchecks')).find((h) => h.name === 'Web server')!; return open('HealthPage', { id: item.id, tab: 'settings' }); };
const rulesOf = (phase: string): Row[] => mock.db.rules.get(`${mock.db.zones[0].id} ${phase}`).rules;
const MANAGED = 'efb7b8c949ac4650a09736fc376e9aee';
const openManaged = async () => { ui.route = ['zones', mock.db.zones[0].id, 'security', 'managed', MANAGED]; await open('ManagedRules'); item = rulesOf('http_request_firewall_managed').find((r) => r.action_parameters?.id === MANAGED)!; };

describe('a form that somebody else overtakes', () => {
  const FORMS: [string, () => Promise<unknown>, button: string, field: string, value: string, elsewhere: () => void][] = [
    ['a server of a pool', () => openPool(), 'Edit fra-1', 'Weight', '0.5', () => { item.origins = item.origins.map((o: Row) => (o.name === 'fra-2' ? { ...o, enabled: false } : o)); }],
    ['the limit of a pool', () => openPool('settings'), 'Change number', 'At least this many', '2', () => { item.minimum_origins = item.minimum_origins === 1 ? 2 : 1; }],
    ['the note of a load balancer', () => openBalancer('shop.example.com', 'settings'), 'Change', 'Note', 'New note', () => { item.description = 'By a colleague'; }],
    ['a rule of a load balancer', () => openBalancer('shop.example.com', 'rules'), 'Edit API to its own servers', 'Name', 'Renamed', () => { item.rules = item.rules.map((r: Row, i: number) => (i ? r : { ...r, disabled: !r.disabled })); }],
    ['the last pool of a load balancer', () => openBalancer('api.example.com', 'steering'), 'Change fallback', 'When all pools are down', '', () => { item.fallback_pool = mock.db.products.get('load_balancers/pools').find((p: Row) => p.name === 'maintenance').id; }],
    ['a monitor', openMonitor, 'Change', 'Path', '/other', () => { item.path = '/by-a-colleague'; }],
    ['the limits of a waiting room', openRoom, 'Change limits', 'Visitors at once', '1900', () => { item.total_active_users = 1500; }],
    ['the TLS version of a custom hostname', openHostname, 'Change version', 'Visitors need at least', '1.0', () => { item.ssl.settings = { ...item.ssl.settings, http2: item.ssl.settings.http2 === 'on' ? 'off' : 'on' }; }],
    ['the server of a custom hostname', openHostname, 'Change server', 'Hostname', 'eu.example.com', () => { item.custom_origin_server = `colleague-${Math.random()}.example.com`; }],
    ['a health check', openHealth, 'Change', 'Path', '/other', () => { item.http_config = { ...item.http_config, path: `/by-a-colleague-${Math.random()}` }; }],
    ['the protection against floods', () => open('DdosProtection'), 'Change', 'What happens to requests', 'block', () => { const { rules } = mock.db, key = `${mock.db.zones[0].id} ddos_l7`; rules.set(key, { id: 'ddos', kind: 'zone', phase: 'ddos_l7', version: '1', rules: [{ id: 'main', version: '1', action: 'execute', expression: 'true', enabled: true, action_parameters: { id: '4d21379b4f9f4bb088e0729962c8b3cf', overrides: { sensitivity_level: 'medium' } } }] }); }],
    ['the requests of a managed ruleset', openManaged, 'Change', 'Name', 'Renamed', () => { item.version = `${Number(item.version) + 1}`; item.expression = '(http.host eq "shop.example.com")'; }],
    ['the Google tag gateway', () => open('GoogleTag'), 'Set up', 'Google tag ID', 'G-ABC1234567', () => { mock.db.zoneExtras.google = { enabled: true, endpoint: '/stats', measurementId: 'G-COLLEAGUE1' }; }],
  ];
  // What a colleague did in one test must not be there in the next one.
  beforeEach(() => { mock.db.products.clear(); if (mock.db.zoneExtras) mock.db.zoneExtras = undefined; mock.db.rules?.delete(`${mock.db.zones[0].id} ddos_l7`); });

  it.each(FORMS)('does not overwrite the other change of %s, however often it is saved', async (_name, start, button, field, value, elsewhere) => {
    await start();
    ui.ok.mockClear();
    await press(button);
    await fill(field, value || item.default_pools?.[0]);
    elsewhere();
    for (let n = 0; n < 3; n++) {
      expect(await save()).toMatch(OVERTAKEN);
      // The page has the new state by now, but the form still has the old values.
      await client.refetchQueries();
      await show();
    }
    expect(writes()).toEqual([]);
    expect(ui.ok).not.toHaveBeenCalled();
  });
  it.each([
    ['a server', () => openPool(), 'Remove fra-1', () => { item.origins = item.origins.map((o: Row) => (o.name === 'fra-2' ? { ...o, enabled: false } : o)); }],
    ['a rule', () => openBalancer('shop.example.com', 'rules'), 'Delete API to its own servers', () => { item.rules = item.rules.map((r: Row, i: number) => (i ? r : { ...r, disabled: !r.disabled })); }],
  ] as [string, () => Promise<unknown>, string, () => void][])('does not remove %s from a list that changed while the question was open', async (_name, start, button, elsewhere) => {
    await start();
    ui.ask.mockImplementationOnce(async () => { elsewhere(); await client.refetchQueries(); draw(); return true; });
    await press(button);
    await soon(() => expect(ui.error).toHaveBeenCalledWith(expect.stringMatching(OVERTAKEN)));
    expect(writes()).toEqual([]);
  });
  it('is not stopped by what Cloudflare changes itself in a certificate', async () => {
    await openHostname();
    await press('Change version');
    await fill('Visitors need at least', '1.0');
    item.ssl = { ...item.ssl, status: 'pending_deployment', validation_records: [{ txt_name: '_acme-challenge.app.customer-one.example.net', txt_value: 'made-up' }] };
    await save();
    expect(writes()).toEqual([{ PATCH: { ssl: expect.objectContaining({ settings: { http2: 'on', min_tls_version: '1.0' } }) } }]);
  });
  it.each(FORMS.map((f) => f.slice(0, 5) as [string, () => Promise<unknown>, string, string, string]))('saves %s once if nobody else changed it', async (_name, start, button, field, value) => {
    await start();
    ui.ok.mockClear();
    await press(button);
    await fill(field, value || item.default_pools?.[0]);
    await save();
    expect(writes()).toHaveLength(1);
    await soon(() => expect(ui.ok).toHaveBeenCalledOnce());
  });
});

describe('protection that is not complete', () => {
  it('lists hostnames whose certificate for the server is still on its way', async () => {
    mock.db.zoneExtras = undefined;
    expect(await open('OriginPulls')).toMatch(/new\.example\.com Acme Test Lab Internal CA On its way/);
    expect(named('Delete the certificate of')!.disabled).toBe(true);
  });
  it('is not called blocked, and the button for the missing rule stays', async () => {
    const custom = `${mock.db.zones[0].id} http_request_firewall_custom`, rules = rulesOf('http_request_firewall_custom'), rule = (expression: string): Row => ({ id: 'mtls', version: '1', action: 'block', enabled: true, expression }), missing = 'not cf.tls_client_auth.cert_verified';
    mock.db.rules.get(custom).rules = [rule(`(http.request.uri.path contains "/admin" and ${missing})`)];
    expect(await open('CertificateHosts')).toMatch(/api\.example\.com Depends on the request .*devices\.example\.com Depends on the request .*Block everybody else/);
    client.clear();
    mock.db.rules.get(custom).rules = [rule(missing)];
    expect(await open('CertificateHosts')).toMatch(/api\.example\.com Blocked .*apart from addresses that an IP access rule allows/);
    expect(named('Block everybody else')).toBeUndefined();
    client.clear();
    mock.db.rules.get(custom).rules = [{ ...rule('ip.src in {192.0.2.1}'), action: 'skip', action_parameters: { ruleset: 'current' } }, rule(missing)];
    expect(await open('CertificateHosts')).toMatch(/api\.example\.com Not always blocked .*A rule above the one that blocks can let requests past it/);
    mock.db.rules.get(custom).rules = rules;
  });
  it('is not said to be missing while the list of monitors cannot be read', async () => {
    await openPool('settings');
    refused = (req) => /\/monitors$/.test(req.path);
    client.removeQueries({ predicate: (q) => JSON.stringify(q.queryKey).includes('monitors') });
    const out = await press('Change monitor');
    expect(out).toContain('Could not load the choices');
    expect(out).not.toContain('There is no monitor yet');
  });
  it('is not said to be missing if a pool has a group of monitors', async () => {
    await openPool();
    Object.assign(item, { monitor: null, monitor_group: 'group' });
    client.clear();
    expect(await open('PoolPage', { id: item.id, tab: 'settings' })).toMatch(/A group of monitors\. It can only be changed in Cloudflare/);
    expect(named('Change monitor')).toBeUndefined();
    mock.db.products.clear();
  });
  it('is asked about if the app could not look for a DNS record with the same name', async () => {
    await balancing('pools');
    await open('AddBalancer');
    await press('Add load balancer');
    await fill('Hostname', 'new.example.com');
    (ui.drawn.findLast(({ props }) => typeof props?.onChange === 'function' && Array.isArray(props.value) && 'stateOf' in props)!.props.onChange as (ids: string[]) => void)([mock.db.products.get('load_balancers/pools')[0].id]);
    await show();
    refused = (req) => /\/dns_records$/.test(req.path);
    ui.ask.mockResolvedValue(false);
    submit();
    await soon(() => expect(ui.ask).toHaveBeenCalled());
    expect(JSON.stringify(ui.ask.mock.calls.map(([q]) => q.body))).toContain('could not look into your DNS');
    expect(writes()).toEqual([]);
  });
});
