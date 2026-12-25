import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import endpoints from '../../src/renderer/src/data/endpoints.json';
import { SECTIONS, ZONE } from '../../src/renderer/src/data/resources';
import { getPath, toForm, type Resource } from '../../src/renderer/src/lib/resource';
import { NAV } from '../../src/renderer/src/nav';
import { SEEDS } from '../mock/seeds.mjs';

/**
 * PUT endpoints that merge, although PUT usually replaces the item. Add one here only after reading
 * Cloudflare's documentation: elsewhere an edit without "keep" wipes the customer's settings.
 */
const MERGES = ['logpush/logpush', 'logs/logpush'];
/** Cloudflare documents these as deprecated, so the catalogue leaves them out. They still answer. */
const DEPRECATED = ['GET /accounts/{}/images/v1', 'POST /accounts/{}/devices/physical-devices/{}/revoke'];

interface Entry { id: string; def: Resource }
const roots: Entry[] = [...Object.entries(SECTIONS), ...Object.entries(ZONE)].flatMap(([group, defs]) => defs.map((def) => ({ id: `${group}/${def.id}`, def })));
/** Children depend on the item they belong to, so every kind of item is tried. */
const children: Entry[] = roots.flatMap(({ id, def }) => {
  if (!def.child) return [];
  const kinds = id === 'firewall/lists' ? ['ip', 'hostname', 'asn', 'redirect'] : [''];
  return kinds.map((kind) => ({ id: `${id}/${def.child!({}).id}${kind && ` (${kind})`}`, def: { ...def.child!({ id: 'ITEM', name: 'ITEM', queue_id: 'ITEM', uid: 'ITEM', namespace_name: 'ITEM', kind }), scope: def.scope } }));
});
const all = [...roots, ...children];

/** "{x}" in the catalogue stands for one value, and "{account_or_zone}" for either word. */
const shape = (path: string) => path.replace(/\{[^}]+\}|ITEM|(?<=rulesets\/phases\/)\w+/g, '{}');
const known = new Set((endpoints as string[][]).flatMap(([method, path]) => (path.startsWith('/{account_or_zone}/') ? ['accounts', 'zones'].map((s) => path.replace('{account_or_zone}', s)) : [path]).map((p) => `${method} ${shape(p)}`)));

function calls(def: Resource): string[] {
  const full = (path: string) => shape(path.startsWith('/') ? path : `/${def.scope === 'zone' ? 'zones' : 'accounts'}/{}/${path}`);
  const item = `${def.path}/{}`;
  const out = [`GET ${full(def.listPath ?? def.path)}`];
  if (def.create) out.push(`${def.create.method ?? 'POST'} ${full(def.create.path ?? def.path)}`);
  if (def.edit) out.push(`${def.edit.method ?? 'PATCH'} ${full(def.edit.path ?? item)}`);
  if (def.remove) out.push(`${def.remove.method ?? 'DELETE'} ${full(def.remove.path ?? item)}`);
  for (const a of def.actions ?? []) out.push(`${a.method ?? 'POST'} ${full(`${def.path}/${a.path}`)}`);
  for (const f of [...(def.fields ?? []), ...(def.actions ?? []).flatMap((a) => a.fields ?? [])]) if (f.from) out.push(`GET ${shape(f.from.path.startsWith('/') ? f.from.path : `/accounts/{}/${f.from.path}`)}`);
  return out;
}

const App = readFileSync(new URL('../../src/renderer/src/App.tsx', import.meta.url), 'utf8');

