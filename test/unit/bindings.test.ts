import { describe, expect, it } from 'vitest';
import { canEdit, classId, draftProblem, fromDraft, MORE, PAGES_MORE, toDraft, WORKER_KINDS } from '../../src/renderer/src/lib/bindings';
import { bindingDetail, bindingLabel, bindingTarget, changeBindings, type Binding } from '../../src/renderer/src/lib/worker';

/** One of each kind, as Cloudflare returns it. */
const SAMPLES: Binding[] = [
  { type: 'service', name: 'REPORTS', service: 'nightly-report', entrypoint: 'AdminApi', environment: 'production' },
  { type: 'durable_object_namespace', name: 'ROOMS', class_name: 'Room', script_name: 'chat' },
  { type: 'workflow', name: 'ORDERS', workflow_name: 'orders', class_name: 'Orders', script_name: 'shop' },
  { type: 'secrets_store_secret', name: 'TOKEN', store_id: 's1', secret_name: 'PAYMENTS' },
  { type: 'send_email', name: 'MAIL', allowed_destination_addresses: ['a@example.com', 'b@example.com'], allowed_sender_addresses: ['noreply@example.com'] },
  { type: 'ratelimit', name: 'LIMITER', namespace_id: '1001', simple: { limit: 100, period: 60 } },
  { type: 'mtls_certificate', name: 'CERT', certificate_id: 'c1' },
  { type: 'dispatch_namespace', name: 'CUSTOMERS', namespace: 'production', outbound: { worker: { service: 'proxy' } } },
  { type: 'pipelines', name: 'CLICKS', pipeline: 'p1' },
  { type: 'ai_search', name: 'SEARCH', instance_name: 'handbook', namespace: 'support' },
  { type: 'ai_search_namespace', name: 'SEARCHES', namespace: 'support' },
];

describe('the form of a binding', () => {
  it.each(SAMPLES.map((b) => [b.type, b] as const))('changes nothing in %s if nothing was changed', (type, old) => {
    const draft = toDraft(type, old, 'shop');
    expect(draftProblem(type, draft)).toBeNull();
    expect(fromDraft(type, old.name, draft, old, 'shop')).toEqual(old);
  });
  it.each(SAMPLES.map((b) => [b.type, b] as const))('can edit %s and say what it is', (_type, b) => {
    expect(canEdit(b)).toBe(true);
    expect(bindingLabel(b.type)).not.toBe(b.type);
    expect(bindingTarget(b)).toBeTruthy();
  });

  it('gives a service another target without the entrypoint of the old one', () => {
    const old = SAMPLES[0];
    expect(fromDraft('service', 'REPORTS', { ...toDraft('service', old), target: 'other', entrypoint: '' }, old)).toEqual({ type: 'service', name: 'REPORTS', service: 'other' });
    expect(fromDraft('service', 'REPORTS', { ...toDraft('service', old), entrypoint: 'Admin' }, { ...old, environment: 'staging' })).toEqual({ ...old, entrypoint: 'Admin', environment: 'staging' });
    expect(draftProblem('service', { ...toDraft('service', old), entrypoint: 'not a class' })).toMatch(/name of a class/);
  });
  it('names the script of a class only if it is another one', () => {
    const own = { ...toDraft('durable_object_namespace', undefined), target: classId('shop', 'Cart') };
    expect(fromDraft('durable_object_namespace', 'CART', own, undefined, 'shop')).toEqual({ type: 'durable_object_namespace', name: 'CART', class_name: 'Cart' });
    expect(fromDraft('durable_object_namespace', 'CART', own, undefined, 'web')).toEqual({ type: 'durable_object_namespace', name: 'CART', class_name: 'Cart', script_name: 'shop' });
    // A Pages project has the ID instead.
    expect(fromDraft('durable_object_namespace', 'CART', { ...own, target: 'abc123' }, SAMPLES[1])).toEqual({ type: 'durable_object_namespace', name: 'CART', namespace_id: 'abc123' });
  });
  it('does not keep the class of another Workflow', () => {
    const old = SAMPLES[2], next = fromDraft('workflow', 'ORDERS', { ...toDraft('workflow', old), target: classId('shop', 'refunds') }, old, 'web');
    expect(next).toEqual({ type: 'workflow', name: 'ORDERS', workflow_name: 'refunds', script_name: 'shop' });
  });
  it('keeps one fixed recipient as such, and reads lists', () => {
    const old: Binding = { type: 'send_email', name: 'MAIL', destination_address: 'a@example.com' }, draft = toDraft('send_email', old);
    expect(fromDraft('send_email', 'MAIL', draft, old)).toEqual(old);
    expect(fromDraft('send_email', 'MAIL', { ...draft, recipients: 'a@example.com\nb@example.com' }, old)).toEqual({ type: 'send_email', name: 'MAIL', allowed_destination_addresses: ['a@example.com', 'b@example.com'] });
    expect(fromDraft('send_email', 'MAIL', { ...draft, recipients: '' }, old)).toEqual({ type: 'send_email', name: 'MAIL' });
    expect(draftProblem('send_email', { ...draft, recipients: 'nobody' })).toMatch(/not an email address/);
  });
  it('gives every new rate limit a counter of its own', () => {
    const draft = toDraft('ratelimit', undefined);
    expect(draftProblem('ratelimit', draft)).toBeNull();
    expect(fromDraft('ratelimit', 'LIMITER', { ...draft, target: '7', limit: '5', period: '10' })).toEqual({ type: 'ratelimit', name: 'LIMITER', namespace_id: '7', simple: { limit: 5, period: 10 } });
    expect(draftProblem('ratelimit', { ...draft, period: '30' })).toMatch(/10 or 60/);
    expect(draftProblem('ratelimit', { ...draft, limit: '0' })).toMatch(/limit/);
  });
  it('needs a target', () => {
    for (const type of MORE.filter((t) => !['send_email', 'ratelimit'].includes(t))) expect(draftProblem(type, toDraft(type, undefined)), type).toBe('');
    expect(draftProblem('secrets_store_secret', { ...toDraft('secrets_store_secret', undefined), target: 'X' })).toBe('');
  });
  it('leaves the default namespace of AI Search out', () => expect(fromDraft('ai_search', 'SEARCH', { ...toDraft('ai_search', undefined), target: classId('default', 'docs') })).toEqual({ type: 'ai_search', name: 'SEARCH', instance_name: 'docs' }));
});

it('offers every kind once, with a name', () => {
  expect(new Set(WORKER_KINDS).size).toBe(WORKER_KINDS.length);
  for (const kind of [...WORKER_KINDS, ...PAGES_MORE]) expect(bindingLabel(kind), kind).not.toBe(kind);
  expect(canEdit({ type: 'assets', name: 'ASSETS' })).toBe(false);
});

it('says which counter, script or namespace a binding uses', () => {
  expect(bindingDetail(SAMPLES[1])).toContain('chat');
  expect(bindingDetail(SAMPLES[9])).toContain('support');
});

it('changes several bindings at once and inherits all others', () => {
  const now = [SAMPLES[0], SAMPLES[1], SAMPLES[6]];
  const one: Binding = { type: 'plain_text', name: 'STAGE', text: 'x' }, two = { ...SAMPLES[6], certificate_id: 'c2' };
  expect(changeBindings(now, { save: [one, two] })).toEqual([{ type: 'inherit', name: 'REPORTS' }, { type: 'inherit', name: 'ROOMS' }, one, two]);
});
