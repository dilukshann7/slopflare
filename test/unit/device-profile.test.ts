import { describe, expect, it } from 'vitest';
import { block, holds, meet, tidy, toText, without } from '../../src/renderer/src/lib/cidr';
import { changes, DEFAULT_DOMAINS, DEFAULT_ENTRIES, domainEffects, domainProblem, effects, entriesBody, entryOf, entryProblem, fallbackBody, openWay, pairs, policiesIn, readTags, sameList, span, tagsText, unreached, wayOf, type Entry } from '../../src/renderer/src/lib/device-profile';

const b = (text: string) => block(text)!, at = (...list: string[]): Entry[] => list.map((address) => ({ address }));

describe('ranges of addresses', () => {
  it('are read and written as everybody writes them', () => {
    for (const text of ['10.0.0.0/8', '0.0.0.0/0', '255.255.255.255/32', '2001:db8::/32', '::/0', '::1/128', 'fe80::/10', '2001:db8:0:1::/64', '1:2:3:4:5:6:7:8/128', '1::2:0:0:3/128']) expect(toText(b(text))).toBe(text);
    expect([tidy('10.1.2.3/8'), tidy('192.0.2.7'), tidy('2001:DB8:0:0:0:0:0:1'), tidy('::ffff:192.0.2.1')]).toEqual(['10.0.0.0/8', '192.0.2.7/32', '2001:db8::1/128', '::ffff:c000:201/128']);
    for (const wrong of ['', '10.0.0', '10.0.0.256', '10.0.0.0/33', '10.0.0.0/8/8', '1::2::3', ':::', 'g::1', '1:2:3', 'example.com', '10.0.0.0/', '1:2:3:4:5:6:7:8:9']) expect(block(wrong), wrong).toBeNull();
  });
  it('hold and meet each other', () => {
    expect([holds(b('10.0.0.0/8'), b('10.9.0.0/16')), holds(b('10.9.0.0/16'), b('10.0.0.0/8')), holds(b('::/0'), b('10.0.0.0/8'))]).toEqual([true, false, false]);
    expect([meet(b('10.9.0.0/16'), b('10.0.0.0/8')), meet(b('10.0.0.0/9'), b('10.128.0.0/9'))]).toEqual([true, false]);
  });
  it('leave as few pieces as possible around a hole', () => {
    expect(without(b('10.0.0.0/8'), b('10.0.0.0/16')).map(toText)).toEqual(['10.1.0.0/16', '10.2.0.0/15', '10.4.0.0/14', '10.8.0.0/13', '10.16.0.0/12', '10.32.0.0/11', '10.64.0.0/10', '10.128.0.0/9']);
    expect(without(b('10.0.0.0/16'), b('10.0.0.0/8'))).toEqual([]);
    expect(without(b('192.168.0.0/16'), b('10.0.0.0/8')).map(toText)).toEqual(['192.168.0.0/16']);
    const left = without(b('fd00::/8'), b('fd12:3456::/32'));
    expect(left).toHaveLength(24);
    expect(left.some((x) => meet(x, b('fd12:3456::/32')))).toBe(false);
  });
});

