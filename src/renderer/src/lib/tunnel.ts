import type { Tunnel } from './types';

/** One entry of a tunnel's configuration. Properties that the app does not know are kept. */
export interface Rule {
  hostname?: string;
  path?: string;
  service: string;
  originRequest?: Record<string, unknown>;
  [key: string]: unknown;
}

export interface TunnelConfig {
  ingress?: Rule[] | null;
  originRequest?: Record<string, unknown>;
  [key: string]: unknown;
}

export interface TunnelInfo extends Tunnel {
  remote_config?: boolean;
  conns_inactive_at?: string | null;
}

export interface Connection {
  id?: string;
  uuid?: string;
  client_id?: string;
  client_version?: string;
  colo_name?: string;
  is_pending_reconnect?: boolean;
  opened_at?: string;
  origin_ip?: string;
}

/** A running cloudflared. */
export interface Connector {
  id: string;
  arch?: string;
  version?: string;
  run_at?: string;
  conns?: Connection[] | null;
}

export interface DnsEntry {
  id: string;
  type: string;
  name: string;
  content?: string;
  proxied?: boolean;
}

/** Tunnels from before `config_src` say the same with `remote_config`. */
export const isLocal = (t: TunnelInfo) => (t.config_src ? t.config_src === 'local' : t.remote_config === false);
export const targetOf = (id: string) => `${id}.cfargotunnel.com`;

/* ---------- Configuration ---------- */

/** Answers every request that no other rule takes. Cloudflare wants one at the end of the list. */
export const FALLBACK: Rule = { service: 'http_status:404' };
/** Such a rule is limited by its path only, or by nothing. */
export const isAnyHost = (r: Rule) => !r.hostname || r.hostname === '*';
export const isFallback = (r: Rule) => isAnyHost(r) && !r.path;

export function split(config: TunnelConfig | null | undefined): { rules: Rule[]; last?: Rule } {
  const all = config?.ingress ?? [];
  const end = all.at(-1);
  return end && isFallback(end) ? { rules: all.slice(0, -1), last: end } : { rules: all };
}

/** Everything but the rules stays as it was, and the final rule stays final. */
const join = (config: TunnelConfig | null | undefined, rules: Rule[]): TunnelConfig => ({ ...config, ingress: [...rules, split(config).last ?? { ...FALLBACK }] });

export function same(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object' || Array.isArray(a) !== Array.isArray(b)) return false;
  const [x, y] = [a, b] as Record<string, unknown>[];
  const keys = Object.keys(x);
  return keys.length === Object.keys(y).length && keys.every((k) => k in y && same(x[k], y[k]));
}

function hostCovers(pattern = '', host = ''): boolean {
  const [p, h] = [pattern.toLowerCase(), host.toLowerCase()];
  if (!p || p === '*' || p === h) return true;
  return p.startsWith('*.') && h.endsWith(p.slice(1));
}

/** Whether `a` takes every request that `b` is meant for. cloudflared uses the first rule that matches. */
export const covers = (a: Rule, b: Rule) => hostCovers(a.hostname, b.hostname) && (!a.path || a.path === b.path);

const broader = (a: Rule, b: Rule) => covers(a, b) && !covers(b, a);

/** The earlier rule because of which this one never gets a request. */
export const hiddenBy = (rules: Rule[], index: number): Rule | undefined => rules.slice(0, index).find((r) => covers(r, rules[index]));

/** Puts a rule as close to `at` as possible without hiding it, or hiding another one behind it. */
function place(rules: Rule[], rule: Rule, at: number): Rule[] {
  const above = rules.findIndex((r) => broader(r, rule));
  const below = rules.findLastIndex((r) => broader(rule, r)) + 1;
  const index = Math.min(Math.max(at, below), above < 0 ? rules.length : above);
  return rules.toSpliced(index, 0, rule);
}

export class RuleGone extends Error {
  constructor() {
    super('This hostname was changed somewhere else in the meantime. The list now shows the current state, so please try again.');
  }
}

/** Several settings are saved together, so nothing is put into a configuration that nobody has looked at. */
export class ConfigChanged extends Error {
  constructor() {
    super('Somebody changed this tunnel after you opened this window, so nothing was saved. Close the window and open it again. It then shows the current settings.');
  }
}

function find(rules: Rule[], rule: Rule): number {
  const index = rules.findIndex((r) => same(r, rule));
  if (index < 0) throw new RuleGone();
  return index;
}

const label = (r: Rule) => `${isAnyHost(r) ? 'Every hostname' : r.hostname}${r.path ? ` with the path ${r.path}` : ''}`;
const alike = (a: Rule, b: Rule) => (a.hostname ?? '').toLowerCase() === (b.hostname ?? '').toLowerCase() && (a.path ?? '') === (b.path ?? '');

