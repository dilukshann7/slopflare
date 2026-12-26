import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { recent, recordSearch, remember, search, type Entry, type Place } from '../../src/renderer/src/lib/search';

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
  it('prefers a word that starts like this to one that only has it inside', () => {
    const products: Entry[] = [{ label: 'Vectorize', group: 'Products', to: ['vectorize'], words: 'vector index' }, { label: 'Device tests', group: 'Products', to: ['device-tests'], words: 'synthetic dex experience' }];
    expect(search('dex', products, [], []).map((e) => e.to[0])).toEqual(['device-tests', 'vectorize']);
    expect(search('index', products, [], []).map((e) => e.to[0])).toEqual(['vectorize']);
  });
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

describe('the search of the app', () => {
  let look: (text: string) => string[];
  beforeAll(async () => {
    (globalThis as { window?: unknown }).window = { slopflare: {} };
    const palette = await import('../../src/renderer/src/pages/palette');
    look = (text) => palette.find(text, [], [{ id: 'z', name: 'example.com' }]).map((e) => e.to.join('/'));
  });
  it.each([
    ['automatic platform optimization', 'zones/z/speed'], ['pagespeed', 'zones/z/speed/tests'], ['normalize', 'zones/z/rules/url-normalization'], ['breached password', 'zones/z/security/leaked-passwords'],
    ['identity provider', 'access/login-methods'], ['okta', 'access/login-methods'], ['google login', 'access/login-methods'],
    ['migrate', 'migration'], ['move to r2', 'migration'], ['r2 migration', 'migration'],
    ['budget', 'billing/spending'], ['billing alert', 'billing/spending'], ['suppression', 'email/suppressions'], ['unsubscribe', 'email/suppressions'], ['dex', 'device-tests'],
    ['create api token', 'tokens'], ['personal token', 'tokens/own'], ['roll token', 'tokens'], ['usage charges', 'billing'], ['receipt', 'billing'], ['credit card', 'billing/payment'], ['invoices', 'billing'], ['2fa', 'account'], ['rename account', 'account'], ['leave account', 'account/profile'],
    ['core web vitals', 'web-analytics/vitals'], ['without cookies', 'web-analytics'], ['mute', 'notifications'], ['who changed', 'audit'], ['transfer domain', 'registrar'], ['netflow', 'network/flow'], ['settings', 'settings'],
    ['mcp', 'mcp'], ['mcp servers', 'mcp/servers'], ['model context protocol', 'mcp'], ['mcp portals', 'mcp'], ['agents', 'agents'], ['agent conversations', 'agents/conversations'], ['crawl', 'browser-run/crawl'], ['live view', 'browser-run/browsers'], ['scrape', 'browser-run/page'], ['workers for platforms', 'platforms'],
    ['gateway policies', 'gateway/rules'], ['gateway logs', 'gateway/logs'], ['shadow it', 'gateway/apps'], ['block malware', 'gateway'], ['tls decryption', 'gateway/settings'], ['split tunnels', 'devices/profiles'], ['captive portal', 'devices/profiles'], ['posture log', 'devices/results'], ['emergency disconnect', 'devices/settings'], ['override code', 'devices'], ['serial number', 'devices'],
    ['create stream', 'stream'], ['create tunnel', 'tunnels'], ['add dns record', 'zones/z/dns'],
    ['cloudflared', 'tunnels'], ['tunnel logs', 'tunnels'], ['public hostname', 'tunnels'], ['recaptcha', 'turnstile'], ['site key', 'turnstile'], ['bulk redirects', 'firewall/lists'], ['icmp', 'networks/settings'], ['ping settings', 'networks/settings'], ['reported messages', 'email-security/reported'], ['quarantine', 'email-security'], ['warp connector', 'mesh'], ['page source', 'url-scanner'],
    ['failover', 'load-balancing'], ['load balancers', 'zones/z/balancing/balancers'], ['sticky sessions', 'zones/z/balancing/balancers'], ['pools', 'load-balancing/pools'], ['probe', 'load-balancing/monitors'], ['outage', 'load-balancing/log'], ['uptime monitoring', 'zones/z/balancing/health'], ['queue visitors', 'zones/z/balancing/waiting'],
    ['total tls', 'zones/z/ssl/advanced'], ['ciphers', 'zones/z/ssl/advanced'], ['dcv', 'zones/z/ssl/edge'], ['authenticated origin pulls', 'zones/z/ssl/origin'], ['ddos', 'zones/z/security/ddos'], ['ssl for saas', 'zones/z/hostnames'], ['minecraft', 'zones/z/hostnames/spectrum'], ['google tag gateway', 'zones/z/zaraz/google-tag'], ['zaraz events', 'zones/z/zaraz/monitoring'], ['page shield', 'zones/z/security/scripts'], ['markdown for agents', 'zones/z/security/ai-crawlers'],
    ['hsts', 'zones/z/ssl/encryption'], ['tiered cache', 'zones/z/caching'], ['brotli', 'zones/z/speed'], ['mtls', 'zones/z/ssl/client'],
    ['ttfb', 'zones/z/analytics/performance'], ['ray id', 'zones/z/security/events'], ['gptbot', 'zones/z/security/ai-crawlers'], ['hit ratio', 'zones/z/analytics/cache'],
    ['nxdomain', 'zones/z/dns/analytics'], ['dns analytics', 'zones/z/dns/analytics'], ['example.com dns', 'zones/z/dns'], ['hotlink', 'zones/z/security/settings'], ['challenge passage', 'zones/z/security/settings'], ['owasp', 'zones/z/security/managed'], ['false positive', 'zones/z/security/managed'],
    ['invalidate cache', 'zones/z/caching'], ['purge cache', 'zones/z/caching'], ['set-cookie', 'zones/z/rules/cache-responses'], ['cache key', 'zones/z/rules/cache'], ['all rules', 'zones/z/rules/overview'], ['error page', 'zones/z/rules/errors'], ['blocked page', 'zones/z/rules/custom-pages'], ['received mail', 'zones/z/email/received'], ['dns tags', 'zones/z/dns'],
    ['export dns', 'zones/z/dns'], ['import zone file', 'zones/z/dns'], ['rollout', 'workers'], ['pin', 'home'], ['pinned', 'home'], ['favorites', 'home'], ['second token', 'logins'], ['another account', 'logins'], ['logout', 'logins'], ['log out', 'logins'],
    ['mx', 'zones/z/dns'], ['mx record', 'zones/z/dns'], ['environment variables', 'workers'], ['dns policy', 'gateway/rules'], ['http policy', 'gateway/rules'], ['split tunneling', 'devices/profiles'], ['r2 cors', 'r2'], ['lifecycle', 'r2'], ['public bucket', 'r2'], ['s3 api', 'r2'], ['preview url', 'workers'], ['who logged in', 'access/sign-ins'], ['email alert', 'notifications'], ['zone id', 'zones/z/overview'],
    ['rum', 'web-analytics'], ['table', 'd1'], ['dlp', 'dlp'], ['waf', 'zones/z/security/waf'], ['firewall rules', 'zones/z/security/waf'], ['minimum tls', 'zones/z/ssl/encryption'], ['tls version', 'zones/z/ssl/encryption'], ['transform rules', 'zones/z/rules/rewrites'],
    ['namespaces', 'ai-search/ai-search'], ['sent messages', 'email/messages'], ['spam messages', 'email-security/messages'], ['dlp settings', 'dlp/settings'], ['devices now', 'device-tests/devices'],
  ])('finds "%s"', (text, to) => expect(look(text)[0]).toBe(to));
  it('knows every list of a product by its name', async () => {
    const { SECTIONS } = await import('../../src/renderer/src/data/resources'), { itemOf } = await import('../../src/renderer/src/nav');
    const missing = Object.entries(SECTIONS).flatMap(([page, defs]) => defs.filter((d) => d.title !== itemOf(page)?.label && defs.length > 1 && !look(`${d.title} ${itemOf(page)?.label ?? ''}`).includes(`${page}/${d.id}`)).map((d) => `${page}/${d.id}`));
    expect(missing).toEqual([]);
  });
  it('names every part of a domain as a page does, and not with a word of its address', async () => {
    const { placeName } = await import('../../src/renderer/src/pages/palette'), { ZONE } = await import('../../src/renderer/src/data/resources');
    expect([placeName('ssl', 'encryption'), placeName('analytics', 'security'), placeName('dns'), placeName('caching', 'tiered')]).toEqual(['Encryption', 'Security of all requests', 'DNS', 'Caching']);
    for (const { id, title } of ZONE.ssl) expect(placeName('ssl', id)).toBe(title);
  });
  it('offers streams of events for "create stream" too', () => expect(look('create stream')).toContain('pipelines/streams'));
  it('still finds nothing for what does not exist', () => expect(look('create nonsense')).toEqual([]));
});