describe('split tunnels', () => {
  it('know which of the two lists counts', () => expect([wayOf(DEFAULT_ENTRIES, []), wayOf([], at('10.0.0.0/8')), wayOf(undefined, undefined), wayOf(null, at('10.0.0.0/8'))]).toEqual(['exclude', 'include', 'exclude', 'include']));
  it('take IP ranges and domains', () => {
    for (const fine of ['10.0.0.0/8', '192.0.2.7', 'files.example.com', '*.example.com', '2001:db8::/32']) expect(entryProblem(fine, []), fine).toBeNull();
    for (const [wrong, part] of [['', 'Enter'], ['10.0.0.1/8', 'Write 10.0.0.0/8'], ['10.0.0.999', 'not an IP'], ['example', 'neither'], ['https://example.com', 'https'], ['a b.example', 'neither']]) expect(entryProblem(wrong, []), wrong).toContain(part);
    expect(entryProblem('10.0.0.0/8', at('10.0.0.0/8'))).toContain('already');
    const list = at('10.0.0.0/8');
    expect(entryProblem('10.0.0.0/8', list, list[0])).toBeNull();
    expect([entryOf(' 192.0.2.7 ', ''), entryOf('Files.Example.com', ' Shared ')]).toEqual([{ address: '192.0.2.7/32' }, { host: 'files.example.com', description: 'Shared' }]);
  });
  it('send all entries, without what is empty', () => {
    expect(entriesBody([{ address: '10.0.0.0/8', description: null }, { host: 'a.example', description: 'x', later: 1 } as Entry])).toEqual([{ address: '10.0.0.0/8' }, { host: 'a.example', description: 'x' }]);
    expect(fallbackBody([{ suffix: 'corp', dns_server: [], description: '' }, { suffix: 'a.example', dns_server: ['10.0.0.53'] }])).toEqual([{ suffix: 'corp' }, { suffix: 'a.example', dns_server: ['10.0.0.53'] }]);
  });
  it('see when somebody else changed the list, whatever its order', () => {
    expect(sameList([{ address: 'a', description: 'x' }, { address: 'b' }], [{ address: 'b' }, { description: 'x', address: 'a' }])).toBe(true);
    expect(sameList([{ address: 'a' }], [{ address: 'a', description: 'x' }])).toBe(false);
    expect(changes(at('a', 'b'), at('b', 'c'))).toEqual({ added: at('c'), removed: at('a') });
  });
  it('say what a change means', () => {
    const levels = (way: 'exclude' | 'include', before: Entry[], after: Entry[]) => effects(way, before, after).map((e) => e.level);
    expect(effects('exclude', DEFAULT_ENTRIES, [...DEFAULT_ENTRIES, { address: '0.0.0.0/0' }])[0]).toMatchObject({ level: 'bad', text: expect.stringContaining('Everything goes past Cloudflare') });
    expect(levels('exclude', [], at('0.0.0.0/1', '128.0.0.0/1'))).toEqual(['bad']);
    expect(effects('exclude', DEFAULT_ENTRIES, DEFAULT_ENTRIES.filter((e) => e.address !== '192.168.0.0/16'))[0].text).toContain('printers');
    expect(levels('exclude', DEFAULT_ENTRIES, DEFAULT_ENTRIES.filter((e) => e.address !== '169.254.0.0/16'))).toEqual(['bad']);
    expect(levels('include', at('10.0.0.0/8'), [])).toEqual(['bad']);
    expect(effects('include', at('10.0.0.0/8'), at('10.0.0.0/8', '172.16.0.0/12'))[0].text).toContain('goes through Cloudflare');
    expect(effects('exclude', [{ address: '10.0.0.0/8' }], [{ address: '10.0.0.0/8', description: 'x' }])).toEqual([]);
    // Cutting a range into pieces changes only what lies between them.
    expect(effects('exclude', DEFAULT_ENTRIES, openWay('exclude', DEFAULT_ENTRIES, '10.8.0.0/24'))).toEqual([{ level: 'warn', text: expect.stringMatching(/^10\.8\.0\.0\/24: this traffic then goes through Cloudflare/) }]);
    expect(effects('include', at('10.0.0.0/8'), at('10.0.0.0/9', '10.128.0.0/9'))).toEqual([]);
    expect(effects('exclude', [{ host: 'a.example' }], [{ host: 'b.example' }]).map((e) => e.text.split(':')[0])).toEqual(['b.example', 'a.example']);
  });
  it('find private networks that nobody reaches, and make a way', () => {
    const routes = ['10.0.0.0/16', '172.31.0.0/24', '203.0.113.0/24', 'odd'];
    expect(unreached('exclude', DEFAULT_ENTRIES, routes)).toEqual([{ route: '10.0.0.0/16', whole: true, outside: ['10.0.0.0/8'] }, { route: '172.31.0.0/24', whole: true, outside: ['172.16.0.0/12'] }]);
    const open = openWay('exclude', DEFAULT_ENTRIES, '10.0.0.0/16');
    expect(unreached('exclude', open, ['10.0.0.0/16'])).toEqual([]);
    expect(open.map((e) => e.address)).toContain('10.128.0.0/9');
    expect(open).toHaveLength(DEFAULT_ENTRIES.length + 7);
    expect(unreached('include', at('192.0.2.0/24'), ['10.0.0.0/16'])).toEqual([{ route: '10.0.0.0/16', whole: true, outside: [] }]);
    expect(unreached('include', openWay('include', [], '10.0.0.0/16'), ['10.0.0.0/16'])).toEqual([]);
  });
  it('tell a part that somebody keeps outside on purpose from a network that nobody reaches', () => {
    expect(unreached('exclude', at('10.0.4.0/24'), ['10.0.0.0/8'])).toEqual([{ route: '10.0.0.0/8', whole: false, outside: ['10.0.4.0/24'] }]);
    expect(unreached('exclude', at('10.0.0.0/9', '10.128.0.0/9'), ['10.0.0.0/8'])).toEqual([{ route: '10.0.0.0/8', whole: true, outside: ['10.0.0.0/9', '10.128.0.0/9'] }]);
    expect(unreached('include', at('10.0.0.0/9', '10.128.0.0/9'), ['10.0.0.0/8'])).toEqual([]);
    expect(unreached('include', at('10.0.0.0/9'), ['10.0.0.0/8'])).toEqual([{ route: '10.0.0.0/8', whole: false, outside: ['10.128.0.0/9'] }]);
  });
});