function unique(rules: Rule[], rule: Rule) {
  const twin = rules.find((r) => alike(r, rule));
  if (twin) throw new Error(`${label(rule)} is already published by this tunnel, and goes to ${twin.service}.`);
}

export function addRule(config: TunnelConfig | null | undefined, rule: Rule): TunnelConfig {
  const { rules } = split(config);
  unique(rules, rule);
  return join(config, place(rules, rule, rules.length));
}

/** The rule moves only if its hostname or path is different now. */
export function changeRule(config: TunnelConfig | null | undefined, old: Rule, next: Rule): TunnelConfig {
  const { rules } = split(config);
  const index = find(rules, old);
  if (alike(old, next)) return join(config, rules.with(index, next));
  const others = rules.toSpliced(index, 1);
  unique(others, next);
  return join(config, place(others, next, index));
}

/** Moves a rule above the one that hides it. */
export function moveUp(config: TunnelConfig | null | undefined, rule: Rule): TunnelConfig {
  const { rules } = split(config);
  const index = find(rules, rule);
  return join(config, place(rules.toSpliced(index, 1), rule, index));
}

export function removeRule(config: TunnelConfig | null | undefined, rule: Rule): TunnelConfig {
  const { rules } = split(config);
  return join(config, rules.toSpliced(find(rules, rule), 1));
}

/** `seen` is what the final rule did when somebody looked at it. */
export function changeFallback(config: TunnelConfig | null | undefined, service: string, seen: string): TunnelConfig {
  const { rules, last } = split(config);
  if ((last ?? FALLBACK).service !== seen) throw new ConfigChanged();
  return { ...config, ingress: [...rules, { ...last, service }] };
}

/** The settings for all hostnames that have none of their own. A tunnel without a configuration gets the final rule with them, which Cloudflare asks for. */
export const changeDefaults = (config: TunnelConfig | null | undefined, originRequest: Record<string, unknown>): TunnelConfig => ({ ...join(config, split(config).rules), originRequest });

/* ---------- Service ---------- */

export type ServiceType = 'http' | 'https' | 'ssh' | 'rdp' | 'tcp' | 'smb' | 'unix' | 'unix+tls' | 'http_status' | 'other';

export const SERVICES: [ServiceType, string, string][] = [
  ['http', 'HTTP', 'localhost:8080'],
  ['https', 'HTTPS', 'localhost:8443'],
  ['ssh', 'SSH', 'localhost:22'],
  ['rdp', 'RDP', 'localhost:3389'],
  ['tcp', 'TCP', 'localhost:5432'],
  ['smb', 'SMB', 'localhost:445'],
  ['unix', 'Unix socket', '/run/app.sock'],
  ['unix+tls', 'Unix socket with TLS', '/run/app.sock'],
  ['http_status', 'Fixed status code', '404'],
];

export const isWeb = (type: ServiceType) => ['http', 'https', 'unix', 'unix+tls'].includes(type);
export const isTls = (type: ServiceType) => type === 'https' || type === 'unix+tls';

export function readService(service: string): { type: ServiceType; address: string } {
  const url = service.match(/^(https?|ssh|rdp|tcp|smb):\/\/(.*)$/i);
  if (url) return { type: url[1].toLowerCase() as ServiceType, address: url[2] };
  const socket = service.match(/^(unix(?:\+tls)?):(?:\/\/(?=\/))?(.*)$/i);
  if (socket) return { type: socket[1].toLowerCase() as ServiceType, address: socket[2] };
  const status = service.match(/^http_status:(\d+)$/i);
  return status ? { type: 'http_status', address: status[1] } : { type: 'other', address: service };
}

export function writeService(type: ServiceType, address: string): string {
  const text = address.trim();
  if (type === 'other') return text;
  if (type === 'http_status' || type === 'unix' || type === 'unix+tls') return `${type}:${text}`;
  return `${type}://${text.replace(/\/$/, '')}`;
}

