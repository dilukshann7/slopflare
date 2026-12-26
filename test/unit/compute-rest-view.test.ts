import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { QueryClient, QueryClientProvider, type QueryFunction } from '@tanstack/react-query';
import { createElement, Fragment, isValidElement, type FunctionComponent, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { CloudflareClient } from '../../src/main/client';
import type { Row } from '../../src/renderer/src/lib/resource';
import type { ApiRequest } from '../../src/shared/types';
import { SEEDS } from '../mock/seeds.mjs';
import { startMock, TOKEN } from '../mock/server.mjs';

/** Draws the pages of queues, Durable Objects, workflows, containers and email sending without a window, with answers from the mock server. */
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
  return { ask: vi.fn(), go: vi.fn(), ok: vi.fn(), error: vi.fn(), drawn, watch, state: { values: [] as unknown[], at: 0 } };
});
vi.mock('../../src/renderer/src/lib/route', () => ({ useRoute: () => ['queues'], go: ui.go }));
vi.mock('../../src/renderer/src/ui/toast', () => ({ toast: { ok: ui.ok, error: ui.error } }));
vi.mock('../../src/renderer/src/ui/kit', async (original) => ({ ...(await original<object>()), ask: ui.ask, Page: ({ title, sub, actions, children }: Record<string, ReactNode>) => createElement(Fragment, null, title, sub, actions, children) }));
vi.mock('react/jsx-runtime', ui.watch);
vi.mock('react/jsx-dev-runtime', ui.watch);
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
let refused: (req: ApiRequest) => boolean;
let Section: FunctionComponent<Row>, Email: FunctionComponent<Row>, Account: FunctionComponent<Row>;
let place: string[];

beforeAll(async () => {
  mock = await startMock();
  const cloudflare = new CloudflareClient(() => TOKEN, mock.base);
  (globalThis as Row).window = { slopflare: { onUpload: () => () => {}, request: async (req: ApiRequest) => (refused(req) ? { ok: false, status: 403, errors: [{ code: 10000, message: 'Authentication error' }], result: null } : cloudflare.request(req as never)) } };
  // Alone and first: it is still being replaced while the pages below load side by side.
  await import('../../src/renderer/src/ui/kit');
  const [account, section, email] = await Promise.all([import('../../src/renderer/src/lib/account'), import('../../src/renderer/src/pages/section'), import('../../src/renderer/src/pages/email')]);
  Account = account.AccountContext.Provider as never;
  Section = section.Section as never;
  Email = email.EmailSending as never;
});
afterAll(() => mock.close());
beforeEach(() => {
  vi.clearAllMocks();
  ui.ask.mockResolvedValue(true);
  refused = () => false;
  client = new QueryClient({ defaultOptions: { queries: { retry: false, retryOnMount: false, staleTime: Infinity } } });
  Object.assign(mock.db, { subscriptions: undefined, rooms: undefined, purging: undefined, kept: undefined, runs: undefined });
  mock.db.products.clear();
});

