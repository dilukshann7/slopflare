/** Copying buckets into R2. Cloudflare calls this Super Slurper. */
export type Vendor = 's3' | 'gcs' | 'r2';
export interface Draft {
  from: 's3' | 'like-s3' | 'gcs' | 'r2';
  bucket: string; region: string; endpoint: string; prefix: string; jurisdiction: string;
  keyId: string; secret: string; keyFile: string;
  target: string; targetJurisdiction: string; targetKeyId: string; targetSecret: string; same: boolean;
  overwrite: boolean;
}
export const EMPTY: Draft = { from: 's3', bucket: '', region: '', endpoint: '', prefix: '', jurisdiction: 'default', keyId: '', secret: '', keyFile: '', target: '', targetJurisdiction: 'default', targetKeyId: '', targetSecret: '', same: false, overwrite: false };

export const VENDORS: Record<Draft['from'], string> = { s3: 'Amazon S3', 'like-s3': 'Other storage that works like S3', gcs: 'Google Cloud Storage', r2: 'R2' };
export const vendorName = ({ vendor, endpoint }: { vendor?: string; endpoint?: string | null }) => (vendor === 's3' && endpoint ? 'S3 compatible' : VENDORS[vendor as Draft['from']] ?? vendor ?? '');

/** The two values that Cloudflare needs from the key file of a Google service account. */
export function serviceAccount(text: string): { clientEmail: string; privateKey: string } {
  let file: { client_email?: unknown; private_key?: unknown } | null;
  try {
    file = JSON.parse(text);
  } catch {
    throw new Error('This is not the JSON key file of a service account.');
  }
  if (typeof file?.client_email !== 'string' || typeof file.private_key !== 'string' || !file.client_email || !file.private_key) throw new Error('This file has no client_email and private_key. Download a new JSON key of the service account.');
  return { clientEmail: file.client_email, privateKey: file.private_key };
}

const bucketProblem = (name: string) => (!name.trim() ? 'The name of the bucket is required.' : /[\s/\\:]/.test(name.trim()) ? 'Enter only the name of the bucket, without s3:// and without a folder.' : null);

export function sourceProblem(d: Draft): string | null {
  const bucket = bucketProblem(d.bucket);
  if (bucket) return bucket;
  if (d.from === 'like-s3') {
    if (!d.endpoint.trim()) return 'The address of the storage is required.';
    if (!/^https:\/\/[^\s/?#]+\/?$/i.test(d.endpoint.trim())) return 'Write the address of the storage without the bucket, such as https://s3.eu-central-003.backblazeb2.com.';
  }
  if (d.from === 'gcs') {
    if (!d.keyFile.trim()) return 'The key file is required.';
    try { serviceAccount(d.keyFile); } catch (e) { return (e as Error).message; }
  } else if (!d.keyId.trim() || !d.secret.trim()) return 'Both parts of the key are required.';
  return null;
}
export function targetProblem(d: Draft): string | null {
  if (!d.target) return 'Choose a bucket.';
  if (sameNames(d) && (usesSame(d) || d.targetKeyId.trim() === d.keyId.trim())) return 'The source and the target are the same bucket.';
  return !usesSame(d) && (!d.targetKeyId.trim() || !d.targetSecret.trim()) ? 'Both parts of the key are required.' : null;
}
/** Source and target have the same name. With different keys, these can be buckets of two accounts, or one bucket with two keys. */
export const sameNames = (d: Draft) => d.from === 'r2' && d.target === d.bucket.trim() && d.targetJurisdiction === d.jurisdiction;
/** One R2 key can be allowed to use both buckets. */
export const usesSame = (d: Draft) => d.from === 'r2' && d.same;

const keys = (id: string, secret: string) => ({ accessKeyId: id.trim(), secretAccessKey: secret.trim() });
export function sourceBody(d: Draft) {
  // The start of a name can have a space at its end.
  const common = { bucket: d.bucket.trim(), ...(d.prefix && { pathPrefix: d.prefix }) };
  if (d.from === 'gcs') return { vendor: 'gcs', ...common, secret: serviceAccount(d.keyFile) };
  if (d.from === 'r2') return { vendor: 'r2', ...common, jurisdiction: d.jurisdiction, secret: keys(d.keyId, d.secret) };
  return { vendor: 's3', ...common, ...(d.region.trim() && { region: d.region.trim() }), ...(d.from === 'like-s3' && { endpoint: d.endpoint.trim().replace(/\/$/, '') }), secret: keys(d.keyId, d.secret) };
}
export const targetBody = (d: Draft) => ({ vendor: 'r2', bucket: d.target, jurisdiction: d.targetJurisdiction, secret: usesSame(d) ? keys(d.keyId, d.secret) : keys(d.targetKeyId, d.targetSecret) });
/** Cloudflare overwrites files if nothing is said, so it is always said. */
export const jobBody = (d: Draft) => ({ overwrite: d.overwrite, source: sourceBody(d), target: targetBody(d) });

export interface Job {
  id: string; status: string; createdAt: string; finishedAt: string | null; overwrite: boolean;
  source: { vendor: string; bucket: string; endpoint?: string | null; pathPrefix?: string | null; keys?: string[] | null; jurisdiction?: string };
  target: { vendor?: string; bucket: string; jurisdiction?: string };
}
export const STATUS: Record<string, string> = { running: 'Copying', paused: 'Paused', completed: 'Finished', aborted: 'Stopped' };
export const isOver = (status: string) => status === 'completed' || status === 'aborted';

export interface Progress { objects?: number; transferredObjects?: number; skippedObjects?: number; failedObjects?: number; status?: string }
/** How far a job is. The number of files grows while Cloudflare still looks for them. */
export function progressOf(p: Progress) {
  const copied = p.transferredObjects ?? 0, skipped = p.skippedObjects ?? 0, failed = p.failedObjects ?? 0, found = p.objects ?? 0, done = copied + skipped + failed;
  return { found, copied, skipped, failed, done, share: found > 0 ? Math.min(1, done / found) : undefined };
}

export interface Log { createdAt: string; logType: string; message: string | null; objectKey: string | null }
const LOGS: Record<string, [label: string, kind: 'info' | 'skip' | 'bad']> = {
  migrationStart: ['Started', 'info'], migrationComplete: ['Finished', 'info'], migrationAbort: ['Stopped', 'info'], migrationPause: ['Paused', 'info'], migrationResume: ['Continued', 'info'],
  migrationError: ['The job failed', 'bad'], migrationErrorFailedContinuation: ['The job could not go on', 'bad'], importErrorRetryExhaustion: ['Not copied after several tries', 'bad'],
  importSkippedStorageClass: ['Skipped, because its storage class cannot be read directly', 'skip'], importSkippedOversized: ['Skipped, because it is too large', 'skip'], importSkippedEmptyObject: ['Skipped, because it is empty', 'skip'],
  importSkippedUnsupportedContentType: ['Skipped, because its type is not supported', 'skip'], importSkippedExcludedContentType: ['Skipped, because its type is excluded', 'skip'], importSkippedInvalidMedia: ['Skipped, because it is not a valid media file', 'skip'],
  importSkippedRequiresRetrieval: ['Skipped, because it is archived and has to be restored first', 'skip'],
};
export const logOf = (log: Log) => { const [label, kind] = LOGS[log.logType] ?? [log.logType, 'info']; return { label, kind }; };
