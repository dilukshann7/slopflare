// Traffic for the overview. Tests set `db.home` to { deny: ['account', 'zones', 'workers', 'kv'], empty: true, keeps: 32, broken: zoneId, slow: 500 }
// to refuse what the token may not see, to have no totals of the account, to refuse days that are older than that, and queries with that domain, or to answer late.
const DAY = 86_400_000, HOUR = 3_600_000;
const sizeOf = (slot) => (slot.includes('T') ? HOUR : DAY);
/** Counts days, also with a fraction for an hour. */
const number = (slot) => Date.parse(slot) / DAY;
const slots = (from, to) => { const size = sizeOf(from); return Array.from({ length: Math.round((Date.parse(to) - Date.parse(from)) / size) + 1 }, (_, i) => { const at = new Date(Date.parse(from) + i * size).toISOString(); return size === DAY ? at.slice(0, 10) : at.replace('.000Z', 'Z'); }); };
/** The share of a day or an hour that is over. */
const over = (slot) => Math.min(1, Math.max(0, (Date.now() - Date.parse(slot)) / sizeOf(slot)));
/** Goes up and down and grows slowly, always the same for the same time. */
const level = (slot, seed) => { const n = number(slot); return (sizeOf(slot) === HOUR ? (1 + 0.6 * Math.sin((n % 1) * 2 * Math.PI - 1.2)) / 24 : 1) * (1 + 0.3 * Math.sin((Math.floor(n) + seed) / 1.9) + 0.1 * Math.sin((Math.floor(n) * (seed + 2)) / 2.3) + 0.25 * Math.sin(Math.floor(n) / 21)); };

const COUNTRIES = [['LK', 0.33], ['IN', 0.21], ['US', 0.18], ['DE', 0.09], ['GB', 0.07], ['AU', 0.03], ['SG', 0.02], ['NL', 0.02], ['FR', 0.015], ['CA', 0.012], ['T1', 0.008], ['XX', 0.015]];
const CONTENTS = [['html', 0.24], ['js', 0.21], ['jpeg', 0.16], ['json', 0.13], ['css', 0.1], ['webp', 0.09], ['png', 0.05], ['empty', 0.02]];
const BROWSERS = [['ChromeMobile', 0.36], ['Chrome', 0.31], ['MobileSafari', 0.17], ['Safari', 0.08], ['Edge', 0.05], ['Firefox', 0.03]];
const split = (list, whole, id, value = 'requests') => list.map(([name, share]) => ({ [id]: name, [value]: Math.round(whole * share) })).filter((x) => x[value] > 0);

/** One day or hour of one domain. */
function traffic(slot, z) {
  const requests = Math.round((41_000 / (z + 1) ** 1.4) * level(slot, z) * over(slot)), cachedRequests = Math.round(requests * Math.max(0.2, 0.71 - z * 0.06)), pageViews = Math.round(requests / 8);
  // The server had a bad day last week, and is a little shaky ever since.
  const age = Math.floor(Date.now() / DAY) - Math.floor(number(slot)), bad = age === 3 ? 0.021 : 0.0022 + 0.0014 * Math.sin(number(slot) * 5);
  return {
    dimensions: { slot }, uniq: { uniques: Math.round(requests / 13) },
    sum: {
      requests, cachedRequests, bytes: requests * (31_000 + z * 2000), cachedBytes: cachedRequests * 28_000, encryptedRequests: Math.round(requests * (0.991 - z * 0.02)), threats: Math.round(requests / 2900), pageViews,
      countryMap: split(COUNTRIES, requests, 'clientCountryName'), contentTypeMap: split(CONTENTS, requests, 'edgeResponseContentTypeName'), browserMap: split(BROWSERS, pageViews, 'uaBrowserFamily', 'pageViews'),
      responseStatusMap: split([[200, 0.845 - bad], [304, 0.075], [404, 0.032], [301, 0.024], [403, 0.012], [206, 0.008], [522, bad * 0.7], [502, bad * 0.3]], requests, 'edgeResponseStatus'),
      clientHTTPVersionMap: split([['HTTP/2', 0.55], ['HTTP/3', 0.31], ['HTTP/1.1', 0.14]], requests, 'clientHTTPProtocol'), clientSSLMap: split([['TLSv1.3', 0.83], ['TLSv1.2', 0.161], ['none', 0.009]], requests, 'clientSSLProtocol'),
    },
  };
}
// The third domain has times without any traffic, which Cloudflare leaves out.
const of = (z, from, to) => slots(from, to).filter((d) => z !== 2 || Math.floor(number(d)) % 5 !== 1).map((d) => traffic(d, z));
const MAPS = { countryMap: 'clientCountryName', responseStatusMap: 'edgeResponseStatus', contentTypeMap: 'edgeResponseContentTypeName', browserMap: 'uaBrowserFamily', clientHTTPVersionMap: 'clientHTTPProtocol', clientSSLMap: 'clientSSLProtocol' };
/** All domains of the account in one answer. Fewer people than the sum, because some visit more than one. */
function together(count, from, to) {
  const lists = Array.from({ length: count }, (_, z) => new Map(of(z, from, to).map((d) => [d.dimensions.slot, d])));
  return slots(from, to).map((slot) => {
    const days = lists.flatMap((l) => l.get(slot) ?? []), sum = {};
    for (const d of days) for (const [k, v] of Object.entries(d.sum)) {
      if (!MAPS[k]) { sum[k] = (sum[k] ?? 0) + v; continue; }
      const id = MAPS[k], value = k === 'browserMap' ? 'pageViews' : 'requests', list = (sum[k] ??= []);
      for (const x of v) { const old = list.find((o) => o[id] === x[id]); if (old) old[value] += x[value]; else list.push({ ...x }); }
    }
    return { dimensions: { slot }, uniq: { uniques: Math.round(days.reduce((n, d) => n + d.uniq.uniques, 0) * 0.92) }, sum };
  });
}

