/** MCP portals and servers of Zero Trust: what their answers mean, and what has to be sent back. */
import type { App } from './access-apps';
import type { Row } from './resource';
import { ascii, hostnameProblem } from './tunnel';

/** Where the hostname of a portal has to lead. Only the dashboard makes this record by itself. */
export const TARGET = 'gateway.agents.cloudflare.com';
export const MOST_SERVERS = 120, MOST_PORTALS = 50;

/* ---------- Servers ---------- */

export type Kind = 'tools' | 'prompts';
export interface Tool extends Row { name: string; title?: string; description?: string }
/** What somebody set for one tool. Everything else is as the server says. */
export interface Own { name: string; enabled?: boolean; alias?: string; description?: string }
export interface ServerError { cause?: string; is_upstream?: boolean; mcp_code?: number; retryable?: boolean; status_code?: number }

interface Known {
  id: string;
  name: string;
  /** The address of the server, although Cloudflare calls it so. */
  hostname: string;
  auth_type: 'oauth' | 'bearer' | 'unauthenticated';
  authentication_status?: 'not_required' | 'required' | 'connected' | 'stale' | 'manual';
  status?: string;
  error?: string;
  error_details?: ServerError;
  last_successful_sync?: string;
  last_synced?: string;
  tools?: Tool[];
  prompts?: Tool[];
}
export interface McpServer extends Row, Known { updated_tools?: Own[]; updated_prompts?: Own[] }
/** A server as a portal shows it: with what was set for it there and what was set at the server itself. */
export interface PortalServer extends Row, Known {
  server_id: string;
  default_disabled?: boolean;
  on_behalf?: boolean;
  updated_tools?: Row[];
  updated_prompts?: Row[];
}
export interface McpPortal extends Row { id: string; name: string; hostname: string; description?: string; code_mode?: string; secure_web_gateway?: boolean; servers?: PortalServer[] }

export interface Trouble { title: string; text: string; /** What Cloudflare or the server said. */ said?: string; /** What helps: a sign-in in the dashboard, new credentials, or another try. */ help?: 'sign-in' | 'sync' | 'credentials' }
/** What is wrong with a server, and what to do about it. Null if it works. */
export function troubleOf(s: Pick<McpServer, 'status' | 'authentication_status' | 'error' | 'error_details'>): Trouble | null {
  const { cause, is_upstream: answered, retryable, status_code: code, mcp_code: mcp } = s.error_details ?? {};
  const said = [cause || s.error, code && `HTTP ${code}`, mcp !== undefined && `MCP code ${mcp}`].filter(Boolean).join(', ') || undefined;
  if (s.status === 'stale' || s.authentication_status === 'stale') return { title: 'The sign-in has expired', text: 'People can still use the tools that Cloudflare knows, but it cannot look for new ones. Sign in to the server again at Cloudflare.', said, help: 'sign-in' };
  if (s.status === 'error') {
    const text = code === 401 || code === 403 ? 'The server does not accept the credentials that Cloudflare has.' : answered ? 'The server answered with an error, so look at the server itself.' : 'Cloudflare could not reach the server. Check its address, and that it runs.';
    return { title: answered ? 'The server reports an error' : 'The server does not answer', text: `${text}${retryable ? ' It may be over soon, so try it again.' : ''}`, said, help: code === 401 || code === 403 ? 'credentials' : 'sync' };
  }
  if (s.status === 'waiting') {
    if (s.authentication_status === 'required') return { title: 'Somebody has to sign in once', text: 'Cloudflare needs an account at this server to read its tools. That works only in the Cloudflare dashboard.', help: 'sign-in' };
    if (s.authentication_status === 'manual') return { title: 'Waiting for the first person', text: 'Cloudflare reads the tools as soon as the first person has signed in to this server through a portal.' };
    return { title: 'Cloudflare is reading the tools', text: 'This usually takes less than a minute.', help: 'sync' };
  }
  return null;
}