describe('local domains', () => {
  it('are checked', () => {
    expect([domainProblem('corp.example.com', ['10.0.0.53'], []), domainProblem('lan', [], [])]).toEqual([null, null]);
    expect(domainProblem('*.example.com', [], [])).toContain('not a domain');
    expect(domainProblem('corp', [], DEFAULT_DOMAINS)).toContain('already');
    expect(domainProblem('a.example', ['dns.example'], [])).toContain('not an IP');
    expect(domainProblem('a.example', Array.from({ length: 9 }, (_, i) => `10.0.0.${i + 1}`), [])).toContain('eight');
  });
  it('say what a change means', () => {
    expect(domainEffects(DEFAULT_DOMAINS, [...DEFAULT_DOMAINS, { suffix: 'com' }])[0]).toMatchObject({ level: 'bad' });
    expect(domainEffects([], [{ suffix: 'corp.example.com' }])).toMatchObject([{ level: 'warn' }]);
    expect(domainEffects(DEFAULT_DOMAINS, DEFAULT_DOMAINS.slice(1))[0].text).toContain('intranet: Gateway answers');
  });
});

describe('devices', () => {
  it('show what was wanted and found in words', () => {
    expect(pairs({ operating_system: 'windows', requireAll: true, checkDisks: ['C', 'D'], os_version_extra: '', nested: { a: 1 } })).toEqual([['System', 'windows'], ['All disks', 'Yes'], ['Disks', 'C, D'], ['Update build', 'Nothing'], ['Nested', 'A: 1']]);
    expect(pairs({ connection_id: 'c', compliance_status: 'compliant' })).toEqual([['Compliance status', 'compliant']]);
    expect([pairs(null), pairs('x')]).toEqual([[], [['Value', 'x']]]);
  });
  it('have tags, one per line', () => {
    expect(tagsText({ location: 'warehouse', kiosk: '' })).toBe('location=warehouse\nkiosk=');
    expect(readTags('location = warehouse\n\n a=b=c')).toEqual({ tags: { location: 'warehouse', a: 'b=c' } });
    expect(readTags('kiosk').problem).toContain('name=value');
    expect(readTags('a=1\na=2').problem).toContain('twice');
  });
  it('are used by policies, each of which counts once', () => { expect(policiesIn({ wiki: ['p', 'q'], mail: ['p'], old: null })).toEqual(['p', 'q']); expect(policiesIn(undefined)).toEqual([]); });
  it('have times in words', () => expect([span(0), span(60), span(180), span(3600), span(86_400), span(90)]).toEqual(['Never', '1 minute', '3 minutes', '1 hour', '1 day', '90 seconds']));
});
