import { describe, expect, it } from 'vitest';
import {
  actionText, aliasBody, aliasError, aliasProblem, cents, CATEGORIES, deleteKeyText, dlpEffects, dlpProblem, guardrailEffects, guardrailsBody, isOldDlp, join, keySlug, lastsFor, nameOfProvider, nextReset, NEW_POLICY, NO_SECRET, perMillion, perToken, policyBody, policyChanges, policyEffects, policyForm, policyFromJson, policyState,
  lastUsed, preview, priceChange, priceProblem, readKey, readLabels, recordConflict, roleProblem, sameGuardrails, secretText, sharesBudget, simulatedText, testText, topUp, toRules, trustPolicy, whatText, whoText, type Policy, type PolicyForm, type ProviderKey,
} from '../../src/renderer/src/lib/gateway-rules';

describe('unsafe content', () => {
  const none = { prompt: {}, response: {} };
  it('knows the categories of Cloudflare, each once', () => expect(new Set(CATEGORIES.map(([id]) => id))).toEqual(new Set(['P1', ...Array.from({ length: 14 }, (_, i) => `S${i + 1}`)])));
  it('is off if nothing is looked for', () => {
    expect(guardrailsBody(none)).toBeNull();
    expect(guardrailsBody({ prompt: { P1: 'BLOCK' }, response: {} })).toEqual({ prompt: { P1: 'BLOCK' }, response: {} });
    expect(sameGuardrails({ prompt: { S1: 'FLAG', S2: 'BLOCK' }, response: {} }, { prompt: { S2: 'BLOCK', S1: 'FLAG' }, response: {} })).toBe(true);
    expect(sameGuardrails(none, { prompt: {}, response: { S1: 'FLAG' } })).toBe(false);
  });
  it('says what a change does to apps', () => {
    const on = guardrailEffects(none, { prompt: { P1: 'BLOCK', S1: 'FLAG' }, response: { S1: 'FLAG', S10: 'BLOCK' } });
    expect(on.blocks).toBe(true);
    expect(on.lines).toEqual([
      'Prompts are refused, and the app gets error 2016, if Cloudflare finds: Prompt injection.', 'Answers are held back, and the app gets error 2017, if Cloudflare finds: Hate. The provider still charges for them.', 'Only marked in the logs: Violent crimes.',
      expect.stringContaining('half a second longer'), expect.stringContaining('refused as well'), expect.stringContaining('in one piece'),
    ]);
    const every = Object.fromEntries(CATEGORIES.map(([id]) => [id, 'BLOCK' as const])), { P1: _, ...answers } = every;
    expect(guardrailEffects(none, { prompt: every, response: {} }).lines[0]).toBe('Prompts are refused, and the app gets error 2016, if Cloudflare finds: all topics.');
    expect(guardrailEffects({ prompt: { P1: 'BLOCK' }, response: {} }, { prompt: { P1: 'BLOCK' }, response: Object.fromEntries(Object.keys(answers).filter((id) => id !== 'S13').map((id) => [id, 'FLAG' as const])) }).lines[0]).toBe('Only marked in the logs: all topics but Elections in answers.');
    const less = guardrailEffects({ prompt: { P1: 'BLOCK', S1: 'FLAG' }, response: { P1: 'FLAG' } }, { prompt: { P1: 'FLAG' }, response: { P1: 'FLAG' } });
    expect(less).toEqual({ lines: ['Not blocked any more: Prompt injection in prompts.', 'Not looked for any more: Violent crimes in prompts.'], blocks: false });
    expect(guardrailEffects({ prompt: { P1: 'BLOCK' }, response: {} }, none).lines).toEqual(['Prompts and answers are not checked any more. The choices that you made here are lost.']);
  });
});

