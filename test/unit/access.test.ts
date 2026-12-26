import { describe, expect, it } from 'vitest';
import { fromRules, toRules } from '../../src/renderer/src/lib/access';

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
