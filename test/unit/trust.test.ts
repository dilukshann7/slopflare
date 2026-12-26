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
const run = vi.hoisted(() => ({ cells: [] as unknown[], at: 0, effects: [] as (() => void)[], client: undefined as unknown, account: undefined as unknown, asked: [] as { body: unknown }[], yes: false, ended: [] as string[], said: [] as string[], failed: new Map<string, unknown>(), wanted: new Map<string, { queryKey: unknown; queryFn: unknown }>() }));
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
  return { ...(await load<object>()), useState, useEffect, useMemo: (make: () => unknown) => make(), useRef: (first: unknown) => run.cells[cell(() => ({ current: first }))], useContext: () => run.account, useId: () => 'id', useSyncExternalStore: (_watch: unknown, now: () => unknown) => now() };
});
vi.mock('@tanstack/react-query', async (load) => ({
  ...(await load<object>()),
  useQueryClient: () => run.client,
  useQuery: ({ queryKey, queryFn, initialData, enabled = true }: { queryKey: QueryKey; queryFn: unknown; initialData?: unknown; enabled?: boolean }) => {
    const client = run.client as QueryClient;
    if (initialData !== undefined && client.getQueryData(queryKey) === undefined) client.setQueryData(queryKey, initialData);
    else if (enabled && typeof queryFn === 'function') run.wanted.set(JSON.stringify(queryKey), { queryKey, queryFn });
    return { data: client.getQueryData(queryKey), error: run.failed.get(JSON.stringify(queryKey)) ?? null, refetch: () => {} };
  },
  useInfiniteQuery: ({ queryKey }: { queryKey: QueryKey }) => ({ data: (run.client as QueryClient).getQueryData(queryKey), error: null }),
  useMutation: ({ mutationFn, onSuccess, onError }: { mutationFn: (v: unknown) => Promise<unknown>; onSuccess: (r: unknown, v: unknown) => unknown; onError: (e: Error, v: unknown) => void }) => {
    const mutateAsync = async (v: unknown) => { try { await onSuccess(await mutationFn(v), v); run.ended.push('done'); } catch (e) { onError(e as Error, v); run.ended.push((e as Error).message); throw e; } };
    return { isPending: false, error: null, reset: () => {}, mutateAsync, mutate: (v: unknown) => { void mutateAsync(v).catch(() => {}); } };
  },
}));
vi.mock('../../src/renderer/src/lib/route', () => ({ useRoute: () => ['home'], go: () => {} }));
vi.mock('../../src/renderer/src/lib/leave', () => ({ useLeaveGuard: () => ({ current: false }), leave: () => {} }));
vi.mock('../../src/renderer/src/ui/toast', () => ({ toast: { ok: (text: string) => run.said.push(text), error: (text: string) => run.said.push(text) } }));
vi.mock('../../src/renderer/src/ui/kit', async (load) => ({ ...(await load<object>()), ask: async (question: { body: unknown }) => { run.asked.push(question); return run.yes; } }));

type Mock = Awaited<ReturnType<typeof startMock>>;
type Element = ReactElement<Record<string, never>>;
let mock: Mock, cloudflare: CloudflareClient, client: QueryClient;
beforeAll(async () => {
  mock = await startMock();
  cloudflare = new CloudflareClient(() => TOKEN, mock.base);
  run.account = mock.db.accounts[0];
  (globalThis as Row).localStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {} };
  (globalThis as Row).window = { slopflare: { request: (req: Parameters<CloudflareClient['request']>[0]) => cloudflare.request(req), onUpload: () => () => {}, onDownload: () => () => {}, data: { onMove: () => () => {} } } };
});
afterAll(() => mock.close());
beforeEach(() => { client = new QueryClient(); run.client = client; run.yes = false; run.ended = []; run.said = []; run.failed.clear(); });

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
/** A window of a page. What it was given can change while it is open, as it does when the page loads its data again. */
async function windowOf(node: unknown, name: string) {
  const { type, props } = named(node, name), given: Row = { ...props, onClose: vi.fn() };
  const own = await open({ type, props: given } as unknown as Element);
  mock.log.length = 0;
  return {
    ...own, given,
    meanwhile: (change: Row) => { Object.assign(given, change); own.redraw(); },
    type: (label: string, value: unknown) => { const field = own.all().find((e) => String(e.props.label).startsWith(label)); ([...parts(field)].find((e) => typeof e.props.onChange === 'function')!.props.onChange as unknown as (v: unknown) => void)(typeof value === 'string' ? { target: { value } } : value); own.redraw(); },
    save: () => (own.root().props.onSubmit as unknown as () => unknown)(),
    blocked: () => [...parts(own.root().props.footer)].find((e) => e.props.type === 'submit')!.props.disabled as unknown as boolean,
  };
}
const writes = () => mock.log.filter((l: Row) => l.method !== 'GET').map((l: Row) => `${l.method} ${l.path.split('/').slice(3).join('/')}`);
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