describe('sensitive data', () => {
  const rule = { id: 'cards', enabled: true, action: 'BLOCK' as const, check: ['REQUEST' as const], profiles: ['p1'] };
  it('tells the old form from the new one, and keeps everything when it changes', () => {
    expect([isOldDlp({ enabled: true, action: 'FLAG', profiles: ['a'] }), isOldDlp({ enabled: true, policies: [] }), isOldDlp(null)]).toEqual([true, false, false]);
    expect(toRules({ enabled: false, action: 'BLOCK', profiles: ['a', 'b'] })).toEqual({ enabled: false, policies: [{ id: 'everything', enabled: true, action: 'BLOCK', check: ['REQUEST', 'RESPONSE'], profiles: ['a', 'b'] }] });
  });
  it('checks a rule', () => {
    expect(dlpProblem(rule, [])).toBeNull();
    expect([dlpProblem(rule, [rule]), dlpProblem({ ...rule, id: ' ' }, []), dlpProblem({ ...rule, profiles: [] }, []), dlpProblem({ ...rule, check: [] }, [])].every(Boolean)).toBe(true);
  });
  it('says what a rule does', () => {
    expect(dlpEffects(rule, { p1: 'Card numbers' })).toEqual(['Prompts in which Cloudflare finds Card numbers are refused with status 400 and do not reach the provider.']);
    expect(dlpEffects({ ...rule, check: ['RESPONSE'], profiles: ['p1', 'p2'] }, { p1: 'Card numbers' })[0]).toBe('Answers in which it finds Card numbers or p2 are replaced with an error. The provider still charges for them.');
    expect(dlpEffects({ ...rule, action: 'FLAG', check: ['REQUEST', 'RESPONSE'] }, {})[0]).toBe('Prompts and answers with p1 get through and are marked in the logs.');
  });
});

const key: ProviderKey = { id: 'k', alias: 'default', provider_slug: 'openai', default_config: true, secret_preview: 'sk-****9f2a', last_used_at: null, modified_at: '2026-12-01' };
describe('provider keys', () => {
  it('never keeps more of a key than its end', () => {
    expect([preview('sk-****9f2a'), preview('a-whole-key-that-should-not-come-5b1c'), preview('****'), preview(''), preview(undefined), preview('abc')]).toEqual(['\u2022\u2022\u2022\u2022 9f2a', '\u2022\u2022\u2022\u2022 5b1c', '\u2022\u2022\u2022\u2022', '\u2022\u2022\u2022\u2022', '\u2022\u2022\u2022\u2022', '\u2022\u2022\u2022\u2022']);
    expect(JSON.stringify(readKey({ ...key, secret_preview: 'a-whole-key', secret: 'a-whole-key', secret_id: 's1' } as ProviderKey))).not.toMatch(/a-whole|s1/);
  });
  it('stores what the provider needs, and never repeats it in an error', () => {
    const fails = (provider: string, form: Partial<typeof NO_SECRET>) => { try { secretText(provider, { ...NO_SECRET, ...form }); } catch (e) { return (e as Error).message; } return null; };
    expect(secretText('openai', { ...NO_SECRET, key: ' sk-1 \n' })).toBe('sk-1');
    expect(JSON.parse(secretText('aws-bedrock', { ...NO_SECRET, accessKey: 'AK', secretKey: 'SK', region: 'us-east-1' }))).toEqual({ accessKeyId: 'AK', secretAccessKey: 'SK', region: 'us-east-1' });
    expect(JSON.parse(secretText('google-vertex-ai', { ...NO_SECRET, key: '{"private_key":"pk","client_email":"a@example.com","project_id":"p"}', region: 'us-central1' }))).toEqual({ private_key: 'pk', client_email: 'a@example.com', project_id: 'p', region: 'us-central1' });
    const all = [fails('openai', {}), fails('openai', { key: 'Bearer my-secret' }), fails('openai', { key: 'my secret' }), fails('aws-bedrock', { accessKey: 'my-secret' }), fails('aws-bedrock', { accessKey: 'a', secretKey: 'my-secret', region: 'nowhere' }), fails('google-vertex-ai', { key: 'my-secret' }), fails('google-vertex-ai', { key: '{"private_key":"my-secret"}' }), fails('google-vertex-ai', { key: '{"private_key":"my-secret","client_email":"b"}' })];
    expect(all.every(Boolean)).toBe(true);
    expect(all.join()).not.toContain('my-secret');
  });
  it('checks names and roles', () => {
    expect([aliasProblem('production'), aliasProblem(''), aliasProblem('a b'), aliasProblem('-a')].map((p) => p === null)).toEqual([true, false, false, false]);
    expect([roleProblem('arn:aws:iam::123456789012:role/ai/gateway', 'eu-central-1'), roleProblem('arn:aws:iam::12:role/x', 'eu-central-1'), roleProblem('arn:aws:iam::123456789012:role/x', 'Frankfurt')].map((p) => p === null)).toEqual([true, false, false]);
    const role = { role_arn: 'arn:aws:iam::123456789012:role/x', sts_region: 'us-east-1', identity_tracking: true, source_identity: 'uuid' as const, oidc_issuer: 'https://issuer.example.com/a', oidc_audience: 'aud', oidc_subject: 'sub', role_session_name: 'session' };
    expect(JSON.parse(trustPolicy(role)).Statement[0]).toEqual({ Effect: 'Allow', Principal: { Federated: 'arn:aws:iam::123456789012:oidc-provider/issuer.example.com/a' }, Action: 'sts:AssumeRoleWithWebIdentity', Condition: { StringEquals: { 'issuer.example.com/a:aud': 'aud', 'issuer.example.com/a:sub': 'sub', 'sts:RoleSessionName': 'session' } } });
  });
  it('says what stops when a key goes', () => {
    expect(deleteKeyText(key, { byok_only: true }, 'OpenAI')).toContain('so they fail');
    expect(deleteKeyText(key, { byok_only: false }, 'OpenAI')).toContain('credits of your account');
    expect(deleteKeyText({ ...key, alias: 'testing' }, {}, 'OpenAI')).toMatch(/^Apps that ask for the key “testing” of OpenAI fail at once\./);
  });
  it('does not call a key bad if the test failed for another reason', () => {
    expect(testText({ status: 'valid', httpStatus: 200 }, 'OpenAI')).toBe('OpenAI accepts the key.');
    expect(testText({ status: 'error', httpStatus: 403, reason: 'permission_denied' }, 'OpenAI')).toContain('with status 403. The key may be valid');
    expect(testText({ status: 'error', httpStatus: null, reason: 'something_new' }, 'OpenAI')).toBe('OpenAI answered with an error, so this says nothing about the key.');
  });
  it('knows custom providers under both names', () => {
    const own = { id: 'uuid', name: 'Our models', slug: 'ours', base_url: 'https://models.example.com' };
    expect([keySlug(own, {}), keySlug(own, { secret_name_format: 'internal_id' })]).toEqual(['custom-ours', 'uuid']);
    expect([nameOfProvider('custom-ours', [own]), nameOfProvider('uuid', [own]), nameOfProvider('openai', [own]), nameOfProvider('custom-gone')]).toEqual(['Our models', 'Our models', 'OpenAI', 'custom-gone']);
  });
});