const text = (html: string) => html.replace(/<(svg|style)\b.*?<\/\1>/gs, '').replace(/<[^>]+>/g, ' ').replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/\s+/g, ' ');
const words = (node: ReactNode): string => (Array.isArray(node) ? node.map(words).join('') : isValidElement<Row>(node) ? words(node.props.children) : typeof node === 'string' || typeof node === 'number' ? String(node) : '');
function draw() {
  ui.drawn.length = ui.state.at = 0;
  const [page, tab, child, sub, more] = place;
  return text(renderToStaticMarkup(createElement(QueryClientProvider, { client }, createElement(Account, { value: mock.db.accounts[0] }, page === 'email' ? createElement(Email, { part: tab, id: child }) : createElement(Section, { page, tab, child, sub, more })))));
}
const pending = () => client.getQueryCache().getAll().filter((q) => q.state.status === 'pending' && (q.options as { enabled?: boolean }).enabled !== false);
/** Draws again until nothing is on its way any more. */
async function show() {
  for (let round = 0; round < 8; round++) {
    const out = draw(), waiting = pending();
    if (!waiting.length) return out;
    await Promise.all(waiting.map((q) => client.fetchQuery({ queryKey: q.queryKey, queryFn: q.options.queryFn as QueryFunction }).catch(() => {})));
  }
  throw new Error('still asking');
}
/** Two rounds, because the places of remembered values depend on what is drawn. */
async function open(...where: string[]) {
  place = where;
  ui.state.values = [];
  await show();
  ui.state.values = [];
  mock.log.length = 0;
  return show();
}
const named = (name: string) => ui.drawn.findLast(({ type, props }) => type === 'button' && ((props['aria-label'] as string) ?? words(props.children as ReactNode)).trim() === name)?.props as Row | undefined;
const press = async (name: string) => { await named(name)!.onClick({ stopPropagation() {} }); return show(); };
const field = (label: string) => ui.drawn.findLast(({ props }) => typeof props?.label === 'string' && props.label.startsWith(label) && isValidElement(props.children))!;
const fill = (label: string, value: string) => { (field(label).props.children as { props: Row }).props.onChange({ target: { value } }); return show(); };
const flip = async (label: string, on: boolean) => { await (ui.drawn.findLast(({ props }) => props?.label === label && 'checked' in props)!.props as Row).onChange(on); return show(); };
const settled = () => vi.waitFor(() => { if (client.isMutating()) throw new Error('still saving'); });
/** Presses the main button of the open form. Gives the error of Cloudflare, or the page if nothing was sent, or null. */
async function save() {
  const before = client.getMutationCache().getAll().length;
  (ui.drawn.findLast(({ type }) => type === 'form')!.props as Row).onSubmit({ preventDefault() {}, stopPropagation() {} });
  await new Promise((done) => setImmediate(done));
  await settled();
  const all = client.getMutationCache().getAll();
  const out = await show();
  return all.length === before ? out : (all.at(-1)!.state.error?.message ?? null);
}
const writes = () => mock.log.filter((r) => r.method !== 'GET' && r.path !== '/graphql').map((r) => ({ [r.method]: r.body }));
const ODD = /\bundefined\b|\bNaN\b|\[object Object\]|Invalid Date|No mock route|-Infinity/;

const queue = (name: string) => SEEDS['queues/queues'].find((q: Row) => q.queue_name === name)!.queue_id as string;
const space = (name: string) => SEEDS['durable-objects/durable-objects'].find((n: Row) => n.class === name)!.id as string;

