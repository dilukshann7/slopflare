/** Rules behind the settings of an R2 bucket that do not depend on the interface. */

/** The address for programs that speak S3. Cloudflare documents none for FedRAMP High. */
export const s3Address = (account: string, jurisdiction: string) => (jurisdiction === 'fedramp-high' ? undefined : `https://${account}${jurisdiction === 'default' ? '' : `.${jurisdiction}`}.r2.cloudflarestorage.com`);

/** A remote for rclone, without the key. */
export const rcloneConfig = (address: string) => ['[r2]', 'type = s3', 'provider = Cloudflare', 'access_key_id = <ACCESS_KEY_ID>', 'secret_access_key = <SECRET_ACCESS_KEY>', `endpoint = ${address}`, 'acl = private'].join('\n');

/* ---------- Event notifications ---------- */

const ADDED = ['PutObject', 'CopyObject', 'CompleteMultipartUpload'], REMOVED = ['DeleteObject', 'LifecycleDeletion'];
export interface EventDraft { queue: string; added: boolean; removed: boolean; prefix: string; suffix: string; description: string }
export const eventProblem = (d: EventDraft) => (!d.queue ? 'Choose a queue.' : !d.added && !d.removed ? 'Choose when a message is sent.' : null);
export const eventRule = ({ added, removed, prefix, suffix, description }: EventDraft) => ({
  actions: [...(added ? ADDED : []), ...(removed ? REMOVED : [])],
  ...(prefix && { prefix }), ...(suffix && { suffix }), ...(description.trim() && { description: description.trim() }),
});
const WORDS: Record<string, string> = { PutObject: 'uploaded', CopyObject: 'copied', CompleteMultipartUpload: 'large upload finished', DeleteObject: 'deleted', LifecycleDeletion: 'deleted by a lifecycle rule' };
/** What a rule waits for, in words. */
export function eventsText(actions: string[]): string {
  const has = (list: string[]) => list.every((a) => actions.includes(a));
  const rest = actions.filter((a) => !(has(ADDED) && ADDED.includes(a)) && !(has(REMOVED) && REMOVED.includes(a)));
  const text = [has(ADDED) && 'added or replaced', has(REMOVED) && 'deleted', ...rest.map((a) => WORDS[a] ?? a)].filter(Boolean).join(', ');
  return `File ${text}`;
}

/* ---------- Moving files on demand ---------- */

export type Provider = 'aws' | 'gcs' | 's3' | 'azure';
export interface SourceDraft {
  provider: Provider;
  bucket: string;
  region: string;
  url: string;
  keyId: string;
  secret: string;
  email: string;
  privateKey: string;
  storageAccount: string;
  /** Azure takes one of two kinds of secrets. */
  sas: boolean;
  r2KeyId: string;
  r2Secret: string;
}
export const EMPTY_SOURCE: SourceDraft = { provider: 'aws', bucket: '', region: '', url: '', keyId: '', secret: '', email: '', privateKey: '', storageAccount: '', sas: false, r2KeyId: '', r2Secret: '' };

const HOST = /^(?=.{1,253}$)([a-z0-9-]{1,63}\.)+[a-z]{2,63}$/i;
export function sourceProblem(d: SourceDraft): string | null {
  const bucket = d.bucket.trim();
  if (d.provider === 's3') {
    let url: URL;
    try { url = new URL(d.url.trim()); } catch { return 'Enter the address of the bucket, such as https://s3.example.com/photos.'; }
    if (url.protocol !== 'https:') return 'The address has to start with https://.';
    if (url.username || url.password || url.search || url.hash) return 'The address must not have a password, a question mark or a # in it.';
    if (!HOST.test(url.hostname) || /\.(local|localdomain|internal)$/i.test(url.hostname)) return 'Cloudflare can only reach addresses on the internet.';
    if (/(^|\.)r2\.cloudflarestorage\.com$/i.test(url.hostname)) return 'The source cannot be another R2 bucket. Use Data migration for that.';
  } else if (d.provider === 'azure') {
    if (!/^[a-z0-9]{3,24}$/.test(d.storageAccount.trim())) return 'The name of the storage account has 3 to 24 lowercase letters and numbers.';
    if (!/^(\$root|\$web|\$logs|(?=.{3,63}$)[a-z0-9]+(-[a-z0-9]+)*)$/.test(bucket)) return 'The name of the container has 3 to 63 lowercase letters, numbers and single hyphens.';
  } else {
    if (!/^(?=.{3,255}$)[A-Za-z0-9](?:[\w.-]*[A-Za-z0-9])?$/.test(bucket) || bucket.includes('..')) return 'Enter the name of the source bucket, without an address.';
    if (d.provider === 'aws' && !/^[a-z]{2}(-[a-z]+)+-\d+$/.test(d.region.trim())) return 'Enter the region of the source bucket, such as us-east-1.';
  }
  if (d.provider === 'gcs') {
    if (!/^[^\s@]+@[^\s@]+$/.test(d.email.trim())) return 'Enter the client_email of the service account.';
    if (!/BEGIN [A-Z ]*PRIVATE KEY/.test(d.privateKey)) return 'Enter the private_key of the service account, from its first to its last line.';
  } else if (d.provider !== 'azure' && !d.keyId.trim()) return 'Enter the access key ID for the source.';
  if (d.provider !== 'gcs' && !d.secret.trim()) return 'Enter the secret for the source.';
  if (!d.r2KeyId.trim() || !d.r2Secret.trim()) return 'Enter both parts of the key for your R2 bucket.';
  return null;
}

export function sourceBody(d: SourceDraft) {
  const { provider } = d, bucket = d.bucket.trim(), keys = { accessKeyId: d.keyId.trim(), secretAccessKey: d.secret.trim() };
  const source = provider === 'aws' ? { provider, bucket, region: d.region.trim(), ...keys }
    : provider === 's3' ? { provider, bucketUrl: d.url.trim(), ...keys }
    // In a key file, line breaks are written as \n.
    : provider === 'gcs' ? { provider, bucket, clientEmail: d.email.trim(), privateKey: `${d.privateKey.replaceAll('\\n', '\n').trim()}\n` }
    : { provider, accountName: d.storageAccount.trim(), container: bucket, ...(d.sas ? { sasToken: d.secret.trim().replace(/^\?/, '') } : { accountKey: d.secret.trim() }) };
  return { source, destination: { provider: 'r2', accessKeyId: d.r2KeyId.trim(), secretAccessKey: d.r2Secret.trim() } };
}

export interface MovedGroup { count: number; sum: { size: number }; dimensions: { initiator: string; target: string } }
/** How many requests R2 could answer itself, and how much was copied. */
export function movedSoFar(groups: MovedGroup[]) {
  const of = (initiator: string, target: string) => groups.filter((g) => g.dimensions.initiator.toLowerCase() === initiator && g.dimensions.target.toLowerCase() === target);
  const requests = (target: string) => of('eyeball', target).reduce((n, g) => n + g.count, 0);
  return { own: requests('r2'), old: requests('upstream'), copied: of('sippy', 'r2').reduce((n, g) => n + g.sum.size, 0) };
}
