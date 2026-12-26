import { describe, expect, it, vi } from 'vitest';
import { deliveryOf, monthsOf, reportBody, reportProblem, resultOf, weakness, type Message } from '../../src/renderer/src/lib/email-security';
import { factsOf, saysChange } from '../../src/renderer/src/lib/insights';
import { bodyOf, cells, entryProblem, exampleOf, keyOf, KINDS, kindOf, losesQuery, manyQuestion, merge, notInFile, optionsOf, readMany, redirectProblem, writeMany, type Entry, type Kind } from '../../src/renderer/src/lib/list-entries';
import { meshName } from '../../src/renderer/src/lib/mesh';
import { optionsBody, readScan, USUAL } from '../../src/renderer/src/lib/scan';
import { actionProblem, checkedHosts, countOf, foreignHosts, formCode, hostsProblem, LANGUAGES, places, serverCode, widgetBody } from '../../src/renderer/src/lib/turnstile';
import { comparable, periods } from '../../src/renderer/src/lib/turnstile-figures';

vi.hoisted(() => vi.stubGlobal('window', {}));

describe('Turnstile widgets', () => {
  it('takes hostnames without anything around them', () => {
    expect(hostsProblem(['example.com', 'shop.example.com', 'localhost', '127.0.0.1', '2001:db8::1'])).toBeNull();
    for (const [host, text] of [['https://example.com', 'only the hostname'], ['example.com/login', 'only the hostname'], ['*.example.com', 'always included'], ['example.com:8080', 'port'], ['a b.com', 'only the hostname']]) expect(hostsProblem([host])).toContain(text);
    expect(hostsProblem([])).toContain('at least one');
    expect(() => checkedHosts({ domains: ['*.example.com'] })).toThrow('*');
    expect(checkedHosts({ name: 'x' })).toEqual({ name: 'x' });
    expect(checkedHosts({ domains: ['a:80'] }, { row: { domains: ['a:80'] } })).toEqual({ domains: ['a:80'] });
  });
  it('finds hostnames that no domain of the account has', () => expect(foreignHosts(['example.com', 'a.example.com', 'notexample.com', 'x.org'], [{ name: 'example.com' }])).toEqual(['notexample.com', 'x.org']));
  it('sends the whole widget back with one change, and nothing that Cloudflare adds', () => {
    const widget = { sitekey: 's', name: 'a', mode: 'managed', domains: ['example.com'], clearance_level: 'managed', region: 'world', bot_fight_mode: true, ephemeral_id: false, offlabel: undefined, created_on: 'x' };
    expect(widgetBody(widget, { name: 'b' })).toEqual({ name: 'b', mode: 'managed', domains: ['example.com'], clearance_level: 'managed', bot_fight_mode: true, ephemeral_id: false });
  });
  it('writes only what differs from the usual', () => {
    const code = formCode({ sitekey: 'KEY' }, { theme: 'auto', size: 'normal', action: '' });
    expect(code).toContain('<div class="cf-turnstile" data-sitekey="KEY"></div>');
    expect(formCode({ sitekey: 'KEY', region: 'china' }, { theme: 'dark', size: 'flexible', action: 'sign-up' })).toMatch(/challenges\.cloudflare-cn\.com[\s\S]*data-theme="dark" data-size="flexible" data-action="sign-up"/);
    expect(formCode({ sitekey: 'KEY' }, { theme: 'auto', size: 'normal', action: '"><script>' })).not.toContain('data-action');
    expect([actionProblem('login_2'), actionProblem('a b'), actionProblem('x'.repeat(33))].map((p) => !p)).toEqual([true, false, false]);
  });
  it('never puts a key into the code for the server', () => {
    for (const [language] of LANGUAGES) { const code = serverCode(language); expect(code).toContain('TURNSTILE_SECRET_KEY'); expect(code).toContain('/turnstile/v0/siteverify'); }
    expect(serverCode('js', 'china')).toContain('cloudflare-cn.com');
  });
  it('counts what was solved, checked and refused', () => {
    const groups = [['challenge_issued', 100], ['challenge_non_interactive_solved', 60], ['challenge_interactive_solved', 20], ['challenge_clearance_siteverify_solved', 5], ['challenge_non_interactive_siteverify_solved', 50], ['challenge_siteverify_failed_other', 3], ['challenge_siteverify_ratelimited', 1]].map(([event, count]) => ({ count: count as number, dimensions: { event: event as string } }));
    expect([countOf(groups, 'shown'), countOf(groups, 'solved'), countOf(groups, 'valid'), countOf(groups, 'refused'), countOf(groups, ['challenge_interactive_solved'])]).toEqual([100, 80, 55, 4, 20]);
  });
  it('counts for each place, and never less than nothing', () => {
    const g = (value: string, event: string, count: number) => ({ count, dimensions: { value, event } });
    expect(places([g('LK', 'challenge_issued', 10), g('LK', 'challenge_interactive_solved', 4), g('DE', 'challenge_non_interactive_solved', 3), g('DE', 'challenge_issued', 2)])).toEqual([{ id: 'LK', shown: 10, solved: 4, unsolved: 6 }, { id: 'DE', shown: 2, solved: 3, unsolved: 0 }]);
  });
  it('offers only the days that the plan keeps', () => {
    const limits = (days: number) => ({ enabled: true, maxDuration: days * 86_400, notOlderThan: days * 86_400, maxPageSize: 10_000 });
    expect([periods(undefined), periods(limits(7)), periods(limits(30))]).toEqual([['24h', '3d', '7d'], ['24h', '3d', '7d'], ['24h', '3d', '7d', '30d']]);
    expect([comparable(limits(7), '3d'), comparable(limits(7), '7d'), comparable(limits(30), '7d'), comparable(undefined, '24h')]).toEqual([true, false, true, true]);
  });
});

