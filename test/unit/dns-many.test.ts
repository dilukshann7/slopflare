import { describe, expect, it } from 'vitest';
import { batchLimit, bodies, changedMeanwhile, ownerOf, planMany, swap, type Deed, type Owners } from '../../src/renderer/src/lib/dns-many';
import type { DnsRecord } from '../../src/renderer/src/lib/types';

const ZONE = 'example.com';
const NOBODY: Owners = { workers: new Map(), mail: [] };
let n = 0;
const rec = (type: string, name: string, content: string, more: Partial<DnsRecord> = {}): DnsRecord => ({ id: `r${++n}`, type, name: name === '@' ? ZONE : `${name}.${ZONE}`, content, ttl: 1, proxied: false, proxiable: ['A', 'AAAA', 'CNAME'].includes(type), comment: null, ...more });
const plan = (deed: Deed, list: DnsRecord[], all = list, owners = NOBODY) => planMany(deed, list, all, owners, ZONE);
const told = ({ changes }: ReturnType<typeof plan>) => changes.map((c) => [c.record.name.replace(`.${ZONE}`, ''), c.patch, c.before, c.after]);
const why = ({ left }: ReturnType<typeof plan>) => left.map((l) => l.why);

describe('a text in a value', () => {
  it.each([
    ['203.0.113.10', '203.0.113.1', '198.51.100.7', '203.0.113.10', 0, 1],
    ['203.0.113.1', '203.0.113.1', '198.51.100.7', '198.51.100.7', 1, 0],
    ['203.0.113.10', '03.0.113.10', 'x', '203.0.113.10', 0, 1],
    ['v=spf1 ip4:203.0.113.1 ip4:203.0.113.10 ~all', '203.0.113.1', '198.51.100.7', 'v=spf1 ip4:198.51.100.7 ip4:203.0.113.10 ~all', 1, 1],
    ['mail.Old.example.net', 'old.example.net', 'new.example.net', 'mail.new.example.net', 1, 0],
    ['very-old.example.net', 'old.example.net', 'new.example.net', 'very-old.example.net', 0, 1],
    ['203.0.113.77', '203.0.113.', '198.51.100.', '198.51.100.77', 1, 0],
    ['a a a', 'a', 'aa', 'aa aa aa', 3, 0],
    ['2001:db8::1', '2001:db8::1', '2001:db8::9', '2001:db8::9', 1, 0],
    ['2001:db8::1:5', '2001:db8::1', '2001:db8::9', '2001:db8::1:5', 0, 1],
    ['v=spf1 ip6:2001:DB8::1/128 ip6:2001:db8::1:5 ip6:2001:db8::15 ~all', '2001:db8::1', '2001:db8::9', 'v=spf1 ip6:2001:db8::9/128 ip6:2001:db8::1:5 ip6:2001:db8::15 ~all', 1, 2],
    ['v=spf1 ip6:2001:db8::1 ip6:2001:db8::1:5 ~all', 'ip6:2001:db8::1', 'ip6:2001:db8::9', 'v=spf1 ip6:2001:db8::9 ip6:2001:db8::1:5 ~all', 1, 1],
    ['2001:db8::1', '::1', '::2', '2001:db8::1', 0, 1],
    ['host:2001:db8::1, 2001:db8::1', '2001:db8::1', '2001:db8::9', 'host:2001:db8::9, 2001:db8::9', 2, 0],
    ['2001:db8:1:2:3:4:5:6', 'db8:1:2:3:4:5:6', 'x', '2001:x', 1, 0],
    ['2001:db8:1::5', '2001:db8:1', '2001:db8:2', '2001:db8:2::5', 1, 0],
    ['2001:db8:1::5', '2001:db8:1::', '2001:db8:2::', '2001:db8:2::5', 1, 0],
    ['nothing', 'x', 'y', 'nothing', 0, 0],
    ['anything', '', 'y', 'anything', 0, 0],
  ])('is replaced as a whole word: %s, %s', (value, from, to, out, found, inside) => {
    expect(swap(value, from, to, false)).toEqual({ value: out, found, inside });
  });
  it('is taken letter by letter where that matters', () => {
    expect(swap('Token ABC', 'abc', 'x', true).found).toBe(0);
    expect(swap('Token ABC', 'abc', 'x', false).value).toBe('Token x');
  });
});

