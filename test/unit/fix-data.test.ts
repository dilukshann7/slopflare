import { describe, expect, it } from 'vitest';
import { NAMES, SECTIONS, ZONE } from '../../src/renderer/src/data/resources';
import { createBody, dropPath, editBody, formProblem, getPath, setPath, toForm, toggleBody, visible, type Field, type Form, type Resource, type Row } from '../../src/renderer/src/lib/resource';
import { SEEDS } from '../mock/seeds.mjs';

const roots = [...Object.entries(SECTIONS), ...Object.entries(ZONE)].flatMap(([group, defs]) => defs.map((def) => ({ id: `${group}/${def.id}`, def })));
const all: { id: string; def: Resource; rows: Row[] }[] = roots.flatMap(({ id, def }) => [{ id, def, rows: SEEDS[id] ?? [] }, ...(def.child ? [{ id: `${id}/child`, def: def.child({ id: 'ITEM', name: 'ITEM', queue_id: 'ITEM', uid: 'ITEM', namespace_name: 'ITEM', ruleset: { id: 'ITEM' }, kind: 'ip' }), rows: SEEDS[`${id}/child`] ?? [] }] : [])]);
const editable = all.filter(({ def }) => def.edit && def.fields?.some((f) => f.on !== 'create'));
const product = (id: string) => all.find((e) => e.id === id)!.def;

const prepared = (def: Resource, body: Row, row: Row) => (def.edit!.prepare ? def.edit!.prepare(body, { row, picked: {} }) : body) as Row;
/** The request for an item after some fields were changed. */
const saved = (id: string, row: Row, change: Form = {}) => { const def = product(id); return prepared(def, editBody(def.fields!, { ...toForm(def.fields!, row), ...change }, row, def.edit!), row); };
/** The request for a new item. */
const added = (id: string, change: Form) => { const def = product(id), body = createBody(def.fields!, { ...toForm(def.fields!), ...change }, def.create!.fixed); return (def.create!.prepare ? def.create!.prepare(body, { picked: {} }) : body) as Row; };