describe('entries of lists', () => {
  const read = (kind: Kind, text: string) => readMany(kind, text);
  it('reads cells with quotes', () => {
    expect(cells('a,"b, c","d ""e""",')).toEqual(['a', 'b, c', 'd "e"', '']);
    expect(cells('a\tb c')).toEqual(['a', 'b c']);
  });
  it('reads addresses with comments, and says what is wrong with others', () => {
    const { entries, problems, twice } = read('ip', '\uFEFF203.0.113.7,Office, first floor\r\n\r\n2001:DB8::/32\n10.0.0.1/8\nhello\n0.0.0.0/4\n203.0.113.7/32,Later');
    expect(entries).toEqual([{ ip: '2001:DB8::/32' }, { ip: '203.0.113.7/32', comment: 'Later' }]);
    expect(twice).toBe(1);
    expect(problems.map((p) => [p.line, p.problem.slice(0, 40)])).toEqual([[4, 'This range begins at another address. Wr'], [5, 'This is no IP address and no range.'], [6, 'The range is too large. Cloudflare takes']]);
  });
  it('reads networks and hostnames', () => {
    expect(read('asn', 'AS64500,Hosting\n64501\nabc\n-1').entries).toEqual([{ asn: 64_500, comment: 'Hosting' }, { asn: 64_501 }]);
    expect(read('hostname', 'Shop.example.com\n*.example.net,x\nmünchen.example\nhttps://example.com\nexample.com/a\nlocalhost\na.*.example.com').entries).toEqual([{ hostname: { url_hostname: 'shop.example.com' } }, { hostname: { url_hostname: '*.example.net' }, comment: 'x' }, { hostname: { url_hostname: 'xn--mnchen-3ya.example' } }]);
  });
  it('reads redirects as the dashboard does', () => {
    // The three lines are the example in Cloudflare's documentation.
    const { entries, problems } = read('redirect', 'example.com/contacts,https://example.net/contact-us,301,,,,\nexample.com/about,https://example.net/about-us,,FALSE,TRUE,,\nexample.com/docs,https://example.com/draft-docs,302,,TRUE');
    expect(problems).toEqual([]);
    expect(entries.map((e) => e.redirect)).toEqual([
      { source_url: 'example.com/contacts', target_url: 'https://example.net/contact-us', status_code: 301 }, { source_url: 'example.com/about', target_url: 'https://example.net/about-us', status_code: 301, include_subdomains: true }, { source_url: 'example.com/docs', target_url: 'https://example.com/draft-docs', status_code: 302, include_subdomains: true },
    ]);
    expect(read('redirect', 'example.com/a,https://example.com/b,301,true,false,TRUE,TRUE').entries[0].redirect).toMatchObject({ preserve_query_string: true, subpath_matching: true, preserve_path_suffix: true });
    expect(read('redirect', 'example.com/a,https://example.com/b,301,,,TRUE').entries[0].redirect).toMatchObject({ subpath_matching: true, preserve_path_suffix: false });
    expect(read('redirect', 'example.com/a,https://example.com/b,yes\nexample.com/a,https://example.com/b,301,perhaps').problems).toHaveLength(2);
  });
  it.each(['example.com/a?b=1', 'example.com:8080/a', 'ftp://example.com', 'nothing', '', 'user@example.com/a', 'example.com/a#b'])('does not redirect from %j', (source_url) => expect(redirectProblem({ source_url, target_url: 'https://example.com/' })).toMatch(/from|only/));
  it('takes a redirect whose own query string is dropped, but says so', () => {
    const r = { source_url: 'example.com/a', target_url: 'https://example.com/b?x=1', preserve_query_string: true };
    // Cloudflare documents this, so the dashboard makes such redirects and an exported file has them.
    expect([redirectProblem(r), losesQuery(r), losesQuery({ ...r, preserve_query_string: false }), losesQuery({ ...r, target_url: 'https://example.com/b' })]).toEqual([null, true, false, false]);
    expect(exampleOf(r)?.to).toBe('https://example.com/b?a=1');
    expect(redirectProblem({ source_url: 'example.com/a', target_url: '/b' })).toContain('complete');
    expect(redirectProblem({ source_url: 'example.com/a', target_url: 'magnet:?xt=urn:btih:2bd9' })).toBeNull();
  });
  it('writes a file that it reads again', () => {
    const lists: Record<Kind, Entry[]> = {
      ip: [{ ip: '203.0.113.7', comment: 'Office, "old"' }, { ip: '2001:db8::/32' }], asn: [{ asn: 64_500, comment: 'x' }], hostname: [{ hostname: { url_hostname: '*.example.com' } }],
      redirect: [{ redirect: { source_url: 'example.com/a,b', target_url: 'https://example.com/c?d=1', status_code: 308, include_subdomains: true, subpath_matching: true, preserve_path_suffix: true } }],
    };
    for (const kind of Object.keys(KINDS) as Kind[]) {
      const { entries, problems } = read(kind, writeMany(kind, lists[kind]));
      expect(problems).toEqual([]);
      expect(entries).toEqual(lists[kind]);
      expect(read(kind, KINDS[kind].example).problems, kind).toEqual([]);
    }
    expect(writeMany('ip', [])).toBe('');
  });
  it('keeps what a line does not mention', () => {
    const wild = { id: '1', hostname: { url_hostname: '*.example.com', exclude_exact_hostname: false }, comment: 'Bad, really' }, other = { id: '2', hostname: { url_hostname: 'shop.example.net' } };
    // What the page writes, read in again, is the same list.
    expect(merge('hostname', read('hostname', writeMany('hostname', [wild, other])).entries, [wild, other])).toEqual({ entries: [{ hostname: wild.hostname, comment: 'Bad, really' }, { hostname: other.hostname }], known: 2, changed: 0, gone: 0 });
    expect(merge('hostname', read('hostname', '*.EXAMPLE.com\nnew.example.org').entries, [wild, other])).toEqual({ entries: [{ hostname: wild.hostname, comment: 'Bad, really' }, { hostname: { url_hostname: 'new.example.org' } }], known: 1, changed: 0, gone: 1 });
    expect(merge('ip', read('ip', '10.0.0.1/32,New').entries, [{ id: '1', ip: '10.0.0.1', comment: 'Old' }])).toMatchObject({ entries: [{ comment: 'New' }], changed: 1 });
    // Cloudflare fills in what a redirect leaves out. That is no change.
    const long = { id: '1', comment: 'Moved', redirect: { source_url: 'example.com/a', target_url: 'https://example.com/b', status_code: 301, preserve_query_string: false, include_subdomains: false, subpath_matching: false, preserve_path_suffix: true } };
    expect(merge('redirect', read('redirect', 'example.com/a,https://example.com/b').entries, [long])).toMatchObject({ entries: [{ comment: 'Moved' }], known: 1, changed: 0 });
    expect(merge('redirect', read('redirect', 'example.com/a,https://example.com/c').entries, [long])).toMatchObject({ entries: [{ comment: 'Moved' }], changed: 1 });
  });
  it('asks before entries are changed or lost, in all kinds of lists', () => {
    const now = Array.from({ length: 20_000 }, (_, i) => ({ id: String(i), ip: `10.${i >> 16}.${(i >> 8) & 255}.${i & 255}`, comment: 'x' })), question = (how: 'add' | 'replace', text: string) => manyQuestion(how, 'ip', 'blocked', merge('ip', read('ip', text).entries, now), true);
    expect(question('add', '192.0.2.1\n10.0.0.1')).toBeNull();
    expect(question('add', '192.0.2.1\n10.0.0.1,Changed')).toMatchObject({ title: 'Change 1 entry that is in the list already?', body: 'What you entered replaces its comment.' });
    expect(question('replace', '10.0.0.1\n192.0.2.1')!.body).toBe('The list then has only the 2 entries from your text. 19,999 others are deleted. Rules that use the list follow at once. Export the list first if you may need it again.');
    expect(manyQuestion('replace', 'ip', 'blocked', merge('ip', read('ip', '10.0.0.1').entries, []), false)!.body).toBe('The list then has only the 1 entry from your text. None is lost.');
  });
  it('says what a file has no place for', () => {
    expect(notInFile('ip', [{ ip: '10.0.0.1', comment: 'x' }])).toBeNull();
    expect(notInFile('hostname', [{ hostname: { url_hostname: '*.example.com', exclude_exact_hostname: false } }, { hostname: { url_hostname: '*.example.net', exclude_exact_hostname: true } }])).toBe('The file cannot say that one wildcard counts for the domain itself too.');
    expect(notInFile('redirect', [{ comment: 'a', redirect: { source_url: 'a', target_url: 'b' } }, { comment: 'b', redirect: { source_url: 'a', target_url: 'b' } }])).toBe('The file has no place for comments, and 2 redirects have one.');
  });
  it('knows that two ways of writing are the same entry', () => {
    expect(keyOf('ip', { ip: '10.0.0.1' })).toBe(keyOf('ip', { ip: '10.0.0.1/32' }));
    expect(keyOf('ip', { ip: '2001:db8:0::1' })).toBe(keyOf('ip', { ip: '2001:DB8::1' }));
    expect(keyOf('ip', { ip: '10.0.0.1' })).not.toBe(keyOf('ip', { ip: '10.0.0.1/31' }));
    expect(keyOf('hostname', { hostname: { url_hostname: 'A.example.com' } })).toBe(keyOf('hostname', { hostname: { url_hostname: 'a.example.com' } }));
  });
  it('sends no more than was entered', () => {
    expect(bodyOf('ip', { id: 'x', ip: ' 10.0.0.1 ', comment: ' ', created_on: 'y' })).toEqual({ ip: '10.0.0.1' });
    expect(bodyOf('hostname', { hostname: { url_hostname: '*.a.com', exclude_exact_hostname: false }, comment: 'c' })).toEqual({ hostname: { url_hostname: '*.a.com', exclude_exact_hostname: false }, comment: 'c' });
    expect(entryProblem('asn', { asn: NaN })).not.toBeNull();
    expect([kindOf('redirect'), kindOf('new'), kindOf(undefined)]).toEqual(['redirect', 'ip', 'ip']);
  });
  it('shows what a redirect does', () => {
    const r = { source_url: 'https://example.com/old/', target_url: 'https://example.net/new' };
    expect(exampleOf(r)).toEqual({ from: 'example.com/old/?a=1', to: 'https://example.net/new' });
    expect(exampleOf({ ...r, preserve_query_string: true })?.to).toBe('https://example.net/new?a=1');
    expect(exampleOf({ ...r, subpath_matching: true })).toEqual({ from: 'example.com/old/more?a=1', to: 'https://example.net/new/more' });
    expect(exampleOf({ ...r, subpath_matching: true, preserve_path_suffix: false, preserve_query_string: true })?.to).toBe('https://example.net/new?a=1');
    expect(exampleOf({ ...r, target_url: 'https://example.net/new?utm=1#top' })?.to).toBe('https://example.net/new?utm=1#top');
    expect(exampleOf({ ...r, target_url: '' })).toBeNull();
    expect(optionsOf({ ...r, include_subdomains: true, subpath_matching: true, preserve_path_suffix: false, preserve_query_string: true })).toEqual(['with subdomains', 'with everything below, to one address', 'keeps the query string']);
  });
});