describe('replacing an old server address', () => {
  const deed: Deed = { kind: 'replace', from: '203.0.113.1', to: '198.51.100.7' };
  it('sends only the value, and shows it before and after', () => {
    const list = [rec('A', '@', '203.0.113.1', { proxied: true, comment: 'Web' }), rec('TXT', '@', '"v=spf1 ip4:203.0.113.1 ~all"'), rec('A', 'other', '192.0.2.1')];
    const p = plan(deed, list);
    expect(told(p)).toEqual([[ZONE, { content: '198.51.100.7' }, '203.0.113.1', '198.51.100.7'], [ZONE, { content: '"v=spf1 ip4:198.51.100.7 ~all"' }, '"v=spf1 ip4:203.0.113.1 ~all"', '"v=spf1 ip4:198.51.100.7 ~all"']]);
    expect(p.same).toBe(1);
  });
  it('sends all parts of a value that has parts', () => {
    const srv = rec('SRV', '_sip._tcp', '10 5 5060 sip.old.example', { data: { priority: 10, weight: 5, port: 5060, target: 'sip.old.example' } });
    const [change] = plan({ kind: 'replace', from: 'old.example', to: 'new.example' }, [srv]).changes;
    expect(change).toMatchObject({ patch: { type: 'SRV', data: { priority: 10, weight: 5, port: 5060, target: 'sip.new.example' } }, before: '10 5 5060 sip.old.example', after: '10 5 5060 sip.new.example' });
    expect(why(plan({ kind: 'replace', from: '5060', to: '5061' }, [srv]))).toEqual(['Numbers such as priority, weight and port are not replaced. Edit this record on its own.']);
    expect(why(plan({ kind: 'replace', from: 'old.exam', to: 'x' }, [srv]))[0]).toContain('part of a longer word');
  });
  it('leaves out a long text that Cloudflare has cut inside of the address', () => {
    const txt = (content: string) => why(plan(deed, [rec('TXT', '@', content)]))[0];
    const cut = 'The text lies over two parts of its value. Edit this record on its own.';
    // The first one is 203.0.113.10 in truth.
    expect(txt('"v=spf1 ip4:203.0.113.1" "0 ip4:203.0.113.1 ~all"')).toBe(cut);
    expect(txt('"v=spf1 ip4:203.0.113.1 ip4:203.0." "113.1 ~all"')).toBe(cut);
    expect(txt('"v=spf1 ip4:203.0.1" "13.10 ~all"')).toContain('part of a longer word');
    expect(told(plan(deed, [rec('TXT', '@', '"v=spf1 ip4:203.0.113.1 " "ip4:192.0.2.1 ~all"')]))[0][1]).toEqual({ content: '"v=spf1 ip4:198.51.100.7 " "ip4:192.0.2.1 ~all"' });
  });
  it('leaves out what would not work, and says why', () => {
    const list = [
      rec('A', 'a', '203.0.113.10'), rec('A', 'b', '203.0.113.1'), rec('A', 'b', '198.51.100.7'), rec('LOC', 'c', '203.0.113.1 N'),
      rec('TXT', 'd', '"ip4:203.0." "113.1"'),
    ];
    expect(why(plan(deed, list))).toEqual(['“203.0.113.1” is only a part of a longer word in it.', 'Another record is like this already.', 'The value of LOC records can only be changed with the API explorer.', 'The text lies over two parts of its value. Edit this record on its own.']);
    expect(why(plan({ kind: 'replace', from: '203.0.113.1', to: 'host.example' }, [list[1]]))).toEqual(['The result would be no IPv4 address.']);
    expect(why(plan({ kind: 'replace', from: 'old.example', to: '203.0.113.1' }, [rec('CNAME', 'w', 'old.example'), rec('MX', '@', 'old.example')]))).toEqual(['CNAME records need a name and not an address.', 'MX records need a name and not an address.']);
    expect(why(plan({ kind: 'replace', from: 'old.example', to: '' }, [rec('CNAME', 'w', 'old.example')]))).toEqual(['The result would not be complete.']);
  });
  it('never makes two records the same', () => {
    const list = [rec('A', 'b', '203.0.113.1'), rec('A', 'b', '203.0.113.2')];
    const p = plan({ kind: 'replace', from: '203.0.113.', to: '203.0.113.' }, list);
    expect(p).toMatchObject({ changes: [], left: [], same: 2 });
    const mx = [rec('MX', '@', 'mx1.old.example'), rec('MX', '@', 'mx1.new.example')];
    expect(plan({ kind: 'replace', from: 'old.example', to: 'new.example' }, mx).changes).toEqual([]);
  });
});