describe('product definitions', () => {
  it('covers the products', () => expect(roots.length).toBeGreaterThan(50));

  it.each(all.map((e) => [e.id, e.def] as const))('%s only calls endpoints that Cloudflare documents', (_id, def) => expect(calls(def).filter((c) => !known.has(c) && !DEPRECATED.includes(c))).toEqual([]));
  it('lists no exception that is not needed', () => {
    const used = new Set(all.flatMap(({ def }) => calls(def)));
    expect(DEPRECATED.filter((c) => !used.has(c) || known.has(c))).toEqual([]);
  });

  it('gives every product of a page its own ID', () => {
    for (const [group, defs] of [...Object.entries(SECTIONS), ...Object.entries(ZONE)]) expect(new Set(defs.map((d) => d.id)).size, group).toBe(defs.length);
    expect(new Set(roots.map((e) => e.id)).size).toBe(roots.length);
  });

  it('sends the whole item to every endpoint that replaces it', () => {
    const unsafe = all.filter(({ def }) => def.edit?.method === 'PUT' && !def.edit.keep?.length && !def.edit.prepare).map((e) => e.id);
    expect(unsafe).toEqual(MERGES);
  });
  it('sends back every property that its form can change', () => {
    for (const { id, def } of all) {
      if (!def.edit?.keep) continue;
      const changeable = (def.fields ?? []).filter((f) => f.on !== 'create' && f.type !== 'secret').map((f) => f.path.split('.')[0]);
      if (def.toggle) changeable.push(def.toggle.path.split('.')[0]);
      expect([...new Set(changeable)].filter((name) => !def.edit!.keep!.includes(name)), `${id} would lose these when another field is saved`).toEqual([]);
    }
  });

  it('describes items completely', () => {
    for (const { id, def } of all) {
      expect(def.columns.length, id).toBeGreaterThan(0);
      expect(new Set(def.columns.map((c) => c.label)).size, `${id}: column labels are used as keys`).toBe(def.columns.length);
      // Fields may share a path if only one of them is shown at a time, which fix-data.test.ts checks.
      expect((def.fields ?? []).filter((f, _i, list) => !f.when && list.filter((x) => x.path === f.path).length > 1).map((f) => f.path), `${id}: field paths are used as keys`).toEqual([]);
      if (def.create) expect(def.fields?.some((f) => f.on !== 'edit'), `${id} can be created but has no form`).toBe(true);
      if (def.toggle) expect(def.edit, `${id} has a switch but no way to save it`).toBeDefined();
      // Lists inside the items of a domain need a page of their own, and pages/hostname-parts.tsx has the only one.
      if (def.scope === 'zone' && id !== 'hostnames/web3/blocklist') expect(roots.some((e) => e.def.id === def.id)).toBe(true);
      for (const f of def.fields ?? []) {
        if (f.type === 'select' || f.type === 'checks') expect(!!f.options !== !!f.from, `${id} ${f.path} needs either options or a source`).toBe(true);
        if (f.options && typeof f.value === 'string') expect(f.options.map(([v]) => v), `${id} ${f.path}: the default has to be one of the choices`).toContain(f.value);
      }
    }
  });
  it('asks before anything that stops something', () => {
    // “Open again” takes this back.
    const harmless = ['brand/watched/domains: Dismiss'];
    const silent = all.flatMap(({ id, def }) => (def.actions ?? []).filter((a) => ['stop', 'clear', 'restart', 'dismiss'].includes(a.icon) && !a.confirm).map((a) => `${id}: ${a.label}`));
    expect(silent.filter((s) => !harmless.includes(s))).toEqual([]);
    expect(all.filter(({ def }) => def.remove && !def.remove.warning).map((e) => e.id)).toEqual([]);
  });
  it('writes text in sentence case, without exclamation marks', () => {
    const warnings = ({ remove }: Resource) => (typeof remove?.warning === 'function' ? ['bookmark', 'saas', ''].map((type) => (remove.warning as (row: object) => string)({ type })) : [remove?.warning]);
    const texts = all.flatMap(({ id, def }) => [def.title, def.about, def.create?.label, def.create?.note, ...warnings(def), typeof def.toggle?.warnOff === 'string' && def.toggle.warnOff, def.edit?.closed?.text, ...def.columns.map((c) => c.label), ...(def.fields ?? []).flatMap((f) => [f.label, f.hint]), ...(def.actions ?? []).flatMap((a) => [a.label, a.confirm, a.done])].filter((t): t is string => !!t).map((t) => [id, t]));
    expect(texts.filter(([, t]) => /!|\.\.$/.test(t) || !/^[A-Z0-9]/.test(t))).toEqual([]);
  });

  it('shows made-up items in its edit form without failing', () => {
    for (const { id, def } of roots) for (const row of SEEDS[id] ?? []) if (def.fields) expect(() => toForm(def.fields!.filter((f) => f.on !== 'create'), row), id).not.toThrow();
  });
  it('has made-up items for every product, with unique keys', () => {
    for (const { id, def } of roots) {
      const keys = (SEEDS[id] ?? []).map((row) => getPath(row, def.key));
      expect(keys.length, id).toBeGreaterThan(0);
      expect(new Set(keys.filter(Boolean)).size, `${id} needs a key for every row`).toBe(keys.length);
      if (def.child) expect(SEEDS[`${id}/child`]?.length, `${id}/child`).toBeGreaterThan(0);
    }
  });
});

describe('navigation', () => {
  const items = NAV.flatMap((g) => g.items);
  it('has a page for every section', () => {
    // "home" is what the app shows for an address that it does not know.
    const missing = items.map((i) => i.id).filter((id) => id !== 'home' && !SECTIONS[id] && !new RegExp(`case '${id}':`).test(App));
    expect(missing).toEqual([]);
  });
  it('reaches every product, under one ID each', () => {
    expect(Object.keys(SECTIONS).filter((id) => !items.some((i) => i.id === id))).toEqual([]);
    expect(new Set(items.map((i) => i.id)).size).toBe(items.length);
    expect(new Set(NAV.map((g) => g.id)).size).toBe(NAV.length);
  });
});
