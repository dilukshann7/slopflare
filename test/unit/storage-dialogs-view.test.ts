import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createElement, Fragment, isValidElement, type FunctionComponent, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { CloudflareClient } from '../../src/main/client';
import type { Row } from '../../src/renderer/src/lib/resource';
import { CRAWLS } from '../mock/parts/browser.mjs';
import { startMock, TOKEN } from '../mock/server.mjs';

/** Draws forms for files, media, databases and MCP without a window, fills them in and saves them, with answers from the mock server. */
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
  return { route: ['home'] as string[], ask: vi.fn(), go: vi.fn(), ok: vi.fn(), error: vi.fn(), saveText: vi.fn(), drawn, watch, state, keep };
});
vi.mock('../../src/renderer/src/lib/route', () => ({ useRoute: () => ui.route, go: ui.go }));
vi.mock('../../src/renderer/src/lib/leave', async (original) => ({ ...(await original<object>()), useLeaveGuard: () => ({ current: false }) }));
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
  useSyncExternalStore: (_watch: unknown, now: () => unknown, first = now) => first(),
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
/** Answers that Cloudflare gives instead of the mock while a test runs. */
let instead: (req: Row) => unknown;
let pages: Record<'Section' | 'D1' | 'Agents' | 'DataCatalog' | 'CrawlPage' | 'Events' | 'Account', FunctionComponent<Row>>;
let page: [name: Exclude<keyof typeof pages, 'Account'>, props: Row];

