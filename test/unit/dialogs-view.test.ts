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
      return { ...observer.getCurrentResult(), mutate: (vars: never) => void observer.mutate(vars).catch(() => {}), mutateAsync: (vars: never) => observer.mutate(vars) };
    },
  };
});

let mock: Awaited<ReturnType<typeof startMock>>;
let client: QueryClient;
let parts: Record<'Account' | 'ManyDialog' | 'Dns' | 'WorkerEditor' | 'Releases' | 'RuntimeCard' | 'RecordingDialog' | 'ExportView' | 'EnvDialog' | 'Workers' | 'MoreMetrics', FunctionComponent<Row>>;
let page: [name: keyof typeof parts, props: Row];

beforeAll(async () => {
  mock = await startMock();
  const cloudflare = new CloudflareClient(() => TOKEN, mock.base);
  (globalThis as Row).window = { addEventListener() {}, removeEventListener() {}, slopflare: { onUpload: () => () => {}, request: cloudflare.request.bind(cloudflare) } };
  // Alone and first: it is still being replaced while the pages below load side by side.
  await import('../../src/renderer/src/ui/kit');
  const [{ AccountContext }, ...rest] = await Promise.all([import('../../src/renderer/src/lib/account'), import('../../src/renderer/src/pages/dns-many'), import('../../src/renderer/src/pages/zone-dns'), import('../../src/renderer/src/pages/worker-editor'), import('../../src/renderer/src/pages/worker-releases'),
    import('../../src/renderer/src/pages/worker-runtime'), import('../../src/renderer/src/pages/observability-recording'), import('../../src/renderer/src/pages/observability-export'), import('../../src/renderer/src/pages/worker-env'), import('../../src/renderer/src/pages/workers'), import('../../src/renderer/src/pages/worker-metrics')]);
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
/** Opens a window in the middle of a page. Everything behind it moves to another place, so only what the button changed is kept. */
const pressAndForget = async (name: string) => {
  const button = named(name)!, before = [...ui.state.values];
  button.onClick({});
  const at = ui.state.values.findIndex((v, i) => v !== before[i]), kept: unknown[] = [];
  kept[at] = ui.state.values[at];
  ui.state.values = kept;
  return show();
};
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
const writes = () => mock.log.filter((r) => r.method !== 'GET' && r.path !== '/graphql');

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

describe('what somebody else changed while a window is open', () => {
  const NAME = 'api-gateway', path = () => `/accounts/${mock.db.accounts[0].id}/workers/scripts/${NAME}`, script = () => mock.db.scripts.get(NAME);
  const field = (label: string, value: string) => { draw(); ((ui.drawn.findLast(({ props }) => (props?.label as string)?.startsWith?.(label))!.props as Row).children as { props: Row }).props.onChange({ target: { value } }); };
  const flip = (label: string, on: boolean) => { draw(); (ui.drawn.findLast(({ props }) => props?.label === label && 'checked' in props)!.props as Row).onChange(on); };
  const save = async () => { draw(); await dialog()!.onSubmit(); await new Promise((done) => setImmediate(done)); await idle(); return show(); };

  it('is not undone by a second click on Save', async () => {
    const { limits, compatibility_date, compatibility_flags, placement } = script(), settings = { limits, compatibility_date, compatibility_flags, placement };
    const props = { path: path(), name: NAME, settings, failed: false, editable: true };
    for (const [button, edit, elsewhere] of [
      ['Change the limits', () => field('Subrequests', '200'), { limits: { cpu_ms: 100, subrequests: 500 } }],
      ['Change the placement', () => field('Where it runs', 'smart'), { placement: { region: 'aws:us-east-1' } }],
      ['Change the compatibility date and flags', () => field('Compatibility date', '2026-10-01'), { compatibility_date: '2026-11-01' }],
    ] as const) {
      await open('RuntimeCard', props);
      await press(button);
      edit();
      Object.assign(script(), elsewhere);
      expect(await save(), button).toContain('changed elsewhere after you opened this');
      // The page has loaded the new state by now, but the form still shows the old one.
      page = ['RuntimeCard', { ...props, settings: { ...settings, ...elsewhere } }];
      expect(await save(), button).toContain('changed elsewhere after you opened this');
      expect(writes(), button).toEqual([]);
      Object.assign(script(), settings);
    }
  });
  it('leaves the form for what is recorded as it is, and says why nothing was saved', async () => {
    const before = script().observability;
    await open('RecordingDialog', { name: NAME, fromWrangler: false, onClose: vi.fn() });
    const on = () => { draw(); return (ui.drawn.findLast(({ props }) => props?.label === 'Issues' && 'checked' in props)!.props as Row).checked; }, was = on();
    flip('Issues', !was);
    script().observability = { ...before, logs: { ...before.logs, head_sampling_rate: 0.2 } };
    // The settings are loaded again after an error, and when the window gets the focus.
    const again = hold('GET', '/script-settings');
    await dialog()!.onSubmit();
    await again.there;
    again.go();
    await idle();
    void client.refetchQueries({ queryKey: ['worker-script-settings'] });
    expect(draw()).toContain('changed elsewhere after you opened it');
    expect(on()).toBe(!was);
    await save();
    expect(writes()).toEqual([]);
    script().observability = before;
  });
  it('is not undone when a destination is edited', async () => {
    await open('ExportView', {});
    const found = mock.db.destinations.find((d: Row) => d.name === 'grafana'), { url } = found.configuration;
    await press('Edit grafana');
    found.enabled = false;
    field('Address', `${url}/new`);
    await save();
    // It was paused elsewhere, and stays so.
    expect(writes().map((r) => r.body)).toEqual([{ enabled: false, configuration: { type: 'logpush', url: `${url}/new`, headers: {} } }]);
    await open('ExportView', {});
    await press('Edit grafana');
    found.configuration.url = 'https://otel.example.com/v1/logs';
    field('Address', url);
    expect(await save()).toContain('changed elsewhere after you opened it');
    expect(await save()).toContain('changed elsewhere after you opened it');
    expect(writes()).toEqual([]);
    Object.assign(found, { enabled: true, configuration: { ...found.configuration, url } });
  });
  it('is not undone by a .env file', async () => {
    const saved = script().bindings, bindings = [...saved, { type: 'plain_text', name: 'STAGE', text: 'one' }], props = { path: path(), name: NAME, bindings, onClose: vi.fn() };
    script().bindings = bindings;
    await open('EnvDialog', props);
    field('Lines like', 'STAGE=mine');
    const newer = [...saved, { type: 'plain_text', name: 'STAGE', text: 'theirs' }];
    script().bindings = newer;
    expect(await save()).toContain('changed elsewhere');
    page = ['EnvDialog', { ...props, bindings: newer }];
    expect(await save()).toContain('changed elsewhere');
    expect(writes()).toEqual([]);
    script().bindings = saved;
  });
});

describe('the page of a Worker', () => {
  const field = (label: string, value: string) => { draw(); ((ui.drawn.findLast(({ props }) => props?.label === label)!.props as Row).children as { props: Row }).props.onChange({ target: { value } }); };
  it.each([['Add route', { Domain: 'zone', Address: 'example.com/shop/*' }], ['Add custom domain', { Domain: 'zone', Subdomain: 'shop' }]])('takes over nothing if %s is sent untouched', async (button, values) => {
    await open('Workers', { name: 'api-gateway', tab: 'domains' });
    await pressAndForget(button);
    await dialog()!.onSubmit();
    await idle();
    expect(writes()).toEqual([]);
    for (const [label, value] of Object.entries(values)) { field(label, value === 'zone' ? mock.db.zones[0].id : value.replace('example.com', mock.db.zones[0].name)); await show(); }
    await dialog()!.onSubmit();
    await idle();
    expect(writes().map((r) => r.body.pattern ?? r.body.hostname)).toEqual([button === 'Add route' ? `${mock.db.zones[0].name}/shop/*` : `shop.${mock.db.zones[0].name}`]);
  });
  it('says why there are no builds to show', async () => {
    const bridge = (globalThis as Row).window.slopflare, real = bridge.request;
    bridge.request = (req: Row) => (req.path.endsWith('/workers/scripts') ? Promise.resolve({ ok: false, status: 403, errors: [{ code: 10000, message: 'Authentication error' }] }) : real(req));
    await open('Workers', { name: 'api-gateway', tab: 'builds' });
    expect(draw()).toContain('Authentication error');
    expect(named('Try again')).toBeTruthy();
    bridge.request = real;
    client.clear();
    expect(await open('Workers', { name: 'gone', tab: 'builds' })).toContain('This Worker was not found');
    client.clear();
    expect(await open('Workers', { name: 'api-gateway', tab: 'builds' })).toContain('Build settings');
  });
  it('says that build settings for previews count only for new ones', async () => {
    await open('Workers', { name: 'api-gateway', tab: 'builds' });
    const previews = () => { draw(); (ui.drawn.findLast(({ props }) => props?.label === 'Settings for')!.props as Row).onChange('previews'); return show(); };
    expect(await previews()).toContain('Previews that exist keep their own');
    await pressAndForget('Change settings');
    const out = await previews();
    expect(out).toContain('Previews that exist keep theirs.');
    expect(out).not.toContain('The next build uses these settings');
  });
  it('remembers the chosen period, also in the list', async () => {
    const period = () => { draw(); return ui.drawn.findLast(({ props }) => props?.label === 'Period')!.props as Row; };
    await open('Workers', {});
    expect(period().value).toBe('24h');
    period().onChange('7d');
    await open('Workers', { name: 'api-gateway' });
    expect(period().value).toBe('7d');
    period().onChange('24h');
  });
  it('counts all requests for the share of a version, also of those that are not listed', async () => {
    mock.db.manyVersions = 20;
    const out = await open('MoreMetrics', { name: 'api-gateway', period: '24h', hourly: String, subrequests: null, outcomes: null });
    mock.db.manyVersions = undefined;
    expect(out).toContain('The 8 versions with the most requests.');
    const rows = ui.drawn.filter(({ type, props }) => type === 'tr' && Array.isArray(props.children) && (props.children as { props: Row }[])[0]?.props?.className === 'mono').map(({ props }) => words((props.children as ReactNode[])[2]));
    expect(rows).toEqual(Array(8).fill('5%'));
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
