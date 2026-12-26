import { describe, expect, it } from 'vitest';
import { actionOf, conditionProblem, countsForAll, hiddenBy, inOrder, isAddress, isOver, KIND_IDS, lastNumber, moved, notesOf, numberBefore, OFFERED, opsOf, orderBody, placeFor, policyBody, read, sayPart, sayPolicy, saySchedule, scheduleOf, selectorOf, SELECTORS, settingsBody, settingsOf, settingsProblem, timesProblem, write, type Condition, type Kind, type Names, type Op, type Policy, type Settings } from '../../src/renderer/src/lib/zt-policy';
import { SEEDS } from '../mock/seeds.mjs';

const LIST = '01302951-49f9-47c9-a400-0297e60b6a10';
const names: Names = { security: [['80', 'Command and control'], ['117', 'Malware'], ['131', 'Phishing'], ['151', 'Spam'], ['153', 'Spyware']], content: [['99', 'Gambling'], ['149', 'Social networks']], apps: [['505', 'Dropbox']], lists: [[LIST, 'Blocked sites']], checks: [['c1', 'Disk is encrypted']], locations: [['l1', 'Head office']] };
const policy = (extra: Partial<Policy> = {}): Policy => ({ id: 'a', name: 'A', action: 'block', filters: ['dns'], enabled: true, traffic: '', identity: '', device_posture: '', precedence: 1000, rule_settings: {}, ...extra });
const one = (field: string, op: Op, ...values: string[]): Condition => ({ field, op, values });

