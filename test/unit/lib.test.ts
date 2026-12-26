import { describe, expect, it } from 'vitest';
import rows from '../../src/renderer/src/data/endpoints.json';
import { emptyForm, formError, fromRecord, fullName, shortName, toBody } from '../../src/renderer/src/lib/dns';
import { fill, params, parseEndpoints, search } from '../../src/renderer/src/lib/endpoints';
import { ago, axisNum, bytes, country, lines, niceMax, num, percent, ttl } from '../../src/renderer/src/lib/format';
import { changesData, quoteIdent } from '../../src/renderer/src/lib/sql';

const zone = 'example.com';

describe('dns', () => {
  it.each([['@', zone], ['', zone], [zone, zone], ['www', `www.${zone}`], [`www.${zone}`, `www.${zone}`], [`www.${zone}.`, `www.${zone}`], ['notexample.com', `notexample.com.${zone}`]])('expands %s', (name, full) => expect(fullName(name, zone)).toBe(full));
  it('shortens names of this zone only', () => {
    expect(shortName(zone, zone)).toBe('@');
    expect(shortName(`a.b.${zone}`, zone)).toBe('a.b');
    expect(shortName('notexample.com', zone)).toBe('notexample.com');
  });
  it('forces an automatic TTL on proxied records', () => {
    expect(toBody({ ...emptyForm('A'), name: 'www', content: ' 1.2.3.4 ', ttl: 300, proxied: true }, zone)).toEqual({ type: 'A', name: `www.${zone}`, content: '1.2.3.4', ttl: 1, proxied: true, comment: '' });
  });
  it('sends SRV parts as numbers inside data', () => {
    const form = { ...emptyForm('SRV'), name: '_sip._tcp' };
    form.data = { ...form.data, port: '5060', target: 'sip.example.com' };
    expect(formError(form)).toBeNull();
    const body = toBody(form, zone);
    expect(body.data).toEqual({ priority: 10, weight: 5, port: 5060, target: 'sip.example.com' });
    expect(body).not.toHaveProperty('content');
    expect(body).not.toHaveProperty('proxied');
  });
  it('puts MX priority at the top level', () => expect(toBody({ ...emptyForm('MX'), name: '@', content: 'mx.example.com', priority: '5' }, zone)).toMatchObject({ priority: 5, content: 'mx.example.com' }));
  it('never sends a value for types it cannot edit', () => {
    const form = fromRecord({ id: '1', type: 'LOC', name: zone, content: 'x', data: { size: 1 }, ttl: 300 }, zone);
    expect(Object.keys(toBody(form, zone)).sort()).toEqual(['comment', 'name', 'ttl', 'type']);
  });
  it('validates values', () => {
    expect(formError({ ...emptyForm('A'), content: '300.1.1.1' })).toBeTruthy();
    expect(formError({ ...emptyForm('A'), content: '10.0.0.1' })).toBeNull();
    expect(formError({ ...emptyForm('AAAA'), content: '10.0.0.1' })).toBeTruthy();
    expect(formError({ ...emptyForm('AAAA'), content: '2001:db8::1' })).toBeNull();
    expect(formError({ ...emptyForm('MX'), content: 'mx', priority: '-1' })).toBeTruthy();
    expect(formError(emptyForm('CAA'))).toContain('required');
  });
});

describe('sql', () => {
  it.each(['SELECT 1', ' select * from t;', 'EXPLAIN DELETE FROM t', 'PRAGMA table_info(t)', "SELECT 'x; DROP TABLE t'", '-- DROP TABLE t\nSELECT 1', 'WITH a AS (SELECT 1) SELECT * FROM a', 'SELECT "update" FROM t', '', 'PRAGMA table_list', 'pragma main.quick_check;', 'PRAGMA foreign_keys'])('reads: %s', (sql) => expect(changesData(sql)).toBe(false));
  it.each(['DROP TABLE t', 'SELECT 1; delete from t', 'WITH a AS (SELECT 1) DELETE FROM t', 'PRAGMA foreign_keys = OFF', '/* hi */ UPDATE t SET a=1', 'INSERT INTO t VALUES (1)', 'VACUUM', 'PRAGMA optimize', 'pragma main.optimize;', 'PRAGMA incremental_vacuum', 'PRAGMA foreign_keys(0)'])('changes: %s', (sql) => expect(changesData(sql)).toBe(true));
  it('quotes identifiers', () => expect(quoteIdent('a"b')).toBe('"a""b"'));
});

describe('format', () => {
  it('formats numbers', () => {
    expect([num(0), num(1284), num(12_900), num(undefined)]).toEqual(['0', '1,284', '12.9K', '\u2013']);
    expect([bytes(0), bytes(999), bytes(1500), bytes(999_999), bytes(4.2e9)]).toEqual(['0 B', '999 B', '1.5 kB', '1 MB', '4.2 GB']);
    expect([percent(1, 4), percent(0, 0), percent(1, 100_000)]).toEqual(['25%', '\u2013', '<0.1%']);
    expect([ttl(1), ttl(300), ttl(3600), ttl(86_400)]).toEqual(['Auto', '5 min', '1 hr', '1 d']);
  });
  it('formats ages', () => {
    const now = Date.parse('2026-01-10T00:00:00Z');
    expect([ago('2026-01-09T23:59:58Z', now), ago('2026-01-09T21:00:00Z', now), ago('2025-01-01T00:00:00Z', now), ago('2026-01-10T02:00:00Z', now), ago(null)]).toEqual(['now', '3h ago', '12mo ago', 'in 2h', '\u2013']);
  });
  it('picks axis limits at or above the data', () => {
    for (const v of [0.3, 1, 7, 99, 100, 101, 2400, 1e6]) expect(niceMax(v)).toBeGreaterThanOrEqual(v);
    expect([0, 1, 3, 9, 10, 101, 2400, 7900].map(niceMax)).toEqual([2, 2, 4, 10, 10, 200, 4000, 8000]);
    expect([axisNum(5000, 10_000), axisNum(4000, 8000), axisNum(0, 1e6)]).toEqual(['5K', '4,000', '0']);
  });
  it('splits lists and names countries', () => {
    expect(lines(' a\nb, a\n\n')).toEqual(['a', 'b']);
    expect([country('LK'), country('T1'), country('XX'), country('')]).toEqual(['Sri Lanka', 'Tor network', 'Unknown', 'Unknown']);
  });
});

describe('endpoint catalog', () => {
  const all = parseEndpoints(rows as string[][]);
  it('has unique, usable entries', () => {
    expect(all.length).toBeGreaterThan(2000);
    expect(new Set(all.map((e) => `${e.method} ${e.path}`)).size).toBe(all.length);
    expect(all.every((e) => e.path.startsWith('/'))).toBe(true);
  });
  it('finds and fills endpoints', () => {
    expect(search(all, 'get zones dns_records export', 5).items[0].path).toBe('/zones/{zone_id}/dns_records/export');
    expect(params('/a/{x}/b/{y}/{x}')).toEqual(['x', 'y']);
    expect(fill('/a/{x}/{y}', { x: 'p/q', y: '1' })).toBe('/a/p%2Fq/1');
  });
});
