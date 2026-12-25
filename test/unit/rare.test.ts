import { describe, expect, it } from 'vitest';
import { brand } from '../../src/renderer/src/data/brand';
import { knownNetworks, nameservers, servers } from '../../src/renderer/src/data/more';
import { keyless } from '../../src/renderer/src/data/network';
import { canPay, crawlRequest, priceText, readPrice } from '../../src/renderer/src/lib/crawl';
import { readEmails } from '../../src/renderer/src/lib/ct';
import { editBody, toForm, type Row } from '../../src/renderer/src/lib/resource';
import { matches, WATCHED } from '../mock/rare.mjs';

describe('prices of pay per crawl', () => {
  it('are read and shown exactly', () => {
    for (const [text, price] of [['0.001', 100_000], ['0.01', 1_000_000], ['0.1', 10_000_000], ['1', 100_000_000], ['1.5', 150_000_000], ['0.010000', 1_000_000], ['9999.999', 999_999_900_000]] as const) expect(readPrice(text), text).toBe(price);
    for (const price of [100_000, 1_000_000, 12_300_000, 999_999_900_000]) expect(readPrice(priceText(price))).toBe(price);
    expect([100_000, 1_000_000, 150_000_000].map(priceText)).toEqual(['0.001', '0.01', '1.50']);
  });
  it('are refused outside of what Cloudflare takes', () => {
    for (const [text, why] of [['0', 'lowest'], ['0.0001', 'three digits'], ['0,01', 'with a dot'], ['', 'with a dot'], ['-1', 'with a dot'], ['1e3', 'with a dot'], ['10000', 'with a dot']]) expect(() => readPrice(text), text).toThrow(why);
  });
  it('are sent complete the first time, and alone later', () => {
    expect(crawlRequest(null, { enabled: true, price_usd_microcents: 1 })).toEqual({ method: 'POST', body: { enabled: true, price_usd_microcents: 1, bot_overrides: {} } });
    expect(crawlRequest({ enabled: true, bot_overrides: { a: 'charge' } }, { enabled: false })).toEqual({ method: 'PATCH', body: { enabled: false } });
  });
  it('are paid out only with an account at Stripe', () => expect([null, undefined, {}, { connect_status: 'pending' }, { stripe_account_id: 'acct_made_up' }].map(canPay)).toEqual([false, false, false, false, true]));
});

describe('addresses for certificate alerts', () => {
  it('are read from lines and commas, each once', () => expect(readEmails(' a@example.com\nb@example.com, a@example.com\n')).toEqual(['a@example.com', 'b@example.com']));
  it('have to be there and look right', () => {
    expect(() => readEmails('')).toThrow('at least one');
    expect(() => readEmails('a@example.com\nnobody')).toThrow('“nobody”');
    expect(() => readEmails(Array.from({ length: 101 }, (_, i) => `a${i}@example.com`).join('\n'))).toThrow('100');
  });
});

describe('Brand Protection', () => {
  const [names, logos] = brand;
  const row: Row = structuredClone(WATCHED[0]);
  names.tidy!(row);
  const save = (change: Record<string, string>) => names.edit!.prepare!(editBody(names.fields!, { ...toForm(names.fields!, row), ...change }, row, names.edit!), { row, picked: {} }) as Row;
  it('sends all words and keeps the scans when only the name changes', () => {
    const body = save({ tag: 'New' });
    expect(body).toEqual({ tag: 'New', string_matches: row.parameters.string_matches, scan_matches: true });
    expect(names.edit!.confirm!(body, row)).toBeUndefined();
  });
  it('asks before the list of matches is lost', () => {
    const body = save({ string_matches: 'example-shop\nnew' });
    expect(body.string_matches).toEqual([{ pattern: 'example-shop' }, { pattern: 'new' }]);
    expect(names.edit!.confirm!(body, row)).toContain('starts a new list');
  });
  it('takes only what Cloudflare takes', () => {
    expect(() => save({ string_matches: 'x'.repeat(201) })).toThrow('200 characters');
    expect(() => save({ string_matches: Array.from({ length: 101 }, (_, i) => `w${i}`).join('\n') })).toThrow('100 words');
  });
  it('never offers to open what it found', () => {
    for (const child of [names.child!(row), logos.child!({ id: 71 })]) {
      expect(child.link).toBeUndefined();
      expect(child.columns.filter((c) => c.path === 'domain').map((c) => c.as)).toEqual(['mono']);
    }
  });
  it('offers to dismiss a match, or to open it again', () => {
    const offered = (r: Row) => names.child!(row).actions!.filter((a) => a.when!(r)).map((a) => a.label);
    const list = matches(4101);
    expect([offered(list[0]), offered(list[4])]).toEqual([['Dismiss'], ['Open again']]);
  });
  it('shows a similarity as a percentage', () => {
    const match: Row = { similarity_score: 0.973 };
    logos.child!({ id: 71 }).tidy!(match);
    expect(match.similarity_score).toBe('97%');
  });
});

