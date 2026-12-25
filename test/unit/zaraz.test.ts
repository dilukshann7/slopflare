import { describe, expect, it } from 'vitest';
import {
  actionsOf, addSecrets, applyChange, changes, dropPurpose, firesTooOften, hide, isOld, KINDS, languagesOf, leftOut, listed, lookOf, matchOf, merge, newId, newRule, newTool, pageviewOf, pictureCode, productOf, purposesOf, purposeUsers, ruleKind,
  ruleProblem, ruleWords, same, secretsProblem, setPurpose, setTexts, textsOf, toolProblem, triggerProblem, triggersOf, triggerUsers, triggerWords, variableProblem, variableUsers, type Config, type Rule, type Tool,
} from '../../src/renderer/src/lib/zaraz';

/** With properties that the app does not know: `dlp`, `mode`, `future`. */
const document = (): Config => ({
  tools: {
    aaaa: {
      name: 'Analytics', enabled: true, type: 'component', component: 'google-analytics_v4', settings: { tid: 'G-ABC123', hideOriginalIP: true }, defaultFields: { currency: '{{ variables.Curr }}' }, permissions: ['access_client_kv'], blockingTriggers: [], defaultPurpose: 'stat',
      mode: { cloud: false, sample: null }, actions: { act1: { actionType: 'pageview', firingTriggers: ['Pageview'], blockingTriggers: ['staf'], data: { __zaraz_setting_name: 'Page view' } } },
    },
    bbbb: {
      name: 'Pixel', enabled: true, type: 'component', component: 'facebook-pixel', settings: { property: '123', accessToken: 'very-private' }, defaultFields: {}, permissions: [], blockingTriggers: [],
      actions: { act2: { actionType: 'event', firingTriggers: ['news'], blockingTriggers: [], data: { ev: 'Lead', apiKey: '{{ variables.Priv }}' } } },
    },
    cccc: { name: 'Old', enabled: false, type: 'component', component: 'bing', settings: {}, defaultFields: {}, permissions: [], blockingTriggers: [], neoEvents: [{ actionType: 'event', firingTriggers: ['Pageview'], blockingTriggers: [], data: { authToken: 'old-private' } }] },
  },
  triggers: {
    Pageview: { name: 'Pageview', system: 'pageload', loadRules: [{ match: '{{ client.__zarazTrack }}', op: 'EQUALS', value: 'Pageview' }], excludeRules: [] },
    news: { name: 'Newsletter', loadRules: [{ id: 'r1', action: 'formSubmission', settings: { selector: '#news', validate: true } }], excludeRules: [] },
    staf: { name: 'Staff', loadRules: [{ id: 'r2', match: '{{ system.cookies.staff }}', op: 'EQUALS', value: '1' }], excludeRules: [] },
  },
  variables: { Curr: { name: 'Currency', type: 'string', value: 'EUR' }, Priv: { name: 'CRM key', type: 'secret', value: 'secret-value' }, Work: { name: 'Total', type: 'worker', value: { escapedWorkerName: 'total', workerTag: 'tag', mutableId: 'm1' } } },
  settings: { autoInjectScript: true, botScoreThreshold: 0 },
  consent: { enabled: true, defaultLanguage: 'en', purposesWithTranslations: { stat: { name: { en: 'Statistics', de: 'Statistik' }, description: { en: 'For us', de: 'Für uns' }, order: 3 } } },
  dataLayer: true, debugKey: 'dbg', dlp: [], future: { a: null, b: [1, 2] }, zarazVersion: 7,
});

/** What the app would send after a change. */
const change = (edit: (c: Config) => void, raw = document()) => applyChange(raw, hide(raw), edit);

