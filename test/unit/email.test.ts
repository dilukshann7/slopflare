import { describe, expect, it } from 'vitest';
import { endOf, sameEntry, suppressions } from '../../src/renderer/src/data/email';
import { alsoBelow, canSendFrom, checkedByDay, chunks, dmarcElsewhere, dmarcToAdd, dnsProblems, groupMail, groupRecords, idForms, isAddress, isStricter, lastDays, mailStatus, outcome, POLICIES, presence, quote, readAddresses, readDmarc, recordsFor, REPORT_PROBLEMS, reportProblem, reportsSay, REPUTATION, sendingName, sendProblem, sentByDay, sources, spfFindings, spfParts, spfResult, spfWho, suspendsAt, unquote, withMissing, withPolicy, type MailEvent, type Reputation, type Spf } from '../../src/renderer/src/lib/email';
import { createBody, editBody, toForm } from '../../src/renderer/src/lib/resource';

const NOW = Date.parse('2026-12-25T10:00:00Z');

describe('addresses', () => {
  it('are read from lists, CSV files and names, each once', () => {
    expect(readAddresses('Mia <Mia@Example.net>\r\nlee@example.org; sam@example.org,lee@example.org\n\n"anna@example.org","2026-01-01","left"')).toEqual({ found: ['mia@example.net', 'lee@example.org', 'sam@example.org', 'anna@example.org'], without: [] });
  });
  it('leave out lines without one, and say which', () => expect(readAddresses('email\nmia@example.net\nmia@localhost\nno at sign')).toEqual({ found: ['mia@example.net'], without: ['email', 'mia@localhost', 'no at sign'] }));
  it('keep an apostrophe that belongs to them, and lose the quotes around them', () => {
    const cases: Record<string, string[]> = {
      "o'brien@example.com": ["o'brien@example.com"],
      "Mia O'Neil <mia.o'neil@example.net>": ["mia.o'neil@example.net"],
      "'mia@example.net','lee@example.org'": ['mia@example.net', 'lee@example.org'],
      "['mia@example.net', 'o'brien@example.com']": ['mia@example.net', "o'brien@example.com"],
      "email='mia@example.net'": ['mia@example.net'],
      "'Mia O'Neil', o'neil@example.net'": ["o'neil@example.net"],
      'mailto:mia@example.net?subject=Hello': ['mia@example.net'],
      "'mailto:o'brien@example.com'": ["o'brien@example.com"],
      '[mia@example.net]': ['mia@example.net'],
      '“mia@example.net”': ['mia@example.net'],
      '‘mia@example.net’, „lee@example.org“': ['mia@example.net', 'lee@example.org'],
      '`mia@example.net` {lee@example.org}': ['mia@example.net', 'lee@example.org'],
      'jürgen@münchen.de': ['jürgen@münchen.de'],
    };
    for (const [line, found] of Object.entries(cases)) expect(readAddresses(line), line).toEqual({ found, without: [] });
  });
  it('are never cut to another address', () => {
    for (const line of ['a@b@example.com', 'mia@example.com_old', "'@example.com", 'mia@example.net|lee@example.org', "gerard.'t.hooft@example.nl", 'o’brien@example.com']) expect(readAddresses(line), line).toEqual({ found: [], without: [line.replace(/^'/, '')] });
    expect(isAddress('mailto:mia@example.net')).toBe(false);
  });
  it('do not take the full stop of a sentence', () => expect(readAddresses('Remove mia@example.co.uk.').found).toEqual(['mia@example.co.uk']));
  it('need a name and a complete domain', () => {
    for (const good of ['a@b.co', ' first.last+tag@mail.example.com ']) expect(isAddress(good), good).toBe(true);
    for (const bad of ['', 'a', '@b.co', 'a@b', 'a b@c.de', 'a@b.co, c@d.ef']) expect(isAddress(bad), bad).toBe(false);
  });
  it('are sent in parts', () => expect(chunks([1, 2, 3, 4, 5], 2)).toEqual([[1, 2], [3, 4], [5]]));
});

describe('suppressions', () => {
  const { fields, create, edit } = suppressions;
  const add = (change: object) => create!.prepare!(createBody(fields!, { ...toForm(fields!), ...change }), { picked: {} });
  const change = (row: object, form: object) => { const f = fields!.filter((x) => x.on !== 'create'); return edit!.prepare!(editBody(f, { ...toForm(f, row), ...form }, row, edit!), { row, picked: {} }); };
  it('count for all domains without an end unless one is chosen', () => {
    expect(add({ email: ' mia@example.net ' })).toEqual({ email: 'mia@example.net' });
    expect(add({ email: 'mia@example.net', 'scope.value': 'mail.example.com', note: 'x' })).toEqual({ email: 'mia@example.net', note: 'x', scope: { type: 'sending_domain', value: 'mail.example.com' } });
  });
  it('keep their end when only the note changes, and never send the domain', () => {
    const row = { id: '1', email: 'a@b.co', note: 'old', expires_at: '2027-01-01T00:00:00Z', scope: { type: 'account' } };
    expect(change(row, { note: 'new' })).toEqual({ note: 'new' });
    expect(change(row, { note: '' })).toEqual({ note: '' });
    expect(change(row, { expires_at: '' })).toEqual({ expires_at: null });
    expect(Date.parse((change(row, { expires_at: '7' }) as { expires_at: string }).expires_at) - Date.now()).toBeCloseTo(7 * 86_400_000, -4);
  });
  it('end never without a number of days', () => expect(endOf('')).toBeNull());
  it('are the same for one address and one sending domain', () => {
    const row = { email: 'mia@example.net', scope: { type: 'account' } }, one = { type: 'sending_domain', value: 'mail.example.com' };
    expect(sameEntry(row, { email: 'Mia@Example.net' })).toBe(true);
    expect(sameEntry(row, { email: 'mia@example.net', scope: one })).toBe(false);
    expect(sameEntry({ ...row, scope: one }, { email: 'mia@example.net', scope: { ...one, value: 'Mail.example.com.' } })).toBe(true);
    expect(sameEntry(row, { email: 'lee@example.org' })).toBe(false);
  });
  it('of Cloudflare stay as they are', () => expect([edit!.when!({ read_only: true }), suppressions.remove!.when!({ read_only: true }), edit!.when!({ read_only: false })]).toEqual([false, false, true]));
});

describe('sending', () => {
  it('explains refusals that no permission changes', () => {
    expect(sendProblem([{ code: 10205 }])).toContain('list of suppressions');
    expect(sendProblem([{ code: 10000 }])).toBeUndefined();
    expect(sendProblem([])).toBeUndefined();
  });
  it('says what happened to the message', () => {
    expect(outcome({ delivered: ['Mia@example.net'] }, 'mia@example.net')).toMatchObject({ good: true, text: expect.stringContaining('accepted') });
    expect(outcome({ queued: ['mia@example.net'] }, 'mia@example.net')).toMatchObject({ good: true, text: expect.stringContaining('on its way') });
    expect(outcome({ permanent_bounces: ['mia@example.net'], delivered: [] }, 'mia@example.net').good).toBe(false);
    expect(outcome({ suppressed_recipients: ['mia@example.net'] }, 'mia@example.net').good).toBe(false);
  });
  it('offers only domains that can be a sender', () => expect(canSendFrom([{ name: 'a.example.com', enabled: true }, { name: 'b.example.com', enabled: false }, { name: '*.example.com', enabled: true }])).toEqual(['a.example.com']));
});

describe('reputation', () => {
  const rep = (over: Partial<Reputation>) => ({ status: 'at_risk', status_since: null, evaluated_at: null, grace_started_at: '2026-12-24T00:00:00Z', active_policy: { suspension_after_hours: 72 }, ...over }) as Reputation;
  it('names the date of a suspension only while one is coming', () => {
    expect(suspendsAt(rep({}))).toBe('2026-12-27T00:00:00.000Z');
    expect(suspendsAt(rep({ status: 'healthy' }))).toBeNull();
    expect(suspendsAt(rep({ grace_started_at: null }))).toBeNull();
  });
  it('has words for every state', () => expect(Object.keys(REPUTATION)).toEqual(['healthy', 'warning', 'at_risk', 'suspended']));
});

describe('messages', () => {
  const event = (over: Partial<MailEvent>) => ({ datetime: '2026-12-25T09:00:00Z', to: 'mia@example.net', messageId: '<1@x>', sessionId: 's', status: 'delivered', ...over }) as MailEvent;
  it('show the newest state of every message and recipient', () => {
    const list = groupMail([event({ datetime: '2026-12-25T09:30:00Z' }), event({ status: 'deferred' }), event({ to: 'lee@example.org', datetime: '2026-12-25T09:40:00Z', status: 'deliveryFailed' })]);
    expect(list.map((m) => [m.to, m.status, m.events.length])).toEqual([['lee@example.org', 'deliveryFailed', 1], ['mia@example.net', 'delivered', 2]]);
    expect(list[1].events.map((e) => e.status)).toEqual(['deferred', 'delivered']);
  });
  it('without an ID are not mixed up', () => expect(groupMail([event({ messageId: '', sessionId: 'a' }), event({ messageId: '', sessionId: 'b' })])).toHaveLength(2));
  it('name states in words, also unknown ones', () => expect(['delivered', 'deliveryFailed', 'spamRejection', 'someNewState', ''].map((s) => mailStatus(s)[1])).toEqual(['Delivered', 'Not delivered', 'Stopped as spam', 'Some new state', 'Unknown']));
  it('are found with and without brackets around the ID', () => {
    expect(idForms(' <1@x> ')).toEqual(['1@x', '<1@x>']);
    expect(idForms('1@x')).toEqual(['1@x', '<1@x>']);
    expect(idForms(' ')).toEqual([]);
  });
  it('are counted per day, with zero for days without any', () => {
    const days = lastDays(3, NOW);
    expect(days).toEqual(['2026-12-23', '2026-12-24', '2026-12-25']);
    const sent = sentByDay([{ count: 5, dimensions: { date: '2026-12-23', status: 'delivered' } }, { count: 2, dimensions: { date: '2026-12-25', status: 'deliveryFailed' } }, { count: 1, dimensions: { date: '2026-12-25', status: 'spamRejection' } }, { count: 9, dimensions: { date: '2026-12-01', status: 'delivered' } }, { count: 4, dimensions: { date: '2026-12-25', status: 'odd' } }], days);
    expect(sent.delivered).toEqual([5, 0, 0]);
    expect(sent.totals).toEqual({ delivered: 5, failed: 2, spam: 1, other: 4 });
  });
});

describe('DNS records', () => {
  const spf = { type: 'TXT', name: 'cf-bounce.example.com', content: '"v=spf1 include:_spf.mx.cloudflare.net ~all"' };
  const dmarc = { type: 'TXT', name: '_dmarc.example.com', content: '"v=DMARC1; p=reject;"' };
  it('of any length survive quoting', () => {
    for (const text of ['v=spf1 -all', 'a "quoted" \\ word', 'k'.repeat(600)]) expect(unquote(quote(text))).toBe(text);
    expect(unquote('"abc" "def"')).toBe('abcdef');
    expect(unquote('v=spf1 -all')).toBe('v=spf1 -all');
    expect(quote('k'.repeat(256)).match(/"/g)).toHaveLength(4);
  });
  it('are compared without regard to quotes, case and the last dot', () => {
    expect(presence(spf, [{ ...spf, name: 'CF-Bounce.example.com.', content: 'v=spf1 include:_spf.mx.cloudflare.net ~all' }])).toBe('there');
    expect(presence({ type: 'MX', name: 'a.example.com', content: 'route1.mx.cloudflare.net' }, [{ type: 'MX', name: 'a.example.com', content: 'Route1.mx.cloudflare.net.' }])).toBe('there');
  });
  it('are missing, or there with another value', () => {
    expect(presence(spf, [])).toBe('missing');
    expect(presence(spf, [{ ...spf, content: '"google-site-verification=x"' }])).toBe('missing');
    expect(presence(spf, [{ ...spf, content: '"v=spf1 -all"' }])).toBe('different');
    expect(presence({ type: 'MX', name: 'a.example.com', content: 'route1.mx.cloudflare.net' }, [{ type: 'MX', name: 'a.example.com', content: 'mail.example.net' }])).toBe('missing');
  });
  it('say that there is more than one of a kind, also if one of them is right', () => {
    const key = { type: 'TXT', name: 'cf-bounce._domainkey.example.com', content: '"v=DKIM1; p=abc"' };
    for (const r of [spf, key, dmarc]) expect(presence(r, [r, { ...r, content: r.content.replace(/;? ?[^ ]*"$/, ' x"') }]), r.name).toBe('several');
  });
  it('warn only if Cloudflare would really add a DMARC policy', () => {
    expect(dmarcToAdd('example.com', [spf, dmarc], [], [])).toBe(dmarc);
    expect(dmarcToAdd('example.com', [spf, dmarc], [{ ...dmarc, content: '"v=DMARC1; p=none"' }], [])).toBeUndefined();
    expect(dmarcToAdd('example.com', [spf], [], [])).toBeUndefined();
  });
  it('know that a DMARC record will be added if only the check of the DNS says so, or if nobody can tell', () => {
    const relaxed = { ...dmarc, content: '"v=DMARC1; p=none;"' };
    expect(dmarcToAdd('example.com', [spf], [], [{ code: 'dmarc.missing', missing: relaxed }])).toBe(relaxed);
    // What is known here can be older than the check.
    expect(dmarcToAdd('example.com', [spf], [dmarc], [{ code: 'dmarc.missing', missing: dmarc }])).toBe(dmarc);
    expect(dmarcToAdd('*.example.com', [spf], [], [{ code: 'dmarc.missing' }])).toEqual({ type: 'TXT', name: '_dmarc.example.com', content: '"v=DMARC1; p=reject;"' });
    expect(dmarcToAdd('example.com', [], [])).toEqual(dmarc);
    expect(dmarcToAdd('example.com', [], [relaxed])).toBeUndefined();
    // The app may not read the DNS, but Cloudflare looked and misses no DMARC record.
    for (const issues of [[], [{ code: 'mx.missing' }]]) expect(dmarcToAdd('example.com', [spf, dmarc], undefined, issues)).toBeUndefined();
    expect(dmarcToAdd('example.com', [spf], undefined, [{ code: 'dmarc.missing', missing: dmarc }])).toBe(dmarc);
    expect(dmarcToAdd('example.com', [], undefined)).toEqual(dmarc);
  });
  it('count a CNAME as a DMARC record, because nothing can be added beside it', () => {
    const alias = { type: 'CNAME', name: '_dmarc.example.com', content: 'example.dmarc.example.net' };
    expect(presence(dmarc, [alias])).toBe('there');
    expect(presence(spf, [{ ...alias, name: spf.name }])).toBe('missing');
    for (const issues of [[], undefined, [{ code: 'dmarc.missing', missing: dmarc }]]) expect(dmarcToAdd('example.com', [spf, dmarc], [alias], issues)).toBeUndefined();
  });
  it('include what only the check of the DNS names, once', () => {
    expect(withMissing([spf], [{ code: 'spf.missing', missing: spf }, { code: 'dmarc.missing', missing: dmarc }, { code: 'mx.foreign' }])).toEqual([spf, dmarc]);
    expect(withMissing([spf])).toEqual([spf]);
  });
  it('that are in the way are explained once for each kind, with their values', () => {
    const mx = (content: string) => ({ type: 'MX', name: 'cf-bounce.example.com', content });
    const list = dnsProblems([{ code: 'mx.foreign', existing: mx('mail.example.net') }, { code: 'mx.foreign', existing: mx('mail2.example.net') }, { code: 'spf.missing', missing: spf }, { code: 'dkim.conflict', multiple: [spf, dmarc] }]);
    expect(list.map((p) => [p.code, p.records.length, p.byHand])).toEqual([['mx.foreign', 2, true], ['dkim.conflict', 2, true]]);
    for (const code of ['mx.foreign', 'spf.multiple', 'dkim.conflict', 'dmarc.multiple', 'domainkey.delegated', 'dmarc.incompatible', 'sending_subdomain.conflict']) {
      const [{ text, byHand }] = dnsProblems([{ code, conflicting_subdomain: '*.example.com' }]);
      expect([text.includes('Cloudflare reports a problem'), byHand], code).toEqual([false, true]);
    }
    expect(dnsProblems([{ code: 'sending_subdomain.conflict', conflicting_subdomain: '*.example.com' }])[0].text).toContain('*.example.com');
    expect(dnsProblems([{ code: 'spf.foreign', existing: spf }])[0].byHand).toBe(false);
    expect(dnsProblems([{ code: 'something.new' }])).toEqual([{ code: 'something.new', text: 'Cloudflare reports a problem: Something new.', records: [], byHand: false }]);
    expect([dnsProblems(), dnsProblems(null)]).toEqual([[], []]);
  });
  it('are found for a domain with other letters, which Cloudflare names in ASCII', () => {
    const at = (name: string) => ({ ...dmarc, name }), own = at('_dmarc.xn--mnchen-3ya.de');
    expect(presence(at('_dmarc.münchen.de'), [own])).toBe('there');
    const site = { id: '1', type: 'TXT', name: 'xn--mnchen-3ya.de', content: 'v=spf1 -all' }, policy = { id: '2', ...own };
    expect(recordsFor({ dmarc_records: [policy], spf_records: [site] }, 'dmarc', 'münchen.de')).toMatchObject({ own: [policy], below: [] });
    expect(recordsFor({ dmarc_records: [policy], spf_records: [site] }, 'spf', 'münchen.de')).toMatchObject({ own: [site], below: [] });
  });
  it('get their name from what was typed, in ASCII', () => {
    const cases: [string, string, string][] = [['mail', 'example.com', 'mail.example.com'], ['', 'example.com', 'example.com'], [' News.Example.com. ', 'example.com', 'news.example.com'], ['mail', 'münchen.de', 'mail.xn--mnchen-3ya.de'], ['mail.münchen.de', 'münchen.de', 'mail.xn--mnchen-3ya.de'], ['mail.xn--mnchen-3ya.de', 'münchen.de', 'mail.xn--mnchen-3ya.de'], ['', 'münchen.de', 'xn--mnchen-3ya.de'], ['büro', 'example.com', 'xn--bro-hoa.example.com']];
    for (const [text, zone, name] of cases) expect(sendingName(text, zone), text).toBe(name);
    // A name that cannot be one must not turn into another one.
    expect(sendingName('foo/bür', 'example.com')).toBe('foo/bür.example.com');
  });
});

describe('DMARC', () => {
  it('is read with all its spellings', () => {
    expect(readDmarc('"v=DMARC1; p=Quarantine; sp=none; pct=25; rua=mailto:a@example.com!10m, mailto:b@example.net"')).toEqual({ valid: true, policy: 'quarantine', below: 'none', share: 25, reports: ['a@example.com', 'b@example.net'] });
    expect(readDmarc('v=DMARC1;p=none')).toMatchObject({ valid: true, policy: 'none', share: 100, reports: [] });
  });
  it('is not valid without its version or its policy', () => {
    for (const bad of ['', 'p=none', 'v=DMARC1', 'v=DMARC1; p=block', 'v=spf1 -all', 'v=DMARC12; p=none']) expect(readDmarc(bad).valid, bad).toBe(false);
  });
  it('changes only the policy', () => {
    expect(withPolicy('"v=DMARC1; p=none; sp=quarantine; pct=50; rua=mailto:a@example.com; adkim=s"', 'reject')).toBe('"v=DMARC1; p=reject; sp=quarantine; pct=50; rua=mailto:a@example.com; adkim=s"');
    expect(withPolicy('v=DMARC1;p = none', 'quarantine')).toBe('"v=DMARC1;p = quarantine"');
    expect(withPolicy('"v=DMARC1; sp=none; p=none"', 'reject')).toBe('"v=DMARC1; sp=none; p=reject"');
  });
  it('is not touched if it is not understood', () => { for (const odd of ['p=none', 'v=DMARC1; sp=none', 'v=spf1 -all']) expect(() => withPolicy(odd, 'reject'), odd).toThrow('Edit it in DNS'); });
  it('knows which changes can lose mail', () => {
    expect(isStricter('none', 'quarantine')).toBe(true);
    expect(isStricter('quarantine', 'reject')).toBe(true);
    expect(isStricter('reject', 'none')).toBe(false);
    expect(isStricter('none', 'none')).toBe(false);
    expect(POLICIES.map((p) => p.id)).toEqual(['none', 'quarantine', 'reject']);
  });
  it('says that the policy counts for subdomains too, unless it does not', () => {
    const at = (content: string, name = '_dmarc.example.com') => alsoBelow({ name, content }, 'example.com');
    expect(at('v=DMARC1; p=none')).toBe('This also counts for every name below example.com that has no DMARC record of its own, such as news.example.com.');
    expect(at('v=DMARC1; p=none; sp=none')).toBeUndefined();
    expect(at('v=DMARC1; p=reject', '_dmarc.mail.example.com')).toBeUndefined();
    expect(alsoBelow({ name: '_dmarc.xn--mnchen-3ya.de', content: 'v=DMARC1; p=none' }, 'münchen.de')).toContain('news.münchen.de');
  });
  it('says what the reports show, or why they show nothing', () => {
    const source = { name: 'A', total: 200, dmarc: 180, spf: 0, dkim: 0, ips: 1 };
    expect(reportsSay(true, { data: [source, { ...source, total: 100, dmarc: 100 }] })).toMatch(/^In the last 30 days, 20 of 300 messages did not pass\. Look at /);
    expect(reportsSay(true, { data: [{ ...source, dmarc: 200 }] })).toBe('In the last 30 days, 0 of 200 messages did not pass.');
    expect(reportsSay(true, { data: [] })).toContain('No report has arrived yet');
    expect(reportsSay(true, {})).toBe('Checking the reports');
    expect(reportsSay(true, { error: new Error('x') })).toContain('could not read the reports');
    expect([reportsSay(false, {}), reportsSay(undefined, {})]).toEqual([expect.stringContaining('The reports are off'), expect.stringContaining('cannot read the reports')]);
  });
  it('is found elsewhere if Cloudflare finds nothing wrong although the domain has no record', () => {
    const find = (status?: string, more: object = {}) => dmarcElsewhere({ enabled: false, status, records: {}, ...more }, 'example.com');
    expect(find()).toEqual({ several: false });
    expect(find(undefined, { records: { resolved_dmarc_records: [{ content: 'v=DMARC1; p=reject' }] } })).toEqual({ content: 'v=DMARC1; p=reject', several: false });
    // These names say that there is a record.
    expect(find('missing-dmarc-rua')).toEqual({ several: false });
    expect(find('multiple-dmarc-reports')).toEqual({ several: true });
    expect([find('missing-dmarc-report'), find('cname-on-dmarc-record')]).toEqual([undefined, undefined]);
    // The plain list of records has no state, and a record of the domain itself is not elsewhere.
    expect(find(undefined, { enabled: undefined })).toBeUndefined();
    expect(find(undefined, { records: { dmarc_records: [{ id: '1', name: '_dmarc.example.com', content: 'v=DMARC1; p=none' }] } })).toBeUndefined();
  });
  it('explains what stops the reports, also a new reason', () => {
    expect(Object.keys(REPORT_PROBLEMS)).toEqual(['missing-dmarc-report', 'multiple-dmarc-reports', 'missing-dmarc-rua', 'cname-on-dmarc-record', 'unauthorized-reporting-domain']);
    expect(reportProblem('something-new')).toBe('Cloudflare reports a problem: Something new.');
    expect(reportProblem(undefined)).toBeUndefined();
  });
  it('keeps the records of the domain apart from those of its subdomains', () => {
    const r = (type: string, name: string, content: string, resolved?: string[]) => ({ id: `${type} ${name}`, type, name, content, resolved });
    const main = r('TXT', '_dmarc.Example.com', '"v=DMARC1; p=none;"'), sub = r('TXT', '_dmarc.mail.example.com', '"v=DMARC1; p=reject;"');
    expect(recordsFor({ dmarc_records: [sub, main] }, 'dmarc', 'example.com')).toEqual({ own: [main], aliases: [], below: [sub] });
    const site = r('CNAME', 'example.com', 'my-site.pages.dev', []), spf = r('TXT', 'example.com', '"v=spf1 -all"'), bounce = r('TXT', 'cf-bounce.example.com', 'v=spf1 ~all');
    expect(recordsFor({ spf_records: [spf, bounce], cname_spf_records: [site] }, 'spf', 'example.com')).toEqual({ own: [spf], aliases: [], below: [bounce] });
    expect(recordsFor({ spf_records: null, cname_spf_records: [site] }, 'spf', 'example.com').aliases).toEqual([]);
    const shared = { ...site, resolved: ['google-site-verification=x', 'v=spf1 mx -all'] };
    expect(recordsFor({ cname_spf_records: [shared] }, 'spf', 'example.com').aliases).toEqual([shared]);
    expect(recordsFor(undefined, 'dkim', 'example.com')).toEqual({ own: [], aliases: [], below: [] });
    const key = r('CNAME', 's1._domainkey.example.com', 'key.example.net'), www = r('CNAME', 'www.example.com', 'example.com'), other = r('TXT', 'example.com', 'v=spf10');
    expect(groupRecords([main, sub, site, spf, bounce, key, www, other])).toEqual({ dmarc_records: [main, sub], cname_dmarc_records: [], spf_records: [spf, bounce], dkim_records: [], cname_dkim_records: [key] });
  });
  it('adds up who sends, the largest first', () => {
    const row = (sourceOrgName: string, n: number) => ({ sum: { totalMatchingMessages: n, dmarc: n - 1, spfPass: 1, dkimPass: 2 }, uniq: { ipCount: 1 }, dimensions: { sourceOrgName, date: '2026-12-24' } });
    expect(sources([row('A', 5), row('', 9), row('A', 6)])).toEqual([{ name: 'A', total: 11, dmarc: 9, spf: 2, dkim: 4, ips: 2 }, { name: 'Unknown sender', total: 9, dmarc: 8, spf: 1, dkim: 2, ips: 1 }]);
    expect(checkedByDay([row('A', 5)], lastDays(2, NOW))).toEqual({ days: ['2026-12-24'], passed: [4], failed: [1] });
    expect(checkedByDay([row('A', 5)], ['2026-12-23', '2026-12-24', '2026-12-25'])).toEqual({ days: ['2026-12-23', '2026-12-24'], passed: [0, 4], failed: [0, 1] });
  });
});

describe('SPF', () => {
  const spf = (over: Partial<Spf>): Spf => ({ domain: 'example.com', total_lookups: 2, components: [{ type: 'INCLUDE', value: '_spf.example.net', result: 'pass' }, { type: 'ALL', result: 'soft_fail' }], ...over });
  const texts = (s: Spf) => spfFindings(s).map((f) => [f.level, f.text]);
  it('is fine with few lookups and ~all', () => expect(spfFindings(spf({})).map((f) => f.level)).toEqual(['good', 'good']));
  it('warns near the limit and fails above it', () => {
    expect(texts(spf({ total_lookups: 9 }))[0]).toEqual(['warn', expect.stringContaining('9 of 10')]);
    expect(texts(spf({ total_lookups: 11 }))[0]).toEqual(['bad', expect.stringContaining('more than 10 lookups')]);
    // Cloudflare says the same in its errors.
    expect(texts(spf({ total_lookups: 11, errors: [{ code: 'max_lookups' }] })).filter(([l]) => l === 'bad')).toHaveLength(1);
  });
  it('knows the ends of a record', () => {
    const end = (result: string) => spfFindings(spf({ components: [{ type: 'ALL', result }] }))[0].level;
    expect(['pass', 'neutral', 'soft_fail', 'fail'].map(end)).toEqual(['bad', 'warn', 'good', 'good']);
    expect(texts(spf({ components: [{ type: 'MX', result: 'pass' }] }))[0]).toEqual(['warn', expect.stringContaining('Add ~all')]);
    expect(texts(spf({ components: [{ type: 'REDIRECT', value: 'x.example', result: 'pass' }] }))[0][0]).toBe('good');
  });
  it('finds problems in records that it includes', () => {
    const nested = spf({ components: [{ type: 'INCLUDE', value: 'a.example', result: 'pass', nested: { domain: 'a.example', components: [{ type: 'PTR', result: 'none' }], errors: [{ code: 'spf_not_found', domain: 'b.example' }, { code: 'brand_new', message: 'odd' }] } }, { type: 'ALL', result: 'fail' }] });
    expect(texts(nested).slice(0, 3)).toEqual([['bad', expect.stringContaining('b.example is named')], ['bad', 'Cloudflare found a problem: odd.'], ['warn', expect.stringContaining('ptr')]]);
    expect(spfParts(nested).map((p) => [p.type, p.depth])).toEqual([['INCLUDE', 0], ['PTR', 1], ['ALL', 0]]);
  });
  it('does not run forever on a loop', () => {
    const loop: Spf = { domain: 'a.example', components: [] };
    loop.components!.push({ type: 'INCLUDE', value: 'a.example', nested: loop });
    expect(spfParts(loop).length).toBeLessThan(20);
    expect(() => spfFindings(loop)).not.toThrow();
  });
  it('names who may send', () => {
    expect(spfWho({ type: 'MX' }, 'example.com')).toBe('Mail servers of example.com');
    expect(spfWho({ type: 'include', value: 'x.example' }, 'example.com')).toBe('Servers that x.example allows');
    // Cloudflare writes a part as in the record.
    const cases: [type: string, value: string, text: string][] = [
      ['INCLUDE', 'include:_spf.example.net', 'Servers that _spf.example.net allows'], ['MX', 'mx', 'Mail servers of example.com'], ['MX', '~mx:example.net', 'Mail servers of example.net'], ['MX', 'mx/24', 'Mail servers of example.com/24'], ['A', '+a', 'Servers of example.com'],
      ['A', 'a:a.example.net/28', 'Servers of a.example.net/28'], ['A', 'a.example.net', 'Servers of a.example.net'], ['A', 'MX.example.net', 'Servers of MX.example.net'], ['REDIRECT', 'redirect=_spf.example.net', 'The rules of _spf.example.net count instead'],
      ['EXISTS', 'exists:%{i}.example.net', 'Servers that %{i}.example.net answers for'], ['PTR', '?ptr', 'Servers whose name ends in example.com'], ['ALL', '-all', 'All other servers'], ['IP4', '192.0.2.0/24', '192.0.2.0/24'], ['IP6', 'a::1', 'a::1'],
    ];
    for (const [type, value, text] of cases) expect(spfWho({ type, value }, 'example.com'), value).toBe(text);
    expect(spfParts({ domain: 'example.com', components: [{ type: 'INCLUDE', value: 'include:x.example', nested: { domain: 'x.example', components: [{ type: 'MX', value: 'mx' }] } }] }).map((p) => spfWho(p, p.domain!))).toEqual(['Servers that x.example allows', 'Mail servers of x.example']);
    expect(spfWho({ type: 'ALL' }, 'example.com')).toBe('All other servers');
    expect(['pass', 'soft_fail', 'perm_error', undefined].map(spfResult)).toEqual(['May send', 'Suspicious', 'Broken', 'Unknown']);
  });
});