describe('a window whose page loads its data again', () => {
  const pressed = async (page: Awaited<ReturnType<typeof open>>, label: string, name: string) => { page.button(label).onClick(); page.redraw(); return windowOf(page.root(), name); };
  const look = async () => pressed(await open(await element('access-pages', 'LoginLook')), 'Change the look', 'LookDialog');
  it('does not write over another look of the sign-in page', async () => {
    const dialog = await look(), { organization } = mock.db.access, before = organization.login_design;
    dialog.type('Text at the top', 'Welcome');
    organization.login_design = { ...before, footer_text: 'Changed elsewhere' };
    dialog.meanwhile({ look: organization.login_design });
    dialog.save();
    await vi.waitFor(() => expect(run.ended).toEqual([expect.stringContaining('changed elsewhere')]));
    expect(writes()).toEqual([]);
    organization.login_design = before;
  });
  it('does not write over other alerts or another HSTS', async () => {
    const [zone] = mock.db.zones;
    const alerts = await pressed(await open(await element('ct-alerts', 'CertificateAlerts', { zone })), 'Set up alerts', 'AlertDialog');
    alerts.type('Email addresses', 'ana@example.com');
    const theirs = { enabled: true, emails: ['kit@example.net'] };
    await cloudflare.request({ method: 'PATCH', path: `/zones/${zone.id}/ct/alerting`, body: theirs });
    alerts.meanwhile({ now: theirs });
    alerts.save();
    await vi.waitFor(() => expect(run.ended).toEqual([expect.stringContaining('changed elsewhere')]));

    const tab = await open(await element('zone-ssl', 'Ssl', { zone })), { custom } = tab.root().props as unknown as { custom: { show: () => Element }[] };
    const hsts = await pressed(await open(named((await open(custom[0].show())).root(), 'Hsts')), 'Set up HSTS', 'HstsDialog');
    hsts.type('Send the HSTS header', false);
    const other = { enabled: true, max_age: 2_592_000, include_subdomains: true, preload: false, nosniff: false };
    await cloudflare.request({ method: 'PATCH', path: `/zones/${zone.id}/settings/security_header`, body: { value: { strict_transport_security: other } } });
    hsts.meanwhile({ now: other });
    mock.log.length = 0;
    hsts.save();
    await vi.waitFor(() => expect(run.ended.slice(1)).toEqual([expect.stringContaining('changed elsewhere')]));
    expect(writes()).toEqual([]);
  });
  it('closes without a request if nothing was typed', async () => {
    const [[node], [tunnel]] = await Promise.all(['warp_connector', 'cfd_tunnel'].map(async (kind) => (await cloudflare.request<Row[]>({ path: `/accounts/${mock.db.accounts[0].id}/${kind}` })).result!));
    const inner = async (file: string, name: string, id: string, part: string) => open(named((await open((await open(await element(file, name, { id, tab: 'settings' }))).root())).root(), part));
    const check = async (dialog: Awaited<ReturnType<typeof windowOf>>, change: Row) => {
      dialog.meanwhile(change);
      await dialog.save();
      expect(dialog.given.onClose).toHaveBeenCalledOnce();
      expect(writes()).toEqual([]);
    };
    await check(await pressed(await open(await element('access-pages', 'SigningKeys')), 'Change how often', 'IntervalDialog'), { keys: { key_rotation_interval_days: 90 } });
    await check(await pressed(await inner('mesh', 'Mesh', node.id, 'NodeSettings'), 'Rename', 'NameDialog'), { node: { ...node, name: 'renamed-elsewhere' } });
    await check(await pressed(await inner('tunnels', 'Tunnels', tunnel.id, 'TunnelSettings'), 'Rename', 'NameDialog'), { tunnel: { ...tunnel, name: 'renamed-elsewhere' } });
  });
  it('offers to save only what was typed', async () => {
    const [{ id: account }] = mock.db.accounts, [{ id }] = (await cloudflare.request<Row[]>({ path: `/accounts/${account}/storage/kv/namespaces` })).result!;
    const name = await pressed(await open((await open(await element('kv', 'KV', { namespaceId: id }))).root()), 'Rename', 'NameDialog');
    name.meanwhile({ initial: 'renamed elsewhere' });
    expect(name.blocked()).toBe(true);
    name.type('Name', 'Mine');
    expect(name.blocked()).toBe(false);

    const catalog = await open(named((await open(await element('r2-catalog', 'DataCatalog', { target: { name: 'media', jurisdiction: 'default' } }))).root(), 'Catalog'));
    ([...parts(answered(catalog))].find((e) => text(e) === 'Change maintenance' && 'onClick' in e.props)!.props.onClick as unknown as () => void)();
    catalog.redraw();
    const maintenance = await windowOf(answered(catalog), 'MaintenanceDialog');
    maintenance.meanwhile({ now: { ...maintenance.given.now, compact: !maintenance.given.now.compact } });
    expect(maintenance.blocked()).toBe(true);
  });
  it('keeps the rule for all other addresses as it was opened', async () => {
    const [zone] = mock.db.zones;
    const rules = await open(named(answered(await open(await element('zone-email', 'Email', { zone }))), 'Rules'));
    const edit = () => [...parts(rules.all().filter((e) => 'query' in e.props).map((e) => (e.props as unknown as { query: { data: unknown }; children: (data: unknown) => unknown }).children((e.props as unknown as { query: { data: unknown } }).query.data)))].find((e) => e.props.label === 'Edit the rule for all other addresses')!;
    (edit().props.onClick as unknown as () => void)();
    rules.redraw();
    const { rule: before } = named(rules.root(), 'RuleDialog').props as unknown as { rule: Row };
    expect(before.matchers).toEqual([{ type: 'all' }]);
    const theirs = { ...before, name: 'Changed elsewhere' };
    client.setQueryData(['email', zone.id, 'catch-all'], theirs);
    rules.redraw();
    expect((named(rules.root(), 'RuleDialog').props as unknown as { rule: Row }).rule).toBe(before);
  });
  it('lets an old value of the look stay that Cloudflare took once', async () => {
    const { organization } = mock.db.access, before = organization.login_design;
    organization.login_design = { ...before, logo_path: 'http://example.com/logo.png' };
    const dialog = await look();
    dialog.type('Text at the top', 'Welcome');
    dialog.save();
    await vi.waitFor(() => expect(run.ended).toEqual(['done']));
    expect(organization.login_design).toMatchObject({ header_text: 'Welcome', logo_path: 'http://example.com/logo.png' });
    organization.login_design = before;
  });
});