/** Without these paths, and without anything that is empty. */
function without(value: Row, paths: string[]): Row {
  const copy = structuredClone(value);
  for (const path of paths) dropPath(copy, path);
  return JSON.parse(JSON.stringify(copy, (_key, v) => (v === null || (typeof v === 'object' && !Array.isArray(v) && !Object.keys(v).length) ? undefined : v)) ?? '{}');
}
const NOT_SENT = ['policies', 'destinations', 'self_hosted_domains', 'shared_entries'];
/** The item with a marker in every property that is sent back but that the made-up item does not have. */
const full = (def: Resource, row: Row): Row => ({ ...Object.fromEntries((def.edit!.keep ?? []).filter((k) => !NOT_SENT.includes(k) && !def.fields?.some((f) => f.path.split('.')[0] === k)).map((k) => [k, { kept: k }])), ...Object.fromEntries(Object.entries(row).filter(([, v]) => v !== null && v !== undefined)) });
/** What an update without any change has to look like. */
function untouched(id: string, def: Resource, row: Row): Row {
  const body = Object.fromEntries((def.edit!.keep ?? []).filter((k) => row[k] !== undefined && row[k] !== null).map((k) => [k, row[k]]));
  if (id === 'queues/queues/child') {
    if (!row.dead_letter_queue) delete body.dead_letter_queue;
    // Answers and requests name the Worker differently.
    if (row.script) { delete body.script; body.script_name = row.script; }
  }
  if (id === 'dlp/profiles' && row.shared_entries) body.shared_entries = row.shared_entries.map((e: Row) => ({ entry_id: e.id, enabled: e.enabled }));
  if (id === 'ai-gateway/ai-gateway') return { cache_ttl: null, rate_limiting_interval: null, rate_limiting_limit: null, ...body };
  return body;
}
/** Properties that belong to one field: the three places of an address, and cache times, which Cloudflare drops with the cache. */
const TOGETHER: Record<string, string[]> = { 'network/gre customer_gre_endpoint': ['customer_gre_endpoint', 'health_check'], 'network/ipsec customer_endpoint': ['customer_endpoint', 'health_check'], 'hostnames/web3/child content': ['content', 'type'], 'networks/servers ip.ipv4.ip_addr': ['ip'], 'email-security/allowed is_trusted_sender': ['is_trusted_sender', 'is_acceptable_sender'], 'hyperdrive/hyperdrive caching.disabled': ['caching'], 'devices/posture input.checkDisks': ['input'], 'access/login-methods config.idp_public_cert': ['config.idp_public_cert', 'config.idp_public_certs'] };
/** A change of these needs something else too: a new secret, or the other source of certificates emptied. */
/** A sender has to fit its kind, and a trusted domain needs at least one of its two switches. */
const BESIDE: Record<string, (now: Form[string]) => Form> = { pattern_type: (now) => ({ pattern: now === 'EMAIL' ? 'another.example.com' : 'another@example.com' }), is_similarity: () => ({ is_recent: true }), is_recent: () => ({ is_similarity: true }) };
/** In a waiting room, the limit for a minute cannot be above the other one. */
const along = (id: string, path: string, now: Form[string]): Form => (path === 'new_users_per_minute' ? { total_active_users: '90000' } : id.startsWith('email-security/') ? (BESIDE[path]?.(now) ?? {}) : path.startsWith('config.') && ['access/login-methods', 'devices/connections'].includes(id) ? { 'config.client_secret': 'new', 'config.access_client_secret': 'new', ...(path === 'config.metadata_url' ? { 'config.idp_public_certs': '', 'config.idp_public_cert': '' } : {}) } : {});
function other(f: Field, now: Form[string]): Form[string] {
  if (f.path === 'interface_address') return '10.213.0.40/31';
  if (f.path === 'prefix') return '198.51.100.0/24';
  if (f.path === 'headers') return '{"X-Team":"another"}';
  if (f.type === 'switch') return !now;
  if (f.type === 'checks') return [...(now as string[]), 'another'];
  if (f.path === 'associated_hostnames' || f.path === 'domains') return `${now}\nanother.example.com`;
  if (f.type === 'lines') return `${now}\n192.0.2.9/32`;
  if (f.type === 'json') return '{"another":1}';
  if (f.path === 'total_active_users') return '90000';
  if (f.path === 'new_users_per_minute') return '201';
  if (f.type === 'number') return '7';
  if (f.path === 'email' || (f.path === 'pattern' && String(now).includes('@'))) return 'another@example.com';
  if (/^ip(_range)?$|\.ip_addr$/.test(f.path) || /^\d+(\.\d+){3}(\/\d+)?$/.test(String(now))) return '198.51.100.7';
  if (/_url$|^data\.host$/.test(f.path)) return 'https://another.example.com/';
  if (f.path === 'pattern' || f.path === 'host') return 'another.example.com';
  if (f.path === 'input.version') return '11.0.1';
  if (f.path === 'config.tls_sockaddr') return 'another.example.com:443';
  if (/idp_public_cert/.test(f.path)) return 'MII'.padEnd(240, 'A');
  if (/thumbprint$|sha256$/.test(f.path)) return 'ab'.repeat(32);
  return f.options ? f.options.find(([v]) => v && v !== now)![0] : 'another';
}