describe('proxy and TTL', () => {
  it('leave out records that cannot be like that', () => {
    const list = [rec('A', 'a', '192.0.2.1'), rec('CNAME', 'b', 'x.example', { proxied: true }), rec('MX', '@', 'mail.example'), rec('A', 'lan', '10.0.0.1', { proxiable: false })];
    expect(plan({ kind: 'proxy', on: true }, list)).toMatchObject({ same: 1, changes: [{ patch: { proxied: true }, before: 'DNS only', after: 'Proxied' }], left: [{ why: 'MX records cannot be proxied.' }, { why: 'Cloudflare cannot proxy this record.' }] });
    expect(plan({ kind: 'ttl', ttl: 300 }, list)).toMatchObject({ left: [{ why: 'Proxied records always have an automatic TTL.' }], changes: [{ patch: { ttl: 300 }, before: 'Auto', after: '5 min' }, {}, {}] });
    expect(plan({ kind: 'ttl', ttl: 1 }, list).same).toBe(3);
  });
  it('name addresses of which only some are proxied', () => {
    const list = [rec('A', 'a', '192.0.2.1', { proxied: true }), rec('AAAA', 'a', '2001:db8::1', { proxied: true }), rec('A', 'b', '192.0.2.2', { proxied: true })];
    expect(plan({ kind: 'proxy', on: false }, [list[0], list[2]], list).mixed).toEqual([`a.${ZONE}`]);
    expect(plan({ kind: 'proxy', on: false }, list).mixed).toEqual([]);
  });
});

describe('records that belong to something else', () => {
  const owners: Owners = { workers: new Map([[`api.${ZONE}`, 'api-gateway']]), mail: [{ type: 'MX', name: '@', content: 'route1.mx.cloudflare.net' }, { type: 'TXT', name: ZONE, content: 'v=spf1 include:_spf.mx.cloudflare.net ~all' }] };
  const list = [rec('AAAA', 'api', '100::', { proxied: true }), rec('CNAME', 'nas', 'c1d2.cfargotunnel.com', { proxied: true }), rec('MX', '@', 'route1.mx.cloudflare.net'), rec('TXT', '@', '"v=spf1 include:_spf.mx.cloudflare.net ~all"'), rec('A', 'x', '192.0.2.1', { locked: true })];
  it('are left out and named', () => {
    const p = plan({ kind: 'delete' }, [...list, rec('TXT', 'api', 'mine'), rec('MX', '@', 'mail.example')], undefined, owners);
    expect(why(p).map((w) => w.match(/Worker api-gateway|tunnel|Email routing|Cloudflare manages/)?.[0])).toEqual(['Worker api-gateway', 'tunnel', 'Email routing', 'Email routing', 'Cloudflare manages']);
    expect(p.changes.map((c) => c.record.content)).toEqual(['mine', 'mail.example']);
  });
  it('are free while email routing is off', () => expect(ownerOf(list[2], NOBODY, ZONE)).toBeUndefined());
  it('are found for domains in other letters', () => expect(ownerOf({ ...list[2], name: 'xn--mnchen-3ya.de' }, owners, 'münchen.de')).toContain('Email routing'));
});

describe('sending', () => {
  it('takes as many records at once as the plan allows', () => {
    expect(['Free Website', 'Pro Website', 'Business Website', 'Enterprise Website', 'Something new'].map(batchLimit)).toEqual([200, 3500, 3500, 3500, 200]);
    const list = Array.from({ length: 5 }, (_, i) => rec('A', `n${i}`, `192.0.2.${i}`));
    const ids = list.map((r) => ({ id: r.id }));
    expect(bodies(plan({ kind: 'delete' }, list).changes, { kind: 'delete' }, 2)).toEqual([{ deletes: ids.slice(0, 2) }, { deletes: ids.slice(2, 4) }, { deletes: ids.slice(4) }]);
    const ttl: Deed = { kind: 'ttl', ttl: 60 };
    expect(bodies(plan(ttl, list).changes, ttl, 200)).toEqual([{ patches: ids.map((i) => ({ ...i, ttl: 60 })) }]);
  });
  it('stops if a record is not as it was shown', () => {
    const list = [rec('A', 'a', '192.0.2.1'), rec('A', 'b', '192.0.2.2'), rec('A', 'c', '192.0.2.3')];
    const now = [{ ...list[0], comment: 'only a comment' }, { ...list[1], content: '192.0.2.9' }];
    expect(changedMeanwhile(list, now).map((r) => r.name)).toEqual([`b.${ZONE}`, `c.${ZONE}`]);
  });
});