describe('policies', () => {
  const form = (change: Partial<PolicyForm>): PolicyForm => ({ ...NEW_POLICY, name: 'Test', amount: '100', ...change });
  const forms: PolicyForm[] = [
    form({}), form({ who: 'each', every: 'daily', alerts: '50, 80' }), form({ who: 'user', person: 'mara@example.com', condition: 'cf.country == "US"' }), form({ who: 'domain', person: 'example.com', action: 'no-limit', amount: '' }), form({ who: 'label', person: 'team', every: 'sliding', window: '900' }),
    form({ who: 'own', person: 'team:sales', condition: 'metadata.team == "sales"' }), form({ what: 'models', models: 'openai/gpt-*\nanthropic/writer-5', action: 'block', amount: '' }), form({ what: 'models', models: 'openai/gpt-*', providers: ['openai'], action: 'except', amount: '' }), form({ what: 'providers', providers: ['openai', 'groq'], every: 'fixed', window: '86400', enabled: false }),
  ];
  it.each(forms.map((f, i) => [`${i} ${f.who} ${f.action}`, f] as const))('come back from Cloudflare as they were entered: %s', (_, f) => {
    const body = policyBody(f);
    expect(policyBody(policyForm(body)!)).toEqual(body);
    // Cloudflare may put the parts of an action in another order.
    expect(policyForm({ ...body, action: Object.fromEntries(Object.entries(body.action).reverse()) as never })).not.toBeNull();
    expect(policyFromJson(JSON.stringify(body))).toEqual(body);
  });
  it('sends what Cloudflare expects', () => {
    expect(policyBody(forms[1])).toEqual({ name: 'Test', enabled: true, actor: 'user:{cf.user.email}', resource: {}, condition: 'true', action: { type: 'limit', amount: 100, technique: 'named-interval', period: 'daily', alerts: [{ percentage: 50 }, { percentage: 80 }] } });
    expect(policyBody(forms[2])).toMatchObject({ actor: 'user:{cf.user.email}', condition: 'cf.user.email == "mara@example.com" && (cf.country == "US")' });
    expect(policyBody(forms[3])).toMatchObject({ actor: 'domain:example.com', condition: 'cf.user.email.endsWith("@example.com")', action: { type: 'no-limit' } });
    expect(policyBody(forms[4]).action).toEqual({ type: 'limit', amount: 100, technique: 'sliding', window: 900 });
    expect(policyBody(forms[7])).toMatchObject({ resource: { models: ['openai/gpt-*'], providers: ['openai'] }, action: { type: 'block', except: true } });
  });
  it('are only shown in the form if it can keep all of it', () => {
    const base = policyBody(form({}));
    expect(policyForm({ ...base, resource: { models: ['a/b'], providers: ['x', 'y'] } })).toBeNull();
    expect(policyForm({ ...base, action: { type: 'limit', amount: 1, technique: 'named-interval', period: 'daily', alerts: [{ percentage: 80 }, { percentage: 50 }] } })).toBeNull();
    expect(policyForm({ ...base, action: { ...base.action, unheard: 1 } as never })).toBeNull();
    // Another budget for the same person is not the one that the form would make.
    expect(policyForm({ ...base, actor: 'user:{cf.user.id}', condition: 'cf.user.email == "a@example.com"' })).toMatchObject({ who: 'own', person: 'user:{cf.user.id}', condition: 'cf.user.email == "a@example.com"' });
  });
  it('refuse what makes no sense', () => {
    for (const bad of [{ name: ' ' }, { amount: '' }, { amount: '0' }, { amount: 'much' }, { who: 'user', person: 'mara' }, { who: 'domain', person: 'example' }, { who: 'label', person: 'a b' }, { who: 'own', person: 'user:{cf.user.id' }, { what: 'models' }, { what: 'providers' }, { action: 'except' }, { alerts: '0' }, { alerts: '10,20,30,40,50,60' }, { every: 'sliding', window: '1.5' }, { what: 'models', models: 'a/b', providers: ['x', 'y'] }] as Partial<PolicyForm>[]) expect(() => policyBody(form(bad)), JSON.stringify(bad)).toThrow();
    for (const bad of ['', '[]', '{}', '{"name":"a","actor":"b","resource":{},"condition":true,"action":{"type":"block"}}', '{"name":"a","actor":"b","resource":{},"condition":"true","action":{"type":"stop"}}', '{"name":"a","actor":"b","resource":{},"condition":"true","action":{"type":"block"},"id":"x"}', '{"name":"a","actor":"b","resource":{"models":["x"],"providers":["a","b"]},"condition":"true","action":{"type":"block"}}']) expect(() => policyFromJson(bad), bad).toThrow();
  });
  const policy = (id: string, f: Partial<PolicyForm> = {}): Policy => ({ id, ...policyBody(form({ name: id, ...f })) });
  it('send only what is different', () => {
    const old = policy('a', { alerts: '50' });
    expect(policyChanges(old, policyBody(policyForm(old)!))).toEqual({});
    expect(policyChanges(old, { ...policyBody(policyForm(old)!), name: 'b', enabled: false })).toEqual({ name: 'b', enabled: false });
    expect(policyChanges(old, policyBody({ ...policyForm(old)!, amount: '200' }))).toEqual({ action: { type: 'limit', amount: 200, technique: 'named-interval', period: 'monthly', alerts: [{ percentage: 50 }] } });
    expect(policyChanges({ ...old, action: { alerts: [{ percentage: 50 }], period: 'monthly', technique: 'named-interval', amount: 100, type: 'limit' } }, policyBody(policyForm(old)!))).toEqual({});
  });
  it('are said in words', () => {
    expect(forms.map((f) => whoText(policyBody(f)))).toEqual(['Everyone', 'Every user', 'mara@example.com, if cf.country == "US"', 'Everybody @example.com', 'Every team', 'team:sales, if metadata.team == "sales"', 'Everyone', 'Everyone', 'Everyone']);
    expect(forms.map((f) => actionText(policyBody(f).action))).toEqual(['Up to $100.00 per month', 'Up to $100.00 per day', 'Up to $100.00 per month', 'Allowed without a limit', 'Up to $100.00 in the last 15 minutes', 'Up to $100.00 per month', 'Blocked', 'Everything else is blocked', 'Up to $100.00 every day']);
    expect([whatText({}), whatText({ providers: ['openai', 'groq'] }), whatText({ models: ['openai/gpt-*'], providers: ['openai'] })]).toEqual(['All models', 'All models from OpenAI and Groq', 'openai/gpt-* from OpenAI']);
  });
  it('share a budget only if nothing in it stands for a single person', () => expect([policy('a'), policy('a', { who: 'each' }), policy('a', { who: 'user', person: 'a@example.com' }), policy('a', { who: 'label', person: 'team' })].map(sharesBudget)).toEqual([true, false, true, false]));

  const effects = (before: Policy[], after: Policy[]) => { const e = policyEffects(before, after); return { ...e, text: e.lines.join(' ') }; };
  const open = policy('open'), sales = policy('sales', { who: 'domain', person: 'example.com' }), wall = policy('wall', { what: 'models', models: 'openai/gpt-*', action: 'block' });
  it('warn before the first one refuses everything else', () => {
    expect(effects([], [open])).toMatchObject({ stops: false, all: false, text: expect.stringContaining('fits every request') });
    expect(effects([], [sales])).toMatchObject({ stops: true, all: false, text: expect.stringContaining('every request that fits no policy is refused with 403. Only this still gets through: Everybody @example.com, with all models.') });
    // A user without a name in the request fits no such policy.
    expect(effects([], [policy('each', { who: 'each' })]).stops).toBe(true);
  });
  it('warn if nothing is allowed any more', () => {
    expect(effects([], [wall])).toMatchObject({ stops: true, all: true, text: expect.stringContaining('All requests to this gateway are refused with 403') });
    expect(effects([open, wall], [{ ...open, enabled: false }, wall])).toMatchObject({ all: true });
    // A block of everything counts more than what other policies allow, also if it names somebody.
    for (const nobody of [policy('nobody', { action: 'block' }), policy('nobody', { action: 'block', who: 'each' }), policy('nobody', { action: 'block', what: 'models', models: '*/*, */*/*' })]) {
      expect(effects([open], [open, nobody])).toMatchObject({ stops: true, all: true, text: 'All requests to this gateway are refused with 403, because “nobody” blocks all models for everyone. No other policy can allow them. It can take up to 15 minutes until this applies everywhere.' });
      expect(policyState([open, nobody])).toEqual({ bad: true, text: 'All requests are refused, because “nobody” blocks all models for everyone.' });
      expect(effects([open, nobody], [open, sales, nobody])).toMatchObject({ stops: false, all: false, text: expect.stringContaining('stay refused with 403') });
      expect(effects([open, nobody], [open])).toMatchObject({ stops: false, text: expect.stringMatching(/^Requests get through again\. It can/) });
    }
    expect(effects([open], [open, policy('some', { action: 'block', condition: 'cf.country == "US"' })])).toMatchObject({ stops: true, all: false, text: expect.stringContaining('Refused with 403: Everyone, if cf.country == "US", all models.') });
  });
  it('know that a * ends at the slash in the name of a model', () => {
    const star = policy('star', { action: 'block', what: 'models', models: '*' });
    expect(effects([open], [open, star])).toMatchObject({ all: false, text: expect.stringContaining('“*” does not fit names with a slash') });
    expect(policyState([open, star]).bad).toBe(false);
    // Names of Workers AI have one slash more.
    expect(effects([open], [open, policy('most', { action: 'block', what: 'models', models: '*/*' })])).toMatchObject({ stops: true, all: false });
    // Nothing stays allowed if what is spared fits no model.
    const except = (models: string) => effects([open], [open, policy('except', { action: 'except', what: 'models', models })]);
    expect(except('*')).toMatchObject({ stops: true, all: true, text: expect.stringContaining('All requests to this gateway are refused') });
    expect(except('*, openai/*')).toMatchObject({ stops: true, all: false });
  });
  it('say what a block, a budget and the end of a policy do', () => {
    expect(effects([open], [open, wall])).toMatchObject({ stops: true, all: false, text: expect.stringMatching(/^Refused with 403: Everyone, openai\/gpt-\*\. No other policy can allow it\. It can take/) });
    expect(effects([open], [open, policy('x', { who: 'each', action: 'block', what: 'providers', providers: ['groq'] })]).text).toContain('does not say who sent it');
    expect(effects([open, sales], [open])).toMatchObject({ stops: false, text: 'It can take up to 15 minutes until this applies everywhere.' });
    expect(effects([open, sales], [sales])).toMatchObject({ stops: true, text: expect.stringContaining('no other policy allows') });
    expect(effects([open], [])).toMatchObject({ stops: false, text: 'No policy is on any more. Then every request is allowed, without a limit.' });
    expect(effects([], [{ ...open, enabled: false }]).text).toContain('nothing changes');
    expect(effects([open], [{ ...open, name: 'New name' }]).text).toBe('It can take up to 15 minutes until this applies everywhere.');
    expect(effects([open], [policyBody(form({ amount: '5', every: 'daily' }))].map((b) => ({ id: 'open', ...b }))).text).toContain('As soon as $5.00 are used up in one day, more requests are refused with 429');
  });
  it('say what happens to all other requests', () => {
    expect([policyState([]), policyState([{ ...open, enabled: false }]), policyState([open, wall]), policyState([sales]), policyState([wall])].map((s) => [s.bad, s.text.slice(0, 24)])).toEqual([[false, 'Every request is allowed'], [false, 'No policy is on, so ever'], [false, 'Every request fits a pol'], [false, 'Requests that fit no pol'], [true, 'All requests are refused']]);
  });
  it('start again at a time in UTC', () => {
    const at = Date.parse('2026-12-31T22:15:00Z'), next = (p: Parameters<typeof nextReset>[0], t = at) => new Date(nextReset(p, t)).toISOString();
    expect([next('hourly'), next('daily'), next('weekly'), next('monthly')]).toEqual(['2026-12-31T23:00:00.000Z', '2027-01-01T00:00:00.000Z', '2027-01-04T00:00:00.000Z', '2027-01-01T00:00:00.000Z']);
    // On a Monday, the next one is a week away. On a Sunday, it is the next day.
    expect([next('weekly', Date.parse('2026-12-28T00:00:00Z')), next('weekly', Date.parse('2026-12-27T23:59:00Z'))]).toEqual(['2027-01-04T00:00:00.000Z', '2026-12-28T00:00:00.000Z']);
  });
  it('can be tried', () => {
    expect(readLabels('team: support\n\nage: 5\nbeta: true\nurl: https://example.com')).toEqual({ team: 'support', age: 5, beta: true, url: 'https://example.com' });
    expect(() => readLabels('team')).toThrow('one label per line');
    expect(simulatedText({ allowed: true, budgets: [{ actor: 'a', exceeded: false, limit: 5, policy_name: 'Team', spent: 0 }] })).toBe('Allowed. It counts towards “Team” ($5.00).');
    expect(simulatedText({ allowed: false, reason: 'limit_exceeded', budgets: [{ actor: 'a', exceeded: true, limit: 5, policy_name: 'Team', spent: 9 }] })).toBe('Refused with 429, because “Team” is used up.');
    expect(simulatedText({ allowed: false, reason: 'blocked' })).toContain('403');
  });
});

