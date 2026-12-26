/** Settings, places and certificates of Gateway: what they mean, and what is sent when they change. */
import { dash } from './format.ts';
import type { Row } from './resource.ts';
import { countsForAll, kindOf, notesOf, type Policy } from './zt-policy.ts';

/* ---------- Settings of the account ---------- */

export interface Config extends Row {
  tls_decrypt?: { enabled?: boolean } | null;
  antivirus?: Row | null;
  block_page?: Row | null;
  protocol_detection?: { enabled?: boolean } | null;
  inspection?: { mode?: 'static' | 'dynamic' } | null;
  certificate?: { id?: string } | null;
  max_ttl_secs?: number | null;
}
/** What Cloudflare fills in by itself, and refuses to be sent. */
const OWN = new Set(['read_only', 'source_account', 'version', 'binding_status', 'updated_at']);
const clean = (group: unknown): unknown => (group && typeof group === 'object' && !Array.isArray(group) ? Object.fromEntries(Object.entries(group).filter(([k, v]) => v !== null && v !== undefined && !OWN.has(k)).map(([k, v]) => [k, clean(v)])) : group);
/** Cloudflare replaces a whole group of settings, so everything else in it is sent as well. */
export const configBody = (now: Config, change: Row): { settings: Row } => ({ settings: Object.fromEntries(Object.entries(change).map(([name, v]) => [name, v && typeof v === 'object' ? { ...(clean(now[name]) as Row | undefined), ...v } : v])) });
/** Whether something in these groups was changed by somebody else. */
export const configMoved = (seen: Config, now: Config, names: string[]) => names.some((name) => JSON.stringify(sorted(clean(seen[name]))) !== JSON.stringify(sorted(clean(now[name]))));
const sorted = (v: unknown): unknown => (Array.isArray(v) ? v.map(sorted) : v && typeof v === 'object' ? Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, x]) => [k, sorted(x)]) : (v ?? null));

/* ---------- Logging ---------- */

export type Logged = 'all' | 'blocks' | 'none';
export type LogKind = 'dns' | 'http' | 'l4';
export interface Logging extends Row { redact_pii?: boolean; settings_by_rule_type?: Partial<Record<LogKind, { log_all?: boolean; log_blocks?: boolean }>> }
export const LOGGED: [Logged, string][] = [['all', 'Everything'], ['blocks', 'Only what is blocked'], ['none', 'Nothing']];
export const loggedOf = (l: Logging, kind: LogKind): Logged => { const s = l.settings_by_rule_type?.[kind]; return s?.log_all ? 'all' : s?.log_blocks ? 'blocks' : 'none'; };
/** PUT replaces all of it, so every value is sent. */
export function loggingBody(now: Logging, change: { kind?: LogKind; logged?: Logged; hide?: boolean }): Row {
  const one = (kind: LogKind) => { const v = change.kind === kind ? change.logged! : loggedOf(now, kind); return { log_all: v === 'all', log_blocks: v === 'blocks' }; };
  return { ...now, redact_pii: change.hide ?? !!now.redact_pii, settings_by_rule_type: { ...now.settings_by_rule_type, dns: one('dns'), http: one('http'), l4: one('l4') } };
}

/* ---------- DNS locations ---------- */