describe('queues', () => {
  it('show in the list how full each one is, and what all of them did', async () => {
    const out = await open('queues', 'queues');
    expect(out).not.toMatch(ODD);
    expect(out).toMatch(/Operations today [\d,.K]+ Workers Free: 10K a day/);
    expect(out).toMatch(/emails 2 1 4 days \S+ ago 4 4h ago .*audit-events 3 0 14 days \S+ ago 48\.2K \dd ago/);
  });
  it.each([['metrics', ['Waiting now 4', 'Messages in and out', 'Time until delivery', 'Retries', 'Not handled', 'Consumers at the same time']], ['messages', ['See what is waiting']], ['consumers', ['api-gateway Worker', 'nightly-report Worker', 'Your own service']], ['events', ['No events come into this queue']], ['settings', ['Up to 4 days', 'Consumers receive messages as they come in']]])('have a tab %s', async (tab, expected) => {
    const out = await open('queues', 'queues', queue('emails'), tab);
    expect(out).not.toMatch(ODD);
    for (const part of expected) expect(out).toContain(part);
  });
  it('say why messages wait', async () => {
    expect(await open('queues', 'queues', queue('invoices'))).toContain('Delivery is paused');
    expect(await open('queues', 'queues', queue('dead-letters'))).toMatch(/nothing takes them out of this queue.*Nothing went through this queue/);
  });
  it('change only the setting that was changed', async () => {
    const id = queue('emails');
    await open('queues', 'queues', id, 'settings');
    await press('Change time');
    await fill('Keep messages for', '15');
    expect(await save()).toContain('Choose at most 14 days.');
    await fill('Keep messages for', '3');
    expect(await save()).toBeNull();
    expect(writes()).toEqual([{ PATCH: { settings: { message_retention_period: 259_200 } } }]);
    expect(mock.db.products.get('queues').find((q: Row) => q.queue_id === id).settings).toMatchObject({ delivery_delay: 0, message_retention_period: 259_200 });
  });
  it('do not get an old time back from a form that nobody touched', async () => {
    const id = queue('emails');
    await open('queues', 'queues', id, 'settings');
    await press('Change time');
    const list = mock.db.products.get('queues') ?? SEEDS['queues/queues'], seen = structuredClone(list);
    mock.db.products.set('queues', list.map((q: Row) => (q.queue_id === id ? { ...q, settings: { ...q.settings, message_retention_period: 3600 } } : q)));
    await client.refetchQueries();
    await show();
    await save();
    expect(writes()).toEqual([]);
    mock.db.products.set('queues', seen);
  });
  it('ask before delivery is paused, and not before it goes on', async () => {
    await open('queues', 'queues', queue('emails'), 'settings');
    ui.ask.mockResolvedValueOnce(false);
    await flip('Deliver messages', false);
    expect(writes()).toEqual([]);
    await open('queues', 'queues', queue('invoices'), 'settings');
    ui.ask.mockClear();
    await flip('Deliver messages', true);
    await settled();
    expect(ui.ask).not.toHaveBeenCalled();
    expect(writes()).toEqual([{ PATCH: { settings: { delivery_paused: false } } }]);
  });
  it('take events of Cloudflare', async () => {
    const id = queue('audit-events');
    expect(await open('queues', 'queues', id, 'events')).toMatch(/Failed builds of the gateway Builds of a Worker api-gateway Build failed, Build canceled .*Mails that came back Email sending mail\.example\.com Message bounced/);
    await press('Add subscription');
    expect(await save()).toContain('Enter a name.');
    await fill('Name', 'Runs that failed');
    await fill('From', 'workflows.workflow');
    expect(await save()).toContain('Choose the workflow.');
    await fill('Workflow', 'refunds');
    expect(await save()).toBeNull();
    expect(writes()).toEqual([{ POST: { name: 'Runs that failed', enabled: true, source: { type: 'workflows.workflow', workflow_name: 'refunds' }, events: ['instance.queued', 'instance.started', 'instance.paused', 'instance.completed', 'instance.errored', 'instance.terminated'], destination: { type: 'queues.queue', queue_id: id } } }]);
  });
  it('do not lose the events that somebody else chose for the same subscription', async () => {
    await open('queues', 'queues', queue('audit-events'), 'events');
    await press('Edit New and deleted buckets');
    const box = () => ui.drawn.filter(({ type, props }) => type === 'input' && props.type === 'checkbox').map(({ props }) => props as Row).find((p) => p.checked)!;
    box().onChange();
    await show();
    mock.db.subscriptions.find((s: Row) => s.name === 'New and deleted buckets').events = ['bucket.created'];
    expect(await save()).toContain('changed elsewhere after you opened it');
    await client.refetchQueries();
    await show();
    expect(await save()).toContain('changed elsewhere after you opened it');
    expect(writes()).toEqual([]);
  });
  it('explain a missing permission once', async () => {
    refused = (req) => req.path === '/graphql';
    expect(await open('queues', 'queues', queue('emails'))).toMatch(/Account Analytics/);
  });
});

