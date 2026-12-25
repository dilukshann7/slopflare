/** Logpush: which logs exist, where they can go, and the text that Cloudflare expects for both. */
export type Scope = 'account' | 'zone';
/** Belongs to Zero Trust, where logs can name people, so the token needs one more permission. */
const ZT = new Set(['access_requests', 'audit_logs', 'biso_user_actions', 'casb_findings', 'device_posture_results', 'dex_application_tests', 'dex_device_state_events', 'gateway_dns', 'gateway_http', 'gateway_network', 'mcp_portal_logs', 'ssh_logs', 'warp_config_changes', 'warp_toggle_changes', 'zero_trust_network_sessions']);
export const isZeroTrust = (dataset: string) => ZT.has(dataset);

/** Only the lists that Cloudflare describes for an account or for a domain. */
export const DATASETS: [id: string, name: string, scopes: Scope[]][] = [
  ['http_requests', 'Requests of visitors', ['zone', 'account']],
  ['firewall_events', 'Firewall events', ['zone', 'account']],
  ['dns_logs', 'DNS queries', ['zone']],
  ['page_shield_events', 'Scripts on your pages', ['zone']],
  ['spectrum_events', 'Spectrum connections', ['zone']],
  ['nel_reports', 'Network errors of visitors', ['zone']],
  ['zaraz_events', 'Zaraz events', ['zone']],
  ['websocket_analytics', 'WebSocket connections', ['zone', 'account']],
  ['account_abuse_protection_events', 'Abuse of customer accounts', ['zone', 'account']],
  ['workers_trace_events', 'Runs of Workers', ['account']],
  ['audit_logs_v2', 'Audit log', ['account']],
  ['ai_gateway_events', 'AI Gateway requests', ['account']],
  ['turnstile_events', 'Turnstile events', ['account']],
  ['access_requests', 'Sign-ins with Access', ['account']],
  ['gateway_dns', 'Gateway DNS queries', ['account']],
  ['gateway_http', 'Gateway HTTP requests', ['account']],
  ['gateway_network', 'Gateway connections', ['account']],
  ['zero_trust_network_sessions', 'Zero Trust sessions', ['account']],
  ['zero_trust_risk_events', 'Zero Trust risk events', ['account']],
  ['audit_logs', 'Zero Trust audit log', ['account']],
  ['biso_user_actions', 'Browser isolation actions', ['account']],
  ['casb_findings', 'Findings in cloud apps', ['account']],
  ['device_posture_results', 'Device posture results', ['account']],
  ['dex_application_tests', 'Device tests', ['account']],
  ['dex_device_state_events', 'Device state changes', ['account']],
  ['dlp_forensic_copies', 'Data loss prevention copies', ['account']],
  ['mcp_portal_logs', 'MCP portal requests', ['account']],
  ['ssh_logs', 'SSH sessions', ['account']],
  ['warp_config_changes', 'Device client setting changes', ['account']],
  ['warp_toggle_changes', 'Device client turned on or off', ['account']],
  ['email_security_alerts', 'Email security alerts', ['account']],
  ['email_security_post_delivery_events', 'Email moved after delivery', ['account']],
  ['dns_firewall_logs', 'DNS Firewall queries', ['account']],
  ['network_analytics_logs', 'Network analytics', ['account']],
  ['mnm_flow_logs', 'Network flow logs', ['account']],
  ['magic_ids_detections', 'Intrusion detections', ['account']],
  ['magic_bgp_logs', 'BGP logs', ['account']],
  ['ipsec_logs', 'IPsec tunnel logs', ['account']],
  ['sinkhole_http_logs', 'Sinkhole requests', ['account']],
];
export const DATASET_NAMES: Record<string, string> = Object.fromEntries(DATASETS.map(([id, name]) => [id, name]));

/** The usual fields of a request. Its whole list is long, and every field makes the logs larger. */
const USUAL = ['ClientCountry', 'ClientIP', 'ClientRequestHost', 'ClientRequestMethod', 'ClientRequestURI', 'ClientRequestUserAgent', 'CacheCacheStatus', 'EdgeResponseBytes', 'EdgeResponseStatus', 'EdgeStartTimestamp', 'EdgeEndTimestamp', 'OriginResponseStatus', 'RayID'];
/** What is ticked at first: the usual fields where they are known, or everything. */
export function firstFields(dataset: string, names: string[]): string[] {
  const usual = dataset === 'http_requests' ? names.filter((n) => USUAL.includes(n)) : [];
  return usual.length ? usual : names;
}