describe('details of an insight', () => {
  it('writes facts as lines, and leaves out what says nothing', () => {
    expect(factsOf({ detection_method: 'A scan', zone_tag: 'x', users: ['a', 'b'], empty: '', none: null, list: [], record_type: 'A', dns_name: 'x', nested: { a: 1 } })).toEqual([['How it was found', 'A scan'], ['Users', 'a, b'], ['Record type', 'A'], ['DNS name', 'x'], ['Nested', '{\n  "a": 1\n}']]);
    expect([factsOf(null), factsOf('x'), factsOf(undefined)]).toEqual([[], [], []]);
  });
  it('tells what happened', () => {
    expect([
      saysChange({ id: '1', changed_by: 'system', field_changed: 'status', current_value: 'active' }), saysChange({ id: '1', changed_by: 'system', field_changed: 'status', current_value: 'resolved' }),
      saysChange({ id: '1', changed_by: 'ana@example.com', field_changed: 'user_classification', current_value: 'accept_risk' }), saysChange({ id: '1', changed_by: 'ana@example.com', field_changed: 'user_classification', current_value: null }),
    ]).toEqual(['Cloudflare found the problem', 'Cloudflare no longer found the problem', 'ana@example.com chose the reason “I know, and accept it”', 'ana@example.com took the reason back']);
  });
});