type Networks = { network: string }[] | null;
export interface Endpoints { doh: { enabled?: boolean; networks?: Networks; require_token?: boolean }; dot: { enabled?: boolean; networks?: Networks }; ipv4: { enabled?: boolean }; ipv6: { enabled?: boolean; networks?: Networks } }
export interface Place extends Row {
  id: string;
  name: string;
  networks?: Networks;
  endpoints?: Endpoints | null;
  doh_subdomain?: string;
  ip?: string;
  ipv4_destination?: string | null;
  ipv4_destination_backup?: string | null;
  client_default?: boolean;
  max_ttl?: { mode?: 'inherit' | 'override' | 'disabled'; ttl_secs?: number | null } | null;
}
export type Endpoint = 'ipv4' | 'ipv6' | 'dot' | 'doh';
export const ENDPOINTS: [Endpoint, string, string][] = [
  ['ipv4', 'IPv4', 'For routers. Gateway knows your office by its public address.'],
  ['ipv6', 'IPv6', 'For routers in networks with IPv6. The address belongs to this location alone.'],
  ['doh', 'DNS over HTTPS', 'For browsers and phones. The lookups are encrypted.'],
  ['dot', 'DNS over TLS', 'For routers and Android phones. The lookups are encrypted.'],
];
/** Every account shares these two addresses, so the sender decides whose lookup it is. */
const SHARED = '0e4a32c6-6fb8-4858-9296-98f51631e8e6';
export const isShared = (l: Place) => !l.dns_destination_ips_id || l.dns_destination_ips_id === SHARED;
/** What somebody enters in a router, a phone or a browser. */
export function addressesOf(l: Place): Record<Endpoint, string[]> {
  const name = l.doh_subdomain && `${l.doh_subdomain}.cloudflare-gateway.com`;
  return { ipv4: [l.ipv4_destination, l.ipv4_destination_backup].filter((a): a is string => !!a), ipv6: l.ip ? [l.ip] : [], dot: name ? [name] : [], doh: name ? [`https://${name}/dns-query`] : [] };
}
/** Older locations have no word about it. All of their addresses answer. */
export const answers = (l: Place, e: Endpoint) => (l.endpoints ? !!l.endpoints[e]?.enabled : true);
export const networksOf = (list?: Networks) => (list ?? []).map((n) => n.network);
const bare = (list?: Networks) => networksOf(list).map((network) => ({ network }));
/** PUT replaces a location: what is left out goes back to its default. */
export function placeBody(now: Place, change: Row): Row {
  const body: Row = {};
  for (const name of ['client_default', 'dns64_enabled', 'dns_destination_ips_id', 'ecs_support', 'endpoints', 'max_ttl', 'name']) if (now[name] !== undefined && now[name] !== null) body[name] = structuredClone(now[name]);
  Object.assign(body, { networks: bare(now.networks) }, change);
  const e = body.endpoints as Endpoints | undefined;
  if (e) for (const kind of ['doh', 'dot', 'ipv6'] as const) if (e[kind]) e[kind] = { ...e[kind], networks: bare(e[kind].networks) };
  if (body.max_ttl && body.max_ttl.mode !== 'override') body.max_ttl = { mode: body.max_ttl.mode ?? 'inherit' };
  return body;
}
/** For a location that says nothing about its endpoints yet. */
export const endpointsOf = (l: Place): Endpoints => structuredClone(l.endpoints ?? { doh: { enabled: true }, dot: { enabled: true }, ipv4: { enabled: true }, ipv6: { enabled: true } });
/** An office is known by its public address, and Cloudflare takes ranges down to /24. */
export function officeProblem(text: string): string | null {
  const [, a, b, , , , size = '32'] = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})(\/(\d{1,2}))?$/.exec(text) ?? [];
  if (a === undefined || text.split(/[./]/).slice(0, 4).some((n) => Number(n) > 255)) return `${text} is not a public IPv4 address, such as 203.0.113.7.`;
  if (Number(size) < 24 || Number(size) > 32) return `${text} is too large. Cloudflare takes ranges from /24 to /32.`;
  if (a === '10' || a === '127' || (a === '192' && b === '168') || (a === '172' && Number(b) >= 16 && Number(b) < 32)) return `${text} is an address inside a network. Enter the public one, which the internet sees.`;
  return null;
}

/* ---------- Certificates ---------- */

export interface Certificate extends Row { id: string; binding_status?: string; in_use?: boolean; expires_on?: string; type?: string; issuer_org?: string; certificate?: string }
export const CERTIFICATE_STATES: Record<string, [status: string, label: string]> = { available: ['active', 'Ready'], pending_deployment: ['pending', 'Getting ready'], pending_deletion: ['pending', 'Being withdrawn'], inactive: ['inactive', 'Not active'] };
const DAY = 86_400_000;
export const daysLeft = (c: Certificate, now = Date.now()) => Math.floor((Date.parse(c.expires_on ?? '') - now) / DAY);
export const certificateName = (c: Certificate) => c.issuer_org || (c.type === 'custom' ? 'Your own certificate' : 'Cloudflare certificate');

/* ---------- What is worth a look ---------- */

