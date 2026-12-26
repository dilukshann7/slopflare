import { describe, expect, it } from 'vitest';
import { CloudflareClient } from '../../src/main/client';
import { SECTIONS } from '../../src/renderer/src/data/resources';
import { createBody, editBody, fillPath, formProblem, getPath, revealed, setPath, toCsv, toForm, toggleBody, visible, type Field, type Form, type Resource, type Row } from '../../src/renderer/src/lib/resource';
import { startMock, TOKEN } from '../mock/server.mjs';

const field = (path: string, more: Partial<Field> = {}): Field => ({ path, label: path, ...more });

describe('getPath', () => {
  const row = { a: { b: [{ c: 1 }, { c: 2 }, {}] }, 'x-y': 0, none: null, text: 'abc' };
  it('follows names and list positions', () => {
    expect(getPath(row, 'a.b.1.c')).toBe(2);
    expect(getPath(row, 'x-y')).toBe(0);
  });
  it('collects from every entry with *', () => {
    expect(getPath(row, 'a.b.*.c')).toEqual([1, 2, undefined]);
    expect(getPath({ g: [{ i: [{ v: 1 }, { v: 2 }] }, { i: [{ v: 3 }] }] }, 'g.*.i.*.v')).toEqual([[1, 2], [3]]);
    expect(getPath(row, 'a.*.c')).toBeUndefined();
  });
  it.each(['none.b', 'text.b', 'a.z.c', 'a.b.9.c', 'text.0'])('gives nothing for %s instead of failing', (path) => expect(getPath(row, path)).toBeUndefined());
  it('survives a missing item', () => {
    expect(getPath(undefined, 'a.b')).toBeUndefined();
    expect(getPath(null, 'a')).toBeUndefined();
  });
});

describe('setPath', () => {
  it('creates what is missing and keeps what is there', () => {
    const target: Row = { a: { keep: 1 }, n: null };
    setPath(target, 'a.b.c', 2);
    setPath(target, 'n.x', 3);
    expect(target).toEqual({ a: { keep: 1, b: { c: 2 } }, n: { x: 3 } });
  });
  it('removes a property when the value is undefined, but not when it is null, false or empty', () => {
    const target: Row = { a: { b: 1, c: 1, d: 1, e: 1 } };
    for (const [k, v] of [['b', undefined], ['c', null], ['d', false], ['e', '']] as const) setPath(target, `a.${k}`, v);
    expect(target).toEqual({ a: { c: null, d: false, e: '' } });
    expect(target.a).not.toHaveProperty('b');
  });
  it('writes into the list entry that a position names', () => {
    const target: Row = { list: [{ v: 1 }, { v: 2 }] };
    setPath(target, 'list.1.v', 9);
    expect(target).toEqual({ list: [{ v: 1 }, { v: 9 }] });
  });
});

describe('fillPath', () => {
  it('encodes values, so that they cannot change which address is called', () => {
    expect(fillPath('{id}/purge', { id: 'a/b?c#d e' })).toBe('a%2Fb%3Fc%23d%20e/purge');
    expect(fillPath('x/{a.b}/{c}', { a: { b: 1 }, c: 'ü' })).toBe('x/1/%C3%BC');
  });
  it('leaves an empty segment for a missing value, which the main process refuses', () => expect(fillPath('{id}/purge', {})).toBe('/purge'));
});

describe('toForm', () => {
  const fields = [
    field('name', { value: 'default name' }), field('n', { type: 'number', value: '5' }), field('on', { type: 'switch', value: true }), field('hosts', { type: 'lines' }),
    field('ids', { type: 'checks', value: ['x'] }), field('extra', { type: 'json' }), field('deep.value'),
  ];
  it('starts a new item with the defaults', () => expect(toForm(fields)).toEqual({ name: 'default name', n: '5', on: true, hosts: '', ids: ['x'], extra: '', 'deep.value': '' }));
  it('shows the values of an existing item, and never a default instead of an empty one', () => {
    expect(toForm(fields, { name: 'a', n: 0, on: false, hosts: ['a', 'b'], ids: [1, 2], extra: { q: 1 }, deep: { value: 'd' } })).toEqual({ name: 'a', n: '0', on: false, hosts: 'a\nb', ids: ['1', '2'], extra: '{\n  "q": 1\n}', 'deep.value': 'd' });
    expect(toForm(fields, { name: null, n: undefined, hosts: null })).toEqual({ name: '', n: '', on: false, hosts: '', ids: [], extra: '', 'deep.value': '' });
  });
  it('asks "back" how to show a value, and keeps null for one that the form cannot show', () => {
    const only = [field('filters', { back: ((v: string[]) => (v.length === 1 ? v[0] : null)) as never })];
    expect(toForm(only, { filters: ['dns'] })).toEqual({ filters: 'dns' });
    expect(toForm(only, { filters: ['dns', 'http'] })).toEqual({ filters: null });
  });
});