describe('secrets', () => {
  it('takes every secret out of the document', () => {
    const doc = hide(document());
    expect(JSON.stringify(doc)).not.toMatch(/very-private|old-private|secret-value/);
    expect(Object.keys(doc.hidden)).toEqual(['tools/bbbb/settings/accessToken', 'tools/cccc/neoEvents/0/data/authToken']);
    expect(doc.config.tools.bbbb.settings).toEqual({ property: '123' });
    // An expression only names a variable.
    expect(doc.config.tools.bbbb.actions!.act2.data.apiKey).toBe('{{ variables.Priv }}');
    expect(leftOut(doc)).toEqual({ variables: ['CRM key'], tools: ['Pixel', 'Old'] });
  });

  it('does not touch the original', () => {
    const raw = document();
    hide(raw);
    expect(raw).toEqual(document());
  });

  it('notices a changed secret without keeping it', () => {
    const other = document();
    other.tools.bbbb.settings.accessToken = 'another';
    expect(same(hide(document()), hide(other))).toBe(false);
    expect(changes(hide(document()), hide(other))).toEqual([{ area: 'Tool', name: 'Pixel', what: 'changed', details: ['Conversions API access token changed'] }]);
  });

  it('adds private values from the published document', () => {
    const raw = document(), published = document();
    delete raw.variables.Priv.value;
    addSecrets(raw, published);
    expect(raw).toEqual(document());
    delete raw.variables.Priv.value;
    published.variables = { Priv: { name: 'CRM key', type: 'string', value: 'not private' } };
    addSecrets(raw, published);
    expect(raw.variables.Priv.value).toBeUndefined();
    addSecrets(raw, {} as Config);
    expect(raw.variables.Priv.value).toBeUndefined();
  });

  it('does not send a private variable without its value', () => {
    const raw = document();
    raw.variables.More = { name: 'Mail key', type: 'secret', value: 'another' };
    const problem = (edit: (c: Config) => void) => secretsProblem(raw, change(edit, raw));
    expect(problem((c) => { c.tools.aaaa.enabled = false; })).toBeUndefined();
    delete raw.variables.Priv.value;
    expect(problem((c) => { c.tools.aaaa.enabled = false; })).toMatch(/for the private variable CRM key,.*enter its value again/);
    expect(problem((c) => { c.variables.Priv.name = 'Key'; })).toContain('variable Key,');
    expect(problem((c) => { c.variables.Priv.value = 'new'; })).toBeUndefined();
    expect(problem((c) => { delete c.variables.Priv; })).toBeUndefined();
    // Each change can only enter one, and Cloudflare wants all of them at once.
    delete raw.variables.More.value;
    expect(problem((c) => { c.tools.aaaa.enabled = false; })).toMatch(/variables CRM key and Mail key,.*Draft first/);
    expect(problem((c) => { c.variables.Priv.value = 'new'; })).toContain('Draft first');
    expect(problem((c) => { delete c.variables.More; })).toContain('Draft first');
    expect(secretsProblem({} as Config, {} as Config)).toBeUndefined();
  });
});

describe('changing the document', () => {
  it('keeps everything else, also what is hidden or unknown', () => {
    const expected = document();
    expected.tools.bbbb.name = 'Meta Pixel';
    expect(change((c) => { c.tools.bbbb.name = 'Meta Pixel'; })).toEqual(expected);
  });

  it('changes nothing without a change', () => {
    expect(change(() => {})).toEqual(document());
    const bare = { ...document(), consent: undefined } as Config;
    expect(change(() => {}, bare)).toEqual(bare);
  });

  it('works on documents that lack a part', () => {
    const { variables: _variables, ...raw } = document();
    const next = applyChange(raw as Config, hide(raw as Config), (c) => { c.variables.abcd = { name: 'A', type: 'string', value: 'x' }; });
    expect(next.variables).toEqual({ abcd: { name: 'A', type: 'string', value: 'x' } });
  });

  it('replaces a secret only when there is a new one', () => {
    expect(change((c) => { c.tools.bbbb.settings.accessToken = 'new'; }).tools.bbbb.settings).toEqual({ property: '123', accessToken: 'new' });
    expect(change((c) => { c.variables.Priv.name = 'Key'; }).variables.Priv).toEqual({ name: 'Key', type: 'secret', value: 'secret-value' });
    expect(change((c) => { c.variables.Priv.value = 'new'; }).variables.Priv.value).toBe('new');
  });

  it('keeps secrets in actions without names', () => {
    const next = change((c) => { c.tools.cccc.neoEvents![0].firingTriggers = ['news']; });
    expect(next.tools.cccc.neoEvents).toEqual([{ actionType: 'event', firingTriggers: ['news'], blockingTriggers: [], data: { authToken: 'old-private' } }]);
  });

  it('deletes what was deleted, and replaces lists of another length', () => {
    const next = change((c) => { delete c.tools.aaaa; delete c.tools.bbbb.actions!.act2.data.ev; c.tools.bbbb.actions!.act2.firingTriggers = ['Pageview', 'news']; });
    expect(Object.keys(next.tools)).toEqual(['bbbb', 'cccc']);
    expect(next.tools.bbbb.actions!.act2).toEqual({ actionType: 'event', firingTriggers: ['Pageview', 'news'], blockingTriggers: [], data: { apiKey: '{{ variables.Priv }}' } });
  });

  it('replaces a value of another shape', () => {
    const target = { a: 'text', b: [1] };
    merge(target, { a: 'text', b: [1] }, { a: { x: 1 }, b: { y: 2 } });
    expect(target).toEqual({ a: { x: 1 }, b: { y: 2 } });
  });

  it('compares content, not order', () => {
    expect(same({ a: 1, b: { c: [1], d: null } }, { b: { c: [1] }, a: 1 })).toBe(true);
    expect(same([1, 2], [2, 1])).toBe(false);
    expect(same(undefined, null)).toBe(false);
  });

  it('makes IDs that are not in the document yet', () => {
    const config = document();
    for (let i = 0; i < 200; i++) expect(newId(config)).toMatch(/^[A-Za-z]{4}$/);
    expect(['Curr', 'Priv', 'aaaa']).not.toContain(newId(config));
  });
});

