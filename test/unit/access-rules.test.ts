import { describe, expect, it } from 'vitest';
import * as r from '../../src/renderer/src/lib/access-rules';
import type { Row } from '../../src/renderer/src/lib/resource';

const names: r.Names = {
  logins: [{ id: 'g', type: 'google-apps', name: 'Google' }, { id: 'pin', type: 'onetimepin', name: '' }, { id: 'gh', type: 'github', name: 'Developers' }],
  groups: [{ id: 'admins', name: 'Admins', include: [{ email: { email: 'ana@example.com' } }] }, { id: 'world', name: 'World', include: [{ everyone: {} }] }, { id: 'loop', name: 'Loop', include: [{ group: { id: 'loop' } }] }, { id: 'dach', name: 'DACH', include: [{ geo: { country_code: 'DE' } }, { geo: { country_code: 'AT' } }] }],
  tokens: [{ id: 't', name: 'Pipeline' }], checks: [{ id: 'disk', name: 'Disk encrypted', type: 'disk_encryption' }, { id: 'warp', name: 'Client on', type: 'warp' }], lists: [{ id: 'l', name: 'Contractors', type: 'EMAIL' }], apps: [],
};
const at = (domain: string): Row => ({ email_domain: { domain } }), mail = (email: string): Row => ({ email: { email } }), via = (id: string): Row => ({ login_method: { id } }), geo = (country_code: string): Row => ({ geo: { country_code } }), group = (id: string): Row => ({ group: { id } }), all: Row = { everyone: {} };
const policy = (include: Row[], more: Partial<r.Policy> = {}): r.Policy => ({ id: 'p', name: 'P', decision: 'allow', include, exclude: [], require: [], ...more });

