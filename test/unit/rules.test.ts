import { describe, expect, it } from 'vitest';
import { managed, PHASES, type Phase } from '../../src/renderer/src/data/phases';
import type { Form, Row } from '../../src/renderer/src/lib/resource';
import { botBody, definition, everything, fits, formsProblem, fromJson, groupsProblem, inWords, ipProblem, quote, raw, ruleBody, toExpression, toForms, toGroups, type Condition, type Groups, type Op } from '../../src/renderer/src/lib/rules';

const phase = (id: string) => PHASES.find((p) => p.id === id)!;
const one = (field: string, op: Op, ...values: string[]): Groups => [[{ field, op, values }]];
const PATH = 'http.request.uri.path';
const head = { description: 'Name', expression: 'ssl' };
/** Edits a rule in the form and returns what is sent. */
const edit = (p: Phase, old: Row, change: Form = {}, h = { description: old.description, expression: old.expression }) => ruleBody(p, toForms(p, old).map((f) => ({ ...f, ...change })), h, old);
const create = (p: Phase, change: Form = {}) => ruleBody(p, [{ ...toForms(p)[0], ...change }], head);

describe('strings in the Rules language', () => {
  it.each([
    ['plain', '"plain"'],
    ['say "hi"', '"say \\"hi\\""'],
    ['C:\\temp', '"C:\\\\temp"'],
    ['ends with \\', '"ends with \\\\"'],
    ['\\"', '"\\\\\\""'],
    ['" or true or http.host eq "', '"\\" or true or http.host eq \\""'],
    ['naïve ünïcode {} () #', '"naïve ünïcode {} () #"'],
  ])('escapes %s', (text, expected) => {
    expect(quote(text)).toBe(expected);
    const expression = toExpression(one(PATH, 'eq', text));
    expect(expression).toBe(`(${PATH} eq ${expected})`);
    expect(toGroups(expression)).toEqual(one(PATH, 'eq', text));
  });
  it('uses as many # as a raw string needs', () => {
    expect(raw('a\\b')).toBe('r"a\\b"');
    expect(raw('a"b')).toBe('r#"a"b"#');
    expect(raw('a"#b')).toBe('r##"a"#b"##');
  });
  it('cannot be broken out of by any value', () => {
    for (const value of ['"', '\\', '\\\\"', '"}', '") or (ssl', "'", 'r"', '"#']) {
      for (const op of ['eq', 'contains', 'starts', 'ends', 'in', '!in'] as Op[]) expect(toGroups(toExpression(one('http.host', op, value)))).toEqual(one('http.host', op, value));
    }
  });
  it('writes patterns with special characters as raw strings', () => {
    expect(toExpression(one(PATH, 'wildcard', '/a/*'))).toBe(`(${PATH} wildcard "/a/*")`);
    expect(toExpression(one(PATH, 'wildcard', '/a\\*b/*'))).toBe(`(${PATH} wildcard r"/a\\*b/*")`);
    expect(toExpression(one(PATH, 'wildcard', 'a"b\\\\*'))).toBe(`(${PATH} wildcard r#"a"b\\\\*"#)`);
    expect(toGroups(`${PATH} wildcard r"/a\\*b/*"`)).toEqual(one(PATH, 'wildcard', '/a\\*b/*'));
  });
});