describe('aliases', () => {
  it('are checked as Cloudflare does', () => {
    const ok = [{ model: 'openai/a' }];
    expect(aliasError('support-fast.v2', ok, [])).toBeNull();
    for (const [name, models, others] of [['Support', ok, []], ['a--b', ok, []], ['a-', ok, []], ['a', ok, ['a']], ['a', [], []], ['a', [{ model: ' ' }], []], ['a', [{ model: 'custom/b' }], []], ['a', [{ model: 'gpt' }], []], ['a', [...ok, ...ok], []]] as [string, { model: string }[], string[]][]) expect(aliasError(name, models, others), name).not.toBeNull();
  });
  it('keep the providers that only the API can set, and nothing else', () => {
    expect(aliasBody('a', [{ model: ' openai/a ', providers: ['openai', 'azure-openai'], extra: 1 } as never, { model: 'x/b', providers: [] }], { algorithm: 'smart', mode: 'cost' })).toEqual({ name: 'a', models: [{ model: 'openai/a', providers: ['openai', 'azure-openai'] }, { model: 'x/b' }], routing: { algorithm: 'smart', mode: 'cost' } });
    expect(aliasBody('a', [{ model: 'openai/a' }], null)).toEqual({ name: 'a', models: [{ model: 'openai/a' }] });
  });
});

