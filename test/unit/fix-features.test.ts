import { createPrivateKey, createPublicKey, verify } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { SECTIONS, ZONE } from '../../src/renderer/src/data/resources';
import { createRequest, der, signatureToDer } from '../../src/renderer/src/lib/csr';
import { inUse, ruleFor, switchRequests } from '../../src/renderer/src/lib/redirects';
import { createBody, formProblem, toForm, visible, type Form, type Resource, type Row } from '../../src/renderer/src/lib/resource';
import type { Ruleset } from '../../src/renderer/src/lib/rules';
import { PERIODS, perSlot, ranked, rate, slotsOf, VITALS } from '../../src/renderer/src/lib/rum';
import { byHand } from '../../src/renderer/src/lib/token';

/* ---------- Signing requests ---------- */

interface Node { tag: number; all: Buffer; body: Buffer; inside: Node[] }
/** Reads DER again, strictly: a length that is not the shortest one, or bytes left over, is an error. */
function read(bytes: Buffer): Node[] {
  const out: Node[] = [];
  for (let at = 0; at < bytes.length; ) {
    let size = bytes[at + 1], head = 2;
    if (size & 0x80) {
      const n = size & 0x7f;
      size = bytes.readUIntBE(at + 2, n);
      head += n;
      if (size < 128 || (n > 1 && size < 256 ** (n - 1))) throw new Error('length is not the shortest');
    }
    const body = bytes.subarray(at + head, at + head + size);
    if (body.length !== size) throw new Error('too short');
    out.push({ tag: bytes[at], all: bytes.subarray(at, at + head + size), body, inside: bytes[at] & 0x20 ? read(body) : [] });
    at += head + size;
  }
  return out;
}
const unpem = (text: string, label: string) => {
  const [, inner] = text.match(new RegExp(`^-----BEGIN ${label}-----\\n([A-Za-z0-9+/=\\n]+)\\n-----END ${label}-----\\n$`))!;
  expect(Math.max(...inner.split('\n').map((l) => l.length))).toBeLessThanOrEqual(64);
  return Buffer.from(inner, 'base64');
};

describe('signing requests', () => {
  it.each(['ecc', 'rsa'] as const)('%s: the request is signed by the private key that comes with it', async (kind) => {
    const { csr, privateKey } = await createRequest('*.example.com', kind);
    const [request, ...rest] = read(unpem(csr, 'CERTIFICATE REQUEST'));
    expect(rest).toEqual([]);
    const [info, algorithm, signature] = request.inside;
    const [version, subject, publicKey, attributes] = info.inside;
    expect([...version.all]).toEqual([2, 1, 0]);
    expect(subject.inside[0].inside[0].inside.map((n) => n.body.toString('latin1'))).toEqual(['\x55\x04\x03', '*.example.com']);
    expect([...attributes.all]).toEqual([0xa0, 0]);
    expect(algorithm.inside.length).toBe(kind === 'ecc' ? 1 : 2);
    const key = createPublicKey({ key: publicKey.all, format: 'der', type: 'spki' });
    expect(key.asymmetricKeyDetails).toMatchObject(kind === 'ecc' ? { namedCurve: 'prime256v1' } : { modulusLength: 2048 });
    expect(createPublicKey(createPrivateKey(privateKey)).equals(key)).toBe(true);
    expect(signature.body[0]).toBe(0);
    expect(verify('sha256', info.all, key, signature.body.subarray(1))).toBe(true);
    expect(verify('sha256', Buffer.concat([info.all, Buffer.from([0])]), key, signature.body.subarray(1))).toBe(false);
    unpem(privateKey, 'PRIVATE KEY');
    expect(csr).not.toContain(privateKey.split('\n')[2]);
  });
  it('makes another key every time, and shortens a name that is too long', async () => {
    const [a, b] = await Promise.all([createRequest('ä'.repeat(100), 'ecc'), createRequest('ä'.repeat(100), 'ecc')]);
    expect(a.privateKey).not.toBe(b.privateKey);
    const [request] = read(unpem(a.csr, 'CERTIFICATE REQUEST'));
    expect(request.inside[0].inside[1].inside[0].inside[0].inside[1].body.toString()).toBe('ä'.repeat(64));
  });
  it('writes the numbers of a signature without needless zeros, and never as negative ones', () => {
    expect([...signatureToDer(new Uint8Array([0, 0, 5, 0x80, 1, 2]))]).toEqual([0x30, 9, 2, 1, 5, 2, 4, 0, 0x80, 1, 2]);
    expect([...signatureToDer(new Uint8Array([0, 0]))]).toEqual([0x30, 6, 2, 1, 0, 2, 1, 0]);
  });
  it('writes long lengths', () => {
    expect([...der(4, new Uint8Array(127)).slice(0, 2)]).toEqual([4, 127]);
    expect([...der(4, new Uint8Array(128)).slice(0, 3)]).toEqual([4, 0x81, 128]);
    expect([...der(4, new Uint8Array(256)).slice(0, 4)]).toEqual([4, 0x82, 1, 0]);
  });
});

