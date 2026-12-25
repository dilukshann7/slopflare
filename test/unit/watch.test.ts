import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Watch, WATCHED, type Memory, type Notice } from '../../src/main/watch';
import type { ApiRequest, WatchKind } from '../../src/shared/types';

const MINUTE = 60_000, HOUR = 60 * MINUTE, DAY = 24 * HOUR;
const A = { id: 'acc-a', name: 'Acme' }, B = { id: 'acc-b', name: 'Beta' };
const only = (...kinds: WatchKind[]) => Object.fromEntries(WATCHED.map((k) => [k, kinds.includes(k)])) as Record<WatchKind, boolean>;
const inDays = (days: number) => new Date(Date.now() + days * DAY).toISOString();

beforeEach(() => { vi.useFakeTimers({ now: Date.parse('2026-12-01T08:00:00Z') }); });
afterEach(() => { vi.useRealTimers(); });

const failure = (code: number, message = 'Authentication error') => ({ ok: false, status: code, ms: 1, errors: [{ code: 10_000 + code, message }] });

/** An account at Cloudflare, with one list for each path. */
function cloudflare(lists: Record<string, unknown>) {
  const asked: { at: number; path: string; query: ApiRequest['query'] }[] = [];
  const request = vi.fn(async (req: ApiRequest, _token?: string, cancel?: AbortSignal) => {
    asked.push({ at: Date.now(), path: req.path, query: req.query });
    // Statistics are asked for with POST. Nothing else may be.
    if (req.path === '/graphql') expect(req).toMatchObject({ method: 'POST', body: { query: expect.stringMatching(/^query \w+\(/) } });
    else expect(req.method ?? 'GET').toBe('GET');
    const found = req.path === '/graphql' ? lists[/^query (\w+)/.exec((req.body as { query: string }).query)![1]] : lists[req.path];
    const answer = typeof found === 'function' ? await found(req.path === '/graphql' ? (req.body as { variables: object }).variables : req.query) : found;
    cancel?.throwIfAborted();
    if (answer && typeof answer === 'object' && 'ok' in answer) return answer;
    if (!Array.isArray(answer)) return { ok: true, status: 200, ms: 1, errors: [], result: answer };
    const { page = 1, per_page: size = 1000 } = (req.query ?? {}) as { page?: number; per_page?: number };
    return { ok: true, status: 200, ms: 1, errors: [], result: answer.slice((page - 1) * size, page * size), resultInfo: { page, per_page: size, total_count: answer.length } };
  });
  const paths = () => asked.map((a) => a.path);
  return { lists, asked, paths, count: (path: string) => paths().filter((p) => p === path).length, client: { request } as never };
}

/** The app, with a file that outlives it. */
function app(file: { memory: Memory; writes: number } = { memory: {}, writes: 0 }) {
  const told: Notice[] = [], net = { online: true };
  const watch = new Watch({
    clock: { now: () => Date.now(), wait: (ms) => new Promise((done) => setTimeout(done, ms)) },
    store: { read: () => structuredClone(file.memory), write: (memory) => { file.memory = structuredClone(memory); file.writes++; } },
    online: () => net.online,
    tell: (notice) => told.push(notice),
    changed: vi.fn(),
  });
  /** Lets time pass, with a look every minute as in the app. */
  const pass = async (ms: number) => {
    for (let left = ms; left > 0; left -= MINUTE) {
      void watch.tick();
      await vi.advanceTimersByTimeAsync(Math.min(left, MINUTE));
    }
  };
  return { watch, told, net, file, pass };
}

const tunnel = (id: string, status: string, extra = {}) => ({ id, name: id, status, conns_inactive_at: status === 'down' ? new Date(Date.now() - HOUR).toISOString() : null, ...extra });
const TUNNELS = '/accounts/acc-a/cfd_tunnel';

describe('what is told', () => {
  it('only remembers at the first look, and then tells an event once, also after a restart', async () => {
    const cf = cloudflare({ '/accounts': [A], [TUNNELS]: [tunnel('office', 'healthy'), tunnel('old', 'down')] });
    const first = app();
    void first.watch.set(only('tunnels'));
    first.watch.begin('one', cf.client, ['one']);
    await first.pass(20 * MINUTE);
    expect(first.told).toEqual([]);
    expect(first.watch.looks.tunnels).toMatchObject({ wrong: ['old'], refused: [], some: true });

    cf.lists[TUNNELS] = [tunnel('office', 'down'), tunnel('old', 'down')];
    await first.pass(20 * MINUTE);
    expect(first.told).toEqual([{ title: 'Tunnel down: office', body: 'It has no connection to Cloudflare, so nobody can reach what is behind it.', target: { account: 'acc-a', page: ['tunnels', 'office'] } }]);
    first.watch.begin(null);

    const second = app(first.file);
    void second.watch.set(only('tunnels'));
    second.watch.begin('one', cf.client, ['one']);
    await second.pass(30 * MINUTE);
    expect(second.told).toEqual([]);
    // What happened while the app was closed is new.
    second.watch.begin(null);
    cf.lists[TUNNELS] = [tunnel('office', 'healthy'), tunnel('old', 'down'), tunnel('lab', 'down')];
    const third = app(first.file);
    void third.watch.set(only('tunnels'));
    third.watch.begin('one', cf.client, ['one']);
    await third.pass(10 * MINUTE);
    expect(third.told.map((n) => n.title)).toEqual(['Tunnel down: lab']);
  });

  it('is still new after a restart, if the app ended before the message', async () => {
    const cf = cloudflare({ '/accounts': [A], [TUNNELS]: [tunnel('office', 'healthy')] });
    const first = app();
    void first.watch.set(only('tunnels'));
    first.watch.begin('one', cf.client, ['one']);
    await first.pass(6 * MINUTE);
    cf.lists[TUNNELS] = [tunnel('office', 'down')];
    await vi.waitFor(async () => { void first.watch.tick(); await vi.advanceTimersByTimeAsync(1000); expect(first.watch.looks.tunnels!.wrong).toEqual(['office']); }, { timeout: 5000 });
    first.watch.begin(null);
    await first.pass(MINUTE);
    expect(first.told).toEqual([]);
    const second = app(first.file);
    void second.watch.set(only('tunnels'));
    second.watch.begin('one', cf.client, ['one']);
    await second.pass(2 * MINUTE);
    expect(second.told).toHaveLength(1);
  });

  it('lets a tunnel restart, and is calm about one that comes and goes', async () => {
    const cf = cloudflare({ '/accounts': [A], [TUNNELS]: [tunnel('office', 'healthy')] });
    const { watch, told, pass } = app();
    void watch.set(only('tunnels'));
    watch.begin('one', cf.client, ['one']);
    await pass(5 * MINUTE);
    cf.lists[TUNNELS] = () => [tunnel('office', 'down', { conns_inactive_at: new Date(Date.now() - 30_000).toISOString() })];
    await pass(10 * MINUTE);
    expect(told).toHaveLength(0);
    let look = 0;
    cf.lists[TUNNELS] = () => [tunnel('office', look++ % 2 ? 'healthy' : 'down')];
    await pass(55 * MINUTE);
    expect(told).toHaveLength(1);
    // It is not forgotten: once the hour is over, the message comes.
    cf.lists[TUNNELS] = [tunnel('office', 'healthy')];
    await pass(5 * MINUTE);
    cf.lists[TUNNELS] = [tunnel('office', 'down')];
    await pass(15 * MINUTE);
    expect(told).toHaveLength(2);
    await pass(5 * HOUR);
    expect(told).toHaveLength(2);
  });

  it('tells every failed build once, of Pages and of Workers, as one message', async () => {
    const project = (name: string, id: string, status: string) => ({ id: `p${name.length}-${name[0]}`, name, latest_deployment: { id, latest_stage: { name: 'build', status }, deployment_trigger: { metadata: { branch: 'main', commit_message: 'Fix the header\n\nMore about it' } } } });
    const PAGES = '/accounts/acc-a/pages/projects', LATEST = '/accounts/acc-a/builds/builds/latest';
    const build = (id: string, build_outcome: string | null) => ({ builds: { 'tag-api': { build_uuid: id, build_outcome, build_trigger_metadata: { branch: 'dev', commit_message: 'Try it', environment_variables: { KEY: 'hidden' } } } } });
    const cf = cloudflare({
      '/accounts': [A], [PAGES]: [project('docs', 'd1', 'failure'), project('shop', 's1', 'success')],
      '/accounts/acc-a/workers/scripts': [{ id: 'api', tag: 'tag-api' }, ...Array.from({ length: 24 }, (_, i) => ({ id: `w${i}`, tag: `tag-${i}` }))], [LATEST]: build('b1', 'success'),
    });
    const { watch, told, pass, file } = app();
    void watch.set(only('builds'));
    watch.begin('one', cf.client, ['one']);
    await pass(5 * MINUTE);
    expect(cf.asked.filter((a) => a.path === LATEST).slice(0, 2).map((a) => String(a.query!.external_script_ids).split(',').length)).toEqual([20, 5]);
    expect(watch.looks.builds!.wrong).toEqual(['docs']);

    cf.lists[PAGES] = [project('docs', 'd2', 'active'), project('shop', 's2', 'failure')];
    await pass(5 * MINUTE);
    expect(told).toEqual([{ title: 'Build failed: shop', body: 'Fix the header (branch main)', target: { account: 'acc-a', page: ['pages', 'shop'] } }]);

    // The build before is the newest one again, because somebody deleted the one after it.
    cf.lists[PAGES] = [project('docs', 'd1', 'failure'), project('shop', 's3', 'failure')];
    cf.lists[LATEST] = build('b2', 'fail');
    await pass(5 * MINUTE);
    expect(told[1]).toEqual({ title: '2 builds failed', body: 'shop, api', target: { account: 'acc-a', page: ['home'] } });

    cf.lists[PAGES] = [project('docs', 'd3', 'failure'), project('shop', 's4', 'failure')];
    await pass(5 * MINUTE);
    expect(told[2]).toEqual({ title: '2 builds failed', body: 'docs, shop', target: { account: 'acc-a', page: ['pages'] } });
    await pass(HOUR);
    expect(told).toHaveLength(3);
    // A list that is empty for once does not make old failures new.
    const { [PAGES]: projects } = cf.lists;
    cf.lists[PAGES] = [];
    await pass(5 * MINUTE);
    cf.lists[PAGES] = projects;
    await pass(5 * MINUTE);
    expect(told).toHaveLength(3);
    expect(JSON.stringify(file.memory)).not.toMatch(/docs|shop|hidden|header/);
  });

  it('tells which certificates end soon, but not those that Cloudflare is about to replace', async () => {
    const zone = (id: string, plan = 'free', status = 'active') => ({ id, name: `${id}.example.com`, status, account: A, plan: { legacy_id: plan } });
    const pack = (zoneId: string, days: number, extra = {}) => ({ id: `pack-${zoneId}`, type: 'universal', hosts: [`${zoneId}.example.com`, `*.${zoneId}.example.com`], validity_days: 90, certificates: [{ id: 'c1', signature: 'ECDSAWithSHA256', expires_on: inDays(days) }, { id: 'c2', signature: 'SHA256WithRSA', expires_on: inDays(days + 1) }], ...extra });
    const packs = (id: string) => `/zones/${id}/ssl/certificate_packs`;
    const old = inDays(16), next = inDays(106), single = (expires_on: string, id: string) => ({ id, signature: 'ECDSAWithSHA256', expires_on });
    const cf = cloudflare({
      '/zones': [zone('soon'), zone('later'), zone('short'), zone('renewed'), zone('own', 'business'), zone('waiting', 'free', 'pending')],
      [packs('soon')]: [pack('soon', 16)], [packs('later')]: [pack('later', 60)],
      [packs('short')]: [pack('short', 16, { validity_days: 30 })],
      [packs('renewed')]: [pack('renewed', 0, { certificates: [single(old, 'o'), single(next, 'n')] })],
      [packs('own')]: [], '/zones/own/custom_certificates': [{ id: 'x', status: 'active', hosts: ['own.example.com'], expires_on: inDays(15) }, { id: 'y', status: 'deleted', hosts: ['own.example.com'], expires_on: inDays(3) }],
    });
    const { watch, told, pass, file } = app();
    void watch.set(only('certificates'));
    watch.begin('one', cf.client, ['one']);
    await pass(12 * HOUR);
    expect([cf.count(packs('soon')), cf.count(packs('waiting')), cf.count('/zones/own/custom_certificates'), cf.count('/zones/soon/custom_certificates')]).toEqual([1, 0, 1, 0]);
    expect(told).toEqual([]);
    await pass(3 * DAY);
    expect(cf.count(packs('soon'))).toBeLessThanOrEqual(5);
    expect(told.map((n) => n.title)).toEqual(['Certificate expires in 14 days: own.example.com', 'Certificate expires in 14 days: soon.example.com']);
    expect(told[1]).toMatchObject({ body: 'soon.example.com, *.soon.example.com. Cloudflare should have replaced this certificate by now.', target: { page: ['zones', 'soon', 'ssl'] } });
    expect(told[0].body).toContain('You uploaded this certificate');
    await pass(9 * DAY);
    expect(told.slice(2).map((n) => n.title)).toEqual(['Certificate expires in 6 days: short.example.com']);
    expect(JSON.stringify(file.memory)).not.toContain('example.com');
  });

  it('tells when a domain leaves Cloudflare, and joins events of several kinds', async () => {
    const zone = (id: string, status: string, account = A) => ({ id, name: `${id}.example`, status, account });
    const cf = cloudflare({ '/accounts': [A, B], '/zones': [zone('shop', 'active'), zone('gone', 'moved'), zone('new', 'pending', B)], [TUNNELS]: [tunnel('office', 'healthy')], '/accounts/acc-b/cfd_tunnel': [] });
    const { watch, told, pass } = app();
    void watch.set(only('nameservers', 'tunnels'));
    watch.begin('one', cf.client, ['one']);
    await pass(30 * MINUTE);
    expect([told, watch.looks.nameservers!.wrong]).toEqual([[], ['gone.example']]);
    cf.lists['/zones'] = [zone('shop', 'moved'), zone('gone', 'moved'), zone('new', 'pending', B)];
    cf.lists[TUNNELS] = [tunnel('office', 'down')];
    await pass(31 * MINUTE);
    const titles = told.flatMap((n) => [n.title, ...n.body.split('\n')]);
    expect(titles).toEqual(expect.arrayContaining([expect.stringContaining('Tunnel down: office'), expect.stringContaining('shop.example no longer points to Cloudflare')]));
    expect(told.length).toBeLessThanOrEqual(2);
  });
});

describe('news and statistics', () => {
  const ON = { account: 'acc-a' };
  it('tells once what is live, of Pages and of Workers, and never calls it wrong', async () => {
    const PAGES = '/accounts/acc-a/pages/projects', SCRIPTS = '/accounts/acc-a/workers/scripts';
    const project = (id: string, message?: string) => ({ id: 'p1', name: 'docs', canonical_deployment: { id, deployment_trigger: { metadata: { branch: 'main', commit_message: message } } } });
    const cf = cloudflare({ '/accounts': [A], [PAGES]: [project('d1'), { id: 'p2', name: 'empty', canonical_deployment: null }], [SCRIPTS]: [{ id: 'api', tag: 't1', etag: 'e1', last_deployed_from: 'wrangler' }] });
    const { watch, told, pass, file } = app();
    void watch.set(only('deploys'));
    watch.begin('one', cf.client, ['one']);
    await pass(5 * MINUTE);
    expect([told, watch.looks.deploys]).toEqual([[], expect.objectContaining({ wrong: [], some: true })]);
    cf.lists[PAGES] = [project('d2', 'Shorter menu\n\nMore'), { id: 'p2', name: 'empty', canonical_deployment: null }];
    await pass(6 * MINUTE);
    // New settings alone do not change the code.
    cf.lists[SCRIPTS] = [{ id: 'api', tag: 't1', etag: 'e1', modified_on: 'later' }];
    await pass(5 * MINUTE);
    cf.lists[SCRIPTS] = [{ id: 'api', tag: 't1', etag: 'e2', last_deployed_from: 'wrangler' }, { id: 'new', tag: 't2', etag: 'n1' }];
    await pass(HOUR);
    expect(told).toEqual([
      { title: 'New version is live: docs', body: 'Shorter menu (branch main)', target: { ...ON, page: ['pages', 'docs'] } },
      { title: '2 new versions', body: 'api, new', target: { ...ON, page: ['workers'] } },
    ]);
    expect(watch.looks.deploys!.wrong).toEqual([]);
    expect(JSON.stringify(file.memory)).not.toMatch(/docs|api|menu/);
  });

  it('asks only once for lists that two kinds need', async () => {
    const cf = cloudflare({ '/accounts': [A], '/accounts/acc-a/pages/projects': [], '/accounts/acc-a/workers/scripts': [] }), { watch, pass } = app();
    void watch.set(only('deploys', 'builds'));
    watch.begin('one', cf.client, ['one']);
    await pass(MINUTE);
    expect([cf.count('/accounts/acc-a/pages/projects'), cf.count('/accounts/acc-a/workers/scripts')]).toEqual([1, 1]);
  });

  it('tells about a Worker that keeps failing, not about a few errors', async () => {
    const answer = (scripts: [string, number, number][]) => ({ data: { viewer: { accounts: [{ scripts: scripts.map(([scriptName, requests, errors]) => ({ dimensions: { scriptName }, sum: { requests, errors } })) }] } } });
    const cf = cloudflare({ '/accounts': [A], WatchWorkers: answer([['api', 1000, 60], ['cron', 3, 3]]) }), { watch, told, pass, file } = app();
    void watch.set(only('errors'));
    watch.begin('one', cf.client, ['one']);
    await pass(5 * MINUTE);
    expect(watch.looks.errors!.wrong).toEqual([]);
    cf.lists.WatchWorkers = (variables: Record<string, string>) => {
      expect(variables.account).toBe('acc-a');
      expect(Date.parse(variables.until) - Date.parse(variables.since)).toBe(15 * MINUTE);
      return answer([['api', 2000, 1204], ['cron', 3, 3]]);
    };
    await pass(6 * MINUTE);
    expect(told).toEqual([{ title: 'Worker keeps failing: api', body: '1,204 of 2,000 requests failed in the last 15 minutes.', target: { ...ON, page: ['workers', 'api', 'logs'] } }]);
    expect(watch.looks.errors!.wrong).toEqual(['api']);
    await pass(5 * HOUR);
    expect(told).toHaveLength(1);
    expect(JSON.stringify(file.memory)).not.toContain('api');
  });

  it('tells about websites with server errors, ten domains at a time', async () => {
    const zones = Array.from({ length: 12 }, (_, i) => ({ id: `z${i}`, name: `z${i}.example`, status: i === 11 ? 'pending' : 'active', account: A }));
    let bad: string[] = [];
    const asked: string[][] = [];
    const cf = cloudflare({ '/zones': zones, WatchSites: ({ zones: ids }: { zones: string[] }) => {
      asked.push(ids);
      return { data: { viewer: { zones: ids.map((zoneTag) => ({ zoneTag, all: [{ count: 80 }], failed: bad.includes(zoneTag) ? [{ count: 20 }] : [] })) } } };
    } });
    const { watch, told, pass } = app();
    void watch.set(only('sites'));
    watch.begin('one', cf.client, ['one']);
    await pass(5 * MINUTE);
    expect(asked[0]).toHaveLength(10);
    expect(asked[1]).toEqual(['z10']);
    bad = ['z10'];
    await pass(6 * MINUTE);
    expect(told).toEqual([{ title: 'Website has errors: z10.example', body: 'About 20 of 80 requests in the last 15 minutes got a server error.', target: { ...ON, page: ['zones', 'z10'] } }]);
  });

  it('understands when statistics are refused, although the answer looks fine', async () => {
    const cf = cloudflare({ '/accounts': [A], WatchWorkers: { ok: true, status: 200, ms: 1, errors: [{ message: 'not authorized for that account' }], result: { data: null } } }), { watch, pass } = app();
    void watch.set(only('errors'));
    watch.begin('one', cf.client, ['one']);
    await pass(HOUR);
    expect(cf.count('/graphql')).toBe(1);
    expect(watch.looks.errors).toMatchObject({ some: false, refused: [{ needs: 'Account Analytics' }] });
  });

  it('passes on alerts from Cloudflare, once for all who got them, and forgets old ones', async () => {
    const HISTORY = '/accounts/acc-a/alerting/v3/history';
    const alert = (id: string, sent: string, name = 'Attack') => ({ id, policy_id: 'p1', name, description: 'Somebody attacks example.com', sent, mechanism: id });
    const cf = cloudflare({ '/accounts': [A], [HISTORY]: [alert('a', '2026-11-30T10:00:05Z')] }), { watch, told, pass, file } = app();
    void watch.set(only('alerts'));
    watch.begin('one', cf.client, ['one']);
    await pass(5 * MINUTE);
    expect(told).toEqual([]);
    cf.lists[HISTORY] = [alert('b', '2026-12-01T08:05:01Z'), alert('c', '2026-12-01T08:05:03Z')];
    await pass(6 * MINUTE);
    expect(told).toEqual([{ title: 'Cloudflare: Attack', body: 'Somebody attacks example.com', target: { ...ON, page: ['notifications', 'history'] } }]);
    expect(Object.keys(file.memory.one.alerts!['acc-a'].known)).toHaveLength(1);
    await pass(HOUR);
    expect([told.length, watch.looks.alerts!.wrong]).toEqual([1, []]);
  });

  it('tells about registered domains that end without a renewal', async () => {
    const domain = (name: string, days: number, auto_renew: boolean) => ({ domain_name: name, expires_at: inDays(days), auto_renew });
    const cf = cloudflare({ '/accounts': [A], '/accounts/acc-a/registrar/registrations': [domain('kept.example', 5, true), domain('far.example', 200, false), domain('soon.example', 31, false)] }), { watch, told, pass } = app();
    void watch.set(only('renewals'));
    watch.begin('one', cf.client, ['one']);
    await pass(12 * HOUR);
    expect(told).toEqual([]);
    await pass(2 * DAY);
    expect(told.map((n) => n.title)).toEqual(['Domain expires in 30 days: soon.example']);
    expect(told[0].target.page).toEqual(['registrar']);
  });

  it('does not call it a problem when something new is live', async () => {
    const PAGES = '/accounts/acc-a/pages/projects';
    const cf = cloudflare({ '/accounts': [A], [PAGES]: [{ id: 'p1', name: 'docs', canonical_deployment: { id: 'd1' } }], '/accounts/acc-a/workers/scripts': [], [TUNNELS]: [tunnel('office', 'healthy')] }), { watch, told, pass } = app();
    void watch.set(only('deploys', 'tunnels'));
    watch.begin('one', cf.client, ['one']);
    await pass(5 * MINUTE);
    Object.assign(cf.lists, { [PAGES]: [{ id: 'p1', name: 'docs', canonical_deployment: { id: 'd2' } }], [TUNNELS]: [tunnel('office', 'down')] });
    await pass(6 * MINUTE);
    expect(told.map((n) => [n.title, n.body])).toEqual([['2 things happened at Cloudflare', 'Tunnel down: office\nNew version is live: docs']]);
  });
});

describe('how Cloudflare is asked', () => {
  const zones = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `z${i}`, name: `z${i}.example`, status: 'active', account: A, plan: { legacy_id: 'enterprise' } }));

  it('stays far below the limit, whatever there is to look at', async () => {
    const lists: Record<string, unknown> = { '/accounts': [A, B], '/zones': zones(300) };
    for (const { id } of zones(300)) Object.assign(lists, { [`/zones/${id}/ssl/certificate_packs`]: [], [`/zones/${id}/custom_certificates`]: [] });
    for (const { id } of [A, B]) Object.assign(lists, { [`/accounts/${id}/cfd_tunnel`]: [], [`/accounts/${id}/pages/projects`]: Array.from({ length: 400 }, (_, i) => ({ id: `${i}`, name: `${i}` })), [`/accounts/${id}/workers/scripts`]: [], [`/accounts/${id}/alerting/v3/history`]: [], [`/accounts/${id}/registrar/registrations`]: [] });
    Object.assign(lists, { WatchWorkers: { data: { viewer: { accounts: [] } } }, WatchSites: { data: { viewer: { zones: [] } } } });
    const cf = cloudflare(lists), { watch, pass, file } = app();
    void watch.set(only(...WATCHED));
    watch.begin('one', cf.client, ['one']);
    await pass(2 * HOUR);
    const most = Math.max(...cf.asked.map((a) => cf.asked.filter((b) => b.at >= a.at && b.at < a.at + 5 * MINUTE).length));
    expect(most).toBeLessThanOrEqual(150);
    expect(watch.looks.certificates).toMatchObject({ some: true, wrong: [] });
    // The disk is left alone while nothing changes.
    const { writes } = file;
    await pass(2 * HOUR);
    expect(file.writes).toBe(writes);
  });

  it('does not ask at all while everything is off, nobody is connected, or there is no network', async () => {
    const cf = cloudflare({ '/accounts': [A], [TUNNELS]: [] }), { watch, net, pass } = app();
    watch.begin('one', cf.client, ['one']);
    await pass(HOUR);
    net.online = false;
    void watch.set(only(...WATCHED));
    await pass(HOUR);
    net.online = true;
    watch.begin(null);
    await pass(HOUR);
    expect(cf.asked).toEqual([]);
  });

  it('never asks again for what the token may not read', async () => {
    const cf = cloudflare({
      '/accounts': [A, B], [TUNNELS]: failure(403), '/accounts/acc-b/cfd_tunnel': [tunnel('lab', 'healthy')], '/zones': zones(50), ...Object.fromEntries(zones(50).map(({ id }) => [`/zones/${id}/ssl/certificate_packs`, failure(403)])),
      '/accounts/acc-a/pages/projects': [], '/accounts/acc-b/pages/projects': [], '/accounts/acc-a/workers/scripts': [{ id: 'api', tag: 't' }], '/accounts/acc-b/workers/scripts': [], '/accounts/acc-a/builds/builds/latest': failure(401, 'Invalid token'),
    });
    const { watch, pass } = app();
    void watch.set(only('tunnels', 'certificates', 'builds'));
    watch.begin('one', cf.client, ['one']);
    await pass(DAY + HOUR);
    expect([cf.count(TUNNELS), cf.count('/accounts/acc-a/builds/builds/latest'), cf.count('/accounts/acc-a/workers/scripts')]).toEqual([1, 1, 1]);
    expect(cf.paths().filter((p) => p.endsWith('certificate_packs'))).toHaveLength(3);
    expect(cf.count('/accounts/acc-b/cfd_tunnel')).toBeGreaterThan(200);
    expect(watch.looks).toMatchObject({
      tunnels: { some: true, refused: [{ needs: 'Cloudflare Tunnel', said: 'Authentication error' }] },
      certificates: { some: false, refused: [{ needs: 'SSL and Certificates' }] },
      builds: { some: true, refused: [{ needs: 'Workers CI', said: 'Invalid token' }] },
    });
    // After a change of the token, the person turns it off and on.
    cf.lists[TUNNELS] = [tunnel('office', 'healthy')];
    void watch.set(only('certificates', 'builds'));
    void watch.set(only('tunnels', 'certificates', 'builds'));
    await pass(MINUTE);
    expect([cf.count(TUNNELS), watch.looks.tunnels!.refused]).toEqual([2, []]);
  });

  it('uses the owners of the domains if the token lists no account, and gives up if it sees nothing', async () => {
    const cf = cloudflare({ '/accounts': failure(403), '/zones': zones(2), [TUNNELS]: [tunnel('office', 'healthy')] }), one = app();
    void one.watch.set(only('tunnels'));
    one.watch.begin('one', cf.client, ['one']);
    await one.pass(5 * HOUR);
    expect(one.watch.looks.tunnels!.some).toBe(true);
    expect(cf.count('/accounts')).toBe(1);

    const none = cloudflare({ '/accounts': failure(401), '/zones': failure(401) }), two = app();
    void two.watch.set(only(...WATCHED));
    two.watch.begin('one', none.client, ['one']);
    await two.pass(5 * HOUR);
    expect(none.asked.length).toBeLessThanOrEqual(5);
    for (const kind of WATCHED) expect(two.watch.looks[kind]).toMatchObject({ some: false, refused: [{ needs: 'Zone' }] });
  });

  it('waits after too many requests, and tries again after other problems without telling old news', async () => {
    const cf = cloudflare({ '/accounts': [A], [TUNNELS]: [tunnel('office', 'healthy')] }), { watch, told, pass } = app();
    void watch.set(only('tunnels'));
    watch.begin('one', cf.client, ['one']);
    await pass(5 * MINUTE);
    cf.lists[TUNNELS] = failure(429, 'Rate limit');
    await pass(4 * MINUTE);
    const before = cf.count(TUNNELS);
    expect(watch.looks.tunnels!.error).toBe('Rate limit');
    await pass(7 * MINUTE);
    expect(cf.count(TUNNELS)).toBe(before);
    cf.lists[TUNNELS] = { ok: false, status: 0, ms: 1, errors: [{ message: 'Could not reach Cloudflare' }] };
    await pass(10 * MINUTE);
    expect(cf.count(TUNNELS)).toBeGreaterThan(before);
    cf.lists[TUNNELS] = [tunnel('office', 'healthy')];
    await pass(10 * MINUTE);
    expect([told, watch.looks.tunnels!.error]).toEqual([[], undefined]);
  });
});