/* ---------- Tools ---------- */

/** What holds for a tool if this level says nothing. */
interface Base { on?: boolean; alias?: string; text?: string }
export interface Capability {
  name: string;
  /** What AI programs see. */
  shown: string;
  about: string;
  on: boolean;
  /** Its name or text was changed on this level. */
  changed: boolean;
  own: Own;
  /** Name and text without the change on this level. */
  from: { name: string; about: string };
  /** What the server says about it. Nothing if it says nothing. */
  effect?: 'reads' | 'changes' | 'deletes';
  takes: string[];
}

const words = (v: unknown) => (typeof v === 'string' && v ? v : undefined);
const effectOf = ({ annotations: a }: Tool): Capability['effect'] => (a?.readOnlyHint === true ? 'reads' : a?.destructiveHint === true ? 'deletes' : a?.readOnlyHint === false ? 'changes' : undefined);
const takes = (t: Tool): string[] => (Array.isArray(t.arguments) ? t.arguments.map((a: Row) => String(a?.name ?? '')).filter(Boolean) : Object.keys(t.inputSchema?.properties ?? {}));

/** What a portal or a server set for its tools itself, without what it only takes over. */
export function ownOf(list: Row[] | null | undefined, hidden = false): Own[] {
  return (list ?? []).flatMap((e) => {
    const levels = Object.keys(e).some((k) => /^(portal|server)_/.test(k));
    // Without a word about the level, only what differs from the usual state was set by somebody.
    const own = levels ? { enabled: e.portal_enabled, alias: e.portal_alias, description: e.portal_description } : { enabled: e.enabled === hidden ? e.enabled : undefined, alias: e.alias, description: e.description };
    return tidy({ name: e.name, enabled: typeof own.enabled === 'boolean' ? own.enabled : undefined, alias: words(own.alias), description: words(own.description) });
  });
}
const tidy = ({ name, enabled, alias, description }: Own): Own[] => (enabled === undefined && !alias && !description ? [] : [{ name, ...(enabled === undefined ? {} : { enabled }), ...(alias ? { alias } : {}), ...(description ? { description } : {}) }]);
/** Servers list their own changes without any prefix, and every entry counts there. */
export const serverOwn = (list: Own[] | null | undefined): Own[] => (list ?? []).flatMap((e) => tidy({ ...e, alias: words(e.alias), description: words(e.description) }));

/** What the server set for its tools, as a portal sees it. */
export function basesOf(list: Row[] | null | undefined): Record<string, Base> {
  return Object.fromEntries((list ?? []).map((e): [string, Base] => {
    const effective = typeof e.portal_enabled === 'boolean' ? undefined : e.enabled;
    return [e.name, { on: typeof e.server_enabled === 'boolean' ? e.server_enabled : typeof effective === 'boolean' ? effective : undefined, alias: words(e.server_alias), text: words(e.server_description) }];
  }));
}
/** The same for a server that is not in the portal yet. */
export const basesOfServer = (list: Own[] | null | undefined): Record<string, Base> => Object.fromEntries((list ?? []).map((e) => [e.name, { on: e.enabled, alias: words(e.alias), text: words(e.description) }]));

export function capabilities(tools: Tool[] | null | undefined, own: Own[], bases: Record<string, Base> = {}, hidden = false): Capability[] {
  return (tools ?? []).map((t) => {
    const mine = own.find((o) => o.name === t.name) ?? { name: t.name }, base = bases[t.name] ?? {}, from = { name: base.alias ?? t.name, about: base.text ?? t.description ?? '' };
    return { name: t.name, shown: mine.alias ?? from.name, about: mine.description ?? from.about, on: mine.enabled ?? base.on ?? !hidden, changed: !!mine.alias || !!mine.description, own: mine, from, effect: effectOf(t), takes: takes(t) };
  });
}

