// Answers for generic products that test/mock/resources.mjs cannot derive from their definition.
import { ROLES } from '../seeds.mjs';

export default async function ({ is, A, body, db, ok, paged, daysAgo }) {
  let m;
  if (is(`GET ${A}/roles`)) { paged(ROLES); return true; }
  // Entries of a Gateway list are changed through the list itself.
  if ((body?.append || body?.remove) && (m = is(`PATCH ${A}/gateway/lists/([\\w-]+)`))) {
    const path = `gateway/lists/${m[2]}/items`, gone = body.remove ?? [];
    db.products.set(path, [...(body.append ?? []).map((entry) => ({ ...entry, created_at: daysAgo(0) })), ...(db.products.get(path) ?? []).filter((entry) => !gone.includes(entry.value))]);
    ok(db.products.get('gateway/lists').find((list) => list.id === m[2]));
    return true;
  }
  return false;
}