describe('conditions', () => {
  it.each([
    ['any(domains[*] == "example.com")', one('domain', 'is', 'example.com')], ['any(dns.domains[*] in {"a.example" "b.example"})', one('domain', 'is', 'a.example', 'b.example')], [`any(dns.domains[*] in $${LIST})`, one('domain', 'list', LIST)],
    ['dns.fqdn == "example.com"', one('host', 'is', 'example.com')], ['http.request.host in $abc', one('host', 'list', 'abc')], ['host matches ".*\\\\.example\\\\.com"', one('host', 'like', '.*\\.example\\.com')], ['not(host in {"a.example"})', one('host', 'not', 'a.example')], ['host != "a.example"', one('host', 'not', 'a.example')],
    ['any(dns.security_category[*] in {68 178 80})', one('security', 'is', '68', '178', '80')], ['any(app.ids[*] in {505})', one('app', 'is', '505')], ['net.dst.port in {80 443 8000..9000}', one('port', 'is', '80', '443', '8000..9000')], ['net.dst.port >= 1024', one('port', 'over', '1024')],
    ['ip.dst in {198.51.100.0/24 2001:db8::/32}', one('ip-to', 'is', '198.51.100.0/24', '2001:db8::/32')], ['any(http.conn.dst_ip[*] in {10.0.0.0/8})', one('ip-to', 'is', '10.0.0.0/8')], ['net.dst.ip == 10.0.0.1', one('ip-to', 'is', '10.0.0.1')], ['net.protocol.detection == "ssh"', one('detected', 'is', 'ssh')], ['net.detected_protocol == "ssh"', one('detected', 'is', 'ssh')],
    ['any(identity.groups[*].name in {"Finance team"})', one('group', 'is', 'Finance team')], ['any(identity.groups.name[*] in {"finance"})', one('group', 'is', 'finance')], ['device.tags["device-type"] == "kiosk"', one('tag', 'is', 'device-type=kiosk')], ['any(device_posture.checks.passed[*] in {"c1"})', one('passed', 'is', 'c1')],
    ['ws.upgrade', one('websocket', 'yes')], ['not ws.upgrade', one('websocket', 'no')], ['not(access.private_app)', one('private', 'no')],
  ])('are understood: %s', (text, condition) => expect(read(text)).toEqual([[condition]]));
  it('are understood together', () => {
    expect(read('net.dst.port == 22 and net.dst.ip in {10.0.8.0/24}')).toEqual([[one('port', 'is', '22'), one('ip-to', 'is', '10.0.8.0/24')]]);
    expect(read('(host == "a.example" and http.request.method == "POST") or host == "b.example"')).toEqual([[one('host', 'is', 'a.example'), one('method', 'is', 'POST')], [one('host', 'is', 'b.example')]]);
    expect(read('host == "a.example" && host == "b.example" || host == "c.example"')).toHaveLength(2);
    expect(read('')).toEqual([]);
  });
  it('that cannot be shown one by one are left alone', () => {
    for (const text of ['host == "a" and (host == "b" or host == "c")', 'not(host == "a" or host == "b")', 'unknown.field == 1', 'host == "a', 'lower(host) == "a"', 'any(host == "a")', 'host[*] == "a"', 'domains == "a"', 'host in $x and', 'expand("p1") and net.dst.port == 443', 'any(domains[*] != "a")', 'net.src.port == 22', 'host == "a" host', 'not(net.dst.port >= 4)', ')', 'any(', 'device.tags["a"]']) expect(read(text), text).toBeNull();
  });
  it('survive being written and read again, with every selector and every way to compare', () => {
    for (const s of SELECTORS) for (const op of opsOf(s)) {
      const values = s.flag ? [] : s.id === 'tag' ? ['a b="c\\d'] : op.endsWith('list') ? [LIST] : op.endsWith('like') ? ['^a\\.(b|"c")$'] : s.raw === 'ip' ? ['10.0.0.0/8', '2001:db8::1'] : s.raw ? (op === 'over' || op === 'under' ? ['7'] : ['7', '8']) : ['one "two"', 'three\\'];
      const c: Condition = { field: s.id, op, values }, groups = [[c, one('ip-from', 'is', '192.0.2.1')], [c]];
      expect(read(write(groups)), write(groups)).toEqual(groups);
      expect(read(write([[{ ...c, values: values.slice(0, 1) }]]))).toEqual([[{ ...c, values: values.slice(0, 1) }]]);
    }
  });
  it('are written with the names that Cloudflare recommends', () => {
    expect(write([[one('domain', 'is', 'example.com'), one('security', 'not', '80', '117')]])).toBe('any(domains[*] == "example.com") and not(any(security_categories[*] in {80 117}))');
    expect(write([[one('ip-from', 'is', '10.0.0.0/8')], [one('email', '!list', LIST)]])).toBe(`ip.src in {10.0.0.0/8} or not(identity.email in $${LIST})`);
  });
  it('are checked before they are sent', () => {
    expect(conditionProblem(one('domain', 'is'))).toContain('has no value yet');
    expect(conditionProblem(one('domain', 'is', 'https://example.com/a'))).toContain('Write only the name');
    expect(conditionProblem(one('domain', 'is', '*.example.com'))).toContain('Leave out the star');
    expect(conditionProblem(one('host', 'is', 'b\u00fccher.example'))).toContain('into a list');
    expect(conditionProblem(one('ip-to', 'is', '10.0.0.300'))).toContain('not an IP address');
    expect(conditionProblem(one('port', 'is', '70000'))).toContain('not a port');
    expect(conditionProblem(one('email', 'is', 'ana'))).toContain('not an email address');
    expect(conditionProblem(one('tag', 'is', 'kiosk'))).toContain('name=value');
    for (const fine of [one('domain', 'is', 'com', 'a-b.example.com', '_dmarc.example.com'), one('ip-to', 'is', '10.0.0.0/8', '::1', '2001:db8::/32'), one('port', 'is', '1', '65535'), one('websocket', 'yes'), one('email', 'like', '.*@example.com')]) expect(conditionProblem(fine)).toBeNull();
    expect(['1.2.3.4', '1.2.3.4/0', '::', 'fe80::/10'].every(isAddress)).toBe(true);
    expect(['1.2.3', '1.2.3.4/33', 'abc', '1.2.3.4.5', ''].some(isAddress)).toBe(false);
  });
});