describe('visible and formProblem', () => {
  const fields = [
    field('name'), field('size', { type: 'number', optional: true }), field('token', { type: 'secret' }), field('list', { type: 'checks' }), field('extra', { type: 'json', optional: true }),
    field('path', { when: (f) => f.name === 'web' }), field('kind', { on: 'create' }), field('delay', { on: 'edit' }), field('flag', { type: 'switch' }),
  ];
  const good = { name: 'a', size: '', token: 't', list: ['1'], extra: '', path: '', kind: 'k', delay: '1', flag: false };
  const problem = (change: object, mode: 'create' | 'edit' = 'create') => formProblem(fields, { ...good, ...change }, mode);
  it('hides fields of the other mode and fields whose condition fails', () => {
    expect(visible(fields, good, 'create').map((f) => f.path)).toEqual(['name', 'size', 'token', 'list', 'extra', 'kind', 'flag']);
    expect(visible(fields, { ...good, name: 'web' }, 'edit').map((f) => f.path)).toEqual(['name', 'size', 'token', 'list', 'extra', 'path', 'delay', 'flag']);
  });
  it('accepts a complete form', () => {
    expect(problem({})).toBeNull();
    expect(problem({}, 'edit')).toBeNull();
  });
  it.each([
    [{ name: '  ' }, 'name is required.'], [{ list: [] }, '“list” is required.'], [{ kind: '' }, 'kind is required.'], [{ name: 'web' }, 'path is required.'],
    [{ size: '12px' }, 'size must be a number.'], [{ size: '1e999' }, 'size must be a number.'], [{ extra: '{oops' }, 'extra is not valid JSON.'], [{ token: '' }, 'token is required.'],
  ])('explains %j', (change, message) => expect(problem(change)).toBe(message));
  it('stays right for a label that stands for several things', () => {
    const ask = (label: string, more: Partial<Field> = {}) => formProblem([field('x', { label, ...more })], { x: '' }, 'create');
    expect([ask('Hostnames', { type: 'lines' }), ask('Matches', { type: 'select' }), ask('Address'), ask('Place of the user name')]).toEqual(['“Hostnames” is required.', '“Matches” is required.', '“Address” is required.', 'Place of the user name is required.']);
  });
  it('does not ask for a secret again, for fields that are hidden, or for values it cannot show', () => {
    expect(problem({ token: '', kind: '', name: null, size: null }, 'edit')).toBeNull();
    expect(problem({ delay: '' }, 'edit')).toBe('delay is required.');
  });
});

describe('createBody', () => {
  it('builds the body from what was entered', () => {
    const fields = [
      field('name'), field('size', { type: 'number' }), field('empty'), field('hosts', { type: 'lines' }), field('ids', { type: 'checks' }), field('none', { type: 'checks' }), field('deep.on', { type: 'switch' }),
      field('extra', { type: 'json' }), field('text', { type: 'area' }), field('later', { on: 'edit' }), field('hidden', { when: () => false }), field('days', { type: 'select', to: Number as never }),
    ];
    const form = { name: ' a ', size: '0', empty: ' ', hosts: ' x, y\n\nx \n z', ids: ['1'], none: [], 'deep.on': false, extra: '{"q":[1]}', text: ' keep\n', later: 'no', hidden: 'no', days: '90' };
    expect(createBody(fields, form)).toEqual({ name: 'a', size: 0, hosts: ['x', 'y', 'z'], ids: ['1'], deep: { on: false }, extra: { q: [1] }, text: ' keep\n', days: 90 });
  });
  it('keeps spaces in secrets, which may be part of them', () => expect(createBody([field('p', { type: 'secret' })], { p: ' s ' })).toEqual({ p: ' s ' }));
  it('merges fixed values without changing the definition', () => {
    const fixed = { configuration: { target: 'ua' }, paused: false };
    expect(createBody([field('configuration.value')], { 'configuration.value': 'Bot' }, fixed)).toEqual({ configuration: { target: 'ua', value: 'Bot' }, paused: false });
    expect(fixed).toEqual({ configuration: { target: 'ua' }, paused: false });
  });
  it('does not run "to" for a field that was left empty', () => {
    const fail = (() => { throw new Error('called'); }) as never;
    expect(createBody([field('a', { to: fail }), field('b', { type: 'lines', to: fail })], { a: '', b: '\n' })).toEqual({});
  });
});