describe('tools', () => {
  const [ga, pixel, html] = KINDS;
  it('names products', () => {
    const { aaaa, cccc } = document().tools;
    expect([productOf(aaaa), productOf(cccc), productOf({ ...aaaa, component: 'google-ads' }), productOf({ ...aaaa, type: 'custom-mc' }), productOf({ ...aaaa, component: '' })]).toEqual(['Google Analytics 4', 'Bing', 'Google ads', 'Your own component', 'Unknown']);
  });

  it('makes a complete new tool', () => {
    expect(newTool(pixel, 'Pixel', { property: '1', accessToken: 't' }, 'Pageview', 'abcd')).toEqual({
      name: 'Pixel', enabled: true, type: 'component', component: 'facebook-pixel', settings: { property: '1', accessToken: 't' }, defaultFields: {}, permissions: ['access_client_kv', 'server_network_requests'], blockingTriggers: [],
      actions: { abcd: { actionType: 'pageview', firingTriggers: ['Pageview'], blockingTriggers: [], data: { __zaraz_setting_name: 'Page view', ev: 'PageView' } } },
    });
    expect(newTool(html, 'Chat', {}, 'Pageview', 'abcd', '<b>x</b>').actions!.abcd).toMatchObject({ actionType: 'event', data: { htmlCode: '<b>x</b>' } });
  });

  it('checks the IDs of services', () => {
    const problem = (tid: string) => toolProblem(newTool(ga, 'A', { tid }, 'Pageview', 'abcd'), undefined);
    expect([problem('G-ABC123'), problem('g-abc123'), problem('{{ variables.Id }}')]).toEqual([undefined, undefined, undefined]);
    expect(problem('')).toBe('Measurement ID is required.');
    expect(problem('AW-1')).toContain('Google Ads');
    expect(problem('GTM-1')).toContain('Google Tag Manager');
    expect(problem('UA-1-1')).toContain('old');
    expect(problem('123')).toContain('starts with G-');
    expect(toolProblem(newTool(pixel, 'P', { property: 'abc' }, 'Pageview', 'abcd'), undefined)).toContain('only digits');
  });

  it('accepts what was there before', () => {
    const old: Tool = { ...document().tools.aaaa, settings: { tid: 'something else' } };
    expect(toolProblem({ ...old, name: 'New name' }, old)).toBeUndefined();
    expect(toolProblem({ ...old, settings: { tid: 'other' } }, old)).toBeDefined();
  });

  it('checks actions', () => {
    const tool = document().tools.bbbb, edit = (patch: object) => ({ ...tool, actions: { act2: { ...tool.actions!.act2, ...patch } } });
    expect(toolProblem(tool, tool)).toBeUndefined();
    expect(toolProblem(edit({ firingTriggers: [] }), tool)).toBe('Choose at least one trigger for “Event”.');
    expect(toolProblem(edit({ blockingTriggers: ['news'] }), tool)).toContain('same trigger');
    expect(toolProblem(edit({ data: { ev: ' ' } }), tool)).toBe('Event name is required for “Event”.');
  });

  it('asks for the vendor only where the consent window has to show it', () => {
    const tool = { ...newTool(html, 'Chat', {}, 'Pageview', 'abcd', 'x'), defaultPurpose: 'stat' };
    expect(toolProblem(tool, undefined, { enabled: true })).toBeUndefined();
    expect(toolProblem(tool, undefined, { enabled: true, tcfCompliant: true })).toContain('vendor');
    expect(toolProblem({ ...tool, vendorName: 'V', vendorPolicyUrl: 'https://v.example/privacy' }, undefined, { enabled: true, tcfCompliant: true })).toBeUndefined();
    expect(toolProblem({ ...tool, vendorPolicyUrl: 'v.example' }, undefined)).toContain('https://');
  });

  it('writes a picture as HTML that cannot be broken by its address', () => {
    expect(pictureCode(' https://a.example/p?a=1&b=2&amp;c=3 ')).toContain('src="https://a.example/p?a=1&amp;b=2&amp;c=3"');
    expect(pictureCode('https://a.example/"><script>')).toContain('src="https://a.example/&quot;>&lt;script>"');
  });

  it('knows the older format of actions', () => {
    const { aaaa, cccc } = document().tools;
    expect([isOld(aaaa), isOld(cccc)]).toEqual([false, true]);
    expect(actionsOf(cccc)).toHaveLength(1);
  });
});

