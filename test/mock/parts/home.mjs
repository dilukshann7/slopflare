// Daily traffic for the overview. Tests set `db.home` to { deny: ['zones', 'workers', 'kv'], keeps: 32, broken: zoneId, slow: 500 }
// to refuse what the token may not see, days that are older than that, and queries with that domain, or to answer late.
const DAY = 86_400_000;
const number = (date) => Math.round(Date.parse(date) / DAY);
const iso = (n) => new Date(n * DAY).toISOString().slice(0, 10);
const span = (from, to) => Array.from({ length: number(to) - number(from) + 1 }, (_, i) => iso(number(from) + i));
/** The share of a day that is over. */
const over = (date) => Math.min(1, Date.now() / DAY - number(date));
/** Goes up and down and grows slowly, always the same for the same day. */
const level = (date, seed) => 1 + 0.3 * Math.sin((number(date) + seed) / 1.9) + 0.1 * Math.sin((number(date) * (seed + 2)) / 2.3) + 0.25 * Math.sin(number(date) / 21);

export default async function ({ is, A, body, db, fail, send }) {
  const home = db.home ?? {};
  if (home.deny?.includes('kv') && is(`GET ${A}/storage/kv/namespaces`)) { fail(403, 10000, 'Authentication error'); return true; }
  if (!is('POST /graphql')) return false;
  const { query, variables: v } = body;
  if (home.slow) await new Promise((r) => setTimeout(r, home.slow));
  const refuse = (message, code) => { send(200, { data: null, errors: [{ message, path: ['viewer'], extensions: { code } }] }); return true; };
  const old = (date) => home.keeps && number(new Date().toISOString().slice(0, 10)) - number(date) > home.keeps;
  if (query.includes('HomeTraffic')) {
    if (home.deny?.includes('zones')) return refuse('not authorized for that zone', 'authz');
    if (v.zones.length > 10) return refuse('too many zones: 10 are allowed', 'budget');
    if (v.zones.includes(home.broken)) return refuse(`zone '${home.broken}' does not have access to the path`, 'authz');
    if (old(v.from)) return refuse(`cannot request data older than ${home.keeps * 86_400}s`, 'budget');
  }
  if (query.includes('HomeWorkers')) {
    if (home.deny?.includes('workers')) return refuse('not authorized for that account', 'authz');
    if (old(v.since.slice(0, 10))) return refuse(`cannot request data older than ${home.keeps * 86_400}s`, 'budget');
  }
  return false;
}

export function graphql(query, v, db) {
  if (query.includes('HomeTraffic')) {
    const all = db.zones.map((z) => z.id);
    return { viewer: { zones: v.zones.map((zoneTag) => {
      const z = all.indexOf(zoneTag);
      // The third domain has days without any traffic, which Cloudflare leaves out.
      const dates = span(v.from, v.to).filter((d) => z !== 2 || number(d) % 5 !== 1);
      return { zoneTag, days: dates.map((date) => {
        const requests = Math.round((41_000 / (z + 1) ** 1.4) * level(date, z) * over(date));
        const cachedRequests = Math.round(requests * Math.max(0.2, 0.71 - z * 0.06));
        return { dimensions: { date }, uniq: { uniques: Math.round(requests / 13) }, sum: { requests, cachedRequests, bytes: requests * (31_000 + z * 2000), cachedBytes: cachedRequests * 28_000, threats: Math.round(requests / 2900), pageViews: Math.round(requests / 8) } };
      }) };
    }) } };
  }
  if (query.includes('HomeWorkers')) {
    if (v.account !== db.accounts[0].id || !db.workers.length) return { viewer: { accounts: [{ days: [], total: [] }] } };
    const days = span(v.since.slice(0, 10), v.until.slice(0, 10)).map((date) => {
      const requests = Math.round(8600 * level(date, 5) * over(date));
      return { dimensions: { date }, sum: { requests, errors: Math.round(requests / 430) } };
    });
    return { viewer: { accounts: [{ days, total: [{ quantiles: { cpuTimeP50: 1840 } }] }] } };
  }
}