export function serviceProblem(type: ServiceType, address: string): string | null {
  const text = address.trim();
  if (type === 'http_status') return /^[1-5]\d\d$/.test(text) ? null : 'Enter a status code between 100 and 599.';
  if (!text) return 'Enter the address of the service.';
  if (type === 'other') return null;
  if (/\s/.test(text)) return 'The address cannot contain spaces.';
  if (type === 'unix' || type === 'unix+tls') return text.startsWith('/') ? null : 'Enter the full path of the socket, for example /run/app.sock.';
  if ((text.match(/:/g)?.length ?? 0) > 1 && !text.includes('[')) return 'Put an IPv6 address in square brackets, for example [2001:db8::1]:8080.';
  let url: URL;
  try {
    url = new URL(`http://${text}`);
  } catch {
    return 'Enter a computer and a port, for example localhost:8080.';
  }
  if (url.pathname !== '/' || url.search || url.hash) return 'Leave out everything after the port. Visitors’ paths are passed on to the service unchanged.';
  if (url.username || url.password) return 'The address cannot contain a user name or password.';
  if (type === 'tcp' && !/:\d+$/.test(text)) return 'Add the port, for example localhost:5432.';
  return null;
}

/* ---------- Hostname ---------- */

/** The domain that a hostname belongs to: the longest one that it ends with. Cloudflare names a domain in its own letters, but hostnames in ASCII. */
export function zoneFor<T extends { name: string }>(hostname: string, zones: T[]): T | undefined {
  const host = ascii(hostname);
  return zones.filter((z) => host === ascii(z.name) || host.endsWith(`.${ascii(z.name)}`)).sort((a, b) => ascii(b.name).length - ascii(a.name).length)[0];
}