/** One change in the list of changes. What says nothing any more leaves it. */
export const withOwn = (list: Own[], next: Own): Own[] => {
  const at = list.findIndex((o) => o.name === next.name), made = tidy(next);
  return at < 0 ? [...list, ...made] : list.toSpliced(at, 1, ...made);
};
/** Turns tools on or off. One that is back where it was has its old entry again, so that nothing counts as a change. */
export function turned(list: Own[], before: Capability[], names: string[], on: boolean): Own[] {
  return names.reduce((now, name) => {
    const was = before.find((c) => c.name === name), mine = now.find((o) => o.name === name) ?? { name };
    return withOwn(now, { ...mine, enabled: was?.on === on ? was.own.enabled : on });
  }, list);
}

/** Letters, digits, hyphens and underscores. Two tools of one server cannot share a name. */
export function aliasProblem(alias: string, name: string, all: Capability[]): string | null {
  if (!alias) return null;
  if (alias.length > 40) return 'A name can have up to 40 characters.';
  if (!/^[a-zA-Z0-9]+([_-][a-zA-Z0-9]+)*$/.test(alias)) return 'Use letters, digits, hyphens and underscores. The first and last character has to be a letter or digit.';
  return all.some((c) => c.name !== name && (c.shown === alias || c.name === alias)) ? 'Another one of this server has this name already.' : null;
}

/* ---------- Portals ---------- */

/** A server in a portal, as Cloudflare takes it. */
export interface Link { server_id: string; default_disabled?: boolean; on_behalf?: boolean; updated_tools: Own[]; updated_prompts: Own[] }
export const linkOf = (s: PortalServer): Link => ({
  server_id: s.server_id ?? s.id, ...(typeof s.default_disabled === 'boolean' ? { default_disabled: s.default_disabled } : {}), ...(typeof s.on_behalf === 'boolean' ? { on_behalf: s.on_behalf } : {}),
  updated_tools: ownOf(s.updated_tools, !!s.default_disabled), updated_prompts: ownOf(s.updated_prompts, !!s.default_disabled),
});
export const linksOf = (p: McpPortal): Link[] => (p.servers ?? []).map(linkOf);
/** Everybody signs in with their own account where a server has accounts. Otherwise they would all act as the one who added it. */
export const newLink = (s: McpServer): Link => ({ server_id: s.id, ...(s.auth_type === 'oauth' ? { on_behalf: true } : {}), updated_tools: [], updated_prompts: [] });

/** New tools stay off, or come on by themselves. What is on or off now stays so. */
export function withHidden(link: Link, hidden: boolean, tools: Capability[], prompts: Capability[]): Link {
  const keep = (own: Own[], list: Capability[]) => list.reduce((now, c) => withOwn(now, { ...(now.find((o) => o.name === c.name) ?? { name: c.name }), enabled: c.on }), own);
  return { ...link, default_disabled: hidden, updated_tools: keep(link.updated_tools, tools), updated_prompts: keep(link.updated_prompts, prompts) };
}

/** Everything that an update has to have. The servers replace the old ones, and what one of them leaves out is reset. */
export const portalBody = (p: McpPortal, change: Partial<McpPortal> & { links?: Link[] } = {}): Row => {
  const { links, ...rest } = change, now = { ...p, ...rest };
  return { name: now.name, hostname: now.hostname, ...(typeof now.description === 'string' ? { description: now.description } : {}), ...(now.code_mode ? { code_mode: now.code_mode } : {}), ...(typeof now.secure_web_gateway === 'boolean' ? { secure_web_gateway: now.secure_web_gateway } : {}), servers: links ?? linksOf(p) };
};
/** Credentials are left out, and so is everything that Cloudflare keeps if an update does not have it. */
export const serverBody = (s: McpServer, change: Row = {}): Row => ({
  name: s.name, ...(s.description ? { description: s.description } : {}), ...(typeof s.secure_web_gateway === 'boolean' ? { secure_web_gateway: s.secure_web_gateway } : {}), ...(typeof s.is_shared_oauth_callback_enabled === 'boolean' ? { is_shared_oauth_callback_enabled: s.is_shared_oauth_callback_enabled } : {}), ...change,
});
/** What somebody could have changed elsewhere in the meantime. */
export const serverState = (s: McpServer) => JSON.stringify([serverBody(s), serverOwn(s.updated_tools), serverOwn(s.updated_prompts), s.auth_config_summary ?? null]);
export const portalState = (p: McpPortal) => JSON.stringify(portalBody(p));

