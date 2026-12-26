import { describe, expect, it } from 'vitest';
import { exceptions, PHASES, type Phase } from '../../src/renderer/src/data/phases';
import { queryKey, readQueryKey, statusLines, statusProblem, statusTimes, varyHeaders, varyLines, varyProblem } from '../../src/renderer/src/lib/cache-rules';
import { addressProblem, starter } from '../../src/renderer/src/lib/custom-pages';
import { changeOf, emptyForm, fromRecord, toBody, type RecordForm } from '../../src/renderer/src/lib/dns';
import { dnsFields, micros, missingNames, perSecond, withRest } from '../../src/renderer/src/lib/dns-figures';
import { hiddenBy, isHidden, keepForm, nextSort, readTags, sameRecord, shadowNote, showTag, sorted, tagsProblem, typeChange } from '../../src/renderer/src/lib/dns-record';
import { archiveSteps, countsOf, fixLink, problemName, type Insight } from '../../src/renderer/src/lib/insights';
import { changeAll, changeRule, changesOf, changeTag, OWASP_SCORE, paranoia, rulesFrom, ruleLines, scoreOf, scoreRule, setParanoia, skipText, stateOf, tagsOf, tooLate, type ManagedRule } from '../../src/renderer/src/lib/managed-rules';
import type { Form, Row } from '../../src/renderer/src/lib/resource';
import { groupReceived, joinPages, olderThan, outcomeName, outcomeOf, received, ruleName, type RoutedMail } from '../../src/renderer/src/lib/routed-mail';
import { countsByPart, kindsOf, matching, phaseLines, routeLines } from '../../src/renderer/src/lib/rule-overview';
import { TEMPLATES } from '../../src/renderer/src/lib/rule-templates';
import { AGENTS, botBody, definition, fieldsFor, fits, formsProblem, groupsProblem, repeats, ruleBody, toExpression, toForms, toGroups, withAgents, type Rule } from '../../src/renderer/src/lib/rules';
import type { DnsRecord } from '../../src/renderer/src/lib/types';

const phase = (id: string) => PHASES.find((p) => p.id === id)!;
const head = { description: 'Name', expression: 'ssl' };
const edit = (p: Phase, old: Row, change: Form = {}) => ruleBody(p, toForms(p, old).map((f) => ({ ...f, ...change })), { description: old.description, expression: old.expression }, old);
const create = (p: Phase, change: Form = {}) => ruleBody(p, [{ ...toForms(p)[0], ...change }], head);
const P = 'action_parameters.';

