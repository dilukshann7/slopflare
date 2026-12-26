import { describe, expect, it } from 'vitest';
import { appAt, appsForHosts, include, isShared, newApp, openApp, peopleProblem, policyBody, readSignIn, rulesFor, type AccessApp, type Policy } from '../../src/renderer/src/lib/sign-in';

const staff: Policy = { id: 'p1', name: 'Staff', decision: 'allow', include: [{ email_domain: { domain: 'example.com' } }, { email: { email: 'guest@example.org' } }], precedence: 1, session_duration: '6h', approval_required: false };
const app = (id: string, destinations: AccessApp['destinations'], policies: Policy[] = [staff], more: Partial<AccessApp> = {}): AccessApp => ({ id, type: 'self_hosted', destinations, policies, ...more });

describe('which application protects a place', () => {
  const apps = [app('worker', [{ type: 'worker', worker_id: 't1' }]), app('all', [{ type: 'all_workers' }]), app('previews', [{ type: 'public', uri: '*.site.pages.dev' }]), app('both', [{ type: 'preview_worker', worker_id: 't1' }, { type: 'private', cidr: '10.0.0.0/8' }]), { id: 'old', domain: 'https://Admin.example.com/' }];
  it('finds a Worker by its ID, not by its name', () => {
    expect(appAt(apps, { type: 'worker', worker_id: 't1' })?.id).toBe('worker');
    expect(appAt(apps, { type: 'worker', worker_id: 't2' })).toBeUndefined();
    expect(appAt(apps, { type: 'all_workers' })?.id).toBe('all');
    expect(appAt(apps, { type: 'all_preview_workers' })).toBeUndefined();
  });
  it('compares addresses without protocol, case and a slash at the end', () => {
    expect(appAt(apps, { type: 'public', uri: '*.Site.pages.dev/*' })?.id).toBe('previews');
    expect(appAt(apps, { type: 'public', uri: 'admin.example.com' })?.id).toBe('old');
  });
  it('knows when an application protects more than this', () => expect([isShared(apps[0]), isShared(apps[3])]).toEqual([false, true]));
  it('finds rules for the addresses of a Worker, which count first', () => {
    const own = [app('one', [{ type: 'public', uri: 'api.example.com/admin' }]), app('star', [{ type: 'public', uri: '*.example.com' }]), app('other', [{ type: 'public', uri: 'example.org' }]), app('worker', [{ type: 'worker', worker_id: 't1' }])];
    expect(appsForHosts(own, ['api.example.com']).map((x) => [x.app.id, x.uri])).toEqual([['one', 'api.example.com/admin'], ['star', '*.example.com']]);
    expect(appsForHosts(own, ['notexample.com', 'example.com'])).toEqual([]);
  });
  it('finds rules for the routes of a Worker, on both sides of a *', () => {
    const own = ['*.example.com', 'example.com', 'shop.example.com/cart', '*.eu.example.com', '*.example.org'].map((uri) => app(uri, [{ type: 'public', uri }])), found = (route: string) => appsForHosts(own, [route]).map((x) => x.uri);
    // Every subdomain, but not the name itself.
    expect(found('*.example.com/*')).toEqual(['*.example.com', 'shop.example.com/cart', '*.eu.example.com']);
    expect(found('*example.com/*')).toEqual(['*.example.com', 'example.com', 'shop.example.com/cart', '*.eu.example.com']);
    expect(found('https://*.Shop.example.com/api/*')).toEqual(['*.example.com']);
    expect(found('example.com/*')).toEqual(['example.com']);
  });
  it('knows whether a wider rule still asks for a sign-in', () => {
    const everyone: Policy = { id: 'b', decision: 'bypass', include: [{ everyone: {} }] };
    const all = app('all', [{ type: 'all_workers' }]), open = app('open', [{ type: 'worker', worker_id: 't1' }], [everyone]), own = app('own', [{ type: 'worker', worker_id: 't1' }]), previews = app('previews', [{ type: 'all_preview_workers' }]);
    const asked = (...apps: AccessApp[]) => { const r = rulesFor(apps, 't1'); return [r.ownOpen, r.all?.id, r.previewsAsk]; };
    expect(asked()).toEqual([false, undefined, false]);
    expect(asked(all)).toEqual([false, 'all', true]);
    expect(asked(own)).toEqual([false, undefined, true]);
    expect(asked(previews)).toEqual([false, undefined, true]);
    // An exception for the Worker covers its previews too, and means nothing without a wider rule.
    expect(asked(open, all, previews)).toEqual([true, 'all', false]);
    expect(asked(open)).toEqual([true, undefined, false]);
    expect(asked(app('all', [{ type: 'all_workers' }], [everyone]))).toEqual([false, undefined, false]);
  });
});

