import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { QueryClient, QueryClientProvider, type QueryFunction } from '@tanstack/react-query';
import { createElement, Fragment, isValidElement, type FunctionComponent, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { CloudflareClient } from '../../src/main/client';
import type { Row } from '../../src/renderer/src/lib/resource';
import { startMock, TOKEN } from '../mock/server.mjs';

/** What closing a window does while its change is still on its way, drawn without a window and with answers from the mock server. */
const ui = vi.hoisted(() => {
  const drawn: { type: unknown; props: Record<string, unknown> }[] = [];
  const watch = async (original: () => Promise<unknown>) => {
    const out = { ...(await original() as Record<string, (type: unknown, ...rest: never[]) => unknown>) };
    for (const name of ['jsx', 'jsxs', 'jsxDEV']) {
      const make = out[name];
      if (make) out[name] = (type, ...rest) => { drawn.push({ type, props: rest[0] }); return make(type, ...rest); };
    }
    return out;
  };
  /** Nothing is kept from one drawing to the next, so it is kept here in the order of its use. */
  const state = { values: [] as unknown[], at: 0, leave: [] as (() => void)[] };
  const keep = <T,>(first: () => T) => { const at = state.at++; if (!(at in state.values)) state.values[at] = first(); return at; };
  return { ask: vi.fn(), ok: vi.fn(), error: vi.fn(), drawn, watch, state, keep };
});
vi.mock('../../src/renderer/src/lib/route', () => ({ useRoute: () => ['workers'], go: vi.fn() }));
vi.mock('../../src/renderer/src/lib/leave', () => ({ useLeaveGuard: () => ({ current: false }) }));
vi.mock('../../src/renderer/src/ui/toast', () => ({ toast: { ok: ui.ok, error: ui.error } }));
vi.mock('../../src/renderer/src/ui/kit', async (original) => ({ ...(await original<object>()), ask: ui.ask, Dialog: ({ title, children, footer }: Record<string, ReactNode>) => createElement(Fragment, null, title, children, footer) }));
vi.mock('react/jsx-runtime', ui.watch);
vi.mock('react/jsx-dev-runtime', ui.watch);
vi.mock('react', async (original) => ({
  ...(await original<object>()),
  useState: (first: unknown) => {
    const { values } = ui.state, at = ui.keep(() => (typeof first === 'function' ? first() : first));
    return [values[at], (next: unknown) => { values[at] = typeof next === 'function' ? next(values[at]) : next; }];
  },
  useRef: (current: unknown) => ui.state.values[ui.keep(() => ({ current }))],
  // Only what happens when a window opens and when it goes away.
  useEffect: (run: () => void | (() => void), on?: unknown[]) => { if (on && !on.length) ui.keep(() => { const end = run(); if (end) ui.state.leave.push(end); }); },
}));
vi.mock('@tanstack/react-query', async (original) => {
  const real = await original<typeof import('@tanstack/react-query')>();
  return {
    ...real,
    useMutation: (options: never) => {
      const client = real.useQueryClient(), observer = ui.state.values[ui.keep(() => new real.MutationObserver(client, options))] as InstanceType<typeof real.MutationObserver>;
      observer.setOptions(options);
      return { ...observer.getCurrentResult(), mutate: (vars: never) => void observer.mutate(vars).catch(() => {}) };
    },
  };
});

let mock: Awaited<ReturnType<typeof startMock>>;
let client: QueryClient;
let parts: Record<'Account' | 'ManyDialog' | 'Dns' | 'WorkerEditor' | 'Releases', FunctionComponent<Row>>;
let page: [name: keyof typeof parts, props: Row];

beforeAll(async () => {
  mock = await startMock();
  const cloudflare = new CloudflareClient(() => TOKEN, mock.base);
  (globalThis as Row).window = { addEventListener() {}, removeEventListener() {}, slopflare: { onUpload: () => () => {}, request: cloudflare.request.bind(cloudflare) } };
  // Alone and first: it is still being replaced while the pages below load side by side.
  await import('../../src/renderer/src/ui/kit');
  const [{ AccountContext }, ...rest] = await Promise.all([import('../../src/renderer/src/lib/account'), import('../../src/renderer/src/pages/dns-many'), import('../../src/renderer/src/pages/zone-dns'), import('../../src/renderer/src/pages/worker-editor'), import('../../src/renderer/src/pages/worker-releases')]);
  parts = Object.assign({ Account: AccountContext.Provider }, ...rest);
  // The mock sets up its Workers with the first request.
  await cloudflare.request({ path: `/accounts/${mock.db.accounts[0].id}/workers/scripts` } as never);
});
afterAll(() => mock.close());
beforeEach(() => {
  vi.clearAllMocks();
  ui.ask.mockResolvedValue(true);
  client = new QueryClient({ defaultOptions: { queries: { retry: false, retryOnMount: false, staleTime: Infinity } } });
  mock.db.hold = undefined;
});

const words = (node: ReactNode): string => (Array.isArray(node) ? node.map(words).join('') : isValidElement<Row>(node) ? words(node.props.children) : typeof node === 'string' || typeof node === 'number' ? String(node) : '');
function draw() {
  ui.drawn.length = ui.state.at = 0;
  return renderToStaticMarkup(createElement(QueryClientProvider, { client }, createElement(parts.Account, { value: mock.db.accounts[0] }, createElement(parts[page[0]], page[1])))).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
}
/** Draws again until everything is loaded. */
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
  ui.state.leave = [];
  ui.state.values = [];
  await show();
  // What was drawn before everything was loaded used other places.
  ui.state.values = [];
  mock.log.length = 0;
  return draw();
}
const named = (name: string) => { draw(); return ui.drawn.findLast(({ type, props }) => type === 'button' && ((props['aria-label'] as string) ?? words(props.children as ReactNode)).trim() === name)?.props as Row | undefined; };
const press = async (name: string) => { await named(name)!.onClick({}); return show(); };
/** The open window, with the function behind its X. */
const dialog = () => { draw(); return ui.drawn.findLast(({ props }) => props?.footer)?.props as { stay?: boolean; onClose: () => void; onSubmit: () => unknown } | undefined; };
const change = (name: string, value: string) => { draw(); (ui.drawn.findLast(({ props }) => props?.['aria-label'] === name || (props?.label as string)?.startsWith?.(name))!.props as Row & { children?: ReactNode }).onChange({ target: { value } }); };
/** The answer to the given request waits. Gives a function that waits until the request is there, and one that lets the answer go. */
function hold(method: string, end: string) {
  let go = () => {}, came = () => {};
  const gate = new Promise<void>((done) => { go = done; }), there = new Promise<void>((done) => { came = done; });
  mock.db.hold = (m: string, path: string) => { if (m !== method || !path.endsWith(end)) return; mock.db.hold = undefined; came(); return gate; };
  return { there, go };
}
const idle = () => vi.waitFor(() => { if (client.isMutating()) throw new Error('still saving'); });
const writes = () => mock.log.filter((r) => r.method !== 'GET');