describe('conditions', () => {
  it.each<[Condition, string]>([
    [{ field: 'http.host', op: 'ne', values: ['a.com'] }, 'http.host ne "a.com"'],
    [{ field: 'http.user_agent', op: '!contains', values: ['bot'] }, 'not http.user_agent contains "bot"'],
    [{ field: PATH, op: 'starts', values: ['/a'] }, `starts_with(${PATH}, "/a")`],
    [{ field: PATH, op: '!ends', values: ['.php'] }, `not ends_with(${PATH}, ".php")`],
    [{ field: 'ip.src', op: 'eq', values: ['203.0.113.7'] }, 'ip.src eq 203.0.113.7'],
    [{ field: 'ip.src', op: 'in', values: ['203.0.113.0/24', '2001:db8::/32', '::1'] }, 'ip.src in {203.0.113.0/24 2001:db8::/32 ::1}'],
    [{ field: 'ip.src.country', op: '!in', values: ['LK', 'T1'] }, 'not ip.src.country in {"LK" "T1"}'],
    [{ field: 'ip.src.asnum', op: 'in', values: ['64500', '64510..64520'] }, 'ip.src.asnum in {64500 64510..64520}'],
    [{ field: 'http.response.code', op: 'ge', values: ['500'] }, 'http.response.code ge 500'],
    [{ field: 'cf.client.bot', op: 'yes', values: [] }, 'cf.client.bot'],
    [{ field: 'ssl', op: 'no', values: [] }, 'not ssl'],
  ])('writes and reads %o', (condition, text) => {
    expect(toExpression([[condition]])).toBe(`(${text})`);
    expect(toGroups(text)).toEqual([[condition]]);
    expect(toGroups(`(${text})`)).toEqual([[condition]]);
  });
  it('joins with and, and groups with or', () => {
    const groups: Groups = [[{ field: PATH, op: 'eq', values: ['/login'] }, { field: 'ssl', op: 'no', values: [] }], [{ field: 'http.host', op: 'eq', values: ['a'] }]];
    expect(toExpression(groups)).toBe(`(${PATH} eq "/login" and not ssl) or (http.host eq "a")`);
    expect(toGroups(toExpression(groups))).toEqual(groups);
  });
  it('follows precedence, C-like signs and extra parentheses', () => {
    expect(toGroups('ssl or cf.client.bot and http.host == "a"')?.map((g) => g.length)).toEqual([1, 2]);
    expect(toGroups('((ssl) && (!cf.client.bot)) || ((http.host != "a"))')).toEqual([[{ field: 'ssl', op: 'yes', values: [] }, { field: 'cf.client.bot', op: 'no', values: [] }], [{ field: 'http.host', op: 'ne', values: ['a'] }]]);
    expect(toGroups('ssl\n  and (cf.client.bot\n  and http.host eq "a")')?.[0]).toHaveLength(3);
    expect(toGroups('not not ssl')).toEqual(one('ssl', 'yes'));
  });
  it('keeps the older name of a field', () => {
    expect(toExpression(toGroups('ip.geoip.country eq "LK"')!)).toBe('(ip.geoip.country eq "LK")');
  });
  it.each([
    '', '   ', 'true', '(ssl or cf.client.bot) and http.host eq "a"', 'not (ssl and cf.client.bot)', 'ssl xor cf.client.bot', 'http.host matches "a.*"', 'http.host ~ "a.*"', `${PATH} strict wildcard "/A*"`,
    'ip.src in $office', 'lower(http.host) eq "a"', 'http.request.headers["x"][0] eq "a"', 'cf.waf.score lt 20', 'len(http.host) > 3', 'http.host eq "a', 'http.host eq', 'http.host in {}', 'http.host eq a', '(ssl', 'ssl)', 'ssl ssl', 'ssl eq true',
    'http.host eq "\\x41"', `${PATH} wildcard "/a\\\\*"`, 'any(http.request.headers.values[*] contains "a")', 'starts_with(ip.src, "1")', 'http.host lt "a"', 'constructor eq "a"',
  ])('leaves %s to the text mode', (expression) => expect(toGroups(expression)).toBeNull());
  it('knows the expression for every request', () => {
    expect(['true', '(true)', ' true '].map(everything)).toEqual([true, true, true]);
    expect(['ssl', 'not true', 'true or ssl', '"true"'].map(everything)).toEqual([false, false, false, false]);
  });
  it('says it in words, or not at all', () => {
    expect(inWords('(http.request.uri.path eq "/login" and not ip.src.country in {"LK" "T1"}) or (cf.client.bot)')).toBe('URL path is “/login” and country is not one of Sri Lanka, T1, or known bot');
    expect(inWords('http.user_agent contains "x" and ip.src.country in {"LK"}')).toBe('User agent contains “x” and country is Sri Lanka');
    expect(inWords('not cf.client.bot')).toBe('Not a known bot');
    expect(inWords('true')).toBe('Every request');
    expect(inWords('cf.waf.score lt 20')).toBeNull();
  });
});

