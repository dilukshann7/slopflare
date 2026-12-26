/** Applications of Cloudflare Access: what they protect, how they are changed without losing anything, and how new ones begin. */
import { inForce, isNetwork, stateOf, type Policy } from './access-rules.ts';
import type { Row } from './resource.ts';

export interface Place extends Row {
  type?: string;
  uri?: string;
  hostname?: string;
  cidr?: string;
  port_range?: string;
  l4_protocol?: string;
}
export interface App extends Row {
  id: string;
  name?: string;
  type: string;
  domain?: string;
  aud?: string;
  policies?: Policy[] | null;
  destinations?: Place[] | null;
  self_hosted_domains?: string[] | null;
}

export const APP_TYPES: Record<string, string> = {
  self_hosted: 'Your own site or app', saas: 'SaaS app', ssh: 'SSH in the browser', vnc: 'VNC in the browser', rdp: 'Remote Desktop in the browser', infrastructure: 'Servers over SSH', bookmark: 'Link in the app launcher', app_launcher: 'App launcher', warp: 'Device enrolment',
  biso: 'Isolated browser', dash_sso: 'Cloudflare sign-in', mcp: 'MCP server', mcp_portal: 'MCP portal', proxy_endpoint: 'Proxy endpoint', end_user: 'Made by a user',
};
export const typeName = (type: string) => APP_TYPES[type] ?? type;

/* ---------- What each type has ---------- */

const WEB = ['self_hosted', 'ssh', 'vnc', 'rdp'], MCP = ['mcp', 'mcp_portal'], ENTRY = ['app_launcher', 'warp', 'biso', 'proxy_endpoint'];
const HAS: Record<string, string[]> = {
  allowed_idps: [...WEB, ...MCP, ...ENTRY, 'saas'], auto_redirect_to_identity: [...WEB, ...MCP, ...ENTRY, 'saas'], allow_authenticate_via_warp: [...WEB, ...MCP], session_duration: [...WEB, ...MCP, ...ENTRY, 'infrastructure'], mfa_config: [...WEB, 'infrastructure'],
  app_launcher_visible: [...WEB, 'saas', 'bookmark'], logo_url: [...WEB, ...MCP, 'saas', 'bookmark'], tags: [...WEB, ...MCP, 'saas', 'bookmark'], custom_deny_message: [...WEB, ...MCP], custom_deny_url: [...WEB, ...MCP, ...ENTRY], custom_pages: [...WEB, ...MCP, ...ENTRY, 'saas'],
  destinations: WEB, cors_headers: WEB, options_preflight_bypass: WEB, enable_binding_cookie: WEB, http_only_cookie_attribute: [...WEB, ...MCP], same_site_cookie_attribute: [...WEB, ...MCP], path_cookie_attribute: WEB, eager_redirect_cookie_setting: WEB,
  service_auth_401_redirect: WEB, skip_interstitial: WEB, allow_iframe: WEB, target_criteria: ['infrastructure', 'rdp'],
};
/** Whether Cloudflare documents a setting for this type of application. */
export const has = (app: Pick<App, 'type'>, setting: string) => HAS[setting]?.includes(app.type) ?? false;
/** Made by Cloudflare itself, so they stay. */
export const isBuiltIn = (app: Pick<App, 'type'>) => ['app_launcher', 'warp', 'biso', 'dash_sso', 'proxy_endpoint'].includes(app.type);
/** Their pages cannot be opened by a service token or without sign-in, only after a sign-in. */
export const signInOnly = (type: string) => ['ssh', 'vnc', 'rdp', 'infrastructure'].includes(type);

/** A remark in the list of applications, if somebody should look at one. Groups are not looked into there. */
export function opensTo(row: Row): string | undefined {
  if (row.type === 'bookmark') return undefined;
  const state = stateOf(row.policies, {});
  return { closed: 'Nobody can open it', public: 'Open without sign-in', anybody: 'Anybody can sign in', loose: undefined, unknown: undefined, limited: undefined }[state];
}
export const deletedApp = (row: Row) => (row.type === 'bookmark' ? 'The link disappears from the app launcher. The site itself does not change.' : row.type === 'saas' ? 'People can no longer sign in to this app through Cloudflare.'
  : row.type === 'infrastructure' ? 'People can no longer connect to these servers through Access.' : 'The address is no longer protected and anyone can open it.');

export interface Usage { apps?: { id: string; name: string }[]; cross_account?: { account_tag: string; app_count: number }[] }
/** Where a policy is used. Cloudflare answers with a part of the applications, and says beside it how many there are. */
export const usedBy = ({ apps = [], cross_account: others = [] }: Usage, total = 0) => ({ apps, here: Math.max(total, apps.length), elsewhere: others.reduce((n, a) => n + a.app_count, 0) });

