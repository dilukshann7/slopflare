import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { QueryClient, type QueryFunction, type QueryKey } from '@tanstack/react-query';
import { isValidElement, type ReactElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { CloudflareClient } from '../../src/main/client';
import type { Row } from '../../src/renderer/src/lib/resource';
import { startMock, TOKEN } from '../mock/server.mjs';

/**
 * Runs one component of a page without a window: its state stays between two draws, its answers come from the mock server, and the test
 * presses what it drew. Only what the component itself returns is drawn, not the components inside.
 */
const run = vi.hoisted(() => ({ cells: [] as unknown[], at: 0, effects: [] as (() => void)[], client: undefined as unknown, account: undefined as unknown, asked: [] as { body: unknown }[], wanted: new Map<string, { queryKey: unknown; queryFn: unknown }>() }));
vi.mock('react', async (load) => {
  const cell = <T,>(first: () => T) => { const i = run.at++; if (i >= run.cells.length) run.cells.push(first()); return i; };
  const useState = (first: unknown) => {
    const i = cell(() => (typeof first === 'function' ? first() : first));
    return [run.cells[i], (next: unknown) => { run.cells[i] = typeof next === 'function' ? next(run.cells[i]) : next; }];
  };
  const useEffect = (effect: () => unknown, deps?: unknown[]) => {
    const i = cell(() => undefined), old = run.cells[i] as unknown[] | undefined;
    if (!old || !deps || deps.some((d, n) => !Object.is(d, old[n]))) run.effects.push(() => { expect([undefined, 'function']).toContain(typeof effect() === 'function' ? 'function' : undefined); });
    run.cells[i] = deps ?? [];
  };
  return { ...(await load<object>()), useState, useEffect, useRef: (first: unknown) => run.cells[cell(() => ({ current: first }))], useContext: () => run.account, useId: () => 'id' };
});
vi.mock('@tanstack/react-query', async (load) => ({
  ...(await load<object>()),
  useQueryClient: () => run.client,
  useQuery: ({ queryKey, queryFn, initialData, enabled = true }: { queryKey: QueryKey; queryFn: unknown; initialData?: unknown; enabled?: boolean }) => {
    const client = run.client as QueryClient;
    if (initialData !== undefined && client.getQueryData(queryKey) === undefined) client.setQueryData(queryKey, initialData);
    else if (enabled && typeof queryFn === 'function') run.wanted.set(JSON.stringify(queryKey), { queryKey, queryFn });
    return { data: client.getQueryData(queryKey), error: null, refetch: () => {} };
  },
  useMutation: ({ mutationFn, onSuccess, onError }: { mutationFn: (v: unknown) => Promise<unknown>; onSuccess: (r: unknown, v: unknown) => void; onError: (e: Error, v: unknown) => void }) => {
    const mutateAsync = async (v: unknown) => { try { onSuccess(await mutationFn(v), v); } catch (e) { onError(e as Error, v); throw e; } };
    return { isPending: false, error: null, reset: () => {}, mutateAsync, mutate: (v: unknown) => { void mutateAsync(v).catch(() => {}); } };
  },
}));
vi.mock('../../src/renderer/src/lib/route', () => ({ useRoute: () => ['home'], go: () => {} }));
vi.mock('../../src/renderer/src/ui/kit', async (load) => ({ ...(await load<object>()), ask: async (question: { body: unknown }) => { run.asked.push(question); return false; } }));

type Mock = Awaited<ReturnType<typeof startMock>>;
type Element = ReactElement<Record<string, never>>;
let mock: Mock, cloudflare: CloudflareClient, client: QueryClient;
beforeAll(async () => {
  mock = await startMock();
  cloudflare = new CloudflareClient(() => TOKEN, mock.base);
  run.account = mock.db.accounts[0];
  (globalThis as Row).window = { slopflare: { request: (req: Parameters<CloudflareClient['request']>[0]) => cloudflare.request(req), onUpload: () => () => {} } };
});
afterAll(() => mock.close());
beforeEach(() => { client = new QueryClient(); run.client = client; });

/** Everything that was drawn, also what is handed over in properties other than the children. */
function* parts(node: unknown): Generator<Element> {
  if (Array.isArray(node)) for (const child of node) yield* parts(child);
  else if (isValidElement(node)) { yield node as Element; for (const value of Object.values((node as Element).props)) yield* parts(value); }
}
const text = (node: ReactNode): string => (Array.isArray(node) ? node.map(text).join('') : isValidElement(node) ? text((node as Element).props.children) : ['string', 'number'].includes(typeof node) ? String(node) : '');

/** Opens a component, or what a component stands for until one of the page itself is reached. */
async function open({ type, props }: Element) {
  run.cells = [];
  run.wanted.clear();
  const draw = () => { run.at = 0; run.effects = []; const tree = (type as (props: unknown) => ReactNode)(props); run.effects.forEach((effect) => effect()); return tree; };
  let tree = draw();
  const load = async (again = false) => {
    for (const [, { queryKey, queryFn }] of run.wanted) if (again || client.getQueryData(queryKey as QueryKey) === undefined) await client.fetchQuery({ queryKey: queryKey as QueryKey, queryFn: queryFn as QueryFunction, staleTime: 0 });
    tree = draw();
  };
  await load();
  const all = () => [...parts(tree)];
  return {
    load, redraw: () => { tree = draw(); }, all,
    root: () => tree as Element,
    button: (label: string) => all().find((e) => typeof e.props.onClick === 'function' && text(e).trim() === label)!.props as unknown as { onClick: () => unknown },
    /** What is inside of a field, by its label. */
    field: (label: string) => (all().find((e) => e.props.label === label)!.props.children as unknown as ReactElement<{ value: string; onChange: (e: { target: { value: string } }) => void }>).props,
    form: () => all().find((e) => 'send' in e.props)?.props as unknown as { title: string; row: Row; body: (form: Row) => Row; send: (body: Row) => Promise<unknown> } | undefined,
  };
}
/** What a card shows once its answer is there. */
const answered = (page: { all: () => Element[] }) => { const { query, children } = page.all().find((e) => 'query' in e.props)!.props as unknown as { query: { data: unknown }; children: (data: unknown) => Element }; return children(query.data); };
const named = (node: unknown, name: string) => [...parts(node)].find((e) => typeof e.type === 'function' && e.type.name === name)!;
/** Lets one test answer some requests itself. */
async function answering(answer: (req: Parameters<CloudflareClient['request']>[0]) => object | undefined, act: () => Promise<void>) {
  const bridge = (globalThis as Row).window.slopflare, { request } = bridge;
  bridge.request = async (req: Parameters<CloudflareClient['request']>[0]) => answer(req) ?? request(req);
  try { await act(); } finally { bridge.request = request; }
}
const element = async (file: string, name: string, props: Row = {}) => ({ type: (await import(`../../src/renderer/src/pages/${file}.tsx`))[name], props }) as unknown as Element;

describe('an item that somebody else changes while its form is open', () => {
  it.each([
    ['a profile of the user', 'dlp', 'DataLossPrevention', 'profiles', () => mock.db.zerotrust.profiles.find((p: Row) => p.type === 'custom'), { name: 'Cards 2' }, { allowed_match_count: 0, confidence_threshold: 'high' }],
    ['a profile of Cloudflare', 'dlp', 'DataLossPrevention', 'profiles', () => mock.db.zerotrust.profiles.find((p: Row) => p.type === 'predefined'), { allowed_match_count: '1' }, { confidence_threshold: 'medium' }],
    ['a device test', 'device-tests', 'DeviceTests', 'tests', () => mock.db.zerotrust.tests[0], { name: 'Wiki 2' }, { interval: '1h0m0s' }],
  ])('is not overwritten, however often Save is pressed: %s', async (_what, file, name, tab, find, mine, theirs) => {
    const { toForm } = await import('../../src/renderer/src/lib/resource');
    // The mock makes its data with the first question.
    await cloudflare.request({ path: `/accounts/${mock.db.accounts[0].id}/dlp/settings` });
    const item = find(), before = structuredClone(item), id = item.id ?? item.test_id;
    const page = await open((await open(await element(file, name, { tab, id }))).root());
    page.button('Edit').onClick();
    page.redraw();
    const { row, body } = page.form()!, fields = page.all().find((e) => 'send' in e.props)!.props.fields as never;
    const form = { ...toForm(fields, row), ...mine };
    Object.assign(item, theirs);
    for (const loaded of [false, true, true]) {
      // Coming back to the window loads the list again.
      if (loaded) await page.load(true);
      await expect(page.form()!.send(page.form()!.body(form))).rejects.toThrow('changed elsewhere');
      page.redraw();
    }
    expect(page.form()!.row).toEqual(before);
    expect(item).toMatchObject(theirs);
    // The saved item is the one that the form showed.
    Object.assign(item, structuredClone(before));
    await page.form()!.send(body(form));
    page.redraw();
    expect(page.form()).toBeUndefined();
    expect(find()).toMatchObject('name' in mine ? { name: mine.name } : { allowed_match_count: 1 });
  });
});

describe('the form of a trace', () => {
  const type = (page: Awaited<ReturnType<typeof open>>, label: string, value: string) => page.field(label).onChange({ target: { value } });
  it('has every new value at once, and does not lose one of two quick changes', async () => {
    const page = await open(await element('trace', 'Trace'));
    const url = page.field('Address'), bot = page.field('Bot score');
    url.onChange({ target: { value: 'https://example.com/login' } });
    bot.onChange({ target: { value: '7' } });
    page.redraw();
    expect([page.field('Address').value, page.field('Bot score').value]).toEqual(['https://example.com/login', '7']);
  });
  it('is still there on the way back', async () => {
    const page = await open(await element('trace', 'Trace'));
    type(page, 'Address', 'https://example.com/a');
    page.redraw();
    const again = await open(await element('trace', 'Trace'));
    expect(again.field('Address').value).toBe('https://example.com/a');
  });
});

describe('the schedule of a speed test', () => {
  const frequency = async (base: string, url: string) => ((await cloudflare.request<Row[]>({ path: `${base}/pages` })).result ?? []).find((p) => p.url === url)?.scheduleFrequency;
  /** The dialog for a page of a domain on the Free plan, which may only repeat tests every week. */
  async function dialog() {
    const zone = mock.db.zones[1], base = `/zones/${zone.id}/speed_api`, tab = await open(await element('zone-speed', 'SpeedTab', { zone }));
    const custom = (tab.root().props as unknown as { custom: { id: string; show: () => Element }[] }).custom;
    const list = await open(custom.find((c) => c.id === 'tests')!.show());
    const page = { url: zone.name, region: { label: 'Iowa, USA', value: 'us-central1' }, scheduleFrequency: 'WEEKLY' };
    const table = [...parts((list.all().filter((e) => 'query' in e.props).at(-1)!.props.children as unknown as (pages: object[]) => ReactNode)([page]))].find((e) => 'schedule' in e.props)!;
    (table.props.schedule as unknown as (p: object) => void)(page);
    list.redraw();
    const form = await open(named(list.root(), 'ScheduleDialog'));
    return { base, zone, form, choose: (value: string) => { form.field('Test this page').onChange({ target: { value } }); form.redraw(); }, outer: () => form.root().props as unknown as { onSubmit: () => void; footer: ReactNode }, blocked: () => [...parts(form.root().props.footer)].find((e) => e.props.type === 'submit')!.props.disabled };
  }
  it('stays if Cloudflare refuses another one', async () => {
    const { base, zone, choose, outer } = await dialog();
    await cloudflare.request({ method: 'POST', path: `${base}/schedule/${zone.name}`, query: { region: 'us-central1', frequency: 'WEEKLY' } });
    expect(await frequency(base, zone.name)).toBe('WEEKLY');
    choose('DAILY');
    outer().onSubmit();
    // The first one, the refused one, and the first one again.
    const sent = () => mock.log.filter((l: Row) => l.path.includes('/schedule/')).map((l: Row) => [l.method, l.query.frequency]);
    await vi.waitFor(() => expect(sent()).toEqual([['POST', 'WEEKLY'], ['DELETE', undefined], ['POST', 'DAILY'], ['POST', 'WEEKLY']]));
    await vi.waitFor(async () => expect(await frequency(base, zone.name)).toBe('WEEKLY'));
    await cloudflare.request({ method: 'DELETE', path: `${base}/schedule/${zone.name}`, query: { region: 'us-central1' } });
  });
  it('can be chosen again if it is gone', async () => {
    const { choose, outer, blocked, form } = await dialog();
    expect(blocked()).toBe(true);
    await answering(({ method }) => (method === 'POST' ? { ok: false, status: 500, errors: [{ message: 'Try again later' }], result: null } : method === 'DELETE' ? { ok: true, status: 200, errors: [], result: {} } : undefined), async () => {
      choose('DAILY');
      outer().onSubmit();
      await vi.waitFor(() => {
        form.redraw();
        choose('WEEKLY');
        expect(blocked()).toBe(false);
      });
    });
  });
});

describe('devices', () => {
  it('show their state small enough for a narrow tile', async () => {
    const path = `/accounts/${mock.db.accounts[0].id}/dex/fleet-status/devices`, to = new Date(), from = new Date(to.getTime() - 3_600_000);
    const { result } = await cloudflare.request<Row[]>({ path, query: { from: from.toISOString(), to: to.toISOString(), page: 1 } });
    const page = await open((await open(await element('device-tests', 'DeviceTests', { tab: 'devices', id: result!.find((d) => d.status === 'connecting')!.deviceId }))).root());
    const tiles = [...parts(answered(page))].filter((e) => 'label' in e.props && 'value' in e.props).map((e) => renderToStaticMarkup(e));
    expect(tiles.find((t) => t.includes('Client'))).toMatch(/zt-word"><span class="badge[^>]*>Connecting</);
    expect(tiles.find((t) => t.includes('Network'))).toContain('zt-word');
  });
  it('say it when there are more than the list holds', async () => {
    const fleet = await open(named((await open(await element('device-tests', 'DeviceTests', { tab: 'devices' }))).root(), 'Fleet'));
    // Cloudflare may list a device more than once.
    const batch = Array.from({ length: 50 }, (_, i) => ({ deviceId: String(i), deviceName: `Laptop ${i}`, platform: 'mac', version: '1', status: 'connected', colo: 'FRA', timestamp: '2026-01-01 00:00:00+00' }));
    await answering(({ path }) => (path.endsWith('/fleet-status/devices') ? { ok: true, status: 200, errors: [], result: batch } : undefined), async () => {
      const list = await open(named(answered(fleet), 'DeviceList'));
      expect(text(list.root().props.title)).toBe('Devices in the last hour50+');
      expect(text(list.root())).toContain('Only 50 devices are listed here.');
    });
  });
});

describe('a scanned page', () => {
  it('is opened only after its real host was named', async () => {
    const { readScan } = await import('../../src/renderer/src/lib/scan');
    const report = await open(await element('url-scanner', 'UrlScanner', { id: 'x' }));
    client.setQueryData(['url-scan', mock.db.accounts[0].id, 'x'], { scan: readScan({ task: { url: 'https://paypal.com@evil.example/' } }) });
    const details = await open(answered(await open(report.root())));
    await details.button('Open page').onClick();
    expect(text(run.asked.at(-1)!.body as ReactNode)).toContain('This opens evil.example.');
  });
});
