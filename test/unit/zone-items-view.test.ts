import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createElement, type FunctionComponent } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { CloudflareClient } from '../../src/main/client';
import { SEEDS } from '../mock/seeds.mjs';
import { startMock, TOKEN } from '../mock/server.mjs';

/** Draws load balancing and the smaller products of a domain without a window, with answers from the mock server. */
const at = vi.hoisted(() => ({ route: ['home'] }));
vi.mock('../../src/renderer/src/lib/route', () => ({ useRoute: () => at.route, go: () => {} }));

type Row = Record<string, unknown>;
type Mock = Awaited<ReturnType<typeof startMock>>;
let mock: Mock, draw: (...route: string[]) => Promise<string>;
const seed = (list: string, name: string) => (SEEDS as unknown as Record<string, { id: string; name?: string; hostname?: string; description?: string }[]>)[list].find((r) => r.name === name || r.hostname === name || r.description === name)!.id;

beforeAll(async () => {
  mock = await startMock();
  const account = mock.db.accounts[0], cloudflare = new CloudflareClient(() => TOKEN, mock.base);
  Object.assign(globalThis, { window: { slopflare: { request: (req: Parameters<CloudflareClient['request']>[0]) => cloudflare.request(req), onUpload: () => () => {}, onDownload: () => () => {}, data: { onMove: () => () => {} } } } });
  const { Section } = await import('../../src/renderer/src/pages/section'), { ZonePage } = await import('../../src/renderer/src/pages/zone'), { AccountContext } = await import('../../src/renderer/src/lib/account');
  draw = async (...route) => {
    at.route = route;
    const [page, id, tab, sub] = route, zone = page === 'zones', props = zone ? { zoneId: id, tab, sub } : { page, tab: id, child: tab, sub };
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, retryOnMount: false, staleTime: Infinity } } });
    const once = () => renderToStaticMarkup(createElement(QueryClientProvider, { client }, createElement(AccountContext.Provider, { value: account as never }, createElement((zone ? ZonePage : Section) as FunctionComponent<object>, props))));
    let html = once();
    for (let round = 0; round < 8; round++) {
      const waiting = client.getQueryCache().getAll().filter((q) => q.state.status === 'pending' && typeof q.options.queryFn === 'function' && (q.options as { enabled?: boolean }).enabled !== false);
      if (!waiting.length) break;
      await Promise.all(waiting.map((q) => q.fetch().catch(() => {})));
      html = once();
    }
    return html;
  };
}, 60_000);
afterAll(() => mock.close());
beforeEach(() => { mock.db.refuseHealth = undefined; mock.db.refuseExtras = undefined; });

const text = (html: string) => html.replace(/<(svg|style)\b.*?<\/\1>/gs, '').replace(/<textarea.*?<\/textarea>/gs, '').replace(/<[^>]+>/g, ' ').replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/\s+/g, ' ');
const ODD = /\bundefined\b|\bNaN\b|\[object Object\]|Invalid Date|No mock route|\bnull\b/;
const clean = async (...route: string[]) => { const html = await draw(...route); expect(html).not.toContain('role="alert"'); expect(text(html)).not.toMatch(ODD); return text(html); };
const zone = () => mock.db.zones[0].id, free = () => mock.db.zones[1].id;
const lb = (name: string, ...tab: string[]) => clean('zones', zone(), 'balancing', 'balancers', seed('balancing/balancers', name), ...tab);

it('has the same item pages as the part that moves them', async () => expect(Object.keys((await import('../../src/renderer/src/pages/zone-items')).ZONE_ITEMS)).toEqual(Object.keys((await import('../../src/renderer/src/lib/motion')).ZONE_PAGES)));