describe('several logins', () => {
  it('watches only the one in use, and tells nothing of the one before', async () => {
    const one = cloudflare({ '/accounts': [A], [TUNNELS]: [tunnel('office', 'healthy')] });
    const two = cloudflare({ '/accounts': [B], '/accounts/acc-b/cfd_tunnel': [tunnel('lab', 'healthy')] });
    const { watch, told, pass, file } = app();
    void watch.set(only('tunnels'));
    watch.begin('one', one.client, ['one', 'two']);
    await pass(5 * MINUTE);
    // The answer is on its way while the login changes.
    let answer = (_: unknown) => {};
    one.lists[TUNNELS] = () => new Promise((done) => { answer = done; });
    await pass(3 * MINUTE);
    watch.begin('two', two.client, ['one', 'two']);
    answer([tunnel('office', 'down')]);
    const asked = one.asked.length;
    await pass(30 * MINUTE);
    expect([told, one.asked.length, Object.keys(file.memory).sort()]).toEqual([[], asked, ['one', 'two']]);
    expect(watch.looks.tunnels!.wrong).toEqual([]);

    // Back again: only now, it is told.
    one.lists[TUNNELS] = [tunnel('office', 'down')];
    watch.begin('one', one.client, ['one', 'two']);
    await pass(2 * MINUTE);
    expect(told.map((n) => n.title)).toEqual(['Tunnel down: office']);

    watch.begin(null);
    watch.forget('one');
    expect(Object.keys(file.memory)).toEqual(['two']);
    await pass(30 * MINUTE);
    expect(told).toHaveLength(1);
    watch.begin('three', two.client, ['three']);
    expect(Object.keys(file.memory)).toEqual([]);
  });

  it('forgets what is turned off, so that turning it on again starts with a first look', async () => {
    const cf = cloudflare({ '/accounts': [A], [TUNNELS]: [tunnel('office', 'healthy')] }), { watch, told, pass, file } = app();
    void watch.set(only('tunnels'));
    watch.begin('one', cf.client, ['one']);
    await pass(5 * MINUTE);
    void watch.set(only());
    expect(file.memory).toEqual({ one: {} });
    cf.lists[TUNNELS] = [tunnel('office', 'down')];
    await pass(20 * MINUTE);
    void watch.set(only('tunnels'));
    await pass(20 * MINUTE);
    expect([told, watch.looks.tunnels!.wrong]).toEqual([[], ['office']]);
  });
});