describe('policies in words', () => {
  it.each([
    [{}, 'Blocks all DNS lookups.'],
    [{ traffic: 'any(dns.security_category[*] in {80 117 131 151 153})' }, 'Blocks DNS lookups if the danger is Command and control, Malware, Phishing or 2 more.'],
    [{ filters: ['http'], action: 'allow', traffic: 'any(app.ids[*] in {505})', identity: 'any(identity.groups.name[*] in {"finance"})', device_posture: 'any(device_posture.checks.passed[*] in {"c1"})' }, 'Allows web requests if the app is Dropbox, and the person is in the group finance, and the device passed the check Disk is encrypted.'],
    [{ traffic: `any(domains[*] in $${LIST.replaceAll('-', '')}) or host == "a.example"` }, 'Blocks DNS lookups if either the domain is in the list Blocked sites, or the hostname is a.example.'],
    [{ filters: ['l4'], action: 'l4_override', traffic: 'net.dst.port == 22', rule_settings: { l4override: { ip: '10.0.0.5', port: 2222 } } }, 'Sends to another server: network connections if the port is 22. The connection goes to 10.0.0.5, port 2222.'],
    [{ action: 'override', traffic: 'not(host == "a.example")', rule_settings: { override_ips: ['10.0.0.53'] } }, 'Gives another answer to DNS lookups if the hostname is not a.example. The answer is 10.0.0.53.'],
    [{ traffic: 'expand("p1")' }, 'Blocks DNS lookups if a condition fits that was written by hand.'],
    [{ traffic: 'dns.location in {"l1"}', schedule: { mon: '08:00-12:30,13:30-17:00', tue: '08:00-12:30,13:30-17:00', wed: '08:00-12:30,13:30-17:00', thu: '08:00-12:30,13:30-17:00', fri: '08:00-12:30,13:30-17:00', time_zone: 'Asia/Colombo' } }, 'Blocks DNS lookups if it comes from Head office, on workdays from 08:00 to 12:30 and 13:30 to 17:00 (Asia/Colombo).'],
  ] as [Partial<Policy>, string][])('%#', (extra, text) => expect(sayPolicy(policy(extra), names)).toBe(text));
  it('name countries, and leave what they do not know as it is', () => {
    expect(sayPart('ip.src.country in {"LK" "DE"}', {})).toBe('it comes from Sri Lanka or Germany');
    expect(sayPart('any(app.ids[*] in {7})', {})).toBe('the app is app 7');
    expect(sayPart('host matches "ads"', {})).toBe('the hostname matches ads');
    expect(sayPart('not(any(domains[*] in $gone))', { lists: [] })).toBe('the domain is not in the list a list that is gone or not known');
  });
  it('have words for every action and all made-up policies', () => {
    for (const kind of KIND_IDS) for (const action of OFFERED[kind]) expect(actionOf(action).label).not.toBe(action);
    const said = (SEEDS['gateway/rules'] as Policy[]).map((p) => sayPolicy(p, names));
    expect(said.join('\n')).not.toContain('undefined');
    expect(said.filter((t) => t.includes('by hand'))).toEqual(['Allows web requests if the person is in the group finance, and a condition fits that was written by hand.']);
  });
  it('say on which days they count', () => {
    expect(saySchedule({ sat: '00:00-24:00', sun: '00:00-24:00' })).toBe('on weekends');
    expect(saySchedule({ mon: '08:00-09:00', tue: '10:00-11:00', wed: '' })).toBe('on Monday and Tuesday at different times');
    expect([saySchedule(null), saySchedule({ time_zone: 'Asia/Colombo' })]).toEqual(['', '']);
    expect(scheduleOf({ mon: '08:00-09:00', fri: null, time_zone: 'x' })).toEqual({ mon: '08:00-09:00' });
  });
  it('have times that follow each other', () => {
    expect([timesProblem('08:00-12:30,13:30-17:00'), timesProblem('00:00-24:00')]).toEqual([null, null]);
    for (const wrong of ['8-17', '17:00-08:00', '08:00-12:00,11:00-13:00', '08:00-24:30', '', '01:00-02:00,'.repeat(7)]) expect(timesProblem(wrong), wrong).not.toBeNull();
  });
});