describe('a draft on a page whose item somebody else changes', () => {
  const account = () => `/accounts/${mock.db.accounts[0].id}`;
  const press = (page: { all: () => Element[]; redraw: () => void }, label: string) => { (page.all().find((e) => e.props.label === label && 'onClick' in e.props)!.props.onClick as unknown as () => void)(); page.redraw(); };
  it('does not decide again who gets into an application, however often it is saved', async () => {
    run.yes = true;
    const { result } = await cloudflare.request<Row[]>({ path: `${account()}/access/apps` }), { id } = result!.find((a) => a.name === 'Admin panel')!, path = `${account()}/access/apps/${id}`;
    const get = async () => (await cloudflare.request<Row>({ path })).result!, before = await get(), names = (a: Row) => a.policies.map((p: Row) => p.name);
    const page = await windowOf(answered(await open(await element('access-app', 'AppPage', { id, tab: 'policies' }))), 'Policies'), [first, second] = names(before);
    press(page, `Move ${first} down`);
    expect(page.button('Save policies')).toBeDefined();
    // A colleague takes one policy out. The page loads the application again before anybody saves.
    await cloudflare.request({ method: 'PUT', path, body: { ...before, policies: before.policies.slice(1).map((p: Row, i: number) => ({ id: p.id, precedence: i + 1 })) } });
    page.meanwhile({ app: await get() });
    mock.log.length = 0;
    page.button('Save policies').onClick();
    await vi.waitFor(() => expect(run.ended).toEqual([expect.stringContaining('changed elsewhere')]));
    page.redraw();
    // The draft is gone, so there is nothing to save a second time.
    expect(page.all().some((e) => text(e) === 'Save policies')).toBe(false);
    expect(writes()).toEqual([]);
    expect(names(await get())).toEqual([second]);
    await cloudflare.request({ method: 'PUT', path, body: { ...before, policies: before.policies.map((p: Row, i: number) => ({ id: p.id, precedence: i + 1 })) } });
  });
  it('does not change a list of a profile that is no longer the one on the page', async () => {
    run.yes = true;
    const path = `${account()}/devices/policy`, lists = async () => (await cloudflare.request<Row[]>({ path: `${path}/exclude` })).result!, before = await lists();
    const tab = await open(await element('device-profile', 'ProfilePage', { id: 'default', tab: 'split-tunnels' })), tunnels = await open(named(answered(tab), 'SplitTunnels'));
    const page = await windowOf(answered(tunnels), 'Tunnels');
    page.button('Switch').onClick();
    page.redraw();
    const dialog = named(page.root(), 'SwitchDialog'), theirs = [...before, { address: '192.0.2.0/24', description: 'Added elsewhere' }];
    const send = (seen: Row[]) => (dialog.props as unknown as { send: (from: string, seen: Row[], to: string, next: Row[]) => Promise<void> }).send('exclude', seen, 'include', [{ host: 'example.com', description: '' }]);
    await cloudflare.request({ method: 'PUT', path: `${path}/exclude`, body: theirs });
    for (let i = 0; i < 2; i++) await expect(send(before)).rejects.toThrow('Close this window and open it again.');
    expect(await lists()).toEqual(theirs);
    await cloudflare.request({ method: 'PUT', path: `${path}/exclude`, body: before });
  });
});

