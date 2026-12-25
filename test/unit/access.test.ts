import { describe, expect, it } from 'vitest';
import { fromOrigins, fromRules, toOrigins, toRules } from '../../src/renderer/src/lib/access';

describe('access rules', () => {
  const pairs: [string, object][] = [
    ['everyone', { everyone: {} }],
    ['@example.com', { email_domain: { domain: 'example.com' } }],
    ['ana@example.com', { email: { email: 'ana@example.com' } }],
    ['203.0.113.0/28', { ip: { ip: '203.0.113.0/28' } }],
    ['2001:db8::/32', { ip: { ip: '2001:db8::/32' } }],
  ];
  it.each(pairs)('turns %s into a rule and back', (text, rule) => {
    expect(toRules([text])).toEqual([rule]);
    expect(fromRules([rule])).toBe(text);
  });
  it('reads "everyone" in any case, and gives single addresses a prefix', () => {
    expect(toRules(['Everyone', '203.0.113.7', '2001:db8::7'])).toEqual([{ everyone: {} }, { ip: { ip: '203.0.113.7/32' } }, { ip: { ip: '2001:db8::7/128' } }]);
  });
  // Cloudflare would refuse these with a message about JSON, or accept a rule that matches nobody.
  it.each(['example.com', 'ana', 'every one', 'cafe', 'ada', '12', '203.0.113', '203.0.113.0/', '@', 'ana@'])('explains that %j is not a rule', (text) => expect(() => toRules([text])).toThrow(/is not an email address/));
  it('does not pretend to show rules that it cannot write back', () => {
    expect(fromRules([{ email: { email: 'ana@example.com' } }, { 'github-organization': { name: 'acme' } }])).toBeNull();
    expect(fromRules([{ email: { email: 'a@example.com' }, geo: { country_code: 'LK' } }])).toBeNull();
    expect(fromRules([{}])).toBeNull();
  });
  it('shows no rules as an empty field', () => expect(fromRules([])).toBe(''));
});

describe('load balancer origins', () => {
  const old = [
    { name: 'primary', address: '203.0.113.10', enabled: false, weight: 0.4, port: 8443, header: { Host: ['example.com'] } },
    { name: '198.51.100.1', address: '198.51.100.1', enabled: true, weight: 1 },
  ];
  it('writes a name only where there is one', () => expect(fromOrigins(old)).toBe('primary 203.0.113.10\n198.51.100.1'));
  it('gives back unchanged origins with everything the form does not show', () => expect(toOrigins(fromOrigins(old)!.split('\n'), old)).toEqual(old));
  it('keeps weight, port and state when an origin is renamed', () => expect(toOrigins(['main 203.0.113.10'], old)).toEqual([{ ...old[0], name: 'main' }]));
  it('turns new origins on, and reads names with spaces', () => expect(toOrigins(['203.0.113.77', 'second web server origin.example.com'], undefined)).toEqual([{ enabled: true, name: '203.0.113.77', address: '203.0.113.77' }, { enabled: true, name: 'second-web-server', address: 'origin.example.com' }]));
  it('tells origins with the same address apart by name', () => {
    const twins = [{ name: 'a', address: 'x.example.com', port: 1 }, { name: 'b', address: 'x.example.com', port: 2 }];
    expect(toOrigins(['b x.example.com', 'a x.example.com'], twins).map((o) => o.port)).toEqual([2, 1]);
  });
  it('does not rename an origin whose name has spaces when another one is added', () => {
    const spaced = [{ name: 'Main server', address: '203.0.113.10', weight: 0.4 }];
    expect(toOrigins([...fromOrigins(spaced)!.split('\n'), '203.0.113.11'], spaced)[0]).toMatchObject({ name: 'Main server', weight: 0.4 });
  });
});
