import { describe, expect, it } from 'vitest';
import { SECTIONS, ZONE } from '../../src/renderer/src/data/resources';
import { CfError, explain } from '../../src/renderer/src/lib/errors';
import { changedSince, dropPath, editBody, formProblem, sendsBack, toForm, toggleWarning, type Field, type Resource, type Row } from '../../src/renderer/src/lib/resource';

const failed = (status: number, code: number | undefined, message: string) => new CfError([{ code, message }], status);
const all = [...Object.values(SECTIONS), ...Object.values(ZONE)].flat();
const product = (id: string, title?: string): Resource => all.find((d) => d.id === id && (!title || d.title === title))!;

describe('refusals', () => {
  it.each([[403, 10003], [403, undefined], [400, 10000], [401, 9109]] as const)('%s with code %s is a missing permission', (status, code) => expect(failed(status, code, 'Authentication error').denied).toBe(true));
  it.each([
    [403, 10042, 'Please enable R2 through the Cloudflare Dashboard.'],
    [403, 5016, 'Model Agreement'],
    [403, 5035, 'This model requires a Workers Paid plan'],
    [403, undefined, "zone '1' does not have access to the path"],
    [403, 9109, 'Cannot use the access token from location: 203.0.113.1'],
    [403, 1000, 'Invalid API Token'],
    [403, 9109, 'Invalid access token'],
    [404, 7003, 'Could not route'],
    [500, undefined, 'Oops'],
  ])('%s with code %s (%s) is not', (status, code, message) => expect(failed(status, code, message).denied).toBe(false));
  it('knows a token that does not work any more, and an account without R2', () => {
    expect([failed(403, 9109, 'Invalid access token').rejected, failed(403, 10000, 'Authentication error').rejected]).toEqual([true, false]);
    expect([failed(403, 10042, 'x').withoutR2, failed(403, 10000, 'x').withoutR2]).toEqual([true, false]);
  });
});

describe('explain', () => {
  const denied = failed(403, 10000, 'Authentication error');
  it('names the permission as the token form does, and keeps the answer', () => {
    expect(explain(denied, 'Queues')).toBe('Your API token is not allowed to change this. Add the permission Queues Edit in Cloudflare. Cloudflare answered: Authentication error');
    expect(explain(denied, 'Account Settings Read')).toContain('not allowed to read this. Add the permission Account Settings Read in');
    expect(explain(denied)).toContain('Add the Edit permission for it in');
  });
  it('leaves everything else as it is, also when it is asked twice', () => {
    expect(explain(failed(400, 81058, 'An identical record already exists.'), 'DNS')).toBe('An identical record already exists.');
    expect(explain(new Error('Enter a name.'), 'DNS')).toBe('Enter a name.');
    const once = explain(denied, 'DNS');
    expect(explain(new Error(once), 'DNS')).toBe(once);
  });
  it('sends nobody to the permissions for something else', () => {
    for (const e of [failed(403, 10042, 'x'), failed(403, 1000, 'Invalid API Token'), failed(403, 5035, 'This model requires a Workers Paid plan')]) expect(explain(e, 'Workers AI')).not.toContain('permission');
  });
});

describe('dropPath', () => {
  it('removes a value wherever it is, and creates nothing', () => {
    const row: Row = { a: { secret: 1, b: 2 }, list: [{ secret: 1 }, { c: 3 }, null], none: null, text: 'x' };
    for (const path of ['a.secret', 'list.*.secret', 'none.secret', 'text.secret', 'missing.deep.secret', 'missing.*.secret']) dropPath(row, path);
    expect(row).toEqual({ a: { b: 2 }, list: [{}, { c: 3 }, null], none: null, text: 'x' });
  });
});