describe('the codes of a device', () => {
  it('belong to somebody who is signed in, also if the sign-ins are loaded after the window has opened', async () => {
    const { result } = await cloudflare.request<Row[]>({ path: `/accounts/${mock.db.accounts[0].id}/devices/physical-devices` }), device = result![0], { CfError } = await import('../../src/renderer/src/lib/api');
    const page = await open(await element('device-page', 'DevicePage', { id: device.id }));
    page.button('Codes').onClick();
    page.redraw();
    const { query } = named(page.root(), 'CodesDialog').props as unknown as { query: { data: Row[] } }, dialog = await windowOf(page.root(), 'CodesDialog'), words = () => text(dialog.root()), shown = () => [...parts(dialog.root().props.footer)].some((e) => text(e) === 'Show the code');
    dialog.meanwhile({ query: { data: undefined, error: null } });
    expect([shown(), words().includes('Nobody is signed in')]).toEqual([false, false]);
    dialog.meanwhile({ query: { data: undefined, error: new CfError([{ message: 'No answer' }], 503) } });
    expect([shown(), words().includes('Nobody is signed in')]).toEqual([false, false]);
    dialog.meanwhile({ query });
    mock.log.length = 0;
    ([...parts(dialog.root().props.footer)].find((e) => text(e) === 'Show the code')!.props.onClick as unknown as () => void)();
    await vi.waitFor(() => expect(run.ended).toEqual(['done']));
    expect(mock.log.map((l: Row) => l.path.split('/').slice(3).join('/').split('?')[0])).toEqual([`devices/registrations/${query.data[0].id}/override_codes`]);
    // The codes stay with that person when the list comes in another order.
    dialog.meanwhile({ query: { data: [{ id: 'other', user: { email: 'kit@example.net' } }, ...query.data] } });
    expect(dialog.all().find((e) => e.type as unknown === 'select')!.props.value).toBe(query.data[0].id);
    dialog.meanwhile({ query: { data: [], error: null } });
    expect(words()).toContain('Nobody is signed in');
  });
});

