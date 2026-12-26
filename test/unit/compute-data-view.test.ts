import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { QueryClient, QueryClientProvider, type QueryFunction } from '@tanstack/react-query';
import { createElement, Fragment, isValidElement, type FunctionComponent, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { CloudflareClient } from '../../src/main/client';
import type { Row } from '../../src/renderer/src/lib/resource';
import type { ApiRequest } from '../../src/shared/types';
import { startMock, TOKEN } from '../mock/server.mjs';

/** Draws forms for compute, pipelines, logs and spending without a window, fills them in and saves them, with answers from the mock server. */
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
  return { ask: vi.fn(), go: vi.fn(), ok: vi.fn(), error: vi.fn(), drawn, watch, state: { values: [] as unknown[], at: 0 } };
});
vi.mock('../../src/renderer/src/lib/route', () => ({ useRoute: () => ['queues'], go: ui.go }));
vi.mock('../../src/renderer/src/ui/toast', () => ({ toast: { ok: ui.ok, error: ui.error } }));
// The buttons of a page are drawn into the header of the window, which does not exist here.
vi.mock('../../src/renderer/src/ui/kit', async (original) => ({ ...(await original<object>()), ask: ui.ask, Page: ({ title, actions, children }: Record<string, ReactNode>) => createElement(Fragment, null, title, actions, children) }));
vi.mock('react/jsx-runtime', ui.watch);
vi.mock('react/jsx-dev-runtime', ui.watch);
// Without a window, nothing is kept from one drawing to the next, so the state is kept here in the order of its use.
vi.mock('react', async (original) => ({
  ...(await original<object>()),
  useState: (first: unknown) => {
    const { values } = ui.state, at = ui.state.at++;
    if (!(at in values)) values[at] = typeof first === 'function' ? first() : first;
    return [values[at], (next: unknown) => { values[at] = typeof next === 'function' ? next(values[at]) : next; }];
  },
}));

let mock: Awaited<ReturnType<typeof startMock>>;
let client: QueryClient;
/** Requests that the token does not allow while a test runs. */
let refused: (req: ApiRequest) => boolean;
let pages: Record<'Spending' | 'Logpush' | 'Pipelines' | 'Migration' | 'ContainerPage' | 'AddRegistry' | 'Section' | 'Account', FunctionComponent<Row>>;
let page: [name: Exclude<keyof typeof pages, 'Account'>, props: Row];

beforeAll(async () => {
  mock = await startMock();
  const cloudflare = new CloudflareClient(() => TOKEN, mock.base);
  (globalThis as Row).window = { slopflare: { onUpload: () => () => {}, request: async (req: ApiRequest) => (refused(req) ? { ok: false, status: 403, errors: [{ code: 10000, message: 'Authentication error' }], result: null } : cloudflare.request(req as never)) } };
  // Alone and first: it is still being replaced while the pages below load side by side.
  await import('../../src/renderer/src/ui/kit');
  const [{ AccountContext }, ...rest] = await Promise.all([import('../../src/renderer/src/lib/account'), import('../../src/renderer/src/pages/spending'), import('../../src/renderer/src/pages/logpush'), import('../../src/renderer/src/pages/pipelines'), import('../../src/renderer/src/pages/migration'), import('../../src/renderer/src/pages/containers'), import('../../src/renderer/src/pages/section')]);
  pages = Object.assign({ Account: AccountContext.Provider }, ...rest);
});
afterAll(() => mock.close());
beforeEach(() => {
  vi.clearAllMocks();
  ui.ask.mockResolvedValue(true);
  refused = () => false;
  client = new QueryClient({ defaultOptions: { queries: { retry: false, retryOnMount: false, staleTime: Infinity } } });
  Object.assign(mock.db, { moving: undefined, logpush: true });
  mock.db.products.clear();
});