describe('triggers', () => {
  it('reads and writes what a rule looks at', () => {
    for (const [match, look] of [['{{ system.page.url.pathname }}', { id: 'path', name: '' }], ['{{system.page.query.utm_source}}', { id: 'query', name: 'utm_source' }], ['{{ client.__zarazTrack }}', { id: 'event', name: '' }], ['{{ client.price }}', { id: 'property', name: 'price' }]] as const) {
      expect(lookOf(match)).toEqual(look);
      expect(lookOf(matchOf(look.id, look.name))).toEqual(look);
    }
    for (const own of ['{{ $lowercase(system.page.title) }}', '{{ client.a.b }}', 'text', '', '{{ client. }}']) expect(lookOf(own)).toEqual({ id: 'own', name: own });
    expect(lookOf(undefined)).toEqual({ id: 'own', name: '' });
  });

  it('makes complete rules of every kind, which it recognises again', () => {
    for (const kind of ['pageview', 'clickListener', 'formSubmission', 'scrollDepth', 'timer', 'elementVisibility', 'match']) expect(ruleKind(newRule(kind, 'r1'))).toBe(kind);
    expect(newRule('timer', 'r1')).toEqual({ id: 'r1', action: 'timer', settings: { interval: 5000, limit: 1 } });
    expect(newRule('pageview')).toEqual({ match: '{{ client.__zarazTrack }}', op: 'EQUALS', value: 'Pageview' });
    expect(ruleKind({ action: 'variableMatch' })).toBe('variableMatch');
  });

  it('says rules in words', () => {
    const words = (rule: Rule) => ruleWords(rule);
    expect(words(newRule('pageview'))).toBe('a page opens');
    expect(words({ match: matchOf('event'), op: 'EQUALS', value: 'purchase' })).toBe('your code reports “purchase”');
    expect(words({ match: matchOf('cookie', 'staff'), op: 'EQUALS', value: '1' })).toBe('cookie staff is 1');
    expect(words({ match: matchOf('path'), op: 'NEW_ONE', value: '' })).toBe('page path NEW_ONE empty');
    expect(words(newRule('timer'))).toBe('after 5 seconds');
    expect(words({ action: 'timer', settings: { interval: 250, limit: 0 } })).toBe('every 250 ms');
    expect(words({ action: 'timer', settings: { interval: 1000, limit: 3 } })).toBe('every 1 second, up to 3 times');
    expect(words({ action: 'variableMatch', settings: {} })).toBe('a rule that only the dashboard shows');
    expect(triggerWords({ name: '', loadRules: [newRule('pageview'), { match: matchOf('path'), op: 'STARTS_WITH', value: '/shop' }], excludeRules: [{ match: matchOf('cookie', 'staff'), op: 'EQUALS', value: '1' }] })).toBe('A page opens, and page path starts with /shop, except cookie staff is 1');
    expect(triggerWords({ name: '', loadRules: [], excludeRules: [] })).toBe('No rule yet');
  });

  it('checks rules', () => {
    const problem = (rule: Rule, valid = true) => ruleProblem(rule, () => valid);
    expect(problem({ action: 'clickListener', settings: { type: 'css', selector: '', waitForTags: 1 } })).toContain('which part');
    expect(problem({ action: 'clickListener', settings: { type: 'css', selector: '??', waitForTags: 1 } }, false)).toContain('not a CSS selector');
    expect(problem({ action: 'clickListener', settings: { type: 'xpath', selector: '//a', waitForTags: 0 } }, false)).toBeUndefined();
    expect(problem({ action: 'clickListener', settings: { type: 'css', selector: 'a', waitForTags: 'soon' } })).toContain('waiting time');
    for (const [positions, ok] of [['50%', true], ['300px', true], ['12.5%', true], ['50', false], ['', false]] as const) expect(!problem({ action: 'scrollDepth', settings: { positions } })).toBe(ok);
    expect(problem({ action: 'timer', settings: { interval: 49, limit: 1 } })).toContain('at least 50');
    // Cloudflare repeats a timer without a limit for as long as the page is open.
    expect(problem({ action: 'timer', settings: { interval: 50, limit: 0 } })).toBeUndefined();
    for (const limit of [-1, 0.5, '', 'often']) expect(problem({ action: 'timer', settings: { interval: 50, limit } })).toContain('0 or more');
    expect(problem({ match: matchOf('path'), op: 'EQUALS', value: '' })).toContain('compare');
    expect(problem({ match: matchOf('path'), op: 'MATCH_REGEX', value: '(' })).toContain('regular expression');
    expect(problem({ match: matchOf('property', 'price'), op: 'GREATER_THAN', value: 'much' })).toContain('not a number');
    expect(problem({ match: matchOf('property', 'price'), op: 'GREATER_THAN', value: '9.5' })).toBeUndefined();
    expect(problem({ match: matchOf('cookie', ''), op: 'EQUALS', value: '1' })).toContain('Enter a name');
    expect(problem({ match: matchOf('cookie', 'my-cookie'), op: 'EQUALS', value: '1' })).toContain('Enter a name');
    expect(problem({ match: '{{ $lowercase(client.plan) }}', op: 'EQUALS', value: 'pro' })).toBeUndefined();
    expect(problem({ match: '{{ client.__zarazTrack }}', op: 'EQUALS', value: '' })).toContain('name of the event');
  });

  it('checks only rules that changed', () => {
    const old = { name: 'T', loadRules: [{ id: 'a', action: 'timer', settings: { interval: 1000, limit: 0 } }], excludeRules: [] };
    expect(triggerProblem({ ...old, name: 'New' }, old)).toBeUndefined();
    expect(triggerProblem({ ...old, name: ' ' }, old)).toBe('Enter a name.');
    expect(triggerProblem({ ...old, loadRules: [] }, old)).toBe('Add at least one rule.');
    expect(triggerProblem({ ...old, loadRules: [{ ...old.loadRules[0], settings: { interval: 1000, limit: 0.5 } }] }, old)).toContain('0 or more');
    expect(triggerProblem({ ...old, loadRules: [{ ...old.loadRules[0], settings: { interval: 2000, limit: 0 } }] }, old)).toBeUndefined();
  });

  it('knows which conditions also count for other events', () => {
    const path: Rule = { match: matchOf('path'), op: 'EQUALS', value: '/' };
    expect([firesTooOften([path]), firesTooOften([path, newRule('pageview')]), firesTooOften([path, newRule('timer')]), firesTooOften([]), firesTooOften([{ match: matchOf('property', 'x'), op: 'EQUALS', value: '1' }])]).toEqual([true, false, false, false, false]);
  });

  it('knows who uses a trigger', () => {
    const config = document();
    expect(triggerUsers(config, 'Pageview')).toEqual(['Analytics', 'Old']);
    expect(triggerUsers(config, 'staf')).toEqual(['Analytics']);
    expect(triggerUsers(config, 'none')).toEqual([]);
    expect(triggersOf(config, config.tools.bbbb)).toEqual(['Newsletter']);
    expect(pageviewOf(config)).toBe('Pageview');
    expect(pageviewOf({ ...config, triggers: { x: config.triggers.Pageview } })).toBe('x');
    expect(pageviewOf({ ...config, triggers: {} })).toBeUndefined();
  });
});

