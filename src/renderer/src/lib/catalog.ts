/** Rules of the data catalog of a bucket. Cloudflare calls it Basin Catalog, and called it R2 Data Catalog before. */

export interface Maintenance {
  compaction?: { state: string; target_size_mb: string };
  snapshot_expiration?: { state: string; max_snapshot_age: string; min_snapshots_to_keep: number };
}

export interface CatalogInfo {
  id: string;
  name: string;
  bucket: string;
  status: string;
  catalog_uri?: string;
  jurisdiction?: string;
  credential_status?: string | null;
  maintenance_config?: Maintenance | null;
}

/** Cloudflare offers the catalog only for these. */
export const hasCatalog = (jurisdiction: string) => jurisdiction === 'default' || jurisdiction === 'fedramp';

export const SIZES = ['64', '128', '256', '512'];
const UNITS: Record<string, string> = { d: 'day', h: 'hour', m: 'minute', s: 'second' };
export const AGE_UNITS: [string, string][] = [['d', 'days'], ['h', 'hours'], ['m', 'minutes'], ['s', 'seconds']];

/** "7d" as "7 days". */
export function ageText(age: string): string {
  const [, n, unit] = age.match(/^(\d+)([dhms])$/) ?? [];
  return unit ? `${Number(n).toLocaleString('en-US')} ${UNITS[unit]}${Number(n) === 1 ? '' : 's'}` : age;
}

/** What the person chooses. Everything is there, also what is only used once something is turned on. */
export interface MaintenanceForm {
  compact: boolean;
  size: string;
  expire: boolean;
  age: string;
  unit: string;
  least: string;
}

/** Without an answer from Cloudflare, the values that it names as its own. */
export function maintenanceForm({ compaction, snapshot_expiration: snapshots }: Maintenance): MaintenanceForm {
  const [, age = '7', unit = 'd'] = snapshots?.max_snapshot_age.match(/^(\d+)([dhms])$/) ?? [];
  return { compact: compaction?.state === 'enabled', size: compaction?.target_size_mb ?? '128', expire: snapshots?.state === 'enabled', age, unit, least: String(snapshots?.min_snapshots_to_keep ?? 100) };
}

export function maintenanceProblem({ expire, age, least }: MaintenanceForm): string | null {
  if (!expire) return null;
  if (!/^\d{1,9}$/.test(age) || !Number(age)) return 'The age has to be a whole number of at least 1.';
  if (!/^\d{1,9}$/.test(least) || !Number(least)) return 'At least one snapshot has to stay.';
  return null;
}

/** What to send: only the part that is different, with all of its values. Null if nothing is. */
export function maintenanceChange(before: MaintenanceForm, after: MaintenanceForm): Maintenance | null {
  const change: Maintenance = {};
  const same = (...keys: (keyof MaintenanceForm)[]) => keys.every((k) => before[k] === after[k]);
  // Values behind a switch that is off do not count: nobody sees them.
  if (!same('compact') || (after.compact && !same('size'))) change.compaction = { state: after.compact ? 'enabled' : 'disabled', target_size_mb: after.compact ? after.size : before.size };
  if (!same('expire') || (after.expire && !same('age', 'unit', 'least'))) {
    const { age, unit, least } = after.expire ? after : before;
    change.snapshot_expiration = { state: after.expire ? 'enabled' : 'disabled', max_snapshot_age: `${Number(age)}${unit}`, min_snapshots_to_keep: Number(least) };
  }
  return Object.keys(change).length ? change : null;
}

const SECONDS: Record<string, number> = { d: 86_400, h: 3600, m: 60, s: 1 };
/** Whether snapshots may go that would have stayed before. */
export const deletesMore = (before: MaintenanceForm, after: MaintenanceForm) => after.expire && (!before.expire || Number(after.age) * SECONDS[after.unit] < Number(before.age) * SECONDS[before.unit] || Number(after.least) < Number(before.least));
