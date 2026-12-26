/**
 * How cloudflared talks to a service behind a tunnel. Each hostname can have its own settings, and the tunnel has some
 * for all hostnames that say nothing else. They are parts of one configuration, which Cloudflare only replaces as a whole.
 */
import type { ServiceType } from './tunnel.ts';

export type OriginGroup = 'tls' | 'http' | 'connection';
export interface OriginField {
  key: string;
  group: OriginGroup;
  label: string;
  kind: 'switch' | 'text' | 'seconds' | 'number' | 'choice';
  hint?: string;
  placeholder?: string;
  /** What cloudflared does by itself. */
  usual: string | number | boolean;
  options?: [string, string][];
}

export const ORIGIN: OriginField[] = [
  { key: 'originServerName', group: 'tls', label: 'Name in the certificate', kind: 'text', usual: '', placeholder: 'app.internal.example.com', hint: 'The hostname that the certificate of your service is made for. If it is empty, the name in the address of the service has to fit.' },
  { key: 'matchSNItoHost', group: 'tls', label: 'Ask for the certificate of the opened hostname', kind: 'switch', usual: false, hint: 'For a proxy that serves several names. It takes the place of the name above.' },
  { key: 'caPool', group: 'tls', label: 'File of your own certificate authority', kind: 'text', usual: '', placeholder: '/root/certs/ca.pem', hint: 'A path on the computer that runs the tunnel, to a .pem or .crt file.' },
  { key: 'noTLSVerify', group: 'tls', label: 'Skip certificate check', kind: 'switch', usual: false, hint: 'Accepts every certificate. A name or a file above is safer.' },
  { key: 'http2Origin', group: 'tls', label: 'Use HTTP/2', kind: 'switch', usual: false, hint: 'Works only if the service has HTTPS.' },
  { key: 'tlsTimeout', group: 'tls', label: 'Wait for encryption', kind: 'seconds', usual: 10 },
  { key: 'httpHostHeader', group: 'http', label: 'Host header', kind: 'text', usual: '', placeholder: 'nas.lan', hint: 'Sent to the service instead of the public hostname.' },
  { key: 'disableChunkedEncoding', group: 'http', label: 'Send requests in one piece', kind: 'switch', usual: false, hint: 'Turns chunked encoding off, which some Python servers (WSGI) need.' },
  { key: 'connectTimeout', group: 'connection', label: 'Wait for a connection', kind: 'seconds', usual: 30 },
  { key: 'tcpKeepAlive', group: 'connection', label: 'Check a quiet connection every', kind: 'seconds', usual: 30 },
  { key: 'keepAliveTimeout', group: 'connection', label: 'Close an unused connection after', kind: 'seconds', usual: 90 },
  { key: 'keepAliveConnections', group: 'connection', label: 'Unused connections to keep', kind: 'number', usual: 100, hint: 'How many stay open for the next requests. It does not limit how many are open at the same time.' },
  { key: 'noHappyEyeballs', group: 'connection', label: 'Do not try IPv4 and IPv6 together', kind: 'switch', usual: false, hint: 'For a network in which one of them is set up wrongly.' },
  { key: 'proxyType', group: 'connection', label: 'Proxy for SSH, RDP and other programs', kind: 'choice', usual: '', options: [['', 'Regular'], ['socks', 'SOCKS5']], hint: 'kubectl needs SOCKS5.' },
];
export const GROUPS: [OriginGroup, string][] = [['tls', 'Certificate'], ['http', 'HTTP'], ['connection', 'Connection']];

/** Which groups make sense for a service. The defaults of a tunnel are for services of every kind. */
export function groupsFor(type?: ServiceType): OriginGroup[] {
  if (!type) return ['tls', 'http', 'connection'];
  if (type === 'https' || type === 'unix+tls') return ['tls', 'http', 'connection'];
  return type === 'http' || type === 'unix' ? ['http', 'connection'] : type === 'http_status' ? [] : ['connection'];
}

export type Request = Record<string, unknown>;
/** What is entered. Empty means that nothing is set here. Null marks a value that this form cannot show. */
export type OriginForm = Record<string, string | null>;

export function toOriginForm(request: Request | undefined): OriginForm {
  return Object.fromEntries(ORIGIN.map(({ key, kind, options }) => {
    const value = request?.[key];
    if (value === undefined || value === null) return [key, ''];
    if (kind === 'switch') return [key, typeof value === 'boolean' ? (value ? 'on' : 'off') : null];
    if (kind === 'seconds' || kind === 'number') return [key, typeof value === 'number' ? String(value) : null];
    if (typeof value !== 'string') return [key, null];
    // An empty text says the same as none, but a choice can be set to the usual one against the default of the tunnel.
    return [key, kind === 'choice' ? (value === '' ? 'regular' : options!.some(([id]) => id === value) ? value : null) : value];
  }));
}