describe('Durable Objects', () => {
  const chat = space('ChatRoom');
  it('show in the list what each class does', async () => {
    const out = await open('durable-objects', 'durable-objects');
    expect(out).not.toMatch(ODD);
    expect(out).toMatch(/Requests today .*Time awake today .*Rows written today .*Stored with SQLite/);
  });
  it('have figures for a class and for one object', async () => {
    const all = await open('durable-objects', 'durable-objects', chat);
    expect(all).not.toMatch(ODD);
    for (const part of ['Requests', 'Time of a request', 'Time awake', 'Memory', 'Stored data', 'WebSocket messages', 'Objects with the most requests lobby']) expect(all).toContain(part);
    const one = await open('durable-objects', 'durable-objects', chat, 'metrics', 'none:lobby');
    expect(one).not.toMatch(ODD);
    expect(one).toContain('CPU time');
    expect(one).not.toContain('Stored data');
    expect(await open('durable-objects', 'durable-objects', chat, 'metrics', 'none:nobody')).toContain('This object did nothing in this period');
  });
  it('show the older storage in its own words', async () => {
    const old = space('JobCoordinatorForLargeUploads');
    expect(await open('durable-objects', 'durable-objects', old)).toContain('Read, in units of 4 kB');
    expect(await open('durable-objects', 'durable-objects', old, 'data', 'none:lobby')).toContain('cannot be read from outside');
  });
  it('are not asked anything until a person wants to look inside', async () => {
    expect(await open('durable-objects', 'durable-objects', chat, 'data', 'none:lobby')).toMatch(/A sleeping object wakes up.*audit log/);
    expect(writes()).toEqual([]);
    const out = await press('Open its data');
    expect(out).toMatch(/drafts.*latest.*members.*messages/);
    expect(writes()[0]).toEqual({ POST: { durable_object_name: 'lobby', jurisdiction: 'none', queries: [{ sql: expect.stringContaining('sqlite_master') }] } });
    expect(await press('messages')).toMatch(/Good morning.*20 bytes: 89 50 4e 47.*Rows 1 to 50/);
    expect(await press('Next')).toContain('Rows 51 to 100');
  });
  it('change data only after it was allowed and confirmed', async () => {
    await open('durable-objects', 'durable-objects', chat, 'data', 'none:support-team');
    await press('Open its data');
    named('SQL')!.onClick();
    // What the table remembered belongs to other places now.
    ui.state.values.length = ui.state.values.indexOf('sql') + 3;
    await show();
    const type = (sql: string) => { (ui.drawn.findLast(({ props }) => props && 'onRun' in props)!.props as Row).onChange(sql); return show(); };
    await type("DELETE FROM messages WHERE member = 'ben'");
    mock.log.length = 0;
    expect(await press('Run')).toContain('Turn on “Allow changes” first');
    await flip('Allow changes', true);
    ui.ask.mockResolvedValueOnce(false);
    await press('Run');
    expect(writes()).toEqual([]);
    await press('Run');
    await vi.waitFor(async () => expect(await show()).toMatch(/Result .* rows written.*The change was made/));
    expect(ui.ask).toHaveBeenCalledTimes(2);
    await type('SELECT missing FROM members');
    await press('Run');
    await vi.waitFor(async () => expect(await show()).toContain('no such column: missing'));
    expect(ui.ask).toHaveBeenCalledTimes(2);
  });
  it('are found by name in a place, or by ID', async () => {
    await open('durable-objects', 'durable-objects', chat, 'objects');
    const find = () => (ui.drawn.findLast(({ type, props }) => type === 'form' && props.className === 'cx-find')!.props as Row).onSubmit({ preventDefault() {} });
    await fill('Name or ID', 'lobby');
    await fill('Place', 'eu');
    find();
    expect(ui.go).toHaveBeenLastCalledWith('durable-objects', 'durable-objects', chat, 'data', 'eu:lobby');
    await fill('Name or ID', ` ${'AB'.repeat(32)} `);
    find();
    expect(ui.go).toHaveBeenLastCalledWith('durable-objects', 'durable-objects', chat, 'data', 'ab'.repeat(32));
  });
});

describe('containers', () => {
  const id = (name: string) => SEEDS['containers/containers'].find((c: Row) => c.name === name)!.id as string;
  const video = id('video-transcoder');
  it('show how much of their size they use, and warn before it is too small', async () => {
    const out = await open('containers', 'containers', video);
    expect(out).not.toMatch(ODD);
    for (const part of ['Health Healthy', 'CPU', '95 of 100 measurements are lower', 'of what it has', 'Disk', 'Network', 'CPU time that is billed', 'Memory that is billed', 'Instances with the most CPU time', 'Where they ran', 'came close to the end of its memory']) expect(out).toContain(part);
    expect(await open('containers', 'containers', id('pdf-renderer'))).not.toContain('came close');
    expect(await open('containers', 'containers', id('code-sandbox-for-support-engineers'))).toContain('Nothing ran in this period');
  });
  it('open one instance', async () => {
    const list = await open('containers', 'containers', video, 'instances');
    expect(list).toMatch(/job-2026-12-video-of-the-winter-party .*Running/);
    await press('job-2026-12-video-of-the-winter-party');
    const [, , , , instance] = ui.go.mock.lastCall!;
    expect(ui.go).toHaveBeenLastCalledWith('containers', 'containers', video, 'instances', instance);
    const one = await open('containers', 'containers', video, 'instances', instance);
    expect(one).not.toMatch(ODD);
    expect(one).toMatch(/State Running .*Place sin02 .*It never stopped.*CPU/);
    expect(one).not.toContain('Instances with the most CPU time');
  });
  it('show what they wrote, found by the ID of the container', async () => {
    const out = await open('containers', 'containers', video, 'logs');
    expect(out).not.toMatch(ODD);
    expect(out).toMatch(/Job started.*lines?\. Cloudflare keeps them for 7 days/);
    const [query] = mock.log.filter((r) => r.path.endsWith('/telemetry/query'));
    expect(query.body).toMatchObject({ view: 'events', dry: true, parameters: { datasets: ['containers'], needle: { value: video } } });
    expect(await open('containers', 'containers', id('legacy-importer'), 'logs')).toContain('This container does not keep its logs.');
    refused = (req) => req.path.endsWith('/telemetry/query');
    expect(await open('containers', 'containers', video, 'logs')).toContain('Workers Observability');
  });
});