describe('editBody', () => {
  const row = { id: '1', name: 'old', note: 'hi', size: 5, hosts: ['a'], ids: ['x'], settings: { delay: 1, paused: true }, untouched: { deep: [1, { two: 2 }] }, created: 'yesterday', none: null };
  const fields = [field('name'), field('note', { optional: true }), field('size', { type: 'number', optional: true }), field('hosts', { type: 'lines', optional: true }), field('ids', { type: 'checks', optional: true }), field('settings.delay', { type: 'number' }), field('password', { type: 'secret' })];
  const keep = ['name', 'note', 'size', 'hosts', 'ids', 'settings', 'untouched', 'none', 'missing'];
  const form = (change = {}) => ({ ...toForm(fields, row), ...change });

  it('sends only what changed to an endpoint that merges', () => {
    expect(editBody(fields, form(), row, {})).toEqual({});
    expect(editBody(fields, form({ name: 'new' }), row, {})).toEqual({ name: 'new' });
  });
  it('sends nested objects complete', () => expect(editBody(fields, form({ 'settings.delay': '9' }), row, {})).toEqual({ settings: { delay: 9, paused: true } }));
  it('says explicitly that a field was cleared when the endpoint merges', () => expect(editBody(fields, form({ note: '', size: '', hosts: '', ids: [] }), row, {})).toEqual({ note: '', size: null, hosts: [], ids: [] }));

  it('sends everything back to an endpoint that replaces the item', () => {
    expect(editBody(fields, form({ name: 'new' }), row, { method: 'PUT', keep })).toEqual({ name: 'new', note: 'hi', size: 5, hosts: ['a'], ids: ['x'], settings: { delay: 1, paused: true }, untouched: { deep: [1, { two: 2 }] } });
  });
  it('leaves a cleared field out when the item is replaced', () => {
    const body = editBody(fields, form({ note: '', hosts: '' }), row, { method: 'PUT', keep });
    expect(body).not.toHaveProperty('note');
    expect(body).not.toHaveProperty('hosts');
    expect(body.name).toBe('old');
  });
  it('sends a secret only if a new one was entered', () => {
    expect(editBody(fields, form({ password: '' }), row, {})).toEqual({});
    expect(editBody(fields, form({ password: 'new' }), row, {})).toEqual({ password: 'new' });
    expect(editBody(fields, form({ password: '' }), { ...row, password: 'masked' }, {}), 'emptying the field means "keep it"').toEqual({});
  });
  it('leaves values alone that the form cannot show', () => {
    const only = [field('rules', { back: (() => null) as never }), field('name')];
    const item = { name: 'a', rules: [{ saml: 1 }] };
    const now: Form = { ...toForm(only, item), name: 'b' };
    expect(now.rules).toBeNull();
    expect(editBody(only, now, item, { keep: ['name', 'rules'] })).toEqual({ name: 'b', rules: [{ saml: 1 }] });
    expect(editBody(only, now, item, {})).toEqual({ name: 'b' });
  });
  it('gives "to" the current value, and ignores fields of new items', () => {
    const only = [field('origins', { type: 'lines', to: ((v: string[], old: Row[]) => v.map((address) => ({ ...old.find((o) => o.address === address), address }))) as never, back: ((v: Row[]) => v.map((o) => o.address).join('\n')) as never }), field('kind', { on: 'create' })];
    const item = { origins: [{ address: 'a', weight: 0.4 }], kind: 'x' };
    expect(editBody(only, { ...toForm(only, item), origins: 'a\nb', kind: 'y' }, item, {})).toEqual({ origins: [{ address: 'a', weight: 0.4 }, { address: 'b' }] });
  });
  it('never changes the item that is shown behind the dialog', () => {
    const before = structuredClone(row);
    const body = editBody(fields, form({ 'settings.delay': '9' }), row, { keep });
    body.untouched.deep.push('x');
    expect(row).toEqual(before);
  });
  it('adds fixed values', () => expect(editBody(fields, form(), row, { fixed: { a: { b: 1 } } })).toEqual({ a: { b: 1 } }));
});