const HOST = /^(?=.{1,253}$)[a-z\d_*]([\w-]*[a-z\d])?(\.[a-z\d_]([\w-]*[a-z\d])?)*$/i;
/** What is wrong with a new value. One that is already there may stay, because Cloudflare has accepted it. */
export function originProblem(form: OriginForm, before: OriginForm): string | null {
  for (const { key, label, kind } of ORIGIN) {
    const value = form[key]?.trim();
    if (!value || form[key] === before[key]) continue;
    if (kind === 'seconds' && !(/^\d{1,5}$/.test(value) && Number(value) >= 1 && Number(value) <= 86_400)) return `${label}: enter whole seconds, from 1 to 86400.`;
    if (kind === 'number' && !(/^\d{1,5}$/.test(value) && Number(value) <= 65_535)) return `${label}: enter a whole number, up to 65535.`;
    if (key === 'originServerName' && !HOST.test(value)) return `${label}: enter only a hostname, without https:// and without a port.`;
    if (key === 'caPool' && !/^(\/|[a-z]:\\|\\\\|\.{1,2}[\\/])/i.test(value)) return `${label}: enter the full path of the file, such as /root/certs/ca.pem.`;
    if (key === 'httpHostHeader' && /[\s/]/.test(value)) return `${label}: enter only a hostname, with a port if it needs one.`;
  }
  return null;
}

/** The settings after the change. What was not touched, and what this app does not know, stays exactly as it was. */
export function toRequest(form: OriginForm, before: OriginForm, old: Request | undefined): Request {
  const next: Request = structuredClone(old ?? {});
  for (const { key, kind } of ORIGIN) {
    const value = form[key];
    if (value === null || value === before[key]) continue;
    const text = value.trim();
    if (!text) delete next[key];
    else next[key] = kind === 'switch' ? text === 'on' : kind === 'seconds' || kind === 'number' ? Number(text) : kind === 'choice' && text === 'regular' ? '' : text;
  }
  return next;
}

/** What applies if nothing is set: the default of the tunnel, or what cloudflared does by itself. */
export function inherited(field: OriginField, tunnel: Request | undefined): string {
  const value = tunnel?.[field.key] ?? field.usual;
  if (field.kind === 'switch') return value === true ? 'on' : 'off';
  if (field.kind === 'seconds') return `${value} seconds`;
  if (field.kind === 'choice') return field.options!.find(([id]) => id === value)?.[1] ?? String(value);
  return String(value);
}

/* ---------- Protect with Access ---------- */

export interface AccessCheck {
  /** Empty means that nothing is set here. */
  state: '' | 'on' | 'off';
  /** Tags of the applications whose sign-ins count. */
  tags: string[];
}
interface Stored { required?: boolean; teamName?: string; audTag?: string[]; [key: string]: unknown }

export function toAccess(request: Request | undefined): AccessCheck {
  const stored = request?.access as Stored | null | undefined;
  return { state: !stored ? '' : stored.required === true ? 'on' : 'off', tags: [...(stored?.audTag ?? [])] };
}
const sameAccess = (a: AccessCheck, b: AccessCheck) => a.state === b.state && JSON.stringify(a.tags) === JSON.stringify(b.tags);
export const accessProblem = (now: AccessCheck, before: AccessCheck, team: string | undefined, old: Request | undefined) => {
  if (sameAccess(now, before) || now.state !== 'on') return null;
  if (!now.tags.length) return 'Choose the application that people have to sign in to.';
  return team || (old?.access as Stored | undefined)?.teamName ? null : 'Your team name is not known, so cloudflared could not check anything. Set up Zero Trust first.';
};
/** Puts the check into settings. Turned off, it keeps its application, so that it can be turned on again. */
export function withAccess(request: Request, now: AccessCheck, before: AccessCheck, team: string | undefined): Request {
  if (sameAccess(now, before)) return request;
  const { access, ...rest } = request, stored = access as Stored | undefined;
  if (!now.state) return rest;
  if (now.state === 'off') return { ...rest, access: { audTag: [], teamName: team ?? '', ...stored, required: false } };
  return { ...rest, access: { ...stored, required: true, teamName: stored?.teamName || team!, audTag: now.tags } };
}
/** "acme" out of "acme.cloudflareaccess.com". */
export const teamOf = (domain?: string) => domain?.replace(/\.cloudflareaccess\.com$/, '') || undefined;

export const changed = (now: OriginForm, before: OriginForm, access: AccessCheck, old: AccessCheck) => !sameAccess(access, old) || ORIGIN.some(({ key }) => (now[key]?.trim() ?? null) !== (before[key]?.trim() ?? null));
/** Settings in the answer of Cloudflare that this app has no field for. */
export const unknownKeys = (request: Request | undefined) => Object.keys(request ?? {}).filter((k) => k !== 'access' && !ORIGIN.some((f) => f.key === k));