describe('variables', () => {
  it('knows who uses one, by ID or name', () => {
    const config = document();
    expect(variableUsers(config, 'Curr')).toEqual(['Analytics']);
    expect(variableUsers(config, 'Priv')).toEqual(['Pixel']);
    expect(variableUsers(config, 'Work')).toEqual([]);
    config.triggers.news.loadRules.push({ id: 'x', match: '{{ variables.Total }}', op: 'GREATER_THAN', value: '5' });
    expect(variableUsers(config, 'Work')).toEqual(['the trigger Newsletter']);
  });

  it('does not take a value of the page or of an event for a variable with the same name', () => {
    const users = (name: string, match: string) => {
      const config = document();
      config.variables.Mine = { name, type: 'string', value: 'x' };
      config.triggers.news.loadRules.push({ id: 'x', match, op: 'EQUALS', value: '1' });
      return variableUsers(config, 'Mine');
    };
    for (const [name, match] of [['title', '{{ system.page.title }}'], ['currency', '{{client.currency}}'], ['ip', '{{ system.device.ip }}'], ['value', '{{ client.value + 1 }}'], ['language', '{{ $lowercase(system.device.language) }}'], ['browser', '{{ system.device.user-agent.browser.name }}'], ['cart', '{{ client.`cart` }}']]) expect(users(name, match), match).toEqual([]);
    for (const [name, match] of [['title', '{{ variables.title }}'], ['title', '{{ title }}'], ['title', '{{ system.page.title & variables.title }}'], ['price', '{{ client.price-variables.price }}'], ['currency', '{{ $lookup(client.rates, variables.currency) }}'], ['title', '{{ my.client.title }}'], ['Mine', '{{ variables.Mine }}']]) expect(users(name, match), match).toEqual(['the trigger Newsletter']);
  });

  it('checks them', () => {
    const config = document();
    expect(variableProblem(config, undefined, { name: 'currency ', type: 'string', value: 'x' })).toContain('already');
    expect(variableProblem(config, 'Curr', { name: 'currency', type: 'string', value: 'x' })).toBeUndefined();
    expect(variableProblem(config, undefined, { name: 'New', type: 'secret', value: '' })).toBe('Enter a value.');
    expect(variableProblem(config, 'Priv', { name: 'CRM', type: 'secret', value: '' })).toBeUndefined();
    expect(variableProblem(config, undefined, { name: 'New', type: 'worker' })).toBe('Choose a Worker.');
  });
});