describe('saving an item', () => {
  it('is checked for every product with a form for changes', () => {
    expect(editable.length).toBeGreaterThan(25);
    expect(editable.filter((e) => !e.rows.length).map((e) => e.id)).toEqual([]);
  });

  it.each(editable.map((e) => [e.id, e] as const))('%s: without a change, everything stays as it is', (id, { def, rows }) => {
    for (const seed of rows) for (const row of [seed, full(def, seed)]) {
      const form = toForm(def.fields!, row);
      expect(formProblem(def.fields!, form, 'edit', row)).toBeNull();
      expect(prepared(def, editBody(def.fields!, form, row, def.edit!), row)).toEqual(untouched(id, def, row));
    }
  });

  it.each(editable.map((e) => [e.id, e] as const))('%s: a changed field changes only that', (id, { def, rows }) => {
    let tried = 0;
    for (const seed of rows) {
      const row = full(def, seed), form = toForm(def.fields!, row), before = structuredClone(row);
      for (const f of visible(def.fields!, form, 'edit').filter((f) => form[f.path] !== null)) {
        const body = prepared(def, editBody(def.fields!, { ...form, ...along(id, f.path, form[f.path]), [f.path]: other(f, form[f.path]) }, row, def.edit!), row);
        expect(getPath(body, f.path), `${f.path} is sent`).not.toEqual(getPath(row, f.path));
        const own = [...(TOGETHER[`${id} ${f.path}`] ?? [f.path]), ...Object.keys(along(id, f.path, form[f.path]))];
        const rest = { ...Object.fromEntries(Object.keys(body).map((k) => [k, row[k]])), ...untouched(id, def, row) };
        expect(without(body, own), `${f.path} of ${id}`).toEqual(without(rest, own));
        tried++;
      }
      expect(row).toEqual(before);
    }
    expect(tried).toBeGreaterThan(0);
  });

  it.each(all.filter(({ def }) => def.toggle && def.edit?.keep).map((e) => [e.id, e] as const))('%s: the switch changes only itself', (id, { def, rows }) => {
    for (const seed of rows) for (const on of [true, false]) {
      const row = full(def, seed), rest = untouched(id, def, row);
      setPath(rest, def.toggle!.path, on ? def.toggle!.on : def.toggle!.off);
      expect(prepared(def, toggleBody(row, def, on), row)).toEqual(rest);
    }
  });

  it('says it when the user empties something', () => {
    const cases: [string, Row, string, unknown][] = [
      ['gateway/lists', { name: 'a', description: 'b' }, 'description', ''],
      ['gateway/locations', { name: 'a', networks: [{ network: '192.0.2.0/24' }] }, 'networks', []],
      ['firewall/lists', { name: 'a', description: 'b' }, 'description', ''],
      ['notifications/webhooks', { name: 'a', headers: [{ name: 'X-Team', value: 'web', secret: false }] }, 'headers', []],
      ['security/user-agents', { configuration: { target: 'ua', value: 'x' }, mode: 'block', description: 'b' }, 'description', ''],
    ];
    for (const [id, row, path, empty] of cases) expect(saved(id, row, { [path]: '' })[path], `${id} ${path}`).toEqual(empty);
  });
});

describe('waiting rooms in the list', () => {
  const id = 'balancing/waiting', room = SEEDS[id].find((r) => r.name === 'ticket_sale')!;
  it('refuse the same limits as the page of a room', () => {
    expect(() => saved(id, room, { total_active_users: '10' })).toThrow(/at least 200/);
    expect(() => saved(id, room, { total_active_users: '300' })).toThrow(/cannot be more than visitors at once/);
    expect(() => saved(id, room, { session_duration: '31' })).toThrow(/1 to 30 minutes/);
    expect(() => added(id, { name: 'sale', host: 'shop.example.com', total_active_users: '199' })).toThrow(/at least 200/);
    expect(added(id, { name: 'sale', host: 'shop.example.com' })).toMatchObject({ total_active_users: 200, new_users_per_minute: 200, session_duration: 5 });
  });
  it('can be renamed whatever limits they have', () => expect(saved(id, { ...room, total_active_users: 10 }, { name: 'other' })).toEqual({ name: 'other' }));
  it('say what lower limits do', () => {
    const { confirm } = product(id).edit!;
    expect(confirm!({ total_active_users: 600 }, room)).toBe('Visitors have to wait earlier than before.');
    expect(confirm!({ name: 'other' }, room)).toBeUndefined();
    expect(confirm!({ total_active_users: 600 }, { ...room, suspended: true })).toBeUndefined();
  });
});