describe('cache rules', () => {
  const p = phase('cache'), ENTERPRISE = { cache: true, edge_ttl: { mode: 'respect_origin', status_code_ttl: [{ status_code: 404, value: 60 }, { status_code_range: { from: 500, to: 599 }, value: -1 }] }, cache_key: { ignore_query_strings_order: true, custom_key: { query_string: { include: { list: ['page'] } }, header: { include: ['x-a'], contains: { accept: ['a'] } }, user: { geo: true } } }, vary: { default: { action: 'bypass' }, headers: { 'accept-language': { action: 'normalize', languages: ['en', 'fr'] } } }, cache_reserve: { eligible: true, minimum_file_size: 5 }, read_timeout: 900, shared_dictionary: { match_pattern: '/*' } };
  const full: Row = { id: 'a', version: '1', enabled: true, description: 'D', expression: 'ssl', action: 'set_cache_settings', action_parameters: ENTERPRISE };
  it('leaves a rule with every setting as it is', () => expect(edit(p, full)).toEqual(definition(full)));
  it('changes one setting and keeps the others, also those that the form does not show', () => {
    expect(edit(p, full, { [`${P}respect_strong_etags`]: 'true' }).action_parameters).toEqual({ ...ENTERPRISE, respect_strong_etags: true });
    expect(edit(p, full, { query: 'none' }).action_parameters.cache_key.custom_key).toEqual({ ...ENTERPRISE.cache_key.custom_key, query_string: { exclude: { all: true } } });
    expect(edit(p, full, { query: '', queryList: '' }).action_parameters.cache_key.custom_key).toEqual({ header: ENTERPRISE.cache_key.custom_key.header, user: { geo: true } });
    expect(edit(p, full, { [`${P}cache_key.custom_key.header.include`]: '' }).action_parameters.cache_key.custom_key.header).toEqual({ contains: { accept: ['a'] } });
    expect(edit(p, full, { [`${P}edge_ttl.status_code_ttl`]: '404=60' }).action_parameters.edge_ttl).toEqual({ mode: 'respect_origin', status_code_ttl: [{ status_code: 404, value: 60 }] });
  });
  it('drops what needs something that was taken away', () => {
    expect(edit(p, full, { [`${P}vary.default.action`]: '' }).action_parameters).not.toHaveProperty('vary');
    expect(edit(p, full, { [`${P}cache_reserve.eligible`]: '' }).action_parameters).not.toHaveProperty('cache_reserve');
    expect(edit(p, full, { [`${P}cache`]: 'false' }).action_parameters).toEqual({ cache: false, read_timeout: 900, shared_dictionary: { match_pattern: '/*' } });
  });
  it('writes new rules as Cloudflare describes them', () => {
    expect(create(p, { query: 'only', queryList: 'page\nsort', [`${P}cache_key.cache_deception_armor`]: 'true', [`${P}additional_cacheable_ports`]: '8443, 2053' }).action_parameters).toEqual({ cache: true, cache_key: { cache_deception_armor: true, custom_key: { query_string: { include: { list: ['page', 'sort'] } } } }, additional_cacheable_ports: [8443, 2053] });
    expect(create(p, { [`${P}vary.default.action`]: 'bypass', [`${P}vary.headers`]: 'accept|normalize|text/html;application/json' }).action_parameters.vary).toEqual({ default: { action: 'bypass' }, headers: { accept: { action: 'normalize', media_types: ['text/html', 'application/json'] } } });
  });
  it.each([[{ query: 'only' }, /Parameters.? is required/], [{ [`${P}additional_cacheable_ports`]: '99999' }, /port/], [{ [`${P}read_timeout`]: '5' }, /100 to 6000/], [{ [`${P}edge_ttl.status_code_ttl`]: '=60' }, /status code/], [{ [`${P}cache`]: '' }, /at least one/]] as [Form, RegExp][])('refuses %o', (change, text) => expect(formsProblem(p, [{ ...toForms(p)[0], ...change }])).toMatch(text));
  it('says what a rule does', () => expect(p.tell(full)).toBe('Can be cached, 2 times by status code, any order of the query string, own copies by query string, headers, visitor, own copies by Vary, waits 900 seconds, Cache Reserve'));
  it('reads and writes times by status code', () => {
    const list = [{ status_code: 404, value: 60 }, { status_code_range: { from: 500, to: 599 }, value: -1 }];
    expect(statusTimes(statusLines(list))).toEqual(list);
    expect(statusLines([{ status_code_range: { to: 299 }, value: 1 }, { status_code_range: { from: 500 }, value: 0 }])).toEqual(['100-299=1', '500-999=0']);
    expect(['99=1', '404-300=1', '4a4=1', '404=x', '1-2-3=1'].map((l) => statusProblem([l]))).not.toContain(null);
    expect(statusProblem(['404=1', '404=2'])).toMatch(/twice/);
    expect(statusProblem(['404=1', '500-599=-1'])).toBeNull();
  });
  it('reads and writes headers in Vary', () => {
    const headers = { 'accept-language': { action: 'normalize', languages: ['en'] }, 'x-a': { action: 'bypass' } };
    expect(varyHeaders(varyLines(headers))).toEqual(headers);
    expect(['|bypass|', 'cf-ray|bypass|', 'host|bypass|', 'x a|bypass|'].map((l) => varyProblem([l]))).not.toContain(null);
    expect(varyProblem([`accept|normalize|${Array.from({ length: 11 }, (_, i) => `a/${i}`).join(';')}`])).toMatch(/at most 10/);
  });
  it('knows both ways in which a list of parameters is written', () => {
    expect(readQueryKey({ include: ['*'] })).toEqual({ query: 'all', queryList: [] });
    for (const [query, list] of [['none', []], ['all', []], ['only', ['a']], ['except', ['b']]] as const) expect(readQueryKey(queryKey(query, [...list]))).toEqual({ query, queryList: [...list] });
  });
  it('offers only fields that the phase knows', () => {
    const ids = (name: string) => fieldsFor(name).map((f) => f.id);
    expect(ids('http_request_cache_settings')).not.toContain('ip.src.country');
    expect(ids('http_response_cache_settings')).toContain('http.response.code');
    expect(ids('http_request_firewall_custom')).toContain('ip.src.country');
  });
});