export interface Todo { level: 'bad' | 'warn'; title: string; text: string; to: string[] }
/** Lists that are missing were not loaded, and nothing is said about them. */
export function gatewayTodos({ policies, config, logging, certificates, device, stopped }: { policies?: Policy[]; config?: Config; logging?: Logging; certificates?: Certificate[]; device?: Row; stopped?: boolean }, now = Date.now()): Todo[] {
  const out: Todo[] = [], live = (policies ?? []).filter((p) => p.enabled), web = live.filter((p) => kindOf(p) === 'http' && p.action !== 'off'), network = live.filter((p) => kindOf(p) === 'l4');
  if (stopped) out.push({ level: 'bad', title: 'All devices are disconnected', text: 'Somebody turned the Cloudflare client off on every device. Nothing is filtered there, and private networks are out of reach.', to: ['devices', 'settings'] });
  for (const p of live) for (const n of notesOf(p).filter((x) => x.level === 'bad')) out.push({ level: 'bad', title: p.name, text: n.text, to: ['gateway', 'rules', p.id] });
  const inspects = config && !!config.tls_decrypt?.enabled, used = certificates?.find((c) => c.in_use), left = used ? daysLeft(used, now) : NaN;
  if (inspects && left < 30) out.push({ level: left < 0 ? 'bad' : 'warn', title: left < 0 ? 'The certificate for the inspection has ended' : `The certificate for the inspection ends in ${left} days`, text: 'Browsers and apps then refuse websites on every device. Make a new certificate and put it on your devices first.', to: ['gateway', 'inspection'] });
  if (config && !inspects && web.length) out.push({ level: 'warn', title: web.length === 1 ? 'A web policy sees almost nothing' : `${web.length} web policies see almost nothing`, text: 'Nearly all pages are encrypted, and Gateway does not inspect HTTPS. Turn it on after your devices have the certificate.', to: ['gateway', 'settings'] });
  if (device && device.gateway_proxy_enabled === false && (web.length || network.length)) out.push({ level: 'warn', title: 'Devices send only DNS lookups to Gateway', text: 'Your web and network policies do not count for them until their other traffic goes through Gateway as well.', to: ['devices', 'settings'] });
  if (policies && !live.some((p) => p.action === 'block' && (countsForAll(p) || /security_categor/.test(p.traffic ?? '')))) out.push({ level: 'warn', title: 'Nothing keeps people from dangerous websites', text: 'A single DNS policy can block malware, phishing and other dangers for everybody.', to: ['gateway', 'rules'] });
  if (logging && (['dns', 'http', 'l4'] as const).every((k) => loggedOf(logging, k) === 'none')) out.push({ level: 'warn', title: 'Nothing is written down', text: 'Without a log, nobody can find out why a page was blocked.', to: ['gateway', 'settings'] });
  return out.sort((a, b) => (a.level === b.level ? 0 : a.level === 'bad' ? -1 : 1));
}

/* ---------- Apps ---------- */

export type Review = 'approved' | 'in_review' | 'unapproved' | 'unreviewed';
export const REVIEWS: [Review, string][] = [['unreviewed', 'Not looked at'], ['in_review', 'In review'], ['approved', 'Approved'], ['unapproved', 'Not approved']];
export interface Reviews { approved_apps?: number[] | null; in_review_apps?: number[] | null; unapproved_apps?: number[] | null }
export const reviewOf = (r: Reviews | undefined, id: number): Review => (r?.approved_apps?.includes(id) ? 'approved' : r?.in_review_apps?.includes(id) ? 'in_review' : r?.unapproved_apps?.includes(id) ? 'unapproved' : 'unreviewed');
/** PUT replaces the three lists, so all apps that somebody decided about are sent. */
export function reviewBody(now: Reviews, id: number, to: Review): Required<Reviews> {
  const list = (ids: number[] | null | undefined, name: Review) => [...(ids ?? []).filter((x) => x !== id), ...(to === name ? [id] : [])];
  return { approved_apps: list(now.approved_apps, 'approved'), in_review_apps: list(now.in_review_apps, 'in_review'), unapproved_apps: list(now.unapproved_apps, 'unapproved') };
}
/** Five is the best. Cloudflare says -1 where it has none. */
export const scoreOf = (n?: number) => (n === undefined || n === null || n < 0 ? dash : n.toFixed(1));