describe('what is worth a word', () => {
  const bad = (extra: Partial<Policy>, around = {}) => notesOf(policy(extra), around).filter((n) => n.level === 'bad').map((n) => n.text);
  it('a policy that blocks everything', () => {
    expect(bad({})[0]).toContain('blocks all DNS lookups of every device');
    expect(bad({ traffic: 'any(domains[*] matches ".*")' })).toHaveLength(1);
    expect(bad({ filters: ['l4'], traffic: 'net.dst.port in {443} and net.protocol == "tcp"' })[0]).toContain('every website');
    for (const fine of [{ action: 'allow' }, { traffic: 'host == "a.example"' }, { identity: 'identity.email == "a@example.com"' }, { filters: ['l4'], traffic: 'net.dst.port == 443', identity: 'identity.email == "a@example.com"' }, { filters: ['l4'], traffic: 'net.dst.port == 22' }] as Partial<Policy>[]) expect(bad(fine)).toEqual([]);
    expect([countsForAll(policy()), countsForAll(policy({ identity: 'identity.email == "a@example.com"' }))]).toEqual([true, false]);
  });
  it('a policy that blocks everything in other words', () => {
    for (const traffic of ['net.dst.ip in {0.0.0.0/0}', 'net.dst.ip in {10.0.0.0/8 ::/0}', 'net.src.ip in {0.0.0.0/0}', 'net.dst.port >= 1', 'net.dst.port >= 0', 'net.dst.port <= 65535', 'net.dst.port in {1..65535}', ...['.', '', '^', '.*', '.+', '^.*$', '.$'].map((p) => `host matches "${p}"`)]) expect(bad({ filters: ['l4'], traffic }), traffic).toHaveLength(1);
    for (const traffic of ['net.dst.ip in {10.0.0.0/8}', 'not(net.dst.ip in {0.0.0.0/0})', 'net.dst.port >= 1024', 'net.dst.port in {1..1024}', 'host matches "^$"', 'host matches "^.$"', 'host matches "ads"', 'net.dst.ip in {0.0.0.0/0} and net.dst.port == 22']) expect(bad({ filters: ['l4'], traffic }), traffic).toEqual([]);
    // Without the other version of IP, something is left for the policies below.
    expect([countsForAll(policy({ traffic: 'net.dst.ip in {0.0.0.0/0}' })), countsForAll(policy({ traffic: 'net.dst.ip in {0.0.0.0/0 ::/0}' }))]).toEqual([false, true]);
  });
  it('a policy that does nothing until something else is turned on', () => {
    const texts = (extra: Partial<Policy>, around: object) => notesOf(policy({ traffic: 'host == "a.example"', ...extra }), around).map((n) => n.text).join(' ');
    expect(texts({ filters: ['http'] }, { inspects: false, proxies: false })).toMatch(/does not inspect HTTPS.*only send DNS lookups/);
    expect(texts({ filters: ['http'] }, { inspects: true, proxies: true })).toBe('');
    expect(texts({ filters: ['http'] }, {})).toBe('');
    expect(texts({ filters: ['http'], action: 'off' }, { inspects: false })).toContain('Gateway sees nothing of this traffic');
    expect(texts({ filters: ['dns'], identity: 'identity.email == "a@example.com"' }, {})).toContain('with the Cloudflare client');
  });
});