describe('cache response rules', () => {
  const p = phase('cache-responses');
  it('removes a cookie, changes tags, or sets directives', () => {
    expect(create(p)).toEqual({ enabled: true, action: 'set_cache_settings', ...head, action_parameters: { strip_set_cookie: true } });
    expect(create(p, { action: 'set_cache_tags', [`${P}values`]: 'a\nb' }).action_parameters).toEqual({ operation: 'add', values: ['a', 'b'] });
    const [form] = toForms(p), forms = [{ ...form, action: 'set_cache_control', quiet: true }, { ...form, action: 'set_cache_control', directive: 'private', change: 'remove' }];
    expect(repeats(p, forms)).toBeTruthy();
    expect(ruleBody(p, forms, head).action_parameters).toEqual({ 's-maxage': { operation: 'set', value: 3600, cloudflare_only: true }, private: { operation: 'remove' } });
    expect(formsProblem(p, [forms[0], forms[0]])).toMatch(/twice/);
    // What stands in the hidden rows does not count.
    expect(repeats(p, [form, forms[1]])).toBeUndefined();
    expect(formsProblem(p, [form, { ...forms[1], seconds: '' }])).toBeNull();
  });
  it('refuses tags that Cloudflare would refuse', () => {
    const tags = (text: string) => formsProblem(p, [{ ...toForms(p)[0], action: 'set_cache_tags', [`${P}values`]: text }]);
    expect(tags('a b')).toMatch(/cannot be a cache tag/);
    expect(tags(Array.from({ length: 26 }, (_, i) => `t${i}`).join('\n'))).toMatch(/25/);
  });
});