describe('options of a scan', () => {
  it('sends only what was entered', () => {
    expect(optionsBody(USUAL)).toEqual({});
    expect(optionsBody({ country: 'DE', agent: ' curl/8 ', referer: 'https://example.org/', headers: 'Accept-Language: de\n\nX-Test:  a: b ' })).toEqual({ country: 'DE', customagent: 'curl/8', referer: 'https://example.org/', customHeaders: { 'Accept-Language': 'de', 'X-Test': 'a: b' } });
    for (const wrong of [{ headers: 'no value' }, { headers: 'bad name: x' }, { referer: 'example' }, { agent: 'x'.repeat(4097) }]) expect(optionsBody({ ...USUAL, ...wrong })).toHaveProperty('problem');
  });
  it('keeps no value of a cookie', () => {
    const scan = readScan({ data: { cookies: [{ name: 'sid', value: 'secret', session: true, expires: -1 }, { name: 'a', value: 'secret', expires: 1_760_000_000, secure: true }], console: [{ message: { text: 'x' } }, {}], links: [{ href: '' }, { href: 'https://example.com', text: ' ' }], performance: [{ name: 'first-contentful-paint', startTime: 12 }] } });
    expect(JSON.stringify(scan)).not.toContain('secret');
    expect(scan.cookies.map((c) => [c.name, c.session, c.secure, c.expires])).toEqual([['sid', true, false, undefined], ['a', false, true, 1_760_000_000_000]]);
    expect([scan.console, scan.links, scan.firstPaint]).toEqual([[{ level: 'log', text: 'x', url: undefined }], [{ url: 'https://example.com', text: undefined }], 12]);
  });
});

