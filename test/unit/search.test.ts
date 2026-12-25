import { beforeEach, describe, expect, it, vi } from 'vitest';
import { recent, remember, search, type Entry, type Place } from '../../src/renderer/src/lib/search';

const entries: Entry[] = [
  { label: 'Workers', detail: 'Compute', group: 'Products', to: ['workers'], words: 'scripts functions' },
  { label: 'Workers AI', detail: 'AI', group: 'Products', to: ['ai'] },
  { label: 'Lists', detail: 'Gateway', group: 'Products', to: ['gateway', 'lists'] },
  { label: 'example-worker', group: 'Workers', to: ['workers', 'example-worker'] },
];
const places: Place[] = [
  { label: 'DNS', group: 'In your domains', to: ['dns'], words: 'records' },
  { label: 'SSL/TLS', group: 'In your domains', to: ['ssl'], words: 'https certificates' },
  { label: 'Edge certificates', group: 'In your domains', to: ['ssl', 'edge'], words: 'SSL/TLS' },
  { label: 'Purge the cache of {zone}', group: 'Actions', to: ['caching'], words: 'clear' },
];
const domains = [{ id: '1', name: 'example.com' }, { id: '2', name: 'example.net' }, { id: '3', name: 'shop.example.com' }];
const find = (text: string, zones = domains) => search(text, entries, zones, places);

describe('search', () => {
  it.each([
    ['example.com ssl', ['zones', '1', 'ssl']],
    ['ssl example.com', ['zones', '1', 'ssl']],
    ['EXAMPLE.net DNS', ['zones', '2', 'dns']],
    ['example.com', ['zones', '1']],
    ['purge example.com', ['zones', '1', 'caching']],
    ['clear shop', ['zones', '3', 'caching']],
    ['shop certificates', ['zones', '3', 'ssl', 'edge']],
    ['workers', ['workers']],
    ['functions', ['workers']],
    ['gateway lists', ['gateway', 'lists']],
    ['worker', ['workers']],
  ])('finds "%s"', (text, to) => expect(find(text)[0].to).toEqual(to));
  it('names the domain of a result', () => {
    expect(find('example.com ssl')[0]).toMatchObject({ label: 'SSL/TLS', detail: 'example.com' });
    expect(find('purge example.net')[0]).toMatchObject({ label: 'Purge the cache of example.net', detail: undefined });
  });
  it('offers what is in a domain that is named in full', () => expect(find('example.net').map((e) => e.to.join('/'))).toEqual(expect.arrayContaining(['zones/2/dns', 'zones/2/ssl', 'zones/2/caching'])));
  it('needs every word', () => expect(find('example.com nothing')).toEqual([]));
  it('finds nothing without words', () => expect(find('  ')).toEqual([]));
  it('keeps the entries of a group together and short', () => {
    const many = Array.from({ length: 30 }, (_, i) => ({ id: `z${i}`, name: `site-${i}.example` }));
    const groups = find('site', many).map((e) => e.group);
    expect(groups.filter((g) => g === 'Domains')).toHaveLength(7);
    expect(groups.filter((g, i) => g !== groups[i - 1])).toHaveLength(new Set(groups).size);
  });
  it('stays fast with 500 domains', () => {
    const many = Array.from({ length: 500 }, (_, i) => ({ id: `z${i}`, name: `shop-number-${i}.example.com` }));
    const lots = Array.from({ length: 45 }, (_, i): Place => ({ label: `Setting ${i}`, group: 'In your domains', to: [`${i}`], words: 'something else' }));
    const start = performance.now();
    for (const text of ['s', 'se', 'shop', 'shop-number-321', 'shop-number-321 setting 7', 'example e s']) search(text, entries, many, lots);
    expect((performance.now() - start) / 6).toBeLessThan(250);
  });
});

describe('recent entries', () => {
  const store = new Map<string, string>();
  beforeEach(() => {
    store.clear();
    vi.stubGlobal('localStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v) });
  });
  it('puts the last one first, once, and separates accounts', () => {
    remember('a', entries[0]);
    remember('a', entries[1]);
    remember('a', entries[0]);
    expect(recent('a').map((e) => e.label)).toEqual(['Workers', 'Workers AI']);
    expect(recent('b')).toEqual([]);
  });
  it('stores names and addresses only', () => {
    remember('a', entries[0]);
    expect(JSON.parse(store.get('recent:a')!)).toEqual([{ label: 'Workers', detail: 'Compute', to: ['workers'] }]);
  });
  it('survives damaged storage', () => {
    for (const bad of ['{', '{}', '[1,null,{"label":"x"}]']) {
      store.set('recent:a', bad);
      expect(recent('a')).toEqual([]);
    }
  });
});