/** Lower case, without a final dot, and in the ASCII form that Cloudflare stores. */
export function ascii(name: string): string {
  const text = name.trim().toLowerCase().replace(/\.$/, '');
  // eslint-disable-next-line no-control-regex
  if (/^[\x00-\x7f]*$/.test(text)) return text;
  // What is no hostname stays as it is. The URL would take only a part of it, which is another name.
  if (/[\s/?#@:\\]/.test(text)) return text;
  try {
    return new URL(`http://${text}`).hostname;
  } catch {
    return text;
  }
}

/** Without a domain, `sub` is the whole hostname. */
export function hostnameOf(sub: string, domain?: string): string {
  const name = ascii(sub), zone = domain && ascii(domain);
  if (!zone) return name;
  if (!name || name === '@' || name === zone) return zone;
  return name.endsWith(`.${zone}`) ? name : `${name}.${zone}`;
}

export function hostnameProblem(hostname: string): string | null {
  const labels = hostname.split('.');
  if (!hostname || labels.length < 2) return 'Enter a full hostname, for example app.example.com.';
  if (labels.slice(1).some((l) => l.includes('*')) || (labels[0].includes('*') && labels[0] !== '*')) return 'A * can only stand for the whole first part, for example *.example.com.';
  if (hostname.length > 253 || labels.some((l) => l !== '*' && !/^[a-z0-9_](?:[a-z0-9_-]{0,61}[a-z0-9_])?$/.test(l))) return 'A hostname can only contain letters, digits and hyphens, separated by dots.';
  return null;
}

/** Cloudflare's free certificates cover the domain and one level below it. */
export const isDeep = (hostname: string, zone: string) => hostname !== ascii(zone) && hostname.slice(0, -ascii(zone).length - 1).includes('.');

/* ---------- Form ---------- */

export interface HostForm {
  sub: string;
  /** Empty when the hostname is in a domain that the token cannot see. */
  zoneId: string;
  path: string;
  type: ServiceType;
  address: string;
  skipCheck: boolean;
  hostHeader: string;
}

export function toForm(rule: Rule | undefined, config: TunnelConfig | null | undefined, zones: { id: string; name: string }[]): HostForm {
  const zone = rule ? zoneFor(rule.hostname ?? '', zones) : zones[0];
  const inherited = config?.originRequest ?? {}, own = zone && ascii(zone.name), host = rule?.hostname ?? '';
  return {
    sub: !own ? host : ascii(host) === own ? '' : ascii(host).slice(0, -own.length - 1),
    zoneId: zone?.id ?? '',
    path: rule?.path ?? '',
    ...(rule ? readService(rule.service) : { type: 'http' as const, address: '' }),
    skipCheck: (rule?.originRequest?.noTLSVerify ?? inherited.noTLSVerify) === true,
    hostHeader: String(rule?.originRequest?.httpHostHeader ?? ''),
  };
}

/** The full hostname in the form. One that was not touched is returned as Cloudflare has it. */
export function formHostname(form: HostForm, before: HostForm, zones: { id: string; name: string }[], old?: Rule): string {
  if (old && form.sub === before.sub && form.zoneId === before.zoneId) return old.hostname ?? '';
  return hostnameOf(form.sub, zones.find((z) => z.id === form.zoneId)?.name);
}

const sameService = (a: HostForm, b: HostForm) => a.type === b.type && a.address === b.address;

/** The rule that the form describes. What the user did not touch keeps its exact old value. */
export function toRule(form: HostForm, hostname: string, before: HostForm, old?: Rule): Rule {
  const rule: Rule = { ...structuredClone(old), service: old && sameService(form, before) ? old.service : writeService(form.type, form.address) };
  if (hostname) rule.hostname = hostname;
  if (form.path !== before.path) {
    if (form.path.trim()) rule.path = form.path.trim();
    else delete rule.path;
  }
  const change = (key: string, value: unknown) => {
    rule.originRequest = { ...rule.originRequest };
    if (value === '') delete rule.originRequest[key];
    else rule.originRequest[key] = value;
  };
  if (form.skipCheck !== before.skipCheck) change('noTLSVerify', form.skipCheck);
  if (form.hostHeader !== before.hostHeader) change('httpHostHeader', form.hostHeader.trim());
  return rule;
}

/** Only looks at what is new: Cloudflare may accept values that this app would not suggest. */
export function formProblem(form: HostForm, hostname: string, before: HostForm, old?: Rule): string | null {
  if (!old || hostname !== (old.hostname ?? '')) {
    const problem = hostnameProblem(hostname);
    if (problem) return problem;
  }
  if (form.path !== before.path && /\s/.test(form.path.trim())) return 'The path cannot contain spaces.';
  return old && sameService(form, before) ? null : serviceProblem(form.type, form.address);
}

/** Settings of a rule that the form does not show, by name. */
export const hiddenOptions = (rule?: Rule) => Object.keys(rule?.originRequest ?? {}).filter((k) => k !== 'noTLSVerify' && k !== 'httpHostHeader');

/* ---------- DNS ---------- */

const ADDRESSES = new Set(['A', 'AAAA', 'CNAME']);
const pointsTo = (r: DnsEntry, target: string) => r.type === 'CNAME' && r.content?.toLowerCase().replace(/\.$/, '') === target;

export type DnsPlan = { kind: 'keep' } | { kind: 'create' } | { kind: 'proxy'; id: string } | { kind: 'ask'; records: DnsEntry[] };

/** What has to happen so that a hostname leads to the tunnel. Only records of exactly this name are considered. */
export function planRecord(hostname: string, records: DnsEntry[], target: string): DnsPlan {
  const taken = records.filter((r) => ADDRESSES.has(r.type) && r.name.toLowerCase() === hostname);
  if (!taken.length) return { kind: 'create' };
  if (taken.length === 1 && pointsTo(taken[0], target)) return taken[0].proxied === false ? { kind: 'proxy', id: taken[0].id } : { kind: 'keep' };
  return { kind: 'ask', records: taken };
}

/** The record that leads a hostname to the tunnel, its own or a wildcard's. */
export function recordFor(hostname: string, records: DnsEntry[], target: string): DnsEntry | undefined {
  const mine = records.filter((r) => pointsTo(r, target));
  return mine.find((r) => r.name.toLowerCase() === hostname.toLowerCase()) ?? mine.find((r) => r.name.startsWith('*.') && hostCovers(r.name, hostname));
}

/** The hostname's own record, if no other hostname of this tunnel would still need it. */
export function orphan(config: TunnelConfig | null | undefined, rule: Rule, records: DnsEntry[], target: string): DnsEntry | undefined {
  const own = records.find((r) => pointsTo(r, target) && r.name.toLowerCase() === rule.hostname?.toLowerCase());
  const { rules } = split(config);
  const others = rules.toSpliced(rules.findIndex((r) => same(r, rule)), 1);
  return own && !others.some((r) => r.hostname && recordFor(r.hostname, records, target)?.id === own.id) ? own : undefined;
}

/* ---------- Running ---------- */

export type System = 'windows' | 'macos' | 'linux' | 'docker';

export function runCommand(system: System, token: string): string {
  switch (system) {
    case 'windows': return `cloudflared.exe service install ${token}`;
    case 'docker': return `docker run cloudflare/cloudflared:latest tunnel --no-autoupdate run --token ${token}`;
    default: return `sudo cloudflared service install ${token}`;
  }
}

const SYSTEMS: Record<string, string> = { linux: 'Linux', windows: 'Windows', darwin: 'macOS', freebsd: 'FreeBSD' };

/** "linux_amd64" becomes "Linux, amd64". */
export function platform(arch?: string): string {
  if (!arch) return '';
  const [system, ...cpu] = arch.split('_');
  return [SYSTEMS[system.toLowerCase()] ?? system, cpu.join('_')].filter(Boolean).join(', ');
}

/** 32 random bytes, which is what Cloudflare asks for in a new tunnel secret. */
export const newSecret = () => btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32))));