const text = (html: string) => html.replace(/<(svg|style)\b.*?<\/\1>/gs, '').replace(/<[^>]+>/g, ' ').replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/\s+/g, ' ');
const words = (node: ReactNode): string => (Array.isArray(node) ? node.map(words).join('') : isValidElement<Row>(node) ? words(node.props.children) : typeof node === 'string' || typeof node === 'number' ? String(node) : '');
function draw() {
  ui.drawn.length = ui.state.at = 0;
  return text(renderToStaticMarkup(createElement(QueryClientProvider, { client }, createElement(pages.Account, { value: mock.db.accounts[0] }, createElement(pages[page[0]], page[1])))));
}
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
  ui.state.values = [];
  await show();
  // What was drawn before everything was loaded used other places.
  ui.state.values = [];
  mock.log.length = 0;
  return draw();
}
const named = (name: string) => ui.drawn.findLast(({ type, props }) => type === 'button' && ((props['aria-label'] as string) ?? words(props.children as ReactNode)).trim() === name)?.props as Row | undefined;
const press = async (name: string) => { await named(name)!.onClick({}); return show(); };
/** Enters a value into the field with this label. */
const fill = (label: string, value: string) => { const field = ui.drawn.findLast(({ props }) => typeof props?.label === 'string' && props.label.startsWith(label) && isValidElement(props.children))!; (field.props.children as { props: Row }).props.onChange({ target: { value } }); return show(); };
const submit = () => (ui.drawn.findLast(({ type }) => type === 'form')!.props as Row).onSubmit({ preventDefault() {}, stopPropagation() {} });
/** Presses the main button of the open form, and gives the error, if there is one. */
async function save(): Promise<string | undefined> {
  const before = client.getMutationCache().getAll().length;
  submit();
  const last = await vi.waitFor(() => { const all = client.getMutationCache().getAll(); if (all.length === before || all.at(-1)!.state.status === 'pending') throw new Error('still saving'); return all.at(-1)!; });
  return last.state.error?.message;
}
const writes = () => mock.log.filter((r) => r.method !== 'GET' && r.path !== '/graphql').map((r) => ({ [r.method]: r.body }));
const stream = () => mock.db.moving.streams[0], sink = () => mock.db.moving.sinks[0], container = () => mock.db.products.get('containers/applications')[0];

describe('a form that somebody else overtakes', () => {
  const FORMS: [string, () => Promise<unknown>, button: string, field: string, value: string, elsewhere: () => void][] = [
    ['a spending limit', () => open('Spending', { id: 'policy-1' }), 'Edit', 'Name', 'Renamed', () => { const [policy] = mock.db.moving.policies; Object.assign(policy, { threshold_cents: 1000, version: policy.version + 1 }); }],
    ['a Logpush job', () => open('Logpush', { id: '101', tab: 'settings' }), 'Edit', 'Name of the job', 'renamed', () => { mock.db.moving.jobs.account[0].output_options.sample_rate = 1; }],
    ['a stream', async () => { await open('Pipelines', { part: 'streams' }); stream().http = { enabled: true, authentication: true, cors: { origins: ['https://a.example.com'] } }; client.clear(); return open('Pipelines', { part: 'streams', id: stream().id }); }, 'Change who can send', 'Websites', 'https://b.example.com', () => { stream().http.cors = { origins: ['https://a.example.com', 'https://c.example.com'] }; }],
    ['a sink', async () => { await open('Pipelines', { part: 'sinks' }); return open('Pipelines', { part: 'sinks', id: sink().id }); }, 'Change', 'Finish a file after', '601', () => { sink().config.rolling_policy = { interval_seconds: 300, file_size_bytes: 5_242_880 }; }],
  ];
  it.each(FORMS)('does not overwrite the other change of %s, however often it is saved', async (_name, start, button, field, value, elsewhere) => {
    await start();
    await press(button);
    await fill(field, value);
    elsewhere();
    for (let n = 0; n < 3; n++) {
      expect(await save()).toMatch(/changed elsewhere after you opened it\. Close this window/);
      // The page has the new state by now, but the form still has the old values.
      await client.refetchQueries();
      await show();
    }
    expect(writes()).toEqual([]);
    expect(ui.ok).not.toHaveBeenCalled();
  });

  it('sends only the limit of a container that was edited', async () => {
    await open('Section', { page: 'containers' });
    await open('ContainerPage', { id: container().id, tab: 'settings' });
    await press('Edit limits');
    await fill('Time for a clean end', '601');
    container().max_instances = 50;
    await client.refetchQueries();
    await show();
    expect(await save()).toBeUndefined();
    expect(writes()).toEqual([{ PATCH: { rollout_active_grace_period: 601 } }]);
    expect(container().max_instances).toBe(50);
  });
});

describe('consumers of a queue', () => {
  it('are listed with the name of their Worker, and keep it when they are edited', async () => {
    await open('Section', { page: 'queues', tab: 'queues' });
    const [queue] = mock.db.products.get('queues');
    expect(await open('Section', { page: 'queues', tab: 'queues', child: queue.queue_id, sub: 'consumers' })).toContain('nightly-report');
    expect(await press('Edit nightly-report')).toContain('Edit nightly-report');
    await fill('Messages per batch', '20');
    expect(await save()).toBeUndefined();
    expect(writes()).toEqual([{ PUT: { type: 'worker', script_name: 'nightly-report', dead_letter_queue: 'dead-letters', settings: expect.objectContaining({ batch_size: 20, max_wait_time_ms: 5000 }) } }]);
    ui.state.values = [];
    await client.refetchQueries();
    expect(draw()).toMatch(/nightly-report Worker 20/);
  });
  it('are named whichever way Cloudflare answers', async () => {
    await open('Section', { page: 'queues', tab: 'queues' });
    const [queue] = mock.db.products.get('queues'), child = { page: 'queues', tab: 'queues', child: queue.queue_id, sub: 'consumers' };
    await open('Section', child);
    const [row] = mock.db.products.get(`queues/${queue.queue_id}/consumers`) as Row[];
    for (const [old, field] of [['script', 'service'], ['service', 'script_name']]) {
      row[field] = row[old];
      delete row[old];
      client.clear();
      expect(await open('Section', child), field).toContain('nightly-report');
    }
  });
});