/* ---------- Changing one ---------- */

/** Every property that an update may have. PUT replaces the application, so whatever is missing there is lost. */
export const KEEP = [
  'allowed_idps', 'destinations', 'domain', 'name', 'oauth_configuration', 'self_hosted_domains', 'type', 'user_populations', 'allow_authenticate_via_warp', 'allow_iframe', 'app_launcher_visible', 'assertion_alg', 'auto_redirect_to_identity', 'cors_headers', 'custom_deny_message', 'custom_deny_url',
  'custom_non_identity_deny_url', 'custom_pages', 'eager_redirect_cookie_setting', 'enable_binding_cookie', 'http_only_cookie_attribute', 'logo_url', 'mfa_config', 'options_preflight_bypass', 'path_cookie_attribute', 'read_service_tokens_from_header', 'same_site_cookie_attribute', 'scim_config',
  'service_auth_401_redirect', 'session_duration', 'skip_interstitial', 'tags', 'use_clientless_isolation_app_launcher_url', 'saas_app', 'target_criteria', 'app_launcher_logo_url', 'bg_color', 'footer_links', 'header_bg_color', 'landing_page_design', 'skip_app_launcher_login_page',
];
/** An update has to contain the secrets for provisioning, and Cloudflare does not return them. */
export const isClosed = (app: App) => !!app.scim_config?.authentication;
export const CLOSED = 'This application passes your users on to another service. An update from here would lose the secret for that, so change it in Cloudflare.';

/**
 * The body for PUT …/access/apps/{id}: the application as it is now, with the changes. `null` takes a value away.
 * Cloudflare keeps the policies that a request does not mention, so they are only sent if they were changed.
 */
export function appBody(now: App, change: Row): Row {
  if (isClosed(now)) throw new Error(CLOSED);
  const body: Row = {};
  for (const name of KEEP) if (now[name] !== undefined && now[name] !== null) body[name] = structuredClone(now[name]);
  for (const [name, value] of Object.entries(change)) if (value === null || value === undefined) delete body[name]; else body[name] = value;
  // Cloudflare ignores the older list when both are sent.
  if ('destinations' in change) delete body.self_hosted_domains;
  if (body.type === undefined) throw new Error('Cloudflare did not say what kind of application this is, so nothing was saved.');
  return body;
}

export const inOrder = (app: Pick<App, 'policies'>): Policy[] => [...(app.policies ?? [])].sort((a, b) => (a.precedence ?? 0) - (b.precedence ?? 0));
/** Policies that belong to this application alone cannot be mixed with shared ones. */
export const hasOwn = (app: App) => app.type === 'infrastructure' || inOrder(app).some((p) => p.reusable === false);
/** Shared policies, as an application refers to them. */
export const links = (ids: string[]) => ids.map((id, i) => ({ id, precedence: i + 1 }));
export const sameOrder = (a: Pick<App, 'policies'>, b: Pick<App, 'policies'>) => JSON.stringify(inOrder(a).map((p) => p.id)) === JSON.stringify(inOrder(b).map((p) => p.id));
export const moved = <T>(list: T[], from: number, to: number) => { const next = [...list]; next.splice(to, 0, ...next.splice(from, 1)); return next; };
/** Whether the numbers beside the policies are the order in which they count. */
export const countsInOrder = (policies: Policy[]) => inForce(policies).every((p, i) => p === policies[i]);

/* ---------- Addresses ---------- */