describe('managed rules', () => {
  const rule = (id: string, categories: string[] = [], more: Partial<ManagedRule> = {}): ManagedRule => ({ id, action: 'block', categories, enabled: true, ...more });
  const params = { id: 'set', version: 'latest', overrides: { action: 'log', categories: [{ category: 'a', action: 'block' }, { category: 'b', enabled: false, sensitivity_level: 'low' }], rules: [{ id: 'one', action: 'js_challenge' }] } };
  it('works out how a rule works', () => {
    expect(stateOf(rule('x'))).toEqual({ enabled: true, action: 'block' });
    expect(stateOf(rule('x'), params)).toEqual({ enabled: true, action: 'log', by: 'all' });
    expect(stateOf(rule('x', ['a']), params)).toEqual({ enabled: true, action: 'block', by: 'tag', tag: 'a' });
    expect(stateOf(rule('one', ['a', 'b']), params)).toEqual({ enabled: false, action: 'js_challenge', by: 'rule' });
    expect(stateOf(rule('x', [], { enabled: false }))).toMatchObject({ enabled: false });
  });
  it('changes one thing and keeps all others', () => {
    const before = structuredClone(params);
    expect(changeRule(params, 'two', { enabled: false })).toEqual({ ...params, overrides: { ...params.overrides, rules: [...params.overrides.rules, { id: 'two', enabled: false }] } });
    expect(changeRule(params, 'one', { enabled: false }).overrides.rules).toEqual([{ id: 'one', action: 'js_challenge', enabled: false }]);
    expect(changeTag(params, 'b', { enabled: undefined }).overrides.categories).toEqual([{ category: 'a', action: 'block' }, { category: 'b', sensitivity_level: 'low' }]);
    expect(changeAll(params, { action: undefined }).overrides).toEqual({ categories: params.overrides.categories, rules: params.overrides.rules });
    expect(params).toEqual(before);
  });
  it('leaves nothing empty behind', () => {
    expect(changeRule({ id: 'set', overrides: { rules: [{ id: 'one', enabled: false }] } }, 'one', { enabled: undefined })).toEqual({ id: 'set' });
    expect(changeRule({ id: 'set' }, 'one', { enabled: undefined })).toEqual({ id: 'set' });
  });
  it('sets the level of OWASP as Cloudflare describes it', () => {
    const rules = [1, 2, 3, 4].map((l) => rule(`r${l}`, [`paranoia-level-${l}`, 'attack-xss'])), last = rule(OWASP_SCORE, [], { score_threshold: 40 });
    expect(paranoia(rules)).toBe(4);
    const two = setParanoia({ id: 'o', overrides: { categories: [{ category: 'attack-xss', enabled: false }] } }, rules, 2);
    expect(two.overrides.categories).toEqual([{ category: 'attack-xss', enabled: false }, { category: 'paranoia-level-3', enabled: false }, { category: 'paranoia-level-4', enabled: false }]);
    expect(paranoia(rules, two)).toBe(2);
    expect(setParanoia(two, rules, 4).overrides.categories).toEqual([{ category: 'attack-xss', enabled: false }]);
    // If Cloudflare has the higher levels off by itself, they have to be turned on, but behind the choices of the user.
    const quiet = rules.map((r, i) => ({ ...r, enabled: i < 1 })), three = setParanoia({ id: 'o', overrides: { categories: [{ category: 'attack-xss', enabled: false }] } }, quiet, 3);
    expect(paranoia(quiet)).toBe(1);
    expect(paranoia(quiet, three)).toBe(3);
    expect(stateOf(quiet[2], three)).toMatchObject({ enabled: false, tag: 'attack-xss' });
    expect(paranoia([rule('x')])).toBeNull();
    expect(scoreRule([...rules, last])).toBe(last);
    expect(scoreOf(last, changeRule({ id: 'o' }, OWASP_SCORE, { score_threshold: 60 }))).toBe(60);
  });
  it('counts tags and says what was changed', () => {
    expect(tagsOf([rule('1', ['a', 'b']), rule('2', ['b'])])).toEqual([['b', 2], ['a', 1]]);
    expect(changesOf(params)).toBe('one action for all, 1 rule changed, 2 tags changed');
    expect(changesOf()).toBe('');
  });
  it('writes exceptions, and sees when they come too late', () => {
    const p = exceptions([['set', 'Set']]), forms = [{ ...toForms(p)[0], chosen: 'set/a\nset/b\nother/c' }];
    expect(ruleBody(p, forms, head)).toEqual({ enabled: true, action: 'skip', ...head, logging: { enabled: true }, action_parameters: { rules: { set: ['a', 'b'], other: ['c'] } } });
    expect(ruleBody(p, [{ ...forms[0], what: 'all' }], head).action_parameters).toEqual({ ruleset: 'current' });
    expect(ruleBody(p, [{ ...forms[0], what: 'rulesets', [`${P}rulesets`]: ['set'] }], head).action_parameters).toEqual({ rulesets: ['set'] });
    expect(formsProblem(p, toForms(p))).toMatch(/Rules to skip.? is required/);
    expect(rulesFrom(ruleLines({ a: ['1', '2'] }))).toEqual({ a: ['1', '2'] });
    for (const action_parameters of [{ ruleset: 'current' }, { rulesets: ['set'] }, { rules: { set: ['a'] } }]) {
      const old = { ...head, id: 'i', enabled: true, action: 'skip', action_parameters };
      expect(fits(p, old)).toBe(true);
      expect(edit(p, old)).toEqual(definition(old));
      expect(skipText(old, { set: 'Set', a: 'Rule A' })).toBe(action_parameters.ruleset ? 'All managed rules' : action_parameters.rulesets ? 'Set' : 'Rule A');
    }
    const run = { id: 'r', action: 'execute', action_parameters: { id: 'set' } } as Rule, skip = (action_parameters: Row) => ({ id: 's', action: 'skip', action_parameters }) as Rule;
    for (const [params, late] of [[{ ruleset: 'current' }, true], [{ rulesets: ['set'] }, true], [{ rulesets: ['x'] }, false], [{ rules: { set: ['a'] } }, true], [{ rules: { x: ['a'] } }, false]] as [Row, boolean][]) { const s = skip(params); expect(tooLate([run, s], s)).toBe(late); expect(tooLate([s, run], s)).toBe(false); }
  });
});

describe('templates for rules', () => {
  it('fit the form, and only miss what the user has to choose', () => {
    for (const [id, list] of Object.entries(TEMPLATES)) for (const t of list) {
      const p = phase(id), form = { ...toForms(p)[0], ...t.form };
      expect(Object.keys(t.form ?? {}).every((k) => p.fields.some((f) => f.path === k)), t.title).toBe(true);
      expect(formsProblem(p, [form]), t.title).toBeNull();
      const problem = groupsProblem(t.groups!);
      expect(problem === null || /^Enter a value for (Country|IP address)/.test(problem), t.title).toBe(true);
      if (!problem) expect(toGroups(toExpression(t.groups!))).toEqual(t.groups);
    }
  });
});