/* ---------- Lists of redirects ---------- */

describe('turning lists of redirects on', () => {
  const other = { ...ruleFor('other'), id: 'r0' };
  const own = (extra: Row = {}) => ({ ...ruleFor('shop'), id: 'r1', version: '4', last_updated: 'now', ref: 'mine', expression: 'http.request.full_uri in $shop and ip.src.country eq "LK"', ...extra });
  const set = (...rules: Row[]): Ruleset => ({ id: 'set', rules: rules as Ruleset['rules'] });

  it('writes the whole set only if there is none', () => {
    expect(switchRequests('acc', null, 'shop', true)).toEqual([{ method: 'PUT', path: '/accounts/acc/rulesets/phases/http_request_redirect/entrypoint', body: { rules: [ruleFor('shop')] } }]);
    for (const some of [set(), { id: 'set' }, set(other), set(other, own({ enabled: false }))]) for (const on of [true, false]) expect(switchRequests('acc', some, 'shop', on).map((r) => r.method)).not.toContain('PUT');
  });
  it('adds a rule beside the others', () => {
    expect(switchRequests('acc', set(other), 'shop', true)).toEqual([{ method: 'POST', path: '/accounts/acc/rulesets/set/rules', body: ruleFor('shop') }]);
    expect(ruleFor('shop')).toEqual({ action: 'redirect', expression: 'http.request.full_uri in $shop', description: 'shop', enabled: true, action_parameters: { from_list: { name: 'shop', key: 'http.request.full_uri' } } });
  });
  it('uses a rule that is there already, and keeps its own condition', () => {
    const { id: _id, version: _version, last_updated: _changed, ...rest } = own();
    expect(switchRequests('acc', set(other, own({ enabled: false })), 'shop', true)).toEqual([{ method: 'PATCH', path: '/accounts/acc/rulesets/set/rules/r1', body: { ...rest, enabled: true } }]);
    expect(switchRequests('acc', set(own(), other), 'shop', true)).toEqual([]);
  });
  it('turns every rule off that uses the list, and no other', () => {
    expect(switchRequests('acc', set(own(), other, own({ id: 'r2' }), own({ id: 'r3', enabled: false })), 'shop', false).map((r) => [r.path.split('/').at(-1), (r.body as Row).enabled])).toEqual([['r1', false], ['r2', false]]);
    expect(switchRequests('acc', null, 'shop', false)).toEqual([]);
  });
  it('knows which lists are in use', () => {
    expect([inUse(null, 'shop'), inUse(set(other), 'shop'), inUse(set(own({ enabled: false })), 'shop'), inUse(set(own({ enabled: undefined })), 'shop'), inUse(set(own()), 'shop')]).toEqual([false, false, false, true, true]);
  });
});

/* ---------- Web Analytics ---------- */

describe('figures of a site', () => {
  const now = Date.parse('2026-12-25T13:44:10.500Z');
  const [day, week] = PERIODS;
  it('names hours and days like Cloudflare does', () => {
    expect([slotsOf(day, now)[0], slotsOf(day, now).at(-1), slotsOf(day, now).length]).toEqual(['2026-12-24T14:00:00Z', '2026-12-25T13:00:00Z', 24]);
    expect([slotsOf(week, now)[0], slotsOf(week, now).at(-1), slotsOf(week, now).length]).toEqual(['2026-12-19', '2026-12-25', 7]);
  });
  it('shows a slot without visits as zero', () => {
    expect(perSlot(['a', 'b'], [{ count: 5, sum: { visits: 2 }, dimensions: { value: 'b' } }])).toEqual([{ slot: 'a', views: 0, visits: 0 }, { slot: 'b', views: 5, visits: 2 }]);
  });
  it('ranks entries, adds up those with the same name, and leaves out empty ones', () => {
    const groups = [['', 3], ['XX', 4], ['LK', 5], ['US', 0]].map(([value, count]) => ({ count: count as number, dimensions: { value: value as string } }));
    expect(ranked(groups, (v) => (v === '' || v === 'XX' ? 'Unknown' : v), (g) => g.count)).toEqual([{ label: 'Unknown', value: 7 }, { label: 'LK', value: 5 }]);
  });
  it('rates page speed, and says nothing about what was not measured', () => {
    const [lcp, inp, cls] = VITALS;
    expect([rate(lcp, 2_500_000), rate(lcp, 2_500_001), rate(lcp, 4_000_001), rate(inp, 200_000), rate(cls, 0), rate(cls, 0.3)]).toEqual(['good', 'fair', 'poor', 'good', 'good', 'poor']);
    expect([rate(lcp, 0), rate(inp, -1), rate(cls, -1), rate(lcp, null), rate(lcp, undefined)]).toEqual([null, null, null, null, null]);
    expect([lcp.show(1_840_000), inp.show(264_400), cls.show(0.043)]).toEqual(['1.8 s', '264 ms', '0.04']);
  });
});