describe('many DNS records at once', () => {
  const onClose = vi.fn(), onDone = vi.fn();
  const fill = (zone: Row) => { mock.db.records = Array.from({ length: 450 }, (_, i) => ({ id: `many${i}`, type: 'A', name: `host-${i}.${zone.name}`, content: '203.0.113.10', ttl: 1, proxied: false, proxiable: true, modified_on: '2026-01-01T00:00:00Z' })); };
  const start = async () => {
    const zone = mock.db.zones[0];
    fill(zone);
    const all = structuredClone(mock.db.records);
    // In parts of 200.
    await open('ManyDialog', { zone: { ...zone, plan: { ...zone.plan, name: 'Free Website' } }, kind: 'ttl', all, ids: new Set(all.map((r: Row) => r.id)), onClose, onDone });
    expect(named('Cancel')).toBeTruthy();
  };

  it('sends nothing after Stop was pressed while the list is read again', async () => {
    await start();
    const list = hold('GET', '/dns_records');
    await dialog()!.onSubmit();
    await list.there;
    // Neither Escape nor the X closes the window now.
    expect(dialog()!.stay).toBe(true);
    dialog()!.onClose();
    expect(onClose).not.toHaveBeenCalled();
    named('Stop')!.onClick({});
    list.go();
    await idle();
    expect(writes()).toEqual([]);
    expect(ui.ok.mock.calls).toEqual([['Stopped. Nothing was changed']]);
    expect(onDone).not.toHaveBeenCalled();
    named('Cancel')!.onClick({});
    expect(onClose).toHaveBeenCalledOnce();
  });
  it('sends nothing after the page was left', async () => {
    await start();
    const list = hold('GET', '/dns_records');
    await dialog()!.onSubmit();
    await list.there;
    for (const end of ui.state.leave) end();
    list.go();
    await idle();
    expect(writes()).toEqual([]);
  });
  it('sends no further part after Stop, and says how much was changed', async () => {
    await start();
    const part = hold('POST', '/batch');
    await dialog()!.onSubmit();
    await part.there;
    named('Stop')!.onClick({});
    part.go();
    await idle();
    expect(writes()).toHaveLength(1);
    expect(mock.db.records.filter((r: Row) => r.ttl === 300)).toHaveLength(200);
    expect(ui.ok.mock.calls).toEqual([['Stopped. TTL of 200 records changed']]);
    expect(onDone).not.toHaveBeenCalled();
  });
  it('closes the window once all parts are sent', async () => {
    await start();
    await dialog()!.onSubmit();
    await idle();
    expect(writes().map((r) => r.body.patches.length)).toEqual([200, 200, 50]);
    expect(ui.ok.mock.calls).toEqual([['TTL of 450 records changed']]);
    expect(onDone).toHaveBeenCalledOnce();
  });
  it('still offers more records while some are selected', async () => {
    fill(mock.db.zones[0]);
    await open('Dns', { zone: mock.db.zones[0] });
    const rows = () => { draw(); return ui.drawn.filter(({ type, props }) => type === 'input' && (props['aria-label'] as string)?.startsWith('Select A ')); };
    expect(rows()).toHaveLength(200);
    (rows()[0].props as Row).onChange({ target: { checked: true } });
    expect(named('Delete selected')).toBeTruthy();
    named('Show more')!.onClick({});
    expect(rows()).toHaveLength(400);
    expect(named('Delete selected')).toBeTruthy();
  });
  it('imports nothing after Stop was pressed while the list is read again', async () => {
    mock.db.records = [];
    await open('Dns', { zone: mock.db.zones[0] });
    await press('Import');
    draw();
    (ui.drawn.findLast(({ props }) => props?.label === 'Format')!.props as Row).onChange('csv');
    change('CSV contents', 'type,name,content\nA,new,203.0.113.10');
    mock.log.length = 0;
    const list = hold('GET', '/dns_records');
    await dialog()!.onSubmit();
    await list.there;
    expect(dialog()!.stay).toBe(true);
    dialog()!.onClose();
    named('Stop')!.onClick({});
    list.go();
    await idle();
    expect(writes()).toEqual([]);
    expect(ui.ok.mock.calls).toEqual([['Stopped. Nothing was changed']]);
    expect(named('Cancel')).toBeTruthy();
  });
});