describe('AI agents', () => {
  const now = { ai_user: 'disabled', ai_agents: Object.fromEntries(AGENTS.map(([id]) => [id, 'disabled'])), enable_js: true };
  it('changes one and sends the others back', () => {
    expect(botBody(now, withAgents(now, { ai_agents: { muse: 'block' } }))).toEqual({ ...now, ai_agents: { ...now.ai_agents, muse: 'block' } });
  });
  it('changes all of them with the choice for agents', () => {
    expect(withAgents(now, { ai_user: 'block' })).toEqual({ ai_user: 'block', ai_agents: Object.fromEntries(AGENTS.map(([id]) => [id, 'block'])) });
    expect(withAgents({ ai_user: 'disabled' }, { ai_user: 'block' })).toEqual({ ai_user: 'block' });
    expect(withAgents(now, { enable_js: false })).toEqual({ enable_js: false });
  });
});

describe('all rules in one list', () => {
  const lines = [...phaseLines('http_request_dynamic_redirect', [{ id: 'a', description: 'Old shop', expression: 'http.host eq "a"', action: 'redirect', enabled: false, action_parameters: { from_value: { status_code: 301, target_url: { value: 'https://b.example' } } } }, { id: 'b', expression: 'cf.waf.score lt 3', action: 'redirect' }] as Rule[]), ...phaseLines('http_request_firewall_custom', [{ id: 'c', description: 'No bots', expression: 'cf.client.bot', action: 'block' }] as Rule[]), ...routeLines([{ id: 'r', pattern: 'a/*', script: 'w' }])];
  it('says what each one does', () => {
    expect(lines[0]).toMatchObject({ kind: 'Redirects', to: ['rules', 'redirects'], name: 'Old shop', when: 'Hostname is “a”', does: '301 to https://b.example', on: false, place: 1 });
    expect(lines[1]).toMatchObject({ name: 'Unnamed rule', when: 'cf.waf.score lt 3', code: true });
    expect(phaseLines('unknown_phase', [{ id: 'x' }] as Rule[])).toEqual([]);
  });
  it('searches in everything', () => {
    expect(matching(lines, 'shop b.example', '').map((l) => l.name)).toEqual(['Old shop']);
    expect(matching(lines, '', 'Worker routes')).toHaveLength(1);
    expect(kindsOf(lines)).toEqual([['Redirects', 2], ['Custom rules', 1], ['Worker routes', 1]]);
    expect(countsByPart(lines, 'rules')).toEqual({ redirects: 2, routes: 1 });
  });
});