describe('the order', () => {
  const rows = [policy({ id: 'c', precedence: 3000 }), policy({ id: 'a', precedence: 1000, action: 'allow' }), policy({ id: 'web', filters: ['http'], precedence: 2000 }), policy({ id: 'b', precedence: 2500, traffic: 'host == "x.example"' })];
  const ids = (list: Policy[]) => list.map((p) => p.id);
  it('counts for each kind of traffic by itself', () => { expect(ids(inOrder(rows, 'dns'))).toEqual(['a', 'b', 'c']); expect(ids(inOrder(rows, 'egress'))).toEqual([]); });
  it('sends only the numbers that change, and shares out those that are there', () => {
    expect(orderBody(rows, ['a', 'c', 'b'])).toEqual([{ id: 'c', precedence: 2500 }, { id: 'b', precedence: 3000 }]);
    expect(orderBody(rows, ['c', 'a', 'b'])).toEqual([{ id: 'c', precedence: 1000 }, { id: 'a', precedence: 2500 }, { id: 'b', precedence: 3000 }]);
    expect(orderBody(rows, ['a', 'b', 'c'])).toEqual([]);
  });
  it('leaves policies of the organization at the top, and never sends them', () => {
    const shared = [...rows, policy({ id: 's', precedence: 9000, read_only: true })];
    expect(ids(inOrder(shared, 'dns'))).toEqual(['s', 'a', 'b', 'c']);
    expect(orderBody(shared, ['s', 'b', 'a', 'c'])).toEqual([{ id: 'b', precedence: 1000 }, { id: 'a', precedence: 2500 }]);
  });
  it('gives different numbers to policies that have the same one', () => expect(orderBody([policy({ id: 'x', precedence: 5 }), policy({ id: 'y', precedence: 5 })], ['y', 'x'])).toEqual([{ id: 'x', precedence: 6 }]));
  it('moves to any place', () => { expect(moved(['a', 'b', 'c'], 0, 2)).toEqual(['b', 'c', 'a']); expect(moved(['a', 'b', 'c'], 2, 0)).toEqual(['c', 'a', 'b']); });
  it('finds the policy that decides before', () => {
    const list = inOrder(rows, 'dns');
    expect(hiddenBy(list, list[1])?.id).toBe('a');
    expect(hiddenBy(list, list[0])).toBeUndefined();
    expect(hiddenBy([{ ...list[0], enabled: false }, list[1]], list[1])).toBeUndefined();
    const web = [policy({ id: 'off', filters: ['http'], action: 'off' }), policy({ id: 'block', filters: ['http'], traffic: 'host == "x.example"' })];
    expect(hiddenBy(web, web[1])).toBeUndefined();
  });
  it('knows that a blocked lookup has no answer, so that no policy for answers is reached, wherever it stands', () => {
    const block = policy({ id: 'block', action: 'block', precedence: 2000 }), answer = policy({ id: 'answer', action: 'allow', traffic: 'dns.dst.geo.country == "DE"', precedence: 1000 }), list = inOrder([block, answer], 'dns');
    expect([hiddenBy(list, answer)?.id, hiddenBy(list, block)]).toEqual(['block', undefined]);
    // An allowed lookup does get its answer.
    expect(hiddenBy([{ ...block, action: 'allow' }, answer], answer)).toBeUndefined();
    expect(placeFor([block], answer).notes.map((n) => n.text)).toEqual([`This policy is never reached, because ${block.name} decides about everything before.`]);
  });
  it('puts new ones behind all others', () => expect([lastNumber(rows), lastNumber([])]).toEqual([4000, 1000]));

  const allow = (host: string, extra: Partial<Policy> = {}) => policy({ id: '', action: 'allow', traffic: `host == "${host}"`, ...extra });
  /** What Cloudflare has afterwards, in its order. Two policies with one number are refused. */
  const after = (all: Policy[], p: Policy, decided?: string) => {
    const { precedence, away } = placeFor(all, p, decided), next = [...all.map((x) => ({ ...x, precedence: away.find((a) => a.id === x.id)?.precedence ?? x.precedence })), { ...p, id: 'new', precedence }];
    expect(new Set(next.map((x) => x.precedence)).size).toBe(next.length);
    return ids(inOrder(next, 'dns'));
  };
  it('puts one that begins in the log before the policy that decided there', () => {
    expect(after(rows, allow('y.example'), 'b')).toEqual(['a', 'new', 'b', 'c']);
    expect(after(rows, allow('y.example'), 'a')).toEqual(['new', 'a', 'b', 'c']);
    expect(after(rows, allow('y.example'))).toEqual(['a', 'b', 'c', 'new']);
    expect(placeFor(rows, allow('y.example'), 'b')).toMatchObject({ away: [], text: 'It goes directly before A, which decided about this.' });
    // The number in the middle belongs to a policy for the web.
    expect(numberBefore([policy({ id: 'x', precedence: 1000 }), policy({ id: 'web', filters: ['http'], precedence: 1500 }), policy({ id: 'y', precedence: 2000 })], policy({ id: 'n' })).precedence).not.toBe(1500);
  });
  it('makes room where no number is free, and leaves the order as it is', () => {
    const close = [policy({ id: 'a', precedence: 1 }), policy({ id: 'web', filters: ['http'], precedence: 2 }), policy({ id: 'b', precedence: 3 }), policy({ id: 'c', precedence: 4 })];
    expect(after(close, allow('y.example'), 'a')).toEqual(['new', 'a', 'b', 'c']);
    expect(after(close, allow('y.example'), 'b')).toEqual(['a', 'new', 'b', 'c']);
    expect(after(close, allow('y.example'), 'c')).toEqual(['a', 'b', 'new', 'c']);
    expect(placeFor(close, allow('y.example'), 'b').away.map((x) => x.id)).toEqual(['b', 'c']);
  });
  it('says when the new one cannot change what was decided', () => {
    const said = (all: Policy[], p: Policy, decided?: string) => placeFor(all, p, decided).notes.map((n) => n.text).join(' '), web = (id: string, extra: Partial<Policy>) => policy({ id, name: id, filters: ['http'], traffic: 'host == "x.example"', ...extra });
    expect(said(rows, allow('y.example'), 'a')).toBe('');
    expect(said(rows, allow('y.example'), 'b')).toBe('This policy is never reached, because A decides about everything before.');
    expect(said(rows, allow('y.example'), 'gone')).toContain('is gone');
    expect(said([policy({ id: 's', name: 'Shared', read_only: true, traffic: 'host == "x.example"' })], allow('x.example'), 's')).toMatch(/^Shared decided about this. It comes from your organization/);
    expect(said([web('Bank', { action: 'off' })], web('', { action: 'block' }), 'Bank')).toMatch(/keeps Gateway from looking/);
    expect(said([web('Bank', { action: 'off' })], web('', { action: 'off' }), 'Bank')).toBe('');
    expect(said([policy({ id: 'q', name: 'Q', traffic: 'host == "x.example"' })], allow('', { traffic: 'any(dns.dst.geo.country[*] == "DE")' }), 'q')).toContain('looks at the question and this policy at the answer');
    // Also without the log: behind one that decides about everything, nothing is reached.
    expect(said(rows, allow('y.example'))).toBe('This policy is never reached, because A decides about everything before.');
    // With another kind of traffic, what decided no longer matters.
    expect(placeFor(rows, allow('y.example', { filters: ['l4'] }), 'b')).toMatchObject({ precedence: 4000, notes: [], text: '' });
  });
});

