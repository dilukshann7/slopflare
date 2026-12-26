/** How Cloudflare tests servers: the monitors of load balancing and the health checks of a domain, which are nearly the same. */
import type { Row } from './resource';

export interface Monitor {
  id: string;
  description?: string;
  type?: string;
  method?: string;
  path?: string;
  port?: number | null;
  header?: Record<string, string[]> | null;
  expected_codes?: string;
  expected_body?: string;
  follow_redirects?: boolean;
  allow_insecure?: boolean;
  interval?: number;
  timeout?: number;
  retries?: number;
  consecutive_up?: number;
  consecutive_down?: number;
  probe_zone?: string;
  created_on?: string;
  modified_on?: string;
}

export interface HealthCheck {
  id: string;
  name: string;
  description?: string;
  address: string;
  type?: string;
  status?: string;
  failure_reason?: string;
  suspended?: boolean;
  check_regions?: string[] | null;
  interval?: number;
  timeout?: number;
  retries?: number;
  consecutive_fails?: number;
  consecutive_successes?: number;
  http_config?: { method?: string; path?: string; port?: number; expected_codes?: string[] | null; expected_body?: string; header?: Record<string, string[]> | null; follow_redirects?: boolean; allow_insecure?: boolean } | null;
  tcp_config?: { method?: string; port?: number } | null;
  created_on?: string;
  modified_on?: string;
}

/** Parts of the world as load balancing counts them. Health checks call South Asia India. */
export const REGIONS: [string, string][] = [
  ['WNAM', 'Western North America'], ['ENAM', 'Eastern North America'], ['WEU', 'Western Europe'], ['EEU', 'Eastern Europe'], ['NSAM', 'Northern South America'], ['SSAM', 'Southern South America'], ['OC', 'Oceania'], ['ME', 'Middle East'],
  ['NAF', 'Northern Africa'], ['SAF', 'Southern Africa'], ['SAS', 'Southern Asia'], ['SEAS', 'Southeast Asia'], ['NEAS', 'Northeast Asia'],
];
const OTHERS: Record<string, string> = { IN: 'India', CHINA: 'China', GLOBAL: 'All regions together', ALL_REGIONS: 'All regions', ALL_DATACENTERS: 'All data centers' };
/** Codes that are not known, such as the name of a city, stay as they are. */
export const regionName = (code: string) => REGIONS.find(([id]) => id === code)?.[1] ?? OTHERS[code.toUpperCase()] ?? code;
/** What health checks can be sent from. */
export const CHECK_REGIONS = REGIONS.map(([id, name]): [string, string] => (id === 'SAS' ? ['IN', 'India'] : [id, name]));

export const TYPES: [string, string][] = [['https', 'HTTPS'], ['http', 'HTTP'], ['tcp', 'TCP'], ['icmp_ping', 'Ping'], ['udp_icmp', 'UDP'], ['smtp', 'Mail server (SMTP)']];
export const typeName = (type = 'http') => TYPES.find(([id]) => id === type.toLowerCase())?.[1] ?? type;
export const isWeb = (type: string) => /^https?$/i.test(type);

/* ---------- The form ---------- */

export interface CheckForm {
  /** The description of a monitor, or the name of a health check. */
  name: string;
  note: string;
  address: string;
  /** In lower case. */
  type: string;
  method: string;
  path: string;
  port: string;
  codes: string;
  body: string;
  /** "Name: value", one per line. */
  headers: string;
  follow: boolean;
  insecure: boolean;
  /** The domain that a monitor behaves like. */
  zone: string;
  interval: string;
  timeout: string;
  retries: string;
  down: string;
  up: string;
  regions: string[];
}