/** Whether a portal offers more than somebody chose: another server, or a tool that should be off. */
export function exposed(after: McpPortal, links: Link[]): boolean {
  const got = after.servers ?? [];
  return got.length !== links.length || links.some((l) => {
    const s = got.find((x) => (x.server_id ?? x.id) === l.server_id);
    const open = (kind: 'updated_tools' | 'updated_prompts', list?: Tool[]) => capabilities(list, ownOf(s![kind], !!s!.default_disabled), basesOf(s![kind]), !!s!.default_disabled).some((c) => c.on && l[kind].some((o) => o.name === c.name && o.enabled === false));
    return !s || !!s.default_disabled !== !!l.default_disabled || open('updated_tools', s.tools) || open('updated_prompts', s.prompts);
  });
}

export const addressOf = (p: Pick<McpPortal, 'hostname'>) => `https://${p.hostname}/mcp`;
/** For programs that are set up with a file. */
export const clientConfig = (p: Pick<McpPortal, 'id' | 'hostname'>) => JSON.stringify({ mcpServers: { [p.id]: { url: addressOf(p) } } }, null, 2);

/** Portals and servers that Access knows as applications. Without one, and without a policy in it, nobody gets in. */
export const appOfPortal = (apps: App[], p: Pick<McpPortal, 'hostname'>) => apps.find((a) => a.type === 'mcp_portal' && [a.domain, ...(a.destinations ?? []).map((d) => d.uri)].some((h) => h && ascii(h) === ascii(p.hostname)));
export const appOfServer = (apps: App[], id: string) => apps.find((a) => a.type === 'mcp' && a.destinations?.some((d) => d.type === 'via_mcp_server_portal' && d.mcp_server_id === id));
const shared = (policies: string[]) => ({ session_duration: '24h', policies: policies.map((id, i) => ({ id, precedence: i + 1 })) });
export const portalApp = (p: Pick<McpPortal, 'name' | 'hostname'>, policies: string[]): Row => ({ type: 'mcp_portal', name: p.name, domain: p.hostname, destinations: [{ type: 'public', uri: p.hostname }], ...shared(policies) });
export const serverApp = (s: Pick<McpServer, 'id' | 'name'>, policies: string[]): Row => ({ type: 'mcp', name: s.name, destinations: [{ type: 'via_mcp_server_portal', mcp_server_id: s.id }], ...shared(policies) });

/* ---------- New ones ---------- */

/** An ID from a name. It stands in front of every tool, so it is short. */
export const idFrom = (name: string) => name.normalize('NFKD').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 32).replace(/-$/, '');
export function idProblem(id: string, taken: string[]): string | null {
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(id) || id.length > 32) return 'An ID has lowercase letters, digits and single hyphens between them, up to 32 characters.';
  return taken.includes(id) ? 'This ID is taken.' : null;
}

export type SignIn = 'none' | 'oauth' | 'client' | 'token' | 'headers';
export const SIGN_INS: [SignIn, string, string][] = [
  ['none', 'Nothing', 'Everybody can use the server'], ['oauth', 'OAuth', 'Cloudflare registers itself at the server'], ['client', 'OAuth with your own client', 'With a client ID and secret from the provider'], ['token', 'A token', 'Sent with every request'], ['headers', 'Own headers', 'Such as an API key in a header'],
];
export interface NewServer { name: string; id: string; url: string; about: string; sign: SignIn; token: string; headers: string; authorize: string; tokenUrl: string; clientId: string; secret: string; scope: string; gateway: boolean }
export const NEW_SERVER: NewServer = { name: '', id: '', url: '', about: '', sign: 'none', token: '', headers: '', authorize: '', tokenUrl: '', clientId: '', secret: '', scope: '', gateway: false };