describe('monitors in the list', () => {
  it('without a name are called as in the choices of a pool', () => {
    const { note } = product('load-balancing/monitors').columns[0];
    expect(note!({ id: 'm', type: 'https', path: '/up', port: 8443, description: '' })).toBe('GET https://server:8443/up');
    expect(note!({ id: 'm', type: 'https', description: 'Home page' })).toBeUndefined();
  });
});

describe('fields that share a path', () => {
  it('are never shown together, whatever is chosen', () => {
    for (const { id, def } of all) {
      const fields = def.fields ?? [], selects = fields.filter((f) => f.type === 'select' && f.options);
      for (const mode of ['create', 'edit'] as const) for (const a of selects) for (const [va] of a.options!) for (const b of selects) for (const [vb] of b.options!) {
        const paths = visible(fields, { ...toForm(fields), [a.path]: va, [b.path]: vb }, mode).map((f) => f.path);
        expect(new Set(paths).size, `${id}: ${a.path}=${va} ${b.path}=${vb}`).toBe(paths.length);
      }
    }
  });
});

describe('members', () => {
  // A form that sends roles gives them for the whole account. lib/members.ts and its tests are about changing rights.
  it('are not changed or invited with the form of the list', () => {
    const { create, edit, fields, opens } = product('members/members');
    expect([create, edit, fields, opens]).toEqual([undefined, undefined, undefined, true]);
  });
});

describe('Hyperdrive', () => {
  const add = (change: Form) => added('hyperdrive/hyperdrive', { name: 'x', 'origin.host': 'h', ...change });
  it('sends cache times only while caching is on, and leaves the empty ones to Cloudflare', () => {
    expect(add({}).caching).toEqual({ disabled: false });
    expect(add({ 'caching.max_age': '90' }).caching).toEqual({ disabled: false, max_age: 90 });
    expect(add({ 'caching.disabled': true }).caching).toEqual({ disabled: true });
  });
  it('takes the port that the type of database usually has', () => {
    expect([add({}), add({ 'origin.scheme': 'mysql' }), add({ 'origin.scheme': 'mysql', 'origin.port': '3307' })].map((b) => b.origin.port)).toEqual([5432, 3306, 3307]);
  });
  it('sends only what belongs to the way to the database', () => {
    expect(add({ way: 'tunnel', 'origin.access_client_id': 'id', 'origin.access_client_secret': 's' })).toEqual({ name: 'x', origin: { scheme: 'postgres', host: 'h', access_client_id: 'id', access_client_secret: 's' }, caching: { disabled: false } });
    expect(add({ way: 'vpc', 'origin.service_id': 'v' }).origin).toEqual({ scheme: 'postgres', service_id: 'v' });
  });
});

describe('lists', () => {
  it('do not show the keys that a Logpush destination contains', () => {
    const def = product('logpush/logpush'), row = structuredClone(SEEDS['logpush/logpush'][0]);
    expect(row.destination_conf).toContain('secret-access-key');
    for (const path of def.hide!) dropPath(row, path);
    expect(JSON.stringify(row)).not.toContain('secret');
    expect(def.columns.map((c) => c.path)).not.toContain('destination_conf');
    expect(product('access/login-methods').hide).toContain('config.client_secret');
  });
  it('look up names only in columns that exist', () => {
    for (const [id, names] of Object.entries(NAMES)) expect(product(id).columns.map((c) => c.path)).toEqual(expect.arrayContaining(Object.keys(names)));
  });
  it('mark what has expired, and members with limited access', () => {
    expect(all.flatMap(({ id, def }) => def.columns.filter((c) => c.label === 'Expires' && !c.expires).map(() => id))).toEqual([]);
    const { note } = product('members/members').columns.find((c) => c.label === 'Roles')!;
    expect(SEEDS['members/members'].flatMap((m) => (note!(m) ? [[m.email, note!(m)]] : []))).toEqual([['sam@example.net', 'Selected domains or products only'], ['kit@example.net', 'Some for selected domains or products only'], ['lee@example.org', 'Selected domains or products only']]);
  });
  it('put malicious scripts first', () => expect(product('security/scripts').query).toEqual({ prioritize_malicious: true }));
});