export const showHeaders = (header?: Record<string, string[]> | null) => Object.entries(header ?? {}).flatMap(([name, values]) => (values ?? []).map((v) => `${name}: ${v}`)).join('\n');
export function readHeaders(text: string): Record<string, string[]> | string {
  const out: Record<string, string[]> = {};
  for (const line of text.split('\n').map((l) => l.trim()).filter(Boolean)) {
    const [, name, value] = /^([\w!#$%&'*+.^`|~-]+)\s*:\s*(.+)$/.exec(line) ?? [];
    if (!name) return `Write each header as “Name: value”. This one is different: ${line}`;
    if (/^user-agent$/i.test(name)) return 'Cloudflare does not let you change the header User-Agent.';
    (out[name] ??= []).push(value);
  }
  return out;
}

const text = (n: number | null | undefined, otherwise = '') => (n === undefined || n === null ? otherwise : String(n));
/** Without a number of checks in a row, the first one counts. The method of other checks is no HTTP method. */
export const monitorForm = (m?: Monitor): CheckForm => ({
  name: m?.description ?? '', note: '', address: '', type: m?.type ?? 'https', method: (isWeb(m?.type ?? 'http') && m?.method) || 'GET', path: m?.path || '/', port: m?.port ? String(m.port) : '', codes: m ? (m.expected_codes ?? '') : '200', body: m?.expected_body ?? '', headers: showHeaders(m?.header), follow: !!m?.follow_redirects, insecure: !!m?.allow_insecure,
  zone: m?.probe_zone ?? '', interval: text(m?.interval, '60'), timeout: text(m?.timeout, '5'), retries: text(m?.retries, '2'), down: String(m?.consecutive_down || 1), up: String(m?.consecutive_up || 1), regions: [],
});
export function healthForm(h?: HealthCheck): CheckForm {
  const web = h?.http_config, type = (h?.type ?? 'HTTPS').toLowerCase(), port = isWeb(type) ? web?.port : h?.tcp_config?.port;
  return {
    name: h?.name ?? '', note: h?.description ?? '', address: h?.address ?? '', type, method: web?.method || 'GET', path: web?.path || '/', port: port ? String(port) : '', codes: h ? (web?.expected_codes ?? []).join(', ') : '200', body: web?.expected_body ?? '', headers: showHeaders(web?.header), follow: !!web?.follow_redirects, insecure: !!web?.allow_insecure,
    zone: '', interval: text(h?.interval, '60'), timeout: text(h?.timeout, '5'), retries: text(h?.retries, '2'), down: text(h?.consecutive_fails, '1'), up: text(h?.consecutive_successes, '1'), regions: h?.check_regions ?? [],
  };
}

const whole = (value: string, name: string, from: number, to: number) => (/^\d+$/.test(value.trim()) && Number(value) >= from && Number(value) <= to ? null : `${name} must be a whole number from ${from} to ${to}.`);
/** What is wrong with a form, or null. Limits that depend on the plan are left to Cloudflare. An old name may stay as it is. */
export function checkProblem(f: CheckForm, kind: 'monitor' | 'health', old?: string): string | null {
  const web = isWeb(f.type);
  if (kind === 'health' && f.name.trim() !== old && !/^[\w-]+$/.test(f.name.trim())) return 'Name: use only letters, numbers, hyphens and underscores.';
  if (kind === 'health' && !/^[\w.:-]+$/.test(f.address.trim())) return 'Enter the IP address or the hostname of the server, without https:// and without a path.';
  if (f.port.trim() ? whole(f.port, 'Port', 1, 65_535) : !web && f.type !== 'icmp_ping') return 'Port must be a whole number from 1 to 65535.';
  if (web) {
    if (!f.path.trim().startsWith('/')) return 'The path has to start with a slash, such as /health.';
    const codes = f.codes.split(/[\s,]+/).filter(Boolean);
    if (codes.some((c) => !/^[1-5]([0-9]{2}|xx)$/i.test(c))) return 'Expected status codes look like 200 or 2xx. Separate several with commas.';
    if (kind === 'health' && !codes.length) return 'Enter at least one expected status code, such as 200 or 2xx.';
    const headers = readHeaders(f.headers);
    if (typeof headers === 'string') return headers;
  }
  return whole(f.interval, 'The time between checks', 1, 3600) ?? whole(f.timeout, 'The time to wait', 1, 3600) ?? whole(f.retries, 'Retries', 0, 100) ?? whole(f.down, 'Failed checks', 0, 100) ?? whole(f.up, 'Good checks', 0, 100);
}

/** The one method of TCP checks. A monitor that was HTTP before still has GET. */
const TCP_METHOD = 'connection_established';
/** What a monitor is after the form. Everything else that it has is not part of the form and has to stay. */
export function monitorBody(f: CheckForm): Row {
  const web = isWeb(f.type), headers = readHeaders(f.headers);
  return {
    description: f.name.trim(), type: f.type, port: f.port.trim() ? Number(f.port) : null, interval: Number(f.interval), timeout: Number(f.timeout), retries: Number(f.retries), consecutive_down: Number(f.down), consecutive_up: Number(f.up),
    ...(web ? { method: f.method.trim() || 'GET', path: f.path.trim(), expected_codes: f.codes.split(/[\s,]+/).filter(Boolean).join(','), expected_body: f.body, header: typeof headers === 'string' ? {} : headers, follow_redirects: f.follow, allow_insecure: f.type === 'https' && f.insecure, probe_zone: f.zone.trim() } : f.type === 'tcp' ? { method: TCP_METHOD } : {}),
  };
}
/** Leaves out what a new monitor has anyway. Cloudflare refuses an empty port. */
export const newMonitor = (f: CheckForm): Row => Object.fromEntries(Object.entries(monitorBody(f)).filter(([k, v]) => v !== null && v !== TCP_METHOD && !(k.startsWith('consecutive') && v === 1) && !(['expected_body', 'probe_zone'].includes(k) && !v)));

export function healthBody(f: CheckForm, old?: HealthCheck): Row {
  const web = isWeb(f.type), headers = readHeaders(f.headers), port = f.port.trim() ? Number(f.port) : undefined;
  return {
    name: f.name.trim(), description: f.note.trim(), address: f.address.trim(), type: f.type.toUpperCase(), check_regions: f.regions.length ? f.regions : null, interval: Number(f.interval), timeout: Number(f.timeout), retries: Number(f.retries), consecutive_fails: Number(f.down), consecutive_successes: Number(f.up),
    ...(web ? { http_config: { ...old?.http_config, method: f.method, path: f.path.trim(), port: port ?? (f.type === 'https' ? 443 : 80), expected_codes: f.codes.split(/[\s,]+/).filter(Boolean), expected_body: f.body, header: typeof headers === 'string' ? {} : headers, follow_redirects: f.follow, allow_insecure: f.type === 'https' && f.insecure } } : { tcp_config: { method: TCP_METHOD, ...old?.tcp_config, port } }),
  };
}

/* ---------- In words ---------- */

export const seconds = (n = 0) => (n && n % 60 === 0 ? (n === 60 ? 'minute' : n === 3600 ? 'hour' : `${n / 60} minutes`) : n === 1 ? 'second' : `${n} seconds`);
/** "GET https://server:8443/health", for a server or for any of them. */
export function requestText(f: CheckForm, server = f.address.trim() || 'server') {
  if (!isWeb(f.type)) return f.type === 'icmp_ping' ? `Ping to ${server}` : `${typeName(f.type)} connection to ${server}${f.port ? `:${f.port}` : ''}`;
  const usual = f.type === 'https' ? '443' : '80';
  return `${f.method || 'GET'} ${f.type}://${server.includes(':') ? `[${server}]` : server}${f.port && f.port !== usual ? `:${f.port}` : ''}${f.path}`;
}
/** What a monitor is called everywhere. Without a name, by what it sends. */
export const monitorName = (m: Monitor) => m.description || requestText(monitorForm(m), 'server');
/** When a server counts as healthy. */
export function goodText(f: CheckForm): string {
  const wait = `within ${f.timeout} ${f.timeout === '1' ? 'second' : 'seconds'}`;
  if (!isWeb(f.type)) return `The server answers ${wait}.`;
  const codes = f.codes.split(/[\s,]+/).filter(Boolean);
  return `The answer comes ${wait}${codes.length ? ` with status ${codes.join(' or ')}` : ''}${f.body ? ` and contains “${f.body}”` : ''}.${f.follow ? ' Redirects are followed.' : ''}`;
}

/* ---------- Why a check failed ---------- */

/** Cloudflare writes the same reason as "httpTimeout" and as "HTTP timeout occurred". What to do comes from its documentation. */
const REASONS: [RegExp, string, string][] = [
  [/tcptimeout/, 'The connection timed out', 'Data was sent and never confirmed. Look for a firewall or a network problem in front of the server.'],
  [/tcp/, 'Could not connect', 'Nothing answers on this port, or a firewall refuses Cloudflare. Check that the server runs and lets the addresses of Cloudflare in.'],
  [/httptimeout/, 'The answer took too long', 'The server accepted the connection, but did not answer in time. If it is only slow, give it more time.'],
  [/bodymismatch|expectedbody/, 'The answer has another text', 'The expected text has to be in the first 10 kB of the answer.'],
  [/code/, 'Another status code', 'The status code is not one of the expected ones. A redirect to HTTPS does this too.'],
  [/untrusted/, 'The certificate is not trusted', 'Use a certificate of a public authority, or do not check certificates.'],
  [/namemismatch/, 'The certificate is for another name', 'Set the header Host to a name that the certificate covers.'],
  [/unrecognizedname/, 'The server does not know this name', 'Set the header Host to a name that the server has a certificate for.'],
  [/tlsprotocol/, 'No common TLS version', 'The server needs TLS 1.2 or newer, and HTTPS has to be set up on this port.'],
  [/tls/, 'Encryption failed', 'The TLS handshake did not finish. Check the certificate of the server.'],
  [/noroute/, 'No way to the address', 'The IP address may be wrong, or its network has a problem.'],
  [/networkunreachable/, 'The network cannot be reached', 'Check the IP address of the server.'],
  [/invalidresponse/, 'Not a valid answer', 'What came back is no HTTP answer. The app on the server may have crashed.'],
  [/unknownhost/, 'The hostname does not exist', 'DNS knows no address for it. With very many addresses, use an IP address instead.'],
  [/dnsinternal/, 'The hostname cannot be used', 'It leads to an internal address or to Cloudflare itself. Use the address of the server.'],
  [/reset/, 'The connection was closed', 'The server ended the connection in the middle. It may be overloaded.'],
  [/config/, 'The check is not set up right', 'Look at the settings of this check. No server was tested.'],
];
export function reasonOf(code?: string | null): { text: string; help: string } | null {
  if (!code) return null;
  const plain = code.toLowerCase().replace(/[^a-z]/g, '');
  if (!plain || /^(nofailures?|nofailurereasons|none|unknown)$/.test(plain)) return null;
  const [, words, help] = REASONS.find(([test]) => test.test(plain)) ?? [];
  // A sentence of Cloudflare says more than a word for its kind.
  if (words && !/\d/.test(code)) return { text: words, help: help! };
  const own = /\s/.test(code) ? code : code.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/_/g, ' ').toLowerCase().replace(/^./, (c) => c.toUpperCase());
  return { text: own, help: help ?? '' };
}

/** Milliseconds. Cloudflare writes "201.5ms". */
export function readTime(rtt?: string | number | null): number | null {
  const n = Number.parseFloat(String(rtt));
  return Number.isFinite(n) ? n * (/\ds$/.test(String(rtt)) ? 1000 : 1) : null;
}