const webAddress = (text: string, label: string): string | null => {
  const url = URL.canParse(text.trim()) ? new URL(text.trim()) : null;
  if (!url || url.protocol !== 'https:' || !url.hostname.includes('.')) return `Enter the ${label} in full, starting with https://.`;
  return url.username || url.password ? `Take the name and password out of the ${label}.` : null;
};
/** "Name: value" for each line. */
export function readHeaders(text: string): Record<string, string> | string {
  const lines = text.split('\n').map((l) => l.trim()).filter(Boolean), found: Record<string, string> = {};
  if (!lines.length) return 'Enter at least one header.';
  for (const line of lines) {
    const at = line.indexOf(':'), name = line.slice(0, at).trim(), value = line.slice(at + 1).trim();
    if (at < 1 || !value || !/^[\w!#$%&'*+.^`|~-]+$/.test(name)) return 'Write a name, a colon and a value on each line, such as X-Api-Key: abc.';
    found[name] = value;
  }
  return found;
}
/** What is wrong with new credentials. */
export function credentialProblem(f: Pick<NewServer, 'sign' | 'token' | 'headers' | 'authorize' | 'tokenUrl' | 'clientId' | 'secret'>): string | null {
  if (f.sign === 'token') return !f.token.trim() ? 'Enter the token.' : f.token.trim().startsWith('{') ? 'This looks like JSON and not like a token. Choose “Own headers” for several values.' : /^bearer\s/i.test(f.token.trim()) ? 'Leave out the word Bearer. Cloudflare adds it.' : null;
  if (f.sign === 'headers') { const read = readHeaders(f.headers); return typeof read === 'string' ? read : null; }
  if (f.sign === 'client') return webAddress(f.authorize, 'address for signing in') ?? webAddress(f.tokenUrl, 'address for tokens') ?? (!f.clientId.trim() ? 'Enter the client ID.' : !f.secret.trim() ? 'Enter the client secret.' : null);
  return null;
}
export function newServerProblem(f: NewServer, taken: string[]): string | null {
  if (!f.name.trim()) return 'Enter a name.';
  if (f.name.trim().length > 350) return 'A name can have up to 350 characters.';
  if (f.about.trim().length > 512) return 'The description can have up to 512 characters.';
  return idProblem(f.id, taken) ?? webAddress(f.url, 'address of the server') ?? credentialProblem(f);
}
/** What Cloudflare sends to the server, as text. A client secret goes beside it and never inside. */
export function credentials(f: Pick<NewServer, 'sign' | 'token' | 'headers' | 'authorize' | 'tokenUrl' | 'clientId' | 'secret' | 'scope'>): Row {
  if (f.sign === 'token') return { auth_credentials: f.token.trim() };
  if (f.sign === 'headers') return { auth_credentials: JSON.stringify({ headers: readHeaders(f.headers) }) };
  if (f.sign !== 'client') return {};
  return {
    auth_credentials: JSON.stringify({ auth_mode: 'manual', config: { authorization_endpoint: f.authorize.trim(), token_endpoint: f.tokenUrl.trim() }, registration_info: { client_id: f.clientId.trim(), ...(f.scope.trim() ? { scope: f.scope.trim() } : {}) } }),
    client_secret: f.secret.trim(), is_shared_oauth_callback_enabled: true,
  };
}
export const newServerBody = (f: NewServer): Row => ({
  id: f.id, name: f.name.trim(), hostname: f.url.trim(), auth_type: f.sign === 'none' ? 'unauthenticated' : f.sign === 'oauth' || f.sign === 'client' ? 'oauth' : 'bearer',
  ...(f.about.trim() ? { description: f.about.trim() } : {}), ...(f.gateway ? { secure_web_gateway: true } : {}), ...credentials(f),
});
/** To be entered at the provider of an own OAuth client. */
export const CALLBACK = 'https://oauth-callbacks.cloudflareaccess.com/cdn-cgi/access/outbound-oauth-callback';

/** A new secret for an OAuth client. Its other settings go along, because Cloudflare takes a secret only together with them. */
export function clientSecret(s: McpServer, secret: string): Row {
  const { config, registration_info: info } = (s.auth_config_summary ?? {}) as Row;
  return { auth_credentials: JSON.stringify({ auth_mode: 'manual', ...(config ? { config } : {}), ...(info ? { registration_info: info } : {}) }), client_secret: secret.trim() };
}
/** What can be replaced, if anything. */
export const replaceable = (s: McpServer): 'token' | 'secret' | null => (s.auth_type === 'bearer' ? 'token' : s.auth_type === 'oauth' && (s.auth_config_summary?.auth_mode === 'manual' || s.authentication_status === 'manual') ? 'secret' : null);

export interface NewPortal { name: string; id: string; hostname: string; servers: string[]; policies: string[] }
export function newPortalProblem(f: NewPortal, taken: McpPortal[]): string | null {
  if (!f.name.trim()) return 'Enter a name.';
  if (f.name.trim().length > 350) return 'A name can have up to 350 characters.';
  const wrong = idProblem(f.id, taken.map((p) => p.id)) ?? hostnameProblem(f.hostname);
  if (wrong) return wrong;
  if (f.hostname.includes('*') || f.hostname.includes('_')) return 'The address of a portal can only have letters, digits, hyphens and dots.';
  const twin = taken.find((p) => ascii(p.hostname) === f.hostname);
  return twin ? `The portal ${twin.name} has this address already.` : f.servers.length > MOST_SERVERS ? `A portal can have up to ${MOST_SERVERS} servers.` : null;
}
export const newPortalBody = (f: NewPortal, servers: McpServer[]): Row => ({ id: f.id, name: f.name.trim(), hostname: f.hostname, servers: servers.filter((s) => f.servers.includes(s.id)).map(newLink) });

export const CODE_MODES: [id: string, label: string, about: string][] = [
  ['off', 'Never', 'AI programs always get the full list of tools.'], ['opt_in', 'If a program asks for it', 'Off, unless the address ends in ?codemode=search_and_execute.'],
  ['default_on', 'Unless a program declines', 'On, unless the address ends in ?codemode=off.'], ['enforced', 'Always', 'All tools become two: one to search and one that runs code.'],
];

/* ---------- Tool calls ---------- */

export const CALL_DAYS: [string, string][] = [['7', '7 days'], ['30', '30 days'], ['90', '90 days'], ['179', '6 months']];
export interface CallAnswer { series: { day: string; count: number }[]; total: number }
/** How Cloudflare wants the time zone. It counts whole days in it. */
export function zoneText(minutesWest: number): string {
  if (!minutesWest) return 'utc';
  const all = Math.abs(minutesWest);
  return `${minutesWest < 0 ? '+' : '-'}${String(Math.floor(all / 60)).padStart(2, '0')}:${String(all % 60).padStart(2, '0')}`;
}
/** The last days in that time zone, today at the end. */
export const lastDays = (n: number, minutesWest: number, now = Date.now()) => Array.from({ length: n }, (_, i) => new Date(now - minutesWest * 60_000 - (n - 1 - i) * 86_400_000).toISOString().slice(0, 10));
/** Calls on each of these days. Cloudflare can leave out days without any. */
export const onDays = (answer: CallAnswer | undefined, days: string[]) => { const found = new Map((answer?.series ?? []).map((s) => [s.day.slice(0, 10), s.count])); return days.map((d) => found.get(d) ?? 0); };
export const dayName = (day: string) => new Date(`${day}T12:00:00Z`).toLocaleDateString(undefined, { month: 'short', day: 'numeric', timeZone: 'UTC' });
