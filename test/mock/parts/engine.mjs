// Refusals that a test switches on: an account without R2, a token that may only read, an outage.
export default async function ({ A, is, method, path, db, fail }) {
  if (db.r2Off && is(`\\w+ ${A}/r2/.*`)) return fail(403, 10042, 'Please enable R2 through the Cloudflare Dashboard.'), true;
  if (db.readOnly && method !== 'GET' && path !== '/graphql') return fail(403, 10000, 'Authentication error'), true;
  // Not a 5xx, because the app tries those again for a while.
  if (db.down && method === 'GET') return fail(400, 7003, 'This is a made-up outage.'), true;
  return false;
}