describe('small lists', () => {
  it('read a fingerprint however it was copied', () => {
    const body = (config: Row) => knownNetworks.create!.prepare!({ name: 'a', type: 'tls', config }, { picked: {} }) as Row;
    expect(body({ tls_sockaddr: '10.0.0.5:3333', sha256: 'AB:'.repeat(31) + 'AB' }).config.sha256).toBe('ab'.repeat(32));
    expect(() => body({ tls_sockaddr: '10.0.0.5:3333', sha256: 'abc' })).toThrow('64 characters');
    for (const tls_sockaddr of ['10.0.0.5', 'https://10.0.0.5:1', '10.0.0.5:', '10.0.0.5:0', '10.0.0.5:99999']) expect(() => body({ tls_sockaddr })).toThrow('with its port');
  });
  it('keep the second address and the labels of a server', () => {
    const row: Row = { hostname: 'a', target_type: 'ip', ip: { ipv4: { ip_addr: '10.0.0.1', virtual_network_id: 'v' }, ipv6: { ip_addr: '2001:db8::1' } }, tags: { team: 'web' } };
    const body = servers.edit!.prepare!(editBody(servers.fields!, { ...toForm(servers.fields!, row), 'ip.ipv4.ip_addr': '10.0.0.2' }, row, servers.edit!), { row, picked: {} });
    expect(body).toEqual({ ...row, ip: { ...row.ip, ipv4: { ip_addr: '10.0.0.2', virtual_network_id: 'v' } } });
  });
  it('take only a hostname as the name of a nameserver', () => {
    const made = (ns_name: string) => nameservers.create!.prepare!({ ns_name, ns_set: 1 }, { picked: {} });
    expect(made('ns1.example.com')).toEqual({ ns_name: 'ns1.example.com', ns_set: 1 });
    for (const name of ['not a host', 'ns1', 'https://ns1.example.com']) expect(() => made(name), name).toThrow('hostname');
  });
  it('take only a real port and hostname of a key server, for a new and for an old one', () => {
    const row: Row = { id: 'k', name: 'a', host: 'keys.example.com', port: 2407 };
    const changed = (change: Record<string, string>) => keyless.edit!.prepare!(editBody(keyless.fields!, { ...toForm(keyless.fields!, row), ...change }, row, keyless.edit!), { row, picked: {} });
    const made = (more: Row) => keyless.create!.prepare!({ host: 'keys.example.com', port: 2407, certificate: 'x', ...more }, { picked: {} });
    expect([changed({ port: '65535' }), changed({ name: 'b' })]).toEqual([{ port: 65_535 }, { name: 'b' }]);
    expect(made({})).toMatchObject({ host: 'keys.example.com', port: 2407 });
    for (const port of ['99999', '0', '-1', '24.5']) {
      expect(() => changed({ port }), port).toThrow('from 1 to 65535');
      expect(() => made({ port: Number(port) }), port).toThrow('from 1 to 65535');
    }
    expect(() => changed({ host: 'not a host' })).toThrow('hostname');
    expect(() => made({ host: 'not a host' })).toThrow('hostname');
  });
  it('refuse a private key where a certificate belongs', () => {
    expect(() => keyless.create!.prepare!({ certificate: '-----BEGIN PRIVATE KEY-----' }, { picked: {} })).toThrow('private key');
    expect(keyless.fields!.filter((f) => f.path === 'certificate').map((f) => f.on)).toEqual(['create']);
  });
});
