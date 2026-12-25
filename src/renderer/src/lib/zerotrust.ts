import type { Row } from './resource.ts';

type Context = { row?: Row; picked: Record<string, Row | undefined> };

/* ---------- Device tests ---------- */

/** Cloudflare refuses short forms such as 30m, but may answer with them. */
export const TEST_INTERVALS: [string, string][] = [['0h5m0s', '5 minutes'], ['0h10m0s', '10 minutes'], ['0h15m0s', '15 minutes'], ['0h30m0s', '30 minutes'], ['1h0m0s', '1 hour']];

/** 30m becomes 0h30m0s. Anything that is no time stays as it is. */
export function fullInterval(text: string): string {
  const [all, h = '0', m = '0', s = '0'] = text.trim().match(/^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$/) ?? [];
  if (!all) return text;
  const seconds = Number(h) * 3600 + Number(m) * 60 + Number(s);
  return `${Math.floor(seconds / 3600)}h${Math.floor((seconds % 3600) / 60)}m${seconds % 60}s`;
}

const V4 = /^((25[0-5]|2[0-4]\d|1?\d?\d)(\.|$)){4}$/;
export const isIp = (text: string) => V4.test(text) || (/^[0-9a-f:.]+$/i.test(text) && text.split(':').length > 2 && URL.canParse(`http://[${text}]`));

