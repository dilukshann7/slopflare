import { describe, expect, it } from 'vitest';
import { fileInput, withFile, type Schema } from '../../src/renderer/src/lib/ai';
import { changeOf, CSV_COLUMNS, csvRow, fromCsv, fromRecord, fullName, shortName } from '../../src/renderer/src/lib/dns';
import { toCsv } from '../../src/renderer/src/lib/resource';
import type { DnsRecord } from '../../src/renderer/src/lib/types';

const zone = 'example.com';
const record = (id: string, type: string, name: string, content: string, more: Partial<DnsRecord> = {}): DnsRecord => ({ id, type, name: name === '@' ? zone : `${name}.${zone}`, content, ttl: 1, proxied: false, proxiable: true, ...more }) as DnsRecord;
const all = [
  record('a1', 'A', 'www', '192.0.2.1', { proxied: true, comment: 'Web server' }),
  record('m1', 'MX', '@', 'mail.example.net', { priority: 10, ttl: 3600 }),
  record('t1', 'TXT', '@', '"v=spf1 -all"'),
  record('s1', 'SRV', '_sip._tcp', '10 5 5060 sip.example.com', { data: { priority: 10, weight: 5, port: 5060, target: 'sip.example.com' } }),
  record('c1', 'CNAME', 'docs', 'docs.example.net'),
];
const file = (...lines: string[]) => fromCsv([CSV_COLUMNS.join(','), ...lines].join('\n'), zone, all);

describe('names of DNS records', () => {
  it.each(['example.com', 'www.example.com', 'a.b.example.com', 'example.com.example.com', 'www.example.com.example.com', 'notexample.com.example.com'])('keeps %s when it is shown short and saved again', (name) => {
    expect(fullName(shortName(name, zone), zone)).toBe(name);
  });
  it('shortens what cannot be mistaken for another name', () => expect(['example.com', 'www.example.com', 'notexample.com.example.com', 'www.example.com.example.com'].map((n) => shortName(n, zone))).toEqual(['@', 'www', 'notexample.com', 'www.example.com.example.com']));
});

describe('editing a DNS record', () => {
  const change = (r: DnsRecord, patch: object) => changeOf(r, { ...fromRecord(r, zone), ...patch }, zone);
  it('sends only what was changed', () => {
    expect(change(all[0], { content: '192.0.2.9' })).toEqual({ content: '192.0.2.9' });
    expect(change(all[1], { priority: '20', comment: 'Mail' })).toEqual({ priority: 20, comment: 'Mail' });
    expect(change(all[3], { data: { priority: '10', weight: '5', port: '5061', target: 'sip.example.com' } })).toEqual({ type: 'SRV', data: { priority: 10, weight: 5, port: 5061, target: 'sip.example.com' } });
  });
  it('sends nothing when nothing was changed', () => all.forEach((r) => expect(change(r, {})).toBeNull()));
});

describe('importing DNS records from CSV', () => {
  it('changes a record by its ID instead of adding a second one', () => {
    expect(file('A,www,192.0.2.2,,auto,true,Web server,a1')).toMatchObject({ records: [], changes: [{ id: 'a1', content: '192.0.2.2' }], known: 0, problems: [] });
  });
  it('changes nothing when an exported file comes back untouched', () => {
    expect(fromCsv(toCsv([CSV_COLUMNS, ...all.map(csvRow)]), zone, all)).toEqual({ records: [], changes: [], known: all.length, problems: [], beside: [], clash: [] });
  });
  it('leaves alone what the file does not say', () => {
    const { changes } = fromCsv('id,type,name,content\nm1,MX,@,mail2.example.net', zone, all);
    expect(changes).toEqual([{ id: 'm1', content: 'mail2.example.net' }]);
    expect(file('A,www,192.0.2.1,,,,,a1').changes).toEqual([{ id: 'a1', comment: '' }]);
  });
  it('adds lines without an ID, or with one of another domain', () => {
    const { records, changes } = file('A,new,192.0.2.7,,auto,false,,', 'A,other,192.0.2.8,,auto,false,,zz');
    expect([records.map((r) => r.name), changes]).toEqual([['new.example.com', 'other.example.com'], []]);
  });
  it('points out names that would have two values', () => {
    expect(file('A,www,192.0.2.2,,auto,false,,')).toMatchObject({ beside: ['www.example.com'], clash: [], problems: [] });
    expect(file('A,docs,192.0.2.2,,auto,false,,', 'CNAME,www,x.example.net,,auto,false,,')).toMatchObject({ beside: [], clash: ['docs.example.com', 'www.example.com'] });
    expect(file('A,pair,192.0.2.2,,auto,false,,', 'A,pair,192.0.2.3,,auto,false,,')).toMatchObject({ beside: [], clash: [] });
  });
  it('takes a value that a changed record gives up', () => {
    expect(file('A,www,192.0.2.1,,auto,false,,', 'A,www,192.0.2.2,,auto,true,Web server,a1')).toMatchObject({ changes: [{ id: 'a1', content: '192.0.2.2' }], records: [{ content: '192.0.2.1' }], known: 0 });
  });
  it('refuses what it cannot understand', () => {
    expect(file('CNAME,www,x.example.net,,,,,a1', 'A,x,192.0.2.4,,auto,maybe,,', 'A,www,192.0.2.5,,,,,a1').problems.map((p) => p.split(':')[0])).toEqual(['Line 2', 'Line 3', 'Line 4']);
  });
  it('does not guess which of two lines with the same ID is the copy', () => {
    const { changes, problems, known } = file('A,www,192.0.2.1,,auto,true,Web server,a1', 'A,www2,192.0.2.1,,auto,true,Web server,a1');
    expect([changes, known, problems]).toEqual([[], 1, ['Line 3: Another line has the same ID. Remove the ID to add a new record.']]);
  });
});

describe('models that take a file', () => {
  const list: Schema = { type: 'array', items: { type: 'number' } };
  const object = (properties: Record<string, Schema>, required: string[] = []): Schema => ({ type: 'object', properties, required });
  it.each<[string, Schema | undefined, ReturnType<typeof fileInput>]>([
    ['a list of numbers beside a plain file', { oneOf: [{ type: 'string', format: 'binary' }, object({ audio: list }, ['audio'])] }, { name: 'audio', as: 'numbers' }],
    ['Base64 text', object({ audio: { anyOf: [{ type: 'string', description: 'Base64 encoded value of the audio data.' }, object({ body: { type: 'object' } })] } }, ['audio']), { name: 'audio', as: 'base64' }],
    ['a stream', object({ audio: object({ body: { type: 'object' }, contentType: { type: 'string' } }, ['body']) }, ['audio']), 'other'],
    ['an address of a picture', object({ image: { type: 'string', description: 'URL' } }), null],
    ['text', object({ text: { type: 'string' } }, ['text']), null],
    ['nothing that is known', undefined, null],
  ])('knows %s', (_name, schema, expected) => expect(fileInput(schema)).toEqual(expected));

  it('writes the bytes into the request', () => {
    const bytes = new Uint8Array(70_000).map((_, i) => i % 256);
    const numbers = JSON.parse(withFile({ audio: 'old', language: 'en' }, { name: 'audio', as: 'numbers' }, bytes));
    expect(numbers.language).toBe('en');
    expect(numbers.audio).toEqual([...bytes]);
    const text = JSON.parse(withFile({}, { name: 'image', as: 'base64' }, bytes));
    expect(Buffer.from(text.image, 'base64').equals(Buffer.from(bytes))).toBe(true);
  });
});