describe('another type for a DNS record', () => {
  const zone = () => mock.db.zones[0], field = (label: string, value: string) => { draw(); ((ui.drawn.findLast(({ props }) => props?.label === label)!.props as Row).children as { props: Row }).props.onChange({ target: { value } }); };
  const edit = async (type: string, to: string, label: string, value: string) => {
    mock.db.records = [{ id: 'one', type, name: `www.${zone().name}`, content: type === 'TXT' ? '"x"' : '203.0.113.10', ttl: 300, proxied: false, proxiable: type !== 'TXT', comment: 'Ours', tags: ['owner:web'] }];
    await open('Dns', { zone: zone() });
    await press(`Edit record www, ${type}`);
    field('Type', to);
    field(label, value);
    mock.log.length = 0;
    await dialog()!.onSubmit();
    await idle();
  };
  it('adds the new record before it deletes the old one', async () => {
    await edit('TXT', 'A', 'IPv4 address', '203.0.113.7');
    expect(ui.ask.mock.calls[0][0].body.props.children[0].props.children).toContain('always has an answer');
    expect(writes().map((r) => [r.path.split('/').pop(), r.body.type ?? r.body])).toEqual([['dns_records', 'A'], ['batch', { deletes: [{ id: 'one' }] }]]);
    expect(writes()[0].body).toMatchObject({ comment: 'Ours', tags: ['owner:web'] });
    expect(ui.ok.mock.calls).toEqual([['Record replaced']]);
  });
  it('does it in one step where Cloudflare cannot keep both, and says so', async () => {
    await edit('A', 'CNAME', 'Target', 'web.example.net');
    expect(ui.ask.mock.calls[0][0]).toMatchObject({ safe: false });
    expect(writes().map((r) => r.body)).toEqual([{ deletes: [{ id: 'one' }], posts: [{ type: 'CNAME', name: `www.${zone().name}`, content: 'web.example.net', ttl: 300, comment: 'Ours', proxied: false, tags: ['owner:web'] }] }]);
  });
  it('sends nothing after "Cancel", or if somebody else changed the record', async () => {
    ui.ask.mockResolvedValue(false);
    await edit('TXT', 'A', 'IPv4 address', '203.0.113.7');
    expect(writes()).toEqual([]);
    ui.ask.mockResolvedValue(true);
    mock.db.records[0].content = '"changed elsewhere"';
    await dialog()!.onSubmit();
    await idle();
    expect(writes()).toEqual([]);
    expect(ui.error.mock.calls[0][0]).toContain('changed elsewhere');
  });
  it('says that both are there if the old one could not be deleted, and does not add it again', async () => {
    const bridge = (globalThis as Row).window.slopflare, real = bridge.request;
    bridge.request = (req: Row) => (req.body?.deletes ? Promise.resolve({ ok: false, status: 500, errors: [{ message: 'try later' }] }) : real(req));
    await edit('TXT', 'A', 'IPv4 address', '203.0.113.7');
    bridge.request = real;
    expect(ui.ok).not.toHaveBeenCalled();
    expect(ui.error.mock.calls.map(([t]) => t)).toEqual([expect.stringContaining('both are used. Delete the TXT record www in the list.')]);
    expect(dialog()).toBeUndefined();
  });
});