describe('DNS records', () => {
  const zone = 'example.com', rec = (id: string, type: string, name: string, content: string, more: Partial<DnsRecord> = {}): DnsRecord => ({ id, type, name, content, ttl: 1, proxied: false, proxiable: true, ...more });
  const a = rec('1', 'A', 'www.example.com', '203.0.113.1', { proxied: true, comment: 'Web', tags: ['owner:web'], settings: { ipv4_only: true } });
  const to = (record: DnsRecord, type: string, change: Partial<RecordForm>) => ({ ...keepForm(emptyForm(type), fromRecord(record, zone)), ...change });
  it('replaces a record at once only where Cloudflare cannot keep both', () => {
    const cname = typeChange(a, to(a, 'CNAME', { content: 'b.example.net' }), zone, [a]);
    expect(cname).toMatchObject({ atOnce: true, clash: [], post: { type: 'CNAME', name: 'www.example.com', content: 'b.example.net', proxied: true, comment: 'Web', tags: ['owner:web'], settings: { ipv4_only: true } } });
    expect(typeChange(a, to(a, 'AAAA', { content: '2001:db8::1' }), zone, [a]).atOnce).toBe(false);
    expect(typeChange(a, to(a, 'TXT', { content: 'x' }), zone, [a])).toMatchObject({ atOnce: false });
    // The new record has another name, so both can be there.
    expect(typeChange(a, to(a, 'CNAME', { name: 'shop', content: 'b.example.net' }), zone, [a]).atOnce).toBe(false);
    expect(typeChange(a, to(a, 'TXT', { content: 'x' }), zone, [a]).post).not.toHaveProperty('settings');
  });
  it('does not send visitors through Cloudflare, or past it, because of another type', () => {
    const bare = rec('5', 'A', 'ssh.example.com', '203.0.113.5', { ttl: 300 });
    expect(typeChange(bare, to(bare, 'CNAME', { content: 'b.example.net' }), zone, [bare]).post).toMatchObject({ proxied: false, ttl: 300 });
    expect(typeChange(a, to(a, 'CNAME', { content: 'b.example.net' }), zone, [a]).post).toMatchObject({ proxied: true });
  });
  it('names records that would be in the way', () => {
    const second = rec('2', 'A', 'www.example.com', '203.0.113.2'), text = rec('3', 'TXT', 'www.example.com', 'x');
    expect(typeChange(a, to(a, 'CNAME', { content: 'b.example.net' }), zone, [a, second, text]).clash).toEqual([second]);
    expect(typeChange(text, to(text, 'A', { content: '203.0.113.9' }), zone, [a, second, text]).clash).toEqual([]);
  });
  it('sends tags and flattening only if they were changed', () => {
    const form = { ...fromRecord(a, zone), tags: a.tags!, flatten: false };
    expect(changeOf(a, form, zone)).toBeNull();
    expect(changeOf(a, { ...form, tags: [] }, zone)).toEqual({ tags: [] });
    expect(changeOf(a, { ...form, tags: ['x:'] }, zone)).toEqual({ tags: ['x:'] });
    const c = rec('4', 'CNAME', 'c.example.com', 'd.example.net', { settings: { flatten_cname: true, ipv6_only: false } }), flat = { ...fromRecord(c, zone), flatten: true };
    expect(changeOf(c, flat, zone)).toBeNull();
    expect(changeOf(c, { ...flat, flatten: false }, zone)).toEqual({ settings: { flatten_cname: false, ipv6_only: false } });
    expect(changeOf(c, fromRecord(c, zone), zone)).toBeNull();
    expect(toBody({ ...emptyForm('CNAME'), name: 'x', content: 'y.example.net', proxied: false, flatten: true, tags: [] }, zone)).toEqual({ type: 'CNAME', name: 'x.example.com', content: 'y.example.net', ttl: 1, comment: '', proxied: false, settings: { flatten_cname: true } });
  });
  it('reads tags as people write them', () => {
    expect(readTags('owner:web\n shop\n\nshop\r\na : b:c')).toEqual(['owner:web', 'shop:', 'a:b:c']);
    // What the dashboard or Terraform wrote stays as it is when another tag is added.
    expect(readTags(['note:a, b', 'team:web'].map(showTag).join('\n') + '\nnew')).toEqual(['note:a, b', 'team:web', 'new:']);
    expect(tagsProblem(['owner:web'])).toBeNull();
    expect(['a b:', 'cf-x:', `${'n'.repeat(33)}:`, `a:${'v'.repeat(101)}`].map((t) => tagsProblem([t]))).not.toContain(null);
    expect(tagsProblem(Array.from({ length: 21 }, (_, i) => `t${i}:`))).toMatch(/20/);
  });
  it('finds records that nobody gets', () => {
    const ns = rec('n', 'NS', 'lab.example.com', 'ns1.lab.example.com'), lost = rec('l', 'A', 'www.lab.example.com', '203.0.113.4', { meta: { shadowed_by: ['n'] } }), glue = rec('g', 'A', 'ns1.lab.example.com', '203.0.113.5', { meta: { shadowed_by: ['n'], is_glue: true } });
    expect([ns, lost, glue].map(isHidden)).toEqual([false, true, false]);
    expect(hiddenBy(lost, [ns, lost])).toBe('lab.example.com');
    const note = (type: string, name: string, content = '') => shadowNote({ ...emptyForm(type), name, content }, zone, [ns, lost, glue, a]);
    expect(note('A', 'new.lab')).toMatch(/hand lab.example.com to other nameservers/);
    expect([note('A', 'ns1.lab'), note('A', 'label'), note('A', '@'), note('NS', 'lab', 'ns1.lab.example.com')]).toEqual([null, null, null, expect.stringMatching(/Your record A www.lab is/)]);
    expect(note('NS', 'www', 'ns.example.org')).toMatch(/Your record A www is then no longer used/);
  });
  it('sorts by any column, and goes back to the order of Cloudflare', () => {
    const list = [rec('1', 'A', 'b.example.com', '203.0.113.10'), rec('2', 'TXT', 'example.com', 'x', { ttl: 60 }), rec('3', 'A', 'a.example.com', '203.0.113.9', { proxied: true })], ids = (s: Parameters<typeof sorted>[1]) => sorted(list, s).map((r) => r.id).join('');
    expect(ids({ key: 'name', down: false })).toBe('231');
    expect(ids({ key: 'content', down: false })).toBe('312');
    expect(ids({ key: 'proxied', down: false })).toBe('312');
    expect(ids(null)).toBe('123');
    let sort = nextSort(null, 'name');
    expect(sort).toEqual({ key: 'name', down: false });
    sort = nextSort(sort, 'name');
    expect(nextSort(sort, 'name')).toBeNull();
    expect(nextSort(sort, 'type')).toEqual({ key: 'type', down: false });
  });
  it('sees whether a record was changed elsewhere', () => {
    expect(sameRecord(a, { ...a, modified_on: 'x', settings: { ipv4_only: true, flatten_cname: false } })).toBe(true);
    for (const change of [{ content: 'x' }, { proxied: false }, { tags: [] }, { comment: null }, { ttl: 60 }]) expect(sameRecord(a, { ...a, ...change })).toBe(false);
  });
});