describe('containers', () => {
  const observed = () => container().observability;
  it('ask before the share of instances that write logs is lost, and keep it otherwise', async () => {
    await open('Section', { page: 'containers' });
    await open('ContainerPage', { id: container().id, tab: 'settings' });
    const logs = () => ui.drawn.findLast(({ props }) => props?.label === 'Keep logs')!.props.onChange as unknown as (on: boolean) => Promise<void>;
    const done = async (n: number) => { await vi.waitFor(() => expect(writes()).toHaveLength(n)); await vi.waitFor(() => expect(client.isMutating()).toBe(0)); await client.refetchQueries(); await show(); };
    await logs()(true);
    await done(1);
    expect(observed()).toEqual({ logs: { enabled: true }, target_instance_percentage: 10 });
    ui.ask.mockResolvedValueOnce(false);
    await logs()(false);
    expect(ui.ask.mock.lastCall![0].body).toMatch(/Only a share of its instances writes logs now.*with Wrangler/);
    expect(writes()).toHaveLength(1);
    await logs()(false);
    await done(2);
    expect(observed()).toEqual({ logs: { enabled: false } });
    // Nothing can be lost any more.
    await logs()(true);
    await done(3);
    expect(ui.ask).toHaveBeenCalledTimes(2);
    expect(observed()).toEqual({ logs: { enabled: true } });
  });
  it.each(['GET', 'POST'])('name the permission for the Secrets Store if the token lacks it (%s)', async (method) => {
    await open('AddRegistry', {});
    await press('Add registry');
    await fill('Provider', 'GAR');
    await fill('Address', 'europe-docker.pkg.dev');
    await fill('Service account email', 'images@example.com');
    await fill('Name of the secret', 'REGISTRY_PASSWORD_2');
    await fill('Value', 'bWFkZS11cA==');
    refused = (req) => (req.method ?? 'GET') === method && /secrets_store\/stores\/\w+\/secrets$/.test(req.path);
    expect(await save()).toMatch(/Add the permission .*Secrets Store Edit in Cloudflare/);
    refused = (req) => req.method === 'POST' && req.path.endsWith('/containers/registries');
    expect(await save()).toMatch(/Add the permission .*Containers Edit in Cloudflare/);
  });
});

describe('new pipelines', () => {
  it('are not made if the SQL writes to another sink than the chosen one', async () => {
    await open('Pipelines', {});
    const { streams: [from], sinks: [one, two] } = mock.db.moving;
    await press('Add pipeline');
    await fill('Name', 'my_pipeline');
    await fill('Read from this stream', from.name);
    await fill('Write to this sink', one.name);
    await fill('SQL', `INSERT INTO ${one.name} SELECT * FROM ${from.name} WHERE a = 1`);
    await fill('Write to this sink', two.name);
    expect(await save()).toBe(`The SQL writes to ${one.name}, not to ${two.name}. Change the SQL or the choice above.`);
    expect(mock.log.filter((r) => r.method === 'POST').map((r) => r.path.split('/').at(-1))).toEqual(['validate_sql']);
    await fill('Write to this sink', one.name);
    expect(await save()).toBeUndefined();
  });
});

describe('copying a bucket', () => {
  it('asks if source and target have the same name but other keys', async () => {
    await open('Migration', {});
    await press('Copy a bucket');
    const next = async () => { submit(); await new Promise((r) => setTimeout(r, 60)); await vi.waitFor(() => expect(client.isMutating()).toBe(0)); return show(); };
    (ui.drawn.findLast(({ props }) => props?.label === 'Copy from')!.props.onChange as unknown as (v: string) => void)('r2');
    await show();
    await fill('Name of the bucket', 'media');
    await fill('Access key ID', 'one');
    await fill('Secret access key', 'made-up');
    await next();
    await next();
    await fill('Bucket', 'media');
    await fill('Access key ID', 'two');
    await fill('Secret access key', 'made-up');
    ui.ask.mockResolvedValueOnce(false);
    await next();
    expect(ui.ask.mock.lastCall![0].body).toContain('both called media');
    expect(writes()).toHaveLength(1);
    expect(await next()).toContain('This can cost money');
    expect(writes().at(-1)).toMatchObject({ PUT: { bucket: 'media', secret: { accessKeyId: 'two' } } });
  });
});