describe('a Worker', () => {
  const worker = () => { const { id } = mock.db.accounts[0]; return { path: `/accounts/${id}/workers/scripts/api-gateway`, name: 'api-gateway', draftKey: ['worker-draft', id, 'api-gateway'] }; };

  it('keeps the window about live traffic open until the change arrived', async () => {
    const { path, name } = worker();
    await open('Releases', { path, name, deployments: mock.db.workerDeployments });
    await press('Split traffic');
    const now = hold('GET', '/deployments');
    dialog()!.onSubmit();
    await now.there;
    expect(dialog()!.stay).toBe(true);
    expect(named('Cancel')!.disabled).toBe(true);
    dialog()!.onClose();
    expect(dialog()).toBeTruthy();
    now.go();
    await idle();
    expect(writes()).toHaveLength(1);
  });
  it.each([['typed later', 'Not deployed yet'], [undefined, 'Saved as version']])('knows whether the editor still holds the code of a version that was just saved (%s)', async (later, text) => {
    const { path, name, draftKey } = worker();
    await open('WorkerEditor', { path, name, script: { id: name, has_modules: true } });
    const source = client.getQueryData<Row>(['worker-code', mock.db.accounts[0].id, name])!, file = source.entry as string;
    // Without a window nobody can type, but what was typed before is given to the editor in this way.
    const edits = { [file]: '// first' };
    client.setQueryData(draftKey, { source, edits });
    await open('WorkerEditor', { path, name, script: { id: name, has_modules: true } });
    await press('Save as a version');
    const sent = hold('PATCH', '/versions/latest');
    dialog()!.onSubmit();
    await sent.there;
    expect(dialog()!.stay).toBe(true);
    expect(named('Cancel')!.disabled).toBe(true);
    if (later) edits[file] = later;
    sent.go();
    await idle();
    expect(writes()).toHaveLength(1);
    expect(await show()).toContain(text);
  });
});
