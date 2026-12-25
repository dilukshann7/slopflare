// Behaviour of single products that test/mock/resources.mjs cannot derive from their definition.

export default async function ({ is, A, body, db, ok }) {
  let m;
  // Cloudflare keeps the policies of an application that an update does not mention.
  if (typeof body === 'object' && body && !('policies' in body) && (m = is(`PUT ${A}/access/apps/([\\w-]+)`))) {
    const apps = db.products.get('access/apps') ?? [], at = apps.findIndex((app) => app.id === m[2]);
    if (at < 0) return false;
    apps[at] = { ...structuredClone(body), id: m[2], policies: apps[at].policies };
    ok(apps[at]);
    return true;
  }
  return false;
}
