/** Rules that take some requests from a storage service. */
export interface Connector { id?: string; description?: string; enabled?: boolean; expression?: string; provider?: string; parameters?: { host?: string } }

export const PROVIDERS: [id: string, name: string, hint: string, example: string][] = [
  ['cloudflare_r2', 'Cloudflare R2', 'A domain that you connected to the bucket under its settings.', 'files.example.com'], ['aws_s3', 'Amazon S3', 'With the region in it.', 'my-bucket.s3.eu-north-1.amazonaws.com'], ['gcp_storage', 'Google Cloud Storage', 'The bucket stands in front, or in the path of the files.', 'my-bucket.storage.googleapis.com'],
  ['azure_storage', 'Azure Blob Storage', 'The address of the storage account.', 'myaccount.blob.core.windows.net'], ['oci_storage', 'Oracle Cloud', 'The address for compatible apps.', 'namespace.compat.objectstorage.eu-frankfurt-1.oraclecloud.com'],
];
export const providerName = (id?: string) => PROVIDERS.find(([p]) => p === id)?.[1] ?? id ?? 'Unknown';
const ENDS: Record<string, RegExp> = { aws_s3: /\.amazonaws\.com(\.cn)?$/, gcp_storage: /(^|\.)storage\.googleapis\.com$/, azure_storage: /\.(blob|web)\.core\.windows\.net$|\.\w+\.web\.core\.windows\.net$/, oci_storage: /\.(oraclecloud\.com|oci\.customer-oci\.com)$/ };
/** What is wrong with the address of a bucket, or null. */
export function bucketProblem(provider: string, host: string): string | null {
  if (!/^[\w-]+(\.[\w-]+)+$/.test(host)) return 'Enter the address of the bucket as a hostname, without https:// and without a path.';
  return ENDS[provider] && !ENDS[provider].test(host) ? `This is no address of ${providerName(provider)}. It should look like ${PROVIDERS.find(([p]) => p === provider)![3]}.` : null;
}

/** Everything in a rule that a person can change. */
const same = (a: Connector, b: Connector) => a.id === b.id && a.expression === b.expression && a.provider === b.provider && a.parameters?.host === b.parameters?.host && (a.description ?? '') === (b.description ?? '') && (a.enabled !== false) === (b.enabled !== false);
/** The whole list with one rule added, replaced or removed. Stops if somebody else changed that rule meanwhile. */
export function withConnector(now: Connector[], old: Connector | null, next: Connector | null): Connector[] {
  if (!old) return next ? [...now, next] : now;
  const at = now.findIndex((r) => same(r, old));
  if (at < 0) throw new Error('This rule was changed or deleted elsewhere after you opened it, so nothing was saved. Close this window and look at the list again.');
  return now.flatMap((r, i) => (i !== at ? [r] : next ? [next] : []));
}