describe('items that are called like a domain', () => {
  const twin = (page: string): Entry => ({ label: 'example.com', group: page, to: [page, page, 'example.com'], later: true });
  it.each(['example.com', 'example', 'example.co'])('stand behind the domain for "%s"', (text) => {
    const groups = [...new Set(search(text, [twin('registrar'), twin('web-analytics')], domains, places).map((e) => e.group))];
    expect(groups.indexOf('Domains')).toBe(0);
    expect(groups).toEqual(expect.arrayContaining(['registrar', 'web-analytics']));
  });
});

describe('records of a domain', () => {
  const zones = [...domains, { id: '4', name: 'münchen.example' }];
  it('are looked for below the domain that fits best', () => {
    expect(recordSearch('www.shop.example.com', zones)).toEqual({ zone: zones[2], words: 'www.shop.example.com', sure: true });
    expect(recordSearch('api.example.com', zones)).toMatchObject({ zone: zones[0], sure: true });
    expect(recordSearch('example.com mail', zones)).toEqual({ zone: zones[0], words: 'mail', sure: false });
  });
  it('are not looked for without more words', () => expect(['example.com', 'mail', '', 'notexample.com'].map((text) => recordSearch(text, zones))).toEqual([null, null, null, null]));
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
  it('knows two rows of the same list apart', () => {
    const row = (id: string): Entry => ({ label: id, group: 'Devices', to: ['devices', 'devices'], row: { list: 'devices', id } });
    remember('a', row('one'));
    remember('a', row('two'));
    remember('a', row('one'));
    expect(recent('a').map((e) => e.row?.id)).toEqual(['one', 'two']);
  });
  it('leaves out the value of a DNS record, also of one that an earlier version stored', () => {
    const record: Entry = { label: '_dmarc.example.com', detail: 'TXT v=secret-value', group: 'DNS records', to: ['zones', '1', 'dns'], row: { list: 'dns-records', id: 'r1' } };
    remember('a', record);
    expect(store.get('recent:a')).not.toContain('secret-value');
    expect(recent('a')[0]).toMatchObject({ label: '_dmarc.example.com', detail: 'TXT' });
    store.set('recent:b', JSON.stringify([entries[0], record]));
    expect(recent('b').map((e) => e.detail)).toEqual(['Compute', 'TXT']);
    expect(store.get('recent:b')).not.toContain('secret-value');
  });
  it('survives damaged storage', () => {
    for (const bad of ['{', '{}', '[1,null,{"label":"x"}]']) {
      store.set('recent:a', bad);
      expect(recent('a')).toEqual([]);
    }
  });
});
