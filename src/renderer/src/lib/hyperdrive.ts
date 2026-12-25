/** Rules behind the settings of a Hyperdrive connection. The password never comes back from Cloudflare, so nothing here can show it. */

export interface Origin {
  scheme?: string;
  host?: string;
  port?: number;
  database?: string;
  user?: string;
  access_client_id?: string;
  service_id?: string;
}
export interface Mtls { sslmode?: string; ca_certificate_id?: string; mtls_certificate_id?: string }
export interface Hyperdrive {
  id: string;
  name: string;
  origin: Origin;
  caching?: { disabled?: boolean; max_age?: number; stale_while_revalidate?: number };
  mtls?: Mtls;
  origin_connection_limit?: number;
  created_on?: string;
  modified_on?: string;
  restarted_on?: string | null;
  /** A database that Cloudflare gave the login for. */
  integration?: { provider: string; organization_name: string; database_name: string; database_branch_name: string };
}

export const isMySql = (scheme?: string) => scheme === 'mysql';
export const usualPort = (scheme?: string) => (isMySql(scheme) ? 3306 : 5432);

/* ---------- Where the database is ---------- */

/** On the internet, behind a tunnel with a login of Access, or behind a service of Workers VPC. */
export type Way = 'public' | 'tunnel' | 'vpc';
export const wayOf = (origin: Origin): Way => (origin.service_id ? 'vpc' : origin.access_client_id ? 'tunnel' : 'public');

export interface OriginDraft { way: Way; host: string; port: string; clientId: string; clientSecret: string; service: string; database: string; user: string; password: string }
export const originDraft = (o: Origin): OriginDraft => ({ way: wayOf(o), host: o.host ?? '', port: String(o.port ?? usualPort(o.scheme)), clientId: o.access_client_id ?? '', clientSecret: '', service: o.service_id ?? '', database: o.database ?? '', user: o.user ?? '', password: '' });

const PRIVATE = /^(localhost$|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|169\.254\.|\[?(::1\]?$|f[cd][\da-f]{2}:|fe80:))/i;
/** Cloudflare takes a place only as a whole: a host with its port, or a host with both halves of the token. */
const placeChanged = (d: OriginDraft, old: Origin) => {
  const was = originDraft(old);
  if (d.way !== was.way) return true;
  if (d.way === 'vpc') return d.service !== was.service;
  return d.host.trim() !== was.host || (d.way === 'public' ? d.port.trim() !== was.port : d.clientId.trim() !== was.clientId || !!d.clientSecret.trim());
};

export function originProblem(d: OriginDraft, old: Origin): string | null {
  const host = d.host.trim();
  if (d.way !== 'vpc') {
    if (!host) return 'Enter the host.';
    if (/[\s/@]|:\/\//.test(host) || /^[^:]+:\d+$|\]:\d+$/.test(host)) return 'Enter only the host, such as db.example.com, without a port or a path.';
  }
  if (d.way === 'public') {
    if (PRIVATE.test(host)) return 'Cloudflare can only reach a public address this way. For a private one, choose a tunnel or a service.';
    if (!/^\d+$/.test(d.port.trim()) || Number(d.port) < 1 || Number(d.port) > 65_535) return 'The port is a number from 1 to 65535.';
  }
  if (d.way === 'tunnel') {
    if (!d.clientId.trim()) return 'Enter the Client ID of the service token.';
    if (placeChanged(d, old) && !d.clientSecret.trim()) return 'Enter the Client Secret again. Cloudflare needs it whenever the host or the token changes, and never shows it.';
  }
  if (d.way === 'vpc' && !d.service) return 'Choose a service.';
  if (!d.database.trim()) return 'Enter the name of the database.';
  if (!d.user.trim()) return 'Enter the user.';
  return null;
}

/** Only what is different. Cloudflare keeps everything that is not sent, so an empty password stays as it is. Null if nothing changed. */
export function originChange(d: OriginDraft, old: Origin): Record<string, unknown> | null {
  const host = d.host.trim();
  const body = {
    ...(placeChanged(d, old) && (d.way === 'vpc' ? { service_id: d.service } : d.way === 'tunnel' ? { host, access_client_id: d.clientId.trim(), access_client_secret: d.clientSecret.trim() } : { host, port: Number(d.port) })),
    ...(d.database.trim() !== (old.database ?? '') && { database: d.database.trim() }),
    ...(d.user.trim() !== (old.user ?? '') && { user: d.user.trim() }),
    ...(d.password && { password: d.password }),
  };
  return Object.keys(body).length ? body : null;
}

/* ---------- Encryption ---------- */

type Check = 'require' | 'ca' | 'full';
const MODES: Record<Check, [postgres: string, mysql: string]> = { require: ['require', 'REQUIRED'], ca: ['verify-ca', 'VERIFY_CA'], full: ['verify-full', 'VERIFY_IDENTITY'] };
export const checkOf = (mode?: string): Check => (Object.keys(MODES) as Check[]).find((c) => MODES[c].includes(mode ?? '')) ?? 'require';
export interface TlsDraft { check: Check; ca: string; client: string }
export const tlsDraft = (m: Mtls = {}): TlsDraft => ({ check: checkOf(m.sslmode), ca: m.ca_certificate_id ?? '', client: m.mtls_certificate_id ?? '' });
export const tlsProblem = (d: TlsDraft) => (d.check !== 'require' && !d.ca.trim() ? 'Choose the certificate that the one of the database is compared with.' : null);
/** The whole setting. Without a check, Cloudflare refuses a certificate to compare with. */
export const tlsBody = (d: TlsDraft, scheme?: string): Mtls => ({ sslmode: MODES[d.check][isMySql(scheme) ? 1 : 0], ...(d.check !== 'require' && { ca_certificate_id: d.ca.trim() }), ...(d.client.trim() && { mtls_certificate_id: d.client.trim() }) });

/* ---------- Limits ---------- */

export const cacheProblem = (age: string, stale: string) =>
  !/^\d+$/.test(age.trim()) || Number(age) < 1 || Number(age) > 3600 ? 'Answers can be kept for 1 to 3600 seconds.' : !/^\d+$/.test(stale.trim()) ? 'Enter the seconds for which an old answer may be used, or 0.' : null;
export const limitProblem = (limit: string) => (/^\d+$/.test(limit.trim()) && Number(limit) >= 5 ? null : 'Enter at least 5 connections.');