describe('consent', () => {
  it('changes purposes in the main language only', () => {
    const consent = document().consent!;
    setPurpose(consent, { id: 'stat', name: 'Numbers', description: 'For us' });
    expect(consent.purposesWithTranslations!.stat).toEqual({ name: { en: 'Numbers', de: 'Statistik' }, description: { en: 'For us', de: 'Für uns' }, order: 3 });
    setPurpose(consent, { id: 'adve', name: 'Ads', description: 'For ads' });
    expect(consent.purposesWithTranslations!.adve).toEqual({ name: { en: 'Ads' }, description: { en: 'For ads' }, order: 4 });
    expect(purposesOf(consent).map((p) => p.name)).toEqual(['Numbers', 'Ads']);
    expect(languagesOf(consent)).toEqual(['en', 'de']);
    dropPurpose(consent, 'stat');
    expect(purposesOf(consent).map((p) => p.id)).toEqual(['adve']);
  });

  it('keeps the older format where it is used', () => {
    const consent = { enabled: true, purposes: { stat: { name: 'S', description: 'D' } } };
    setPurpose(consent, { id: 'adve', name: 'Ads', description: 'For ads' });
    expect(consent).toEqual({ enabled: true, purposes: { stat: { name: 'S', description: 'D' }, adve: { name: 'Ads', description: 'For ads' } } });
  });

  it('starts from nothing', () => {
    const consent = { enabled: false };
    setPurpose(consent, { id: 'stat', name: 'S', description: 'D' });
    expect(consent).toEqual({ enabled: false, purposesWithTranslations: { stat: { name: { en: 'S' }, description: { en: 'D' }, order: 0 } } });
    expect(purposesOf(undefined)).toEqual([]);
  });

  it('writes only texts that changed', () => {
    const consent = document().consent!, before = structuredClone(consent), texts = textsOf(consent);
    setTexts(consent, texts);
    expect(consent).toEqual(before);
    setTexts(consent, { ...texts, intro: '<p>Hi</p>', accept_all: 'Yes', companyName: ' Acme ' });
    expect(consent).toEqual({ ...before, consentModalIntroHTMLWithTranslations: { en: '<p>Hi</p>' }, buttonTextTranslations: { accept_all: { en: 'Yes' }, reject_all: {}, confirm_my_choices: {} }, companyName: 'Acme' });
    const older = { enabled: true, consentModalIntroHTML: 'old' };
    setTexts(older, { ...textsOf(older), intro: 'new' });
    expect(older).toEqual({ enabled: true, consentModalIntroHTML: 'new' });
  });

  it('knows who has a purpose', () => {
    expect(purposeUsers(document(), 'stat')).toEqual(['Analytics']);
    expect(purposeUsers({ ...document(), analytics: { defaultPurpose: 'stat' } }, 'stat')).toEqual(['Analytics', 'Monitoring']);
  });
});