describe('fields that Cloudflare leaves empty', () => {
  const fields: Field[] = [{ path: 'name', label: 'Name' }, { path: 'type', label: 'Type' }, { path: 'path', label: 'Path', when: (f) => f.type !== 'TCP' }];
  const problem = (row: Row, change: object) => formProblem(fields, { ...toForm(fields, row), ...change }, 'edit', row);
  it('may stay empty, but may not be emptied', () => {
    expect(problem({ name: null, type: 'HTTP', path: '/' }, {})).toBeNull();
    expect(problem({ name: 'a', type: 'HTTP', path: '/' }, { name: ' ' })).toBe('Name is required.');
    expect(formProblem(fields, { name: '', type: 'HTTP', path: '/' }, 'create')).toBe('Name is required.');
  });
  it('are required once they appear in the form', () => expect(problem({ name: 'a', type: 'TCP' }, { type: 'HTTP' })).toBe('Path is required.'));

  it('lets a policy use the session of its application', () => {
    const def = product('policies', 'Policies'), row = { id: '1', name: 'Staff', decision: 'allow', include: [{ everyone: {} }], session_duration: '24h' };
    const form = { ...toForm(def.fields!, row), session_duration: '' };
    expect(formProblem(def.fields!, form, 'edit', row)).toBeNull();
    expect(editBody(def.fields!, form, row, def.edit!)).not.toHaveProperty('session_duration');
    expect(toForm(def.fields!).session_duration).toBe('');
  });
  it('sends the empty limits of an AI gateway, which Cloudflare requires', () => {
    const def = product('ai-gateway'), row = { id: 'g', collect_logs: true, cache_ttl: null, rate_limiting_interval: 60, rate_limiting_limit: null };
    const form = toForm(def.fields!, row);
    expect(formProblem(def.fields!, form, 'edit', row)).toBeNull();
    const body = def.edit!.prepare!(editBody(def.fields!, form, row, def.edit!), { row, picked: {} });
    expect(body).toMatchObject({ cache_ttl: null, rate_limiting_interval: 60, rate_limiting_limit: null });
  });
});

describe('changes made elsewhere', () => {
  const edit = { keep: ['name', 'rules', 'apps'], refs: ['apps'] };
  const row = { id: '1', name: 'a', rules: { x: 1, y: [1, 2] }, apps: [{ id: 'p', name: 'old' }], count: 1 };
  it('are found in what the request replaces', () => {
    expect(changedSince(row, { ...row, name: 'b' }, {}, edit)).toBe(true);
    expect(changedSince(row, { ...row, rules: { x: 1, y: [2, 1] } }, {}, edit)).toBe(true);
    expect(changedSince(row, { ...row, apps: [] }, {}, edit)).toBe(true);
    expect(changedSince(row, { ...row, count: 2 }, { count: 5 }, edit)).toBe(true);
  });
  it('do not count anywhere else, nor in another order of properties', () => {
    expect(changedSince(row, { ...row, count: 2, rules: { y: [1, 2], x: 1, z: null }, apps: [{ id: 'p', name: 'new' }] }, { name: 'c' }, edit)).toBe(false);
  });
  it('matter if the request sends back more than single values', () => {
    expect([sendsBack({ a: 1, b: null }, {}), sendsBack({ a: { b: 1 } }, {}), sendsBack({ a: [1] }, {}), sendsBack({ a: 1 }, { keep: ['a'] })]).toEqual([false, true, true, true]);
  });
});

describe('questions', () => {
  it('come before traffic stops, and not before it starts', () => {
    for (const def of [product('queues'), product('rules', 'Gateway policies'), product('pools'), product('balancers'), product('waiting')]) {
      expect(toggleWarning({}, def, false), def.title).toMatch(/\.$/);
      expect(toggleWarning({}, def, true), def.title).toBeUndefined();
    }
    const both: Resource = { ...product('queues'), toggle: { path: 'a', label: 'On', on: true, off: false, warnOff: (row, on) => `${row.n} ${on}` } };
    expect([toggleWarning({ n: 1 }, both, true), toggleWarning({ n: 1 }, both, false)]).toEqual(['1 true', '1 false']);
  });
  it('say what happens to this kind of application', () => {
    const { warning } = product('apps', 'Applications').remove!;
    const text = (type: string) => (warning as (row: Row) => string)({ type });
    expect(text('bookmark')).toContain('app launcher');
    expect(text('saas')).toContain('sign in');
    expect(text('self_hosted')).toContain('no longer protected');
  });
});