describe('DNS analytics', () => {
  it('collects names that do not exist', () => expect(missingNames([{ count: 3, dimensions: { name: 'a', type: 'A' } }, { count: 9, dimensions: { name: 'b', type: 'A' } }, { count: 8, dimensions: { name: 'a', type: 'AAAA' } }])).toEqual([{ name: 'a', types: ['A', 'AAAA'], count: 11 }, { name: 'b', types: ['A'], count: 9 }]));
  it('writes small and large figures', () => {
    expect([412.4, 1840, 25_400].map(micros)).toEqual(['412 µs', '1.8 ms', '25 ms']);
    expect([[86_400, 86_400], [40, 3600], [500_000, 3600]].map(([n, s]) => perSecond(n, s))).toEqual(['1 per second', '0.011 per second', '139 per second']);
  });
  it('gives what is missing to the others', () => {
    expect(withRest([{ name: 'a', values: [5, 5] }], [10, 10])).toEqual([{ name: 'a', values: [5, 5] }, { name: 'All others', values: [5, 5] }]);
    expect(withRest([{ name: 'a', values: [10, 10] }], [10, 10])).toHaveLength(1);
    const four = ['a', 'b', 'c', 'All others'].map((name) => ({ name, values: [1] }));
    expect(withRest(four, [10]).at(-1)).toEqual({ name: 'All others', values: [7] });
  });
  it('names a value that a click has set', () => expect(dnsFields([{ field: 'type', op: 'is', value: 'LOC' }]).find((f) => f.id === 'type')!.options).toContainEqual(['LOC', 'LOC']));
});

describe('received mail', () => {
  it.each([['delivered', 'forward', 'forwarded'], ['delivered', 'worker', 'worker'], ['dropped', 'drop', 'dropped'], ['delivered', 'drop', 'dropped'], ['rejected', '', 'refused'], ['deliveryFailed', 'forward', 'failed'], ['delivery_failed', 'forward', 'failed'], ['error', 'worker', 'failed'], ['forwarded', '', 'forwarded'], ['handled', '', 'worker'], ['newState', '', 'other']])('%s after %s is %s', (status, action, outcome) => expect(outcomeOf({ status, action })).toBe(outcome));
  it('shows a state that it does not know', () => expect(outcomeName({ status: 'someNewState', action: '' })).toBe('Some new state'));
  it('counts each mail once, whatever Cloudflare marks', () => {
    const g = (type: string, last: number) => ({ count: 1, dimensions: { type, last } });
    expect(received([g('incoming', 0), g('incoming', 1), g('forward', 1), g('reply', 1)])).toEqual([g('incoming', 1)]);
    expect(received([g('incoming', 0), g('forward', 0)])).toEqual([g('incoming', 0)]);
    expect(received([g('', 0), g('newEmail', 0)])).toEqual([g('', 0)]);
  });
  const mail = (n: number, more: Partial<RoutedMail> = {}) => ({ datetime: `2026-12-26T10:00:${String(n).padStart(2, '0')}Z`, sessionId: `s${n}`, messageId: `m${n}`, to: 'a', status: 'delivered', eventType: 'incoming', ...more }) as RoutedMail;
  it('puts the tries of one mail together', () => {
    const [first, ...rest] = groupReceived([mail(1, { sessionId: 'x', status: 'deliveryFailed' }), mail(9, { sessionId: 'x' }), mail(5)]);
    expect([first.mail.status, first.tries.length, rest.length]).toEqual(['delivered', 2, 1]);
  });
  it('asks for older mails without showing one twice', () => {
    const page = Array.from({ length: 100 }, (_, i) => mail(59 - (i % 59), { sessionId: `s${i}` }));
    expect(olderThan(page)).toBe(page[99].datetime);
    expect(olderThan(page.slice(1))).toBeUndefined();
    expect(joinPages([page, [page[99], mail(0)]])).toHaveLength(101);
  });
  it('finds the rule behind an ID in both spellings', () => {
    const rules = [{ id: 'a7e6fb77503c41d8a7f3113c6918f10c', matchers: [{ type: 'literal', value: 'hello@example.com' }] }, { tag: 'b', matchers: [{ type: 'all' }] }];
    expect(['a7e6fb77-503c-41d8-a7f3-113c6918f10c', 'B', '', 'zz'].map((id) => ruleName(id, rules))).toEqual(['hello@example.com', 'All other addresses', 'No rule fitted', 'A rule that is deleted']);
  });
});