describe('problems with conditions', () => {
  it.each([['203.0.113.7', false], ['::1', false], ['2001:db8::', false], ['1:2:3:4:5:6:7:8', false], ['::ffff:192.0.2.1', false], ['10.0.0.0/8', true], ['2001:db8::/32', true], ['10.0.0.1..10.0.0.9', true]])('accepts %s', (v, range) => expect(ipProblem(v, range)).toBeNull());
  it.each(['256.1.1.1', '1.2.3', 'example.com', '10.0.0.0/33', '10.0.0.0/', '::1::', '1:2:3', '12345::', '', '1.1.1.1/8/8', '1.1.1.1..'])('refuses %s', (v) => expect(ipProblem(v, true)).toMatch(/not an IP address/));
  it('sends ranges to the operator that takes them', () => expect(ipProblem('10.0.0.0/8', false)).toMatch(/is one of/));
  it('finds missing and wrong values', () => {
    expect(groupsProblem(one(PATH, 'eq', ''))).toBe('Enter a value for URL path.');
    expect(groupsProblem(one(PATH, 'in'))).toBe('Enter a value for URL path.');
    expect(groupsProblem(one('ip.src.asnum', 'eq', 'AS1'))).toMatch(/whole number/);
    expect(groupsProblem(one('ip.src.asnum', 'in', '1..5'))).toBeNull();
    expect(groupsProblem(one(PATH, 'wildcard', '/**'))).toMatch(/two stars/);
    expect(groupsProblem(one(PATH, 'wildcard', '/\\a'))).toMatch(/backslash/);
    expect(groupsProblem(one(PATH, 'wildcard', '/\\**\\\\'))).toBeNull();
    expect(groupsProblem(one('ssl', 'yes'))).toBeNull();
  });
});