describe('toggleBody', () => {
  const def = (toggle: Resource['toggle'], edit: Resource['edit']) => ({ toggle, edit }) as Resource;
  const row = { id: '1', name: 'a', paused: true, mode: 'block', settings: { paused: true, keep: 60 }, empty: null };
  it('sends one property to an endpoint that merges', () => expect(toggleBody(row, def({ path: 'paused', label: 'On', on: false, off: true }, { method: 'PATCH' }), true)).toEqual({ paused: false }));
  it('sends the whole item to an endpoint that replaces it', () => expect(toggleBody(row, def({ path: 'paused', label: 'On', on: false, off: true }, { method: 'PUT', keep: ['name', 'paused', 'mode', 'empty', 'gone'] }), true)).toEqual({ name: 'a', paused: false, mode: 'block' }));
  it('sends the neighbours of a nested switch, and leaves the item alone', () => {
    expect(toggleBody(row, def({ path: 'settings.paused', label: 'On', on: false, off: true }, {}), true)).toEqual({ settings: { paused: false, keep: 60 } });
    expect(row.settings.paused).toBe(true);
  });
  it('uses the values of the definition for both directions', () => {
    const d = def({ path: 'state', label: 'On', on: 'enabled', off: 'disabled' }, {});
    expect([toggleBody(row, d, true), toggleBody(row, d, false)]).toEqual([{ state: 'enabled' }, { state: 'disabled' }]);
  });
});

describe('values that Cloudflare shows once', () => {
  const write = { reveal: [['id', 'Key ID'], ['secret', 'Key', 'key.txt']] as [string, string, string?][] };
  it('are shown with what belongs to them', () => {
    expect(revealed({ id: 'a', secret: 's' }, write)).toEqual([['Key ID', 'a', undefined], ['Key', 's', 'key.txt']]);
    expect(revealed({ secret: 's' }, write)).toEqual([['Key', 's', 'key.txt']]);
  });
  it('are not shown without the secret itself', () => {
    for (const answer of [{ id: 'a' }, { id: 'a', secret: null }, { id: 'a', secret: '' }, { id: 'a', secret: '*'.repeat(40) }, null, undefined]) expect(revealed(answer, write)).toEqual([]);
    expect(revealed({ secret: 's' }, {})).toEqual([]);
  });

  it('include the SCIM secret of a login method, in the answer that turns SCIM on', async () => {
    const mock = await startMock();
    try {
      const { path, edit, create } = SECTIONS.access.find((r) => r.id === 'login-methods')!;
      const client = new CloudflareClient(() => TOKEN, mock.base), all = `/accounts/${mock.db.accounts[0].id}/${path}`;
      const list = async () => (await client.request<Row[]>({ path: all })).result!;
      const row = (await list()).find((r) => r.name === 'Suppliers')!;
      const save = async (change: Row) => revealed((await client.request({ method: 'PUT', path: `${all}/${row.id}`, body: { ...row, ...change } })).result, edit!);
      expect(await save({ name: 'Partners' })).toEqual([]);
      expect((await save({ scim_config: { enabled: true } })).map(([label, value]) => [label, value.replace(row.id, 'ID')])).toEqual([['SCIM endpoint', 'https://acme.cloudflareaccess.com/scim/ID'], ['SCIM secret', 'made-up-scim-secret']]);
      expect((await list()).find((r) => r.id === row.id)!.scim_config.secret).toMatch(/^\*+$/);
      expect(await save({ name: 'Suppliers', scim_config: { enabled: true } })).toEqual([]);
      const add = async (body: Row) => revealed((await client.request({ method: 'POST', path: all, body })).result, create!).length;
      expect([await add({ type: 'oidc', name: 'a', config: {}, scim_config: { enabled: true } }), await add({ type: 'onetimepin', name: 'b', config: {} })]).toEqual([2, 0]);
    } finally {
      mock.close();
    }
  });
});

describe('toCsv', () => {
  it('quotes separators, quotes and line breaks', () => expect(toCsv([['a', 'b,c', 'say "hi"', 'x\ny', null, undefined, 0, false]])).toBe('a,"b,c","say ""hi""","x\ny",,,0,false'));
  it('separates rows as spreadsheets expect', () => expect(toCsv([['a'], ['b']])).toBe('a\r\nb'));
  it.each(['=1+1', '+A1', '-1+cmd', '@SUM(A1)', '\t=1', '\r=1'])('stops %j from running as a formula', (text) => expect(toCsv([[text]]).replace(/^"/, '')[0]).toBe("'"));
  it('protects a formula that also needs quotes', () => expect(toCsv([['=HYPERLINK("https://example.com","x")']])).toBe('"\'=HYPERLINK(""https://example.com"",""x"")"'));
  it.each(['+1', '-1', '+94771234567', '+1 (555) 010-9999'])('leaves the number %j alone', (text) => expect(toCsv([[text]])).toBe(text));
  it('leaves negative numbers as numbers', () => expect(toCsv([[-5, 'a-b', 'a=b']])).toBe('-5,a-b,a=b'));
});
