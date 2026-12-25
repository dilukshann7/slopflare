import { describe, expect, it } from 'vitest';
import { batches, changeOf, CSV_COLUMNS, csvRow, fromCsv, fromRecord, fullName, parseCsv, shortName } from '../../src/renderer/src/lib/dns';
import { toCsv } from '../../src/renderer/src/lib/resource';
import type { DnsRecord } from '../../src/renderer/src/lib/types';

const zone = 'example.com';
const rec = (type: string, name: string, rest: Partial<DnsRecord>): DnsRecord => ({ id: `${type}-${name}`, type, name, ttl: 1, ...rest });

const all: DnsRecord[] = [
  rec('A', zone, { content: '203.0.113.10', proxied: true, comment: 'Main, "old" server' }),
  rec('MX', zone, { content: 'mail.example.com', priority: 0, ttl: 3600 }),
  rec('TXT', zone, { content: '"v=spf1 include:_spf.example.net ~all"' }),
  rec('TXT', `eq.${zone}`, { content: '=1+1' }),
  rec('SRV', `_sip._tcp.${zone}`, { content: '5 5060 sip.example.com', data: { priority: 10, weight: 5, port: 5060, target: 'sip.example.com' }, ttl: 300 }),
  rec('CAA', zone, { content: '0 issue "letsencrypt.org"', data: { flags: 0, tag: 'issue', value: 'letsencrypt.org; validationmethods=dns-01' } }),
];
const csv = toCsv([CSV_COLUMNS, ...all.map(csvRow)]);

describe('records of a domain with other letters', () => {
  // Cloudflare names the domain in its own letters, but its records in ASCII.
  const own = 'münchen.de', plain = 'xn--mnchen-3ya.de', list = [rec('A', plain, { content: '192.0.2.1' }), rec('A', `www.${plain}`, { content: '192.0.2.1' })];
  it('are shown by their short name and get the full one back', () => {
    expect(list.map((r) => shortName(r.name, own))).toEqual(['@', 'www']);
    for (const [name, full] of [['@', plain], ['', plain], [own, plain], ['Www', `Www.${plain}`], [`www.${plain}`, `www.${plain}`], [`www.${own}`, `www.${plain}`], ['büro', `xn--bro-hoa.${plain}`]]) expect(fullName(name, own), name).toBe(full);
    // What is no name must not become another one. Cloudflare refuses it.
    for (const wrong of ['jörg@example.com', 'https://www.münchen.de', 'büro/1']) expect(fullName(wrong, own)).toBe(`${wrong}.${plain}`);
    expect(changeOf(list[1], { ...fromRecord(list[1], own), name: `shop.${plain}` }, own)).toEqual({ name: `shop.${plain}` });
  });
  it('are known when a file with them is imported', () => {
    expect(fromCsv(`type,name,content\nA,www,192.0.2.1\nA,www.${plain},192.0.2.1\nA,${own},192.0.2.1\nA,shop,192.0.2.2`, own, list)).toMatchObject({ known: 3, records: [{ name: `shop.${plain}` }], problems: [] });
  });
});

describe('DNS records as CSV', () => {
  it('reads quotes, line breaks and other separators', () => {
    expect(parseCsv('\uFEFFa,b\r\n"1,""2""","x\ny"')).toEqual([['a', 'b'], ['1,"2"', 'x\ny']]);
    expect(parseCsv('a;b;c\n1;2,5;3')).toEqual([['a', 'b', 'c'], ['1', '2,5', '3']]);
  });
  it('gets back what it exported', () => {
    const { records, problems } = fromCsv(csv, zone, []);
    expect(problems).toEqual([]);
    expect(records).toEqual([
      { type: 'A', name: zone, content: '203.0.113.10', ttl: 1, proxied: true, comment: 'Main, "old" server' },
      { type: 'MX', name: zone, content: 'mail.example.com', priority: 0, ttl: 3600, comment: '' },
      { type: 'TXT', name: zone, content: '"v=spf1 include:_spf.example.net ~all"', ttl: 1, comment: '' },
      { type: 'TXT', name: `eq.${zone}`, content: '=1+1', ttl: 1, comment: '' },
      { type: 'SRV', name: `_sip._tcp.${zone}`, data: { priority: 10, weight: 5, port: 5060, target: 'sip.example.com' }, ttl: 300, comment: '' },
      { type: 'CAA', name: zone, data: { flags: 0, tag: 'issue', value: 'letsencrypt.org; validationmethods=dns-01' }, ttl: 1, comment: '' },
    ]);
  });
  it('leaves out records that exist, and repeated lines', () => {
    expect(fromCsv(csv, zone, all)).toEqual({ records: [], changes: [], problems: [], known: 6, beside: [], clash: [] });
    expect(fromCsv('type,name,content\nTXT,@,v=spf1 include:_spf.example.net ~all\nA,www,192.0.2.1\nA,www,192.0.2.1', zone, all)).toMatchObject({ records: [{ name: `www.${zone}`, proxied: false }], known: 2 });
  });
  it('names the lines that it cannot use', () => {
    const { records, problems } = fromCsv('Type,Name,Content,TTL\nA,www,300.1.1.1,\nLOC,@,x,\n\n,a,b,\nA,ok,192.0.2.1,5\nA,fine,192.0.2.1,auto', zone, []);
    expect(records).toHaveLength(1);
    expect(problems.map((p) => p.split(':')[0])).toEqual(['Line 2', 'Line 3', 'Line 5', 'Line 6']);
    expect(fromCsv('host,ip\na,b', zone, []).problems[0]).toContain('type, name, content');
  });
  it('splits large changes', () => expect(batches(Array.from({ length: 401 }, (_, i) => i)).map((b) => b.length)).toEqual([200, 200, 1]));
});