describe('security insights', () => {
  const insight = (more: Partial<Insight> = {}): Insight => ({ id: 'i', ...more });
  it('archives with a reason, and takes it back', () => {
    expect(archiveSteps(insight(), { reason: 'accept_risk', note: ' ok ' })).toEqual([{ method: 'PATCH', path: 'classification', body: { classification: 'accept_risk', rationale: 'ok' } }, { method: 'PUT', path: 'dismiss', body: { dismiss: true } }]);
    expect(archiveSteps(insight(), { reason: 'false_positive', note: '' })[0].body).toEqual({ classification: 'false_positive' });
    expect(archiveSteps(insight({ user_classification: 'other' }), null)).toEqual([{ method: 'PATCH', path: 'classification', body: { classification: null } }, { method: 'PUT', path: 'dismiss', body: { dismiss: false } }]);
    // One reason cannot follow another one directly.
    expect(archiveSteps(insight({ user_classification: 'other' }), { reason: 'accept_risk', note: 'x' }).map((s) => s.body)).toEqual([{ classification: null }, { classification: 'accept_risk', rationale: 'x' }, { dismiss: true }]);
    expect(archiveSteps(insight(), null)).toHaveLength(1);
    // A note goes along with its reason, also if that one was chosen before.
    expect(archiveSteps(insight({ user_classification: 'accept_risk' }), { reason: 'accept_risk', note: 'why' }).map((s) => s.body)).toEqual([{ classification: null }, { classification: 'accept_risk', rationale: 'why' }, { dismiss: true }]);
    expect(archiveSteps(insight({ user_classification: 'false_positive' }), { reason: 'false_positive', note: ' ' }).map((s) => s.body)).toEqual([{ dismiss: true }]);
  });
  it('opens only addresses of Cloudflare', () => {
    expect(fixLink('/abc/dns')).toBe('https://dash.cloudflare.com/abc/dns');
    expect(fixLink('https://dash.cloudflare.com/x')).toBe('https://dash.cloudflare.com/x');
    expect([undefined, '', 'https://evil.example/cloudflare.com', 'https://notcloudflare.com', 'javascript:alert(1)', 'http://dash.cloudflare.com'].map(fixLink)).toEqual(Array(6).fill(undefined));
  });
  it('names problems and counts them', () => {
    expect([problemName('dnssec_not_enabled'), problemName('unproxied_a_record'), problemName()]).toEqual(['DNSSEC not enabled', 'Unproxied A record', 'Problem']);
    expect(countsOf([{ value: 'Critical', count: 2 }, { value: 'low', count: 1 }])).toEqual({ critical: 2, moderate: 0, low: 1 });
  });
});

describe('own pages for blocks and errors', () => {
  it('takes only addresses that Cloudflare can open', () => {
    expect(addressProblem(' https://example.com/500.html ')).toBeNull();
    expect(['', 'example.com/x', 'ftp://example.com', 'http://localhost/x', 'http://192.168.0.2/x', 'http://intranet/x'].map(addressProblem)).not.toContain(null);
  });
  it('gives a page to start with that has everything', () => expect(starter({ id: '500_errors', required_tokens: ['::CLOUDFLARE_ERROR_500S_BOX::'] })).toMatch(/<head>[\s\S]*<\/head>[\s\S]*::CLOUDFLARE_ERROR_500S_BOX::/));
});