/** Older applications name their addresses in other fields. */
export const placesOf = (app: App): Place[] => (app.destinations?.length ? app.destinations : (app.self_hosted_domains?.length ? app.self_hosted_domains : [app.domain]).filter(Boolean).map((uri) => ({ type: 'public', uri: String(uri) })));
const WORDS: Record<string, string> = { worker: 'A Worker, on all of its addresses', preview_worker: 'Previews of a Worker', all_workers: 'All Workers of this account', all_preview_workers: 'Previews of all Workers', via_mcp_server_portal: 'An MCP server, through a portal' };
const bare = (uri: string) => uri.trim().replace(/^https?:\/\//i, '').replace(/\/+$/, '');

/** An address in one line, and what else is true about it. */
export function placeWords(place: Place, workers?: Record<string, string>): { title: string; about: string } {
  const type = place.type ?? 'public';
  if (type === 'public') return { title: place.uri ?? '', about: place.overrides?.length ? `Public address. ${place.overrides.length === 1 ? 'One path is' : `${place.overrides.length} paths are`} open without sign-in` : 'Public address' };
  if (type === 'private') return { title: `${place.hostname || place.cidr || ''}${place.port_range ? `, port ${place.port_range}` : ''}`, about: `In your private network${place.l4_protocol ? `, only ${place.l4_protocol.toUpperCase()}` : ''}` };
  const worker = place.worker_id && (workers?.[place.worker_id] ?? place.worker_id);
  return worker ? { title: worker, about: WORDS[type] ?? type } : { title: WORDS[type] ?? type, about: '' };
}

/** What is wrong with a public address, or null. Cloudflare knows no ports, search parameters or anchors here. */
export function addressProblem(text: string, { paths = true }: { paths?: boolean } = {}): string | null {
  const uri = bare(text), [host, ...path] = uri.split('/');
  if (!host) return 'Enter an address, such as wiki.example.com.';
  if (/[?#]/.test(uri)) return 'Leave out everything from ? or # on. Access protects a whole path.';
  if (/:\d+$/.test(host)) return 'Leave out the port. Access protects the address on all ports that Cloudflare serves.';
  if (/^[\d.]+$/.test(host)) return `“${host}” is an IP address. Enter a hostname, such as wiki.example.com.`;
  if (!/^[\p{L}\p{N}*_-]+(\.[\p{L}\p{N}*_-]+)+$/u.test(host)) return `“${host}” is not a complete hostname, such as wiki.example.com.`;
  if (!paths && path.join('')) return 'This needs a whole hostname, without a path.';
  if (host.split('.').some((part) => part.split('*').length > 2) || path.some((part) => part.split('*').length > 2)) return 'Use at most one * between two dots or slashes.';
  return null;
}
export const portProblem = (text: string) => {
  const [, a, b = a] = /^(\d{1,5})(?:-(\d{1,5}))?$/.exec(text.trim()) ?? [];
  return !text.trim() || (Number(a) >= 1 && Number(b) <= 65_535 && Number(a) <= Number(b)) ? null : 'Enter one port, such as 443, or a range, such as 8000-8099.';
};
export interface Draft { kind: 'public' | 'private'; address: string; port: string; protocol: string }
export const EMPTY_PLACE: Draft = { kind: 'public', address: '', port: '', protocol: '' };
export function placeProblem(d: Draft, app: Pick<App, 'type'>): string | null {
  if (d.kind === 'public') return addressProblem(d.address, { paths: app.type === 'self_hosted' });
  const address = d.address.trim();
  if (!address) return 'Enter an IP address, a range or a private hostname.';
  if (/^[^:/]+:\d+$/.test(address)) return 'Leave out the port here. It has a field of its own.';
  // Saved as a hostname, a mistyped address would protect nothing.
  if ((/[\s/:]/.test(address) || /^[\d.]+$/.test(address)) && isNetwork(address)) return 'Enter an IP address, a range such as 10.0.4.0/24, or a hostname such as wiki.internal.example.com.';
  return portProblem(d.port);
}
/** An address as Cloudflare takes it. What it had besides, such as public paths, stays. */
export function toPlace(d: Draft, was?: Place): Place {
  if (d.kind === 'public') return { ...(was?.type === 'public' ? was : {}), type: 'public', uri: bare(d.address) };
  const { hostname: _host, cidr: _cidr, port_range: _port, l4_protocol: _protocol, ...rest } = was?.type === 'private' ? was : {}, address = d.address.trim();
  return { ...rest, type: 'private', ...(isNetwork(address) ? { hostname: address } : { cidr: address.includes('/') ? address : `${address}/${address.includes(':') ? 128 : 32}` }), ...(d.port.trim() ? { port_range: d.port.trim() } : {}), ...(d.protocol ? { l4_protocol: d.protocol } : {}) };
}
export const toDraft = (p: Place): Draft => ((p.type ?? 'public') === 'private' ? { kind: 'private', address: p.hostname ?? p.cidr ?? '', port: p.port_range ?? '', protocol: p.l4_protocol ?? '' } : { ...EMPTY_PLACE, address: p.uri ?? '' });
export const canEditPlace = (p: Place) => ['public', 'private'].includes(p.type ?? 'public');

/** The change for a new list of addresses. The first public one is also the main address, which the app launcher opens. */
export function withPlaces(now: App, places: Place[]): Row {
  if (!places.length) throw new Error('An application needs at least one address.');
  const uris = places.filter((p) => (p.type ?? 'public') === 'public').map((p) => p.uri), first = uris[0];
  return { destinations: places, ...(uris.includes(now.domain) ? {} : { domain: first ?? null }) };
}

/* ---------- Other origins and cookies ---------- */

export const METHODS = ['GET', 'POST', 'HEAD', 'PUT', 'DELETE', 'CONNECT', 'OPTIONS', 'TRACE', 'PATCH'];
export type CorsMode = 'block' | 'pass' | 'answer';
export const corsMode = (app: App): CorsMode => (app.options_preflight_bypass ? 'pass' : app.cors_headers && Object.values(app.cors_headers).some((v) => (Array.isArray(v) ? v.length : v)) ? 'answer' : 'block');
export interface Cors { origins: string; anyOrigin: boolean; methods: string[]; anyMethod: boolean; headers: string; anyHeader: boolean; credentials: boolean; age: string }
const rows = (text: string) => [...new Set(text.split(/[\n,]/).map((s) => s.trim()).filter(Boolean))];
export const toCors = (c: Row = {}): Cors => ({ origins: (c.allowed_origins ?? []).join('\n'), anyOrigin: !!c.allow_all_origins, methods: c.allowed_methods ?? [], anyMethod: !!c.allow_all_methods, headers: (c.allowed_headers ?? []).join('\n'), anyHeader: !!c.allow_all_headers, credentials: !!c.allow_credentials, age: c.max_age === undefined || c.max_age === null ? '' : String(c.max_age) });
export function corsProblem(c: Cors): string | null {
  const wrong = rows(c.origins).find((o) => !/^https?:\/\/[^\s/]+$/.test(o));
  if (!c.anyOrigin && !rows(c.origins).length) return 'Name at least one website that may call the application, or allow all.';
  if (!c.anyOrigin && wrong) return `“${wrong}” is not the start of an address, such as https://app.example.com.`;
  if (c.anyOrigin && c.credentials) return 'Browsers do not send cookies along if every website is allowed. Name the websites, or turn cookies off.';
  if (c.age.trim() && !(/^-?\d+$/.test(c.age.trim()) && Number(c.age) >= -1 && Number(c.age) <= 86_400)) return 'Browsers can remember the answer for 0 to 86400 seconds, or -1 for not at all.';
  return null;
}
export const corsBody = (c: Cors): Row => ({
  ...(c.anyOrigin ? { allow_all_origins: true } : { allowed_origins: rows(c.origins) }), ...(c.anyMethod ? { allow_all_methods: true } : c.methods.length ? { allowed_methods: c.methods } : {}), ...(c.anyHeader ? { allow_all_headers: true } : rows(c.headers).length ? { allowed_headers: rows(c.headers) } : {}),
  ...(c.credentials ? { allow_credentials: true } : {}), ...(c.age.trim() ? { max_age: Number(c.age) } : {}),
});
export const SAME_SITE: [string, string][] = [['', 'As browsers do it by themselves'], ['lax', 'Lax: also when somebody follows a link'], ['strict', 'Strict: only from the application itself'], ['none', 'None: also inside other websites']];

/* ---------- Values for the other side ---------- */

/** What another service has to know so that people can sign in there through Cloudflare. */
export function saasValues(app: App, team?: string): [label: string, value: string][] {
  const s = app.saas_app ?? {};
  if (s.auth_type !== 'oidc') return ([['Sign-in address (SSO endpoint)', s.sso_endpoint], ['Issuer (entity ID of Cloudflare)', s.idp_entity_id], ['Metadata for upload', s.sso_endpoint && `${s.sso_endpoint}/saml-metadata`], ['Certificate', s.public_key]] as [string, string][]).filter(([, v]) => v);
  const issuer = team && s.client_id ? `https://${team}/cdn-cgi/access/sso/oidc/${s.client_id}` : '';
  return ([['Client ID', s.client_id], ...(issuer ? [['Configuration address', `${issuer}/.well-known/openid-configuration`], ['Issuer', issuer], ['Authorization address', `${issuer}/authorization`], ['Token address', `${issuer}/token`], ['Key address', `${issuer}/jwks`], ['User info address', `${issuer}/userinfo`]] : [])] as [string, string][]).filter(([, v]) => v);
}

/* ---------- New ones ---------- */

export type NewKind = 'public' | 'private' | 'saml' | 'oidc' | 'browser' | 'infrastructure' | 'bookmark';
export interface NewApp {
  kind: NewKind;
  name: string;
  address: string;
  port: string;
  /** Entity ID and address for answers of the other service. */
  entity: string;
  consumer: string;
  redirects: string;
  protocol: 'ssh' | 'vnc' | 'rdp';
  targets: string[];
  users: string;
  /** Shared policies, in their order. */
  policies: string[];
}
export const NEW_APP: NewApp = { kind: 'public', name: '', address: '', port: '', entity: '', consumer: '', redirects: '', protocol: 'ssh', targets: [], users: '', policies: [] };
export const PORTS = { ssh: 22, vnc: 5900, rdp: 3389, infrastructure: 22 };
export const usersOf = (text: string) => rows(text);
const isAddress = (text: string) => /^https:\/\/[^\s/]+\.[^\s]+$/.test(text.trim());

export function newProblem(a: NewApp): string | null {
  if (!a.name.trim()) return 'Enter a name.';
  switch (a.kind) {
    case 'public': return addressProblem(a.address);
    case 'private': return placeProblem({ kind: 'private', address: a.address, port: a.port, protocol: '' }, { type: 'self_hosted' });
    case 'browser': return addressProblem(a.address, { paths: false }) ?? (a.protocol === 'rdp' && !a.targets.length ? 'Choose at least one server.' : a.protocol === 'rdp' ? portProblem(a.port) : null);
    case 'saml': return !a.entity.trim() ? 'Enter the entity ID. The other service shows it in its settings for single sign-on.' : !isAddress(a.consumer) ? 'The address for answers has to start with https://. The other service shows it as ACS or consumer service URL.' : null;
    case 'oidc': { const list = rows(a.redirects); return !list.length || list.some((r) => !/^https?:\/\/[^\s]+$/.test(r)) ? 'Enter at least one complete redirect address, such as https://app.example.com/callback.' : null; }
    case 'infrastructure': return !a.targets.length ? 'Choose at least one server.' : portProblem(a.port) ?? (!usersOf(a.users).length ? 'Enter at least one user name on the server, such as ubuntu.' : null);
    case 'bookmark': return isAddress(a.address) || !addressProblem(a.address) ? null : 'Enter a complete address, such as https://app.example.com.';
  }
}
const criteria = (a: NewApp, protocol: string, port: number) => [{ port: Number(a.port) || port, protocol, include: { target_attributes: { hostname: a.targets } } }];

/** The body for POST …/access/apps. `people` is the policy of an application for servers, which cannot use shared ones. */
export function newAppBody(a: NewApp, people?: Row): Row {
  const name = a.name.trim(), shared = a.policies.length ? { policies: links(a.policies) } : {};
  const web = { app_launcher_visible: true, session_duration: '24h' };
  switch (a.kind) {
    case 'public': return { type: 'self_hosted', name, domain: bare(a.address), destinations: [{ type: 'public', uri: bare(a.address) }], ...web, ...shared };
    // Programs that are not browsers cannot follow a sign-in page, so the client answers for them.
    case 'private': return { type: 'self_hosted', name, destinations: [toPlace({ kind: 'private', address: a.address, port: a.port, protocol: '' })], allow_authenticate_via_warp: true, ...web, ...shared };
    case 'saml': return { type: 'saas', name, app_launcher_visible: true, saas_app: { auth_type: 'saml', sp_entity_id: a.entity.trim(), consumer_service_url: a.consumer.trim(), name_id_format: 'email' }, ...shared };
    case 'oidc': return { type: 'saas', name, app_launcher_visible: false, saas_app: { auth_type: 'oidc', redirect_uris: rows(a.redirects), grant_types: ['authorization_code'], scopes: ['openid', 'email', 'profile', 'groups'] }, ...shared };
    case 'browser': return { type: a.protocol, name, domain: bare(a.address), destinations: [{ type: 'public', uri: bare(a.address) }], ...web, ...(a.protocol === 'rdp' ? { target_criteria: criteria(a, 'RDP', PORTS.rdp) } : {}), ...shared };
    case 'infrastructure': return { type: 'infrastructure', name, session_duration: '24h', target_criteria: criteria(a, 'SSH', PORTS.infrastructure), policies: people ? [{ name: 'Allowed people', decision: 'allow', ...people, connection_rules: { ssh: { usernames: usersOf(a.users) } } }] : [] };
    case 'bookmark': return { type: 'bookmark', name, domain: isAddress(a.address) ? a.address.trim() : bare(a.address), app_launcher_visible: true, ...shared };
  }
}
/** Names of the servers that an application is for. */
export const targetsOf = (app: App): { port?: number; protocol?: string; names: string[]; tags: string[] }[] => (app.target_criteria ?? []).map((c: Row) => ({
  port: c.port, protocol: c.protocol, names: c.include?.target_attributes?.hostname ?? c.target_attributes?.hostname ?? [], tags: Object.entries((c.include?.tags ?? {}) as Record<string, string[]>).map(([key, values]) => `${key} = ${values.join(' or ')}`),
}));
