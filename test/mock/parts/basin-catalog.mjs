// The data catalog of R2 buckets. Names are made up.
const usual = () => ({ compaction: { state: 'disabled', target_size_mb: '128' }, snapshot_expiration: { state: 'disabled', max_snapshot_age: '7d', min_snapshots_to_keep: 100 }, interval: '1h' });

function setup(db, hex) {
  const uuid = (seed) => hex(seed).replace(/^(.{8})(.{4})(.{4})(.{4})/, '$1-$2-$3-$4-');
  const [{ id: account }] = db.accounts;
  const make = (bucket, extra) => ({ id: uuid(`catalog ${bucket}`), name: `${account}_${bucket}`, bucket, status: 'active', catalog_uri: `https://catalog.example.com/${account}/${bucket}`, jurisdiction: 'default', credential_status: 'absent', maintenance_config: usual(), ...extra });
  return (db.catalogs ??= { make, all: new Map([['media', make('media', { credential_status: 'present', maintenance_config: { ...usual(), compaction: { state: 'enabled', target_size_mb: '256' } } })]]) });
}

export default async function ({ is, A, body, db, ok, fail, res, hex }) {
  const m = is(`(GET|POST) ${A}/basin-catalog/([\\w-]+)(?:/([\\w/-]+))?`);
  if (!m) return false;
  const { make, all } = setup(db, hex), [, method, , bucket, what = ''] = m, catalog = all.get(bucket);
  const done = (result) => (ok(result), true), refuse = (...why) => (fail(...why), true);
  if (method === 'POST' && what === 'enable') {
    if (catalog?.status === 'active') return refuse(409, 40901, 'Catalog is already enabled');
    if (!catalog && body?.jurisdiction === 'fedramp' && !body.credential?.token) return refuse(400, 40005, 'A credential is required to enable a catalog in this jurisdiction');
    if (catalog) catalog.status = 'active';
    else all.set(bucket, make(bucket, { jurisdiction: body?.jurisdiction ?? 'default', credential_status: body?.credential ? 'present' : 'absent' }));
    const { id, name, catalog_uri } = all.get(bucket);
    return done({ id, name, catalog_uri });
  }
  if (!catalog) return refuse(404, 40401, 'Catalog not found');
  if (method === 'GET' && !what) return done(catalog);
  if (method === 'POST' && what === 'disable') { catalog.status = 'inactive'; res.writeHead(204).end(); return true; }
  if (method === 'POST' && what === 'credential') {
    if (!body?.token) return refuse(400, 40001, 'token is required');
    catalog.credential_status = 'present';
    return done(null);
  }
  if (method === 'POST' && what === 'maintenance-configs') {
    const { compaction, snapshot_expiration: snapshots } = body ?? {}, now = catalog.maintenance_config;
    if (compaction?.target_size_mb && !['64', '128', '256', '512'].includes(compaction.target_size_mb)) return refuse(400, 40002, 'Invalid target_size_mb');
    if (snapshots?.max_snapshot_age && !/^\d+(d|h|m|s)$/.test(snapshots.max_snapshot_age)) return refuse(400, 40003, 'Invalid max_snapshot_age');
    if (snapshots?.min_snapshots_to_keep !== undefined && !(Number.isInteger(snapshots.min_snapshots_to_keep) && snapshots.min_snapshots_to_keep >= 1)) return refuse(400, 40004, 'Invalid min_snapshots_to_keep');
    Object.assign(now.compaction, compaction);
    Object.assign(now.snapshot_expiration, snapshots);
    return done(now);
  }
  return false;
}