/* ---------- Definitions ---------- */

const product = (page: string, id = page) => SECTIONS[page].find((d) => d.id === id)!;
const child = (page: string, id: string, row: Row) => product(page, id).child!(row);
const added = (def: Resource, change: Form) => { const form = { ...toForm(def.fields!), ...change }, body = createBody(def.fields!, form, def.create!.fixed); expect(formProblem(def.fields!, form, 'create')).toBeNull(); return def.create!.prepare ? def.create!.prepare(body, { picked: {} }) : body; };

describe('new products', () => {
  it('adds login methods with what each kind needs', () => {
    const def = product('access', 'login-methods');
    // The body that Cloudflare documents for a one-time PIN.
    expect(added(def, { name: 'One-time PIN' })).toEqual({ type: 'onetimepin', name: 'One-time PIN', config: {} });
    expect(added(def, { type: 'okta', name: 'Staff', 'config.client_id': 'abc', 'config.client_secret': ' s ', 'config.okta_account': 'https://example.okta.com' })).toEqual({ type: 'okta', name: 'Staff', config: { client_id: 'abc', client_secret: ' s ', okta_account: 'https://example.okta.com' } });
    expect(formProblem(def.fields!, { ...toForm(def.fields!), type: 'github', name: 'x', 'config.client_id': 'abc' }, 'create')).toBe('Client secret is required.');
    expect(def.edit).toBeUndefined();
    expect(def.hide).toContain('config.client_secret');
  });
  it('asks before the renewal of a domain changes, and offers only the other state', () => {
    const { actions } = product('registrar');
    for (const [auto_renew, label] of [[true, 'Turn off automatic renewal'], [false, 'Turn on automatic renewal']] as const) {
      const shown = actions!.filter((a) => a.when!({ auto_renew }));
      expect(shown.map((a) => [a.label, a.method, a.fixed])).toEqual([[label, 'PATCH', { auto_renew: !auto_renew }]]);
      expect(shown[0].confirm).toBeTruthy();
    }
  });
  it('connects a Worker or a service to a queue', () => {
    const def = child('queues', 'queues', { queue_id: 'a/b' });
    expect(def.path).toBe('queues/a%2Fb/consumers');
    expect(added(def, { script_name: 'mailer' })).toEqual({ type: 'worker', script_name: 'mailer', settings: { batch_size: 10, max_retries: 3 } });
    expect(added(def, { type: 'http_pull', script_name: 'mailer', dead_letter_queue: 'failed' })).toEqual({ type: 'http_pull', settings: { batch_size: 10, max_retries: 3 }, dead_letter_queue: 'failed' });
  });
  it('asks for the source of a search in one field at a time', () => {
    const def = child('ai-search', 'ai-search', { name: 'help' });
    for (const type of ['r2', 'web-crawler', 'd1']) expect(visible(def.fields!, { ...toForm(def.fields!), type }, 'create').filter((f) => f.path === 'source'), type).toHaveLength(1);
    expect(added(def, { id: 'docs', type: 'web-crawler', source: 'https://example.com' })).toEqual({ id: 'docs', type: 'web-crawler', source: 'https://example.com' });
    expect(added(def, { id: 'docs', type: 'd1', source: 'uuid', 'source_params.d1.query': 'SELECT 1 AS id', token_id: 't' })).toEqual({ id: 'docs', type: 'd1', source: 'uuid', source_params: { d1: { query: 'SELECT 1 AS id' } }, token_id: 't' });
    expect(def.actions![0].fixed).toEqual({});
  });
  it('sends people for a group as a list', () => expect(added(child('members', 'groups', { id: 'g' }), { id: 'm1' })).toEqual([{ id: 'm1' }]));
  it('never keeps the stream key of an output', () => expect(child('stream', 'live', { uid: 'x' }).hide).toEqual(['streamKey']));
  it('puts the pages for errors beside the other rules, under the same permission as those rules', () => {
    expect(ZONE.snippets.map((d) => d.id)).toContain('error-pages');
    expect(byHand('edit').filter((p) => p.name === 'Custom Error Rules')).toHaveLength(1);
  });
});