describe('credits and prices', () => {
  it('keeps the rule and the kind of a price when something else is changed', () => {
    const price = { id: 'p', account_provider_id: 'x', model: 'ours', model_rule: 'starts-with' as const, cost_type: 'requests' };
    expect(priceChange(price, { enable: false })).toEqual({ model_rule: 'starts-with', cost_type: 'requests', enable: false });
    expect(priceChange({ ...price, cost_type: undefined }, { model_rule: 'contains' })).toEqual({ model_rule: 'contains' });
  });
  it('shows the day on which a key was used, and no hour that nobody knows', () => {
    const now = Date.parse('2026-12-26T01:00:00Z');
    expect([lastUsed('2026-12-26', now), lastUsed(null, now)]).toEqual(['Today', 'Not noted']);
    expect(lastUsed('2026-12-25', now)).toMatch(/25/);
  });
  it('reads cents', () => expect([cents(123456), cents(-250), cents(0.4), cents(null), cents(500, 'eur'), cents(500, 'odd name')]).toEqual(['$1,234.56', '-$2.50', '$0.00', '\u2013', '\u20ac5.00', '$5.00']));
  it('says whether credits are bought by themselves', () => {
    expect(topUp({ balance: 1, topup_config: { amount: 5000, threshold: 1000 } })).toEqual({ on: true, text: 'Below $10.00, Cloudflare buys $50.00 more', problem: undefined });
    for (const c of [null, undefined, { amount: null, threshold: null }, { amount: 5000, threshold: 0 }]) expect(topUp({ balance: 1, topup_config: c }).on).toBe(false);
    expect(topUp({ balance: 1, topup_config: { amount: 1, threshold: 1, disabledReason: 'card_declined' } }).problem).toContain('card declined');
  });
  it('says how long they last', () => expect([lastsFor(10_000, 70, 7), lastsFor(100, 70, 7), lastsFor(50, 70, 7), lastsFor(1e7, 1, 7), lastsFor(-5, 70, 7), lastsFor(100, 0, 7)]).toEqual(['about 10 days', 'less than a day', 'less than a day', 'more than a year', null, null]));
  it('turns prices per million into prices per token and back, without noise', () => {
    for (const text of ['0.25', '3', '0.1', '15', '0.0375', '0']) expect(perMillion(perToken(text))).toBe(text);
    expect(perToken('0.1')).toBe(1e-7);
    expect(perMillion(undefined)).toBe('');
    expect([priceProblem('a', '1', ''), priceProblem('', '1', ''), priceProblem('a', '', ''), priceProblem('a', '-1', ''), priceProblem('a', 'x', '1')].map((p) => p === null)).toEqual([true, false, false, false, false]);
  });
});

it('finds DNS records in the way of a domain', () => {
  const r = (type: string, name: string) => ({ type, name, content: 'x.example.net' });
  expect(recordConflict([r('A', 'other.example.com'), r('TXT', 'ai.example.com')], 'ai.example.com')).toBeNull();
  expect(recordConflict([r('CNAME', 'AI.example.com')], 'ai.example.com')).toContain('CNAME x.example.net');
});
it('joins words', () => expect([join([]), join(['a']), join(['a', 'b']), join(['a', 'b', 'c'], 'or')]).toEqual(['', 'a', 'a and b', 'a, b or c']));