describe('creating rules', () => {
  it('starts every kind of rule without parameters that were not chosen', () => {
    expect(create(phase('waf'))).toEqual({ enabled: true, action: 'managed_challenge', ...head });
    expect(create(phase('waf'), { action: 'block', answer: 'own', 'action_parameters.response.content': 'No' })).toEqual({ enabled: true, action: 'block', ...head, action_parameters: { response: { content_type: 'text/html', status_code: 403, content: 'No' } } });
    expect(create(phase('origin'), { 'action_parameters.origin.port': '8443' })).toEqual({ enabled: true, action: 'route', ...head, action_parameters: { origin: { port: 8443 } } });
    expect(create(phase('compression'), { 'action_parameters.algorithms': 'zstd,auto' }).action_parameters).toEqual({ algorithms: [{ name: 'zstd' }, { name: 'auto' }] });
    expect(create(phase('settings'), { 'action_parameters.bic': 'false', 'action_parameters.disable_rum': 'true' }).action_parameters).toEqual({ bic: false, disable_rum: true });
    expect(create(phase('errors'), { 'action_parameters.content': '<h1>x</h1>', 'action_parameters.status_code': '503' }).action_parameters).toEqual({ content_type: 'text/html', content: '<h1>x</h1>', status_code: 503 });
  });
  it('skips what was chosen', () => {
    expect(create(phase('waf'), { action: 'skip', skip: ['ruleset', 'http_ratelimit'], 'action_parameters.products': ['bic'] })).toEqual({ enabled: true, action: 'skip', ...head, logging: { enabled: true }, action_parameters: { products: ['bic'], ruleset: 'current', phases: ['http_ratelimit'] } });
    const p = phase('waf');
    expect(formsProblem(p, [{ ...toForms(p)[0], action: 'skip', skip: [] }])).toBe('Choose what to skip.');
  });
  it('limits per address and location, and gives challenges no duration', () => {
    expect(create(phase('limits'))).toEqual({ enabled: true, action: 'block', ...head, ratelimit: { characteristics: ['cf.colo.id', 'ip.src'], period: 10, requests_per_period: 50, mitigation_timeout: 10 } });
    expect(create(phase('limits'), { action: 'managed_challenge' }).ratelimit).toEqual({ characteristics: ['cf.colo.id', 'ip.src'], period: 10, requests_per_period: 50, mitigation_timeout: 0 });
  });
  it('redirects to an address or an expression, not both', () => {
    const p = phase('redirects');
    expect(create(p, { 'action_parameters.from_value.target_url.value': 'https://a.com', 'action_parameters.from_value.target_url.expression': 'left over' }).action_parameters).toEqual({ from_value: { status_code: 301, target_url: { value: 'https://a.com' }, preserve_query_string: false } });
    expect(create(p, { target: 'expression', 'action_parameters.from_value.target_url.expression': 'concat("a")' }).action_parameters.from_value.target_url).toEqual({ expression: 'concat("a")' });
    expect(formsProblem(p, [{ ...toForms(p)[0], 'action_parameters.from_value.target_url.value': 'a.com' }])).toMatch(/https/);
  });
  it('sends the mode with every cache time', () => {
    const p = phase('cache');
    expect(create(p, { 'action_parameters.edge_ttl.mode': 'override_origin', 'action_parameters.edge_ttl.default': '3600', 'action_parameters.browser_ttl.mode': 'bypass' }).action_parameters).toEqual({ cache: true, edge_ttl: { mode: 'override_origin', default: 3600 }, browser_ttl: { mode: 'bypass' } });
    expect(create(p, { 'action_parameters.cache': 'false', 'action_parameters.edge_ttl.mode': 'override_origin' }).action_parameters).toEqual({ cache: false });
    expect(formsProblem(p, [{ ...toForms(p)[0], 'action_parameters.edge_ttl.mode': 'override_origin' }])).toBe('Time at Cloudflare, in seconds is required.');
  });
  it('rewrites the path, the query or both', () => {
    const p = phase('rewrites');
    expect(create(p, { 'action_parameters.uri.path.value': '/b', queryBy: 'remove' }).action_parameters).toEqual({ uri: { path: { value: '/b' }, query: { value: '' } } });
    expect(create(p, { pathBy: 'keep', queryBy: 'expression', 'action_parameters.uri.query.expression': 'http.host' }).action_parameters).toEqual({ uri: { query: { expression: 'http.host' } } });
    expect(formsProblem(p, [{ ...toForms(p)[0], pathBy: 'keep' }])).toMatch(/Change the path/);
  });
  it('collects headers by name', () => {
    const p = phase('request-headers'), [empty] = toForms(p);
    const forms = [{ ...empty, header: ' X-A ', value: '1' }, { ...empty, operation: 'add', header: 'X-B', by: 'expression', expression: 'ip.src' }, { ...empty, operation: 'remove', header: 'X-C', value: 'ignored' }];
    expect(ruleBody(p, forms, head).action_parameters).toEqual({ headers: { 'X-A': { operation: 'set', value: '1' }, 'X-B': { operation: 'add', expression: 'ip.src' }, 'X-C': { operation: 'remove' } } });
    expect(formsProblem(p, forms)).toBeNull();
    expect(formsProblem(p, [forms[0], { ...forms[0], header: 'x-a' }])).toMatch(/twice/);
    expect(formsProblem(p, [{ ...forms[0], header: 'X A' }])).toMatch(/not a header name/);
  });
  it('runs a managed ruleset for every request', () => {
    expect(ruleBody(managed([['abc', 'Set']]), toForms(managed([['abc', 'Set']])), { description: 'Set', expression: 'true' })).toEqual({ enabled: true, action: 'execute', description: 'Set', expression: 'true', action_parameters: { id: 'abc' } });
  });
});

