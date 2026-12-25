import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { CfError } from '../../src/renderer/src/lib/errors';
import type { Action, Resource } from '../../src/renderer/src/lib/resource';
import type { UpdateState } from '../../src/shared/types';

const leaving = vi.hoisted(() => ({ may: vi.fn<() => Promise<boolean>>() }));
vi.mock('../../src/renderer/src/lib/leave', async (original) => ({ ...(await original<object>()), mayLeave: leaving.may }));

const install = vi.fn(async () => true);
let kit: typeof import('../../src/renderer/src/ui/kit'), resource: typeof import('../../src/renderer/src/ui/resource'), updates: typeof import('../../src/renderer/src/ui/updates');
beforeAll(async () => {
  (globalThis as { window?: unknown }).window = { slopflare: { updates: { install } } };
  [kit, resource, updates] = await Promise.all([import('../../src/renderer/src/ui/kit'), import('../../src/renderer/src/ui/resource'), import('../../src/renderer/src/ui/updates')]);
});

describe('a badge', () => {
  const kind = (status: string) => /class="badge ?(\w*)"/.exec(renderToStaticMarkup(h(kit.Badge, { status })))![1];
  it('does not warn of rules that let something through', () => {
    expect(['allow', 'whitelist', 'skip', 'bypass', 'non_identity'].map(kind)).toEqual(['good', 'good', '', '', '']);
    expect([kind('block'), kind('managed_challenge')]).toEqual(['bad', 'warn']);
  });
});

describe('an error', () => {
  it('has room for its buttons in a narrow column', () => {
    const html = renderToStaticMarkup(h(kit.ErrorBox, { error: new CfError([{ code: 10000, message: 'Authentication error' }], 403), retry: () => {} }));
    expect(html).toMatch(/<div class="row wrap"><button[^>]*>Try again<\/button><button[^>]*>Edit token permissions/);
  });
});

describe('the buttons of a row', () => {
  it('stay the same ones when one takes the place of another, so that the focus stays', () => {
    const button = (label: string, when: Action['when']): Action => ({ icon: 'dismiss', label, path: 'x', when });
    const def = { key: 'id', name: 'name', columns: [], actions: [button('Dismiss', (r) => !r.dismissed), button('Open again', (r) => !!r.dismissed)] } as unknown as Resource;
    const [before, after] = [false, true].map((dismissed) => resource.rowActions(def, { id: '1', name: 'shop.example', dismissed }, () => {})!);
    expect([before, after].map(([b]) => b.props.label)).toEqual(['Dismiss: shop.example', 'Open again: shop.example']);
    expect(after.map((b) => b.key)).toEqual(before.map((b) => b.key));
  });
});

describe('“Restart and install”', () => {
  it('asks about unsaved text before the installer starts, because the installer ends the app', async () => {
    const press = () => (updates.UpdateAction({ state: { version: '0.4.0', supported: true, auto: true, step: 'ready', next: '9.0.0' } as UpdateState })!.props as { onClick: () => Promise<void> }).onClick();
    leaving.may.mockResolvedValueOnce(false);
    await press();
    expect(install).not.toHaveBeenCalled();
    leaving.may.mockResolvedValueOnce(true);
    await press();
    expect(install).toHaveBeenCalledOnce();
  });
});
