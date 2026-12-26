/** What proves to Cloudflare, or to the authority of a certificate, that somebody owns a hostname. */
import type { Row } from './resource';

export interface Proof {
  kind: 'TXT' | 'CNAME' | 'file' | 'email';
  /** Name of the record, address of the file, or the word "Email". */
  name: string;
  value: string;
  /** What Cloudflare says about it, such as "pending". */
  status?: string;
}
/** A record has the fields of one way to prove it, and empty ones for the others. */
export function proofsOf(records: Row[] | null | undefined): Proof[] {
  const found = (records ?? []).flatMap((r): Proof[] => {
    if (r.txt_name && r.txt_value) return [{ kind: 'TXT', name: r.txt_name, value: r.txt_value, status: r.status }];
    if (r.http_url && r.http_body) return [{ kind: 'file', name: r.http_url, value: r.http_body, status: r.status }];
    if (r.cname && r.cname_target) return [{ kind: 'CNAME', name: r.cname, value: r.cname_target, status: r.status }];
    return r.emails?.length ? [{ kind: 'email', name: 'Email', value: r.emails.join(', '), status: r.status }] : [];
  });
  return found.filter((p, i) => found.findIndex((q) => q.kind === p.kind && q.name === p.name && q.value === p.value) === i);
}
/** The one record that lets Cloudflare prove everything by itself from then on. */
export const delegationOf = (records: Row[] | null | undefined): Proof[] => proofsOf((records ?? []).map(({ cname, cname_target, status }) => ({ cname, cname_target, status })));

const plain = (content: string) => content.replace(/^"|"$/g, '').replace(/"\s+"/g, '').replace(/\.$/, '').toLowerCase();
/** Whether DNS has the record, or something else that is in its way. */
export function placeOf(proof: Proof, records: { type: string; name: string; content?: string }[]): 'there' | 'other' | 'missing' {
  const same = records.filter((r) => r.name.toLowerCase() === proof.name.toLowerCase());
  if (same.some((r) => r.type === proof.kind && plain(r.content ?? '') === plain(proof.value))) return 'there';
  // A name with a CNAME record can have no other one, and an old one of the same kind has to go first.
  return same.some((r) => r.type === 'CNAME' || proof.kind === 'CNAME') ? 'other' : 'missing';
}
export const recordFor = (p: Proof) => ({ type: p.kind, name: p.name, content: p.kind === 'TXT' ? `"${p.value}"` : p.value, ttl: 1, ...(p.kind === 'CNAME' && { proxied: false }) });

/* ---------- Certificates ---------- */

export type Step = 'ready' | 'proof' | 'soon' | 'stopped' | 'gone';
/** What the state of a certificate means for somebody who waits for it. */
export function stepOf(status = ''): Step {
  if (['active', 'active_redeploying', 'backup_issued', 'staging_active', 'holding_deployment'].includes(status)) return 'ready';
  if (status.endsWith('_timed_out')) return 'stopped';
  if (status === 'pending_validation') return 'proof';
  return ['expired', 'deleted', 'pending_deletion', 'pending_cleanup', 'inactive', 'moved', 'blocked'].includes(status) ? 'gone' : 'soon';
}
const ABOUT: Record<string, string> = {
  initializing: 'Cloudflare is preparing the order. The proof that you have to give appears here in a moment.', pending_validation: 'The authority waits for a proof that the hostname is yours.', pending_issuance: 'The proof is there. The authority is making the certificate.', pending_deployment: 'The certificate is made, and on its way to all data centers.',
  initializing_timed_out: 'The order could not be prepared in time.', validation_timed_out: 'The proof did not come in time, so the authority gave up.', issuance_timed_out: 'The authority did not make the certificate in time.', deployment_timed_out: 'The certificate did not reach all data centers in time.', expired: 'This certificate has expired.',
};
export const aboutStatus = (status = '') => ABOUT[status] ?? '';

/* ---------- Custom hostnames ---------- */