describe('deleting a block page', () => {
  const start = async (name: string, meanwhile = () => {}) => {
    const { result } = await cloudflare.request<Row[]>({ path: `/accounts/${mock.db.accounts[0].id}/access/custom_pages` });
    const page = await open((await open((await open(await element('access-pages', 'BlockPageItem', { id: result!.find((p) => p.name === name)!.uid }))).root())).root());
    mock.log.length = 0;
    meanwhile();
    page.button('Delete').onClick();
    await vi.waitFor(() => expect(run.ended).toHaveLength(1));
  };
  it('names the permission that is missing to look who uses it', async () => {
    const no = { ok: false, status: 403, errors: [{ code: 10000, message: 'Authentication error' }], result: null };
    for (const [end, permission] of [['/access/organizations', 'Access: Organizations, Identity Providers, and Groups Read'], ['/access/apps', 'Access: Apps and Policies Read']]) {
      run.ended = [];
      client.clear();
      let refuse = false;
      await answering(({ path }) => (refuse && path.endsWith(end) ? no : undefined), () => start('Old page of the intranet', () => { refuse = true; }));
      expect(run.ended[0]).toContain(`the permission ${permission} in`);
      expect(run.ended[0]).toContain('nothing was deleted');
    }
    expect(writes()).toEqual([]);
  });
  it('says that it is gone, but only if it is', async () => {
    const made = await cloudflare.request<Row>({ method: 'POST', path: `/accounts/${mock.db.accounts[0].id}/access/custom_pages`, body: { name: 'Unused', type: 'forbidden', custom_html: '<p>No</p>', contract_version: 2 } });
    expect(made.ok).toBe(true);
    await start('Unused');
    expect([run.said, writes()]).toEqual([[], []]);
    run.yes = true;
    run.ended = [];
    await start('Unused');
    expect(run.said).toEqual(['Page deleted']);
    expect(writes()).toHaveLength(1);
  });
});

describe('Email security', () => {
  it('does not take a lost connection for a missing product', async () => {
    const page = await open(await element('email-security', 'EmailSecurity')), bought = named(page.root(), 'Bought');
    const shown = async (status: number) => {
      const { CfError } = await import('../../src/renderer/src/lib/api');
      run.failed.set(JSON.stringify(['email-security', mock.db.accounts[0].id, 'domains']), new CfError([{ message: 'No answer' }], status));
      run.cells = [];
      run.at = 0;
      const tree = (bought.type as unknown as (props: unknown) => ReactNode)(bought.props);
      return [...parts(tree)].some((e) => (e.type as unknown as { name?: string }).name === 'ErrorBox') ? 'try again' : 'no product';
    };
    expect([await shown(0), await shown(503), await shown(404)]).toEqual(['try again', 'try again', 'no product']);
  });
  it('shows what turns the direction of a text, wherever a stranger wrote it', async () => {
    const odd = (word: string) => `${word}\u202e`, account = mock.db.accounts[0].id;
    const mail = { id: 'x', subject: odd('subject'), from_name: odd('name'), from: odd('from'), envelope_from: odd('envelope'), replyto: odd('replyto'), to: [odd('first'), odd('second')], final_disposition: 'SPOOF', is_quarantined: true, scanned_at: '2026-01-01T00:00:00Z' };
    const strings = (node: unknown): string[] => [...parts(node)].flatMap((e) => Object.values(e.props).flat()).filter((v): v is never => typeof v === 'string');
    const list = named((await open(await element('email-security', 'EmailSecurity', { tab: 'messages' }))).root(), 'Messages');
    client.setQueryData(['email-messages', account, { text: '', verdict: '', where: '', days: '7', clean: false }], [{ items: [mail] }]);
    const page = await open(list), rows = answered(page);
    const seen = strings(rows);
    for (const word of ['subject', 'name', 'from', 'first']) expect(seen.some((s) => s.includes(`${word}[U+202E]`)), word).toBe(true);
    expect(seen.join()).not.toContain('\u202e');

    ([...parts(rows)].find((e) => e.type as unknown === 'button')!.props.onClick as unknown as () => void)();
    page.redraw();
    await answering(({ path }) => (path.endsWith('/detections') ? { ok: true, status: 200, errors: [], result: { attachments: [{ filename: odd('file') }], links: [{ href: odd('link') }] } } : path.endsWith('/action_log') ? { ok: true, status: 200, errors: [], result: [] } : undefined), async () => {
      const dialog = await open(named(page.root(), 'MessageDialog')), all = strings(dialog.root());
      for (const word of ['subject', 'name', 'from', 'envelope', 'replyto', 'first', 'second', 'file', 'link']) expect(all.some((s) => s.includes(`${word}[U+202E]`)), word).toBe(true);
      expect(all.join()).not.toContain('\u202e');
    });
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
