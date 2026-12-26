import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { QueryClient, QueryClientProvider, type QueryFunction } from '@tanstack/react-query';
import { createElement, Fragment, isValidElement, type FunctionComponent, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { CloudflareClient } from '../../src/main/client';
import type { Row } from '../../src/renderer/src/lib/resource';
import { startMock, TOKEN } from '../mock/server.mjs';
import { ACCOUNT_TOKENS } from '../mock/tokens.mjs';

/** Draws forms for AI, lists, tunnels and sign-ins without a window, fills them in and saves them, with answers from the mock server. */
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
  /** Nothing is kept from one drawing to the next, so it is kept here by the place in the code that uses it. A window that opens in the middle of a page moves nothing. */
  const state = { values: new Map<string, unknown>(), used: new Map<string, number>() };
  const keep = <T,>(first: () => T): string => {
    const site = new Error().stack!.split('react-dom')[0], n = state.used.get(site) ?? 0, at = `${site} ${n}`;
    state.used.set(site, n + 1);
    if (!state.values.has(at)) state.values.set(at, first());
    return at;
  };
  return { ask: vi.fn(), go: vi.fn(), ok: vi.fn(), error: vi.fn(), saveText: vi.fn(), guards: [] as (() => boolean)[], drawn, watch, state, keep };
});
vi.mock('../../src/renderer/src/lib/route', () => ({ useRoute: () => ['ai-gateway'], go: ui.go }));
vi.mock('../../src/renderer/src/lib/leave', async (original) => ({ ...(await original<object>()), useLeaveGuard: (unsaved: () => boolean) => { ui.guards.push(unsaved); return { current: false }; } }));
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
let pages: Record<'GatewayPage' | 'AiSearchPage' | 'PreviewSignIn' | 'ListPage' | 'Tunnels' | 'Mesh' | 'AccountTokenPage' | 'Spending' | 'Account', FunctionComponent<Row>>;
let page: [name: Exclude<keyof typeof pages, 'Account'>, props: Row];

beforeAll(async () => {
  mock = await startMock();
  const cloudflare = new CloudflareClient(() => TOKEN, mock.base);
  (globalThis as Row).window = { slopflare: { onUpload: () => () => {}, saveText: ui.saveText, request: async (req: Row) => (refused(req) ? { ok: false, status: 403, errors: [{ code: 10000, message: 'Authentication error' }], result: null } : cloudflare.request(req as never)) } };
  // Alone and first: it is still being replaced while the pages below load side by side.
  await import('../../src/renderer/src/ui/kit');
  const [{ AccountContext }, ...rest] = await Promise.all([import('../../src/renderer/src/lib/account'), import('../../src/renderer/src/pages/gateway'), import('../../src/renderer/src/pages/ai-search'), import('../../src/renderer/src/pages/sign-in'), import('../../src/renderer/src/pages/list-page'), import('../../src/renderer/src/pages/tunnels'), import('../../src/renderer/src/pages/mesh'), import('../../src/renderer/src/pages/token-page'), import('../../src/renderer/src/pages/spending')]);
  pages = Object.assign({ Account: AccountContext.Provider }, ...rest);
});
afterAll(() => mock.close());
beforeEach(() => {
  vi.clearAllMocks();
  ui.ask.mockResolvedValue(true);
  refused = () => false;
  client = new QueryClient({ defaultOptions: { queries: { retry: false, retryOnMount: false, staleTime: Infinity } } });
});