describe('saving', () => {
  const full = policy({ action: 'block', description: 'd', version: 3, created_at: 'x', expiration: { expires_at: '2030-01-01T00:00:00Z', duration: 60, expired: false }, schedule: null, rule_settings: { block_page_enabled: true, block_reason: 'No', override_ips: null, l4override: null, ip_categories: true, add_headers: {}, later: 1 } });
  it('sends back everything, and nothing that Cloudflare does not take', () => {
    expect(policyBody(full, {})).toEqual({ action: 'block', description: 'd', device_posture: '', enabled: true, expiration: { expires_at: '2030-01-01T00:00:00Z', duration: 60 }, filters: ['dns'], identity: '', name: 'A', precedence: 1000, rule_settings: { block_page_enabled: true, block_reason: 'No', ip_categories: true, add_headers: {}, later: 1 }, traffic: '' });
    expect(policyBody(full, { expiration: null, name: 'B' })).toMatchObject({ name: 'B', enabled: true });
    expect(policyBody(full, { expiration: null, schedule: null })).toMatchObject({ expiration: null });
    expect(policyBody(full, { expiration: null, schedule: null })).not.toHaveProperty('schedule');
    expect(policyBody({ ...full, rule_settings: { notification_settings: { enabled: true, msg: null } } }, {}).rule_settings).toEqual({ notification_settings: { enabled: true } });
  });
  it('leaves out what belongs to another action', () => expect(policyBody(full, { action: 'allow' }).rule_settings).toEqual({ ip_categories: true, add_headers: {}, later: 1 }));
  it('changes only the settings that have a field', () => {
    const s = settingsOf(full);
    expect(s).toMatchObject({ page: true, reason: 'No', notify: false });
    expect(settingsBody('dns', 'block', { ...s, reason: ' Ask us ' }, { ip_categories: true, later: 1 })).toEqual({ ip_categories: true, later: 1, block_page_enabled: true, block_reason: 'Ask us' });
    expect(settingsBody('l4', 'block', { ...s, reason: '' }, {})).toEqual({});
    expect(settingsBody('dns', 'override', { ...s, answer: '10.0.0.1\n10.0.0.2' }, { override_host: 'old' })).toEqual({ override_ips: ['10.0.0.1', '10.0.0.2'] });
    expect(settingsBody('dns', 'override', { ...s, answer: 'a.example' }, { override_ips: ['1.1.1.1'] })).toEqual({ override_host: 'a.example' });
    expect(settingsBody('l4', 'l4_override', { ...s, ip: '10.0.0.1', port: '22' })).toEqual({ l4override: { ip: '10.0.0.1', port: 22 } });
    expect(settingsBody('http', 'redirect', { ...s, to: 'https://a.example', path: true }, { redirect: { target_uri: 'x', include_context: true } })).toEqual({ redirect: { target_uri: 'https://a.example', include_context: true, preserve_path_and_query: true } });
  });
  it('keeps what is known about a DNS server', () => {
    const old = { dns_resolvers: { ipv4: [{ ip: '10.0.0.53', port: 5353, vnet_id: 'v', route_through_private_network: true }], ipv6: [{ ip: '2001:db8::53', port: 54 }] } }, s = settingsOf({ rule_settings: old });
    expect(s.servers).toBe('10.0.0.53:5353\n[2001:db8::53]:54');
    expect(settingsBody('dns_resolver', 'resolve', s, old)).toEqual(old);
    expect(settingsBody('dns_resolver', 'resolve', { ...s, servers: '10.0.0.53\n1.1.1.1' }, old).dns_resolvers).toEqual({ ipv4: [{ ip: '10.0.0.53', vnet_id: 'v', route_through_private_network: true }, { ip: '1.1.1.1' }] });
  });
  it('keeps servers with the same address apart', () => {
    const both = { dns_resolvers: { ipv4: [{ ip: '10.0.0.53', vnet_id: 'a' }, { ip: '10.0.0.53', vnet_id: 'b' }] } }, ports = { dns_resolvers: { ipv4: [{ ip: '10.0.0.53', port: 5353, vnet_id: 'a' }, { ip: '10.0.0.53', port: 53 }] } }, s = settingsOf({ rule_settings: both }), t = settingsOf({ rule_settings: ports });
    expect(settingsBody('dns_resolver', 'resolve', s, both)).toEqual(both);
    expect(settingsBody('dns_resolver', 'resolve', t, ports)).toEqual(ports);
    expect(settingsBody('dns_resolver', 'resolve', { ...t, servers: '10.0.0.53\n10.0.0.53:5353' }, ports).dns_resolvers).toEqual({ ipv4: [{ ip: '10.0.0.53', port: 53 }, { ip: '10.0.0.53', port: 5353, vnet_id: 'a' }] });
    expect(settingsBody('dns_resolver', 'resolve', { ...s, servers: '1.1.1.1\n1.1.1.1' }, {}).dns_resolvers).toEqual({ ipv4: [{ ip: '1.1.1.1' }] });
  });
  it('checks what an action needs', () => {
    const s = settingsOf();
    for (const [kind, action, change] of [['dns', 'override', {}], ['dns', 'override', { answer: '10.0.0.1\na.example' }], ['l4', 'l4_override', { ip: '10.0.0.0/8' }], ['l4', 'l4_override', { ip: '10.0.0.1', port: '99999' }], ['http', 'redirect', { to: 'intranet' }], ['http', 'quarantine', {}], ['dns_resolver', 'resolve', { servers: 'dns.example' }], ['egress', 'egress', { exit: '192.0.2.1' }], ['dns', 'block', { notify: true, message: 'x'.repeat(101) }]] as const) expect(settingsProblem(kind, action, { ...s, ...change }), action).not.toBeNull();
    for (const [kind, action, change] of [['dns', 'block', {}], ['dns', 'override', { answer: 'a.example' }], ['l4', 'l4_override', { ip: '10.0.0.1' }], ['http', 'redirect', { to: 'https://a.example/x' }], ['http', 'quarantine', { files: ['exe'] as string[] }], ['dns_resolver', 'resolve', { servers: '10.0.0.53:5353' }], ['egress', 'egress', {}]] as [Kind, string, Partial<Settings>][]) expect(settingsProblem(kind, action, { ...s, ...change }), action).toBeNull();
  });
  it('knows a policy that has ended', () => expect([isOver(policy()), isOver(policy({ expiration: { expires_at: '2020-01-01T00:00:00Z' } })), isOver(policy({ expiration: { expires_at: '2999-01-01T00:00:00Z' } }))]).toEqual([false, true, false]));
});
it('gives every selector a name of its own', () => { expect(new Set(SELECTORS.map((s) => s.id)).size).toBe(SELECTORS.length); expect(selectorOf('domain').label).toBe('Domain'); });