describe('workflows', () => {
  const ORDER = 'order-fulfilment', runs = () => mock.db.products.get(`workflows/${ORDER}/instances`) as Row[];
  it('show in the list how many runs there were', async () => {
    const out = await open('workflows', 'workflows');
    expect(out).not.toMatch(ODD);
    expect(out).toMatch(/Runs, 30 days .*Failed runs, 30 days .*Steps today .*Workers Free: 3,000 a day/);
  });
  it('have figures, and lists that lead to single runs', async () => {
    const out = await open('workflows', 'workflows', ORDER, ':metrics');
    expect(out).not.toMatch(ODD);
    for (const part of ['Runs started', 'Runs that ended', 'Time of a run', 'Steps', 'Failed attempts', 'CPU time', 'Longest complete runs']) expect(out).toContain(part);
    expect(await open('workflows', 'workflows', 'refunds', ':metrics')).toContain('Nothing ran in this period');
  });
  it('stop and delete many runs at once, each only where it is possible', async () => {
    expect(await open('workflows', 'workflows', ORDER)).toContain('Runs');
    const all = runs().length, open_ = runs().filter((r) => !['complete', 'errored', 'terminated'].includes(r.status)).map((r) => r.id);
    const everything = () => { (ui.drawn.findLast(({ props }) => props?.['aria-label'] === 'Select all runs in the list')!.props as Row).onChange(); return show(); };
    expect(await everything()).toContain(`${all} selected`);
    await press(`Stop ${open_.length} runs`);
    await settled();
    expect(ui.ask.mock.lastCall![0].body).toMatch(/cannot be resumed.*have ended already/);
    expect(writes()).toEqual([{ POST: open_ }]);
    expect(runs().filter((r) => r.status === 'running')).toEqual([]);
    await client.refetchQueries();
    await show();
    await everything();
    mock.log.length = 0;
    await press(`Delete ${all} runs`);
    await settled();
    expect(writes()).toEqual([{ POST: { instances: expect.arrayContaining(open_) } }]);
    expect(runs()).toEqual([]);
  });
  it('load further runs, and send the chosen order and status to Cloudflare', async () => {
    await open('workflows', 'workflows', ORDER);
    const first = runs()[0];
    runs().push(...Array.from({ length: 180 }, (_, i) => ({ ...first, id: `many-${i}`, status: 'complete', created_on: new Date(Date.now() - (i + 20) * 86_400_000).toISOString() })));
    client.clear();
    expect(await show()).toContain('100+');
    await press('Load more');
    await vi.waitFor(async () => expect(await show()).toContain(`${runs().length} loaded`));
    mock.log.length = 0;
    const choose = (label: string, value: string) => { (ui.drawn.findLast(({ type, props }) => type === 'select' && props['aria-label'] === label)!.props as Row).onChange({ target: { value } }); return show(); };
    await choose('Order of the runs', 'asc');
    await choose('Show runs with this status', 'paused');
    expect(await choose('Show runs of this period', '1')).toContain('No run matches');
    expect(mock.log.findLast((r: Row) => r.path.endsWith('/instances'))!.query).toMatchObject({ status: 'paused', direction: 'asc', date_start: expect.stringMatching(/^\d{4}-.*Z$/) });
  });
  it('are drawn as a diagram', async () => {
    const out = await open('workflows', 'workflows', ORDER, ':diagram');
    expect(out).not.toMatch(ODD);
    expect(out).toMatch(/load the order .*Tries this charge the card .*If something in it fails tell the customer.*Ends here .*Waits for 1 minute .*If order\.total &gt; 500.*Waits for the event order-approved, at most 30 days .*Otherwise.*At the same time Goes on when all of them are done pack A function of the code make the packing list.*Repeats/);
    expect(await open('workflows', 'workflows', 'nightly-export', ':diagram')).toContain('workflows in Python yet');
  });
  it('keep ended runs as long as somebody wants', async () => {
    const out = await open('workflows', 'workflows', ORDER, ':settings');
    expect(out).toMatch(/50 2,000 3 days, failed ones 14 days .*Keep ended runs, for all workflows .*7 days, failed ones 14 days/);
    await press('Change time');
    await fill('Complete and stopped runs', '31');
    expect(await save()).toContain('Enter a whole number of days from 1 to 30.');
    await fill('Complete and stopped runs', '2');
    ui.ask.mockResolvedValueOnce(false);
    await save();
    expect(writes()).toEqual([]);
    expect(await save()).toBeNull();
    expect(writes()).toEqual([{ PATCH: { default_retention: { success_retention: 172_800_000, error_retention: 1_209_600_000 } } }]);
  });
  it('are not deleted earlier without a question if no time was set', async () => {
    mock.db.kept = {};
    expect(await open('workflows', 'workflows', ORDER, ':settings')).toContain('Default of your plan');
    expect(await press('Change time')).toContain('for 30 if the workflow was made before 10 September 2026');
    // Nothing is entered beforehand, because the app does not know the time.
    expect(await save()).toContain('Enter a whole number of days from 1 to 30.');
    await fill('Complete and stopped runs', '14');
    await fill('Failed runs', '30');
    ui.ask.mockResolvedValueOnce(false);
    await save();
    expect(ui.ask.mock.calls[0][0].body).toContain('keep ended runs for 30 days so far');
    expect(writes()).toEqual([]);
    // Somebody else set a time meanwhile, and the page loads it again after the error.
    mock.db.kept = { default_retention: { success_retention: 86_400_000, error_retention: 86_400_000 } };
    expect(await save()).toContain('changed elsewhere after you opened it');
    await client.refetchQueries();
    await show();
    expect(await save()).toContain('changed elsewhere after you opened it');
    expect(writes()).toEqual([]);
  });
});

