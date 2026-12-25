import { describe, expect, it } from 'vitest';
import { allowedSenders, blockedSenders, protectedNames, trustedDomains } from '../../src/renderer/src/data/email-security';
import { deliverText, isDangerous, moveProblem, patternProblem, picture, recipients, releaseProblem, verdictOf, VERDICTS, whereabouts, type Message } from '../../src/renderer/src/lib/email-security';
import { createBody, toForm, type Form, type Resource, type Row } from '../../src/renderer/src/lib/resource';
import { connectCommand, nodeProblem, readToken } from '../../src/renderer/src/lib/mesh';

const added = (def: Resource, change: Form) => def.create!.prepare!(createBody(def.fields!, { ...toForm(def.fields!), ...change }, def.create!.fixed), { picked: {} }) as Row;
const message = (more: Partial<Message>): Message => ({ id: 'a', to: ['noor@example.com'], final_disposition: 'SPAM', ...more });

describe('senders', () => {
  it('fit their kind', () => {
    const right: [string, string][] = [['EMAIL', 'a.b+c@example.com'], ['DOMAIN', 'mail.example.com'], ['IP', '203.0.113.7'], ['IP', '203.0.113.0/24'], ['IP', '2001:db8::/48'], ['IP', '2001:db8::1']];
    for (const [kind, value] of right) expect(patternProblem(kind, value), value).toBeNull();
    const wrong: [string, string][] = [['EMAIL', 'example.com'], ['EMAIL', '@example.com'], ['EMAIL', 'a@b'], ['EMAIL', 'a@example.com, b@example.com'], ['EMAIL', 'a@b@example.com'], ['DOMAIN', 'a@example.com'], ['DOMAIN', 'com'], ['DOMAIN', '*.example.com'], ['DOMAIN', ''], ['IP', '203.0.113'], ['IP', '203.0.113.0/33'], ['IP', '203.0.113.0/24/1'], ['IP', 'example.com']];
    for (const [kind, value] of wrong) expect(patternProblem(kind, value), value).toBeTypeOf('string');
  });
  it('are never a large part of the internet', () => {
    expect(patternProblem('IP', '0.0.0.0/0')).toMatch('large part');
    expect(patternProblem('IP', '2000::/3')).toMatch('large part');
  });
});

describe('an allowed sender', () => {
  it('is still tested for attacks, unless somebody asks for more', () => {
    expect(added(allowedSenders, { pattern: 'news@example.com' })).toEqual({ is_regex: false, is_exempt_recipient: false, pattern_type: 'EMAIL', pattern: 'news@example.com', verify_sender: true, is_trusted_sender: false, is_acceptable_sender: true });
    const free = added(allowedSenders, { pattern: 'news@example.com', is_trusted_sender: true });
    expect(free).toMatchObject({ is_trusted_sender: true, is_acceptable_sender: false });
    expect(allowedSenders.create!.confirm!(free)).toMatch('attacks reach your people');
    expect(allowedSenders.create!.confirm!(added(allowedSenders, { pattern: 'news@example.com' }))).toBeUndefined();
  });
  it('asks again when a sender without tests changes to another one', () => {
    const ask = allowedSenders.edit!.confirm!;
    expect(ask({ pattern: 'b@example.com' }, { is_trusted_sender: true })).toMatch('attacks');
    expect(ask({ comments: 'x' }, { is_trusted_sender: true })).toBeUndefined();
    expect(ask({ pattern: 'b@example.com', is_trusted_sender: false }, { is_trusted_sender: true })).toBeUndefined();
  });
  it('asks when anybody could use the name of a sender without tests', () => {
    const ask = allowedSenders.edit!.confirm!;
    expect(ask({ verify_sender: false }, { is_trusted_sender: true, verify_sender: true })).toMatch('attacks');
    expect(ask({ verify_sender: true }, { is_trusted_sender: true })).toBeUndefined();
    expect(ask({ verify_sender: false }, { is_trusted_sender: false })).toBeUndefined();
    expect(ask({ verify_sender: false, is_trusted_sender: false }, { is_trusted_sender: true })).toBeUndefined();
  });
  it('is checked with the kind that it has at Cloudflare', () => {
    const prepare = allowedSenders.edit!.prepare!, row = { pattern: 'example.com', pattern_type: 'DOMAIN' };
    expect(() => prepare({ pattern: 'a@example.com' }, { row, picked: {} })).toThrow('without the part before');
    expect(prepare({ comments: 'x' }, { row, picked: {} })).toEqual({ comments: 'x' });
  });
  it('ends after the chosen time', () => {
    const days = (Date.parse(added(allowedSenders, { pattern: 'a@example.com', expires_at: '30' }).expires_at) - Date.now()) / 86_400_000;
    expect(days).toBeCloseTo(30, 2);
    expect(added(allowedSenders, { pattern: 'a@example.com' })).not.toHaveProperty('expires_at');
  });
});