const text = (html: string) => html.replace(/<(svg|style)\b.*?<\/\1>/gs, '').replace(/<[^>]+>/g, ' ').replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/\s+/g, ' ');
const words = (node: ReactNode): string => (Array.isArray(node) ? node.map(words).join('') : isValidElement<Row>(node) ? words(node.props.children) : typeof node === 'string' || typeof node === 'number' ? String(node) : '');
function draw() {
  ui.drawn.length = ui.guards.length = 0;
  ui.state.used.clear();
  return text(renderToStaticMarkup(createElement(QueryClientProvider, { client }, createElement(pages.Account, { value: mock.db.accounts[0] }, createElement(pages[page[0]], page[1])))));
}
/** Drawing thousands of rows takes its time while other tests run. */
const soon = <T,>(check: () => T) => vi.waitFor(check, 10_000);
/** Draws again until nothing is on its way any more. */
async function show() {
  for (let round = 0; round < 8; round++) {
    const out = draw(), waiting = client.getQueryCache().getAll().filter((q) => q.state.status === 'pending' && (q.options as { enabled?: boolean }).enabled !== false);
    if (!waiting.length) return out;
    await Promise.all(waiting.map((q) => client.fetchQuery({ queryKey: q.queryKey, queryFn: q.options.queryFn as QueryFunction }).catch(() => {})));
  }
  throw new Error('still asking');
}
async function open(...where: typeof page) {
  page = where;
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
const OVERTAKEN = /changed (or deleted )?elsewhere|Somebody changed/;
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
const HOME = 'home-server', LIST = 'office_addresses', instance = () => mock.db.aiSearch.of.default.find((i: Row) => i.id === 'help-pages'), tunnel = (): Row => mock.db.tunnels[0];
const listOf = (name: string) => mock.db.products.get('rules/lists').find((l: Row) => l.name === name) as Row;
const entries = (name: string): Row[] => mock.db.listEntries.get(listOf(name).id);
/** The mock makes its data for a product with the first question about it. */
const prepare = (path: string) => fetch(`${mock.base}/accounts/${mock.db.accounts[0].id}/${path}`, { headers: { authorization: `Bearer ${TOKEN}` } });
const openHostnames = async () => { await prepare('cfd_tunnel'); return open('Tunnels', { id: tunnel().id, tab: 'hostnames' }); };
const openList = async (name: string) => { await prepare('rules/lists'); return open('ListPage', { id: listOf(name).id }); };

describe('a form that somebody else overtakes', () => {
  const FORMS: [string, () => Promise<unknown>, button: string, field: string, value: string, elsewhere: () => void][] = [
    ['a setting of a gateway', () => open('GatewayPage', { id: 'support-assistant', tab: 'settings' }), 'Change: Try again after an error', 'Attempts', '4', () => { mock.db.products.get('ai-gateway/gateways')[0].retry_max_attempts = 5; }],
    ['a setting of AI Search', () => open('AiSearchPage', { id: 'default', tab: 'help-pages', sub: 'settings' }), 'Change: Results', 'At most', '7', () => { instance().max_num_results = 33; }],
    ['the limit of a public address', async () => { instance().public_endpoint_params = { enabled: true, rate_limit: { requests: 120, period_ms: 60_000, technique: 'fixed' } }; return open('AiSearchPage', { id: 'default', tab: 'help-pages', sub: 'public' }); }, 'Change the limit', 'Requests', '77', () => { instance().public_endpoint_params.rate_limit.requests = 500; }],
    ['who can open the previews of a project', async () => {
      await open('PreviewSignIn', { project: 'shop', host: 'shop.example.net' });

      if (!named('Change who can open it: All previews')) { await press('Require sign-in'); await fill('People who may open it', 'ana@example.com'); await save(); client.clear(); }
      return open('PreviewSignIn', { project: 'shop', host: 'shop.example.net' });
    }, 'Change who can open it: All previews', 'People who may open it', 'ana@example.com\nmei@example.com', () => { const app = mock.db.accessApps.apps.find((a: Row) => a.name === 'Previews of shop'); app.policies[0].include = [{ email: { email: 'omar@example.com' } }]; }],
    ['an entry of a list', () => openList(LIST), 'Edit 203.0.113.0/28', 'Comment', 'Renamed', () => { entries(LIST)[0].comment = 'Changed by somebody else'; }],
    ['the name of a tunnel', () => open('Tunnels', {}), `Rename ${HOME}`, 'Name', 'renamed', () => { tunnel().name = `${HOME}-2`; }],
    ['what a tunnel answers to everything else', openHostnames, 'Edit everything else', 'Status code', '503', () => { mock.db.network.configs[tunnel().id].ingress.at(-1).service = 'http_status:410'; }],
    ['the name of a Mesh node', () => open('Mesh', {}), 'Rename office-server', 'Name', 'renamed', () => { mock.db.mesh.nodes[0].name = 'office-server-2'; }],
  ];
  it.each(FORMS)('does not overwrite the other change of %s, however often it is saved', async (_name, start, button, field, value, elsewhere) => {
    await start();
    ui.ok.mockClear();
    await press(button);
    await fill(field, value);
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
  it.each(FORMS.map((f) => f.slice(0, 5) as [string, () => Promise<unknown>, string, string, string]))('saves %s once if nobody else changed it', async (_name, start, button, field, value) => {
    await start();
    ui.ok.mockClear();
    await press(button);
    await fill(field, value);
    await save();
    expect(writes()).toHaveLength(1);
    await soon(() => expect(ui.ok).toHaveBeenCalledOnce());
  });
  it('does not save what was chosen for unsafe content over the choice of somebody else', async () => {
    await open('GatewayPage', { id: 'support-assistant', tab: 'firewall' });
    const choose = (label: string, value: string) => { (ui.drawn.findLast(({ type, props }) => type === 'select' && props['aria-label'] === label)!.props as Row).onChange({ target: { value } }); return show(); };
    await choose('Prompts: all topics', 'BLOCK');
    const other = { prompt: { S1: 'FLAG' }, response: {} };
    mock.db.products.get('ai-gateway/gateways')[0].guardrails = other;
    // The first try notices it at Cloudflare. After that, the page has the new state and knows it by itself.
    await named('Save')!.onClick({});
    await soon(() => expect(client.isMutating()).toBe(0));
    await client.refetchQueries();
    expect(await show()).toContain('This was changed elsewhere while you were choosing. Discard your choices');
    expect(named('Save')!.disabled).toBe(true);
    expect(writes()).toEqual([]);
    expect(await press('Discard')).not.toContain('changed elsewhere');
  });
});

describe('a long list', () => {
  const MANY = 'allowed_monitoring_and_uptime_services', address = (i: number) => `198.18.${i >> 8}.${i & 255}`;
  const many = async (text: string, how: 'add' | 'replace') => {
    await press('Add many');
    (ui.drawn.findLast(({ props }) => props?.label === 'What to do')!.props.onChange as unknown as (v: string) => void)(how);
    await fill('Entries', text);
  };
  /** More entries than the page loads. */
  const fillList = async () => { await openList(MANY); mock.db.listEntries.set(listOf(MANY).id, Array.from({ length: 8000 }, (_, i) => ({ id: `e${i}`, ip: address(i), comment: i ? '' : 'Head office' }))); client.clear(); return open('ListPage', { id: listOf(MANY).id }); };
  it('is exported to the last entry', async () => {
    expect(await fillList()).toContain('Only the first 5,000 were loaded');
    ui.saveText.mockResolvedValue({ ok: true, path: 'list.csv' });
    await named('Export CSV')!.onClick({});
    expect(ui.saveText.mock.lastCall![0].trim().split('\r\n')).toHaveLength(8000);
    expect(ui.ok).toHaveBeenCalledWith('8,000 entries saved to list.csv');
  });
  it('is replaced only after the question says how many entries are lost', async () => {
    await fillList();
    await many(`${address(0)}\n${address(7999)},Backup`, 'replace');
    // What the page has loaded is not all.
    expect(draw()).toContain('2 addresses, at least 1 of them is in the list already');
    ui.ask.mockResolvedValueOnce(false);
    submit();
    await soon(() => expect(ui.ask).toHaveBeenCalledOnce());
    expect(ui.ask.mock.lastCall![0]).toMatchObject({ body: expect.stringMatching(/only the 2 entries from your text\. 7,998 others are deleted\. 1 entry gets other values/), typeToConfirm: MANY });
    expect(writes()).toEqual([]);
    submit();
    await soon(() => expect(writes()).toEqual([{ PUT: [{ ip: address(0), comment: 'Head office' }, { ip: address(7999), comment: 'Backup' }] }]));
    await soon(() => expect(client.isMutating()).toBe(0));
    expect(ui.ok).toHaveBeenCalledWith('The list was replaced');
    expect(entries(MANY)).toHaveLength(2);
  });
  it('is not touched while nobody knows what is in it', async () => {
    await fillList();
    await many(address(1), 'replace');
    refused = (req) => /\/items$/.test(req.path);
    submit();
    await soon(() => expect(draw()).toContain('Nothing was sent, because the list could not be read.'));
    expect(ui.ask).not.toHaveBeenCalled();
    expect(writes()).toEqual([]);
  });
});

describe('a list of hostnames', () => {
  it('gets a name with other letters in the form that is compared with requests', async () => {
    await prepare('rules/lists');
    const list = mock.db.products.get('rules/lists').find((l: Row) => l.kind === 'hostname');
    await open('ListPage', { id: list.id });
    await press('Add hostname');
    await fill('Hostname', 'b\u00fccher.example.com');
    await save();
    expect(writes()).toEqual([{ POST: [expect.objectContaining({ hostname: { url_hostname: 'xn--bcher-kva.example.com' } })] }]);
    await soon(() => expect(client.isMutating()).toBe(0));
  });
});

describe('one page after a click', () => {
  it('is not left while the only answer with a new secret is on its way', async () => {
    await open('AccountTokenPage', { id: ACCOUNT_TOKENS[0].id });
    const guarded = () => { draw(); return ui.guards.some((unsaved) => unsaved()); };
    expect(guarded()).toBe(false);
    await named('New secret')!.onClick({});
    expect(client.isMutating()).toBe(1);
    expect(guarded()).toBe(true);
    // Then its window guards it, until somebody has copied it.
    await soon(() => { expect(client.isMutating()).toBe(0); expect(draw()).toContain('The secret of'); });
    expect(guarded()).toBe(true);
  });
  it('forgets the test of a key that was replaced', async () => {
    expect(await open('GatewayPage', { id: 'support-assistant', tab: 'keys' })).not.toContain('Works');
    const [label] = ui.drawn.flatMap(({ props }) => (String(props?.['aria-label']).startsWith('Replace the key') ? [String(props['aria-label'])] : []));
    await named(label.replace('Replace', 'Test'))!.onClick({});
    await soon(() => { expect(client.isMutating()).toBe(0); expect(draw()).toMatch(/Works|Refused/); });
    await press(label);
    await fill('Key', 'sk-made-up-0123456789abcdef');
    await save();
    expect(await show()).not.toMatch(/Works|Refused/);
  });
  it('offers a pin for every row that has a name', async () => {
    await open('Spending', {});
    for (const { name } of mock.db.moving.policies) expect(named(`Pin ${name} to`), name).toBeDefined();
    expect(named('Pin More than in a normal month to')).toBeDefined();
    await openHostnames();
    for (const name of ['photos.example.com', 'nas.example.com ^/api']) expect(named(`Pin ${name} to`), name).toBeDefined();
  });
});