export function testBody(body: Row): Row {
  const { kind, host = '' } = body.data ?? {};
  if (kind === 'http' && !(/^https?:\/\//i.test(host) && URL.canParse(host))) throw new Error('Write the whole address of the website, for example https://wiki.example.com.');
  if (kind === 'traceroute' && !isIp(host)) throw new Error('A traceroute needs an IP address, for example 192.0.2.10.');
  if (kind === 'http') body.data.method ??= 'GET';
  if (body.interval) body.interval = fullInterval(body.interval);
  return body;
}

export type Period = 'hour' | 'day' | 'week';
export const PERIODS: [Period, string][] = [['hour', '1 hour'], ['day', '24 hours'], ['week', '7 days']];
const LENGTH: Record<Period, number> = { hour: 3_600_000, day: 86_400_000, week: 7 * 86_400_000 };

/** Cloudflare keeps results for 7 days, so the longest period ends a minute inside of them. */
export function rangeOf(period: Period, now = Date.now()) {
  return { from: new Date(now - LENGTH[period] + (period === 'week' ? 60_000 : 0)).toISOString(), to: new Date(now).toISOString(), interval: period === 'hour' ? 'minute' : 'hour' };
}

/** Reads the times of Digital Experience Monitoring, which look like 2023-07-16 15:00:00+00. */
export const timeOf = (text: string) => Date.parse(text.trim().replace(' ', 'T').replace(/([+-]\d\d)$/, '$1:00').replace(/(T[\d:.]+)$/, '$1Z'));

export interface Slot<T = number> { timestamp: string; value: T }

/** Short name of a time in a chart. The names of one chart have to differ, so longer periods carry the day. */
export const slotLabel = (time: number, period: Period) => new Date(time).toLocaleString('en-US', { ...(period === 'hour' ? {} : { month: 'short', day: 'numeric' }), hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });

/** Lines for one chart. Only times that every line has a value for are used. */
export function linesOf(lists: (Slot[] | null | undefined)[], period: Period): { labels: string[]; values: number[][] } {
  const maps = lists.map((slots) => new Map((slots ?? []).filter((s) => Number.isFinite(s.value)).map((s): [number, number] => [timeOf(s.timestamp), s.value])));
  const times = [...(maps[0]?.keys() ?? [])].filter((t) => !Number.isNaN(t) && maps.every((m) => m.has(t))).sort((a, b) => a - b);
  const byLabel = new Map(times.map((t) => [slotLabel(t, period), t]));
  return { labels: [...byLabel.keys()], values: maps.map((m) => [...byLabel.values()].map((t) => m.get(t)!)) };
}

export interface Count { value: string; uniqueDevicesTotal: number }
/** Largest first. Everything after the first few is added up. */
export function top(counts: Count[] | null | undefined, name: (value: string) => string, most = 6): { label: string; value: number }[] {
  const sorted = [...(counts ?? [])].filter((c) => c.uniqueDevicesTotal > 0).sort((a, b) => b.uniqueDevicesTotal - a.uniqueDevicesTotal).map((c) => ({ label: name(c.value), value: c.uniqueDevicesTotal }));
  const rest = sorted.slice(most);
  return rest.length ? [...sorted.slice(0, most), { label: `${rest.length} more`, value: rest.reduce((sum, r) => sum + r.value, 0) }] : sorted;
}

/** The answers of a website, added up over the period. */
export function answersOf(slots: { status200: number; status300: number; status400: number; status500: number }[] | undefined) {
  const sum = (key: 'status200' | 'status300' | 'status400' | 'status500') => (slots ?? []).reduce((n, s) => n + (s[key] ?? 0), 0);
  return [{ label: 'Fine (2xx)', value: sum('status200') }, { label: 'Sent elsewhere (3xx)', value: sum('status300') }, { label: 'Refused (4xx)', value: sum('status400') }, { label: 'Server failed (5xx)', value: sum('status500') }].filter((a) => a.value);
}

/** The newest state of every device, by name. */
export function devicesOf(rows: Row[]): Row[] {
  const newest = new Map<string, Row>();
  for (const r of rows) if (!newest.has(r.deviceId) || timeOf(r.timestamp) > timeOf(newest.get(r.deviceId)!.timestamp)) newest.set(r.deviceId, r);
  return [...newest.values()].sort((a, b) => String(a.deviceName ?? a.deviceId).localeCompare(String(b.deviceName ?? b.deviceId)));
}

export const SYSTEMS: Record<string, string> = { windows: 'Windows', mac: 'macOS', macos: 'macOS', linux: 'Linux', android: 'Android', ios: 'iOS', chromeos: 'ChromeOS' };
export const systemName = (value: string) => SYSTEMS[value.toLowerCase()] ?? value;

/* ---------- Posture checks ---------- */

/** The kinds of checks that this app can set up. `system` is false for those whose input does not name the system. */
export const CHECKS: Record<string, { label: string; systems?: string[]; system?: false; service?: string }> = {
  firewall: { label: 'Firewall is on', systems: ['windows', 'mac'] },
  disk_encryption: { label: 'Disk is encrypted', systems: ['windows', 'mac', 'linux'], system: false },
  os_version: { label: 'System version', systems: ['windows', 'mac', 'linux', 'ios', 'android', 'chromeos'] },
  application: { label: 'App is running', systems: ['windows', 'mac', 'linux'] },
  file: { label: 'File exists', systems: ['windows', 'mac', 'linux'] },
  antivirus: { label: 'Antivirus is up to date', systems: ['windows'], system: false },
  domain_joined: { label: 'Joined to a Windows domain', systems: ['windows'] },
  serial_number: { label: 'Serial number is in a list', systems: ['windows', 'mac', 'linux'], system: false },
  unique_client_id: { label: 'Device ID is in a list', systems: ['android', 'ios', 'chromeos'] },
  gateway: { label: 'Uses your Gateway' },
  warp: { label: 'Uses the Cloudflare client' },
  workspace_one: { label: 'Workspace ONE says it is compliant', service: 'workspace_one' },
  intune: { label: 'Intune says it is compliant', service: 'intune' },
  kolide: { label: 'Kolide state', service: 'kolide' },
  custom_s2s: { label: 'Score of your own service', service: 'custom_s2s' },
};

const HEX = /^[0-9a-f]+$/i;

/** Brings a check into the shape that Cloudflare documents, or explains what is wrong with it. */
export function postureBody(body: Row, { row, picked }: Context): Row {
  const kind = CHECKS[body.type];
  if (!kind) return body;
  const input: Row = (body.input ??= {});
  if (!row) {
    const system = kind.systems?.length === 1 ? kind.systems[0] : body.match?.[0]?.platform;
    delete input.operating_system;
    if (kind.systems) {
      if (!kind.systems.includes(system)) throw new Error('Choose the system that this check is for.');
      body.match = [{ platform: system }];
      if (kind.system !== false) input.operating_system = system;
    } else delete body.match;
    if (body.type === 'firewall') input.enabled = true;
    if (body.type === 'file') input.exists = true;
  }
  if (body.type === 'disk_encryption') {
    if (input.checkDisks?.length) delete input.requireAll;
    else {
      delete input.checkDisks;
      input.requireAll = true;
    }
  }
  if (body.type === 'os_version' && input.version !== row?.input?.version && !/^\d+\.\d+\.\d+$/.test(input.version ?? '')) throw new Error('Write the version as three numbers, for example 10.0.26100 or 15.6.0.');
  if (input.thumbprint && !HEX.test(input.thumbprint)) throw new Error('The thumbprint has only the characters 0 to 9 and a to f, without colons.');
  if (input.sha256 && !(HEX.test(input.sha256) && input.sha256.length === 64)) throw new Error('The SHA-256 value has 64 characters: 0 to 9 and a to f.');
  if (body.type === 'custom_s2s' && !(input.score >= 0 && input.score <= 100)) throw new Error('The score is a number from 0 to 100.');
  if (input.update_window_days !== undefined && !(input.update_window_days >= 1)) throw new Error('The number of days has to be 1 or more.');
  const connection = picked['input.connection_id'];
  if (connection && connection.type !== kind.service) throw new Error(`The connection “${connection.name}” is for another service. Choose one for ${SERVICES[kind.service!]?.label ?? 'this kind of check'}.`);
  if (!row && !Object.keys(input).length) delete body.input;
  return body;
}

/** Other services that rate devices, with what Cloudflare needs to ask them. */
export const SERVICES: Record<string, { label: string; needs: [path: string, label: string, secret?: true][] }> = {
  workspace_one: { label: 'Workspace ONE', needs: [['api_url', 'API address'], ['auth_url', 'Region address for tokens'], ['client_id', 'Client ID'], ['client_secret', 'Client secret', true]] },
  crowdstrike_s2s: { label: 'CrowdStrike', needs: [['api_url', 'API address'], ['customer_id', 'Customer ID'], ['client_id', 'Client ID'], ['client_secret', 'Client secret', true]] },
  intune: { label: 'Microsoft Intune', needs: [['customer_id', 'Tenant ID'], ['client_id', 'Client ID'], ['client_secret', 'Client secret', true]] },
  sentinelone_s2s: { label: 'SentinelOne', needs: [['api_url', 'API address'], ['client_secret', 'API token', true]] },
  tanium_s2s: { label: 'Tanium', needs: [['api_url', 'API address'], ['client_secret', 'API token', true]] },
  uptycs: { label: 'Uptycs', needs: [['api_url', 'API address'], ['customer_id', 'Customer ID'], ['client_key', 'Client key', true], ['client_secret', 'Client secret', true]] },
  custom_s2s: { label: 'Your own service', needs: [['api_url', 'API address'], ['access_client_id', 'Client ID of the service token'], ['access_client_secret', 'Client secret of the service token', true]] },
  kolide: { label: 'Kolide', needs: [] },
};

/** A change of the access data replaces all of it, and the secrets in it are never shown again. */
export function connectionBody(body: Row, { row }: Context): Row {
  const type = row?.type ?? body.type, config = body.config;
  if (config?.api_url !== undefined && !/^https:\/\//.test(config.api_url)) throw new Error('The API address has to start with https://.');
  if (!row || !config) return body;
  for (const [path, label, secret] of SERVICES[type]?.needs ?? []) {
    if (secret && !config[path]) throw new Error(`Enter the ${label.replace(/^C/, 'c')} again. Cloudflare replaces all access data at once and does not return the old secret, so it cannot be kept.`);
  }
  return body;
}

/* ---------- Login methods ---------- */

const NO_CLIENT = new Set(['onetimepin', 'saml', 'cloudflare', 'passkeys']);
/** Whether people sign in through another service that Cloudflare knows a client ID and a secret of. */
export const hasClient = (type: unknown) => !NO_CLIENT.has(String(type));

const originOf = (url: unknown) => (URL.canParse(String(url)) ? new URL(String(url)).origin : url);
/** Settings that decide where Cloudflare sends the client secret. Access then wants the secret again. */
const ADDRESSES: Record<string, string> = { token_url: 'token address', okta_account: 'Okta address', onelogin_account: 'OneLogin address', ping_env_id: 'environment ID', directory_id: 'directory ID', centrify_account: 'address', issuer_url: 'issuer' };

/**
 * An update replaces the whole login method, so all of what Cloudflare answered is sent back. Access keeps the stored client secret if the request has
 * none, unless the address that the secret is sent to changes. A new client ID has a secret of its own.
 */
export function loginBody(body: Row, { row }: { row?: Row }): Row {
  const config: Row = (body.config ??= {});
  if (body.type === 'saml') {
    if (config.metadata_url && config.idp_public_certs?.length) throw new Error('Use the metadata address or the certificates, not both. Empty one of them.');
    if (config.metadata_url) for (const name of ['idp_public_certs', 'idp_public_cert']) delete config[name];
    else if (!config.idp_public_certs?.length && !config.idp_public_cert && (!row || row.config?.metadata_url || row.config?.idp_public_certs?.length)) throw new Error('Cloudflare needs the metadata address or a certificate to check who answered.');
  }
  if (!row || !hasClient(body.type) || config.client_secret || config.public_client) return body;
  const old: Row = row.config ?? {};
  if (config.client_id !== old.client_id) throw new Error('A new client ID has its own client secret. Enter it too.');
  const moved = Object.keys(ADDRESSES).find((name) => originOf(config[name]) !== originOf(old[name]) && (config[name] || old[name]));
  if (moved) throw new Error(`Enter the client secret again. With another ${ADDRESSES[moved]}, Cloudflare sends it to another place, so it does not use the stored one.`);
  return body;
}

/** One entry per certificate in the pasted text. */
export const certificates = (text: string) => text.match(/-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/g) ?? [text.trim()];

/* ---------- Data loss prevention ---------- */

/** What Cloudflare documents as not allowed. It checks the rest itself. */
export function patternProblem(pattern: string): string | null {
  if (!pattern.trim()) return 'Enter a pattern.';
  const outside = pattern.replace(/\\./g, '').replace(/\[[^\]]*\]/g, '');
  if (/[*+]/.test(outside)) return 'Cloudflare does not take * and +, because they have no limit. Write how often instead, for example {1,20}.';
  return null;
}

export interface Entry {
  id: string;
  name: string;
  enabled: boolean;
  type?: string;
  description?: string | null;
  pattern?: { regex: string; validation?: string | null };
  word_list?: string[];
  secret?: boolean;
  profile_id?: string | null;
  variant?: { description?: string };
}

export const ENTRY_KINDS: Record<string, string> = { custom: 'Pattern', word_list: 'Words', predefined: 'From Cloudflare', exact_data: 'Word list', document_fingerprint: 'Document', integration: 'Label of another service', custom_prompt_topic: 'Topic of an AI prompt' };
export const entryKind = (e: Entry) => (e.type === 'exact_data' && e.secret ? 'Exact match list' : (ENTRY_KINDS[e.type ?? 'custom'] ?? 'Other'));

/** The profile's own entries and the ones that it borrows. Some answers list the borrowed ones twice. */
export function entriesOf(profile: Row): (Entry & { shared: boolean })[] {
  const shared: Entry[] = profile.shared_entries ?? [], ids = new Set(shared.map((e) => e.id));
  return [...((profile.entries ?? []) as Entry[]).filter((e) => !ids.has(e.id)).map((e) => ({ ...e, shared: false })), ...shared.map((e) => ({ ...e, shared: true }))];
}

const matches = (body: Row) => {
  const n = body.allowed_match_count;
  if (n !== undefined && !(Number.isInteger(n) && n >= 0 && n <= 1000)) throw new Error('The number of matches is a whole number from 0 to 1,000.');
};

/** More allowed matches means that more data can leave, so that is asked first. */
export function matchesQuestion(body: Row, row?: Row): string | undefined {
  const count = body.allowed_match_count ?? 0;
  return count > (row?.allowed_match_count ?? 0) ? `Policies with this profile then let up to ${count.toLocaleString('en-US')} ${count === 1 ? 'match' : 'matches'} pass in each file or request.` : undefined;
}

/** The body for a profile of the user's own. The request names borrowed entries by ID, and the answer has them complete. */
export function profileBody(body: Row, { row }: { row?: Row } = {}): Row {
  matches(body);
  if (row && body.description === undefined && row.description) body.description = '';
  if (body.shared_entries) body.shared_entries = body.shared_entries.map((e: Row) => ({ entry_id: e.entry_id ?? e.id, enabled: e.enabled }));
  if (Array.isArray(body.entries)) body.entries = body.entries.map((e: Row) => ({ ...e, name: `${body.name}: words` }));
  return body;
}

/** The body for one of Cloudflare's profiles. Entries that are not named in it are switched off. */
export function predefinedBody(now: Row, change: Row): Row {
  matches(change);
  const body: Row = { enabled_entries: ((now.entries ?? []) as Entry[]).filter((e) => e.enabled).map((e) => e.id) };
  for (const name of ['allowed_match_count', 'confidence_threshold', 'ocr_enabled', 'ai_context_enabled']) {
    const value = change[name] ?? now[name];
    if (value !== undefined && value !== null) body[name] = value;
  }
  return body;
}

/** What a Gateway policy for web requests has as its condition to use a profile. */
export const profileCondition = (id: string) => `any(dlp.profiles[*] in {"${id}"})`;

/** Only lists of plain words can be uploaded here. Exact match lists have to be prepared by the dashboard or Cloudflare's own tool. */
export const canUpload = (dataset: Row) => dataset.secret === false && !(dataset.columns?.length > 1);
export const isWorking = (status: unknown) => ['uploading', 'pending', 'processing'].includes(String(status));