describe('a blocked sender', () => {
  const row = { pattern: 'a@example.net', pattern_type: 'EMAIL' };
  it('asks before a whole domain is blocked, for a new entry and for an old one', () => {
    const all = 'Nobody in your organization gets mail from example.net any more.';
    expect(blockedSenders.create!.confirm!(added(blockedSenders, { pattern_type: 'DOMAIN', pattern: 'example.net' }))).toBe(all);
    expect(blockedSenders.create!.confirm!(added(blockedSenders, { pattern: 'a@example.net' }))).toBeUndefined();
    const ask = blockedSenders.edit!.confirm!, domain = { pattern: 'example.org', pattern_type: 'DOMAIN' };
    expect(ask({ pattern_type: 'DOMAIN', pattern: 'example.net' }, row)).toBe(all);
    expect(ask({ pattern: 'example.net' }, domain)).toBe(all);
    expect(ask({ pattern: 'b@example.net' }, row)).toBeUndefined();
    expect(ask({ comments: 'x' }, domain)).toBeUndefined();
  });
  // Its messages are made from this word. “Sender added” could mean that the sender was allowed.
  it('is not called only a sender', () => expect(blockedSenders.noun).toBe('blocked sender'));
});

it('leaves entries alone that this app does not fully show', () => {
  const can = (def: Resource, row: Row) => def.edit!.when!(row);
  expect([can(allowedSenders, { is_regex: true }), can(allowedSenders, { is_exempt_recipient: true }), can(blockedSenders, { pattern_type: 'UNKNOWN' }), can(trustedDomains, { is_regex: true }), can(protectedNames, { provenance: 'SNOOPY-OKTA' }), can(protectedNames, { directory_id: 3 })]).toEqual(Array(6).fill(false));
  expect([can(allowedSenders, {}), can(protectedNames, { provenance: 'A1S_INTERNAL', directory_id: null })]).toEqual([true, true]);
  expect(protectedNames.remove!.when!({ provenance: 'SNOOPY-OKTA' })).toBe(false);
});

it('needs a reason to trust a domain', () => {
  expect(() => added(trustedDomains, { pattern: 'example.net', is_similarity: false })).toThrow('at least one');
  expect(added(trustedDomains, { pattern: 'example.net' })).toEqual({ is_regex: false, pattern: 'example.net', is_similarity: true, is_recent: false });
});