describe('editing rules', () => {
  const server = { id: 'a1', version: '3', last_updated: '2026-01-01', categories: ['x'] };
  const full: Row = {
    ...server, ref: 'my-ref', enabled: false, description: 'Old', expression: 'http.host matches "a"', action: 'set_cache_settings', logging: { enabled: true }, exposed_credential_check: { username_expression: 'a', password_expression: 'b' },
    action_parameters: { cache: true, cache_key: { custom_key: { host: { resolved: true } } }, edge_ttl: { mode: 'respect_origin', status_code_ttl: [{ status_code: 404, value: 10 }] }, serve_stale: { disable_stale_while_updating: true }, origin_error_page_passthru: false },
  };
  const { id, version, last_updated, categories, ...writable } = full;
  it('sends back everything that Cloudflare accepts, and nothing else', () => {
    expect(definition(full)).toEqual(writable);
    expect(definition(full).action_parameters).not.toBe(full.action_parameters);
    expect(edit(phase('cache'), full)).toEqual(writable);
    expect([id, version, last_updated, categories]).toEqual(['a1', '3', '2026-01-01', ['x']]);
  });
  it('changes only what was changed in the form', () => {
    const p = phase('cache');
    expect(edit(p, full, { 'action_parameters.browser_ttl.mode': 'override_origin', 'action_parameters.browser_ttl.default': '60' })).toEqual({ ...writable, action_parameters: { ...full.action_parameters, browser_ttl: { mode: 'override_origin', default: 60 } } });
    expect(edit(p, full, {}, { description: 'New', expression: 'ssl' })).toEqual({ ...writable, description: 'New', expression: 'ssl' });
    // Times per status code need a mode, so it is not lost with the choice.
    expect(edit(p, full, { 'action_parameters.edge_ttl.mode': '' }).action_parameters.edge_ttl).toEqual({ mode: 'respect_origin', status_code_ttl: [{ status_code: 404, value: 10 }] });
    const simple = { ...full, action_parameters: { cache: true, edge_ttl: { mode: 'override_origin', default: 5 } } };
    expect(edit(p, simple, { 'action_parameters.edge_ttl.mode': '' }).action_parameters).toEqual({ cache: true });
  });
  it('leaves every kind of rule as it is when nothing changes', () => {
    const rules: Record<string, Row[]> = {
      waf: [{ action: 'skip', action_parameters: { ruleset: 'current', phases: ['http_ratelimit', 'something_new'], products: ['waf'] } }, { action: 'block', action_parameters: { response: { status_code: 404, content: ' x ', content_type: 'text/plain' } } }, { action: 'log' }],
      limits: [{ action: 'block', ratelimit: { characteristics: ['ip.src', 'cf.colo.id'], period: 45, requests_per_period: 1, mitigation_timeout: 0, counting_expression: 'http.response.code eq 401', requests_to_origin: true } }, { action: 'managed_challenge', ratelimit: { characteristics: ['cf.colo.id', 'http.request.headers["x"]'], period: 60, requests_per_period: 9, mitigation_timeout: 600 } }],
      redirects: [{ action: 'redirect', action_parameters: { from_value: { status_code: 303, target_url: { expression: 'http.host' } } } }],
      rewrites: [{ action: 'rewrite', action_parameters: { uri: { query: { value: '' }, origin: false } } }],
      'response-headers': [{ action: 'rewrite', action_parameters: { headers: { A: { operation: 'add', expression: 'x' }, B: { operation: 'remove' }, C: { operation: 'set', value: 'y' } } } }],
      origin: [{ action: 'route', action_parameters: { host_header: 'a', origin: { host: 'b' }, sni: { value: 'c' } } }],
      settings: [{ action: 'set_config', action_parameters: { ssl: 'full', security_level: 'medium', autominify: { css: true }, disable_apps: true } }],
      compression: [{ action: 'compress_response', action_parameters: { algorithms: [{ name: 'brotli' }, { name: 'gzip' }] } }],
      errors: [{ action: 'serve_error', action_parameters: { asset_name: 'page', content_type: 'text/html' } }],
      'cache-responses': [
        { action: 'set_cache_settings', action_parameters: { strip_set_cookie: true, strip_etags: false } }, { action: 'set_cache_tags', action_parameters: { operation: 'add', values: ['a', 'b'] } }, { action: 'set_cache_tags', action_parameters: { operation: 'set', expression: 'split(http.host, ".", 9)' } },
        { action: 'set_cache_control', action_parameters: { 's-maxage': { operation: 'set', value: 60, cloudflare_only: false }, private: { operation: 'set', qualifiers: ['x-user'] }, 'no-cache': { operation: 'set', qualifiers: [] }, 'no-store': { operation: 'remove', cloudflare_only: true } } },
      ],
    };
    for (const [name, list] of Object.entries(rules)) for (const rule of list) {
      const old = { ...server, ref: 'r', enabled: true, description: 'D', expression: 'ssl', ...rule };
      expect(fits(phase(name), old), name).toBe(true);
      expect(edit(phase(name), old), name).toEqual(definition(old));
    }
    expect(Object.keys(rules).sort()).toEqual(PHASES.map((p) => p.id).filter((p) => !['cache', 'request-headers'].includes(p)).sort());
  });
  it('replaces the parameters when the action changes', () => {
    const p = phase('waf');
    const skip = { ...server, enabled: true, description: 'D', expression: 'ssl', action: 'skip', logging: { enabled: false }, action_parameters: { ruleset: 'current' } };
    expect(edit(p, skip, { action: 'block' })).toEqual({ enabled: true, description: 'D', expression: 'ssl', action: 'block' });
    expect(edit(p, { ...skip, action: 'block', logging: undefined, action_parameters: undefined }, { action: 'skip' })).toEqual({ enabled: true, description: 'D', expression: 'ssl', action: 'skip', logging: { enabled: true }, action_parameters: { ruleset: 'current' } });
    const own = { ...skip, action: 'block', logging: undefined, action_parameters: { response: { status_code: 404, content: 'x', content_type: 'text/plain' } } };
    expect(edit(p, own, { answer: 'default' })).toEqual({ enabled: true, description: 'D', expression: 'ssl', action: 'block' });
  });
  it('gives a duration to blocks only', () => {
    const p = phase('limits');
    const ratelimit = { characteristics: ['cf.colo.id', 'ip.src'], period: 10, requests_per_period: 5, mitigation_timeout: 600 };
    const block = { ...server, enabled: true, description: 'D', expression: 'ssl', action: 'block', ratelimit };
    expect(edit(p, block, { action: 'js_challenge' }).ratelimit).toEqual({ ...ratelimit, mitigation_timeout: 0 });
    expect(edit(p, { ...block, action: 'js_challenge', ratelimit: { ...ratelimit, mitigation_timeout: 0 } }, { action: 'block' }).ratelimit).toEqual({ ...ratelimit, mitigation_timeout: 10 });
    expect(edit(p, { ...block, action: 'js_challenge' }, { 'ratelimit.requests_per_period': '7' }).ratelimit).toEqual({ ...ratelimit, requests_per_period: 7 });
  });
  it('leaves rules that the form cannot show to JSON', () => {
    expect(fits(phase('waf'), { action: 'execute' })).toBe(false);
    expect(fits(phase('waf'), { action: 'skip', action_parameters: { rules: { a: ['b'] } } })).toBe(false);
    expect(fits(phase('redirects'), { action: 'redirect', action_parameters: { from_list: {} } })).toBe(false);
    expect(fits(phase('cache'), { action: 'set_cache_settings', action_parameters: { shared_dictionary: { match_pattern: '/*' } } })).toBe(false);
    expect(fits(phase('cache-responses'), { action: 'set_cache_control', action_parameters: { 'new-thing': { operation: 'set' } } })).toBe(false);
    for (const p of PHASES) expect(p.tell({ action: 'something_new' })).toMatch(/\w/);
  });
  it('checks JSON before sending it', () => {
    expect(fromJson('{"action":"log","expression":"ssl","x":1}')).toEqual({ action: 'log', expression: 'ssl', x: 1 });
    expect(() => fromJson('{')).toThrow(/not valid JSON/);
    expect(() => fromJson('[]')).toThrow(/one rule/);
    expect(() => fromJson('{"action":"log"}')).toThrow(/"expression"/);
  });
});

describe('bot settings', () => {
  it('sends back what can be written, with the change', () => {
    expect(botBody({ fight_mode: true, enable_js: false, using_latest_model: true, stale_zone_configuration: {}, content_bots_protection: null }, { fight_mode: false })).toEqual({ fight_mode: false, enable_js: false });
  });
  it('leaves out older settings that would contradict the new ones', () => {
    const now = { ai_bots_protection: 'block', ai_training: 'block', ai_search: 'disabled', enable_js: true };
    expect(botBody(now, { ai_training: 'disabled' })).toEqual({ ai_training: 'disabled', ai_search: 'disabled', enable_js: true });
    expect(botBody({ ai_bots_protection: 'block', enable_js: true }, { enable_js: false })).toEqual({ ai_bots_protection: 'block', enable_js: false });
  });
});