describe('who gets in', () => {
  const read = (...policies: Policy[]) => readSignIn(app('x', [], policies));
  it('reads a simple list of people, so that it can be changed here', () => {
    expect(read(staff)).toMatchObject({ kind: 'limited', lines: '@example.com\nguest@example.org', members: false, policy: { id: 'p1' } });
    expect(read({ ...staff, include: [{ cloudflare_account_member: {} }] })).toMatchObject({ who: 'members of this Cloudflare account', lines: '', members: true });
  });
  it('says closed without a rule that lets somebody in', () => {
    expect(read()).toEqual({ kind: 'closed' });
    expect(read({ ...staff, decision: 'deny' })).toEqual({ kind: 'closed' });
  });
  it('says open only if everybody gets past it', () => {
    expect(read({ id: 'b', decision: 'bypass', include: [{ everyone: {} }] })).toEqual({ kind: 'open' });
    expect(read({ id: 'b', decision: 'bypass', include: [{ ip: { ip: '192.0.2.0/24' } }] }).kind).toBe('limited');
  });
  it('leaves everything that the form cannot show to the page of Access', () => {
    for (const p of [{ ...staff, reusable: true }, { ...staff, exclude: [{ email: { email: 'x@example.com' } }] }, { ...staff, require: [{ geo: { country_code: 'LK' } }] }, { ...staff, include: [{ group: { id: 'g1' } }] }, { ...staff, decision: 'non_identity' }]) expect((read(p) as { policy?: Policy }).policy, JSON.stringify(p)).toBeUndefined();
    expect((read(staff, { ...staff, id: 'p2' }) as { lines?: string }).lines).toBeUndefined();
  });
});

describe('the list of people', () => {
  it('needs somebody, and nobody by accident', () => {
    expect(peopleProblem('', false)).toBe('');
    expect(peopleProblem('', true)).toBeNull();
    expect(peopleProblem('@example.com\nmia@example.org', false)).toBeNull();
    expect(peopleProblem('everyone', false)).toMatch(/anybody/);
    expect(peopleProblem('any service token', false)).toMatch(/program/);
    expect(peopleProblem('mia', false)).toBeTruthy();
  });
  it('becomes the rules of Access', () => expect(include('@example.com\nmia@example.org', true)).toEqual([{ cloudflare_account_member: {} }, { email_domain: { domain: 'example.com' } }, { email: { email: 'mia@example.org' } }]));
  it('keeps the rest of a rule', () => {
    const body = policyBody({ ...staff, reusable: false, created_at: 'x', updated_at: 'y' }, include('mia@example.org', false));
    expect(body).toEqual({ name: 'Staff', decision: 'allow', precedence: 1, session_duration: '6h', approval_required: false, include: [{ email: { email: 'mia@example.org' } }] });
  });
});

it('makes applications with exactly one place and one rule', () => {
  const people = include('@example.com', false);
  expect(newApp('Access for api', { type: 'worker', worker_id: 't1' }, people)).toEqual({ type: 'self_hosted', name: 'Access for api', session_duration: '24h', destinations: [{ type: 'worker', worker_id: 't1' }], policies: [{ name: 'Allowed people', decision: 'allow', include: people, precedence: 1 }] });
  expect(newApp('Previews', { type: 'public', uri: '*.site.pages.dev' }, people)).toMatchObject({ domain: '*.site.pages.dev' });
  expect(openApp('Public access for api', { type: 'worker', worker_id: 't1' }).policies).toEqual([{ name: 'Everyone', decision: 'bypass', include: [{ everyone: {} }], precedence: 1 }]);
  // What is made can be read again.
  expect(readSignIn({ id: 'a', ...openApp('x', { type: 'all_workers' }) } as AccessApp)).toEqual({ kind: 'open' });
});
