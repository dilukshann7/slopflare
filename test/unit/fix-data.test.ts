import { describe, expect, it } from 'vitest';
import { NAMES, SECTIONS, ZONE } from '../../src/renderer/src/data/resources';
import { fromOrigins, fromRules, toOrigins, toRules } from '../../src/renderer/src/lib/access';
import { createBody, dropPath, editBody, formProblem, getPath, setPath, toForm, toggleBody, toggleWarning, visible, type Field, type Form, type Resource, type Row } from '../../src/renderer/src/lib/resource';
import { SEEDS } from '../mock/seeds.mjs';

const roots = [...Object.entries(SECTIONS), ...Object.entries(ZONE)].flatMap(([group, defs]) => defs.map((def) => ({ id: `${group}/${def.id}`, def })));
const all: { id: string; def: Resource; rows: Row[] }[] = roots.flatMap(({ id, def }) => [{ id, def, rows: SEEDS[id] ?? [] }, ...(def.child ? [{ id: `${id}/child`, def: def.child({ id: 'ITEM', name: 'ITEM', queue_id: 'ITEM', uid: 'ITEM', namespace_name: 'ITEM', kind: 'ip' }), rows: SEEDS[`${id}/child`] ?? [] }] : [])]);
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
const full = (def: Resource, row: Row): Row => ({ ...Object.fromEntries((def.edit!.keep ?? []).filter((k) => !NOT_SENT.includes(k) && !def.fields!.some((f) => f.path.split('.')[0] === k)).map((k) => [k, { kept: k }])), ...Object.fromEntries(Object.entries(row).filter(([, v]) => v !== null && v !== undefined)) });
/** What an update without any change has to look like. */
function untouched(id: string, def: Resource, row: Row): Row {
  const body = Object.fromEntries((def.edit!.keep ?? []).filter((k) => row[k] !== undefined && row[k] !== null).map((k) => [k, row[k]]));
  if (id === 'access/apps') delete body.policies;
  if (id === 'access/groups' && row.is_default.length) body.is_default = true;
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
const TOGETHER: Record<string, string[]> = { 'network/gre customer_gre_endpoint': ['customer_gre_endpoint', 'health_check'], 'network/ipsec customer_endpoint': ['customer_endpoint', 'health_check'], 'hostnames/web3/child content': ['content', 'type'], 'networks/servers ip.ipv4.ip_addr': ['ip'], 'email-security/allowed is_trusted_sender': ['is_trusted_sender', 'is_acceptable_sender'], 'access/apps domain': ['domain', 'destinations', 'self_hosted_domains'], 'hyperdrive/hyperdrive caching.disabled': ['caching'], 'devices/posture input.checkDisks': ['input'], 'access/login-methods config.idp_public_cert': ['config.idp_public_cert', 'config.idp_public_certs'] };
/** A change of these needs something else too: a new secret, or the other source of certificates emptied. */
/** A sender has to fit its kind, and a trusted domain needs at least one of its two switches. */
const BESIDE: Record<string, (now: Form[string]) => Form> = { pattern_type: (now) => ({ pattern: now === 'EMAIL' ? 'another.example.com' : 'another@example.com' }), is_similarity: () => ({ is_recent: true }), is_recent: () => ({ is_similarity: true }) };
const along = (id: string, path: string, now: Form[string]): Form => (id.startsWith('email-security/') ? (BESIDE[path]?.(now) ?? {}) : path.startsWith('config.') && ['access/login-methods', 'devices/connections'].includes(id) ? { 'config.client_secret': 'new', 'config.access_client_secret': 'new', ...(path === 'config.metadata_url' ? { 'config.idp_public_certs': '', 'config.idp_public_cert': '' } : {}) } : {});
function other(f: Field, now: Form[string]): Form[string] {
  if (f.path === 'interface_address') return '10.213.0.40/31';
  if (f.path === 'prefix') return '198.51.100.0/24';
  if (f.path === 'headers') return '{"X-Team":"another"}';
  if (f.type === 'switch') return !now;
  if (f.type === 'checks') return [...(now as string[]), 'another'];
  if (f.type === 'lines') return `${now}\n192.0.2.9/32`;
  if (f.type === 'json') return '{"another":1}';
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
      ['access/policies', { name: 'a', decision: 'allow', include: [{ everyone: {} }], exclude: [{ email: { email: 'a@example.com' } }] }, 'exclude', []],
      ['access/groups', { name: 'a', include: [{ everyone: {} }], exclude: [{ email: { email: 'a@example.com' } }] }, 'exclude', []],
      ['gateway/rules', { name: 'a', filters: ['dns'], action: 'allow', traffic: 'x', description: 'b' }, 'traffic', ''],
      ['gateway/lists', { name: 'a', description: 'b' }, 'description', ''],
      ['gateway/locations', { name: 'a', networks: [{ network: '192.0.2.0/24' }] }, 'networks', []],
      ['firewall/lists', { name: 'a', description: 'b' }, 'description', ''],
      ['notifications/alerts', { name: 'a', filters: { zones: ['1'] }, mechanisms: {} }, 'filters', {}],
      ['security/user-agents', { configuration: { target: 'ua', value: 'x' }, mode: 'block', description: 'b' }, 'description', ''],
    ];
    for (const [id, row, path, empty] of cases) expect(saved(id, row, { [path]: '' })[path], `${id} ${path}`).toEqual(empty);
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

describe('Access applications', () => {
  const id = 'access/apps';
  const app = (more: Row = {}): Row => ({ id: '1', name: 'Admin', type: 'self_hosted', domain: 'a.example.com', policies: [{ id: 'p2', precedence: 2, name: 'B' }, { id: 'p1', precedence: 1, name: 'A' }], ...more });
  it('send policies only if they were changed, in the order of the form', () => {
    expect(saved(id, app(), { name: 'New' })).toEqual({ name: 'New', type: 'self_hosted', domain: 'a.example.com' });
    expect(toForm(product(id).fields!, app()).policies).toEqual(['p1', 'p2']);
    expect(saved(id, app(), { policies: ['p1', 'p2', 'p3'] }).policies).toEqual([{ id: 'p1', precedence: 1 }, { id: 'p2', precedence: 2 }, { id: 'p3', precedence: 3 }]);
    expect(saved(id, app(), { policies: ['p2', 'p1'] }).policies).toEqual([{ id: 'p2', precedence: 1 }, { id: 'p1', precedence: 2 }]);
  });
  it('send an empty list when the last policy was unticked, and nothing when there was none', () => {
    expect(saved(id, app(), { policies: [] }).policies).toEqual([]);
    for (const policies of [[], undefined]) expect(saved(id, app({ policies }), { name: 'New' })).not.toHaveProperty('policies');
  });
  it('do not offer to mix shared policies with their own', () => {
    const own = app({ policies: [{ id: 'x', precedence: 1, reusable: false }] });
    expect(toForm(product(id).fields!, own).policies).toBeNull();
    expect(saved(id, own, { name: 'New' })).not.toHaveProperty('policies');
  });
  it('move to a new address without losing public paths or other addresses', () => {
    const overrides = [{ path_pattern: '/webhook', behavior: 'bypass' }], b = { type: 'private', cidr: '10.0.0.0/8' };
    const row = app({ destinations: [b, { type: 'public', uri: 'a.example.com', overrides }], self_hosted_domains: ['a.example.com'] });
    const body = saved(id, row, { domain: 'c.example.com' });
    expect(body).toMatchObject({ domain: 'c.example.com', destinations: [b, { type: 'public', uri: 'c.example.com', overrides }] });
    expect(body).not.toHaveProperty('self_hosted_domains');
    expect(saved(id, row, { name: 'New' })).toMatchObject({ destinations: row.destinations, self_hosted_domains: row.self_hosted_domains });
    expect(saved(id, app({ self_hosted_domains: ['z.example.com', 'a.example.com'] }), { domain: 'c.example.com' }).self_hosted_domains).toEqual(['z.example.com', 'c.example.com']);
  });
  it('stop when it is not clear which address to change', () => {
    for (const more of [{ destinations: [{ type: 'public', uri: 'x.example.com' }] }, { self_hosted_domains: ['x.example.com'] }]) expect(() => saved(id, app(more), { domain: 'c.example.com' })).toThrow('several addresses');
  });
  it('without a list of addresses just get the new one', () => {
    expect(saved(id, { name: 'Wiki', type: 'bookmark', domain: 'a.example.com' }, { domain: 'c.example.com' })).toEqual({ name: 'Wiki', type: 'bookmark', domain: 'c.example.com' });
    expect(saved(id, { name: 'Wiki', type: 'saas', destinations: [{ type: 'private', cidr: '10.0.0.0/8' }] }, { name: 'New' })).toMatchObject({ name: 'New' });
  });
  it('that provision users cannot be edited, and do not show the secret', () => {
    const { edit, hide } = product(id);
    const row: Row = { scim_config: { enabled: true, authentication: { scheme: 'httpbasic', user: 'u', password: 's1' } } }, many: Row = { scim_config: { authentication: [{ scheme: 'x', token: 's2' }, { client_id: 'c', client_secret: 's3' }] } };
    for (const item of [row, many]) for (const path of hide!) dropPath(item, path);
    expect(JSON.stringify([row, many])).not.toMatch(/s[123]/);
    expect([edit!.when!(row), edit!.when!(many), edit!.when!({ scim_config: { enabled: false } }), edit!.when!({})]).toEqual([false, false, true, true]);
  });
});

describe('Access rules', () => {
  const fields = product('access/policies').fields!;
  const labels = (decision: string) => visible(fields, { ...toForm(fields), decision }, 'create').filter((f) => ['include', 'exclude'].includes(f.path)).map((f) => f.label);
  it('ask for the right people', () => {
    expect(['allow', 'bypass', 'non_identity', 'deny'].map((d) => labels(d)[0])).toEqual(['Who gets in', 'Who gets in', 'Who gets in', 'Who is blocked']);
    expect(product('access/groups').fields!.map((f) => f.label)).toEqual(['Name', 'Members', 'Except']);
  });
  it('send the people under every decision', () => {
    for (const decision of ['allow', 'deny', 'bypass', 'non_identity']) expect(added('access/policies', { name: 'x', decision, include: 'everyone', exclude: 'any service token' })).toEqual({ name: 'x', decision, include: [{ everyone: {} }], exclude: [{ any_valid_service_token: {} }] });
    expect(fromRules(toRules(['Any service token']))).toBe('any service token');
  });
  it('keep the people when the decision changes', () => {
    const row = { name: 'x', decision: 'allow', include: [{ email: { email: 'a@example.com' } }], exclude: [], require: [{ geo: { country_code: 'LK' } }] };
    expect(saved('access/policies', row, { decision: 'deny' })).toEqual({ ...row, decision: 'deny' });
  });
});

describe('Gateway policies', () => {
  const def = product('gateway/rules');
  const actions = (filters: string) => visible(def.fields!, { ...toForm(def.fields!), filters }, 'create').find((f) => f.path === 'action')!.options!.map(([v]) => v);
  it('offer only the actions for the kind of traffic', () => {
    expect(toForm(def.fields!)).toMatchObject({ filters: 'dns', action: 'block' });
    expect([actions('dns').includes('ytrestricted'), actions('l4').includes('ytrestricted'), actions('l4').includes('l4_override'), actions('http').includes('isolate')]).toEqual([true, false, true, true]);
    expect(() => added('gateway/rules', { name: 'a', filters: 'l4', action: 'safesearch' })).toThrow('does not exist for this kind of traffic');
    expect(added('gateway/rules', { name: 'a', filters: 'l4', action: 'l4_override', 'rule_settings.l4override.ip': '10.0.0.1', 'rule_settings.l4override.port': '22' })).toEqual({ name: 'a', filters: ['l4'], action: 'l4_override', enabled: false, rule_settings: { l4override: { ip: '10.0.0.1', port: 22 } } });
  });
  it('have an action for every made-up policy, so that no code is shown', () => {
    for (const row of SEEDS['gateway/rules']) expect(visible(def.fields!, toForm(def.fields!, row), 'edit').find((f) => f.path === 'action')!.options!.map(([v]) => v)).toContain(row.action);
  });
  it('ask before they block everything, when added, saved or turned on', () => {
    const ask = def.create!.confirm!;
    expect(ask(added('gateway/rules', { name: 'a', enabled: true }))).toBe('This policy has no condition, so it blocks all DNS lookups of every device.');
    expect(ask(added('gateway/rules', { name: 'a', enabled: true, filters: 'l4' }))).toContain('all network connections');
    for (const change of [{ enabled: false }, { action: 'allow' }, { traffic: 'x' }] as Form[]) expect(ask(added('gateway/rules', { name: 'a', enabled: true, ...change }))).toBeUndefined();
    for (const odd of [null, [], 'text', { enabled: true, action: 'block' }]) expect(() => ask(odd as Row)).not.toThrow();
    const row = { name: 'a', action: 'block', filters: ['http'], enabled: false, traffic: '', identity: '' };
    expect(toggleWarning(row, def, true)).toContain('all web requests');
    expect(toggleWarning({ ...row, identity: 'any(identity.groups.name[*] in {"x"})' }, def, true)).toBeUndefined();
    expect(toggleWarning({ ...row, enabled: true }, def, false)).toContain('no longer filtered');
    expect(def.edit!.confirm!(saved('gateway/rules', { ...row, enabled: true, traffic: 'x' }, { traffic: '' }))).toContain('all web requests');
  });
  it('that another account shares cannot be edited', () => expect([def.edit!.when!({ read_only: true }), def.edit!.when!({})]).toEqual([false, true]));
});

describe('servers of a pool', () => {
  const main = { name: 'primary', address: '203.0.113.10', enabled: false, weight: 0.2, port: 8443, header: { Host: ['example.com'] }, virtual_network_id: 'v' };
  const twins = [{ name: 'a', address: '192.0.2.1', port: 443, weight: 1, enabled: true }, { name: 'b', address: '192.0.2.1', port: 8443, weight: 0.5, enabled: true }];
  it('keep everything when only the address changes, also being off', () => expect(toOrigins(['primary 203.0.113.20'], [main])).toEqual([{ ...main, address: '203.0.113.20' }]));
  it('keep their own port when one of two on the same address is renamed', () => {
    expect(toOrigins(['a 192.0.2.1', 'c 192.0.2.1'], twins)).toEqual([twins[0], { ...twins[1], name: 'c' }]);
    expect(toOrigins(['c 192.0.2.1', 'a 192.0.2.1'], twins)).toEqual([{ ...twins[1], name: 'c' }, twins[0]]);
    expect(toOrigins(['c 192.0.2.1', 'a 192.0.2.2'], twins)).toEqual([{ ...twins[1], name: 'c' }, { ...twins[0], address: '192.0.2.2' }]);
  });
  it('are used once, so that a copy starts fresh', () => expect(toOrigins(['primary 203.0.113.10', 'second 203.0.113.10'], [main])).toEqual([main, { enabled: true, name: 'second', address: '203.0.113.10' }]));
  it('without names are told apart by their place, and only while no line was added or removed', () => {
    const plain = [{ name: '192.0.2.1', address: '192.0.2.1', enabled: false, weight: 0.3 }, { name: '192.0.2.2', address: '192.0.2.2', enabled: true, weight: 0.7 }];
    expect(toOrigins(['192.0.2.9', '192.0.2.2'], plain)).toEqual([{ name: '192.0.2.9', address: '192.0.2.9', enabled: false, weight: 0.3 }, plain[1]]);
    expect(toOrigins(['192.0.2.9', '192.0.2.2', '192.0.2.8'], plain)[0]).toEqual({ enabled: true, name: '192.0.2.9', address: '192.0.2.9' });
  });
  it('that are replaced by a different one pass nothing on', () => expect(toOrigins(['backup 198.51.100.7'], [main])).toEqual([{ enabled: true, name: 'backup', address: '198.51.100.7' }]));
  it('are not shown in the form if two would look the same', () => {
    expect(fromOrigins([{ name: 'Main server', address: 'x.example.com', port: 1 }, { name: 'Main-server', address: 'x.example.com', port: 2 }])).toBeNull();
    expect(fromOrigins([{ name: 'web, primary', address: 'x.example.com' }])).toBeNull();
    expect(fromOrigins([{ address: 'x.example.com' }])).toBe('x.example.com');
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