/* ---------- Destinations ---------- */

export type Kind = 'r2' | 's3' | 'like-s3' | 'http' | 'other';
export interface Destination { kind: Kind; bucket: string; folder: string; daily: boolean; keyId: string; secret: string; region: string; endpoint: string; encrypt: boolean; url: string; header: string; address: string }
export const EMPTY_DESTINATION: Destination = { kind: 'r2', bucket: '', folder: 'logs', daily: true, keyId: '', secret: '', region: '', endpoint: '', encrypt: false, url: '', header: '', address: '' };
export const KINDS: [Kind, string, string][] = [
  ['r2', 'R2', 'A bucket in this account'], ['s3', 'Amazon S3', 'A bucket that lets Cloudflare write'], ['like-s3', 'Works like S3', 'Such as Backblaze B2 or Wasabi'],
  ['http', 'HTTPS address', 'Your own server or a log service'], ['other', 'Other', 'Google, Azure, Datadog, Splunk and others'],
];
export const SCHEMES = ['r2', 's3', 'gs', 'azure', 'splunk', 'sentinelone', 'datadog', 'sumo', 'https'];

const host = (text: string) => text.trim().replace(/^https?:\/\//i, '').replace(/\/+$/, '');
const folder = (text: string) => text.trim().replace(/^\/+|\/+$/g, '');

export function destinationProblem(d: Destination): string | null {
  if (d.kind === 'other') {
    const scheme = /^([a-z0-9]+):\/\/[^\s]+$/i.exec(d.address.trim())?.[1].toLowerCase();
    if (!d.address.trim()) return 'The destination address is required.';
    if (!scheme || !SCHEMES.includes(scheme)) return `The address has to start with one of these: ${SCHEMES.map((s) => `${s}://`).join(', ')}.`;
  } else if (d.kind === 'http') {
    let url: URL;
    try { url = new URL(d.url.trim()); } catch { return 'Enter a full address, such as https://logs.example.com/cloudflare.'; }
    if (url.protocol !== 'https:') return 'The address has to start with https://.';
  } else {
    if (!d.bucket.trim()) return 'The bucket is required.';
    if (/[\s/?#]/.test(d.bucket.trim())) return 'Enter only the name of the bucket.';
    if (/[?#\s]/.test(folder(d.folder))) return 'The folder cannot contain spaces, ? or #.';
    if (d.kind !== 'r2' && !d.region.trim()) return 'The region is required.';
    if (d.kind === 'like-s3' && !/^[\w.-]+(:\d+)?$/.test(host(d.endpoint))) return 'Enter the address of the storage, such as s3.eu-central-003.backblazeb2.com.';
    if (d.kind !== 's3' && (!d.keyId.trim() || !d.secret.trim())) return 'Both parts of the key are required.';
  }
  return new TextEncoder().encode(destinationOf(d, '')).length > 4000 ? 'This destination is too long.' : null;
}

/** The address that Cloudflare calls destination_conf. It contains the keys, so it is made only when it is sent. */
export function destinationOf(d: Destination, accountId: string): string {
  if (d.kind === 'other') return d.address.trim();
  if (d.kind === 'http') {
    const url = d.url.trim();
    return d.header.trim() ? `${url}${url.includes('?') ? '&' : '?'}header_Authorization=${encodeURIComponent(d.header.trim())}` : url;
  }
  const path = [d.bucket.trim(), folder(d.folder), d.daily && '{DATE}'].filter(Boolean).join('/');
  const query = (values: [string, string | false][]) => values.filter(([, v]) => v).map(([k, v]) => `${k}=${encodeURIComponent(String(v).trim())}`).join('&');
  if (d.kind === 'r2') return `r2://${path}?${query([['account-id', accountId], ['access-key-id', d.keyId], ['secret-access-key', d.secret]])}`;
  if (d.kind === 's3') return `s3://${path}?${query([['region', d.region], ['sse', d.encrypt && 'AES256']])}`;
  return `s3://${path}?${query([['region', d.region], ['access-key-id', d.keyId], ['secret-access-key', d.secret], ['endpoint', host(d.endpoint)]])}`;
}

/** Without a key in the address, Cloudflare writes a file there first, and its content proves that the place is yours. */
export function needsProof(destination: string): boolean {
  const [, scheme, rest] = /^(\w+):\/\/(.*)$/s.exec(destination) ?? [];
  return scheme === 'gs' || scheme === 'sumo' || (scheme === 's3' && !/[?&]access-key-id=/.test(rest));
}

/** A destination without anything that could be a key, for the summary. */
export function shownDestination(destination: string): string {
  const [, scheme, rest = ''] = /^(\w+:\/\/)([^?#]*)/s.exec(destination) ?? [];
  // The path of a web address can be a secret too, as with the hooks of a chat service.
  if (!['r2://', 's3://', 'gs://', 'azure://'].includes(scheme)) return `${scheme ?? ''}${rest.split('/')[0].replace(/^.*@/, '')}`;
  return `${scheme}${rest}`;
}

/* ---------- Filters ---------- */

export interface Condition { key: string; operator: string; value: string }
export const OPERATORS: [string, string][] = [
  ['eq', 'is'], ['!eq', 'is not'], ['contains', 'contains'], ['!contains', 'does not contain'], ['startsWith', 'starts with'], ['!startsWith', 'does not start with'], ['endsWith', 'ends with'], ['!endsWith', 'does not end with'],
  ['in', 'is one of'], ['!in', 'is none of'], ['gt', 'is more than'], ['geq', 'is at least'], ['lt', 'is less than'], ['leq', 'is at most'],
];
/** Cloudflare cannot filter firewall events by these. */
const NO_FILTER: Record<string, string[]> = { firewall_events: ['Action', 'Description', 'Kind', 'MatchIndex', 'Metadata', 'OriginatorRayID', 'RuleID', 'Source'] };
export const filterFields = (dataset: string, names: string[]) => names.filter((n) => !NO_FILTER[dataset]?.includes(n));
const NUMBERS = ['gt', 'geq', 'lt', 'leq'];
const isNumber = (text: string) => /^-?\d+(\.\d+)?$/.test(text);

/** The filter as the text that Cloudflare expects, or undefined without conditions. */
export function filterOf(list: Condition[], any: boolean): string | undefined {
  if (!list.length) return undefined;
  const one = ({ key, operator, value }: Condition) => {
    if (!operator.endsWith('in')) return { key, operator, value: value.trim() };
    const values = value.split(',').map((v) => v.trim()).filter(Boolean);
    return { key, operator, value: values.every(isNumber) ? values.map(Number) : values };
  };
  return JSON.stringify({ where: { [any ? 'or' : 'and']: list.map(one) } });
}
export function filterProblem(list: Condition[], any: boolean): string | null {
  for (const c of list) {
    if (!c.key) return 'Choose a field for every condition, or take the condition out.';
    if (!c.value.trim()) return `The condition for ${c.key} needs a value.`;
    if (NUMBERS.includes(c.operator) && !isNumber(c.value.trim())) return `The condition for ${c.key} compares numbers, so its value has to be a number.`;
  }
  return new TextEncoder().encode(filterOf(list, any) ?? '').length > 1000 ? 'These conditions are too long. Cloudflare allows 1,000 characters, which is about 10 conditions.' : null;
}

/* ---------- Jobs ---------- */

export interface Options { type: 'ndjson' | 'csv'; time: string; sample: string; attack: boolean; seconds: string; records: string; megabytes: string }
export const EMPTY_OPTIONS: Options = { type: 'ndjson', time: 'rfc3339', sample: '100', attack: false, seconds: '', records: '', megabytes: '' };
export const TIMES: [string, string][] = [['rfc3339', '2026-01-31T12:00:00Z'], ['rfc3339ms', '2026-01-31T12:00:00.123Z'], ['rfc3339ns', '2026-01-31T12:00:00.123456789Z'], ['unix', 'Seconds since 1970'], ['unixnano', 'Nanoseconds since 1970']];
/** Lists that can leave out the requests of an attack. */
export const canDropAttacks = (dataset: string) => ['http_requests', 'firewall_events', 'network_analytics_logs'].includes(dataset);

export interface JobRow {
  id: number; name?: string | null; dataset: string; enabled: boolean; destination_name?: string; filter?: string | null; filter_attack_traffic?: boolean; kind?: string;
  last_complete?: string | null; last_error?: string | null; error_message?: string | null; logpull_options?: string | null;
  max_upload_bytes?: number | null; max_upload_interval_seconds?: number | null; max_upload_records?: number | null;
  output_options?: { field_names?: string[]; output_type?: string; timestamp_format?: string; sample_rate?: number | null; [other: string]: unknown } | null;
}
export function optionsOf(job: JobRow): Options {
  const o = job.output_options ?? {};
  return { type: o.output_type === 'csv' ? 'csv' : 'ndjson', time: o.timestamp_format ?? 'unixnano', sample: String(+((o.sample_rate || 1) * 100).toFixed(4)), attack: !!job.filter_attack_traffic, seconds: job.max_upload_interval_seconds ? String(job.max_upload_interval_seconds) : '', records: job.max_upload_records ? String(job.max_upload_records) : '', megabytes: job.max_upload_bytes ? String(job.max_upload_bytes / 1e6) : '' };
}

export const jobNameProblem = (name: string) => (/^[\w.-]{0,512}$/.test(name.trim()) ? null : 'The name can have letters, numbers, dots, dashes and underscores only.');
export function optionsProblem(o: Options): string | null {
  const between = (text: string, least: number, most: number, form = /^\d+$/) => !text.trim() || (form.test(text.trim()) && Number(text) >= least && Number(text) <= most);
  if (!isNumber(o.sample.trim()) || !(Number(o.sample) > 0 && Number(o.sample) <= 100)) return 'The share must be more than 0 and at most 100 percent.';
  if (!between(o.seconds, 30, 300)) return 'The time must be from 30 to 300 seconds.';
  if (!between(o.records, 1000, 1_000_000)) return 'The number of lines must be from 1,000 to 1,000,000.';
  // Cloudflare counts bytes, so other tools make sizes such as 5.24288 MB.
  if (!between(o.megabytes, 5, 1000, /^\d+(\.\d+)?$/)) return 'The size must be from 5 to 1,000 MB.';
  return null;
}

/** Cloudflare replaces all output options at once, so `old` brings those that the form does not show. */
export function outputOf(fields: string[], o: Options, old?: JobRow['output_options']) {
  const rate = Number(o.sample) / 100;
  const out: Record<string, unknown> = { ...Object.fromEntries(Object.entries(old ?? {}).filter(([, v]) => v !== null && v !== undefined)), field_names: fields, output_type: o.type, timestamp_format: o.time };
  // Saying "everything" is only needed if it was less before.
  if (rate < 1 || out.sample_rate !== undefined) out.sample_rate = rate;
  return out;
}
const batches = (o: Options) => ({ max_upload_interval_seconds: Number(o.seconds) || 0, max_upload_records: Number(o.records) || 0, max_upload_bytes: Math.round(Number(o.megabytes) * 1e6) || 0 });

export interface JobDraft { name: string; dataset: string; fields: string[]; conditions: Condition[]; any: boolean; options: Options; destination: Destination; proof: string; enabled: boolean }
export function newJob(d: JobDraft, accountId: string) {
  const filter = filterOf(d.conditions, d.any), proof = d.proof.trim(), destination = destinationOf(d.destination, accountId);
  return {
    dataset: d.dataset, enabled: d.enabled, destination_conf: destination, output_options: outputOf(d.fields, d.options),
    ...(d.name.trim() && { name: d.name.trim() }), ...(filter && { filter }), ...(d.options.attack && canDropAttacks(d.dataset) && { filter_attack_traffic: true }),
    ...Object.fromEntries(Object.entries(batches(d.options)).filter(([, v]) => v)),
    ...(proof && needsProof(destination) && { ownership_challenge: proof }),
  };
}

/** Only what was changed. Cloudflare keeps the rest, but replaces the output options as a whole. */
export function changedJob(job: JobRow, next: { name: string; fields: string[]; options: Options }): Record<string, unknown> {
  const before = optionsOf(job), old = job.output_options, out: Record<string, unknown> = {};
  if (next.name.trim() !== (job.name ?? '')) out.name = next.name.trim();
  const same = JSON.stringify([...(old?.field_names ?? [])].sort()) === JSON.stringify([...next.fields].sort());
  if (!same || next.options.type !== before.type || next.options.time !== before.time || next.options.sample !== before.sample) out.output_options = outputOf(next.fields, next.options, old);
  if (next.options.attack !== before.attack) out.filter_attack_traffic = next.options.attack;
  const was = batches(before), now = batches(next.options);
  for (const key of Object.keys(now) as (keyof typeof now)[]) if (now[key] !== was[key]) out[key] = now[key];
  return out;
}
