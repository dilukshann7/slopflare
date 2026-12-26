import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { QueryClient, QueryClientProvider, type QueryFunction } from '@tanstack/react-query';
import { createElement, isValidElement, type FunctionComponent, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { CloudflareClient } from '../../src/main/client';
import type { ApiRequest } from '../../src/shared/types';
import type { Row } from '../../src/renderer/src/lib/resource';
import { startMock, TOKEN } from '../mock/server.mjs';

/** Draws the pages of Zaraz and API Shield without a window, with answers from the mock server, and uses their controls. */
const ui = vi.hoisted(() => {
  const controls: Record<string, never>[] = [];
  /** Remembers every button and list that is drawn, with what it does. */
  const watch = async (original: () => Promise<unknown>) => {
    const out = { ...(await original() as Record<string, (type: unknown, ...rest: never[]) => unknown>) };
    for (const name of ['jsx', 'jsxs', 'jsxDEV']) {
      const make = out[name];
      if (make) out[name] = (type, ...rest) => { if (type === 'button' || type === 'select') controls.push(rest[0]); return make(type, ...rest); };
    }
    return out;
  };
  return { ask: vi.fn(), go: vi.fn(), ok: vi.fn(), error: vi.fn(), controls, watch };
});
vi.mock('../../src/renderer/src/lib/route', () => ({ useRoute: () => ['zones'], go: ui.go }));
vi.mock('../../src/renderer/src/ui/toast', () => ({ toast: { ok: ui.ok, error: ui.error } }));
vi.mock('../../src/renderer/src/ui/kit', async (original) => ({ ...(await original<object>()), ask: ui.ask }));
vi.mock('react/jsx-runtime', ui.watch);
vi.mock('react/jsx-dev-runtime', ui.watch);

let mock: Awaited<ReturnType<typeof startMock>>;
let zones: Row[];
/** Requests that fail while a test runs. */
let broken: (req: ApiRequest) => boolean;
let client: QueryClient;
let pages: { Zaraz: FunctionComponent<Row>; LiveDialog: FunctionComponent<Row>; SchemaChecks: FunctionComponent<Row>; TokenChecks: FunctionComponent<Row> };

beforeAll(async () => {
  mock = await startMock();
  zones = mock.db.zones;
  const cloudflare = new CloudflareClient(() => TOKEN, mock.base);
  (globalThis as Row).window = { slopflare: { request: async (req: ApiRequest) => (broken(req) ? { ok: false, status: 500, errors: [{ code: 9500, message: 'Internal error' }], result: null } : cloudflare.request(req as never)) } };
  // Alone and first: it is still being replaced while the pages below load side by side.
  await import('../../src/renderer/src/ui/kit');
  const [zaraz, schemas, tokens] = await Promise.all([import('../../src/renderer/src/pages/zaraz'), import('../../src/renderer/src/pages/api-shield-schemas'), import('../../src/renderer/src/pages/api-shield-tokens')]);
  pages = { ...zaraz, ...schemas, ...tokens } as never;
});
afterAll(() => mock.close());
beforeEach(() => {
  vi.clearAllMocks();
  ui.ask.mockResolvedValue(true);
  broken = () => false;
  client = new QueryClient({ defaultOptions: { queries: { retry: false, retryOnMount: false, staleTime: Infinity } } });
  mock.db.zaraz = mock.db.shield = undefined;
  mock.log.length = 0;
});

const words = (node: ReactNode): string => (Array.isArray(node) ? node.map(words).join('') : isValidElement<Row>(node) ? words(node.props.children) : typeof node === 'string' || typeof node === 'number' ? String(node) : '');
const text = (html: string) => html.replace(/<(svg|style)\b.*?<\/\1>/gs, '').replace(/<[^>]+>/g, ' ').replace(/&#x27;/g, "'").replace(/&amp;/g, '&').replace(/\s+/g, ' ');
const draw = (page: keyof typeof pages, props: Row) => {
  ui.controls.length = 0;
  return text(renderToStaticMarkup(createElement(QueryClientProvider, { client }, createElement(pages[page], props))));
};
/** Draws a page once everything is loaded, except what is still on its way. */
async function show(page: keyof typeof pages, props: Row, slow?: string) {
  for (let round = 0; round < 6; round++) {
    const out = draw(page, props);
    const waiting = client.getQueryCache().getAll().filter((q) => q.state.status === 'pending' && (q.options as { enabled?: boolean }).enabled !== false && !(slow && q.queryKey.includes(slow)));
    if (!waiting.length) return out;
    await Promise.all(waiting.map((q) => client.fetchQuery({ queryKey: q.queryKey, queryFn: q.options.queryFn as QueryFunction }).catch(() => {})));
  }
  throw new Error('still asking');
}
const control = (name: string) => ui.controls.findLast((c: Row) => (c['aria-label'] ?? words(c.children)).trim() === name) as Row | undefined;
const press = (name: string) => control(name)!.onClick({});
/** Undefined if it is not there at all. */
const usable = (name: string) => { const found = control(name); return found && !found.disabled; };
const writes = () => mock.log.filter((r) => r.method !== 'GET');
const question = () => ui.ask.mock.lastCall?.[0] as { title: string; body: string } | undefined;

describe('Zaraz', () => {
  const zaraz = (part: string, zone = 0) => ({ zone: zones[zone], part, onPart: () => {} });
  /** What Cloudflare has for a domain. */
  const state = async (zone = 0): Promise<Row> => {
    if (!mock.db.zaraz) await show('Zaraz', zaraz('tools'));
    client.clear();
    mock.log.length = 0;
    return mock.db.zaraz[zones[zone].id];
  };

  it('does not say that a draft is published if a new private value may be in it', async () => {
    const z = await state();
    z.draft = structuredClone(z.live);
    z.draft.variables.Apik.value = 'rotated';
    const page = await show('Zaraz', zaraz('variables'));
    expect(page).not.toContain('Your draft is published');
    expect(page).toContain('No difference found');
    expect(page).toContain('cannot see a new value of a private variable');
    expect([usable('Publish'), usable('Discard')]).toEqual([true, true]);
    // The plain question says nothing about the draft.
    press('Live at once');
    expect(ui.ask).not.toHaveBeenCalled();
    expect(writes()).toEqual([]);
    press('Discard');
    expect(question()!.body).toContain('Every new value of a private variable will be lost');
  });
  it('offers to publish before changes go live at once', () => {
    const [onLive, onPublish, onClose] = [vi.fn(), vi.fn(), vi.fn()];
    expect(draw('LiveDialog', { compared: true, onLive, onPublish, onClose })).toMatch(/cannot see a new value of a private variable\. If your draft has one, it may be lost or replaced by the published one\./);
    press('Publish the draft first');
    expect([onPublish, onLive].map((f) => f.mock.calls.length)).toEqual([1, 0]);
    press('Go live at once');
    expect(onLive).toHaveBeenCalledOnce();
    expect(draw('LiveDialog', { compared: false, onLive, onPublish, onClose })).toContain('could not compare');
  });
  it('still says so if a draft without private variables is published', async () => {
    const z = await state();
    delete z.live.variables.Apik;
    z.draft = structuredClone(z.live);
    expect(await show('Zaraz', zaraz('tools'))).toContain('Your draft is published');
    expect([usable('Publish'), usable('Discard')]).toEqual([undefined, undefined]);
    press('Live at once');
    expect(question()!.title).toBe('Let changes go live at once?');
  });
  it('has nothing to discard to if nothing was ever published', async () => {
    (await state()).live = null;
    await show('Zaraz', zaraz('tools'));
    expect([usable('Publish'), usable('Discard')]).toEqual([true, undefined]);
  });
  it('waits with publishing until the published version is loaded', async () => {
    await state();
    await show('Zaraz', zaraz('tools'), 'published');
    expect(usable('Publish')).toBe(false);
    expect(renderToStaticMarkup(createElement(QueryClientProvider, { client }, createElement(pages.Zaraz, zaraz('tools'))))).toMatch(/<fieldset disabled="">.*Live at once/);
    expect(await show('Zaraz', zaraz('tools'))).toContain('3 changes not published');
    expect(usable('Publish')).toBe(true);
  });

  it('does not save a live setup if a private value is missing', async () => {
    const z = await state(1);
    z.live = null;
    await show('Zaraz', zaraz('tools', 1));
    press('Run Facebook Pixel');
    await vi.waitFor(() => expect(ui.error).toHaveBeenCalled());
    expect(ui.error).toHaveBeenCalledWith(expect.stringContaining('no published value for the private variable CRM access key'));
    expect(writes()).toEqual([]);
  });
  it('sends private values back, and has the new state before the next window can open', async () => {
    await state(1);
    await show('Zaraz', zaraz('tools', 1));
    const seen: unknown[] = [];
    ui.ok.mockImplementation(() => seen.push((client.getQueryData(['zaraz', zones[1].id, 'setup']) as Row).doc.config.tools.fBpx.enabled));
    press('Run Facebook Pixel');
    await vi.waitFor(() => expect(ui.ok).toHaveBeenCalledWith('Facebook Pixel is off'));
    expect(seen).toEqual([false]);
    expect(writes()).toHaveLength(1);
    expect(writes()[0].body.variables.Apik.value).toBe('crm-secret-value-77aa');
    expect(ui.error).not.toHaveBeenCalled();
  });

  it('lets nothing else start while a change is being saved', async () => {
    await state();
    await show('Zaraz', zaraz('tools'));
    expect([usable('Publish'), usable('Add tool')]).toEqual([true, true]);
    press('Run Google Analytics 4');
    draw('Zaraz', zaraz('tools'));
    expect([usable('Publish'), usable('Discard'), usable('Add tool')]).toEqual([false, false, false]);
    await vi.waitFor(() => expect(client.isMutating()).toBe(0));
    await show('Zaraz', zaraz('tools'));
    expect([usable('Publish'), usable('Add tool')]).toEqual([true, true]);
  });
  it('forgets what was published as soon as visitors get something else', async () => {
    for (const [zone, tool, known] of [[1, 'Facebook Pixel', false], [0, 'Google Analytics 4', true]] as const) {
      await state(zone);
      await show('Zaraz', zaraz('tools', zone));
      const key = ['zaraz', zones[zone].id, 'published'], seen: boolean[] = [];
      client.setQueryData(key, client.getQueryData(key) ?? {});
      ui.ok.mockImplementation(() => seen.push(client.getQueryData(key) !== undefined));
      press(`Run ${tool}`);
      await vi.waitFor(() => expect(seen).toEqual([known]));
      await vi.waitFor(() => expect(client.isMutating()).toBe(0));
    }
  });

  it('lets a variable be deleted, and names what seems to use it', async () => {
    const z = await state();
    z.draft.variables.Titl = { name: 'title', type: 'string', value: 'x' };
    z.draft.tools.aJvt.defaultFields.page = '{{ system.page.title }}';
    await show('Zaraz', zaraz('variables'));
    ui.ask.mockResolvedValue(false);
    press('Delete title');
    expect(question()).toMatchObject({ title: 'Delete the variable title?', body: expect.stringContaining('found no tool or trigger') });
    ui.ask.mockResolvedValue(true);
    press('Delete Shop currency');
    expect(question()).toMatchObject({ title: 'Delete the variable Shop currency?', body: expect.stringContaining('used by Google Analytics 4.') });
    await vi.waitFor(() => expect(ui.ok).toHaveBeenCalledWith('Variable deleted in the draft'));
    expect(Object.keys(z.draft.variables)).not.toContain('Curr');
  });

  it('gives no purpose to a tool without the vendor that the consent window has to show', async () => {
    const z = await state(), choose = () => control('Purpose of Chat widget')!.onChange({ target: { value: 'Stat' } });
    z.draft.consent.tcfCompliant = true;
    await show('Zaraz', zaraz('consent'));
    await choose();
    expect(question()).toMatchObject({ title: 'Chat widget needs more details', body: expect.stringContaining('name of the vendor') });
    expect(ui.go).toHaveBeenCalledWith('zones', zones[0].id, 'zaraz', 'tools');
    expect(writes()).toEqual([]);
    Object.assign(z.draft.tools.cHtm, { vendorName: 'Chat Ltd', vendorPolicyUrl: 'https://chat.example/privacy' });
    client.clear();
    await show('Zaraz', zaraz('consent'));
    await choose();
    await vi.waitFor(() => expect(ui.ok).toHaveBeenCalledWith('Chat widget waits for consent in the draft'));
  });
});

describe('API Shield', () => {
  const shield = () => ({ zone: zones[0] });
  /** Changes the state of the first domain. */
  const state = async (): Promise<Row> => {
    await show('SchemaChecks', shield());
    client.clear();
    mock.log.length = 0;
    return mock.db.shield[zones[0].id];
  };

  it('asks before the checks go on if the actions of single endpoints are not known', async () => {
    (await state()).checks.validation_override_mitigation_action = 'none';
    broken = (req) => req.path.endsWith('/schema_validation/settings/operations');
    ui.ask.mockResolvedValue(false);
    await show('SchemaChecks', shield());
    press('Pause all checks');
    expect(question()?.title).toBe('Resume the schema checks?');
    await new Promise((r) => setTimeout(r, 50));
    expect(writes()).toEqual([]);
  });
  it('does not ask if nothing is blocked', async () => {
    const s = await state();
    s.checks.validation_override_mitigation_action = 'none';
    s.own = {};
    await show('SchemaChecks', shield());
    press('Pause all checks');
    await vi.waitFor(() => expect(writes()).toHaveLength(1));
    expect(ui.ask).not.toHaveBeenCalled();
  });

  it('shows the new state everywhere after a schema is switched in the list', async () => {
    const s = await state(), schema = s.schemas.find((x: Row) => !x.validation_enabled), at = ['api-shield', zones[0].id];
    await show('SchemaChecks', shield());
    for (const key of [[...at, 'schema', schema.schema_id], [...at, 'operations']]) client.setQueryData(key, {});
    press(`In use: ${schema.name}`);
    await vi.waitFor(() => expect(ui.ok).toHaveBeenCalledWith(`${schema.name} is on`));
    for (const key of [[...at, 'schema', schema.schema_id], [...at, 'operations']]) expect(client.getQueryState(key)?.isInvalidated, key[2]).toBe(true);
  });

  it('names the session identifiers that need a token configuration', async () => {
    const remove = async () => { await show('TokenChecks', shield()); press('Delete Customer sign-in'); return question()!.body; };
    ui.ask.mockResolvedValue(false);
    expect(await remove()).toMatch(/The rules Signed-in customers only and Feeds of partners use it\..*The session identifier \$\.sub comes from its tokens/);
    client.clear();
    broken = (req) => req.path.endsWith('/api_gateway/configuration');
    expect(await remove()).toContain('Session identifiers may depend on it');
  });
});