describe('a message', () => {
  it('counts as dangerous unless Cloudflare says otherwise', () => {
    const is = (final_disposition: string | null) => isDangerous({ final_disposition });
    expect(['MALICIOUS', 'MALICIOUS-BEC', 'SUSPICIOUS', 'SPOOF', 'ENCRYPTED', 'UNKNOWN', 'SOMETHING-NEW', null].map(is)).toEqual(Array(8).fill(true));
    expect(['SPAM', 'BULK', 'NONE', 'EXTERNAL'].map(is)).toEqual(Array(4).fill(false));
    expect(verdictOf({ final_disposition: 'SOMETHING-NEW' })[0]).toBe('SOMETHING-NEW');
    expect(Object.keys(VERDICTS)).toHaveLength(10);
  });
  it('is delivered only after typing, if it is dangerous', () => {
    expect(deliverText(message({}), 'the inbox')).toEqual({ body: 'noor@example.com finds the message in the inbox and can open its links and attachments.' });
    const bad = deliverText(message({ final_disposition: 'SPOOF', client_recipients: ['a@example.com', 'b@example.com'] }), 'the inbox');
    expect(bad.typed).toBe('deliver');
    expect(bad.body).toMatch('spoof. The sender is probably not who it says. 2 people can then');
  });
  it('names the real recipients once, and where it is', () => {
    expect(recipients(message({ client_recipients: ['a@example.com', 'a@example.com'] }))).toEqual(['a@example.com']);
    expect(whereabouts(message({ is_quarantined: true, delivery_status: ['delivered'] }))).toBe('In quarantine');
    expect(whereabouts(message({ delivery_status: ['delivered', 'something'] }))).toBe('Delivered, something');
  });
});

describe('an answer to a release or a move', () => {
  it('can be a failure although the request worked', () => {
    expect(releaseProblem('a', [{ id: 'a', delivered: ['x@example.com'], undelivered: [], failed: null }])).toBeNull();
    expect(releaseProblem('a', [{ id: 'a', delivered: ['x@example.com'], undelivered: ['y@example.com'] }])).toBe('Cloudflare could not deliver it to y@example.com. x@example.com got it.');
    expect(releaseProblem('a', [])).toMatch('did not say');
    expect(moveProblem([{ success: true }])).toBeNull();
    expect(moveProblem([{ success: true }, { success: false, recipient: 'y@example.com', status: 'No mailbox' }])).toBe('Could not be moved for y@example.com: No mailbox.');
    expect(moveProblem([])).toMatch('moved nothing');
  });
});

it('shows what turns the direction of an address', () => {
  const odd = 'moc.elpmaxe@a\u202e', shown = 'moc.elpmaxe@a[U+202E]';
  expect(deliverText(message({ to: [odd] }), 'the inbox').body).toBe(`${shown} finds the message in the inbox and can open its links and attachments.`);
  expect(releaseProblem('a', [{ id: 'a', delivered: [odd], failed: [odd] }])).toBe(`Cloudflare could not deliver it to ${shown}. ${shown} got it.`);
  expect(moveProblem([{ success: false, recipient: odd }])).toBe(`Could not be moved for ${shown}.`);
});

it('shows only a real picture as the message', () => {
  expect(picture('iVBORw0KGgoAAAA+/w==\n')).toBe('data:image/png;base64,iVBORw0KGgoAAAA+/w==');
  for (const bad of ['<svg onload=x>', 'iVBORw0KGgo" onerror="x', '', undefined, 5]) expect(picture(bad)).toBeNull();
});

describe('a Mesh node', () => {
  it('puts nothing but the token into the command', () => {
    expect(connectCommand(readToken('eyJhIjoibWFkZS11cCJ9.abc_-=='))).toBe('sudo warp-cli --accept-tos connector new eyJhIjoibWFkZS11cCJ9.abc_-== && sudo warp-cli --accept-tos connect');
    for (const bad of ['', 'short', 'eyJhIjoibWFkZS11cCJ9 && rm -rf /', '$(id)aaaaaaaaaaaaaaaaaaaaaaaa', null, { token: 'x' }]) expect(() => readToken(bad)).toThrow('no usable token');
  });
  it('has a name of its own', () => {
    expect(nodeProblem(' ', [])).toBe('Enter a name.');
    expect(nodeProblem('Office', [{ name: 'office' }])).toMatch('already a node');
    expect(nodeProblem('Lab', [{ name: 'office' }])).toBeNull();
  });
});