beforeAll(async () => {
  mock = await startMock();
  const cloudflare = new CloudflareClient(() => TOKEN, mock.base);
  (globalThis as Row).window = { slopflare: { onUpload: () => () => {}, onDownload: () => () => {}, data: { onMove: () => () => {} }, saveText: ui.saveText, request: async (req: Row) => { const result = instead(req); return result === undefined ? cloudflare.request(req as never) : { ok: true, status: 200, errors: [], ...(result as object) }; } } };
  // Alone and first: it is still being replaced while the pages below load side by side.
  await import('../../src/renderer/src/ui/kit');
  const [{ AccountContext }, ...rest] = await Promise.all([import('../../src/renderer/src/lib/account'), import('../../src/renderer/src/pages/section'), import('../../src/renderer/src/pages/d1'), import('../../src/renderer/src/pages/agents'), import('../../src/renderer/src/pages/r2-catalog'), import('../../src/renderer/src/pages/browser-run-crawl'), import('../../src/renderer/src/pages/r2-settings')]);
  pages = Object.assign({ Account: AccountContext.Provider }, ...rest);
});
afterAll(() => mock.close());
beforeEach(() => {
  vi.clearAllMocks();
  ui.ask.mockResolvedValue(true);
  instead = () => undefined;
  ui.route = ['home'];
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
  for (let round = 0; round < 10; round++) {
    const out = draw(), waiting = client.getQueryCache().getAll().filter((q) => q.state.status === 'pending' && q.options.queryFn && (q.options as { enabled?: boolean }).enabled !== false);
    if (!waiting.length) return out;
    await Promise.all(waiting.map((q) => q.fetch().catch(() => {})));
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
const section = (page: string, tab: string, child?: string, sub?: string) => open('Section', { page, tab, child, sub });
const buttons = (fits: (name: string) => boolean) => ui.drawn.findLast(({ type, props }) => type === 'button' && fits(((props['aria-label'] as string) ?? words(props.children as ReactNode)).trim()))?.props as Row | undefined;
const named = (name: string) => buttons((n) => n === name) ?? buttons((n) => n.startsWith(name));
const press = async (name: string) => { await named(name)!.onClick({ stopPropagation() {} }); return show(); };
/** Enters a value into the field with this label. */
const fill = (label: string, value: string) => { const field = ui.drawn.findLast(({ props }) => typeof props?.label === 'string' && props.label.startsWith(label) && isValidElement(props.children))!; (field.props.children as { props: Row }).props.onChange({ target: { value } }); return show(); };
/** Changes a control that has its label itself, such as a switch. */
const turn = async (label: string, value: unknown) => { await (ui.drawn.findLast(({ props }) => (props?.label ?? props?.['aria-label']) === label && typeof props.onChange === 'function')!.props as Row).onChange(value); return show(); };
const submit = () => (ui.drawn.findLast(({ type }) => type === 'form')!.props as Row).onSubmit({ preventDefault() {}, stopPropagation() {} });
const OVERTAKEN = /changed elsewhere after you opened/;
const quiet = () => soon(() => { if (client.isMutating()) throw new Error('still saving'); });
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
const writes = () => mock.log.filter((r) => r.method !== 'GET' && r.path !== '/graphql' && !/\/raw$/.test(r.path)).map((r) => ({ [r.method]: r.body }));
/** The mock makes its data for a product with the first question about it. */
const prepare = (path: string) => fetch(`${mock.base}/accounts/${mock.db.accounts[0].id}/${path}`, { headers: { authorization: `Bearer ${TOKEN}` } });

const media = () => mock.db.media as Row, mcp = () => mock.db.mcp as Row, uid = (list: string, n = 0) => media()[list][n].uid ?? media()[list][n].id;
const hyperdrive = () => mock.db.products.get('hyperdrive/configs')[0] as Row, portal = () => mcp().portals.find((p: Row) => p.id === 'engineering') as Row, server = (id: string) => mcp().servers.find((s: Row) => s.id === id) as Row;
const openMedia = async (page: string, tab: string, list: string) => { await prepare('stream'); return section(page, tab, uid(list), 'settings'); };
const openHyperdrive = async () => { await prepare('hyperdrive/configs'); return section('hyperdrive', 'hyperdrive', hyperdrive().id, 'settings'); };
const openMcp = async (...at: [string, string, string]) => { await prepare('access/ai-controls/mcp/servers'); return section('mcp', ...at); };

describe('a form that somebody else overtakes', () => {
  type Form = [string, () => Promise<unknown>, button: string, field: string, value: string, elsewhere: () => void];
  const FORMS: Form[] = [
    ['the name of a live input', () => openMedia('stream', 'live', 'inputs'), 'Rename', 'Name', 'Renamed', () => { media().inputs[0].recording.requireSignedURLs = !media().inputs[0].recording.requireSignedURLs; }],
    ['the name of a video', () => openMedia('stream', 'videos', 'videos'), 'Change name', 'Name', 'Renamed', () => { media().videos[0].meta.season = 'Two'; }],
    ['the websites of a video', () => openMedia('stream', 'videos', 'videos'), 'Change access', 'Websites', 'example.org', () => { media().videos[0].allowedOrigins = ['example.net']; }],
    ['the page of a video', () => openMedia('stream', 'videos', 'videos'), 'Change page', 'Title', 'Renamed', () => { media().videos[0].publicDetails = { title: 'By somebody else' }; }],
    ['the address for messages about videos', async () => { await prepare('stream'); return section('stream', 'settings'); }, 'Change address', 'Address of your server', 'https://hooks.example.com/new', () => { media().hook.notificationUrl = 'https://hooks.example.net/other'; }],
    ['the details of a picture', () => openMedia('images', 'images', 'pictures'), 'Change details', 'Value 1', 'Changed', () => { media().pictures[0].meta.licence = 'only for us'; }],
    ['the creator of a picture', () => openMedia('images', 'images', 'pictures'), 'Change details', 'Creator', 'ana', () => { media().pictures[0].creator = 'mei'; }],
    ['who may have pictures transformed', async () => { await prepare('stream'); return section('images', 'transformations'); }, 'Change transformations of example.com', 'Websites', 'example.org', () => { for (const t of Object.values(media().transforms as Row[])) if (t.transformations === 'on') t.allowed_origins += ',new.example.net'; }],
    ['the webhook of an app', async () => { await prepare('realtime/kit/apps'); return section('realtime', 'kit', mock.db.products.get('realtime/kit/apps')[0].id, 'settings'); }, 'Change Attendance', 'Address of your server', 'https://school.example.com/new', () => { media().hooks[0].url = 'https://school.example.com/other'; }],
    ['the limit of a connection', openHyperdrive, 'Change limit', 'Connections', '33', () => { hyperdrive().origin_connection_limit = 44; }],
    ['the name of a connection', openHyperdrive, 'Rename', 'Name', 'renamed', () => { hyperdrive().name = 'other-name'; }],
    ['the database of a connection', openHyperdrive, 'Change', 'User', 'ana', () => { hyperdrive().origin = { ...hyperdrive().origin, database: 'other' }; }],
    ['the name of a portal', () => openMcp('portals', 'engineering', 'settings'), 'Change', 'Name', 'Renamed', () => { portal().servers = portal().servers.slice(0, 1); }],
    ['the name of an MCP server', () => openMcp('servers', 'docs', 'settings'), 'Change', 'Name', 'Renamed', () => { server('docs').updated_tools = [{ name: 'read_page', enabled: false }]; }],
    ['the client secret of an MCP server', () => openMcp('servers', 'design', 'settings'), 'Replace', 'New client secret', 'made-up', () => { server('design').auth_config_summary.config.token_endpoint = 'https://design.example.org/other'; }],
    ['the maintenance of a catalog', () => open('DataCatalog', { target: { name: 'media', jurisdiction: 'default' } }), 'Change maintenance', 'Size of the combined files', '512', () => { mock.db.catalogs.all.get('media').maintenance_config.compaction.target_size_mb = '64'; }],
  ];
  const put = (field: string, value: string) => (ui.drawn.some(({ props }) => props?.['aria-label'] === field) ? turn(field, { target: { value } }) : fill(field, value));
  it.each(FORMS)('does not overwrite the other change of %s, however often it is saved', async (_name, start, button, field, value, elsewhere) => {
    await start();
    ui.ok.mockClear();
    await press(button);
    await put(field, value);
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
    await put(field, value);
    await save();
    expect(writes().filter((w) => Object.values(w)[0])).toHaveLength(1);
    await soon(() => expect(ui.ok).toHaveBeenCalled());
  });
});

describe('a draft on a page of MCP', () => {
  beforeEach(async () => { mock.db.mcp = undefined; await prepare('access/ai-controls/mcp/servers'); });
  const offered = (name: string) => (ui.drawn.findLast(({ props }) => props?.label === `Offer ${name}` && typeof props.onChange === 'function')!.props as Row).checked as boolean;
  const tracker = () => portal().servers.find((l: Row) => l.server_id === 'tracker') as Row;
  const saveDraft = async (name: string) => { await named(name)!.onClick({}); await quiet(); await client.refetchQueries(); return show(); };
  it('does not offer a tool again that somebody else switched off in the portal', async () => {
    await openMcp('portals', 'engineering', 'servers');
    await press('Issue tracker');
    await turn('Offer search_issues', false);
    tracker().updated_tools = [...(tracker().updated_tools ?? []), { name: 'create_issue', enabled: false }];
    await client.refetchQueries();
    await show();
    for (let n = 0; n < 2; n++) expect(await saveDraft('Save portal')).toMatch(/This portal was changed elsewhere after you opened it, so nothing was saved\. Discard your changes to see it as it is now\./);
    expect(writes()).toEqual([]);
    // Now the new state is there, and a change is made from it.
    expect(await press('Discard')).not.toContain('Nothing is saved yet');
    expect([offered('search_issues'), offered('create_issue')]).toEqual([true, false]);
    expect(await turn('Offer search_issues', false)).not.toMatch(OVERTAKEN);
    expect(await saveDraft('Save portal')).not.toContain('Nothing is saved yet');
    expect(ui.ok).toHaveBeenCalledWith('Portal saved');
    expect(tracker().updated_tools).toEqual(expect.arrayContaining([{ name: 'create_issue', enabled: false }, { name: 'search_issues', enabled: false }]));
  });
  it('is gone after it was saved, also if Cloudflare cannot be asked afterwards', async () => {
    await openMcp('portals', 'engineering', 'servers');
    await press('Issue tracker');
    await turn('Offer search_issues', false);
    let looks = 0;
    instead = (req) => (req.method !== 'PUT' && /\/mcp\/portals\/engineering$/.test(req.path) && writes().length && !looks++ ? { ok: false, status: 0, errors: [{ message: 'No connection to Cloudflare' }], result: null } : undefined);
    expect(await saveDraft('Save portal')).not.toContain('Nothing is saved yet');
    expect(ui.error).toHaveBeenCalledWith('The portal is saved, but its tools could not be checked. Look at them once more.');
    expect(tracker().updated_tools).toEqual(expect.arrayContaining([{ name: 'search_issues', enabled: false }]));
  });
  it('does not bring back a name of a tool that somebody else has taken out', async () => {
    tracker().updated_tools = [{ name: 'search_issues', alias: 'find_issues', enabled: true }];
    await openMcp('portals', 'engineering', 'servers');
    await press('Issue tracker');
    await press('Change name and text of find_issues');
    await fill('What it does', 'Finds issues');
    tracker().updated_tools = [];
    await client.refetchQueries();
    await show();
    submit();
    expect(await show()).toMatch(/This tool was changed elsewhere after you opened it\. Close this window and open it again\./);
  });
  it('sends only the prompts of a server if no tool was changed', async () => {
    server('docs').updated_tools = [];
    await openMcp('servers', 'docs', 'tools');
    await turn('Kind', 'prompts');
    await turn('Offer summarize_page', false);
    server('docs').updated_tools = [{ name: 'read_page', enabled: false }];
    await client.refetchQueries();
    await show();
    for (let n = 0; n < 2; n++) expect(await saveDraft('Save tools')).toMatch(OVERTAKEN);
    expect(writes()).toEqual([]);
    await press('Discard');
    await turn('Offer summarize_page', false);
    await saveDraft('Save tools');
    expect(writes()).toEqual([{ PUT: expect.not.objectContaining({ updated_tools: expect.anything() }) }]);
    expect(server('docs').updated_tools).toEqual([{ name: 'read_page', enabled: false }]);
  });
  it('is gone as soon as everything is as it was', async () => {
    await openMcp('portals', 'support', 'servers');
    expect(await turn('Offer search', false)).toContain('Nothing is saved yet');
    expect(await turn('Offer search', true)).not.toContain('Nothing is saved yet');
  });
  it('counts one thing as one', async () => {
    server('docs').updated_tools = [{ name: 'read_page', enabled: false }];
    server('docs').updated_prompts = [];
    expect(await openMcp('servers', 'docs', 'overview')).toMatch(/1 more is off everywhere/);
    Object.assign(server('docs'), { tools: server('docs').tools.slice(0, 1), updated_tools: [] });
    client.clear();
    expect(await openMcp('servers', 'docs', 'overview')).toContain('And 1 prompt ');
    expect(await openMcp('servers', 'docs', 'tools')).toContain('1 of 1 tool, 1 of 1 prompt');
  });
  it('promises to delete the DNS record of a portal only if its domain is here', async () => {
    ui.ask.mockResolvedValue(false);
    const asked = async () => { await openMcp('portals', 'engineering', 'settings'); await press('Delete portal'); return words(ui.ask.mock.lastCall![0].body); };
    expect(await asked()).toMatch(/and its DNS record are deleted too/);
    portal().hostname = 'mcp.somewhere.example';
    client.clear();
    expect(await asked()).toMatch(/is deleted too\..*delete the DNS record of this address yourself/);
  });
});

describe('a video that was made private elsewhere', () => {
  beforeEach(() => { Object.assign(media().videos[0], { requireSignedURLs: false, allowedOrigins: [] }); });
  const hide = async () => { media().videos[0].requireSignedURLs = true; await client.refetchQueries(); return show(); };
  it('is not made public by somebody who only enters a website', async () => {
    await openMedia('stream', 'videos', 'videos');
    await press('Change access');
    await fill('Websites', 'example.org');
    await hide();
    await save();
    expect(ui.ask).not.toHaveBeenCalled();
    expect(writes()).toEqual([{ POST: { allowedOrigins: ['example.org'] } }]);
    expect(media().videos[0].requireSignedURLs).toBe(true);
  });
  it('gives a private part', async () => {
    const id = uid('videos');
    await openMedia('stream', 'videos', 'videos');
    await press('Cut out');
    media().videos[0].requireSignedURLs = true;
    submit();
    await soon(() => expect(writes()).toEqual([{ POST: expect.objectContaining({ clippedFromVideoUID: id, requireSignedURLs: true }) }]));
    await quiet();
  });
});

describe('D1', () => {
  const id = () => mock.db.databases[0].uuid as string, sql = (text: string) => fetch(`${mock.base}/accounts/${mock.db.accounts[0].id}/d1/database/${id()}/raw`, { method: 'POST', headers: { authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json' }, body: JSON.stringify({ sql: text }) });
  const head = () => ui.drawn.filter(({ type, props }) => type === 'button' && /^Sort by /.test(String(props.title))).map(({ props }) => String(props.title).slice(8));
  it('shows rows below the columns that they have, also after a column is gone or new', async () => {
    ui.route = ['d1', id()];
    expect(await open('D1', { databaseId: id() })).toContain('Prefers email');
    await press('notes');
    for (const [statement, columns] of [['ALTER TABLE customers DROP COLUMN notes', ['id', 'email', 'city']], ['ALTER TABLE customers ADD COLUMN phone TEXT', ['id', 'email', 'city', 'phone']]] as const) {
      await sql(statement);
      // The new columns are there before the new rows.
      await client.refetchQueries({ queryKey: ['d1-shape'] });
      draw();
      await show();
      expect(head()).toEqual(columns);
      const cells = ui.drawn.filter(({ type, props }) => type === 'tr' && typeof props.onClick === 'function').map(({ props }) => (props.children as ReactNode[][])[0].length);
      expect(new Set(cells)).toEqual(new Set([columns.length]));
    }
  });
  it('counts views apart from tables', async () => {
    ui.route = ['d1', id()];
    expect(await open('D1', { databaseId: id() })).toContain('Tables and views');
  });
  it('knows no figures of a database that did not fit into the answer', async () => {
    const line = () => text(ui.drawn.filter(({ type }) => type === 'td').slice(0, 6).map(({ props }) => words(props.children as ReactNode)).join('|'));
    instead = (req) => (req.path.endsWith('/d1/insights/databases') ? { result: [{ database_id: 'a', queries: 1, rows_read: 2, rows_written: 3 }] } : undefined);
    expect(await open('D1', {})).toMatch(/Guaranteed place .* None /);
    expect(line()).toMatch(/\|0\|0\|0\|/);
    client.clear();
    instead = (req) => (req.path.endsWith('/d1/insights/databases') ? { result: Array.from({ length: 1000 }, (_, i) => ({ database_id: `d${i}`, queries: 1, rows_read: 2, rows_written: 3 })) } : undefined);
    expect(await open('D1', {})).toContain('only the 1,000 databases with the most rows read');
    expect(line()).toMatch(/\|\u2013\|\u2013\|\u2013\|/);
    expect(draw()).toContain('so others are missing here and in the totals above.');
    // Today, not so many were used, so the totals are complete.
    client.clear();
    instead = (req) => (req.path.endsWith('/d1/insights/databases') ? { result: Array.from({ length: Date.parse(req.query.since) > Date.now() - 2 * 86_400_000 ? 3 : 1000 }, (_, i) => ({ database_id: `d${i}`, queries: 1, rows_read: 2, rows_written: 3 })) } : undefined);
    expect(await open('D1', {})).toContain('so others are missing here.');
  });
});

describe('agents', () => {
  const chart = (title: string) => ui.drawn.findLast(({ props }) => props?.title === title && props.lines)!.props as Row;
  it('count a conversation that goes on for hours once in each hour, and never several times in one bar', async () => {
    const hour = Math.floor(Date.now() / 3_600_000) * 3_600_000, uniq = { runs: 1, sessions: 1 }, sum = { inputTokens: 10, outputTokens: 1 };
    const slots = Array.from({ length: 5 }, (_, i) => ({ sum, uniq, dimensions: { slot: new Date(hour - (i + 1) * 3_600_000).toISOString() } }));
    instead = (req) => (/query AgentUse\b/.test(req.body?.query) ? { result: { data: { viewer: { accounts: [{ slots, all: [{ sum, uniq }], before: [], agents: [], models: [] }] } } } } : undefined);
    await open('Agents', {});
    expect([Math.max(...chart('Conversations').lines[0].values), Math.max(...chart('Runs').lines[0].values)]).toEqual([1, 1]);
    // Tokens do add up.
    expect(Math.max(...chart('Tokens').lines[0].values)).toBeGreaterThan(10);
  });
  it('are found by their Worker, because their class can have another name than their runs', async () => {
    await open('Agents', {});
    await press('OrderHelper');
    const words = await open('Agents', { tab: 'runs' });
    expect(words).toContain('order-helper');
    // So the filter offers no class either.
    const { fields } = ui.drawn.findLast(({ props }) => Array.isArray(props?.fields))!.props as Row;
    expect(await fields.find((f: Row) => f.id === 'agent').suggest('order')).toEqual(['order-helper']);
  });
  it('do not lose a conversation if the first part of its runs is empty', async () => {
    await prepare('observability/agents/traces');
    const id = mock.db.agents.runs[0].summary.conversationIds[0];
    mock.db.agents.gap = true;
    const words = await open('Agents', { tab: 'conversations', id });
    mock.db.agents.gap = false;
    expect(words).not.toContain('gone');
    expect(words).toContain('Failed steps');
  });
  it('say so if a conversation has more runs than are read', async () => {
    const run = structuredClone(mock.db.agents.runs[0].summary);
    instead = (req) => (req.path.endsWith('/agents/traces') ? { result: Array.from({ length: 100 }, (_, i) => ({ ...run, traceId: `${req.query.cursor ?? 0}-${i}` })), resultInfo: { cursors: { after: String(Number(req.query.cursor ?? 0) + 1) } } } : undefined);
    expect(await open('Agents', { tab: 'conversations', id: 'long' })).toMatch(/Runs 500 or more .*Started Earlier .*Tokens [\d.,KM]+ or more .*Failed steps \d+ or more/);
  });
});

describe('long lists', () => {
  it('offer every queue for the events of a bucket', async () => {
    const queues = Array.from({ length: 620 }, (_, i) => ({ queue_id: `q${i}`, queue_name: `queue-${i}` }));
    instead = ({ path, query }) => { if (!path.endsWith('/queues')) return; const { page = 1, per_page = 100 } = query ?? {}; return { result: queues.slice((page - 1) * per_page, page * per_page), resultInfo: { page, per_page, total_count: queues.length } }; };
    await open('Events', { target: { name: 'media', path: `/accounts/${mock.db.accounts[0].id}/r2/buckets/media`, jurisdiction: 'default' } });
    expect(await press('Add rule')).toContain('queue-619');
  });
  it('are saved whole, and the message says which pages have no text', async () => {
    const PARTS = 450;
    instead = ({ path, query }) => { if (!path.includes('/crawl/') || query.status !== 'completed') return; const at = Number(query.cursor ?? 0); return { result: { records: [{ url: `https://example.com/${at}`, status: 'completed', markdown: at === 3 ? null : `Page ${at}` }], ...(at + 1 < PARTS ? { cursor: String(at + 1) } : {}) } }; };
    await open('CrawlPage', { id: CRAWLS.done });
    ui.saveText.mockResolvedValue({ ok: true, path: 'pages.md' });
    await named('Save all as one file')!.onClick({});
    expect(ui.saveText.mock.lastCall![0]).toContain(`Page ${PARTS - 1}`);
    expect(ui.ok).toHaveBeenCalledWith('449 pages saved to pages.md. For 1 more, Cloudflare gave no text');
  });
});