describe('mail by month, and reports', () => {
  const mail: Message = { id: 'm', to: ['a@example.com'], final_disposition: 'NONE', message_id: '<1@x>', postfix_id: 'p' };
  it('has twelve months in their order, also across a new year', () => {
    const months = monthsOf({ '2026-02': [{ disposition: 'MALICIOUS', total: 2 }, { disposition: 'malicious-bec', total: 1 }, { disposition: 'NONE', total: 99 }], '2024-01': [{ disposition: 'SPAM', total: 9 }] }, new Date('2026-03-31T23:00:00Z'));
    expect([months.length, months[0].month, months[10], months[11].month]).toEqual([12, '2025-04', { month: '2026-02', counts: { malicious: 3, suspicious: 0, spoof: 0, spam: 0, bulk: 0 } }, '2026-03']);
    expect(monthsOf(undefined)).toHaveLength(12);
  });
  it('names a message by its alert, or by everything else if it has none', () => {
    expect(reportBody({ ...mail, alert_id: 'x' }, 'NONE')).toEqual({ type: 'reclassification', messages: [{ alert_id: 'x', expected_disposition: 'NONE' }] });
    expect(reportBody(mail, 'SPAM')).toEqual({ type: 'missed_detection', messages: [{ message_id: '<1@x>', postfix_id: 'p', recipient_emails: ['a@example.com'], expected_disposition: 'SPAM' }] });
    expect(() => reportBody({ ...mail, message_id: null }, 'SPAM')).toThrow('Report it in Cloudflare');
  });
  it('does not take a refused report for a success', () => {
    expect([reportProblem({ results: [{ accepted: true }] }), reportProblem({ results: [{ accepted: false, error: 'No' }] }), reportProblem(null)]).toEqual([null, 'No', 'Cloudflare did not take the report.']);
    expect([resultOf({ submission_id: '1', original_disposition: 'SPAM', outcome_disposition: 'SPAM' }), resultOf({ submission_id: '1', outcome_disposition: 'BULK' }), resultOf({ submission_id: '1', status: 'in_review' }), resultOf({ submission_id: '1' })]).toEqual(['The verdict stays', 'Now bulk', 'In review', 'Not looked at yet']);
  });
  it('says what is weak about a domain', () => {
    expect(weakness({ id: '1', domain: 'a', spf_status: 'open', dmarc_status: 'none' })).toEqual(['SPF allows everybody', 'No DMARC record']);
    expect(weakness({ id: '1', domain: 'a', spf_status: 'good', dmarc_status: null })).toEqual([]);
    expect(deliveryOf({ id: '1', domain: 'a', allowed_delivery_modes: ['API', 'NEW'] })).toBe('Read in the mailboxes, NEW');
  });
});

describe('names of Mesh nodes', () => {
  it('are one word', () => {
    expect(meshName({ hostname: 'office-1' })).toEqual({ hostname: 'office-1' });
    expect(meshName({ canonical: true })).toEqual({ canonical: true });
    for (const hostname of ['', 'a b', '-a', 'a-', 'a.b', 'x'.repeat(64)]) expect(() => meshName({ hostname })).toThrow('one word');
  });
});