describe('pools', () => {
  it('say in the list how they are now', async () => {
    const words = await clean('load-balancing', 'pools');
    expect(words).toMatch(/europe Main servers Degraded 1 of 2 servers up/);
    expect(words).toMatch(/oregon Down 0 of 2 servers up/);
    expect(words).toMatch(/maintenance Not checked 1 server/);
    expect(words).toMatch(/north-america Healthy 1 of 1 server up/);
  });
  it('have a page that says what is wrong with which server, and what to do', async () => {
    const words = await clean('load-balancing', 'pools', seed('load-balancing/pools', 'europe'));
    for (const part of ['This pool still works: 1 of 2 servers up', 'fra-2: The answer took too long', 'As origin.example.com', '1 of 3 places reach it', 'Western Europe', '203.0.113.11 , the answer took too long', 'www.example.com', 'app.example.com']) expect(words).toContain(part);
    expect(words).toMatch(/fra-1 .*?100%/);
  });
  it('that are down or not tested say what that means', async () => {
    expect(await clean('load-balancing', 'pools', seed('load-balancing/pools', 'oregon'))).toMatch(/This pool is down: 0 of 2 servers up.*pdx-1: Another status code.*pdx-2: Could not connect.*fewest open requests/);
    expect(await clean('load-balancing', 'pools', seed('load-balancing/pools', 'maintenance'))).toContain('Nobody tests these servers');
  });
  it('still open if their health cannot be read', async () => {
    mock.db.refuseHealth = true;
    expect(await clean('load-balancing', 'pools', seed('load-balancing/pools', 'europe'))).toMatch(/Could not load how the servers are.*fra-1/);
  });
  it('show their settings, and who uses them before they are deleted', async () => {
    const words = await clean('load-balancing', 'pools', seed('load-balancing/pools', 'europe'), 'settings');
    for (const part of ['Home page, from Western Europe, Eastern Europe and Eastern North America', 'Healthy servers needed 1.', 'ops@example.com', 'Cloudflare keeps a pool while a load balancer uses it']) expect(words).toContain(part);
  });
  it('have a log of what changed', async () => {
    const words = await clean('load-balancing', 'pools', seed('load-balancing/pools', 'europe'), 'log');
    expect(words).toMatch(/fra-2 went down The answer took too long Degraded.*fra-2 is healthy again/);
    expect(await clean('load-balancing', 'log')).toMatch(/pdx-1 went down Another status code \(502\).*iad-1 is healthy again/);
  });
  it('that are gone say so', async () => expect(text(await draw('load-balancing', 'pools', '0'.repeat(32)))).toContain('This pool no longer exists'));
});

describe('monitors', () => {
  it('explain in words how they test', async () => {
    const words = await clean('load-balancing', 'monitors', seed('load-balancing/monitors', 'API health endpoint with a database check behind it'));
    for (const part of ['GET https://server:8443/v2/internal/health?deep=true', 'Host: api.example.com', 'within 5 seconds with status 2xx', 'Every 30 seconds', 'north-america Healthy', 'oregon Down', 'Cloudflare keeps a monitor while a pool uses it']) expect(words).toContain(part);
  });
});

