// Workers for Platforms: finding and deleting the Workers of customers by tag, and their figures.
import { answer, chance, hours } from '../figures.mjs';

export default async function ({ is, A, q, db, ok, fail, send }) {
  const m = is(`(GET|DELETE) ${A}/workers/dispatch/namespaces/([\\w-]+)/scripts`);
  if (!m || (m[1] === 'GET' && !q.get('tags'))) return false;
  const place = `workers/dispatch/namespaces/${m[3]}/scripts`, rows = db.products.get(place) ?? [], rules = (q.get('tags') ?? '').split(',').map((r) => /^(.+):(yes|no)$/.exec(r));
  if (!q.get('tags') || rules.some((r) => !r)) return fail(400, 100122, 'tags: expected a list such as production:yes,staging:no'), true;
  const found = rows.filter((r) => rules.every(([, tag, way]) => !!r.script.tags?.includes(tag) === (way === 'yes')));
  if (m[1] === 'GET') return ok(found), true;
  const gone = found.slice(0, Number(q.get('limit') ?? 1000));
  db.products.set(place, rows.filter((r) => !gone.includes(r)));
  // This answer comes without the usual envelope.
  return send(200, { deleted: gone.map((r) => ({ id: r.script.tag })), deleted_count: gone.length, has_more: gone.length < found.length }), true;
}

const SIZE = { 'customer-1024-storefront': 620, 'customer-1187-checkout-with-local-payment-methods': 210, 'customer-2001': 45, demo: 3 };
function facts() {
  return hours().flatMap(({ t, busy }) => Object.entries(SIZE).flatMap(([scriptName, size]) => {
    const requests = Math.round(size * busy * (0.8 + 0.4 * chance(`${scriptName} ${t}`))), bad = scriptName.startsWith('customer-1187') ? 0.06 : 0.004, errors = Math.round(requests * bad * (1 + chance(`bad ${t}`))), cpu = 900 + size * 3 + 700 * chance(`cpu ${scriptName} ${t}`);
    const fact = (n, failed, status, httpResponseStatus) => ({ t, n, d: { scriptName, dispatchNamespaceName: 'production', status, httpResponseStatus }, v: { requests: n, errors: failed ? n : 0, cpuTimeP50: cpu, cpuTimeP99: cpu * 7, wallTimeP50: cpu * 12, wallTimeP99: cpu * 90 } });
    return [fact(requests - errors, false, 'success', chance(`404 ${t} ${scriptName}`) < 0.1 ? 404 : 200), ...(errors ? [fact(errors, true, chance(`why ${t}`) < 0.8 ? 'scriptThrewException' : 'exceededResources', 500)] : [])].filter((f) => f.n);
  }));
}
/** The figures of Workers have no "Groups" in their name, although they are grouped. */
const SET = 'workersInvocationsAdaptive';
export const graphql = (query, variables, db) => (/query CustomerWorkers\b/.test(query) ? answer(query.replaceAll(`${SET}(`, `${SET}Groups(`), variables, { [`${SET}Groups`]: facts }, variables.account === db.accounts[0].id) : undefined);