export interface CustomHostname {
  id: string;
  hostname: string;
  status?: string;
  verification_errors?: string[];
  ownership_verification?: { type?: string; name?: string; value?: string } | null;
  ownership_verification_http?: { http_url?: string; http_body?: string } | null;
  custom_origin_server?: string;
  custom_origin_sni?: string;
  custom_metadata?: Record<string, string> | null;
  created_at?: string;
  ssl?: {
    id?: string;
    status?: string;
    method?: string;
    type?: string;
    wildcard?: boolean;
    bundle_method?: string;
    certificate_authority?: string;
    issuer?: string;
    expires_on?: string;
    hosts?: string[];
    settings?: { min_tls_version?: string; http2?: string; tls_1_3?: string; early_hints?: string; ciphers?: string[] } | null;
    validation_records?: Row[] | null;
    dcv_delegation_records?: Row[] | null;
    validation_errors?: { message?: string }[] | null;
  } | null;
}
/** One of them is enough. */
export const ownershipOf = (h: CustomHostname): Proof[] => [
  ...(h.ownership_verification?.name && h.ownership_verification.value ? [{ kind: 'TXT' as const, name: h.ownership_verification.name, value: h.ownership_verification.value }] : []),
  ...(h.ownership_verification_http?.http_url && h.ownership_verification_http.http_body ? [{ kind: 'file' as const, name: h.ownership_verification_http.http_url, value: h.ownership_verification_http.http_body }] : []),
];

const HOSTNAME_STATES: Record<string, [badge: string, label: string]> = {
  active: ['active', 'Active'], active_redeploying: ['active', 'Active'], pending: ['pending', 'Waiting for proof'], moved: ['moved', 'Leads elsewhere'], blocked: ['blocked', 'Blocked'], pending_blocked: ['blocked', 'Blocked'], deleted: ['deleted', 'Deleted'], pending_deletion: ['pending', 'Being deleted'],
  pending_migration: ['pending', 'Being moved'], pending_provisioned: ['pending', 'Being set up'], provisioned: ['pending', 'Set up, waiting for proof'],
};
export const hostnameState = (status = 'pending'): [badge: string, label: string] => HOSTNAME_STATES[status] ?? ['pending', status.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase())];

/**
 * The certificate settings of a hostname with a change. Cloudflare replaces them as a whole, so everything that it has goes along.
 * Sent without a change, it asks for another check.
 */
export function sslBody(ssl: NonNullable<CustomHostname['ssl']>, change: Row = {}, enterprise = false): Row {
  const { method, type, wildcard, bundle_method, certificate_authority, settings } = ssl;
  // Only Enterprise may choose the authority, and nobody else may name it.
  const all: Row = { method, type: type ?? 'dv', bundle_method, wildcard, settings, ...(enterprise && { certificate_authority }), ...change };
  return Object.fromEntries(Object.entries(all).filter(([, v]) => v !== undefined && v !== null && !(typeof v === 'object' && !Array.isArray(v) && !Object.keys(v).length)));
}

/** A hostname as far as somebody can set it. The state, the proofs and the dates of its certificate change by themselves. */
export const settable = (h: CustomHostname, enterprise = false): Row => ({ ...h, ssl: h.ssl && sslBody(h.ssl, {}, enterprise) });

/** A text for the customer, with everything that has to be done at the other DNS provider. */
export function customerText(h: Pick<CustomHostname, 'hostname'>, target: string | undefined, proofs: Proof[]): string {
  const lines = (p: Proof) => (p.kind === 'file' ? [`Serve this file on your current web server:`, `  Address: ${p.name}`, `  Content: ${p.value}`] : p.kind === 'email' ? [`Follow the link in the mail that was sent to: ${p.value}`] : [`Add this ${p.kind} record:`, `  Name:  ${p.name}`, `  Value: ${p.value}`]);
  const steps = [...proofs.map(lines), ...(target ? [[`Then point the hostname to us with this CNAME record:`, `  Name:  ${h.hostname}`, `  Value: ${target}`]] : [])];
  return [`To connect ${h.hostname}, please make these changes at your DNS provider.`, ...steps.map((s, i) => [`${i + 1}. ${s[0]}`, ...s.slice(1)].join('\n'))].join('\n\n');
}