describe('a load balancer', () => {
  it('is listed with its state and requests', async () => {
    const words = await clean('zones', zone(), 'balancing', 'balancers');
    expect(words).toMatch(/www\.example\.com Main website 3 Fastest Degraded [\d.K,]+/);
    expect(words).toMatch(/status\.example\.com 1 By weight Not checked 0/);
    expect(words).toContain('Add load balancer');
  });
  it('says first where visitors go now, and why', async () => {
    const words = await lb('shop.example.com');
    expect(words).toMatch(/1 oregon Gets nobody now 0 of 2 servers up Down 2 europe Gets all other visitors now 1 of 2 servers up Degraded 3 north-america Takes over when the pools above are down/);
    // One of its two rules is on.
    expect(words).toContain('A rule treats some requests differently.');
    expect(words).toContain('Only if no other pool is usable');
    expect(words).toMatch(/Requests by pool.*Sent to a pool that was down.*Requests by server.*fra-1.*Requests by region.*Western Europe.*Time to each pool, by region/);
    expect(words).toContain('No healthy origins');
  });
  it('shows weights as shares', async () => expect(await lb('app.example.com')).toMatch(/europe Gets a share of the visitors 75%.*north-america Gets a share of the visitors 25%/));
  it('says for each region which pool it gets now', async () => {
    const words = await lb('api.example.com');
    expect(words).toMatch(/1 north-america For Eastern North America and all other places .*2 europe For Western Europe /);
    expect(words).not.toContain('pool set');
  });
  it('knows that pool sets come first, and that one pool gets everybody without regions', async () => {
    const id = seed('balancing/balancers', 'api.example.com'), b = mock.db.products.get('load_balancers')?.find((r: Row) => r.id === id) as Row, old = { ...b };
    Object.assign(b, { region_pools: {}, pool_sets: [{ name: 'west', match: { topology: { regions: ['WNAM'] } }, overrides: {} }, { name: 'old', disabled: true }] });
    const words = await lb('api.example.com');
    Object.assign(b, { pool_sets: undefined }, old);
    expect(words).toMatch(/Cloudflare looks at a pool set first\. The list below counts only for visitors that it does not match\. 1 north-america Gets all other visitors now .*2 europe Takes over when the pools above are down/);
  });
  it('has the pools of each region', async () => {
    const words = await lb('api.example.com', 'steering');
    for (const part of ['By region', 'Pools for all other places', 'Western Europe Region 1 europe', 'Eastern North America Region 1 north-america', 'Add region or country']) expect(words).toContain(part);
  });
  it('has rules in words', async () => expect(await lb('shop.example.com', 'rules')).toMatch(/API to its own servers starts_with\(http\.request\.uri\.path, "\/api\/"\) Uses north-america, changes 1 more setting.*Later rules are left out.*Closed on public holidays.*Answers with status 503, without any server/));
  it('says what happens without it', async () => {
    const words = await lb('shop.example.com', 'settings');
    for (const part of ['With a cookie, and by IP address, for 2 hr', 'Try other pools at once', 'DNS has no other record with this name']) expect(words).toContain(part);
    expect(await lb('www.example.com', 'settings')).toContain('Visitors get the DNS record CNAME example.com instead');
  });
  it('only has the log of its own pools', async () => {
    const words = await lb('api.example.com', 'log');
    expect(words).toContain('iad-1 went down');
    expect(words).not.toContain('pdx-1');
  });
  it('explains calmly that a free plan has no figures', async () => expect(await clean('zones', free(), 'balancing', 'balancers', seed('balancing/balancers', 'www.example.com'))).toMatch(/Where visitors go now.*No figures for this plan/));
});

describe('health checks', () => {
  it('are listed with their uptime', async () => expect(await clean('zones', zone(), 'balancing', 'health')).toMatch(/Web server origin\.example\.com Healthy HTTPS 1 minute 100%/));
  it('have a page with uptime, reasons and regions', async () => {
    const words = await clean('zones', zone(), 'balancing', 'health', seed('balancing/health', 'Checkout service behind the old firewall'));
    expect(words).toMatch(/203\.0\.113\.40 is down.*expected 200, received 503.*Uptime 75% 360 of 1,440 checks failed.*Time until the answer.*Why checks failed.*Another status code.*Where the time goes.*Connect.*Encrypt.*Wait for the answer.*By region.*Western North America/);
  });
  it('have a log and settings', async () => {
    const id = seed('balancing/health', 'Checkout service behind the old firewall');
    expect(await clean('zones', zone(), 'balancing', 'health', id, 'log')).toMatch(/Failed All regions together Another status code 503/);
    expect(await clean('zones', zone(), 'balancing', 'health', id, 'settings')).toMatch(/GET https:\/\/203\.0\.113\.40\/health.*The certificate has to be valid/);
  });
});

describe('waiting rooms', () => {
  const room = (name: string, ...tab: string[]) => clean('zones', zone(), 'balancing', 'waiting', seed('balancing/waiting', name), ...tab);
  it('are listed with who waits now', async () => expect(await clean('zones', zone(), 'balancing', 'waiting')).toMatch(/ticket_sale Opens every Friday at noon .*?Visitors wait 3,400.*Search engines never wait/));
  it('say first how many are on the site and in the line', async () => expect(await room('ticket_sale')).toMatch(/On the site now 2,000 Up to 2,000 at once Waiting now 3,400 In the waiting room Longest wait 7 min.*Visitors on the site.*Waiting.*New visitors per minute.*Time in the queue/));
  it('that are off do not pretend to have figures of now', async () => expect(await room('login')).toContain('This waiting room is off'));
  it('have events, exceptions and settings', async () => {
    expect(await room('ticket_sale', 'events')).toMatch(/friday_tickets Concert in the old harbour Planned.*then by lot.*6,000 at once, 1,500 per minute, by chance.*autumn_sale Over/);
    expect(await room('ticket_sale', 'exceptions')).toContain('Our office and the ticket machines');
    expect(await room('ticket_sale', 'settings')).toMatch(/2,000 visitors at once, and 500 new ones per minute.*First come, first served.*The page of Cloudflare, in English/);
  });
});