describe('differences in words', () => {
  const from = hide(document());
  const after = (edit: (c: Config) => void) => { const next = document(); edit(next); return changes(from, hide(next)); };
  it('finds none in the same document', () => {
    expect(after(() => {})).toEqual([]);
    // What Cloudflare sets by itself, and nothing in another shape.
    expect(after((c) => { c.zarazVersion = 99; (c.variables.Work.value as { mutableId?: string }).mutableId = 'm2'; c.dlp = undefined; c.tools.bbbb.permissions = undefined; })).toEqual([]);
  });

  it('names what changed', () => {
    expect(after((c) => {
      c.tools.aaaa.enabled = false;
      c.tools.aaaa.settings.tid = 'G-NEW';
      c.tools.aaaa.actions!.act1.firingTriggers = ['news'];
      c.tools.aaaa.actions!.act9 = { actionType: 'event', firingTriggers: ['news'], blockingTriggers: [], data: { __zaraz_setting_name: 'Lead' } };
      delete c.tools.cccc;
      c.triggers.news.name = 'Sign-up';
      c.variables.Curr.value = 'USD';
      c.consent!.enabled = false;
      c.settings.hideIPAddress = true;
      c.dataLayer = false;
    })).toEqual([
      { area: 'Tool', name: 'Analytics', what: 'changed', details: ['Turned off', 'Measurement ID: G-ABC123 → G-NEW', 'Action Page view runs on: Pageview → Sign-up', 'Action Lead added'] },
      { area: 'Tool', name: 'Old', what: 'removed', details: [] },
      { area: 'Trigger', name: 'Sign-up', what: 'changed', details: ['Name: Newsletter → Sign-up'] },
      { area: 'Variable', name: 'Currency', what: 'changed', details: ['Value: EUR → USD'] },
      { area: 'Consent', name: 'Cookie consent', what: 'changed', details: ['Turned off'] },
      { area: 'Settings', name: 'Settings', what: 'changed', details: ['Shorten IP addresses: nothing → on', 'Data layer: on → off'] },
    ]);
  });

  it('says when it cannot name a difference', () => {
    expect(after((c) => { c.tools.aaaa.mode = { cloud: true }; })).toEqual([{ area: 'Tool', name: 'Analytics', what: 'changed', details: ['Other details changed'] }]);
    expect(after((c) => { c.future = { a: 1 }; })).toEqual([{ area: 'Settings', name: 'Settings', what: 'changed', details: ['future changed'] }]);
  });
});

it('lists names', () => {
  expect([listed([]), listed(['A']), listed(['A', 'B']), listed(['A', 'B', 'C', 'D']), listed(['A', 'B', 'C', 'D', 'E'])]).toEqual(['', 'A', 'A and B', 'A, B, C and D', 'A, B, C and 2 more']);
});