describe('a policy in plain words', () => {
  it.each([
    ['Everyone at example.com who signs in with Google can open it after signing in.', policy([at('example.com')], { require: [via('g')] })],
    ['Everyone who signs in with Google and is in Germany can open it after signing in.', policy([via('g')], { require: [geo('DE')] })],
    ['Everyone at example.com or example.net can open it after signing in.', policy([at('example.com'), at('@example.net')])],
    ['ana@example.com and everyone in the group “Admins”, but only if they use a device that passes “Disk encrypted”, can open it after signing in.', policy([mail('ana@example.com'), group('admins')], { require: [{ device_posture: { integration_uid: 'disk' } }] })],
    ['Everyone at example.com and everyone in the group “Admins”, but only if they are in Germany and have a risk score that is low, can open it after signing in.', policy([at('example.com'), group('admins')], { require: [geo('DE'), { user_risk_score: { user_risk_score: ['low'] } }] })],
    ['Everyone at example.com, except old@example.com, can open it after signing in.', policy([at('example.com')], { exclude: [mail('old@example.com')] })],
    ['Programs with the service token “Pipeline” can open it without signing in.', policy([{ service_token: { token_id: 't' } }], { decision: 'non_identity' })],
    ['Everyone at example.org cannot open it.', policy([at('example.org')], { decision: 'deny' })],
    ['Everyone who signs in with a one-time PIN can open it after signing in.', policy([via('pin')])],
    ['Everyone in the team api of the GitHub organization acme can open it after signing in.', policy([{ 'github-organization': { name: 'acme', team: 'api', identity_provider_id: 'gh' } }])],
    ['This policy lets nobody in.', policy([])],
  ] as [string, r.Policy][])('%s', (text, p) => expect(r.saysPolicy(p, names)).toBe(text));

  it('shortens long lists of people, and says what it does not know', () => {
    expect(r.saysPolicy(policy(['a', 'b', 'c', 'd', 'e', 'f'].map((n) => mail(`${n}@example.com`))), names)).toBe('a@example.com, b@example.com, c@example.com and 3 more can open it after signing in.');
    expect(r.saysPolicy(policy([{ brand_new_rule: { x: 1 } }]), names)).toMatch(/^Whoever matches a rule that Slopflare does not know/);
    expect(r.saysPolicy(policy([group('gone')]), names)).toContain('“one that no longer exists”');
    expect(r.saysPolicy(policy([group('admins')]), { groups: null })).toContain('“admins”');
    // It can stand on a page that was not loaded.
    expect(r.saysPolicy(policy([group('far')]), { ...names, cut: ['groups'] })).toContain('“far”');
  });
  it('has words for every kind of rule', () => {
    for (const kind of r.RULES) {
      const value = Object.fromEntries(kind.inputs.map((i) => [i.path, i.path === 'user_risk_score' ? ['low'] : 'x'])), rule = { [kind.id]: value };
      expect(r.kindOf(rule), kind.id).toBe(kind);
      for (const text of [...r.phrases([rule], {}), ...r.demands([rule], {})]) expect(text, kind.id).not.toMatch(/undefined|\[object|“”/);
      if (kind.id !== 'everyone') expect(r.demands([rule], {})[0], kind.id).toMatch(/^(have|be|use|send|sign|meet) /);
    }
  });
});

describe('who gets in', () => {
  const state = (...list: r.Policy[]) => r.stateOf(list.map((p, i) => ({ precedence: i + 1, ...p })), names);
  it('tells closed, public, open to all, loose and limited apart', () => {
    expect(state()).toBe('closed');
    expect(state(policy([at('example.org')], { decision: 'deny' }))).toBe('closed');
    expect(state(policy([all], { decision: 'bypass' }))).toBe('public');
    expect(state(policy([all]))).toBe('anybody');
    expect(state(policy([group('world')]))).toBe('anybody');
    expect(state(policy([{ ip: { ip: '0.0.0.0/0' } }], { decision: 'bypass' }))).toBe('public');
    for (const rule of [via('pin'), via('gh'), geo('DE'), at('gmail.com'), group('dach'), { device_posture: { integration_uid: 'warp' } }]) expect(state(policy([rule])), JSON.stringify(rule)).toBe('loose');
    for (const rule of [at('example.com'), via('g'), group('admins'), { ip: { ip: '203.0.113.0/24' } }]) expect(state(policy([rule])), JSON.stringify(rule)).toBe('limited');
  });
  it('believes a condition that names people, and not one that everybody can meet', () => {
    expect(state(policy([all], { require: [at('example.com')] }))).toBe('limited');
    expect(state(policy([all], { require: [geo('DE')] }))).toBe('loose');
    expect(state(policy([via('pin')], { require: [group('admins')] }))).toBe('limited');
  });
  it('says that it does not know, whenever a name is missing', () => {
    const know = (n: r.Names, ...list: r.Policy[]) => r.stateOf(list.map((p, i) => ({ precedence: i + 1, ...p })), n), check = { device_posture: { integration_uid: 'disk' } };
    for (const decision of ['allow', 'bypass']) {
      // Still loading, refused, and not in the list: deleted, or on a page that was not loaded.
      for (const [rule, list] of [[group('world'), 'groups'], [via('pin'), 'logins'], [check, 'checks']] as [Row, r.Source][]) {
        for (const value of [undefined, null, []]) expect(know({ ...names, [list]: value }, policy([rule], { decision })), `${list} ${value}`).toBe('unknown');
        expect(know({ ...names, [list]: null }, policy([all], { decision, require: [rule] })), `require ${list}`).toBe('unknown');
      }
      expect(know(names, policy([{ brand_new_rule: { x: 1 } }], { decision }))).toBe('unknown');
      // What is inside of a group can be missing as well.
      expect(know({ ...names, groups: [{ id: 'in', include: [via('pin')] }], logins: null }, policy([group('in')], { decision }))).toBe('unknown');
    }
    expect(state(policy([group('loop')]))).toBe('unknown');
    // One condition that names people keeps the others out, whatever else is not known.
    expect(know({}, policy([group('world')], { require: [at('example.com')] }))).toBe('limited');
    expect(know({}, policy([at('example.com')]), policy([group('admins')]))).toBe('unknown');
    expect(know({}, policy([group('admins')]), policy([geo('DE')]))).toBe('loose');
    expect(know({}, policy([group('admins')]), policy([all]))).toBe('anybody');
    expect(know({}, policy([group('admins')], { decision: 'deny' }))).toBe('closed');
  });
  it('asks for everything that says who is in a group', () => {
    expect(r.sourcesOf([group('admins')]).sort()).toEqual(['checks', 'groups', 'logins']);
    expect(r.sourcesOf([at('example.com')])).toEqual([]);
  });
  it('follows the order of Cloudflare', () => {
    expect(state(policy([all], { decision: 'deny' }), policy([all]))).toBe('closed');
    // A group with an exception does not block everybody.
    const but = { ...names, groups: [{ id: 'most', name: 'Most', include: [all], exclude: [mail('ana@example.com')] }, { id: 'near', name: 'Near', include: [all], require: [geo('DE')] }] }, blocks = (id: string) => policy([group(id)], { decision: 'deny' });
    for (const id of ['most', 'near']) {
      expect(r.stateOf([{ ...blocks(id), precedence: 1 }, { ...policy([mail('ana@example.com')]), precedence: 2 }], but), id).toBe('limited');
      expect(r.notesOf(blocks(id), but), id).toEqual([]);
    }
    expect(state(blocks('world'), policy([all]))).toBe('closed');
    // A policy without a sign-in is looked at first, wherever it stands.
    expect(state(policy([all], { decision: 'deny' }), policy([all], { decision: 'bypass' }))).toBe('public');
    expect(r.inForce([{ ...policy([]), id: 'a', precedence: 1 }, { ...policy([], { decision: 'bypass' }), id: 'b', precedence: 3 }, { ...policy([], { decision: 'deny' }), id: 'c', precedence: 2 }]).map((p) => p.id)).toEqual(['b', 'a', 'c']);
  });
});

describe('warnings before saving', () => {
  const notes = (p: r.Policy) => r.notesOf(p, names).map((n) => `${n.level} ${n.text}`);
  it('say when everybody could come in', () => {
    expect(notes(policy([all]))[0]).toMatch(/^bad .*everybody in the world who has an email address/);
    expect(notes(policy([via('pin')]))[0]).toMatch(/^bad .*with an email address/);
    expect(notes(policy([via('gh')]))[0]).toMatch(/^bad .*a GitHub account/);
    expect(notes(policy([at('gmail.com')]))[0]).toMatch(/^bad .*gmail\.com/);
    expect(notes(policy([geo('DE')]))[0]).toMatch(/^bad .*these countries/);
    expect(notes(policy([all], { decision: 'bypass' }))[0]).toMatch(/^bad .*public.*nothing is logged/);
    expect(notes(policy([all], { decision: 'non_identity' }))[0]).toMatch(/^bad .*without signing in/);
  });
  it('say when it is not known who could', () => {
    const on = (n: r.Names, decision = 'bypass') => r.notesOf(policy([group('world')], { decision }), n).filter((x) => x.level === 'bad');
    expect(on({ ...names, groups: null })[0].text).toMatch(/could not read.*everybody on the internet, without signing in/);
    expect(on({ ...names, groups: null }, 'allow')[0].text).toMatch(/could not read.*anybody who can sign in/);
    expect(on({ ...names, groups: undefined })[0]).toMatchObject({ wait: true });
    expect(on({ ...names, groups: null }, 'deny')).toEqual([]);
  });
  it('say when nobody could', () => {
    expect(notes(policy([at('example.com')], { require: [geo('DE'), geo('AT')] }))[0]).toMatch(/^bad Nobody can be in two countries at once/);
    expect(notes(policy([at('example.com')], { require: [at('example.com'), at('example.net')] }))[0]).toMatch(/^bad Nobody can have an address at two domains at once/);
    expect(notes(policy([at('example.com')], { exclude: [all] }))[0]).toMatch(/^bad Everyone is excepted/);
  });
  it('know which rules count under which decision', () => {
    expect(notes(policy([at('example.com')], { decision: 'bypass' }))[0]).toMatch(/^warn .*before anybody has signed in/);
    expect(notes(policy([group('admins')], { decision: 'non_identity' }))[0]).toMatch(/^warn .*before anybody has signed in/);
    expect(notes(policy([at('example.com'), { any_valid_service_token: {} }]))[0]).toMatch(/^warn Service tokens only work/);
    expect(r.offered('bypass').some((k) => k.identity)).toBe(false);
    expect(r.offered('allow').some((k) => k.program)).toBe(false);
    expect(r.offered(undefined)).toHaveLength(r.RULES.length);
  });
  it('are silent about an ordinary policy', () => {
    for (const p of [policy([at('example.com')]), policy([group('admins')], { require: [geo('DE')] }), policy([{ service_token: { token_id: 't' } }], { decision: 'non_identity' }), policy([at('example.org')], { decision: 'deny' }), policy([geo('DE')], { decision: 'deny' })]) expect(notes(p)).toEqual([]);
  });
});

describe('the form', () => {
  const rules: Row[] = [mail('ana@example.com'), geo('DE'), mail('ben@example.com'), { device_posture: { integration_uid: 'disk', account_id: 'other' } }, { saml: { identity_provider_id: 's', attribute_name: 'dep', attribute_value: 'it', extra: true } }, { user_risk_score: { user_risk_score: ['low', 'medium'] } }, { brand_new_rule: { x: 1 } }, { cloudflare_account_member: { account_id: 'abc' } }, { email: { email: 'c@example.com' }, geo: { country_code: 'LK' } }];
  it('gives back every rule that nobody touched, also those that it does not know', () => {
    const back = r.toRules(r.toLines(rules));
    expect(back).toHaveLength(rules.length);
    for (const rule of rules) expect(back).toContain(rule);
  });
  it('keeps two rules about the risk score apart, because both of them have to fit', () => {
    const both: Row[] = [{ user_risk_score: { user_risk_score: ['low', 'medium'] } }, { user_risk_score: { user_risk_score: ['medium', 'high'] } }];
    expect(r.toRules(r.toLines(both))).toEqual(both);
    expect(r.demands(both, {})).toEqual(['have a risk score that is low or medium, and also medium or high']);
  });
  it('changes one value and keeps what it does not show', () => {
    const lines = r.toLines(rules), posture = lines.find((l) => l.kind === 'device_posture')!, saml = lines.find((l) => l.kind === 'saml')!, mails = lines.find((l) => l.kind === 'email')!;
    expect(mails.values).toEqual(['ana@example.com', 'ben@example.com']);
    posture.values.push('warp');
    saml.parts.attribute_value = 'hr';
    mails.values.shift();
    const back = r.toRules(lines);
    expect(back).toContainEqual({ device_posture: { integration_uid: 'disk', account_id: 'other' } });
    expect(back).toContainEqual({ device_posture: { integration_uid: 'warp' } });
    expect(back).toContainEqual({ saml: { identity_provider_id: 's', attribute_name: 'dep', attribute_value: 'hr', extra: true } });
    expect(back).not.toContainEqual(mail('ana@example.com'));
  });
  it('writes new rules as Cloudflare documents them', () => {
    const line = (kind: string, values: string[], parts = {}) => ({ ...r.newLine(kind), values, parts });
    expect(r.toRules([line('email_domain', ['@Example.com']), line('ip', ['203.0.113.7', '2001:db8::1', '10.0.0.0/8']), line('everyone', []), line('user_risk_score', ['low']), line('github-organization', [], { identity_provider_id: 'gh', name: ' acme ', team: '' })])).toEqual([
      { email_domain: { domain: 'example.com' } }, { ip: { ip: '203.0.113.7/32' } }, { ip: { ip: '2001:db8::1/128' } }, { ip: { ip: '10.0.0.0/8' } }, { everyone: {} }, { user_risk_score: { user_risk_score: ['low'] } }, { 'github-organization': { identity_provider_id: 'gh', name: 'acme' } },
    ]);
  });
  it('explains what is missing or wrong', () => {
    const wrong = (kind: string, values: string[], parts = {}) => r.linesProblem([{ ...r.newLine(kind), values, parts }]);
    expect(wrong('email', [])).toMatch(/Choose something/);
    expect(wrong('email', ['ana'])).toMatch(/not an email address/);
    expect(wrong('email_domain', ['example'])).toMatch(/not a domain/);
    for (const v of ['300.1.1.1', '10.0.0.0/40', 'cafe', '1.2.3']) expect(wrong('ip', [v]), v).toMatch(/not an IP address/);
    expect(wrong('okta', [], { identity_provider_id: 'x' })).toMatch(/needs the field “Name of the group”/);
    expect(wrong('external_evaluation', [], { evaluate_url: 'http://x.example.com', keys_url: 'https://x.example.com' })).toMatch(/https/);
    expect(wrong('github-organization', [], { identity_provider_id: 'gh', name: 'acme' })).toBeNull();
    // An old value that Cloudflare took once is no reason to refuse the rest.
    expect(r.linesProblem(r.toLines([{ email: { email: 'odd' } }]))).toBeNull();
  });
});

describe('what is sent', () => {
  it('keeps everything of a policy that the form does not show', () => {
    const now = { id: 'p', uid: 'p', name: 'Staff', decision: 'allow', include: [at('example.com')], exclude: [], require: [], reusable: true, app_count: 3, created_at: 'x', updated_at: 'y', approval_groups: [{ approvals_needed: 1 }], session_duration: null, some_new_setting: { a: 1 }, precedence: 2 };
    expect(r.ruleBody(now, { name: 'People' })).toEqual({ name: 'People', decision: 'allow', include: [at('example.com')], exclude: [], require: [], approval_groups: [{ approvals_needed: 1 }], some_new_setting: { a: 1 }, precedence: 2 });
    expect(r.ruleBody(now, { approval_groups: null })).not.toHaveProperty('approval_groups');
    // The policy then uses the session of its application.
    expect(r.ruleBody({ ...now, session_duration: '24h' }, { session_duration: null })).not.toHaveProperty('session_duration');
  });
  it('says when rules were taken away, and keeps a default group one', () => {
    expect(r.ruleBody({ name: 'G', include: [all], require: [geo('LK')], is_default: [all] }, { require: [] })).toEqual({ name: 'G', include: [all], require: [], exclude: [], is_default: true });
    expect(r.ruleBody({ name: 'G', include: [all], is_default: [] }, {})).not.toHaveProperty('is_default');
  });
});

it('reads times', () => {
  expect(['24h', '1h30m', '1440m', '0s', '730h', '2190h', '8760h', '90s', undefined, 'x'].map(r.timeWords)).toEqual(['1 day', '90 minutes', '1 day', 'every time', '1 month', '3 months', '12 months', '90 seconds', '', '']);
  expect([r.sessionChoice('1440m'), r.sessionChoice(undefined), r.sessionChoice('5h')]).toEqual(['24h', '', '5h']);
  expect(r.sessionChoices('5h').at(-1)).toEqual(['5h', '5 hours']);
  expect(r.sessionChoices('24h')).toBe(r.SESSIONS);
  // Cloudflare refuses other units and more than 30 days there.
  for (const [id] of r.MFA_TIMES) { expect(id).toMatch(/^\d+[mh]$/); expect(r.secondsOf(id)).toBeLessThanOrEqual(720 * 3600); }
});