describe('messages that were sent', () => {
  const asked = () => mock.log.filter((r: Row) => r.path === '/graphql' && r.body.query.includes('EmailMessages')).map((r: Row) => r.body);
  it('come page by page', async () => {
    expect(await open('email', 'messages')).toMatch(/Messages 7 .*7 messages in the last 7 days/);
    const out = await press('30 days');
    expect(out).not.toMatch(ODD);
    expect(out).toMatch(/Messages \d+\+ .*the newest of this period/);
    const rows = () => ui.drawn.filter(({ type }) => type === 'tr').length, before = rows();
    mock.log.length = 0;
    await press('Load older ones');
    await vi.waitFor(async () => { await show(); expect(rows()).toBeGreaterThan(before); });
    const [older] = asked();
    expect(Date.parse(older.variables.until)).toBeGreaterThan(Date.parse(older.variables.since));
  });
  it('are looked for by Cloudflare', async () => {
    await open('email', 'messages');
    const change = (filters: unknown[]) => { (ui.drawn.findLast(({ props }) => Array.isArray(props?.fields) && Array.isArray(props?.value))!.props as Row).onChange(filters); return show(); };
    expect(await change([{ field: 'status', op: 'is', value: 'rejected' }])).toMatch(/gone@example\.net .*Suppressed .*A message can come to another state later/);
    expect(asked().at(-1)).toMatchObject({ variables: { f0: 'rejected' } });
    expect(await change([{ field: 'to', op: 'has', value: 'nobody-has-this' }])).toContain('No message matches');
  });
});
