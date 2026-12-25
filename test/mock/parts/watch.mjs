// Statistics for the notifications. `db.failing` has the names of Workers and domains that answer with errors.
export function graphql(query, v, db) {
  const failing = db.failing ?? [];
  if (query.includes('WatchWorkers')) return { viewer: { accounts: [{ scripts: v.account === db.accounts[0].id ? db.workers.map(({ id }) => ({ dimensions: { scriptName: id }, sum: { requests: 420, errors: failing.includes(id) ? 97 : 1 } })) : [] }] } };
  if (query.includes('WatchSites')) return { viewer: { zones: db.zones.filter((z) => v.zones.includes(z.id)).map((z) => ({ zoneTag: z.id, all: [{ count: 900 }], failed: failing.includes(z.name) ? [{ count: 310 }] : [] })) } };
}