describe('certificates', () => {
  it('that wait show which record is missing, and offer to add it', async () => {
    const words = await clean('zones', zone(), 'ssl', 'edge');
    expect(words).toMatch(/Waiting certificates 1.*waits for a proof.*SERVFAIL looking up CAA.*TXT Name _acme-challenge\.example\.com Value.*Add to DNS.*Add all 2 records.*Advanced certificates 3 of 10 used/);
  });
  it('of clients say which hosts ask for them, and who is still let in', async () => expect(await clean('zones', zone(), 'ssl', 'client')).toMatch(/Hosts that ask for a certificate 2 .*api\.example\.com Still let in.*Block everybody else.*Client certificates/));
  it('for the way to the server are listed without their keys', async () => {
    const html = await draw('zones', zone(), 'ssl', 'origin');
    expect(text(html)).toMatch(/Your own certificate for the way to your server.*Acme Test Lab Internal CA.*pay\.example\.com/);
    expect(html).not.toContain('made-up');
  });
  it('have advanced settings for single hosts', async () => expect(await clean('zones', zone(), 'ssl', 'advanced')).toMatch(/Total TLS.*Ciphers.*old-scanners\.example\.com On its way TLS 1\.0.*pay\.example\.com TLS 1\.3 As the domain Modern/));
  it('say once that the add-on is missing', async () => expect(await clean('zones', free(), 'ssl', 'advanced')).toContain('needs Advanced Certificate Manager'));
});

describe('a custom hostname', () => {
  const host = (name: string) => clean('zones', zone(), 'hostnames', 'hostnames', seed('hostnames/hostnames', name));
  it('that waits says what the customer has to do, in its order', async () => {
    const words = await host('shop.customer-two.example.org');
    expect(words).toMatch(/What is still missing.*Copy all for the customer.*Check again.*_cf-custom-hostname\.shop\.customer-two\.example\.org.*File Address http:\/\/shop.*Custom hostname does not CNAME to this zone.*_acme-challenge\.shop\.customer-two\.example\.org.*Point the hostname to you/);
  });
  it('offers to add the records if the domain is in this account', async () => expect(await host('club.example.org')).toMatch(/_cf-custom-hostname\.club\.example\.org.*Add to DNS/));
  it('that works shows its certificate and settings', async () => {
    const words = await host('app.customer-one.example.net');
    expect(words).not.toContain('What is still missing');
    for (const part of ['Example CA', 'TLS 1.2. Older browsers', 'The fallback origin']) expect(words).toContain(part);
  });
  it('is listed with the used number', async () => expect(await clean('zones', zone(), 'hostnames', 'hostnames')).toContain('84 of 100 included'));
});

describe('the smaller products', () => {
  it('DDoS protection says that it is always on', async () => expect(await clean('zones', zone(), 'security', 'ddos')).toMatch(/always on, for every plan.*Sensitivity High.*As Cloudflare decides.*Single rules 6.*known botnet/));
  it('scripts have connections and cookies beside them', async () => expect(await clean('zones', zone(), 'security', 'scripts')).toMatch(/Scripts Connections Cookies.*Scripts on your pages/));
  it('Cloud Connector rules can be added here', async () => expect(await clean('zones', zone(), 'rules', 'cloud-connector')).toMatch(/Cloud Connector rules.*Add rule/));
  it('AI agents can get Markdown', async () => expect(await clean('zones', zone(), 'security', 'ai-crawlers')).toMatch(/What AI gets to read Show figures Send pages as Markdown to AI agents/));
  it('Zaraz shows whether its tools work', async () => expect(await clean('zones', zone(), 'zaraz', 'monitoring')).toMatch(/Events.*Actions of tools.*Requests to other services.*Refused by other services.*graph\.facebook\.com: 400/));
  it('the Google tag gateway can be set up', async () => expect(await clean('zones', zone(), 'zaraz', 'google-tag')).toMatch(/Google tag gateway Off.*Set up.*Not set up yet/));
  it('Spectrum has figures', async () => expect(await clean('zones', zone(), 'hostnames', 'spectrum')).toMatch(/Data through Spectrum, 24 hours.*ssh\.example\.com.*4,200/));
});