export default async function ({ is, A, body, db, fail, send }) {
  const home = db.home ?? {};
  if (home.deny?.includes('kv') && is(`GET ${A}/storage/kv/namespaces`)) { fail(403, 10000, 'Authentication error'); return true; }
  if (!is('POST /graphql')) return false;
  const { query, variables: v } = body;
  if (home.slow) await new Promise((r) => setTimeout(r, home.slow));
  const refuse = (message, code) => { send(200, { data: null, errors: [{ message, path: ['viewer'], extensions: { code } }] }); return true; };
  const old = (slot) => home.keeps && number(new Date().toISOString()) - number(slot) > home.keeps + 1;
  if (/HomeAccount|HomeDomains/.test(query)) {
    if (home.deny?.includes('account')) return refuse('not authorized for that account', 'authz');
    if (old(v.from)) return refuse(`cannot request data older than ${home.keeps * 86_400}s`, 'budget');
  }
  if (query.includes('HomeTraffic')) {
    if (home.deny?.includes('zones')) return refuse('not authorized for that zone', 'authz');
    if (v.zones.length > 10) return refuse('too many zones: 10 are allowed', 'budget');
    if (v.zones.includes(home.broken)) return refuse(`zone '${home.broken}' does not have access to the path`, 'authz');
    if (old(v.from)) return refuse(`cannot request data older than ${home.keeps * 86_400}s`, 'budget');
  }
  if (query.includes('HomeWorkers')) {
    if (home.deny?.includes('workers')) return refuse('not authorized for that account', 'authz');
    if (old(v.since)) return refuse(`cannot request data older than ${home.keeps * 86_400}s`, 'budget');
  }
  return false;
}

export function graphql(query, v, db) {
  const all = db.zones.filter((z) => z.account.id === (v.account ?? z.account.id)).map((z) => z.id), active = db.zones.filter((z) => z.status === 'active').length;
  if (query.includes('HomeAccount')) return { viewer: { accounts: [{ days: all.length && !db.home?.empty ? together(active, v.from, v.to) : [] }] } };
  if (query.includes('HomeDomains')) {
    const groups = db.home?.empty ? [] : all.slice(0, active).flatMap((zoneTag, z) => of(z, v.from, v.to).map(({ dimensions, sum }) => ({ dimensions: { zoneTag, slot: dimensions.slot }, sum: { requests: sum.requests, cachedRequests: sum.cachedRequests, bytes: sum.bytes, pageViews: sum.pageViews }, ratio: { status5xx: sum.responseStatusMap.filter((s) => s.edgeResponseStatus >= 500).reduce((n, s) => n + s.requests, 0) / (sum.requests || 1) } })));
    return { viewer: { accounts: [{ groups }] } };
  }
  if (query.includes('HomeTraffic')) return { viewer: { zones: v.zones.map((zoneTag) => ({ zoneTag, days: of(all.indexOf(zoneTag), v.from, v.to) })) } };
  if (query.includes('HomeWorkers')) {
    if (v.account !== db.accounts[0].id || !db.workers.length) return { viewer: { accounts: [{ days: [], total: [] }] } };
    const hourly = query.includes('datetimeHour'), cut = (t) => (hourly ? `${t.slice(0, 13)}:00:00Z` : t.slice(0, 10));
    const days = slots(cut(v.since), cut(v.until)).map((slot) => {
      const requests = Math.round(8600 * level(slot, 5) * over(slot));
      return { dimensions: { slot }, sum: { requests, errors: Math.round(requests / 430) } };
    });
    return { viewer: { accounts: [{ days, total: [{ quantiles: { cpuTimeP50: 1840 } }] }] } };
  }
}
