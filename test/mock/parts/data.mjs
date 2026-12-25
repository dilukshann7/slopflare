// Behaviour of single products that test/mock/resources.mjs cannot derive from their definition.
import { SEEDS } from '../seeds.mjs';

export default async function ({ is, A, body, db, ok }) {
  let m;
  // The server refuses this on purpose. A test can switch the permission on.
  if (db.logpush && is(`GET ${A}/logpush/jobs`)) { ok(SEEDS['logpush/logpush']); return true; }
  // Cloudflare keeps the policies of an application that an update does not mention.
  if (body && !('policies' in body) && (m = is(`PUT ${A}/access/apps/([\\w-]+)`))) {
    const apps = db.products.get('access/apps') ?? [], at = apps.findIndex((app) => app.id === m[2]);
    if (at < 0) return false;
    apps[at] = { ...structuredClone(body), id: m[2], policies: apps[at].policies };
    ok(apps[at]);
    return true;
  }
  return false;
}
